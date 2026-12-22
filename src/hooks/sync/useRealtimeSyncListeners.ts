import { Dispatch, MutableRefObject, useEffect } from 'react';
import { User } from '../../lib/firebase';
import { handleFirestoreError, OperationType } from '../../lib/firestoreErrorHandler';
import { AppState, ExerciseDefinition, Routine, SessionLog, TrainingProgram } from '../../types/fitness';
import { SyncEvent } from '../../state/sync/syncMachine';
import { FitnessDatabaseSnapshot, CommitFitnessSnapshotOptions } from '../useFitnessData';
import {
  sanitizeExerciseDefinition,
  sanitizeRoutine,
  sanitizeSessionLog,
  sanitizeTrainingProgram,
} from '../../utils/fitnessCalculations';
import {
  readDeletedIdsTracker,
  hasTombstonePersistenceFailure,
  getTombstonePersistenceError,
  filterTombstonesExcludingSnapshot,
  resolveLocalCloudRecord,
  mergeAppState,
} from '../../utils/fitnessSyncHelpers';
import { PendingCloudReconciliation } from '../../utils/fitnessBackupDb';
import {
  subscribeExerciseDefinitions,
  subscribePrograms,
  subscribeRoutines,
  subscribeLogs,
  subscribeAppState,
} from '../../services/fitnessFirestore';

interface UseRealtimeSyncListenersParams {
  user: User | null;
  resetFencedRef: MutableRefObject<boolean>;
  currentUidRef: MutableRefObject<string | null>;
  authGenerationRef: MutableRefObject<number>;
  pendingReconciliationRef: MutableRefObject<{ uid: string; generation: number; record: PendingCloudReconciliation } | null>;
  syncDataBackground: (uid: string) => Promise<void>;
  exerciseDefsRef: MutableRefObject<ExerciseDefinition[]>;
  programsRef: MutableRefObject<TrainingProgram[]>;
  routinesRef: MutableRefObject<Routine[]>;
  logsRef: MutableRefObject<Record<string, SessionLog>>;
  appStateRef: MutableRefObject<AppState>;
  commitFitnessSnapshot: (
    partialSnapshot: Partial<FitnessDatabaseSnapshot>,
    options?: CommitFitnessSnapshotOptions
  ) => { success: boolean; snapshot: FitnessDatabaseSnapshot };
  setDomainSyncStatus: (status: 'idle' | 'syncing' | 'synced' | 'failed' | 'offline') => void;
  setDomainSyncError: (err: string | null) => void;
  isPendingReconcileActive: (targetUid: string) => boolean;
  dispatchSync: Dispatch<SyncEvent>;
}

/**
 * Manages Firestore realtime listeners, exponential backoff sync retries,
 * and online reconnection triggers for the active authenticated user.
 */
export function useRealtimeSyncListeners({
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
}: UseRealtimeSyncListenersParams): void {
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
    resetFencedRef,
    currentUidRef,
    authGenerationRef,
    pendingReconciliationRef,
    dispatchSync,
  ]);
}
