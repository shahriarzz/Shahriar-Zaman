// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

import React, { act, StrictMode, useState, useEffect } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Layout, ActiveTab } from '../components/Layout';
import { Dashboard } from '../components/Dashboard';
import { SessionView } from '../components/SessionView';
import { FitnessContext, FitnessProvider, useFitness } from '../context/FitnessContext';
import { FitnessDerivedProvider } from '../context/FitnessDerivedContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { ActiveSessionProvider, useActiveSessionContext, useActiveSessionMeta } from '../context/ActiveSessionContext';
import { useFitnessBackups } from '../hooks/useFitnessBackups';
import {
  INITIAL_ROUTINES,
  INITIAL_EXERCISE_DEFINITIONS,
  createInitialProgram,
} from '../types/initialData';
import { useFitnessSync } from '../hooks/useFitnessSync';
import { ExerciseDefinition, Routine, TrainingProgram, SessionLog, AppState } from '../types/fitness';
import { DataMaintenanceSection } from '../components/manage/DataMaintenanceSection';
import * as backupDb from '../utils/fitnessBackupDb';
import * as firestoreService from '../services/fitnessFirestore';
import * as firestoreErrorHandler from '../lib/firestoreErrorHandler';
import {
  createMockFitnessContext,
  makeTestAppState,
  makeTestExercise,
  makeTestProgram,
  makeTestRoutine,
  makeTestSessionLog,
} from './testFixtures';

vi.mock('../utils/haptics', () => ({
  haptics: {
    light: vi.fn(),
    medium: vi.fn(),
    selection: vi.fn(),
    selectionChanged: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    destructive: vi.fn(),
    vibrate: vi.fn(),
  }
}));

describe('Targeted Performance & Regression Fixes Suite (Pass 2)', () => {
  let container: HTMLDivElement;
  let root: Root;

  function createMockIndexedDB() {
    const storeData = new Map<string, any>();

    const mockDb = {
      objectStoreNames: {
        contains: (name: string) => name === 'auto_backups'
      },
      createObjectStore: () => {},
      close: () => {},
      transaction: () => {
        let pendingRequests = 0;
        let completed = false;
        const tx: any = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          error: null,
          objectStore: () => {
            function scheduleCompletion() {
              queueMicrotask(() => {
                if (pendingRequests === 0 && !completed) {
                  completed = true;
                  if (tx.oncomplete) tx.oncomplete({ target: tx } as any);
                }
              });
            }

            return {
              put: (item: any) => {
                pendingRequests++;
                storeData.set(item.timestamp, item);
                const req: any = { onsuccess: null, onerror: null, result: item.timestamp };
                queueMicrotask(() => {
                  if (req.onsuccess) req.onsuccess({ target: req });
                  pendingRequests--;
                  scheduleCompletion();
                });
                return req;
              },
              getAll: () => {
                pendingRequests++;
                const list = Array.from(storeData.values());
                const req: any = { onsuccess: null, onerror: null, result: list };
                queueMicrotask(() => {
                  if (req.onsuccess) req.onsuccess({ target: req });
                  pendingRequests--;
                  scheduleCompletion();
                });
                return req;
              },
              getAllKeys: () => {
                pendingRequests++;
                const keys = Array.from(storeData.keys());
                const req: any = { onsuccess: null, onerror: null, result: keys };
                queueMicrotask(() => {
                  if (req.onsuccess) req.onsuccess({ target: req });
                  pendingRequests--;
                  scheduleCompletion();
                });
                return req;
              },
              delete: (key: string) => {
                pendingRequests++;
                storeData.delete(key);
                const req: any = { onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  if (req.onsuccess) req.onsuccess({ target: req });
                  pendingRequests--;
                  scheduleCompletion();
                });
                return req;
              },
              clear: () => {
                pendingRequests++;
                storeData.clear();
                const req: any = { onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  if (req.onsuccess) req.onsuccess({ target: req });
                  pendingRequests--;
                  scheduleCompletion();
                });
                return req;
              }
            };
          }
        };
        return tx;
      }
    };

    const mockIDBFactory = {
      open: () => {
        const openReq: any = {
          onsuccess: null,
          onerror: null,
          onupgradeneeded: null,
          result: mockDb
        };
        queueMicrotask(() => {
          if (openReq.onupgradeneeded) openReq.onupgradeneeded({ target: openReq });
          if (openReq.onsuccess) openReq.onsuccess({ target: openReq });
        });
        return openReq;
      }
    };

    return { mockIDBFactory, storeData };
  }

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    vi.restoreAllMocks();
    const { mockIDBFactory } = createMockIndexedDB();
    (window as any).indexedDB = mockIDBFactory;
    (globalThis as any).indexedDB = mockIDBFactory;
    backupDb.resetBackupDbForTesting();
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    if (container.parentNode) {
      container.parentNode.removeChild(container);
    }
    localStorage.clear();
    backupDb.resetBackupDbForTesting();
    delete (window as any).indexedDB;
    delete (globalThis as any).indexedDB;
  });

  // 1a. Account A sync resolves after switching to B
  it('1a. Account A sync resolves after switching to B: performs no later Firestore writes or state updates', async () => {
    let authCallback: any = null;
    vi.spyOn(await import('../lib/firebase'), 'onAuthStateChanged').mockImplementation((_auth, callback: any) => {
      authCallback = callback;
      return vi.fn();
    });

    const setDefsSpy = vi.fn();
    const setProgramsSpy = vi.fn();
    const setRoutinesSpy = vi.fn();
    const setLogsSpy = vi.fn();
    const setAppStateSpy = vi.fn();
    const setSyncStatusSpy = vi.fn();
    const resetToDefaultDataSpy = vi.fn();

    const saveAppStateSpy = vi.spyOn(firestoreService, 'saveAppState').mockResolvedValue(undefined);
    const saveDefsSpy = vi.spyOn(firestoreService, 'saveExerciseDefinitionsBatch').mockResolvedValue(undefined);
    const saveProgramsSpy = vi.spyOn(firestoreService, 'saveProgramsBatch').mockResolvedValue(undefined);
    const saveRoutinesSpy = vi.spyOn(firestoreService, 'saveRoutinesBatch').mockResolvedValue(undefined);
    const saveLogsSpy = vi.spyOn(firestoreService, 'saveLogsBatch').mockResolvedValue(undefined);

    const defsRef = { current: INITIAL_EXERCISE_DEFINITIONS };
    const programsRef = { current: [createInitialProgram('2026-10-01')] };
    const routinesRef = { current: INITIAL_ROUTINES };
    const logsRef = { current: {} };
    const appStateRef = { current: makeTestAppState({ cycleStart: '2026-10-01' }) };

    const commitSnapshotSpy = (partial: any) => {
      if (partial.exerciseDefinitions !== undefined) setDefsSpy(partial.exerciseDefinitions);
      if (partial.programs !== undefined) setProgramsSpy(partial.programs);
      if (partial.routines !== undefined) setRoutinesSpy(partial.routines);
      if (partial.logs !== undefined) setLogsSpy(partial.logs);
      if (partial.appState !== undefined) setAppStateSpy(partial.appState);
      return {
        success: true,
        snapshot: {
          exerciseDefinitions: partial.exerciseDefinitions ?? defsRef.current,
          programs: partial.programs ?? programsRef.current,
          routines: partial.routines ?? routinesRef.current,
          logs: partial.logs ?? logsRef.current,
          appState: partial.appState ?? appStateRef.current
        }
      };
    };

    let hookResult: any = null;
    function TestSyncComponent() {
      hookResult = useFitnessSync({
        exerciseDefsRef: defsRef as any,
        programsRef: programsRef as any,
        routinesRef: routinesRef as any,
        logsRef: logsRef as any,
        appStateRef: appStateRef as any,
        commitFitnessSnapshot: commitSnapshotSpy,
        setSyncStatus: setSyncStatusSpy,
        resetToDefaultData: resetToDefaultDataSpy
      });
      return null;
    }

    act(() => {
      root.render(<TestSyncComponent />);
    });

    // Account A slow promises
    let resolveAccountADefs: any;
    let resolveAccountAPrograms: any;
    let resolveAccountARoutines: any;
    let resolveAccountALogs: any;
    let resolveAccountAState: any;

    const accountADefsPromise = new Promise<ExerciseDefinition[]>((resolve) => { resolveAccountADefs = resolve; });
    const accountAProgramsPromise = new Promise<TrainingProgram[]>((resolve) => { resolveAccountAPrograms = resolve; });
    const accountARoutinesPromise = new Promise<Routine[]>((resolve) => { resolveAccountARoutines = resolve; });
    const accountALogsPromise = new Promise<Record<string, SessionLog>>((resolve) => { resolveAccountALogs = resolve; });
    const accountAStatePromise = new Promise<AppState | null>((resolve) => { resolveAccountAState = resolve; });

    // Account B legitimate definitions, programs, routines, logs, and state
    const defsB: ExerciseDefinition[] = [
      makeTestExercise({ id: 'b-def-1', name: 'User B Bench', target: 'Pecs', tags: [] })
    ];
    const routinesB: Routine[] = [
      makeTestRoutine({ id: 'b-rt-1', name: 'User B Workout', badge: 'PUSH B', type: 'push', exerciseAssignments: [] })
    ];
    const programsB: TrainingProgram[] = [
      makeTestProgram({
        id: 'b-prog-1',
        name: 'User B Program',
        routineIds: ['b-rt-1'],
        schedule: {
          mode: 'rotation',
          anchorDate: '2026-11-01',
          cycleLength: 1,
          slots: [{ position: 1, kind: 'routine', routineId: 'b-rt-1' }],
          progressionMode: 'carry_forward',
        },
      })
    ];
    const logsB: Record<string, SessionLog> = {
      'b-log-1': makeTestSessionLog({ id: 'b-log-1', routineId: 'b-rt-1', date: '2026-11-05', durationMinutes: 60, sets: {}, complete: true })
    };
    const stateB: AppState = makeTestAppState({ cycleStart: '2026-11-01', activeProgramId: 'b-prog-1', updatedAt: 1000 });

    vi.spyOn(firestoreService, 'getExerciseDefinitions').mockImplementation((uid) => {
      return uid === 'user-A' ? accountADefsPromise : Promise.resolve(defsB);
    });
    vi.spyOn(firestoreService, 'getPrograms').mockImplementation((uid) => {
      return uid === 'user-A' ? accountAProgramsPromise : Promise.resolve(programsB);
    });
    vi.spyOn(firestoreService, 'getRoutines').mockImplementation((uid) => {
      return uid === 'user-A' ? accountARoutinesPromise : Promise.resolve(routinesB);
    });
    vi.spyOn(firestoreService, 'getLegacyWorkouts').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLogs').mockImplementation((uid) => {
      return uid === 'user-A' ? accountALogsPromise : Promise.resolve(logsB);
    });
    vi.spyOn(firestoreService, 'getAppState').mockImplementation((uid) => {
      return uid === 'user-A' ? accountAStatePromise : Promise.resolve(stateB);
    });

    // 1. Log in as User A
    act(() => {
      authCallback({ uid: 'user-A', email: 'userA@test.com' });
    });

    expect(setSyncStatusSpy).toHaveBeenCalledWith('syncing');

    // 2. Switch auth to User B before User A's promises resolve
    await act(async () => {
      authCallback({ uid: 'user-B', email: 'userB@test.com' });
      await new Promise(r => setTimeout(r, 10));
    });

    expect(resetToDefaultDataSpy).toHaveBeenCalled();

    // Verify legitimate Account B sync executed and updated local state
    expect(setDefsSpy).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: 'b-def-1' })]));
    expect(setProgramsSpy).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: 'b-prog-1' })]));
    expect(setRoutinesSpy).toHaveBeenCalledWith(expect.arrayContaining([expect.objectContaining({ id: 'b-rt-1' })]));
    expect(setLogsSpy).toHaveBeenCalledWith(expect.objectContaining({ 'b-log-1': expect.anything() }));
    expect(setAppStateSpy).toHaveBeenCalledWith(expect.objectContaining({ cycleStart: '2026-11-01' }));
    expect(setSyncStatusSpy).toHaveBeenCalledWith('synced');
    expect(hookResult.syncStatus).toBe('synced');

    // Clear spies to verify stale Account A resolution cannot perform ANY later writes or state updates
    saveAppStateSpy.mockClear();
    saveDefsSpy.mockClear();
    saveProgramsSpy.mockClear();
    saveRoutinesSpy.mockClear();
    saveLogsSpy.mockClear();
    setDefsSpy.mockClear();
    setProgramsSpy.mockClear();
    setRoutinesSpy.mockClear();
    setLogsSpy.mockClear();
    setAppStateSpy.mockClear();
    setSyncStatusSpy.mockClear();

    // 3. User A's slow downloads finally resolve with stale Account A data
    await act(async () => {
      resolveAccountADefs([
        makeTestExercise({ id: 'stale-def-A', name: 'User A Def', target: 'Pecs', tags: [] })
      ]);
      resolveAccountAPrograms([
        makeTestProgram({ id: 'stale-prog-A', name: 'User A Prog', routineIds: ['stale-rt-A'] })
      ]);
      resolveAccountARoutines([
        makeTestRoutine({ id: 'stale-rt-A', name: 'User A Workout', badge: 'PUSH A', type: 'push', exerciseAssignments: [] })
      ]);
      resolveAccountALogs({
        'stale-log-A': makeTestSessionLog({ id: 'stale-log-A', routineId: 'stale-rt-A', date: '2026-11-01', durationMinutes: 60, sets: {}, complete: true })
      });
      resolveAccountAState(makeTestAppState({ cycleStart: '2026-08-01' }));
      await new Promise(r => setTimeout(r, 30));
    });

    // 4. Assert: Stale Account A performed ZERO Firestore writes
    expect(saveAppStateSpy).not.toHaveBeenCalled();
    expect(saveDefsSpy).not.toHaveBeenCalled();
    expect(saveProgramsSpy).not.toHaveBeenCalled();
    expect(saveRoutinesSpy).not.toHaveBeenCalled();
    expect(saveLogsSpy).not.toHaveBeenCalled();

    // 5. Assert: Stale Account A performed ZERO state updates into Account B's state
    expect(setDefsSpy).not.toHaveBeenCalled();
    expect(setProgramsSpy).not.toHaveBeenCalled();
    expect(setRoutinesSpy).not.toHaveBeenCalled();
    expect(setLogsSpy).not.toHaveBeenCalled();
    expect(setAppStateSpy).not.toHaveBeenCalled();

    // 6. Assert: Stale Account A did NOT mutate Account B's sync status
    expect(setSyncStatusSpy).not.toHaveBeenCalled();
    expect(hookResult.syncStatus).toBe('synced');
  });

  // 1b. Logout while a sync is pending
  it('1b. Logout while a sync is pending: performs no later Firestore writes or state updates after resolution', async () => {
    let authCallback: any = null;
    vi.spyOn(await import('../lib/firebase'), 'onAuthStateChanged').mockImplementation((_auth, callback: any) => {
      authCallback = callback;
      return vi.fn();
    });

    const setDefsSpy = vi.fn();
    const setRoutinesSpy = vi.fn();
    const setLogsSpy = vi.fn();
    const setAppStateSpy = vi.fn();
    const setSyncStatusSpy = vi.fn();
    const resetToDefaultDataSpy = vi.fn();

    const saveAppStateSpy = vi.spyOn(firestoreService, 'saveAppState').mockResolvedValue(undefined);
    const saveDefsSpy = vi.spyOn(firestoreService, 'saveExerciseDefinitionsBatch').mockResolvedValue(undefined);
    const saveProgramsSpy = vi.spyOn(firestoreService, 'saveProgramsBatch').mockResolvedValue(undefined);
    const saveRoutinesSpy = vi.spyOn(firestoreService, 'saveRoutinesBatch').mockResolvedValue(undefined);
    const saveLogsSpy = vi.spyOn(firestoreService, 'saveLogsBatch').mockResolvedValue(undefined);

    const defsRef = { current: INITIAL_EXERCISE_DEFINITIONS };
    const programsRef = { current: [createInitialProgram('2026-10-01')] };
    const routinesRef = { current: INITIAL_ROUTINES };
    const logsRef = { current: {} };
    const appStateRef = { current: makeTestAppState({ cycleStart: '2026-10-01' }) };

    const commitSnapshotSpy = (partial: any) => {
      if (partial.exerciseDefinitions !== undefined) setDefsSpy(partial.exerciseDefinitions);
      if (partial.routines !== undefined) setRoutinesSpy(partial.routines);
      if (partial.logs !== undefined) setLogsSpy(partial.logs);
      if (partial.appState !== undefined) setAppStateSpy(partial.appState);
      return {
        success: true,
        snapshot: {
          exerciseDefinitions: partial.exerciseDefinitions ?? defsRef.current,
          programs: partial.programs ?? programsRef.current,
          routines: partial.routines ?? routinesRef.current,
          logs: partial.logs ?? logsRef.current,
          appState: partial.appState ?? appStateRef.current
        }
      };
    };

    let hookResult: any = null;
    function TestSyncComponent() {
      hookResult = useFitnessSync({
        exerciseDefsRef: defsRef as any,
        programsRef: programsRef as any,
        routinesRef: routinesRef as any,
        logsRef: logsRef as any,
        appStateRef: appStateRef as any,
        commitFitnessSnapshot: commitSnapshotSpy,
        setSyncStatus: setSyncStatusSpy,
        resetToDefaultData: resetToDefaultDataSpy
      });
      return null;
    }

    act(() => {
      root.render(<TestSyncComponent />);
    });

    let resolvePendingDefs: any;
    let resolvePendingState: any;
    const defsPromise = new Promise<ExerciseDefinition[]>((res) => { resolvePendingDefs = res; });
    const statePromise = new Promise<AppState | null>((res) => { resolvePendingState = res; });

    vi.spyOn(firestoreService, 'getExerciseDefinitions').mockReturnValue(defsPromise);
    vi.spyOn(firestoreService, 'getPrograms').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getRoutines').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLegacyWorkouts').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLogs').mockResolvedValue({});
    vi.spyOn(firestoreService, 'getAppState').mockReturnValue(statePromise);

    // 1. Log in
    act(() => {
      authCallback({ uid: 'user-logout-test', email: 'logout@test.com' });
    });

    expect(setSyncStatusSpy).toHaveBeenCalledWith('syncing');

    // 2. User logs out while sync is still pending
    act(() => {
      hookResult.logout();
    });

    expect(hookResult.syncStatus).toBe('idle');
    expect(setSyncStatusSpy).toHaveBeenCalledWith('idle');

    saveAppStateSpy.mockClear();
    saveDefsSpy.mockClear();
    setDefsSpy.mockClear();
    setAppStateSpy.mockClear();
    setSyncStatusSpy.mockClear();

    // 3. Pending sync resolves
    await act(async () => {
      resolvePendingDefs([makeTestExercise({ id: 'unwanted-def', name: 'Def', target: 'Lats' })]);
      resolvePendingState(makeTestAppState({ cycleStart: '2026-01-01' }));
      await new Promise(r => setTimeout(r, 20));
    });

    // 4. Assert: No Firestore writes or state updates occurred after logout
    expect(saveAppStateSpy).not.toHaveBeenCalled();
    expect(saveDefsSpy).not.toHaveBeenCalled();
    expect(saveProgramsSpy).not.toHaveBeenCalled();
    expect(saveRoutinesSpy).not.toHaveBeenCalled();
    expect(saveLogsSpy).not.toHaveBeenCalled();
    expect(setDefsSpy).not.toHaveBeenCalled();
    expect(setAppStateSpy).not.toHaveBeenCalled();
    expect(setSyncStatusSpy).not.toHaveBeenCalled();
    expect(hookResult.syncStatus).toBe('idle');
  });

  // 1c. Captured Account A Firestore listener callbacks invoked after switching to Account B
  it('1c. Captured Account A Firestore listener callbacks invoked after switching to Account B: no Account A data or errors enter Account B state', async () => {
    let authCallback: any = null;
    vi.spyOn(await import('../lib/firebase'), 'onAuthStateChanged').mockImplementation((_auth, callback: any) => {
      authCallback = callback;
      return vi.fn();
    });

    const setDefsSpy = vi.fn();
    const setProgramsSpy = vi.fn();
    const setRoutinesSpy = vi.fn();
    const setLogsSpy = vi.fn();
    const setAppStateSpy = vi.fn();
    const setSyncStatusSpy = vi.fn();
    const resetToDefaultDataSpy = vi.fn();

    const errorHandlerSpy = vi.spyOn(firestoreErrorHandler, 'handleFirestoreError');

    let capturedDefsCbA: any = null;
    let capturedDefsErrA: any = null;
    let capturedProgramsCbA: any = null;
    let capturedProgramsErrA: any = null;
    let capturedRoutinesCbA: any = null;
    let capturedRoutinesErrA: any = null;
    let capturedLogsCbA: any = null;
    let capturedLogsErrA: any = null;
    let capturedStateCbA: any = null;
    let capturedStateErrA: any = null;

    vi.spyOn(firestoreService, 'subscribeExerciseDefinitions').mockImplementation((uid, onNext, onError) => {
      if (uid === 'user-A') {
        capturedDefsCbA = onNext;
        capturedDefsErrA = onError;
      }
      return vi.fn();
    });
    vi.spyOn(firestoreService, 'subscribePrograms').mockImplementation((uid, onNext, onError) => {
      if (uid === 'user-A') {
        capturedProgramsCbA = onNext;
        capturedProgramsErrA = onError;
      }
      return vi.fn();
    });
    vi.spyOn(firestoreService, 'subscribeRoutines').mockImplementation((uid, onNext, onError) => {
      if (uid === 'user-A') {
        capturedRoutinesCbA = onNext;
        capturedRoutinesErrA = onError;
      }
      return vi.fn();
    });
    vi.spyOn(firestoreService, 'subscribeLogs').mockImplementation((uid, onNext, onError) => {
      if (uid === 'user-A') {
        capturedLogsCbA = onNext;
        capturedLogsErrA = onError;
      }
      return vi.fn();
    });
    vi.spyOn(firestoreService, 'subscribeAppState').mockImplementation((uid, onNext, onError) => {
      if (uid === 'user-A') {
        capturedStateCbA = onNext;
        capturedStateErrA = onError;
      }
      return vi.fn();
    });

    vi.spyOn(firestoreService, 'getExerciseDefinitions').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getPrograms').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getRoutines').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLegacyWorkouts').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLogs').mockResolvedValue({});
    vi.spyOn(firestoreService, 'getAppState').mockResolvedValue(null);

    const defsRef = { current: INITIAL_EXERCISE_DEFINITIONS };
    const programsRef = { current: [createInitialProgram('2026-10-01')] };
    const routinesRef = { current: INITIAL_ROUTINES };
    const logsRef = { current: {} };
    const appStateRef = { current: makeTestAppState({ cycleStart: '2026-10-01' }) };

    const commitSnapshotSpy = (partial: any) => {
      if (partial.exerciseDefinitions !== undefined) setDefsSpy(partial.exerciseDefinitions);
      if (partial.programs !== undefined) setProgramsSpy(partial.programs);
      if (partial.routines !== undefined) setRoutinesSpy(partial.routines);
      if (partial.logs !== undefined) setLogsSpy(partial.logs);
      if (partial.appState !== undefined) setAppStateSpy(partial.appState);
      return {
        success: true,
        snapshot: {
          exerciseDefinitions: partial.exerciseDefinitions ?? defsRef.current,
          programs: partial.programs ?? programsRef.current,
          routines: partial.routines ?? routinesRef.current,
          logs: partial.logs ?? logsRef.current,
          appState: partial.appState ?? appStateRef.current
        }
      };
    };

    function TestSyncComponent() {
      useFitnessSync({
        exerciseDefsRef: defsRef as any,
        programsRef: programsRef as any,
        routinesRef: routinesRef as any,
        logsRef: logsRef as any,
        appStateRef: appStateRef as any,
        commitFitnessSnapshot: commitSnapshotSpy,
        setSyncStatus: setSyncStatusSpy,
        resetToDefaultData: resetToDefaultDataSpy
      });
      return null;
    }

    act(() => {
      root.render(<TestSyncComponent />);
    });

    // 1. Log in as Account A
    await act(async () => {
      authCallback({ uid: 'user-A', email: 'userA@test.com' });
    });

    expect(capturedDefsCbA).toBeTruthy();
    expect(capturedDefsErrA).toBeTruthy();
    expect(capturedProgramsCbA).toBeTruthy();
    expect(capturedProgramsErrA).toBeTruthy();
    expect(capturedRoutinesCbA).toBeTruthy();
    expect(capturedRoutinesErrA).toBeTruthy();
    expect(capturedLogsCbA).toBeTruthy();
    expect(capturedLogsErrA).toBeTruthy();
    expect(capturedStateCbA).toBeTruthy();
    expect(capturedStateErrA).toBeTruthy();

    // 2. Switch auth to Account B
    await act(async () => {
      authCallback({ uid: 'user-B', email: 'userB@test.com' });
    });

    setDefsSpy.mockClear();
    setProgramsSpy.mockClear();
    setRoutinesSpy.mockClear();
    setLogsSpy.mockClear();
    setAppStateSpy.mockClear();
    setSyncStatusSpy.mockClear();
    errorHandlerSpy.mockClear();

    // 3. Stale Account A snapshot callbacks fire with Account A changes
    act(() => {
      capturedDefsCbA([
        {
          type: 'added',
          doc: {
            id: 'stale-def-A',
            data: () => ({ name: 'Stale A Def', target: 'Pecs', tags: [] }),
            metadata: { hasPendingWrites: false }
          }
        }
      ]);
      capturedProgramsCbA([
        {
          type: 'added',
          doc: {
            id: 'stale-prog-A',
            data: () => ({ name: 'Stale A Prog', routineIds: ['stale-rt-A'], schedule: { mode: 'rotation', anchorDate: '2026-11-01', cycleLength: 1, slots: [] } }),
            metadata: { hasPendingWrites: false }
          }
        }
      ]);
      capturedRoutinesCbA([
        {
          type: 'added',
          doc: {
            id: 'stale-rt-A',
            data: () => ({ name: 'Stale A Routine', badge: 'PUSH A', type: 'push', exerciseAssignments: [] }),
            metadata: { hasPendingWrites: false }
          }
        }
      ]);
      capturedLogsCbA([
        {
          type: 'added',
          doc: {
            id: 'stale-log-A',
            data: () => ({ routineId: 'stale-rt-A', date: '2026-11-01', durationMinutes: 60, sets: {}, complete: true }),
            metadata: { hasPendingWrites: false }
          }
        }
      ]);
      capturedStateCbA({ cycleStart: '2020-01-01', updatedAt: 999999999999 }, false);
    });

    // Assert: No Account A data entered Account B's state
    expect(setDefsSpy).not.toHaveBeenCalled();
    expect(setProgramsSpy).not.toHaveBeenCalled();
    expect(setRoutinesSpy).not.toHaveBeenCalled();
    expect(setLogsSpy).not.toHaveBeenCalled();
    expect(setAppStateSpy).not.toHaveBeenCalled();

    // 4. Stale Account A error callbacks fire with Account A errors
    act(() => {
      capturedDefsErrA(new Error('Stale A Defs Error'));
      capturedProgramsErrA(new Error('Stale A Programs Error'));
      capturedRoutinesErrA(new Error('Stale A Routines Error'));
      capturedLogsErrA(new Error('Stale A Logs Error'));
      capturedStateErrA(new Error('Stale A State Error'));
    });

    // Assert: No Account A error entered error reporting or updated sync status
    expect(errorHandlerSpy).not.toHaveBeenCalled();
    expect(setSyncStatusSpy).not.toHaveBeenCalled();
  });

  // 1d. Cross-account queued-sync race
  it('1d. Cross-account queued-sync race: stale Account A finishing cannot consume or clear Account B queued sync', async () => {
    let authCallback: any = null;
    vi.spyOn(await import('../lib/firebase'), 'onAuthStateChanged').mockImplementation((_auth, callback: any) => {
      authCallback = callback;
      return vi.fn();
    });

    const setDefsSpy = vi.fn();
    const setRoutinesSpy = vi.fn();
    const setLogsSpy = vi.fn();
    const setAppStateSpy = vi.fn();
    const setSyncStatusSpy = vi.fn();
    const resetToDefaultDataSpy = vi.fn();

    const defsRef = { current: INITIAL_EXERCISE_DEFINITIONS };
    const programsRef = { current: [createInitialProgram('2026-10-01')] };
    const routinesRef = { current: INITIAL_ROUTINES };
    const logsRef = { current: {} };
    const appStateRef = { current: makeTestAppState({ cycleStart: '2026-10-01' }) };

    const commitSnapshotSpy = (partial: any) => {
      if (partial.exerciseDefinitions !== undefined) setDefsSpy(partial.exerciseDefinitions);
      if (partial.routines !== undefined) setRoutinesSpy(partial.routines);
      if (partial.logs !== undefined) setLogsSpy(partial.logs);
      if (partial.appState !== undefined) setAppStateSpy(partial.appState);
      return {
        success: true,
        snapshot: {
          exerciseDefinitions: partial.exerciseDefinitions ?? defsRef.current,
          programs: partial.programs ?? programsRef.current,
          routines: partial.routines ?? routinesRef.current,
          logs: partial.logs ?? logsRef.current,
          appState: partial.appState ?? appStateRef.current
        }
      };
    };

    let hookResult: any = null;
    function TestSyncComponent() {
      hookResult = useFitnessSync({
        exerciseDefsRef: defsRef as any,
        programsRef: programsRef as any,
        routinesRef: routinesRef as any,
        logsRef: logsRef as any,
        appStateRef: appStateRef as any,
        commitFitnessSnapshot: commitSnapshotSpy,
        setSyncStatus: setSyncStatusSpy,
        resetToDefaultData: resetToDefaultDataSpy
      });
      return null;
    }

    act(() => {
      root.render(<TestSyncComponent />);
    });

    let resolveADefs: any;
    const aDefsPromise = new Promise<ExerciseDefinition[]>((res) => { resolveADefs = res; });

    let bSyncExecutionCount = 0;
    let resolveBDefs1: any;
    const bDefsPromise1 = new Promise<ExerciseDefinition[]>((res) => { resolveBDefs1 = res; });
    let resolveBDefs2: any;
    const bDefsPromise2 = new Promise<ExerciseDefinition[]>((res) => { resolveBDefs2 = res; });

    vi.spyOn(firestoreService, 'getExerciseDefinitions').mockImplementation((uid) => {
      if (uid === 'user-A') {
        return aDefsPromise;
      }
      if (uid === 'user-B') {
        bSyncExecutionCount++;
        return bSyncExecutionCount === 1 ? bDefsPromise1 : bDefsPromise2;
      }
      return Promise.resolve([]);
    });
    vi.spyOn(firestoreService, 'getPrograms').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getRoutines').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLegacyWorkouts').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLogs').mockResolvedValue({});
    vi.spyOn(firestoreService, 'getAppState').mockResolvedValue(null);

    // 1. Log in as Account A -> starts A sync (in-flight, delayed)
    act(() => {
      authCallback({ uid: 'user-A', email: 'userA@test.com' });
    });
    expect(setSyncStatusSpy).toHaveBeenCalledWith('syncing');

    // 2. Switch to Account B -> starts B sync 1 (in-flight, delayed)
    await act(async () => {
      authCallback({ uid: 'user-B', email: 'userB@test.com' });
      await new Promise(r => setTimeout(r, 10));
    });
    expect(bSyncExecutionCount).toBe(1);

    // 3. Queue another sync for Account B while B sync 1 is still in flight
    act(() => {
      hookResult.retrySync();
    });

    // 4. Resolve stale Account A sync first
    await act(async () => {
      resolveADefs([makeTestExercise({ id: 'def-a', name: 'A Def', target: 'Pecs' })]);
      await new Promise(r => setTimeout(r, 20));
    });

    // Account A's resolution must NOT have executed B's queued sync or cleared it
    expect(bSyncExecutionCount).toBe(1);

    // 5. Now resolve Account B's first sync
    await act(async () => {
      resolveBDefs1([makeTestExercise({ id: 'def-b1', name: 'B Def 1', target: 'Pecs' })]);
      await new Promise(r => setTimeout(r, 100));
    });

    // Account B's completion properly drained the queue and started the follow-up B sync
    expect(bSyncExecutionCount).toBe(2);

    // 6. Resolve the follow-up B sync
    await act(async () => {
      resolveBDefs2([makeTestExercise({ id: 'def-b2', name: 'B Def 2', target: 'Pecs' })]);
      await new Promise(r => setTimeout(r, 20));
    });

    expect(hookResult.syncStatus).toBe('synced');
  });

  // 2. Strengthened active-session isolation test: switch auth from Account A to Account B through the actual FitnessContext/auth flow
  it('2. Account A active workout is cleared on auth switch through real FitnessContext flow and cannot reappear on visibility change', async () => {
    let authCallback: any = null;
    vi.spyOn(await import('../lib/firebase'), 'onAuthStateChanged').mockImplementation((_auth, callback: any) => {
      authCallback = callback;
      return vi.fn();
    });

    vi.spyOn(firestoreService, 'getExerciseDefinitions').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getPrograms').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getRoutines').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLegacyWorkouts').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLogs').mockResolvedValue({});
    vi.spyOn(firestoreService, 'getAppState').mockResolvedValue(null);

    let activeSessionContextVal: any = null;
    let fitnessContextVal: any = null;

    function RealContextConsumer() {
      activeSessionContextVal = useActiveSessionContext();
      fitnessContextVal = useFitness();
      return (
        <div>
          <span data-testid="user-id">{fitnessContextVal.user?.uid || 'anon'}</span>
          <span data-testid="session-workout">{activeSessionContextVal.activeSession?.routineId || 'none'}</span>
        </div>
      );
    }

    act(() => {
      root.render(
        <FitnessProvider>
          <RealContextConsumer />
        </FitnessProvider>
      );
    });

    // 1. Authenticate Account A through the real auth callback
    await act(async () => {
      authCallback({ uid: 'account-A', email: 'accountA@test.com' });
      await new Promise(r => setTimeout(r, 20));
    });
    expect(container.querySelector('[data-testid="user-id"]')?.textContent).toBe('account-A');

    // 2. Start an active workout in Account A
    act(() => {
      activeSessionContextVal.startActiveSession({
        routineId: 'push-a',
        routineSnapshot: { name: 'Push Day A', type: 'push' },
        exerciseSnapshots: {},
        sessionSets: {
          'push-a__ex_0': [{ id: 's1', weight: '100', reps: '5', done: true }],
        },
      });
    });

    expect(activeSessionContextVal.activeSession?.routineId).toBe('push-a');
    expect(localStorage.getItem('gl_active_session')).toContain('push-a');
    expect(container.querySelector('[data-testid="session-workout"]')?.textContent).toBe('push-a');

    // 3. Switch auth from Account A to Account B through the actual FitnessContext/auth flow
    await act(async () => {
      authCallback({ uid: 'account-B', email: 'accountB@test.com' });
      await new Promise(r => setTimeout(r, 20));
    });

    expect(container.querySelector('[data-testid="user-id"]')?.textContent).toBe('account-B');
    expect(activeSessionContextVal.activeSession).toBeNull();
    expect(container.querySelector('[data-testid="session-workout"]')?.textContent).toBe('none');
    expect(localStorage.getItem('gl_active_session')).toBeNull();

    // 4. Dispatch visibilitychange
    act(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', writable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    // 5. Assert: Account A's session is NEITHER restored to localStorage NOR exposed in Account B's context
    expect(localStorage.getItem('gl_active_session')).toBeNull();
    expect(activeSessionContextVal.activeSession).toBeNull();
    expect(container.querySelector('[data-testid="session-workout"]')?.textContent).toBe('none');

    act(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'visible', writable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(localStorage.getItem('gl_active_session')).toBeNull();
    expect(activeSessionContextVal.activeSession).toBeNull();
  });

  // 3. Active-session event listeners do not leak under StrictMode
  it('3. Active-session event listeners do not leak under React StrictMode', () => {
    const addEventListenerSpy = vi.spyOn(document, 'addEventListener');
    const removeEventListenerSpy = vi.spyOn(document, 'removeEventListener');

    act(() => {
      root.render(
        <StrictMode>
          <ActiveSessionProvider>
            <div>Test Children</div>
          </ActiveSessionProvider>
        </StrictMode>
      );
    });

    act(() => {
      root.unmount();
    });

    const visibilityAdds = addEventListenerSpy.mock.calls.filter(c => c[0] === 'visibilitychange').length;
    const visibilityRemoves = removeEventListenerSpy.mock.calls.filter(c => c[0] === 'visibilitychange').length;

    expect(visibilityAdds).toBeGreaterThan(0);
    expect(visibilityRemoves).toBe(visibilityAdds);
  });

  // 4. Real ExerciseCard / SessionView implementation React.memo isolation test
  it('4. Editing one exercise set does not re-render unaffected real ExerciseCards (SessionView React.memo isolation)', () => {
    const mockFitness = createMockFitnessContext();
    const commitCounts: Record<string, number> = {};

    const onCardCommit = vi.fn((assignmentKey: string) => {
      commitCounts[assignmentKey] = (commitCounts[assignmentKey] || 0) + 1;
    });

    act(() => {
      root.render(
        <FitnessContext.Provider value={mockFitness}>
          <FitnessDerivedProvider>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView
                  routineId="push-a"
                  onExit={vi.fn()}
                  onCardCommit={onCardCommit}
                />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    });

    // Routine push-a has assignment keys push-a__ex_0 (e1) and push-a__ex_1 (e2)
    const initialEx0Commits = commitCounts['push-a__ex_0'];
    const initialEx1Commits = commitCounts['push-a__ex_1'];
    expect(initialEx0Commits).toBeGreaterThan(0);
    expect(initialEx1Commits).toBeGreaterThan(0);

    const markDoneButtons = container.querySelectorAll('button[aria-label="Mark set complete"]');
    expect(markDoneButtons.length).toBeGreaterThan(0);

    act(() => {
      (markDoneButtons[0] as HTMLButtonElement).click();
    });

    expect(commitCounts['push-a__ex_0']).toBeGreaterThan(initialEx0Commits);
    expect(commitCounts['push-a__ex_1']).toBe(initialEx1Commits);
  });

  // 4b. Active session debounced persistence and synchronous flush on visibilitychange
  it('4b. Rapid set typing debounces localStorage writes, flushes on visibilitychange hidden, and keeps unaffected cards and shell isolated', async () => {
    const mockFitness = createMockFitnessContext();
    const commitCounts: Record<string, number> = {};
    const onCardCommit = vi.fn((assignmentKey: string) => {
      commitCounts[assignmentKey] = (commitCounts[assignmentKey] || 0) + 1;
    });

    let shellCommits = 0;
    function TrackingShell({ children }: { children: React.ReactNode }) {
      useActiveSessionMeta();
      shellCommits++;
      return <>{children}</>;
    }

    act(() => {
      root.render(
        <FitnessContext.Provider value={mockFitness}>
          <FitnessDerivedProvider>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <TrackingShell>
                  <SessionView
                    routineId="push-a"
                    onExit={vi.fn()}
                    onCardCommit={onCardCommit}
                  />
                </TrackingShell>
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    });

    const baselineEx1Commits = commitCounts['push-a__ex_1'] || 0;
    const baselineShellCommits = shellCommits;

    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    setItemSpy.mockClear();

    const weightInputs = container.querySelectorAll('input');
    const firstWeightInput = weightInputs[0] as HTMLInputElement;
    expect(firstWeightInput).toBeTruthy();

    const keystrokes = ['105', '107', '110', '112', '115'];
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
    for (const val of keystrokes) {
      act(() => {
        nativeSetter?.call(firstWeightInput, val);
        firstWeightInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
    }

    const activeSessionWrites = setItemSpy.mock.calls.filter(c => c[0] === 'gl_active_session').length;
    expect(activeSessionWrites).toBeLessThan(keystrokes.length);

    expect(commitCounts['push-a__ex_1']).toBe(baselineEx1Commits);
    expect(shellCommits).toBe(baselineShellCommits);

    act(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', writable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    const savedRaw = localStorage.getItem('gl_active_session');
    expect(savedRaw).toBeTruthy();
    const savedSession = JSON.parse(savedRaw!);
    expect(savedSession.routineId).toBe('push-a');
    expect(savedSession.sessionSets['push-a__ex_0'][0].weight).toBe('115');

    setItemSpy.mockRestore();
  });

  // 4c. Optional onCardCommit effect does not execute on unrelated internal flash-timer renders
  it('4c. ExerciseCard onCardCommit effect skips unrelated internal animation timer re-renders', () => {
    vi.useFakeTimers();
    const mockFitness = createMockFitnessContext();
    const commitCounts: Record<string, number> = {};
    const onCardCommit = vi.fn((assignmentKey: string) => {
      commitCounts[assignmentKey] = (commitCounts[assignmentKey] || 0) + 1;
    });

    act(() => {
      root.render(
        <FitnessContext.Provider value={mockFitness}>
          <FitnessDerivedProvider>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView routineId="push-a" onExit={vi.fn()} onCardCommit={onCardCommit} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    });

    const markDoneButtons = container.querySelectorAll('button[aria-label="Mark set complete"]');
    expect(markDoneButtons.length).toBeGreaterThan(0);

    act(() => {
      (markDoneButtons[0] as HTMLButtonElement).click();
    });
    const afterSetDoneEx0 = commitCounts['push-a__ex_0'];
    const baselineEx1 = commitCounts['push-a__ex_1'];

    act(() => {
      vi.advanceTimersByTime(600);
    });

    expect(commitCounts['push-a__ex_0']).toBe(afterSetDoneEx0);
    expect(commitCounts['push-a__ex_1']).toBe(baselineEx1);
    vi.useRealTimers();
  });

  // 5. Real Layout tab controls scroll restoration test
  it('5. Tab scroll restoration works accurately between tabs with divergent/async content heights via real Layout controls', () => {
    vi.useFakeTimers();

    const origScrollTo = window.scrollTo;
    const origRAF = window.requestAnimationFrame;
    const origScrollYDesc = Object.getOwnPropertyDescriptor(window, 'scrollY');

    let rafQueue: FrameRequestCallback[] = [];
    window.requestAnimationFrame = vi.fn((cb: FrameRequestCallback) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });

    function flushAllRaf(maxIterations = 20) {
      let iterations = 0;
      while (rafQueue.length > 0 && iterations < maxIterations) {
        iterations++;
        const currentBatch = [...rafQueue];
        rafQueue = [];
        currentBatch.forEach(cb => cb(performance.now()));
      }
      expect(rafQueue.length).toBe(0);
    }

    try {
      let mockScrollY = 0;
      Object.defineProperty(window, 'scrollY', {
        get: () => mockScrollY,
        set: (val: number) => { mockScrollY = val; },
        configurable: true
      });
      window.scrollTo = vi.fn((x: any, y?: any) => {
        if (typeof x === 'object') {
          mockScrollY = x.top ?? 0;
        } else {
          mockScrollY = y ?? 0;
        }
        window.dispatchEvent(new Event('scroll'));
      });

      const mockFitness = createMockFitnessContext();

      function RealLayoutTestApp() {
        const [activeTab, setActiveTab] = useState<ActiveTab>('dashboard');
        const [analyticsExpanded, setAnalyticsExpanded] = useState(false);

        useEffect(() => {
          if (activeTab === 'analytics' && !analyticsExpanded) {
            const timer = setTimeout(() => {
              setAnalyticsExpanded(true);
            }, 50);
            return () => clearTimeout(timer);
          }
        }, [activeTab, analyticsExpanded]);

        return (
          <FitnessContext.Provider value={mockFitness}>
            <Layout activeTab={activeTab} onTabChange={setActiveTab}>
              {activeTab === 'dashboard' && (
                <div data-testid="dash-page" style={{ height: '3200px' }}>Dashboard (3200px)</div>
              )}
              {activeTab === 'history' && (
                <div data-testid="hist-page" style={{ height: '400px' }}>History (400px)</div>
              )}
              {activeTab === 'analytics' && (
                <div
                  data-testid="analytics-page"
                  data-expanded={analyticsExpanded ? 'true' : 'false'}
                  style={{ height: analyticsExpanded ? '2800px' : '200px' }}
                >
                  Analytics ({analyticsExpanded ? '2800px' : '200px'})
                </div>
              )}
              {activeTab === 'manage' && (
                <div data-testid="manage-page" style={{ height: '600px' }}>Manage (600px)</div>
              )}
            </Layout>
          </FitnessContext.Provider>
        );
      }

      act(() => {
        root.render(<RealLayoutTestApp />);
      });

      expect(mockScrollY).toBe(0);

      act(() => {
        window.scrollY = 950;
        window.dispatchEvent(new Event('scroll'));
      });
      expect(mockScrollY).toBe(950);

      const historyBtn = container.querySelector('#mobile-nav-item-history') as HTMLButtonElement;
      expect(historyBtn).toBeTruthy();
      act(() => {
        historyBtn.click();
      });
      act(() => {
        flushAllRaf();
      });

      expect(mockScrollY).toBe(0);
      expect(container.querySelector('[data-testid="hist-page"]')).toBeTruthy();

      act(() => {
        window.scrollY = 220;
        window.dispatchEvent(new Event('scroll'));
      });
      expect(mockScrollY).toBe(220);

      const analyticsBtn = container.querySelector('#mobile-nav-item-analytics') as HTMLButtonElement;
      expect(analyticsBtn).toBeTruthy();
      act(() => {
        analyticsBtn.click();
      });
      act(() => {
        flushAllRaf();
      });

      expect(mockScrollY).toBe(0);
      const analyticsEl = container.querySelector('[data-testid="analytics-page"]');
      expect(analyticsEl).toBeTruthy();
      expect(analyticsEl?.getAttribute('data-expanded')).toBe('false');

      act(() => {
        vi.advanceTimersByTime(60);
      });
      expect(container.querySelector('[data-testid="analytics-page"]')?.getAttribute('data-expanded')).toBe('true');

      act(() => {
        window.scrollY = 1400;
        window.dispatchEvent(new Event('scroll'));
      });
      expect(mockScrollY).toBe(1400);

      const dashBtn = container.querySelector('#mobile-nav-item-dashboard') as HTMLButtonElement;
      expect(dashBtn).toBeTruthy();
      act(() => {
        dashBtn.click();
      });
      act(() => {
        flushAllRaf();
      });

      expect(mockScrollY).toBe(950);
      expect(container.querySelector('[data-testid="dash-page"]')).toBeTruthy();

      act(() => {
        historyBtn.click();
      });
      act(() => {
        flushAllRaf();
      });

      expect(mockScrollY).toBe(220);

      act(() => {
        analyticsBtn.click();
      });
      act(() => {
        flushAllRaf();
      });

      expect(mockScrollY).toBe(1400);
    } finally {
      window.scrollTo = origScrollTo;
      window.requestAnimationFrame = origRAF;
      if (origScrollYDesc) {
        Object.defineProperty(window, 'scrollY', origScrollYDesc);
      } else {
        delete (window as any).scrollY;
      }
      vi.useRealTimers();
    }
  });

  // 6. SessionView chunk prewarming occurs before the first workout navigation
  it('6. SessionView chunk prewarming triggers on pointer interactions before workout navigation', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-05T10:00:00Z'));
    try {
      const onPrewarmSessionSpy = vi.fn();
      const onStartWorkoutSpy = vi.fn();
      const programToday = createInitialProgram('2026-11-05');
      const mockFitness = createMockFitnessContext({
        programs: [programToday],
        activeProgram: programToday,
        appState: makeTestAppState({ cycleStart: '2026-11-05', activeProgramId: programToday.id })
      });

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <FitnessDerivedProvider>
              <ConfirmProvider>
                <Dashboard
                  onStartWorkout={onStartWorkoutSpy}
                  onNavigateToHistory={vi.fn()}
                  onPrewarmSession={onPrewarmSessionSpy}
                />
              </ConfirmProvider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        );
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const startBtn = buttons.find(b => b.textContent?.includes('Start Session'));
      expect(startBtn).toBeDefined();
      expect(startBtn?.disabled).toBe(false);

      act(() => {
        startBtn!.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true }));
      });

      expect(onPrewarmSessionSpy).toHaveBeenCalledTimes(1);
      expect(onStartWorkoutSpy).not.toHaveBeenCalled();

      act(() => {
        startBtn!.click();
      });

      expect(onStartWorkoutSpy).toHaveBeenCalledWith('push-a');
    } finally {
      vi.useRealTimers();
    }
  });

  // 7. Auto-backup storage efficiency & 5,000 logs restore integrity
  it('7. Pushing auto-backup with 5,000 logs avoids writing full history to localStorage and restoreAutoBackup preserves all 5,000 logs', async () => {
    const syntheticLogs: Record<string, SessionLog> = {};
    const baseDate = new Date('2010-01-01T00:00:00Z').getTime();
    for (let i = 0; i < 5000; i++) {
      const logId = `syn_log_${i}`;
      const dateStr = new Date(baseDate + i * 86400000).toISOString().split('T')[0];
      syntheticLogs[logId] = makeTestSessionLog({
        id: logId,
        routineId: 'push-a',
        date: dateStr,
        durationMinutes: 45,
        complete: true,
        sets: {
          e1: [{ id: `s_${i}`, weight: '100', reps: '5', done: true }]
        }
      });
    }

    let appliedSnapshot: any = null;
    let hookBackups: any = null;

    const initialPrograms = [createInitialProgram('2026-10-01')];
    const defsRef = { current: INITIAL_EXERCISE_DEFINITIONS };
    const programsRef = { current: initialPrograms };
    const routinesRef = { current: INITIAL_ROUTINES };
    const logsRef = { current: syntheticLogs };
    const appStateRef = { current: makeTestAppState({ cycleStart: '2026-10-01' }) };

    function BackupTestComponent() {
      hookBackups = useFitnessBackups({
        user: null,
        exerciseDefsRef: defsRef as any,
        programsRef: programsRef as any,
        routinesRef: routinesRef as any,
        logsRef: logsRef as any,
        appStateRef: appStateRef as any,
        commitFitnessSnapshot: (partial) => {
          appliedSnapshot = {
            exerciseDefinitions: partial.exerciseDefinitions ?? defsRef.current,
            programs: partial.programs ?? programsRef.current,
            routines: partial.routines ?? routinesRef.current,
            logs: partial.logs ?? logsRef.current,
            appState: partial.appState ?? appStateRef.current
          };
          return { success: true, snapshot: appliedSnapshot };
        }
      });
      return null;
    }

    act(() => {
      root.render(<BackupTestComponent />);
    });

    await act(async () => {
      await hookBackups.pushAutoBackup(
        initialPrograms,
        INITIAL_ROUTINES,
        syntheticLogs,
        makeTestAppState({ cycleStart: '2026-10-01' }),
        'auto-session',
        'Session with 5000 historical logs'
      );
    });

    expect(localStorage.getItem('gl_auto_backups')).toBeNull();

    const metaRaw = localStorage.getItem('gl_auto_backups_meta');
    expect(metaRaw).toBeTruthy();
    expect(metaRaw!.length).toBeLessThan(500);

    const checkpoints = hookBackups.getAutoBackups();
    expect(checkpoints.length).toBeGreaterThan(0);
    const latestCheckpoint = checkpoints[0];
    expect(latestCheckpoint.desc).toBe('Session with 5000 historical logs');
    expect(Object.keys(latestCheckpoint.logs).length).toBe(5000);

    await act(async () => {
      const res = await hookBackups.restoreAutoBackup(latestCheckpoint.timestamp);
      expect(res.success).toBe(true);
    });

    expect(appliedSnapshot).toBeTruthy();
    expect(Object.keys(appliedSnapshot.logs).length).toBe(5000);
    expect(appliedSnapshot.routines.length).toBe(INITIAL_ROUTINES.length);
    expect(appliedSnapshot.exerciseDefinitions.length).toBe(INITIAL_EXERCISE_DEFINITIONS.length);
    expect(appliedSnapshot.appState.cycleStart).toBe('2026-10-01');
  });

  // 8. Durable IndexedDB backups: migration reload survival, quota resilience, manual backup error reporting
  it('8. Durable IndexedDB backups: migration survives reload, quota failures retain recoverable backups, manual backup reports failure on error', async () => {
    const initialPrograms = [createInitialProgram('2026-10-01')];
    const legacyEntries: backupDb.AutoBackupEntry[] = [
      {
        timestamp: '2026-11-01T10:00:00.000Z',
        programs: initialPrograms,
        routines: INITIAL_ROUTINES,
        logs: {},
        appState: makeTestAppState({ cycleStart: '2026-10-01' }),
        desc: 'Legacy Point 1',
        changeType: 'manual'
      },
      {
        timestamp: '2026-11-02T10:00:00.000Z',
        programs: initialPrograms,
        routines: INITIAL_ROUTINES,
        logs: {},
        appState: makeTestAppState({ cycleStart: '2026-10-01' }),
        desc: 'Legacy Point 2',
        changeType: 'auto-session'
      }
    ];
    localStorage.setItem('gl_auto_backups', JSON.stringify(legacyEntries));

    const migrated = await backupDb.migrateLegacyLocalStorageBackups();
    expect(migrated).toHaveLength(2);
    expect(localStorage.getItem('gl_auto_backups')).toBeNull();

    const reloaded = await backupDb.getAllBackupsFromDb();
    expect(reloaded).toHaveLength(2);
    expect(reloaded[0].desc).toBe('Legacy Point 2');

    localStorage.setItem('gl_auto_backups', JSON.stringify(legacyEntries));
    backupDb.resetBackupDbForTesting();
    const originalOpen = (window as any).indexedDB.open;
    (window as any).indexedDB.open = () => {
      const blockedReq: any = {
        onsuccess: null,
        onerror: null,
        onblocked: null,
        onupgradeneeded: null,
        result: null
      };
      queueMicrotask(() => {
        if (blockedReq.onblocked) blockedReq.onblocked({ target: blockedReq });
      });
      return blockedReq;
    };

    const failedMigration = await backupDb.migrateLegacyLocalStorageBackups();
    (window as any).indexedDB.open = originalOpen;
    expect(failedMigration).toHaveLength(0);
    expect(localStorage.getItem('gl_auto_backups')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem('gl_auto_backups')!)).toHaveLength(2);

    let hookBackups: any = null;
    function FailBackupComponent() {
      hookBackups = useFitnessBackups({
        user: null,
        exerciseDefsRef: { current: INITIAL_EXERCISE_DEFINITIONS } as any,
        programsRef: { current: initialPrograms } as any,
        routinesRef: { current: INITIAL_ROUTINES } as any,
        logsRef: { current: {} } as any,
        appStateRef: { current: makeTestAppState({ cycleStart: '2026-10-01' }) } as any,
        commitFitnessSnapshot: (partial) => ({
          success: true,
          snapshot: {
            exerciseDefinitions: partial.exerciseDefinitions ?? [],
            programs: partial.programs ?? [],
            routines: partial.routines ?? [],
            logs: partial.logs ?? {},
            appState: partial.appState ?? makeTestAppState({ cycleStart: '2026-10-01' })
          }
        })
      });
      return null;
    }

    act(() => {
      root.render(<FailBackupComponent />);
    });

    vi.spyOn(backupDb, 'saveBackupToDb').mockRejectedValueOnce(new Error('QuotaExceededError in IndexedDB'));
    let result: any;
    await act(async () => {
      result = await hookBackups.createManualBackup();
    });
    expect(result.success).toBe(false);
    expect(result.message).toContain('Savepoint failed');
  });

  // 9. Account boundary backup isolation
  it('9. Account boundary backup isolation: Account A checkpoints are cleared on auth switch to Account B', async () => {
    let authCallback: any = null;
    vi.spyOn(await import('../lib/firebase'), 'onAuthStateChanged').mockImplementation((_auth, callback: any) => {
      authCallback = callback;
      return vi.fn();
    });

    vi.spyOn(firestoreService, 'getExerciseDefinitions').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getPrograms').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getRoutines').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLegacyWorkouts').mockResolvedValue([]);
    vi.spyOn(firestoreService, 'getLogs').mockResolvedValue({});
    vi.spyOn(firestoreService, 'getAppState').mockResolvedValue(null);

    let fitnessContextVal: any = null;
    function TestConsumer() {
      fitnessContextVal = useFitness();
      return <div data-testid="user">{fitnessContextVal.user?.uid || 'anon'}</div>;
    }

    act(() => {
      root.render(
        <FitnessProvider>
          <TestConsumer />
        </FitnessProvider>
      );
    });

    // 1. Log in as Account A
    await act(async () => {
      authCallback({ uid: 'user-A', email: 'userA@test.com' });
      await new Promise(r => setTimeout(r, 20));
    });

    // 2. Create checkpoint in Account A
    await act(async () => {
      await fitnessContextVal.pushAutoBackup(
        [createInitialProgram('2026-10-01')],
        INITIAL_ROUTINES,
        {},
        makeTestAppState({ cycleStart: '2026-10-01' }),
        'manual',
        'Account A Checkpoint'
      );
    });

    const backupsA = fitnessContextVal.getAutoBackups();
    expect(backupsA.some((b: any) => b.desc === 'Account A Checkpoint')).toBe(true);

    // 3. Switch auth to Account B
    await act(async () => {
      authCallback({ uid: 'user-B', email: 'userB@test.com' });
      await new Promise(r => setTimeout(r, 30));
    });

    // 4. Assert: Account A checkpoint and metadata are cleared in Account B
    const backupsB = fitnessContextVal.getAutoBackups();
    expect(backupsB.length).toBe(0);
    expect(localStorage.getItem('gl_auto_backups_meta')).toBeNull();
    const dbBackups = await backupDb.getAllBackupsFromDb();
    expect(dbBackups.length).toBe(0);
  });

  // 10. Asynchronous backup-cache hydration
  it('10. Asynchronous backup-cache hydration: DataMaintenanceSection refreshes automatically when IndexedDB read completes without manual interaction', async () => {
    let resolveDbRead: any;
    const dbReadPromise = new Promise<backupDb.AutoBackupEntry[]>((resolve) => {
      resolveDbRead = resolve;
    });

    vi.spyOn(backupDb, 'getAllBackupsFromDb').mockReturnValue(dbReadPromise);
    vi.spyOn(backupDb, 'migrateLegacyLocalStorageBackups').mockResolvedValue([]);

    act(() => {
      root.render(
        <FitnessProvider>
          <ConfirmProvider>
            <DataMaintenanceSection />
          </ConfirmProvider>
        </FitnessProvider>
      );
    });

    expect(container.textContent).toContain('No restore points available');

    await act(async () => {
      resolveDbRead([
        {
          timestamp: '2026-11-08T09:00:00.000Z',
          programs: [createInitialProgram('2026-11-01')],
          routines: INITIAL_ROUTINES,
          logs: {},
          appState: makeTestAppState({ cycleStart: '2026-11-01' }),
          desc: 'Hydrated Point From Disk',
          changeType: 'manual'
        }
      ]);
      await new Promise(r => setTimeout(r, 20));
    });

    expect(container.textContent).toContain('Hydrated Point From Disk');
  });

  // 11. Pure active-session updates under React StrictMode
  it('11. Pure active-session updates under React StrictMode: rapid edits, single auto-expand side effect, and immediate visibility flush', async () => {
    const mockFitness = createMockFitnessContext();

    act(() => {
      root.render(
        <StrictMode>
          <FitnessContext.Provider value={mockFitness}>
            <FitnessDerivedProvider>
              <ActiveSessionProvider>
                <ConfirmProvider>
                  <SessionView routineId="push-a" onExit={vi.fn()} />
                </ConfirmProvider>
              </ActiveSessionProvider>
            </FitnessDerivedProvider>
          </FitnessContext.Provider>
        </StrictMode>
      );
    });

    const weightInputs = container.querySelectorAll('input');
    const firstWeightInput = weightInputs[0] as HTMLInputElement;
    expect(firstWeightInput).toBeTruthy();

    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;

    act(() => {
      nativeSetter?.call(firstWeightInput, '118');
      firstWeightInput.dispatchEvent(new Event('input', { bubbles: true }));
      nativeSetter?.call(firstWeightInput, '120');
      firstWeightInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const markDoneButtons = container.querySelectorAll('button[aria-label="Mark set complete"]');
    expect(markDoneButtons.length).toBeGreaterThan(0);

    act(() => {
      (markDoneButtons[0] as HTMLButtonElement).click();
    });

    act(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', writable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    });

    const rawSession = localStorage.getItem('gl_active_session');
    expect(rawSession).toBeTruthy();
    const parsed = JSON.parse(rawSession!);
    expect(parsed.sessionSets['push-a__ex_0'][0].weight).toBe('120');
  });
});
