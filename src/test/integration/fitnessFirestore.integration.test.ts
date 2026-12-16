// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { doc as fbDoc, getDoc as fbGetDoc, setDoc as fbSetDoc, deleteDoc as fbDeleteDoc } from 'firebase/firestore';
import { auth, db, deleteField } from '../../lib/firebase';
import {
  saveExerciseDefinition,
  saveExerciseDefinitionsBatch,
  deleteExerciseDefinition,
  getExerciseDefinitions,
  subscribeExerciseDefinitions,
  saveProgram,
  saveProgramsBatch,
  deleteProgram,
  deleteProgramsBatch,
  getPrograms,
  subscribePrograms,
  saveRoutine,
  saveRoutinesBatch,
  deleteRoutine,
  deleteRoutinesBatch,
  getRoutines,
  subscribeRoutines,
  saveLog,
  saveLogsBatch,
  deleteLog,
  deleteLogsBatch,
  getLogs,
  subscribeLogs,
  saveAppState,
  deleteBodyWeightFields,
  getAppState,
  subscribeAppState,
} from '../../services/fitnessFirestore';
import { sanitizeAppState } from '../../utils/fitnessCalculations';
import { mergeAppState } from '../../utils/fitnessSyncHelpers';
import { ExerciseDefinition, Routine, SessionLog, TrainingProgram, AppState } from '../../types/fitness';
import { DEFAULT_USER_PREFERENCES } from '../../utils/unitConversion';
import { makeTestExercise, makeTestProgram, makeTestRoutine, makeTestRoutineExercise } from '../testFixtures';
import {
  clearAllEmulators,
  createOrSignInUser,
  signOutSafe,
  createSecondaryEmulatorClient,
  loadProjectFirestoreRules,
  setFirestoreEmulatorRules,
  waitForCondition,
  SecondaryEmulatorClient,
} from './emulatorHelpers';

describe('fitnessFirestore.ts Real Firestore Emulator Integration', () => {
  const secondaryClients: SecondaryEmulatorClient[] = [];

  beforeEach(async () => {
    await signOutSafe(auth);
    await clearAllEmulators();
    await setFirestoreEmulatorRules(loadProjectFirestoreRules());
  });

  afterEach(async () => {
    while (secondaryClients.length > 0) {
      const client = secondaryClients.pop()!;
      await client.cleanup();
    }
    await signOutSafe(auth);
    await setFirestoreEmulatorRules(loadProjectFirestoreRules());
  });

  it('performs ExerciseDefinition, Program, Routine, Log, and AppState CRUD with sanitization and log ID round-trip', async () => {
    const user = await createOrSignInUser(auth, 'crud-user@example.com');
    const uid = user.uid;

    const def: ExerciseDefinition = makeTestExercise({
      id: 'def-incline',
      name: 'Incline Dumbbell Press',
      target: 'Upper Chest',
      primaryMuscles: ['chest'],
      equipment: ['dumbbell'],
      updatedAt: 1000,
    });
    await saveExerciseDefinition(uid, def);
    const defs = await getExerciseDefinitions(uid);
    expect(defs).toHaveLength(1);
    expect(defs[0].id).toBe('def-incline');
    expect(defs[0].name).toBe('Incline Dumbbell Press');

    const routine: Routine = makeTestRoutine({
      id: 'rt-push',
      name: 'Push A',
      type: 'push',
      badge: 'DAY 1 · PUSH',
      exerciseAssignments: [
        makeTestRoutineExercise({
          id: 'assign-incline',
          exerciseDefinitionId: 'def-incline',
          prescribedSets: 3,
          prescribedReps: '8-10',
          restSeconds: 90,
        }),
      ],
      updatedAt: 2000,
    });
    await saveRoutine(uid, routine);
    const routines = await getRoutines(uid);
    expect(routines).toHaveLength(1);
    expect(routines[0].id).toBe('rt-push');
    expect(routines[0].exerciseAssignments).toHaveLength(1);

    const program: TrainingProgram = makeTestProgram({
      id: 'prog-push-pull',
      name: 'Push Pull Split',
      routineIds: ['rt-push'],
      schedule: {
        mode: 'rotation',
        anchorDate: '2026-04-01',
        cycleLength: 2,
        slots: [
          { position: 1, kind: 'routine', routineId: 'rt-push' },
          { position: 2, kind: 'rest' },
        ],
        progressionMode: 'carry_forward',
      },
      updatedAt: 2500,
    });
    await saveProgram(uid, program);
    const programs = await getPrograms(uid);
    expect(programs).toHaveLength(1);
    expect(programs[0].id).toBe('prog-push-pull');

    const logId = '2026-04-01_rt-push_1';
    const log: SessionLog = {
      id: logId,
      routineId: 'rt-push',
      programId: 'prog-push-pull',
      date: '2026-04-01',
      complete: true,
      durationMinutes: 42,
      sets: {
        'assign-incline': [{ id: 's1', weight: '32', reps: '10', done: true }],
      },
      routineSnapshot: {
        name: 'Push A',
        type: 'push',
        badge: 'DAY 1 · PUSH',
      },
      exerciseSnapshots: {
        'assign-incline': {
          routineExerciseId: 'assign-incline',
          exerciseDefinitionId: 'def-incline',
          name: 'Incline Dumbbell Press',
          primaryMuscles: ['chest'],
          secondaryMuscles: [],
          equipment: ['dumbbell'],
          target: 'Upper Chest',
        },
      },
      updatedAt: 3000,
    };
    await saveLog(uid, logId, log);

    // Raw Firestore document body must omit redundant `id`, while getLogs() restores it from doc.id
    const rawSnap = await fbGetDoc(fbDoc(db, 'users', uid, 'logs', logId));
    expect(rawSnap.exists()).toBe(true);
    expect(rawSnap.data()?.id).toBeUndefined();

    const loadedLogs = await getLogs(uid);
    expect(loadedLogs[logId]).toBeDefined();
    expect(loadedLogs[logId].id).toBe(logId);
    expect(loadedLogs[logId].sets['assign-incline'][0].weight).toBe('32');

    // AppState merge behavior
    await saveAppState(uid, { activeProgramId: 'prog-push-pull', cycleStart: '2026-04-01', weightLog: { '2026-04-01': 80 } });
    await saveAppState(uid, { cycleStart: '2026-04-02' }, true);
    const loadedState = await getAppState(uid);
    expect(loadedState?.activeProgramId).toBe('prog-push-pull');
    expect(loadedState?.cycleStart).toBe('2026-04-02');
    expect(loadedState?.weightLog?.['2026-04-01']).toBe(80);

    // Single deletions
    await deleteLog(uid, logId);
    expect(Object.keys(await getLogs(uid))).toHaveLength(0);
    await deleteProgram(uid, 'prog-push-pull');
    expect(await getPrograms(uid)).toHaveLength(0);
    await deleteRoutine(uid, 'rt-push');
    expect(await getRoutines(uid)).toHaveLength(0);
    await deleteExerciseDefinition(uid, 'def-incline');
    expect(await getExerciseDefinitions(uid)).toHaveLength(0);
  });

  it('rejects writes atomically within a chunk when Firestore rules deny target collections', async () => {
    const user = await createOrSignInUser(auth, 'atomic-user@example.com');
    const uid = user.uid;

    const def = makeTestExercise({ id: 'def-row', name: 'Barbell Row', target: 'Upper Back', updatedAt: 1000 });
    const routine = makeTestRoutine({
      id: 'rt-pull',
      name: 'Pull A',
      type: 'pull',
      badge: 'PULL',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'def-row', order: 0 }),
        makeTestRoutineExercise({ id: 'a2', exerciseDefinitionId: 'def-curl', order: 1 }),
      ],
      updatedAt: 1000,
    });
    await saveExerciseDefinition(uid, def);
    await saveRoutine(uid, routine);

    const denyRoutineWriteRules = `rules_version = '2';
service cloud.firestore {
  match /databases/{database}/documents {
    match /users/{userId}/exerciseDefinitions/{id} {
      allow read, write: if request.auth != null && request.auth.uid == userId;
    }
    match /users/{userId}/routines/{id} {
      allow read: if request.auth != null && request.auth.uid == userId;
      allow write: if false;
    }
  }
}`;
    try {
      await setFirestoreEmulatorRules(denyRoutineWriteRules);
      await expect(
        saveRoutinesBatch(uid, [
          {
            ...routine,
            exerciseAssignments: routine.exerciseAssignments.filter((a) => a.exerciseDefinitionId !== 'def-row'),
            updatedAt: 2000,
          },
        ])
      ).rejects.toThrow();
    } finally {
      await setFirestoreEmulatorRules(loadProjectFirestoreRules());
    }

    const routinesAfterAbort = await getRoutines(uid);
    expect(routinesAfterAbort[0].exerciseAssignments).toHaveLength(2);
  });

  it('commits and deletes batches >= 405 documents across multiple chunks for definitions, programs, routines, and logs', async () => {
    const user = await createOrSignInUser(auth, 'batch-user@example.com');
    const uid = user.uid;

    const defs: ExerciseDefinition[] = Array.from({ length: 405 }, (_, i) =>
      makeTestExercise({
        id: `def-${i}`,
        name: `Exercise ${i}`,
        target: 'Chest',
        updatedAt: 1000 + i,
      })
    );
    await saveExerciseDefinitionsBatch(uid, defs);
    expect(await getExerciseDefinitions(uid)).toHaveLength(405);

    const routines: Routine[] = Array.from({ length: 405 }, (_, i) =>
      makeTestRoutine({
        id: `rt-${i}`,
        name: `Routine ${i}`,
        type: 'push',
        badge: 'PUSH',
        exerciseAssignments: [],
        updatedAt: 2000 + i,
      })
    );
    await saveRoutinesBatch(uid, routines);
    expect(await getRoutines(uid)).toHaveLength(405);

    const programs: TrainingProgram[] = Array.from({ length: 405 }, (_, i) =>
      makeTestProgram({
        id: `prog-${i}`,
        name: `Program ${i}`,
        routineIds: [],
        updatedAt: 2500 + i,
      })
    );
    await saveProgramsBatch(uid, programs);
    expect(await getPrograms(uid)).toHaveLength(405);

    const logs: Record<string, SessionLog> = {};
    const logIds: string[] = [];
    for (let i = 0; i < 405; i++) {
      const id = `2026-04-01_rt_${i}`;
      logIds.push(id);
      logs[id] = {
        id,
        routineId: `rt-${i}`,
        date: '2026-04-01',
        complete: true,
        durationMinutes: 20,
        sets: {},
        routineSnapshot: { name: `Routine ${i}`, type: 'push' },
        exerciseSnapshots: {},
        updatedAt: 3000 + i,
      };
    }
    await saveLogsBatch(uid, logs);
    expect(Object.keys(await getLogs(uid))).toHaveLength(405);

    await deleteLogsBatch(uid, logIds);
    expect(Object.keys(await getLogs(uid))).toHaveLength(0);

    await deleteRoutinesBatch(uid, routines.map((r) => r.id));
    expect(await getRoutines(uid)).toHaveLength(0);

    await deleteProgramsBatch(uid, programs.map((p) => p.id));
    expect(await getPrograms(uid)).toHaveLength(0);
  });

  it('delivers realtime updates across all 5 subscriptions from a second client and stops after unsubscribe', async () => {
    const email = 'realtime-sub@example.com';
    const user = await createOrSignInUser(auth, email);
    const uid = user.uid;

    const remote = createSecondaryEmulatorClient('sub');
    secondaryClients.push(remote);
    await createOrSignInUser(remote.auth, email);

    const defEvents: string[] = [];
    const programEvents: string[] = [];
    const routineEvents: string[] = [];
    const logEvents: string[] = [];
    const stateEvents: AppState[] = [];

    const unsubDefs = subscribeExerciseDefinitions(uid, (changes) => {
      changes.forEach((c) => defEvents.push(`${c.type}:${c.doc.id}`));
    });
    const unsubPrograms = subscribePrograms(uid, (changes) => {
      changes.forEach((c) => programEvents.push(`${c.type}:${c.doc.id}`));
    });
    const unsubRoutines = subscribeRoutines(uid, (changes) => {
      changes.forEach((c) => routineEvents.push(`${c.type}:${c.doc.id}`));
    });
    const unsubLogs = subscribeLogs(uid, (changes) => {
      changes.forEach((c) => logEvents.push(`${c.type}:${c.doc.id}`));
    });
    const unsubState = subscribeAppState(uid, (state, hasPendingWrites) => {
      if (!hasPendingWrites) stateEvents.push(state);
    });

    await fbSetDoc(fbDoc(remote.db, 'users', uid, 'exerciseDefinitions', 'ex-rt'), {
      id: 'ex-rt',
      name: 'RT Bench',
      target: 'Chest',
      primaryMuscles: ['chest'],
      secondaryMuscles: [],
      equipment: ['barbell'],
      loadMode: 'external',
      trackingMode: 'weight_reps',
      updatedAt: 1000,
    });
    await fbSetDoc(fbDoc(remote.db, 'users', uid, 'programs', 'prog-rt'), {
      id: 'prog-rt',
      name: 'RT Program',
      routineIds: ['rt-rt'],
      schedule: {
        mode: 'rotation',
        anchorDate: '2026-04-02',
        cycleLength: 1,
        slots: [{ position: 1, kind: 'routine', routineId: 'rt-rt' }],
      },
      updatedAt: 1000,
    });
    await fbSetDoc(fbDoc(remote.db, 'users', uid, 'routines', 'rt-rt'), {
      id: 'rt-rt',
      name: 'RT Routine',
      type: 'push',
      badge: 'PUSH',
      exerciseAssignments: [],
      updatedAt: 1000,
    });
    await fbSetDoc(fbDoc(remote.db, 'users', uid, 'logs', 'log-rt'), {
      routineId: 'rt-rt',
      date: '2026-04-02',
      complete: true,
      durationMinutes: 30,
      sets: {},
      updatedAt: 1000,
    });
    await fbSetDoc(fbDoc(remote.db, 'users', uid), {
      activeProgramId: 'prog-rt',
      cycleStart: '2026-04-02',
      updatedAt: 1000,
    });

    await waitForCondition(
      () =>
        defEvents.includes('added:ex-rt') &&
        programEvents.includes('added:prog-rt') &&
        routineEvents.includes('added:rt-rt') &&
        logEvents.includes('added:log-rt') &&
        stateEvents.some((s) => s.cycleStart === '2026-04-02'),
      { description: 'all 5 realtime subscription callbacks' }
    );

    unsubDefs();
    unsubPrograms();
    unsubRoutines();
    unsubLogs();
    unsubState();

    const prevCounts = {
      defs: defEvents.length,
      programs: programEvents.length,
      routines: routineEvents.length,
      logs: logEvents.length,
      state: stateEvents.length,
    };

    await fbDeleteDoc(fbDoc(remote.db, 'users', uid, 'exerciseDefinitions', 'ex-rt'));
    await fbDeleteDoc(fbDoc(remote.db, 'users', uid, 'programs', 'prog-rt'));
    await fbDeleteDoc(fbDoc(remote.db, 'users', uid, 'routines', 'rt-rt'));
    await fbDeleteDoc(fbDoc(remote.db, 'users', uid, 'logs', 'log-rt'));
    await fbSetDoc(fbDoc(remote.db, 'users', uid), { cycleStart: '2026-04-09', updatedAt: 2000 }, { merge: true });

    await new Promise((r) => setTimeout(r, 400));
    expect(defEvents.length).toBe(prevCounts.defs);
    expect(programEvents.length).toBe(prevCounts.programs);
    expect(routineEvents.length).toBe(prevCounts.routines);
    expect(logEvents.length).toBe(prevCounts.logs);
    expect(stateEvents.length).toBe(prevCounts.state);
  });

  it('persists body-weight deletion markers via deleteBodyWeightFields(), preserves siblings and cycleStart metadata, and clears marker on newer re-log via saveAppState()', async () => {
    const user = await createOrSignInUser(auth, 'weight-marker@example.com');
    const uid = user.uid;

    await saveAppState(uid, {
      cycleStart: '2026-04-01',
      cycleStartUpdatedAt: 1000,
      weightLog: {
        '2026-04-01': { weight: 80.0, updatedAt: 1000 },
        '2026-04-02': { weight: 80.4, updatedAt: 2000 },
        '2026-04-03': { weight: 80.8, updatedAt: 3000 },
      },
      updatedAt: 3000,
    });

    await deleteBodyWeightFields(uid, ['2026-04-02'], 5000);

    const rawAfterDelete = await fbGetDoc(fbDoc(db, 'users', uid));
    expect(rawAfterDelete.exists()).toBe(true);
    const rawDataAfterDelete = rawAfterDelete.data();
    expect(Object.prototype.hasOwnProperty.call(rawDataAfterDelete?.weightLog || {}, '2026-04-02')).toBe(false);
    expect(rawDataAfterDelete?.deletedWeightDates?.['2026-04-02']).toBe(5000);
    expect(rawDataAfterDelete?.weightLog?.['2026-04-01']).toEqual({ weight: 80.0, updatedAt: 1000 });
    expect(rawDataAfterDelete?.weightLog?.['2026-04-03']).toEqual({ weight: 80.8, updatedAt: 3000 });
    expect(rawDataAfterDelete?.cycleStart).toBe('2026-04-01');
    expect(rawDataAfterDelete?.cycleStartUpdatedAt).toBe(1000);

    const stateAfterDelete = await getAppState(uid);
    expect(stateAfterDelete?.weightLog?.['2026-04-02']).toBeUndefined();
    expect(stateAfterDelete?.deletedWeightDates?.['2026-04-02']).toBe(5000);
    expect(stateAfterDelete?.weightLog?.['2026-04-01']).toEqual({ weight: 80.0, updatedAt: 1000 });
    expect(stateAfterDelete?.weightLog?.['2026-04-03']).toEqual({ weight: 80.8, updatedAt: 3000 });
    expect(stateAfterDelete?.cycleStart).toBe('2026-04-01');
    expect(stateAfterDelete?.cycleStartUpdatedAt).toBe(1000);

    await saveAppState(
      uid,
      {
        weightLog: {
          '2026-04-02': { weight: 81.2, updatedAt: 7000 },
        },
        deletedWeightDates: {
          '2026-04-02': deleteField(),
        },
        updatedAt: 7000,
      },
      true
    );

    const rawAfterRelog = await fbGetDoc(fbDoc(db, 'users', uid));
    expect(rawAfterRelog.exists()).toBe(true);
    const rawDataAfterRelog = rawAfterRelog.data();
    expect(rawDataAfterRelog?.weightLog?.['2026-04-02']).toEqual({ weight: 81.2, updatedAt: 7000 });
    expect(Object.prototype.hasOwnProperty.call(rawDataAfterRelog?.deletedWeightDates || {}, '2026-04-02')).toBe(false);
    expect(rawDataAfterRelog?.weightLog?.['2026-04-01']).toEqual({ weight: 80.0, updatedAt: 1000 });
    expect(rawDataAfterRelog?.weightLog?.['2026-04-03']).toEqual({ weight: 80.8, updatedAt: 3000 });
    expect(rawDataAfterRelog?.cycleStart).toBe('2026-04-01');
    expect(rawDataAfterRelog?.cycleStartUpdatedAt).toBe(1000);

    const stateAfterRelog = await getAppState(uid);
    expect(stateAfterRelog?.weightLog?.['2026-04-02']).toEqual({ weight: 81.2, updatedAt: 7000 });
    expect(stateAfterRelog?.deletedWeightDates?.['2026-04-02']).toBeUndefined();
    expect(stateAfterRelog?.weightLog?.['2026-04-01']).toEqual({ weight: 80.0, updatedAt: 1000 });
    expect(stateAfterRelog?.weightLog?.['2026-04-03']).toEqual({ weight: 80.8, updatedAt: 3000 });
    expect(stateAfterRelog?.cycleStart).toBe('2026-04-01');
    expect(stateAfterRelog?.cycleStartUpdatedAt).toBe(1000);
  });

  it('prevents an older offline weight entry from overriding a persisted deletion marker across two independent emulator clients', async () => {
    const email = 'weight-reconcile@example.com';
    const userA = await createOrSignInUser(auth, email);
    const uid = userA.uid;

    // Seed initial 3 dated entries via Client A
    await saveAppState(uid, {
      cycleStart: '2026-04-01',
      cycleStartUpdatedAt: 1000,
      weightLog: {
        '2026-04-01': { weight: 80.0, updatedAt: 1000 },
        '2026-04-02': { weight: 80.4, updatedAt: 2000 },
        '2026-04-03': { weight: 80.8, updatedAt: 3000 },
      },
      updatedAt: 3000,
    });

    // Client B holds an independent pre-deletion local copy while offline and adds an unrelated sibling entry
    const clientB = createSecondaryEmulatorClient('weight-reconcile');
    secondaryClients.push(clientB);
    await createOrSignInUser(clientB.auth, email);

    const clientBLocalState: AppState = {
      activeProgramId: null,
      preferences: DEFAULT_USER_PREFERENCES,
      cycleStart: '2026-04-01',
      cycleStartUpdatedAt: 1000,
      weightLog: {
        '2026-04-01': { weight: 80.0, updatedAt: 1000 },
        '2026-04-02': { weight: 80.4, updatedAt: 2000 }, // older than deletion marker 5000
        '2026-04-03': { weight: 80.8, updatedAt: 3000 },
        '2026-04-04': { weight: 81.1, updatedAt: 6000 }, // unrelated sibling bumps AppState.updatedAt to 6000
      },
      updatedAt: 6000,
    };

    // Client A deletes '2026-04-02' online at timestamp 5000
    await deleteBodyWeightFields(uid, ['2026-04-02'], 5000);

    // Client B reconnects, reads canonical cloud state from real Firestore Emulator, and reconciles
    const remoteSnap = await fbGetDoc(fbDoc(clientB.db, 'users', uid));
    expect(remoteSnap.exists()).toBe(true);
    const cloudStateOnB = sanitizeAppState(remoteSnap.data());

    const reconcileRes = mergeAppState(clientBLocalState, cloudStateOnB);
    expect(reconcileRes.merged.weightLog?.['2026-04-02']).toBeUndefined();
    expect(reconcileRes.merged.deletedWeightDates?.['2026-04-02']).toBe(5000);
    expect(reconcileRes.deletedWeightDatesToSync).toEqual([]);
    expect(reconcileRes.needsUpload).toBe(true);

    // Client B commits the reconciled AppState back to Firestore Emulator
    await fbSetDoc(fbDoc(clientB.db, 'users', uid), reconcileRes.merged as any, { merge: true });

    // Both clients observe the persisted deletion marker intact and no resurrected older weight entry
    const rawCloudAfterReconcile = await fbGetDoc(fbDoc(db, 'users', uid));
    const rawCloudData = rawCloudAfterReconcile.data();
    expect(Object.prototype.hasOwnProperty.call(rawCloudData?.weightLog || {}, '2026-04-02')).toBe(false);
    expect(rawCloudData?.deletedWeightDates?.['2026-04-02']).toBe(5000);

    const stateSeenByClientA = await getAppState(uid);
    expect(stateSeenByClientA?.weightLog?.['2026-04-02']).toBeUndefined();
    expect(stateSeenByClientA?.deletedWeightDates?.['2026-04-02']).toBe(5000);
    expect(stateSeenByClientA?.weightLog?.['2026-04-01']).toEqual({ weight: 80.0, updatedAt: 1000 });
    expect(stateSeenByClientA?.weightLog?.['2026-04-03']).toEqual({ weight: 80.8, updatedAt: 3000 });
    expect(stateSeenByClientA?.weightLog?.['2026-04-04']).toEqual({ weight: 81.1, updatedAt: 6000 });
    expect(stateSeenByClientA?.cycleStart).toBe('2026-04-01');
    expect(stateSeenByClientA?.cycleStartUpdatedAt).toBe(1000);
  });
});
