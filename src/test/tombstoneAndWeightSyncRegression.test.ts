import React from 'react';
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as firestoreService from '../services/fitnessFirestore';
import * as backupDb from '../utils/fitnessBackupDb';
import { useFitnessSync } from '../hooks/useFitnessSync';
import { useFitnessLogs } from '../hooks/useFitnessLogs';
import { useFitnessBackups } from '../hooks/useFitnessBackups';
import {
  readDeletedIdsTracker,
  getDeletedIdsTracker,
  saveDeletedIdsTracker,
  trackDeletedId,
  trackDeletedWeightDate,
  reconcileTombstonesWithRestoredSnapshot,
  mergeAppState,
  TombstoneStorageError,
  _resetInMemoryTombstoneGuardsForTests,
} from '../utils/fitnessSyncHelpers';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { AppState, SessionLog, Workout } from '../types/fitness';

describe('Tombstone Data Integrity & Individual Body-Weight Deletion Sync (Issues #2 & #3)', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    localStorage.clear();
    _resetInMemoryTombstoneGuardsForTests();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
    vi.restoreAllMocks();
    _resetInMemoryTombstoneGuardsForTests();
    localStorage.clear();
  });

  describe('Issue #2: Tombstone Read/Parse/Corruption/Write Integrity', () => {
    it('distinguishes valid empty tracker from read failure, JSON parse failure, and schema corruption', () => {
      const uid = 'uid-tomb-check';

      // 1. Valid empty state (absent key)
      const emptyRes = readDeletedIdsTracker(uid);
      expect(emptyRes).toEqual({
        ok: true,
        status: 'empty',
        isEmpty: true,
        tracker: { defs: [], workouts: [], logs: [], weightDates: {} },
      });
      expect(getDeletedIdsTracker(uid)).toEqual({
        defs: [],
        workouts: [],
        logs: [],
        weightDates: {},
      });

      // 2. JSON parse failure
      localStorage.setItem(`gl_deleted_ids_${uid}`, '{broken-json');
      const parseRes = readDeletedIdsTracker(uid);
      expect(parseRes.ok).toBe(false);
      if (!parseRes.ok) {
        expect(parseRes.status).toBe('parse_error');
      }
      expect(() => getDeletedIdsTracker(uid)).toThrowError(TombstoneStorageError);

      // 3. Schema corruption (missing required arrays / wrong types)
      localStorage.setItem(`gl_deleted_ids_${uid}`, JSON.stringify({ logs: 'not-an-array' }));
      const corruptRes = readDeletedIdsTracker(uid);
      expect(corruptRes.ok).toBe(false);
      if (!corruptRes.ok) {
        expect(corruptRes.status).toBe('corrupt');
      }
      expect(() => getDeletedIdsTracker(uid)).toThrowError(TombstoneStorageError);

      // 4. Storage read failure (getItem throws SecurityError)
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        const err = new Error('Storage access denied');
        err.name = 'SecurityError';
        throw err;
      });
      const readErrRes = readDeletedIdsTracker(uid);
      expect(readErrRes.ok).toBe(false);
      if (!readErrRes.ok) {
        expect(readErrRes.status).toBe('read_error');
      }
      expect(() => getDeletedIdsTracker(uid)).toThrowError(TombstoneStorageError);
    });

    it('saveDeletedIdsTracker returns explicit success/failure results and never swallows write failures', () => {
      const uid = 'uid-tomb-write';
      const okRes = saveDeletedIdsTracker({ defs: [], workouts: [], logs: ['l1'] }, uid);
      expect(okRes).toEqual({ success: true });

      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        const err = new Error('QuotaExceededError');
        err.name = 'QuotaExceededError';
        throw err;
      });
      const failRes = saveDeletedIdsTracker({ defs: [], workouts: [], logs: ['l1', 'l2'] }, uid);
      expect(failRes.success).toBe(false);
      expect(failRes.error).toBeTruthy();
    });

    it('aborts cloud reconciliation in useFitnessSync when tombstone state is corrupt and preserves local data', async () => {
      const uid = 'uid-corrupt-abort';
      localStorage.setItem(`gl_deleted_ids_${uid}`, '{corrupt');

      let authCb: any;
      vi.spyOn(await import('../lib/firebase'), 'onAuthStateChanged').mockImplementation((_auth, cb: any) => {
        authCb = cb;
        return vi.fn();
      });

      const getLogsSpy = vi.spyOn(firestoreService, 'getLogs').mockResolvedValue({
        cloud_resurrect_log: {
          id: 'cloud_resurrect_log',
          workoutId: 'w1',
          date: '2026-08-01',
          complete: true,
          durationMinutes: 40,
          sets: {},
        },
      });
      vi.spyOn(firestoreService, 'getExerciseDefinitions').mockResolvedValue([]);
      vi.spyOn(firestoreService, 'getWorkouts').mockResolvedValue([]);
      vi.spyOn(firestoreService, 'getAppState').mockResolvedValue(null);
      vi.spyOn(firestoreService, 'subscribeExerciseDefinitions').mockReturnValue(vi.fn());
      vi.spyOn(firestoreService, 'subscribeWorkouts').mockReturnValue(vi.fn());
      vi.spyOn(firestoreService, 'subscribeLogs').mockReturnValue(vi.fn());
      vi.spyOn(firestoreService, 'subscribeAppState').mockReturnValue(vi.fn());
      vi.spyOn(backupDb, 'getPendingCloudReconciliationFromDb').mockResolvedValue(null);

      const logsRef = {
        current: {
          local_kept_log: {
            id: 'local_kept_log',
            workoutId: 'w1',
            date: '2026-08-02',
            complete: true,
            durationMinutes: 35,
            sets: {},
          },
        } as Record<string, SessionLog>,
      };
      const exerciseDefsRef = { current: [] as any[] };
      const workoutsRef = { current: [] as Workout[] };
      const appStateRef = { current: { cycleStart: '2026-08-01', weightLog: {} } as AppState };
      const commitSpy = vi.fn((partial: any) => ({
        success: true,
        snapshot: {
          exerciseDefinitions: [],
          workouts: [],
          logs: partial.logs || logsRef.current,
          appState: { cycleStart: '2026-08-01', weightLog: {} },
        },
      }));

      let syncHook: any;
      const Harness = () => {
        syncHook = useFitnessSync({
          exerciseDefsRef,
          workoutsRef,
          logsRef,
          appStateRef,
          commitFitnessSnapshot: commitSpy,
        });
        return null;
      };

      root = createRoot(container);
      await act(async () => {
        root!.render(React.createElement(Harness));
      });
      await act(async () => {
        await authCb({ uid, email: 'corrupt@test.com' });
        await new Promise((r) => setTimeout(r, 40));
      });

      expect(syncHook.syncStatus).toBe('failed');
      expect(syncHook.syncError).toContain('tombstone');
      // Must abort before cloud fetch/merge and never discard local data
      expect(getLogsSpy).not.toHaveBeenCalled();
      expect(commitSpy).not.toHaveBeenCalled();
      expect(logsRef.current.local_kept_log).toBeDefined();
      expect(logsRef.current.cloud_resurrect_log).toBeUndefined();
    });

    it('keeps offline deletion guarded when tombstone write fails, prevents cloud resurrection, and recovers when storage is writable', async () => {
      const uid = 'uid-write-fail-offline';
      let authCb: any;
      let logsListener: any;
      vi.spyOn(await import('../lib/firebase'), 'onAuthStateChanged').mockImplementation((_auth, cb: any) => {
        authCb = cb;
        return vi.fn();
      });

      const deleteLogSpy = vi.spyOn(firestoreService, 'deleteLog').mockRejectedValue(new Error('offline'));
      vi.spyOn(firestoreService, 'getExerciseDefinitions').mockResolvedValue([]);
      vi.spyOn(firestoreService, 'getWorkouts').mockResolvedValue([]);
      vi.spyOn(firestoreService, 'getLogs').mockResolvedValue({
        log_offline_del: {
          id: 'log_offline_del',
          workoutId: 'w1',
          date: '2026-08-01',
          complete: true,
          durationMinutes: 30,
          sets: {},
          updatedAt: 9999999,
        },
      });
      vi.spyOn(firestoreService, 'getAppState').mockResolvedValue(null);
      vi.spyOn(firestoreService, 'saveAppState').mockResolvedValue(undefined);
      vi.spyOn(firestoreService, 'saveExerciseDefinitionsBatch').mockResolvedValue(undefined);
      vi.spyOn(firestoreService, 'saveWorkoutsBatch').mockResolvedValue(undefined);
      vi.spyOn(firestoreService, 'saveLogsBatch').mockResolvedValue(undefined);
      vi.spyOn(firestoreService, 'subscribeExerciseDefinitions').mockReturnValue(vi.fn());
      vi.spyOn(firestoreService, 'subscribeWorkouts').mockReturnValue(vi.fn());
      vi.spyOn(firestoreService, 'subscribeLogs').mockImplementation((_u, cb) => {
        logsListener = cb;
        return vi.fn();
      });
      vi.spyOn(firestoreService, 'subscribeAppState').mockReturnValue(vi.fn());
      vi.spyOn(backupDb, 'getPendingCloudReconciliationFromDb').mockResolvedValue(null);

      const initialLog: SessionLog = {
        id: 'log_offline_del',
        workoutId: 'w1',
        date: '2026-08-01',
        complete: true,
        durationMinutes: 30,
        sets: {},
        updatedAt: 1000,
      };
      const logsRef = { current: { log_offline_del: initialLog } as Record<string, SessionLog> };
      const workoutsRef = { current: [] as Workout[] };
      const appStateRef = { current: { cycleStart: '2026-08-01', weightLog: {} } as AppState };

      const commitFitnessSnapshot = vi.fn((partial: any) => {
        if (partial.logs) logsRef.current = partial.logs;
        if (partial.appState) appStateRef.current = partial.appState;
        return {
          success: true,
          snapshot: {
            exerciseDefinitions: [],
            workouts: workoutsRef.current,
            logs: logsRef.current,
            appState: appStateRef.current,
          },
        };
      });

      const exerciseDefsRef = { current: [] as any[] };
      const pushAutoBackupMock = vi.fn().mockResolvedValue({ success: true });

      let syncHook: any;
      let logsHook: any;
      const Harness = () => {
        syncHook = useFitnessSync({
          exerciseDefsRef,
          workoutsRef,
          logsRef,
          appStateRef,
          commitFitnessSnapshot,
        });
        logsHook = useFitnessLogs({
          user: syncHook.user,
          logsRef,
          appStateRef,
          workoutsRef,
          commitFitnessSnapshot,
          pushAutoBackup: pushAutoBackupMock,
          setSyncStatus: syncHook.setSyncStatus,
          setSyncError: syncHook.setSyncError,
        });
        return null;
      };

      root = createRoot(container);
      await act(async () => {
        root!.render(React.createElement(Harness));
      });
      await act(async () => {
        await authCb({ uid, email: 'offline@test.com' });
        await new Promise((r) => setTimeout(r, 30));
      });

      // Make tombstone localStorage write fail (QuotaExceededError) right before offline delete
      const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        const err = new Error('Quota exceeded');
        err.name = 'QuotaExceededError';
        throw err;
      });

      await act(async () => {
        await logsHook.deleteLog('log_offline_del');
      });

      expect(logsRef.current['log_offline_del']).toBeUndefined();
      expect(syncHook.syncStatus).toBe('failed');
      expect(syncHook.syncError).toContain('deletion marker');

      // Realtime snapshot trying to resurrect log_offline_del must be blocked while write failure persists
      act(() => {
        logsListener([
          {
            type: 'added',
            doc: {
              id: 'log_offline_del',
              data: () => ({ ...initialLog, updatedAt: 9999999 }),
              metadata: { hasPendingWrites: false },
            },
          },
        ]);
      });
      expect(logsRef.current['log_offline_del']).toBeUndefined();

      // Reconnect while storage is still full -> retrySync aborts instead of resurrecting deleted log
      deleteLogSpy.mockResolvedValue(undefined);
      await act(async () => {
        syncHook.retrySync();
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(logsRef.current['log_offline_del']).toBeUndefined();
      expect(syncHook.syncStatus).toBe('failed');

      // Storage becomes writable again -> retrySync flushes in-memory tombstone, deletes from cloud, succeeds!
      setItemSpy.mockRestore();
      await act(async () => {
        syncHook.retrySync();
        await new Promise((r) => setTimeout(r, 30));
      });
      expect(deleteLogSpy).toHaveBeenCalledWith(uid, 'log_offline_del');
      expect(logsRef.current['log_offline_del']).toBeUndefined();
      expect(syncHook.syncStatus).toBe('synced');
    });

    it('reconciles stale tombstones safely during restore so stale markers cannot delete restored records', async () => {
      const uid = 'uid-restore-stale-tomb';
      trackDeletedId('logs', 'log_restored', uid);
      trackDeletedId('logs', 'log_stays_deleted', uid);
      trackDeletedWeightDate('2026-08-05', 5000, uid);

      const restoredSnapshot = {
        exerciseDefinitions: INITIAL_EXERCISE_DEFINITIONS,
        workouts: [] as Workout[],
        logs: {
          log_restored: {
            id: 'log_restored',
            workoutId: 'w1',
            date: '2026-08-01',
            complete: true,
            durationMinutes: 45,
            sets: {},
          },
        },
        appState: {
          cycleStart: '2026-08-01',
          weightLog: { '2026-08-05': { weight: 80.2, updatedAt: 4000 } },
          updatedAt: 4000,
        },
      };

      const reconcileRes = reconcileTombstonesWithRestoredSnapshot(restoredSnapshot, uid);
      expect(reconcileRes.success).toBe(true);

      const afterTracker = getDeletedIdsTracker(uid);
      expect(afterTracker.logs).not.toContain('log_restored');
      expect(afterTracker.logs).toContain('log_stays_deleted');
      expect(afterTracker.weightDates?.['2026-08-05']).toBeUndefined();

      // Also verify restoreAutoBackup when IDB pending persistence fails reconciles tombstones immediately
      trackDeletedId('logs', 'log_restored_idb_fail', uid);
      vi.spyOn(backupDb, 'savePendingCloudReconciliationToDb').mockRejectedValueOnce(new Error('IDB unavailable'));
      const checkpoint = {
        timestamp: '2026-08-10T10:00:00.000Z',
        workouts: [],
        logs: {
          log_restored_idb_fail: {
            id: 'log_restored_idb_fail',
            workoutId: 'w1',
            date: '2026-08-02',
            complete: true,
            durationMinutes: 40,
            sets: {},
          },
        },
        appState: { cycleStart: '2026-08-01', weightLog: {} },
        exerciseDefinitions: INITIAL_EXERCISE_DEFINITIONS,
        changeType: 'manual' as const,
        desc: 'Backup 1',
      };
      vi.spyOn(backupDb, 'migrateLegacyLocalStorageBackups').mockResolvedValue([]);
      vi.spyOn(backupDb, 'getAllBackupsFromDb').mockResolvedValue([checkpoint]);
      vi.spyOn(backupDb, 'saveBackupToDb').mockResolvedValue(undefined);
      vi.spyOn(backupDb, 'pruneBackupsInDb').mockResolvedValue(undefined);
      vi.spyOn(backupDb, 'getPendingCloudReconciliationFromDb').mockResolvedValue(null);

      const backupsUser = { uid } as any;
      const exerciseDefsRef = { current: INITIAL_EXERCISE_DEFINITIONS };
      const workoutsRef = { current: [] as Workout[] };
      const logsRef = { current: {} as Record<string, SessionLog> };
      const appStateRef = { current: { cycleStart: '2026-08-01', weightLog: {} } as AppState };
      const commitBackupSnapshot = vi.fn((partial: any) => ({
        success: true,
        snapshot: {
          exerciseDefinitions: partial.exerciseDefinitions ?? INITIAL_EXERCISE_DEFINITIONS,
          workouts: partial.workouts ?? [],
          logs: partial.logs ?? {},
          appState: partial.appState ?? { cycleStart: '2026-08-01', weightLog: {} },
        },
      }));

      let backupsHook: any;
      const Harness = () => {
        backupsHook = useFitnessBackups({
          user: backupsUser,
          exerciseDefsRef,
          workoutsRef,
          logsRef,
          appStateRef,
          commitFitnessSnapshot: commitBackupSnapshot,
        });
        return null;
      };

      root = createRoot(container);
      await act(async () => {
        root!.render(React.createElement(Harness));
      });
      await new Promise((r) => setTimeout(r, 20));

      let restoreRes: any;
      await act(async () => {
        restoreRes = await backupsHook.restoreAutoBackup(checkpoint.timestamp);
      });
      expect(restoreRes.restoreStatus).toBe('restore_failed');
      // Restored log ID must have been stripped from tombstones so next sync cannot delete it
      expect(getDeletedIdsTracker(uid).logs).not.toContain('log_restored_idb_fail');
      expect(getDeletedIdsTracker(uid).logs).toContain('log_stays_deleted');
    });
  });

  describe('Issue #3: Individual Body-Weight Deletion Sync', () => {
    it('deletes one weight date using deleteField() in Firestore while preserving sibling dates and cycleStart', async () => {
      const uid = 'uid-weight-single-del';
      const deleteWeightSpy = vi.spyOn(firestoreService, 'deleteBodyWeightFields').mockResolvedValue(undefined);
      const saveAppStateSpy = vi.spyOn(firestoreService, 'saveAppState').mockResolvedValue(undefined);
      const setSyncStatus = vi.fn();
      const setSyncError = vi.fn();

      const appStateRef = {
        current: {
          cycleStart: '2026-08-01',
          weightLog: {
            '2026-08-01': { weight: 80.0, updatedAt: 1000 },
            '2026-08-02': { weight: 80.5, updatedAt: 2000 },
          },
          updatedAt: 2000,
        } as AppState,
      };

      const commitFitnessSnapshot = vi.fn((partial: any) => {
        if (partial.appState) appStateRef.current = partial.appState;
        return {
          success: true,
          snapshot: {
            exerciseDefinitions: [],
            workouts: [],
            logs: {},
            appState: appStateRef.current,
          },
        };
      });

      let logsHook: any;
      const Harness = () => {
        logsHook = useFitnessLogs({
          user: { uid } as any,
          logsRef: { current: {} },
          appStateRef,
          workoutsRef: { current: [] },
          commitFitnessSnapshot,
          pushAutoBackup: vi.fn().mockResolvedValue({ success: true }),
          setSyncStatus,
          setSyncError,
        });
        return null;
      };

      root = createRoot(container);
      await act(async () => {
        root!.render(React.createElement(Harness));
      });

      await act(async () => {
        await logsHook.deleteBodyWeight('2026-08-01');
      });

      expect(appStateRef.current.cycleStart).toBe('2026-08-01');
      expect(appStateRef.current.weightLog?.['2026-08-01']).toBeUndefined();
      expect(appStateRef.current.weightLog?.['2026-08-02']).toEqual({ weight: 80.5, updatedAt: 2000 });

      expect(deleteWeightSpy).toHaveBeenCalledTimes(1);
      expect(deleteWeightSpy).toHaveBeenCalledWith(uid, ['2026-08-01'], expect.any(Number));
      expect(saveAppStateSpy).not.toHaveBeenCalled();
      expect(getDeletedIdsTracker(uid).weightDates?.['2026-08-01']).toBeUndefined();
    });

    it('prevents offline-deleted weight date from resurrecting on reconnect, deletes it from Firestore, and preserves sibling dates', async () => {
      const uid = 'uid-weight-offline-sync';
      let authCb: any;
      let stateListener: any;
      vi.spyOn(await import('../lib/firebase'), 'onAuthStateChanged').mockImplementation((_auth, cb: any) => {
        authCb = cb;
        return vi.fn();
      });

      let cloudAppState: AppState = {
        cycleStart: '2026-08-01',
        weightLog: {
          '2026-08-01': { weight: 80.0, updatedAt: 1000 },
          '2026-08-02': { weight: 80.4, updatedAt: 2000 },
          '2026-08-03': { weight: 80.8, updatedAt: 3000 }, // Added on another device
        },
        updatedAt: 3000,
      };

      const deleteWeightSpy = vi
        .spyOn(firestoreService, 'deleteBodyWeightFields')
        .mockRejectedValueOnce(new Error('offline'))
        .mockImplementationOnce(async (_u, dates, ts) => {
          dates.forEach((d) => {
            if (cloudAppState.weightLog) delete cloudAppState.weightLog[d];
          });
          cloudAppState.updatedAt = ts;
        });

      vi.spyOn(firestoreService, 'getExerciseDefinitions').mockResolvedValue([]);
      vi.spyOn(firestoreService, 'getWorkouts').mockResolvedValue([]);
      vi.spyOn(firestoreService, 'getLogs').mockResolvedValue({});
      vi.spyOn(firestoreService, 'getAppState').mockImplementation(async () => ({
        ...cloudAppState,
        weightLog: { ...(cloudAppState.weightLog || {}) },
      }));
      vi.spyOn(firestoreService, 'saveAppState').mockResolvedValue(undefined);
      vi.spyOn(firestoreService, 'saveExerciseDefinitionsBatch').mockResolvedValue(undefined);
      vi.spyOn(firestoreService, 'saveWorkoutsBatch').mockResolvedValue(undefined);
      vi.spyOn(firestoreService, 'saveLogsBatch').mockResolvedValue(undefined);
      vi.spyOn(firestoreService, 'subscribeExerciseDefinitions').mockReturnValue(vi.fn());
      vi.spyOn(firestoreService, 'subscribeWorkouts').mockReturnValue(vi.fn());
      vi.spyOn(firestoreService, 'subscribeLogs').mockReturnValue(vi.fn());
      vi.spyOn(firestoreService, 'subscribeAppState').mockImplementation((_u, cb) => {
        stateListener = cb;
        return vi.fn();
      });
      vi.spyOn(backupDb, 'getPendingCloudReconciliationFromDb').mockResolvedValue(null);

      const appStateRef = {
        current: {
          cycleStart: '2026-08-01',
          weightLog: {
            '2026-08-01': { weight: 80.0, updatedAt: 1000 },
            '2026-08-02': { weight: 80.4, updatedAt: 2000 },
          },
          updatedAt: 2000,
        } as AppState,
      };
      const commitFitnessSnapshot = vi.fn((partial: any) => {
        if (partial.appState) appStateRef.current = partial.appState;
        return {
          success: true,
          snapshot: {
            exerciseDefinitions: [],
            workouts: [],
            logs: {},
            appState: appStateRef.current,
          },
        };
      });

      const exerciseDefsRef = { current: [] as any[] };
      const workoutsRef = { current: [] as Workout[] };
      const logsRef = { current: {} as Record<string, SessionLog> };
      const pushAutoBackupMock = vi.fn().mockResolvedValue({ success: true });

      let syncHook: any;
      let logsHook: any;
      const Harness = () => {
        syncHook = useFitnessSync({
          exerciseDefsRef,
          workoutsRef,
          logsRef,
          appStateRef,
          commitFitnessSnapshot,
        });
        logsHook = useFitnessLogs({
          user: syncHook.user,
          logsRef,
          appStateRef,
          workoutsRef,
          commitFitnessSnapshot,
          pushAutoBackup: pushAutoBackupMock,
          setSyncStatus: syncHook.setSyncStatus,
          setSyncError: syncHook.setSyncError,
        });
        return null;
      };

      root = createRoot(container);
      await act(async () => {
        root!.render(React.createElement(Harness));
      });
      await act(async () => {
        await authCb({ uid, email: 'weight@test.com' });
        await new Promise((r) => setTimeout(r, 30));
      });

      // Delete '2026-08-01' while cloud write rejects (offline)
      await act(async () => {
        await logsHook.deleteBodyWeight('2026-08-01');
      });
      expect(appStateRef.current.weightLog?.['2026-08-01']).toBeUndefined();
      expect(getDeletedIdsTracker(uid).weightDates?.['2026-08-01']).toBeTypeOf('number');

      // Incoming realtime snapshot still carrying '2026-08-01' must NOT resurrect it
      act(() => {
        stateListener(cloudAppState, false);
      });
      expect(appStateRef.current.weightLog?.['2026-08-01']).toBeUndefined();
      expect(appStateRef.current.weightLog?.['2026-08-03']).toEqual({ weight: 80.8, updatedAt: 3000 });

      // Reconnect sync -> pushes deleteField for '2026-08-01', keeps '2026-08-02' & '2026-08-03', clears tombstone
      await act(async () => {
        syncHook.retrySync();
        await new Promise((r) => setTimeout(r, 30));
      });

      expect(deleteWeightSpy).toHaveBeenCalledTimes(2);
      expect(cloudAppState.weightLog?.['2026-08-01']).toBeUndefined();
      expect(appStateRef.current.weightLog?.['2026-08-01']).toBeUndefined();
      expect(appStateRef.current.weightLog?.['2026-08-02']).toEqual({ weight: 80.4, updatedAt: 2000 });
      expect(appStateRef.current.weightLog?.['2026-08-03']).toEqual({ weight: 80.8, updatedAt: 3000 });
      expect(getDeletedIdsTracker(uid).weightDates?.['2026-08-01']).toBeUndefined();
    });

    it('mergeAppState lets newer post-deletion weight entry win while keeping older cloud entries suppressed', () => {
      const local: AppState = { cycleStart: '2026-08-01', weightLog: { '2026-08-02': { weight: 80, updatedAt: 1000 } }, updatedAt: 5000 };
      const cloudOld: AppState = {
        cycleStart: '2026-08-01',
        weightLog: {
          '2026-08-01': { weight: 79.5, updatedAt: 4000 },
          '2026-08-02': { weight: 80, updatedAt: 1000 },
        },
        updatedAt: 4000,
      };
      const tombstones = { '2026-08-01': 5000 };

      const olderRes = mergeAppState(local, cloudOld, tombstones);
      expect(olderRes.merged.weightLog?.['2026-08-01']).toBeUndefined();
      expect(olderRes.merged.weightLog?.['2026-08-02']).toEqual({ weight: 80, updatedAt: 1000 });
      expect(olderRes.deletedWeightDatesToSync).toEqual(['2026-08-01']);

      // Cross-device re-log strictly after tombstone timestamp wins cleanly
      const cloudNewer: AppState = {
        cycleStart: '2026-08-01',
        weightLog: {
          '2026-08-01': { weight: 81.2, updatedAt: 6000 },
          '2026-08-02': { weight: 80, updatedAt: 1000 },
        },
        updatedAt: 6000,
      };
      const newerRes = mergeAppState(local, cloudNewer, tombstones);
      expect(newerRes.merged.weightLog?.['2026-08-01']).toEqual({ weight: 81.2, updatedAt: 6000 });
      expect(newerRes.deletedWeightDatesToSync).toEqual([]);
      expect(newerRes.clearedWeightTombstones).toEqual(['2026-08-01']);
    });
  });
});
