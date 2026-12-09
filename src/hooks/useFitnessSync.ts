import React, { useState, useEffect, useRef, useCallback, useMemo, useReducer } from 'react';
import { auth, signInWithGoogle, onAuthStateChanged, getRedirectResult, User, deleteField } from '../lib/firebase';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrorHandler';
import { AppState, ExerciseDefinition, Routine, SessionLog, TrainingProgram } from '../types/fitness';
import { authTransition, initialAuthState } from '../state/sync/authMachine';
import { syncTransition, initialSyncPhase, selectSyncStatus, selectSyncError } from '../state/sync/syncMachine';
import { FitnessDatabaseSnapshot, CommitFitnessSnapshotOptions } from './useFitnessData';
import {
  sanitizeExerciseDefinition,
  sanitizeRoutine,
  sanitizeSessionLog,
  sanitizeTrainingProgram,
} from '../utils/fitnessCalculations';
import { migrateV2ToV3 } from '../utils/fitnessMigration';
import {
  readDeletedIdsTracker,
  flushPendingInMemoryTombstones,
  hasTombstonePersistenceFailure,
  getTombstonePersistenceError,
  removeDeletedId,
  removeDeletedWeightDate,
  clearDeletedIdsTracker,
  filterTombstonesExcludingSnapshot,
  resolveLocalCloudRecord,
  mergeDefinitions,
  mergePrograms,
  mergeRoutines,
  mergeLogs,
  mergeAppState,
} from '../utils/fitnessSyncHelpers';
import { getPendingCloudReconciliationFromDb, PendingCloudReconciliation } from '../utils/fitnessBackupDb';
import {
  getExerciseDefinitions,
  getPrograms,
  getRoutines,
  getLegacyWorkouts,
  getLogs,
  getAppState,
  saveExerciseDefinitionsBatch,
  saveProgramsBatch,
  saveRoutinesBatch,
  saveLogsBatch,
  saveAppState,
  deleteBodyWeightFields,
  deleteExerciseDefinition,
  deleteProgram,
  deleteRoutine,
  deleteLegacyWorkout,
  deleteLegacyWorkoutsBatch,
  deleteLog,
  subscribeExerciseDefinitions,
  subscribePrograms,
  subscribeRoutines,
  subscribeLogs,
  subscribeAppState,
} from '../services/fitnessFirestore';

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
      let pendingReconciliation: PendingCloudReconciliation | null = null;
      try {
        const readRecord = await getPendingCloudReconciliationFromDb(uid);
        pendingReconciliation = readRecord && readRecord.uid === uid ? readRecord : null;
      } catch (pendingReadErr: any) {
        const cached = pendingReconciliationRef.current;
        if (cached && cached.uid === uid && cached.generation === currentGen && !resetFencedRef.current) {
          pendingReconciliation = cached.record;
        } else {
          const abortMsg = `Aborted background sync before tombstone purge: pending cloud reconciliation read failed (${pendingReadErr?.message || String(pendingReadErr)})`;
          setDomainSyncOverride({ status: 'failed', error: abortMsg });
          throw new Error(abortMsg);
        }
      }
      if (isStale()) return;
      pendingReconciliationRef.current = pendingReconciliation
        ? { uid, generation: currentGen, record: pendingReconciliation }
        : null;

      // 0. Flush and purge tombstones safely before syncing
      const flushBeforeSync = flushPendingInMemoryTombstones(uid);
      if (!flushBeforeSync.success) {
        const abortMsg = `Aborted background sync: failed to persist pending deletion tombstones (${flushBeforeSync.error || 'storage unavailable'}).`;
        setDomainSyncOverride({ status: 'failed', error: abortMsg });
        throw new Error(abortMsg);
      }
      const rawTrackerRead = readDeletedIdsTracker(uid);
      if (!rawTrackerRead.ok) {
        const abortMsg = `Aborted background sync: deletion tombstone state is unavailable or corrupt (${rawTrackerRead.error}).`;
        setDomainSyncOverride({ status: 'failed', error: abortMsg });
        throw new Error(abortMsg);
      }
      if (hasTombstonePersistenceFailure(uid)) {
        const abortMsg = getTombstonePersistenceError(uid) || 'Aborted background sync: unresolved tombstone persistence failure.';
        setDomainSyncOverride({ status: 'failed', error: abortMsg });
        throw new Error(abortMsg);
      }

      const deletedTracker = filterTombstonesExcludingSnapshot(
        rawTrackerRead.tracker,
        pendingReconciliation?.snapshot
      );
      const purgedDefs = new Set<string>();
      const purgedPrograms = new Set<string>();
      const purgedRoutines = new Set<string>();
      const purgedWorkouts = new Set<string>();
      const purgedLogs = new Set<string>();

      for (const defId of [...deletedTracker.defs]) {
        if (isStale()) return;
        try {
          await deleteExerciseDefinition(uid, defId);
          purgedDefs.add(defId);
          removeDeletedId('defs', defId, uid);
        } catch (e) {
          console.warn(`Cloud deletion failed for def ${defId}, retaining in retry queue:`, e);
        }
      }
      for (const progId of [...deletedTracker.programs]) {
        if (isStale()) return;
        try {
          await deleteProgram(uid, progId);
          purgedPrograms.add(progId);
          removeDeletedId('programs', progId, uid);
        } catch (e) {
          console.warn(`Cloud deletion failed for program ${progId}, retaining in retry queue:`, e);
        }
      }
      for (const routineId of [...deletedTracker.routines]) {
        if (isStale()) return;
        try {
          await deleteRoutine(uid, routineId);
          purgedRoutines.add(routineId);
          removeDeletedId('routines', routineId, uid);
        } catch (e) {
          console.warn(`Cloud deletion failed for routine ${routineId}, retaining in retry queue:`, e);
        }
      }
      for (const woId of [...deletedTracker.workouts]) {
        if (isStale()) return;
        try {
          await deleteLegacyWorkout(uid, woId);
          purgedWorkouts.add(woId);
          removeDeletedId('workouts', woId, uid);
        } catch (e) {
          console.warn(`Cloud deletion failed for legacy workout ${woId}, retaining in retry queue:`, e);
        }
      }
      for (const logId of [...deletedTracker.logs]) {
        if (isStale()) return;
        try {
          await deleteLog(uid, logId);
          purgedLogs.add(logId);
          removeDeletedId('logs', logId, uid);
        } catch (e) {
          console.warn(`Cloud deletion failed for log ${logId}, retaining in retry queue:`, e);
        }
      }

      if (isStale()) return;

      // Parallel download (including compatibility check on legacy /workouts sub-collection)
      const [rawCloudDefs, rawCloudPrograms, rawCloudRoutines, rawCloudLegacyWorkouts, rawCloudLogs, rawCloudState] =
        await Promise.all([
          getExerciseDefinitions(uid),
          getPrograms(uid),
          getRoutines(uid),
          getLegacyWorkouts(uid).catch(() => []),
          getLogs(uid),
          getAppState(uid),
        ]);

      if (isStale()) return;

      try {
        const refreshed = await getPendingCloudReconciliationFromDb(uid);
        pendingReconciliation = refreshed && refreshed.uid === uid ? refreshed : null;
      } catch {}
      if (isStale()) return;
      pendingReconciliationRef.current = pendingReconciliation
        ? { uid, generation: currentGen, record: pendingReconciliation }
        : null;

      if (pendingReconciliation || hasPendingReconciliationForUidRef.current?.(uid)) {
        if (!isStale()) {
          dispatchSync({ type: 'SYNC_SUCCEEDED', uid, generation: currentGen, timestamp: Date.now() });
        }
        return;
      }

      const refreshedTrackerRead = readDeletedIdsTracker(uid);
      if (!refreshedTrackerRead.ok || hasTombstonePersistenceFailure(uid)) {
        const abortMsg =
          (!refreshedTrackerRead.ok ? refreshedTrackerRead.error : null) ||
          getTombstonePersistenceError(uid) ||
          'Aborted cloud reconciliation: tombstone tracker became unreadable or invalid.';
        setDomainSyncOverride({ status: 'failed', error: abortMsg });
        throw new Error(abortMsg);
      }

      const baseActiveTracker = filterTombstonesExcludingSnapshot(
        refreshedTrackerRead.tracker,
        pendingReconciliation?.snapshot
      );
      const activeTracker = {
        defs: Array.from(new Set([...baseActiveTracker.defs, ...purgedDefs])),
        programs: Array.from(new Set([...baseActiveTracker.programs, ...purgedPrograms])),
        routines: Array.from(new Set([...baseActiveTracker.routines, ...purgedRoutines])),
        workouts: Array.from(new Set([...baseActiveTracker.workouts, ...purgedWorkouts])),
        logs: Array.from(new Set([...baseActiveTracker.logs, ...purgedLogs])),
        weightDates: baseActiveTracker.weightDates || {},
      };

      let effectiveCloudDefs = rawCloudDefs.filter((d) => !activeTracker.defs.includes(d.id));
      let effectiveCloudPrograms = rawCloudPrograms.filter((p) => !activeTracker.programs.includes(p.id));
      let effectiveCloudRoutines = rawCloudRoutines.filter((r) => !activeTracker.routines.includes(r.id));
      let effectiveCloudState = rawCloudState;
      let effectiveCloudLogsMap: Record<string, SessionLog> = {};
      Object.entries(rawCloudLogs || {}).forEach(([id, l]) => {
        if (!activeTracker.logs.includes(id)) {
          effectiveCloudLogsMap[id] = l as SessionLog;
        }
      });

      // Legacy v2 cloud migration check (idempotent, never destroys legacy workouts before canonical persistence is confirmed)
      const legacyCloudWorkoutsToCleanup: string[] = [];
      let migratedLegacyFromCloud = false;

      if (rawCloudLegacyWorkouts.length > 0) {
        const canonicalRoutineIdSet = new Set([
          ...rawCloudRoutines.map((r) => r.id),
          ...activeTracker.routines,
          ...activeTracker.workouts,
        ]);
        const unmigratedWorkouts = rawCloudLegacyWorkouts.filter((w) => !canonicalRoutineIdSet.has(w.id));

        if (rawCloudPrograms.length === 0 && rawCloudRoutines.length === 0 && unmigratedWorkouts.length > 0) {
          // Account has not yet migrated on cloud: convert full v2 cloud dataset deterministically
          const migrated = migrateV2ToV3({
            defs: effectiveCloudDefs,
            workouts: unmigratedWorkouts,
            logs: effectiveCloudLogsMap,
            appState: effectiveCloudState,
          });
          effectiveCloudDefs = migrated.defs;
          effectiveCloudPrograms = migrated.programs;
          effectiveCloudRoutines = migrated.routines;
          effectiveCloudLogsMap = migrated.logs;
          effectiveCloudState = migrated.appState;
          migratedLegacyFromCloud = true;
        } else if (unmigratedWorkouts.length > 0) {
          // Partial coexistence: upgrade any unmigrated legacy workouts into canonical routines without creating a second default program
          const partialMigrated = migrateV2ToV3({
            defs: effectiveCloudDefs,
            workouts: unmigratedWorkouts,
            logs: effectiveCloudLogsMap,
            appState: effectiveCloudState,
          });
          effectiveCloudRoutines = [...effectiveCloudRoutines, ...partialMigrated.routines];
          migratedLegacyFromCloud = true;
        }

        // Only eligible for cleanup AFTER canonical programs/routines writes succeed
        rawCloudLegacyWorkouts.forEach((w) => legacyCloudWorkoutsToCleanup.push(w.id));
      }

      // 1. Deterministic App State Sync
      const {
        merged: mergedState,
        needsUpload: stateNeedsUpload,
        deletedWeightDatesToSync,
        deletedWeightTimestamps,
        clearedCloudWeightMarkers,
        clearedWeightTombstones,
      } = mergeAppState(appStateRef.current, effectiveCloudState, activeTracker.weightDates);

      if (stateNeedsUpload || migratedLegacyFromCloud || clearedCloudWeightMarkers.length > 0) {
        if (isStale()) return;
        if (clearedCloudWeightMarkers.length > 0) {
          const deletedWeightMarkersPatch: Record<string, number | ReturnType<typeof deleteField>> = {
            ...(stateNeedsUpload || migratedLegacyFromCloud ? mergedState.deletedWeightDates || {} : {}),
          };
          clearedCloudWeightMarkers.forEach((date) => {
            deletedWeightMarkersPatch[date] = deleteField();
          });
          const appStateUploadPayload =
            stateNeedsUpload || migratedLegacyFromCloud
              ? { ...mergedState, deletedWeightDates: deletedWeightMarkersPatch }
              : {
                  updatedAt: mergedState.updatedAt || Date.now(),
                  deletedWeightDates: deletedWeightMarkersPatch,
                };
          await saveAppState(uid, appStateUploadPayload, true);
        } else {
          await saveAppState(uid, mergedState, true);
        }
      }
      if (deletedWeightDatesToSync.length > 0) {
        if (isStale()) return;
        await deleteBodyWeightFields(
          uid,
          deletedWeightDatesToSync,
          mergedState.updatedAt || Date.now(),
          deletedWeightTimestamps
        );
        deletedWeightDatesToSync.forEach((date) => {
          removeDeletedWeightDate(date, uid);
        });
      }
      if (clearedWeightTombstones.length > 0) {
        clearedWeightTombstones.forEach((date) => {
          removeDeletedWeightDate(date, uid);
        });
      }

      // 2. Deterministic Defs Sync
      const { merged: mergedDefs, toUpload: defsToUpload } = mergeDefinitions(
        exerciseDefsRef.current,
        effectiveCloudDefs,
        activeTracker.defs
      );
      if (defsToUpload.length > 0) {
        if (isStale()) return;
        await saveExerciseDefinitionsBatch(uid, defsToUpload);
      }

      // 3. Deterministic Programs Sync
      const { merged: mergedPrograms, toUpload: programsToUpload } = mergePrograms(
        programsRef.current,
        effectiveCloudPrograms,
        activeTracker.programs
      );
      const cloudProgramsToPersist = migratedLegacyFromCloud
        ? Array.from(new Map([...effectiveCloudPrograms, ...programsToUpload].map((p) => [p.id, p])).values())
        : programsToUpload;
      if (cloudProgramsToPersist.length > 0) {
        if (isStale()) return;
        await saveProgramsBatch(uid, cloudProgramsToPersist);
      }

      // 4. Deterministic Routines Sync
      const { merged: mergedRoutines, toUpload: routinesToUpload } = mergeRoutines(
        routinesRef.current,
        effectiveCloudRoutines,
        activeTracker.routines
      );
      const cloudRoutinesToPersist = migratedLegacyFromCloud
        ? Array.from(new Map([...effectiveCloudRoutines, ...routinesToUpload].map((r) => [r.id, r])).values())
        : routinesToUpload;
      if (cloudRoutinesToPersist.length > 0) {
        if (isStale()) return;
        await saveRoutinesBatch(uid, cloudRoutinesToPersist);
      }

      // 5. Deterministic Logs Sync
      const { merged: mergedLogs, toUpload: logsToUpload } = mergeLogs(
        logsRef.current,
        effectiveCloudLogsMap,
        activeTracker.logs
      );
      if (Object.keys(logsToUpload).length > 0) {
        if (isStale()) return;
        await saveLogsBatch(uid, logsToUpload);
      }

      if (isStale()) return;

      // Commit canonical local snapshot BEFORE deleting any legacy cloud workouts
      const commitResult = commitFitnessSnapshot(
        {
          appState: mergedState,
          exerciseDefinitions: mergedDefs,
          programs: mergedPrograms,
          routines: mergedRoutines,
          logs: mergedLogs,
        },
        pendingReconciliation ? { preserveResetOrigin: true } : undefined
      );
      if (!commitResult || commitResult.success !== true) {
        const commitErrMsg = 'Local snapshot commit returned unsuccessful result during background sync.';
        setDomainSyncOverride({ status: 'failed', error: commitErrMsg });
        throw new Error(commitErrMsg);
      }

      // 6. Clean up legacy /workouts documents ONLY after canonical programs & routines are persisted locally and in cloud
      if (legacyCloudWorkoutsToCleanup.length > 0 && mergedRoutines.length >= 0 && mergedPrograms.length >= 0) {
        try {
          await deleteLegacyWorkoutsBatch(uid, legacyCloudWorkoutsToCleanup);
        } catch (cleanupErr) {
          console.warn('Non-fatal error cleaning up migrated legacy cloud workouts:', cleanupErr);
        }
      }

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

  // Realtime Listeners
  useEffect(() => {
    if (!user || resetFencedRef.current) return;

    let isMounted = true;
    let retryTimeoutId: any = null;

    const isListenerValid = () => isMounted && currentUidRef.current === user.uid && !resetFencedRef.current;

    const executeWithRetry = async (retriesLeft = 3, delayMs = 2000, attempt = 1) => {
      if (!isListenerValid()) return;
      try {
        await syncDataBackground(user.uid);
      } catch (err: any) {
        if (!isListenerValid()) return;

        const isOffline =
          (typeof navigator !== 'undefined' && !navigator.onLine) ||
          err?.code === 'unavailable' ||
          (err?.message || '').toLowerCase().includes('offline');

        if (isOffline) {
          if (isListenerValid()) {
            dispatchSync({
              type: 'SYNC_FAILED',
              uid: user.uid,
              generation: authGenerationRef.current,
              error: 'Working offline. Synchronization will resume when connection is restored.',
              isOffline: true,
            });
          }
          return;
        }

        if (retriesLeft > 1 && isMounted) {
          const nextRetryAt = Date.now() + delayMs;
          dispatchSync({
            type: 'RETRY_SCHEDULED',
            uid: user.uid,
            attempt,
            nextRetryAt,
          });
          retryTimeoutId = setTimeout(() => executeWithRetry(retriesLeft - 1, delayMs * 2, attempt + 1), delayMs);
        } else if (isListenerValid()) {
          dispatchSync({
            type: 'SYNC_FAILED',
            uid: user.uid,
            generation: authGenerationRef.current,
            error: 'Cloud synchronization failed.',
          });
        }
      }
    };

    executeWithRetry();

    const readActiveTombstonesOrPause = () => {
      if (hasTombstonePersistenceFailure(user.uid)) {
        setDomainSyncStatus('failed');
        setDomainSyncError(
          getTombstonePersistenceError(user.uid) ||
            'Deletion tombstone state is unavailable; cloud sync is paused to prevent deleted records from reappearing.'
        );
        return null;
      }
      const res = readDeletedIdsTracker(user.uid);
      if (!res.ok) {
        setDomainSyncStatus('failed');
        setDomainSyncError(res.error);
        return null;
      }
      const cachedPending = pendingReconciliationRef.current;
      return filterTombstonesExcludingSnapshot(
        res.tracker,
        cachedPending?.uid === user.uid ? cachedPending.record.snapshot : undefined
      );
    };

    const unsubDefs = subscribeExerciseDefinitions(
      user.uid,
      (changes) => {
        if (!isListenerValid() || isPendingReconcileActive(user.uid)) return;
        const activeTracker = readActiveTombstonesOrPause();
        if (!activeTracker) return;
        let hasChanges = false;
        const current = [...exerciseDefsRef.current];
        const tombstones = activeTracker.defs;
        changes.forEach((change) => {
          const id = change.doc.id;
          const isTombstoned = tombstones.includes(id);
          if (change.type === 'added' || change.type === 'modified') {
            const cloudDef = sanitizeExerciseDefinition(change.doc.data(), id);
            const idx = current.findIndex((d) => d.id === id);
            const localDef = idx !== -1 ? current[idx] : null;
            const result = resolveLocalCloudRecord(localDef, cloudDef, isTombstoned);

            if (result.winner === 'cloud' && result.resolved) {
              if (idx === -1) current.push(result.resolved);
              else current[idx] = result.resolved;
              hasChanges = true;
            } else if (result.winner === 'tombstone' && idx !== -1) {
              current.splice(idx, 1);
              hasChanges = true;
            }
          } else if (change.type === 'removed') {
            const idx = current.findIndex((d) => d.id === id);
            if (idx !== -1 && !change.doc.metadata.hasPendingWrites) {
              current.splice(idx, 1);
              hasChanges = true;
            }
          }
        });
        if (hasChanges) {
          try {
            const commitResult = commitFitnessSnapshot({ exerciseDefinitions: current });
            if (!commitResult || commitResult.success !== true) {
              setDomainSyncStatus('failed');
              setDomainSyncError('Cloud exercise update received, but local storage commit failed.');
            }
          } catch (err) {
            console.error('Failed persisting realtime exercise definitions:', err);
            setDomainSyncStatus('failed');
            setDomainSyncError('Cloud exercise update received, but local storage commit failed.');
          }
        }
      },
      (err) => {
        if (!isListenerValid()) return;
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/exerciseDefinitions`);
      }
    );

    const unsubPrograms = subscribePrograms(
      user.uid,
      (changes) => {
        if (!isListenerValid() || isPendingReconcileActive(user.uid)) return;
        const activeTracker = readActiveTombstonesOrPause();
        if (!activeTracker) return;
        let hasChanges = false;
        const current = [...programsRef.current];
        const tombstones = activeTracker.programs;
        changes.forEach((change) => {
          const id = change.doc.id;
          const isTombstoned = tombstones.includes(id);
          if (change.type === 'added' || change.type === 'modified') {
            const cloudP = sanitizeTrainingProgram(change.doc.data(), id);
            const idx = current.findIndex((p) => p.id === id);
            const localP = idx !== -1 ? current[idx] : null;
            const result = resolveLocalCloudRecord(localP, cloudP, isTombstoned);

            if (result.winner === 'cloud' && result.resolved) {
              if (idx === -1) current.push(result.resolved);
              else current[idx] = result.resolved;
              hasChanges = true;
            } else if (result.winner === 'tombstone' && idx !== -1) {
              current.splice(idx, 1);
              hasChanges = true;
            }
          } else if (change.type === 'removed') {
            const idx = current.findIndex((p) => p.id === id);
            if (idx !== -1 && !change.doc.metadata.hasPendingWrites) {
              current.splice(idx, 1);
              hasChanges = true;
            }
          }
        });
        if (hasChanges) {
          try {
            const commitResult = commitFitnessSnapshot({ programs: current });
            if (!commitResult || commitResult.success !== true) {
              setDomainSyncStatus('failed');
              setDomainSyncError('Cloud program update received, but local storage commit failed.');
            }
          } catch (err) {
            console.error('Failed persisting realtime programs:', err);
            setDomainSyncStatus('failed');
            setDomainSyncError('Cloud program update received, but local storage commit failed.');
          }
        }
      },
      (err) => {
        if (!isListenerValid()) return;
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/programs`);
      }
    );

    const unsubRoutines = subscribeRoutines(
      user.uid,
      (changes) => {
        if (!isListenerValid() || isPendingReconcileActive(user.uid)) return;
        const activeTracker = readActiveTombstonesOrPause();
        if (!activeTracker) return;
        let hasChanges = false;
        const current = [...routinesRef.current];
        const tombstones = activeTracker.routines;
        changes.forEach((change) => {
          const id = change.doc.id;
          const isTombstoned = tombstones.includes(id);
          if (change.type === 'added' || change.type === 'modified') {
            const cloudR = sanitizeRoutine(change.doc.data(), id);
            const idx = current.findIndex((r) => r.id === id);
            const localR = idx !== -1 ? current[idx] : null;
            const result = resolveLocalCloudRecord(localR, cloudR, isTombstoned);

            if (result.winner === 'cloud' && result.resolved) {
              if (idx === -1) current.push(result.resolved);
              else current[idx] = result.resolved;
              hasChanges = true;
            } else if (result.winner === 'tombstone' && idx !== -1) {
              current.splice(idx, 1);
              hasChanges = true;
            }
          } else if (change.type === 'removed') {
            const idx = current.findIndex((r) => r.id === id);
            if (idx !== -1 && !change.doc.metadata.hasPendingWrites) {
              current.splice(idx, 1);
              hasChanges = true;
            }
          }
        });
        if (hasChanges) {
          try {
            const commitResult = commitFitnessSnapshot({ routines: current });
            if (!commitResult || commitResult.success !== true) {
              setDomainSyncStatus('failed');
              setDomainSyncError('Cloud routine update received, but local storage commit failed.');
            }
          } catch (err) {
            console.error('Failed persisting realtime routines:', err);
            setDomainSyncStatus('failed');
            setDomainSyncError('Cloud routine update received, but local storage commit failed.');
          }
        }
      },
      (err) => {
        if (!isListenerValid()) return;
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/routines`);
      }
    );

    const unsubLogs = subscribeLogs(
      user.uid,
      (changes) => {
        if (!isListenerValid() || isPendingReconcileActive(user.uid)) return;
        const activeTracker = readActiveTombstonesOrPause();
        if (!activeTracker) return;
        let hasChanges = false;
        const current = { ...logsRef.current };
        const tombstones = activeTracker.logs;
        changes.forEach((change) => {
          const id = change.doc.id;
          const isTombstoned = tombstones.includes(id);
          if (change.type === 'added' || change.type === 'modified') {
            const cloudVal: SessionLog = sanitizeSessionLog({ ...change.doc.data(), id });
            const localL = current[id] || null;
            const result = resolveLocalCloudRecord(localL, cloudVal, isTombstoned);

            if (result.winner === 'cloud' && result.resolved) {
              current[id] = result.resolved;
              hasChanges = true;
            } else if (result.winner === 'tombstone' && current[id]) {
              delete current[id];
              hasChanges = true;
            }
          } else if (change.type === 'removed') {
            if (current[id] && !change.doc.metadata.hasPendingWrites) {
              delete current[id];
              hasChanges = true;
            }
          }
        });
        if (hasChanges) {
          try {
            const commitResult = commitFitnessSnapshot({ logs: current });
            if (!commitResult || commitResult.success !== true) {
              setDomainSyncStatus('failed');
              setDomainSyncError('Cloud log update received, but local storage commit failed.');
            }
          } catch (err) {
            console.error('Failed persisting realtime logs:', err);
            setDomainSyncStatus('failed');
            setDomainSyncError('Cloud log update received, but local storage commit failed.');
          }
        }
      },
      (err) => {
        if (!isListenerValid()) return;
        handleFirestoreError(err, OperationType.LIST, `users/${user.uid}/logs`);
      }
    );

    const unsubState = subscribeAppState(
      user.uid,
      (cloudState, hasPendingWrites) => {
        if (!isListenerValid() || isPendingReconcileActive(user.uid)) return;
        if (!hasPendingWrites && cloudState) {
          const activeTracker = readActiveTombstonesOrPause();
          if (!activeTracker) return;
          const localState = appStateRef.current;
          const { merged } = mergeAppState(localState, cloudState, activeTracker.weightDates || {});
          if (JSON.stringify(localState) !== JSON.stringify(merged)) {
            try {
              const commitResult = commitFitnessSnapshot({ appState: merged });
              if (!commitResult || commitResult.success !== true) {
                setDomainSyncStatus('failed');
                setDomainSyncError('Cloud profile update received, but local storage commit failed.');
              }
            } catch (err) {
              console.error('Failed persisting realtime appState:', err);
              setDomainSyncStatus('failed');
              setDomainSyncError('Cloud profile update received, but local storage commit failed.');
            }
          }
        }
      },
      (err) => {
        if (!isListenerValid()) return;
        handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      }
    );

    const handleOnline = () => executeWithRetry();
    window.addEventListener('online', handleOnline);

    return () => {
      isMounted = false;
      window.removeEventListener('online', handleOnline);
      if (unsubDefs) unsubDefs();
      if (unsubPrograms) unsubPrograms();
      if (unsubRoutines) unsubRoutines();
      if (unsubLogs) unsubLogs();
      if (unsubState) unsubState();
      if (retryTimeoutId) clearTimeout(retryTimeoutId);
    };
  }, [
    user,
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
  ]);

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
