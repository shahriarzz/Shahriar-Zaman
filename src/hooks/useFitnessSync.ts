import React, { useState, useEffect, useRef, useCallback, useMemo, useReducer } from 'react';
import { auth, signInWithGoogle, onAuthStateChanged, getRedirectResult, User } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrorHandler';
import { AppState, ExerciseDefinition, Routine, SessionLog, TrainingProgram } from '../types/fitness';
import { authTransition, initialAuthState } from '../state/sync/authMachine';
import { syncTransition, initialSyncPhase, selectSyncStatus, selectSyncError } from '../state/sync/syncMachine';
import { FitnessDatabaseSnapshot, CommitFitnessSnapshotOptions } from './useFitnessData';
import { clearDeletedIdsTracker } from '../utils/fitnessSyncHelpers';
import { getPendingCloudReconciliationFromDb, PendingCloudReconciliation } from '../utils/fitnessBackupDb';
import { runBackgroundSync } from './sync/syncBackgroundRunner';
import { useRealtimeSyncListeners } from './sync/useRealtimeSyncListeners';

export type AccountResetStatus = 'idle' | 'resetting' | 'failed';

interface UseFitnessSyncProps {
  exerciseDefsRef: React.MutableRefObject<ExerciseDefinition[]>;
  programsRef: React.MutableRefObject<TrainingProgram[]>;
  routinesRef: React.MutableRefObject<Routine[]>;
  logsRef: React.MutableRefObject<Record<string, SessionLog>>;
  appStateRef: React.MutableRefObject<AppState>;
  commitFitnessSnapshot: (
    partialSnapshot: Partial<FitnessDatabaseSnapshot>,
    options?: CommitFitnessSnapshotOptions
  ) => { success: boolean; snapshot: FitnessDatabaseSnapshot };
  resetToDefaultData?: (prevUid?: string) => void | Promise<void>;
  setSyncStatus?: (status: 'idle' | 'syncing' | 'synced' | 'failed') => void;
  hasPendingReconciliationForUid?: (uid: string) => boolean;
}

export function useFitnessSync({
  exerciseDefsRef,
  programsRef,
  routinesRef,
  logsRef,
  appStateRef,
  commitFitnessSnapshot,
  resetToDefaultData,
  setSyncStatus: externalSetSyncStatus,
  hasPendingReconciliationForUid,
}: UseFitnessSyncProps) {
  const [authState, dispatchAuth] = useReducer(authTransition, initialAuthState);
  const [syncPhase, dispatchSync] = useReducer(syncTransition, initialSyncPhase);
  const [user, setUser] = useState<User | null>(null);
  const [accountResetStatus, setAccountResetStatus] = useState<AccountResetStatus>('idle');
  const [accountResetError, setAccountResetError] = useState<string | null>(null);
  const [redirectAuthError, setRedirectAuthError] = useState<string | null>(null);
  const [domainSyncOverride, setDomainSyncOverride] = useState<{ status: 'failed' | 'offline'; error: string | null } | null>(null);

  const authError = redirectAuthError ?? (authState.status === 'error' ? authState.error : null);

  const loading = authState.status === 'initializing';
  const baseSyncStatus = selectSyncStatus(syncPhase);
  const baseSyncError = selectSyncError(syncPhase);
  const syncStatus = domainSyncOverride ? domainSyncOverride.status : baseSyncStatus;
  const syncError = domainSyncOverride ? domainSyncOverride.error : baseSyncError;

  const externalSetSyncStatusRef = useRef(externalSetSyncStatus);
  externalSetSyncStatusRef.current = externalSetSyncStatus;

  useEffect(() => {
    const mapped = syncStatus === 'offline' ? 'failed' : syncStatus;
    externalSetSyncStatusRef.current?.(mapped);
  }, [syncStatus]);

  const setDomainSyncStatus = useCallback((status: 'idle' | 'syncing' | 'synced' | 'failed' | 'offline') => {
    if (status === 'failed' || status === 'offline') {
      setDomainSyncOverride((prev) => ({ status, error: prev?.error ?? null }));
    } else {
      setDomainSyncOverride(null);
    }
  }, []);

  const setDomainSyncError = useCallback((err: string | null) => {
    if (err === null) {
      setDomainSyncOverride(null);
    } else {
      setDomainSyncOverride((prev) => ({ status: prev?.status ?? 'failed', error: err }));
    }
  }, []);

  const isSyncingRef = useRef(false);
  const queuedSyncRef = useRef<{ uid: string; generation: number } | null>(null);
  const committedUidRef = useRef<string | null>(null);
  const currentUidRef = useRef<string | null>(null);
  const authGenerationRef = useRef(0);
  const authEventSeqRef = useRef(0);
  const resetFencedRef = useRef(false);
  const pendingAuthUserRef = useRef<User | null>(null);
  const pendingReconciliationRef = useRef<{ uid: string; generation: number; record: PendingCloudReconciliation } | null>(null);

  const resetToDefaultDataRef = useRef(resetToDefaultData);
  resetToDefaultDataRef.current = resetToDefaultData;

  const hasPendingReconciliationForUidRef = useRef(hasPendingReconciliationForUid);
  hasPendingReconciliationForUidRef.current = hasPendingReconciliationForUid;

  const isPendingReconcileActive = useCallback((targetUid: string): boolean => {
    if (hasPendingReconciliationForUidRef.current) {
      return hasPendingReconciliationForUidRef.current(targetUid);
    }
    return pendingReconciliationRef.current?.uid === targetUid;
  }, []);

  const publishResolvedAuthUser = useCallback((u: User | null) => {
    const nextUid = u ? u.uid : null;
    if (!committedUidRef.current && nextUid) {
      clearDeletedIdsTracker();
    }
    committedUidRef.current = nextUid;
    currentUidRef.current = nextUid;
    resetFencedRef.current = false;
    pendingReconciliationRef.current = null;
    authGenerationRef.current += 1;
    setAccountResetStatus('idle');
    setAccountResetError(null);
    if (u) {
      setRedirectAuthError(null);
      dispatchAuth({ type: 'AUTH_RESOLVED', user: { uid: u.uid, email: u.email } });
    } else {
      dispatchAuth({ type: 'AUTH_RESOLVED', user: null });
    }
    setUser(u);
  }, []);

  useEffect(() => {
    let isMounted = true;
    getRedirectResult(auth).catch((err) => {
      if (!isMounted) return;
      const message = err?.message || 'Google Sign-In redirect failed. Please try signing in again.';
      setRedirectAuthError(message);
      console.warn('Auth redirect notice:', message);
    });

    const unsubscribeAuth = onAuthStateChanged(auth, async (u) => {
      const eventSeq = ++authEventSeqRef.current;
      const nextUid = u ? u.uid : null;
      const prevCommittedUid = committedUidRef.current;
      const accountChanged = prevCommittedUid !== nextUid || resetFencedRef.current;

      if (accountChanged) {
        dispatchSync({ type: 'ACCOUNT_CHANGED' });
        setDomainSyncOverride(null);
        authGenerationRef.current += 1;
        isSyncingRef.current = false;
        queuedSyncRef.current = null;
        pendingReconciliationRef.current = null;
        currentUidRef.current = null;
      }

      const needsReset = Boolean((prevCommittedUid && prevCommittedUid !== nextUid) || resetFencedRef.current);

      if (needsReset && resetToDefaultDataRef.current) {
        resetFencedRef.current = true;
        pendingAuthUserRef.current = u;
        if (u !== null) {
          setUser(null);
        }
        setAccountResetStatus('resetting');
        setAccountResetError(null);

        try {
          await resetToDefaultDataRef.current(prevCommittedUid ?? undefined);
        } catch (err: any) {
          if (authEventSeqRef.current !== eventSeq) {
            return;
          }
          const msg = err?.message || 'Failed to clear previous account local backups. Please retry.';
          resetFencedRef.current = true;
          currentUidRef.current = null;
          setUser(null);
          setAccountResetStatus('failed');
          setAccountResetError(msg);
          dispatchAuth({ type: 'LOGIN_FAILED', error: msg });
          return;
        }

        if (authEventSeqRef.current !== eventSeq) {
          return;
        }
      }

      if (authEventSeqRef.current !== eventSeq) {
        return;
      }

      publishResolvedAuthUser(u);
    });
    return () => {
      isMounted = false;
      unsubscribeAuth();
    };
  }, [publishResolvedAuthUser]);

  const retryAccountReset = useCallback(async (): Promise<{ success: boolean; error?: string }> => {
    const seq = ++authEventSeqRef.current;
    const targetUser = pendingAuthUserRef.current ?? auth.currentUser ?? null;
    const prevCommittedUid = committedUidRef.current;

    currentUidRef.current = null;
    pendingReconciliationRef.current = null;
    setAccountResetStatus('resetting');
    setAccountResetError(null);
    setRedirectAuthError(null);

    try {
      if (resetToDefaultDataRef.current) {
        await resetToDefaultDataRef.current(prevCommittedUid ?? undefined);
      }
      if (authEventSeqRef.current !== seq) {
        return { success: false, error: 'Superseded by a newer authentication change.' };
      }
      publishResolvedAuthUser(targetUser);
      return { success: true };
    } catch (err: any) {
      if (authEventSeqRef.current !== seq) {
        return { success: false, error: 'Superseded by a newer authentication change.' };
      }
      const msg = err?.message || 'Account isolation retry failed.';
      resetFencedRef.current = true;
      currentUidRef.current = null;
      setUser(null);
      setAccountResetStatus('failed');
      setAccountResetError(msg);
      return { success: false, error: msg };
    }
  }, [publishResolvedAuthUser]);

  const login = useCallback(async () => {
    setRedirectAuthError(null);
    dispatchAuth({ type: 'LOGIN_REQUESTED' });
    try {
      await signInWithGoogle();
    } catch (e: any) {
      dispatchAuth({ type: 'LOGIN_FAILED', error: e?.message || String(e) });
      if (e?.code !== 'auth/popup-closed-by-user' && e?.code !== 'auth/not-configured') {
        console.warn('Sign-in notice:', e?.message || e);
      }
      throw e;
    }
  }, []);

  const logout = useCallback(async () => {
    try {
      setRedirectAuthError(null);
      dispatchAuth({ type: 'LOGOUT_REQUESTED' });
      authGenerationRef.current += 1;
      isSyncingRef.current = false;
      queuedSyncRef.current = null;
      pendingReconciliationRef.current = null;
      currentUidRef.current = null;
      setDomainSyncOverride(null);
      dispatchSync({ type: 'RESET' });
      await auth.signOut();
      dispatchAuth({ type: 'LOGOUT_COMPLETED' });
    } catch (e) {
      console.error('Sign out error:', e);
    }
  }, []);

  useEffect(() => {
    const uid = user?.uid ?? null;
    if (!uid) {
      pendingReconciliationRef.current = null;
      return;
    }
    let active = true;
    const effectGen = authGenerationRef.current;
    getPendingCloudReconciliationFromDb(uid)
      .then((rec) => {
        if (!active || currentUidRef.current !== uid || authGenerationRef.current !== effectGen || resetFencedRef.current) {
          return;
        }
        pendingReconciliationRef.current =
          rec && rec.uid === uid ? { uid, generation: effectGen, record: rec } : null;
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const syncDataBackground = useCallback(async (uid: string) => {
    if (currentUidRef.current !== uid || resetFencedRef.current) {
      return;
    }
    const currentGen = authGenerationRef.current;

    if (isSyncingRef.current) {
      queuedSyncRef.current = { uid, generation: currentGen };
      return;
    }
    isSyncingRef.current = true;
    setDomainSyncOverride(null);
    dispatchSync({ type: 'SYNC_STARTED', uid, generation: currentGen, isInitial: false });

    const isStale = () => authGenerationRef.current !== currentGen || currentUidRef.current !== uid || resetFencedRef.current;

    try {
      await runBackgroundSync({
        uid,
        currentGen,
        isStale,
        resetFencedRef,
        pendingReconciliationRef,
        hasPendingReconciliationForUidRef,
        exerciseDefsRef,
        programsRef,
        routinesRef,
        logsRef,
        appStateRef,
        commitFitnessSnapshot,
        setDomainSyncOverride,
      });

      if (!isStale()) {
        dispatchSync({ type: 'SYNC_SUCCEEDED', uid, generation: currentGen, timestamp: Date.now() });
      }
    } catch (err: any) {
      if (isStale()) {
        return;
      }
      console.error('Background sync error:', err);
      handleFirestoreError(err, OperationType.GET, `users/${uid}`);
      const isOffline =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        err?.code === 'unavailable' ||
        String(err?.message || '').toLowerCase().includes('offline');
      dispatchSync({
        type: 'SYNC_FAILED',
        uid,
        generation: currentGen,
        error: isOffline
          ? 'Operating in offline mode (local-first).'
          : err?.message || 'Cloud synchronization failed. Operating in offline mode.',
        isOffline,
      });
      throw err;
    } finally {
      if (authGenerationRef.current === currentGen) {
        isSyncingRef.current = false;
        const queued = queuedSyncRef.current;
        if (queued && queued.generation === currentGen && queued.uid === currentUidRef.current) {
          queuedSyncRef.current = null;
          const nextUid = queued.uid;
          const nextGen = queued.generation;
          setTimeout(() => {
            if (authGenerationRef.current === nextGen && currentUidRef.current === nextUid) {
              syncDataBackground(nextUid).catch(() => {});
            }
          }, 50);
        }
      }
    }
  }, [exerciseDefsRef, programsRef, routinesRef, logsRef, appStateRef, commitFitnessSnapshot]);

  useRealtimeSyncListeners({
    user,
    resetFencedRef,
    currentUidRef,
    authGenerationRef,
    pendingReconciliationRef,
    syncDataBackground,
    exerciseDefsRef,
    programsRef,
    routinesRef,
    logsRef,
    appStateRef,
    commitFitnessSnapshot,
    setDomainSyncStatus,
    setDomainSyncError,
    isPendingReconcileActive,
    dispatchSync,
  });

  const retrySync = useCallback(() => {
    if (user && !resetFencedRef.current) {
      syncDataBackground(user.uid).catch(() => {});
    }
  }, [user, syncDataBackground]);

  return useMemo(
    () => ({
      user,
      loading,
      syncStatus,
      syncError,
      authError,
      setSyncStatus: setDomainSyncStatus,
      setSyncError: setDomainSyncError,
      login,
      logout,
      retrySync,
      authState,
      syncPhase,
      accountResetStatus,
      accountResetError,
      retryAccountReset,
    }),
    [
      user,
      loading,
      syncStatus,
      syncError,
      authError,
      setDomainSyncStatus,
      setDomainSyncError,
      login,
      logout,
      retrySync,
      authState,
      syncPhase,
      accountResetStatus,
      accountResetError,
      retryAccountReset,
    ]
  );
}
