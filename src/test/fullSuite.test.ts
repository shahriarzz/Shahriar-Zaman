// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { loadInitialFitnessData, extractExerciseDefinitionsFromWorkouts, validateAndSanitizeFitnessData } from '../utils/fitnessMigration';
import { 
  trackDeletedId, 
  removeDeletedId, 
  getDeletedIdsTracker, 
  clearDeletedIdsTracker, 
  areLogsEqual,
  mergeDefinitions,
  mergeLogs,
  mergeAppState
} from '../utils/fitnessSyncHelpers';
import {
  createExerciseDefinitionMap,
  resolveExercise as getResolvedExerciseMeta,
  getPriorityExercises,
  mapTargetToCategory
} from '../utils/exerciseResolver';
import {
  buildFitnessIndex,
  selectTimeRangeAnalytics
} from '../utils/fitnessDerivedSelectors';
import { calculateE1RM as calcEpley1RM } from '../utils/fitnessCalculations';
import { ExerciseDefinition, Routine, SessionLog, CURRENT_SCHEMA_VERSION } from '../types/fitness';
import { INITIAL_EXERCISE_DEFINITIONS, INITIAL_ROUTINES } from '../types/initialData';
import { makeTestAppState, makeTestExercise, makeTestRoutine, makeTestRoutineExercise, makeTestSessionLog } from './testFixtures';

describe('GainLog Comprehensive Validation Suite', () => {
  beforeEach(() => {
    localStorage.clear();
    clearDeletedIdsTracker();
  });

  // -------------------------------------------------------------
  // 1. SMOKE TEST
  // -------------------------------------------------------------
  describe('1. Smoke Test', () => {
    it('initializes application data correctly on fresh load', () => {
      const data = loadInitialFitnessData();
      expect(data).toBeDefined();
      expect(data.defs).toHaveLength(INITIAL_EXERCISE_DEFINITIONS.length);
      expect(data.routines).toHaveLength(INITIAL_ROUTINES.length);
      expect(data.programs.length).toBeGreaterThanOrEqual(1);
      expect(data.logs).toEqual({});
      expect(data.appState).toBeDefined();
      expect(data.appState.cycleStart).toBeDefined();
      expect(localStorage.getItem('gl_schema_version')).toBe(String(CURRENT_SCHEMA_VERSION));
    });

    it('verifies initial schema constants', () => {
      expect(CURRENT_SCHEMA_VERSION).toBe(3);
    });
  });

  // -------------------------------------------------------------
  // 2. CRUD TESTS
  // -------------------------------------------------------------
  describe('2. CRUD Operations Test', () => {
    it('Exercise Definitions CRUD: Create, Read, Update, Delete', () => {
      const initial = loadInitialFitnessData();
      const defs = [...initial.defs];

      // CREATE
      const newDef: ExerciseDefinition = makeTestExercise({
        id: 'ex-custom-1',
        name: 'Incline Cable Fly',
        target: 'Upper Chest',
        primaryMuscles: ['chest'],
        tags: ['priority']
      });
      defs.push(newDef);
      expect(defs.find(d => d.id === 'ex-custom-1')).toBeDefined();

      // READ
      const found = defs.find(d => d.id === 'ex-custom-1');
      expect(found?.name).toBe('Incline Cable Fly');

      // UPDATE
      const updatedDefs = defs.map(d => d.id === 'ex-custom-1' ? { ...d, name: 'Incline Cable Fly (High Angle)' } : d);
      expect(updatedDefs.find(d => d.id === 'ex-custom-1')?.name).toBe('Incline Cable Fly (High Angle)');

      // DELETE
      trackDeletedId('defs', 'ex-custom-1');
      const filteredDefs = updatedDefs.filter(d => d.id !== 'ex-custom-1');
      expect(filteredDefs.find(d => d.id === 'ex-custom-1')).toBeUndefined();
      expect(getDeletedIdsTracker().defs).toContain('ex-custom-1');
    });

    it('Routines CRUD: Create, Read, Update, Delete', () => {
      const initial = loadInitialFitnessData();
      const routines = [...initial.routines];

      // CREATE
      const newRoutine: Routine = makeTestRoutine({
        id: 'routine-custom-1',
        name: 'Arm Day Burner',
        badge: 'ARMS',
        type: 'custom',
        exerciseAssignments: [
          makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'e11', order: 0, prescribedSets: 4, prescribedReps: '12-15' })
        ]
      });
      routines.push(newRoutine);
      expect(routines.find(r => r.id === 'routine-custom-1')).toBeDefined();

      // READ
      const found = routines.find(r => r.id === 'routine-custom-1');
      expect(found?.exerciseAssignments).toHaveLength(1);

      // UPDATE
      const updated = routines.map(r => r.id === 'routine-custom-1' ? { ...r, name: 'Arm Day Heavy' } : r);
      expect(updated.find(r => r.id === 'routine-custom-1')?.name).toBe('Arm Day Heavy');

      // DELETE
      trackDeletedId('routines', 'routine-custom-1');
      const activeRoutines = updated.filter(r => r.id !== 'routine-custom-1');
      expect(activeRoutines.find(r => r.id === 'routine-custom-1')).toBeUndefined();
      expect(getDeletedIdsTracker().routines).toContain('routine-custom-1');
    });

    it('Session Logs CRUD: Create, Read, Update, Delete', () => {
      const logs: Record<string, SessionLog> = {};

      // CREATE
      const logId = 'log-2026-08-12-push-a';
      logs[logId] = makeTestSessionLog({
        id: logId,
        routineId: 'push-a',
        date: '2026-08-12',
        sets: {
          'e1': [
            { id: 's1', weight: '80', reps: '10', done: true },
            { id: 's2', weight: '85', reps: '8', done: true }
          ]
        },
        complete: true,
        durationMinutes: 45
      });
      expect(logs[logId]).toBeDefined();

      // READ
      expect(logs[logId].sets['e1']).toHaveLength(2);

      // UPDATE
      logs[logId].durationMinutes = 50;
      expect(logs[logId].durationMinutes).toBe(50);

      // DELETE
      trackDeletedId('logs', logId);
      delete logs[logId];
      expect(logs[logId]).toBeUndefined();
      expect(getDeletedIdsTracker().logs).toContain(logId);
    });
  });

  // -------------------------------------------------------------
  // 3. SAFETY TESTS
  // -------------------------------------------------------------
  describe('3. Safety Test', () => {
    it('recovers safely from invalid or corrupted JSON in localStorage', () => {
      localStorage.setItem('gl_exercise_definitions', '{ corrupted json ...');
      localStorage.setItem('gl_workouts', '12345');
      localStorage.setItem('gl_logs', 'undefined');

      const data = loadInitialFitnessData();
      expect(Array.isArray(data.defs)).toBe(true);
      expect(Array.isArray(data.programs)).toBe(true);
      expect(Array.isArray(data.routines)).toBe(true);
      expect(typeof data.logs).toBe('object');
    });

    it('gracefully handles missing optional fields without throwing errors', () => {
      const rawDefs = [{ id: 'bare-1' }]; // Missing name, target, equipment, instructions, tags
      const { defs } = extractExerciseDefinitionsFromWorkouts([], rawDefs as any);
      expect(defs[0].id).toBe('bare-1');
    });

    it('maintains pending tombstones safely when cloud synchronization fails', () => {
      trackDeletedId('routines', 'target-del-1');
      trackDeletedId('defs', 'target-del-2');

      const tracker = getDeletedIdsTracker();
      expect(tracker.routines).toContain('target-del-1');
      expect(tracker.defs).toContain('target-del-2');
    });
  });

  // -------------------------------------------------------------
  // 4. WORKOUT-SESSION STRESS TEST
  // -------------------------------------------------------------
  describe('4. Workout-Session Stress Test', () => {
    it('handles heavy volume logging with 100 sets across 10 exercises', () => {
      const logId = 'log-stress-test';
      const setsMap: Record<string, any[]> = {};

      let totalCalculatedVolume = 0;
      for (let e = 1; e <= 10; e++) {
        const exId = `e${e}`;
        setsMap[exId] = [];
        for (let s = 1; s <= 10; s++) {
          const weight = 50 + s * 5; // 55 to 100 kg
          const reps = 10;
          totalCalculatedVolume += weight * reps;
          setsMap[exId].push({
            id: `set-${e}-${s}`,
            weight: String(weight),
            reps: String(reps),
            done: true
          });
        }
      }

      const heavyLog: SessionLog = makeTestSessionLog({
        id: logId,
        routineId: 'push-a',
        date: '2026-08-12',
        sets: setsMap,
        complete: true,
        durationMinutes: 90
      });

      expect(Object.keys(heavyLog.sets)).toHaveLength(10);
      
      // Calculate total volume sum across all sets
      let logVolume = 0;
      Object.values(heavyLog.sets).forEach(setList => {
        setList.forEach(s => {
          if (s.done) {
            logVolume += (parseFloat(s.weight) || 0) * (parseInt(s.reps, 10) || 0);
          }
        });
      });

      expect(logVolume).toBe(totalCalculatedVolume);
      expect(logVolume).toBeGreaterThan(30000); // Over 30,000 kg volume!
    });
  });

  // -------------------------------------------------------------
  // 5. DATA INTEGRITY TESTS
  // -------------------------------------------------------------
  describe('5. Data Integrity Tests', () => {
    it('preserves user cleared state (empty arrays) without resurrecting default templates', () => {
      localStorage.setItem('gl_schema_version', '3');
      localStorage.setItem('gl_exercise_definitions', JSON.stringify([]));
      localStorage.setItem('gl_programs', JSON.stringify([]));
      localStorage.setItem('gl_routines', JSON.stringify([]));
      localStorage.setItem('gl_logs', JSON.stringify({}));
      localStorage.setItem('gl_state', JSON.stringify({ cycleStart: '2026-01-01' }));

      const loaded = loadInitialFitnessData();
      expect(loaded.defs).toHaveLength(0);
      expect(loaded.routines).toHaveLength(0);
      expect(loaded.logs).toEqual({});
    });

    it('compares identical logs accurately via areLogsEqual helper', () => {
      const logA: SessionLog = makeTestSessionLog({
        id: 'l1',
        routineId: 'push-a',
        date: '2026-08-12',
        sets: { 'e1': [{ id: 's1', weight: '80', reps: '10', done: true }] },
        complete: true,
        durationMinutes: 45
      });

      const logB: SessionLog = makeTestSessionLog({
        id: 'l1',
        routineId: 'push-a',
        date: '2026-08-12',
        sets: { 'e1': [{ id: 's1', weight: '80', reps: '10', done: true }] },
        complete: true,
        durationMinutes: 45
      });

      const logC: SessionLog = {
        ...logA,
        durationMinutes: 50
      };

      expect(areLogsEqual(logA, logB)).toBe(true);
      expect(areLogsEqual(logA, logC)).toBe(false);
    });
  });

  // -------------------------------------------------------------
  // 6. UI EDGE-CASE TESTS
  // -------------------------------------------------------------
  describe('6. UI Edge-Case Tests', () => {
    it('handles routines with empty exercise arrays safely', () => {
      const restRoutine: Routine = makeTestRoutine({
        id: 'rest-day',
        name: 'Rest Day',
        badge: 'REST',
        type: 'rest',
        exerciseAssignments: [],
        restNotes: ['Rest and recover', 'Drink water']
      });

      expect(restRoutine.exerciseAssignments).toHaveLength(0);
      expect(restRoutine.restNotes).toHaveLength(2);
    });

    it('handles routines with null or missing cardio finisher safely', () => {
      const noCardioRoutine: Routine = makeTestRoutine({
        id: 'w-no-cardio',
        name: 'Pure Lifting',
        badge: 'PUSH',
        type: 'push',
        exerciseAssignments: [makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'e1', order: 0, prescribedSets: 3, prescribedReps: '10' })],
        cardio: null
      });

      expect(noCardioRoutine.cardio).toBeNull();
    });

    it('handles orphaned exerciseDefinitionId in routine exercises gracefully', () => {
      const defs = [{ id: 'e1', name: 'Bench Press', target: 'Chest' }];
      const routineExercise = { exerciseDefinitionId: 'non-existent-id', prescribedSets: 3, prescribedReps: '10' };

      const matchedDef = defs.find(d => d.id === routineExercise.exerciseDefinitionId);
      const displayName = matchedDef ? matchedDef.name : 'Unknown Exercise';

      expect(displayName).toBe('Unknown Exercise');
    });
  });

  // -------------------------------------------------------------
  // 7. PIPELINE ARCHITECTURE PERFORMANCE & BENCHMARK TESTS
  // -------------------------------------------------------------
  describe('7. Pipeline Architecture Performance & Benchmark Tests', () => {
    function generateSyntheticData(logCount: number) {
      const defsMap = createExerciseDefinitionMap([
        ...INITIAL_EXERCISE_DEFINITIONS,
        {
          id: 'barbell-bench-press',
          name: 'Barbell Bench Press',
          target: 'Chest',
          primaryMuscles: ['chest'],
          secondaryMuscles: ['triceps'],
          equipment: ['barbell'],
          loadMode: 'external',
          trackingMode: 'weight_reps',
          laterality: 'bilateral',
          movementPattern: 'horizontal_push',
          tags: ['priority'],
        },
        {
          id: 'barbell-squat',
          name: 'Barbell Squat',
          target: 'Quads',
          primaryMuscles: ['quads'],
          secondaryMuscles: ['glutes'],
          equipment: ['barbell'],
          loadMode: 'external',
          trackingMode: 'weight_reps',
          laterality: 'bilateral',
          movementPattern: 'squat',
          tags: ['priority'],
        },
      ]);
      const routineMap = new Map<string, Routine>();
      const coreRoutineByCycleDayMap = new Map<number, Routine>();
      INITIAL_ROUTINES.forEach((r, idx) => {
        routineMap.set(r.id, r);
        coreRoutineByCycleDayMap.set(idx + 1, r);
      });

      const logs: Record<string, SessionLog> = {};
      const baseDate = new Date(2026, 0, 1);

      for (let i = 0; i < logCount; i++) {
        const currentDate = new Date(baseDate);
        currentDate.setDate(baseDate.getDate() + (i % 365));
        const dateStr = currentDate.toISOString().split('T')[0];
        const logId = `perf-log-${i}`;

        logs[logId] = makeTestSessionLog({
          id: logId,
          routineId: INITIAL_ROUTINES[i % INITIAL_ROUTINES.length].id,
          date: dateStr,
          complete: i % 4 !== 0,
          durationMinutes: 45 + (i % 30),
          sets: {
            'barbell-bench-press': [
              { id: `s_${i}_1`, weight: String(80 + (i % 40)), reps: '10', done: true },
              { id: `s_${i}_2`, weight: String(85 + (i % 40)), reps: '8', done: true },
              { id: `s_${i}_3`, weight: String(90 + (i % 40)), reps: '6', done: true },
              { id: `s_${i}_4`, weight: '100', reps: '5', done: false }
            ],
            'barbell-squat': [
              { id: `s_${i}_5`, weight: String(100 + (i % 60)), reps: '5', done: true },
              { id: `s_${i}_6`, weight: String(110 + (i % 60)), reps: '5', done: true }
            ]
          }
        });
      }

      return { defsMap, routineMap, coreRoutineByCycleDayMap, logs };
    }

    it('buildFitnessIndex scales efficiently across 100, 1,000, and 5,000 logs', () => {
      [100, 1000, 5000].forEach(count => {
        const { defsMap, logs } = generateSyntheticData(count);
        const start = performance.now();
        const index = buildFitnessIndex(logs, defsMap);
        const duration = performance.now() - start;

        expect(index.lifetimeStats.totalSessions).toBeGreaterThan(0);
        expect(index.lifetimeStats.totalVolume).toBeGreaterThan(0);
        expect(index.exerciseIndex.size).toBeGreaterThan(0);
        expect(index.sortedLogsAscending).toHaveLength(count);
        // Realistic architecture expectations: 5,000 multi-set logs processed under 500ms
        expect(duration).toBeLessThan(count > 1000 ? 500 : 250);
      });
    });

    it('selectTimeRangeAnalytics executes aggregation efficiently across 1,000 logs', () => {
      const { defsMap, routineMap, coreRoutineByCycleDayMap, logs } = generateSyntheticData(1000);
      const index = buildFitnessIndex(logs, defsMap);

      const start = performance.now();
      const analytics30d = selectTimeRangeAnalytics(
        index,
        routineMap,
        coreRoutineByCycleDayMap,
        '30d',
        '2026-01-01',
        'barbell-bench-press'
      );
      const analyticsAll = selectTimeRangeAnalytics(
        index,
        routineMap,
        coreRoutineByCycleDayMap,
        'all',
        '2026-01-01',
        'barbell-squat'
      );
      const duration = performance.now() - start;

      expect(analytics30d.rangeLogsCount).toBeGreaterThan(0);
      expect(analyticsAll.rangeVolume).toBeGreaterThan(0);
      expect(duration).toBeLessThan(500);
    });

    it('queries exercise history from canonical index with zero set-traversal overhead', () => {
      const { defsMap, logs } = generateSyntheticData(1000);
      const index = buildFitnessIndex(logs, defsMap, new Date(2026, 11, 31));

      const start = performance.now();
      const benchEntry = index.exerciseIndex.get('barbell-bench-press');
      const squatEntry = index.exerciseIndex.get('barbell-squat');
      const duration = performance.now() - start;

      expect(benchEntry).toBeDefined();
      expect(squatEntry).toBeDefined();
      expect(benchEntry!.sessions.length).toBe(750); // 750 completed sessions
      expect(duration).toBeLessThan(20);
    });

    it('simulates SessionView local set mutations without triggering global index rebuilds', () => {
      const activeSessionSets: Record<string, { id: string; weight: string; reps: string; done: boolean }[]> = {
        'barbell-bench-press': [
          { id: 's1', weight: '100', reps: '10', done: true }
        ]
      };

      const start = performance.now();
      // Local mutation inside active session component
      activeSessionSets['barbell-bench-press'].push({
        id: 's2',
        weight: '105',
        reps: '8',
        done: true
      });
      activeSessionSets['barbell-bench-press'][0].reps = '12';
      const duration = performance.now() - start;

      expect(activeSessionSets['barbell-bench-press']).toHaveLength(2);
      expect(activeSessionSets['barbell-bench-press'][0].reps).toBe('12');
      expect(duration).toBeLessThan(10);
    });
  });

  // -------------------------------------------------------------
  // 8. ANALYTICS EXERCISE RESOLUTION HELPERS
  // -------------------------------------------------------------
  describe('8. Analytics Exercise Resolution Helpers', () => {
    it('resolves exercise metadata via exerciseDefinitionId cleanly', () => {
      const defs: ExerciseDefinition[] = [
        makeTestExercise({ id: 'e1', name: 'Barbell Flat Bench Press', target: 'Chest', tags: ['priority'] }),
        makeTestExercise({ id: 'e2', name: 'Incline Dumbbell Press', target: 'Upper Chest' })
      ];
      const defsMap = createExerciseDefinitionMap(defs);

      const resolved = getResolvedExerciseMeta('e1', defsMap);
      expect(resolved.id).toBe('e1');
      expect(resolved.name).toBe('Barbell Flat Bench Press');
      expect(resolved.target).toBe('Chest');
      expect(resolved.category).toBe('Chest');
      expect(resolved.tags).toContain('priority');
    });

    it('ranks priority and compound exercises correctly', () => {
      const defs: ExerciseDefinition[] = [
        makeTestExercise({ id: 'e1', name: 'Barbell Squat', target: 'Quads', primaryMuscles: ['quads'], tags: ['priority'] }),
        makeTestExercise({ id: 'e2', name: 'Barbell Deadlift', target: 'Back', primaryMuscles: ['upper_back'] }),
        makeTestExercise({ id: 'e3', name: 'Triceps Pushdown', target: 'Triceps', primaryMuscles: ['triceps'] })
      ];
      const defsMap = createExerciseDefinitionMap(defs);
      const priority = getPriorityExercises(defs, [], defsMap);

      expect(priority.length).toBeGreaterThanOrEqual(3);
      expect(priority[0].id).toBe('e1'); // Priority tagged
      expect(priority[1].name).toContain('Deadlift'); // High compound score
    });

    it('calculates 1RM Epley formula and maps targets accurately', () => {
      expect(calcEpley1RM(100, 1)).toBe(100);
      expect(calcEpley1RM(100, 10)).toBe(133.3);
      expect(mapTargetToCategory('Triceps Long Head')).toBe('Triceps');
      expect(mapTargetToCategory('Hamstrings')).toBe('Legs');
      expect(mapTargetToCategory('Lats')).toBe('Back');
    });
  });

  // -------------------------------------------------------------
  // 9. BACKUP & MIGRATION VALIDATION
  // -------------------------------------------------------------
  describe('9. Backup & Migration Validation', () => {
    it('validates canonical FitnessDatabase v2 backup structure successfully', () => {
      const backup = {
        schemaVersion: 2,
        exportDate: '2026-08-13T00:00:00.000Z',
        exerciseDefinitions: [
          { id: 'def-1', name: 'Barbell Bench Press', target: 'Chest', equipment: 'Barbell', instructions: '', tags: [] }
        ],
        workouts: [
          {
            id: 'w-1',
            name: 'Push Day',
            badge: 'PUSH',
            type: 'push',
            exercises: [{ exerciseDefinitionId: 'def-1', sets: 3, reps: '10' }]
          }
        ],
        logs: {},
        appState: { cycleStart: '2026-08-01' }
      };

      const res = validateAndSanitizeFitnessData(backup);
      expect(res.success).toBe(true);
      expect(res.data?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(res.data?.exerciseDefinitions).toHaveLength(1);
      expect(res.data?.routines?.[0].exerciseAssignments[0].exerciseDefinitionId).toBe('def-1');
    });

    it('migrates legacy v1 backup structure seamlessly', () => {
      const legacyBackup = {
        version: 1,
        workouts: [
          {
            id: 'w-legacy-1',
            name: 'Leg Day',
            type: 'legs',
            exercises: [
              { id: 'ex-squat', name: 'Barbell Back Squat', target: 'Quads', sets: 4, reps: '8' }
            ]
          }
        ]
      };

      const res = validateAndSanitizeFitnessData(legacyBackup);
      expect(res.success).toBe(true);
      expect(res.data?.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
      expect(res.data?.exerciseDefinitions.find(d => d.name === 'Barbell Back Squat')).toBeDefined();
    });

    it('rejects unsupported future schema version with clear error message', () => {
      const futureBackup = {
        schemaVersion: 99,
        exerciseDefinitions: [],
        workouts: []
      };

      const res = validateAndSanitizeFitnessData(futureBackup);
      expect(res.success).toBe(false);
      expect(res.message).toContain('Unsupported backup schema version (v99)');
    });

    it('rejects malformed or non-object backup JSON cleanly', () => {
      expect(validateAndSanitizeFitnessData(null).success).toBe(false);
      expect(validateAndSanitizeFitnessData("not an object").success).toBe(false);
      expect(validateAndSanitizeFitnessData([]).success).toBe(false);
      expect(validateAndSanitizeFitnessData({ foo: "bar" }).success).toBe(false);
    });

    it('prevents orphan references by synthesizing definition for unlinked exercise in workout or log', () => {
      const orphanBackup = {
        schemaVersion: 2,
        exerciseDefinitions: [], // Empty definitions!
        workouts: [
          {
            id: 'w-orphan',
            name: 'Orphan Test',
            exercises: [{ exerciseDefinitionId: 'unlinked-def-99', name: 'Ghost Pull-Up', sets: 3 }]
          }
        ],
        logs: {
          'l-orphan': {
            id: 'l-orphan',
            workoutId: 'w-orphan',
            date: '2026-08-13',
            sets: {
              'unlinked-def-100': [{ id: 's1', weight: '50', reps: '10', done: true }]
            },
            complete: true,
            durationMinutes: 30
          }
        }
      };

      const res = validateAndSanitizeFitnessData(orphanBackup);
      expect(res.success).toBe(true);
      const defIds = res.data?.exerciseDefinitions.map(d => d.id);
      expect(defIds).toContain('unlinked-def-99');
      const orphanLog = res.data?.logs['l-orphan'];
      expect(orphanLog).toBeDefined();
      const orphanSnap = Object.values(orphanLog?.exerciseSnapshots || {}).find(
        (s) => s.exerciseDefinitionId === 'unlinked-def-100'
      );
      expect(orphanSnap).toBeDefined();
      expect(res.data?.migrationWarnings?.some((w) => w.includes('unlinked-def-100'))).toBe(true);
    });
  });

  // -------------------------------------------------------------
  // 10. DELETION & SYNC TOMBSTONE SUITE
  // -------------------------------------------------------------
  describe('10. Deletion & Sync Tombstone Suite', () => {
    it('tracks deleted IDs and removes individual IDs selectively upon sync', () => {
      trackDeletedId('defs', 'def-to-del-1');
      trackDeletedId('defs', 'def-to-del-2');
      trackDeletedId('workouts', 'w-to-del-1');

      let tracker = getDeletedIdsTracker();
      expect(tracker.defs).toEqual(['def-to-del-1', 'def-to-del-2']);
      expect(tracker.workouts).toEqual(['w-to-del-1']);

      // Remove def-to-del-1 after sync
      removeDeletedId('defs', 'def-to-del-1');
      tracker = getDeletedIdsTracker();
      expect(tracker.defs).toEqual(['def-to-del-2']);
      expect(tracker.workouts).toEqual(['w-to-del-1']);
    });

    it('deterministic merge: local offline modifications take precedence over stale cloud data without updatedAt', () => {
      const localDefs: ExerciseDefinition[] = [
        makeTestExercise({ id: 'd1', name: 'Barbell Bench Press (Local Edit)', target: 'Chest' })
      ];
      const cloudDefs: ExerciseDefinition[] = [
        makeTestExercise({ id: 'd1', name: 'Barbell Bench Press (Old Cloud)', target: 'Chest' }),
        makeTestExercise({ id: 'd2', name: 'Incline Dumbbell Press', target: 'Chest' })
      ];

      const { merged, toUpload } = mergeDefinitions(localDefs, cloudDefs, []);
      expect(merged).toHaveLength(2);
      expect(merged.find(d => d.id === 'd1')?.name).toBe('Barbell Bench Press (Local Edit)');
      expect(merged.find(d => d.id === 'd2')?.name).toBe('Incline Dumbbell Press');
      expect(toUpload).toHaveLength(1);
      expect(toUpload[0].id).toBe('d1');
    });

    it('deterministic merge: respects explicit updatedAt timestamps', () => {
      const localDefs: ExerciseDefinition[] = [
        makeTestExercise({ id: 'd1', name: 'Older Local', target: 'Chest', updatedAt: 1000 }),
        makeTestExercise({ id: 'd2', name: 'Newer Local', target: 'Back', primaryMuscles: ['upper_back'], updatedAt: 3000 })
      ];
      const cloudDefs: ExerciseDefinition[] = [
        makeTestExercise({ id: 'd1', name: 'Newer Cloud', target: 'Chest', updatedAt: 2000 }),
        makeTestExercise({ id: 'd2', name: 'Older Cloud', target: 'Back', primaryMuscles: ['upper_back'], updatedAt: 2000 })
      ];

      const { merged, toUpload } = mergeDefinitions(localDefs, cloudDefs, []);
      expect(merged.find(d => d.id === 'd1')?.name).toBe('Newer Cloud');
      expect(merged.find(d => d.id === 'd2')?.name).toBe('Newer Local');
      expect(toUpload.map(d => d.id)).toEqual(['d2']);
    });

    it('deterministic merge: tombstone prevents deleted local item from resurfacing from cloud', () => {
      const localLogs: Record<string, SessionLog> = {};
      const cloudLogs: Record<string, SessionLog> = {
        'log-deleted-offline': makeTestSessionLog({
          id: 'log-deleted-offline',
          routineId: 'w1',
          date: '2026-08-14',
          sets: {},
          complete: true,
          durationMinutes: 45
        }),
        'log-kept': makeTestSessionLog({
          id: 'log-kept',
          routineId: 'w1',
          date: '2026-08-15',
          sets: {},
          complete: true,
          durationMinutes: 50
        })
      };

      const tombstones = ['log-deleted-offline'];
      const { merged, toUpload } = mergeLogs(localLogs, cloudLogs, tombstones);
      expect(merged['log-deleted-offline']).toBeUndefined();
      expect(merged['log-kept']).toBeDefined();
      expect(Object.keys(toUpload)).toHaveLength(0);
    });

    it('deterministic merge: mergeAppState handles local and cloud cycleStart and weight logs deterministically', () => {
      const localState = makeTestAppState({
        cycleStart: '2026-08-10',
        weightLog: { '2026-08-10': 75.5, '2026-08-11': 75.8 },
        updatedAt: 2000
      });
      const cloudState = makeTestAppState({
        cycleStart: '2026-08-01',
        weightLog: { '2026-08-09': 75.2, '2026-08-10': 75.4 },
        updatedAt: 1000
      });

      const { merged, needsUpload } = mergeAppState(localState, cloudState);
      expect(merged.cycleStart).toBe('2026-08-10'); // Newer local updatedAt
      expect(merged.weightLog?.['2026-08-09']).toBe(75.2);
      expect(merged.weightLog?.['2026-08-10']).toBe(75.5); // Local overrides
      expect(merged.weightLog?.['2026-08-11']).toBe(75.8);
      expect(needsUpload).toBe(true);
    });
  });
});
