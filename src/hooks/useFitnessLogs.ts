import React, { useCallback, useMemo } from 'react';
import { User } from 'firebase/auth';
import { AppState, ExerciseDefinition, Routine, SessionLog, TrainingProgram } from '../types/fitness';
import { deleteField } from '../lib/firebase';
import {
  getTombstonePersistenceError,
  hasTombstonePersistenceFailure,
  readDeletedIdsTracker,
  removeDeletedId,
  removeDeletedWeightDate,
  trackDeletedId,
  trackDeletedWeightDate,
} from '../utils/fitnessSyncHelpers';
import {
  deleteBodyWeightFields,
  deleteLog as deleteLogFirestore,
  deleteLogsBatch,
  saveAppState,
  saveLog,
  saveProgram,
} from '../services/fitnessFirestore';
import { handleFirestoreError, OperationType } from '../lib/firestoreErrorHandler';
import { BODY_WEIGHT_LIMITS, isValidCalendarDate, normalizeWeightEntry, sanitizeSessionLog } from '../utils/fitnessCalculations';
import { FitnessDatabaseSnapshot } from './useFitnessData';
import { PushAutoBackup } from './useFitnessBackups';

export interface AddLogResult {
  success: boolean;
  localPersisted: boolean;
  cloudPersisted: boolean;
  cloudAttempted: boolean;
  error?: string;
}

interface UseFitnessLogsProps {
  user: User | null;
  logsRef: React.MutableRefObject<Record<string, SessionLog>>;
  appStateRef: React.MutableRefObject<AppState>;
  programsRef: React.MutableRefObject<TrainingProgram[]>;
  routinesRef: React.MutableRefObject<Routine[]>;
  exerciseDefsRef: React.MutableRefObject<ExerciseDefinition[]>;
  commitFitnessSnapshot: (partialSnapshot: Partial<FitnessDatabaseSnapshot>) => {
    success: boolean;
    snapshot: FitnessDatabaseSnapshot;
  };
  pushAutoBackup: PushAutoBackup;
  setSyncStatus: (status: 'idle' | 'syncing' | 'synced' | 'failed' | 'offline') => void;
  setSyncError: (err: string | null) => void;
}

export function useFitnessLogs({
  user,
  logsRef,
  appStateRef,
  programsRef,
  routinesRef,
  exerciseDefsRef,
  commitFitnessSnapshot,
  pushAutoBackup,
  setSyncStatus,
  setSyncError,
}: UseFitnessLogsProps) {
  const addLog = useCallback(
    async (logId: string, logOriginal: SessionLog): Promise<AddLogResult> => {
      const now = Date.now();
      const log = sanitizeSessionLog({ ...logOriginal, id: logId, updatedAt: now });
      const nextLogs = { ...logsRef.current, [logId]: log };

      try {
        const commitResult = commitFitnessSnapshot({ logs: nextLogs });
        if (!commitResult || !commitResult.success) {
          return {
            success: false,
            localPersisted: false,
            cloudPersisted: false,
            cloudAttempted: !!user,
            error: 'Local snapshot commit did not report success.',
          };
        }
      } catch (localErr: any) {
        console.error('Failed to commit log to local storage:', localErr);
        const errMsg = localErr?.message || String(localErr);
        return {
          success: false,
          localPersisted: false,
          cloudPersisted: false,
          cloudAttempted: !!user,
          error: errMsg,
        };
      }

      void pushAutoBackup(
        programsRef.current,
        routinesRef.current,
        nextLogs,
        appStateRef.current,
        'auto-session',
        `Logged session: ${log.routineSnapshot?.name || logId}`,
        exerciseDefsRef.current
      );

      let cloudPersisted = false;
      const cloudAttempted = !!user;
      if (user) {
        try {
          await saveLog(user.uid, logId, log);
          cloudPersisted = true;
        } catch (cloudErr: any) {
          console.error('Cloud synchronization failed for log:', cloudErr);
          const path = `users/${user.uid}/logs/${logId}`;
          handleFirestoreError(cloudErr, OperationType.WRITE, path);
          setSyncStatus('failed');
          setSyncError('Logged workout locally, but cloud sync failed.');
        }
      }

      return {
        success: true,
        localPersisted: true,
        cloudPersisted,
        cloudAttempted,
      };
    },
    [user, logsRef, programsRef, routinesRef, exerciseDefsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  const deleteLog = useCallback(
    async (logId: string): Promise<void> => {
      const nextLogs = { ...logsRef.current };
      delete nextLogs[logId];

      const commitRes = commitFitnessSnapshot({ logs: nextLogs });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when deleting log.');
      }
      const tombRes = trackDeletedId('logs', logId, user?.uid);
      void pushAutoBackup(
        programsRef.current,
        routinesRef.current,
        nextLogs,
        appStateRef.current,
        'auto-edit',
        `Deleted log: ${logId}`,
        exerciseDefsRef.current
      );

      if (user) {
        try {
          await deleteLogFirestore(user.uid, logId);
          removeDeletedId('logs', logId, user.uid);
          if (!tombRes.success && hasTombstonePersistenceFailure(user.uid)) {
            setSyncStatus('failed');
            setSyncError(getTombstonePersistenceError(user.uid) || 'Deletion marker storage is unavailable.');
          }
        } catch (error) {
          console.error('Failed to delete log from cloud', error);
          const path = `users/${user.uid}/logs/${logId}`;
          handleFirestoreError(error, OperationType.DELETE, path);
          setSyncStatus('failed');
          setSyncError(
            tombRes.success
              ? 'Deleted log locally, but cloud sync failed.'
              : 'Deleted log locally, but failed to save deletion marker for cloud sync. Cloud sync is paused to prevent deleted records from reappearing.'
          );
        }
      }
    },
    [user, logsRef, programsRef, routinesRef, exerciseDefsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]
  );

  const resetLogs = useCallback(async (): Promise<void> => {
    const currentLogsSnapshot = logsRef.current;
    const currentLogIds = Object.keys(currentLogsSnapshot);
    void pushAutoBackup(
      programsRef.current,
      routinesRef.current,
      currentLogsSnapshot,
      appStateRef.current,
      'manual',
      'Pre-Purge Auto Backup',
      exerciseDefsRef.current
    );

    const commitRes = commitFitnessSnapshot({ logs: {} });
    if (!commitRes || commitRes.success !== true) {
      throw new Error('Local snapshot commit did not report success when resetting logs.');
    }
    let allTombstonesPersisted = true;
    currentLogIds.forEach((id) => {
      const res = trackDeletedId('logs', id, user?.uid);
      if (!res.success) allTombstonesPersisted = false;
    });

    if (user) {
      try {
        await deleteLogsBatch(user.uid, currentLogIds);
        currentLogIds.forEach((id) => removeDeletedId('logs', id, user.uid));
        if (!allTombstonesPersisted && hasTombstonePersistenceFailure(user.uid)) {
          setSyncStatus('failed');
          setSyncError(getTombstonePersistenceError(user.uid) || 'Deletion marker storage is unavailable.');
        }
      } catch (error) {
        console.error('Failed to flush logs in cloud', error);
        handleFirestoreError(error, OperationType.DELETE, `users/${user.uid}/logs`);
        setSyncStatus('failed');
        setSyncError(
          allTombstonesPersisted
            ? 'Reset logs locally, but cloud sync failed.'
            : 'Reset logs locally, but failed to save deletion markers for cloud sync. Cloud sync is paused to prevent deleted records from reappearing.'
        );
      }
    }
  }, [user, logsRef, programsRef, routinesRef, exerciseDefsRef, appStateRef, commitFitnessSnapshot, pushAutoBackup, setSyncStatus, setSyncError]);

  const updateCycleStart = useCallback(
    async (date: string): Promise<void> => {
      if (!isValidCalendarDate(date)) return;
      const now = Date.now();
      const nextState: AppState = {
        ...appStateRef.current,
        cycleStart: date,
        cycleStartUpdatedAt: now,
        updatedAt: now,
      };

      const activeId = appStateRef.current.activeProgramId;
      let updatedActiveProg: TrainingProgram | undefined;
      const nextPrograms = activeId
        ? programsRef.current.map((p) => {
            if (p.id === activeId && p.schedule.mode === 'rotation') {
              updatedActiveProg = {
                ...p,
                schedule: {
                  ...p.schedule,
                  anchorDate: date,
                },
                updatedAt: now,
              };
              return updatedActiveProg;
            }
            return p;
          })
        : undefined;

      const commitRes = commitFitnessSnapshot({
        appState: nextState,
        ...(updatedActiveProg && nextPrograms ? { programs: nextPrograms } : {}),
      });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when updating cycle start.');
      }

      if (user) {
        try {
          await saveAppState(user.uid, { cycleStart: date, cycleStartUpdatedAt: now, updatedAt: now }, true);
          if (updatedActiveProg) {
            await saveProgram(user.uid, updatedActiveProg);
          }
        } catch (error) {
          console.error('Failed to update cycle start in cloud', error);
          handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
          setSyncStatus('failed');
          setSyncError('Updated cycle start locally, but cloud sync failed.');
        }
      }
    },
    [user, appStateRef, programsRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  const logBodyWeight = useCallback(
    async (date: string, weightKg: number): Promise<void> => {
      if (!Number.isFinite(weightKg) || weightKg < BODY_WEIGHT_LIMITS.min || weightKg > BODY_WEIGHT_LIMITS.max) {
        return;
      }
      const roundedWeight = Math.round(weightKg * 100) / 100;
      const currentAppState = appStateRef.current;
      const existingMarkerTs = currentAppState.deletedWeightDates?.[date];
      const trackerRead = readDeletedIdsTracker(user?.uid);
      const localTombstoneTs = trackerRead.ok ? trackerRead.tracker.weightDates?.[date] : undefined;
      const now = Math.max(
        Date.now(),
        typeof existingMarkerTs === 'number' && Number.isFinite(existingMarkerTs) ? existingMarkerTs + 1 : 0,
        typeof localTombstoneTs === 'number' && Number.isFinite(localTombstoneTs) ? localTombstoneTs + 1 : 0
      );
      const weightEntry = { weight: roundedWeight, updatedAt: now };
      const nextDeletedWeightDates = { ...(currentAppState.deletedWeightDates || {}) };
      delete nextDeletedWeightDates[date];
      const preservedCycleTs =
        currentAppState.cycleStartUpdatedAt !== undefined
          ? currentAppState.cycleStartUpdatedAt
          : currentAppState.updatedAt ?? 0;
      const nextState: AppState = {
        ...currentAppState,
        ...(currentAppState.cycleStart ? { cycleStartUpdatedAt: preservedCycleTs } : {}),
        weightLog: { ...(currentAppState.weightLog || {}), [date]: weightEntry },
        updatedAt: now,
      };
      if (Object.keys(nextDeletedWeightDates).length > 0) {
        nextState.deletedWeightDates = nextDeletedWeightDates;
      } else {
        delete nextState.deletedWeightDates;
      }

      const commitRes = commitFitnessSnapshot({ appState: nextState });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when logging body weight.');
      }
      removeDeletedWeightDate(date, user?.uid);

      if (user) {
        try {
          await saveAppState(
            user.uid,
            {
              weightLog: { [date]: weightEntry },
              deletedWeightDates: { [date]: deleteField() },
              updatedAt: now,
            },
            true
          );
        } catch (error) {
          console.error('Failed to log body weight in cloud', error);
          handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
          setSyncStatus('failed');
          setSyncError('Logged body weight locally, but cloud sync failed.');
        }
      }
    },
    [user, appStateRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  const deleteBodyWeight = useCallback(
    async (date: string): Promise<void> => {
      const currentAppState = appStateRef.current;
      const existingRaw = currentAppState.weightLog?.[date];
      const existingNorm = normalizeWeightEntry(existingRaw, currentAppState.updatedAt ?? 0);
      const existingMarkerTs = currentAppState.deletedWeightDates?.[date];
      const now = Math.max(
        Date.now(),
        existingNorm?.updatedAt ?? 0,
        typeof existingMarkerTs === 'number' && Number.isFinite(existingMarkerTs) ? existingMarkerTs : 0
      );
      const nextLog = { ...(currentAppState.weightLog || {}) };
      delete nextLog[date];
      const nextDeletedWeightDates = {
        ...(currentAppState.deletedWeightDates || {}),
        [date]: now,
      };
      const preservedCycleTs =
        currentAppState.cycleStartUpdatedAt !== undefined
          ? currentAppState.cycleStartUpdatedAt
          : currentAppState.updatedAt ?? 0;
      const nextState: AppState = {
        ...currentAppState,
        ...(currentAppState.cycleStart ? { cycleStartUpdatedAt: preservedCycleTs } : {}),
        weightLog: nextLog,
        deletedWeightDates: nextDeletedWeightDates,
        updatedAt: now,
      };

      const commitRes = commitFitnessSnapshot({ appState: nextState });
      if (!commitRes || commitRes.success !== true) {
        throw new Error('Local snapshot commit did not report success when deleting body weight.');
      }
      const tombRes = trackDeletedWeightDate(date, now, user?.uid);

      if (user) {
        try {
          await deleteBodyWeightFields(user.uid, [date], now);
          removeDeletedWeightDate(date, user.uid);
          if (!tombRes.success && hasTombstonePersistenceFailure(user.uid)) {
            setSyncStatus('failed');
            setSyncError(getTombstonePersistenceError(user.uid) || 'Deletion marker storage is unavailable.');
          }
        } catch (error) {
          console.error('Failed to delete body weight in cloud', error);
          handleFirestoreError(error, OperationType.UPDATE, `users/${user.uid}`);
          setSyncStatus('failed');
          setSyncError(
            tombRes.success
              ? 'Deleted body weight locally, but cloud sync failed.'
              : 'Deleted body weight locally, but failed to save deletion marker for cloud sync. Cloud sync is paused to prevent deleted entries from reappearing.'
          );
        }
      }
    },
    [user, appStateRef, commitFitnessSnapshot, setSyncStatus, setSyncError]
  );

  return useMemo(
    () => ({
      addLog,
      deleteLog,
      resetLogs,
      updateCycleStart,
      logBodyWeight,
      deleteBodyWeight,
    }),
    [addLog, deleteLog, resetLogs, updateCycleStart, logBodyWeight, deleteBodyWeight]
  );
}
