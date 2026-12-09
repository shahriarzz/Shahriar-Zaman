import {
  ExerciseDefinition,
  ExerciseSnapshot,
  Routine,
  RoutineSnapshot,
  SessionLog,
  SetLog,
  TrainingProgram,
} from '../types/fitness';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { buildExerciseSnapshotFromDef } from '../utils/fitnessMigration';
import { DEFAULT_USER_PREFERENCES } from '../utils/unitConversion';
import type { FitnessDatabaseSnapshot } from '../hooks/useFitnessData';

export interface SyntheticBenchmarkDataset {
  defs: ExerciseDefinition[];
  defsMap: Map<string, ExerciseDefinition>;
  programs: TrainingProgram[];
  routines: Routine[];
  workouts: Routine[];
  workoutsMap: Map<string, Routine>;
  coreWorkoutMap: Map<number, Routine>;
  logs: Record<string, SessionLog>;
  snapshot: FitnessDatabaseSnapshot;
  firstDate: string;
  lastDate: string;
  recentRangeStart: string;
  recentRangeEnd: string;
  range90Start: string;
}

/**
 * Deterministic synthetic dataset shared between Vitest benchmarks and regression tests.
 * Generates `logCount` daily completed sessions starting at `2020-01-01` and exposes exact
 * window boundaries derived from the generated date span so 30d/90d/all queries are
 * non-empty across every dataset tier (100, 1000, 5000, 10000).
 */
export function generateSyntheticDataset(logCount: number): SyntheticBenchmarkDataset {
  const baseTimestamp = Date.UTC(2020, 0, 1, 10, 0, 0);
  const defs: ExerciseDefinition[] = [
    { id: 'bench', name: 'Barbell Bench Press', target: 'Chest', primaryMuscles: ['chest'], secondaryMuscles: ['front_delts', 'triceps'], equipment: ['barbell'], loadMode: 'external', trackingMode: 'weight_reps' },
    { id: 'squat', name: 'Barbell Back Squat', target: 'Quads', primaryMuscles: ['quads', 'glutes'], secondaryMuscles: ['hamstrings', 'core'], equipment: ['barbell'], loadMode: 'external', trackingMode: 'weight_reps' },
    { id: 'deadlift', name: 'Conventional Deadlift', target: 'Back', primaryMuscles: ['hamstrings', 'glutes', 'lower_back'], secondaryMuscles: ['upper_back'], equipment: ['barbell'], loadMode: 'external', trackingMode: 'weight_reps' },
    { id: 'ohp', name: 'Overhead Press', target: 'Shoulders', primaryMuscles: ['front_delts'], secondaryMuscles: ['triceps', 'upper_back'], equipment: ['barbell'], loadMode: 'external', trackingMode: 'weight_reps' },
    { id: 'row', name: 'Barbell Row', target: 'Back', primaryMuscles: ['lats', 'upper_back'], secondaryMuscles: ['biceps', 'rear_delts'], equipment: ['barbell'], loadMode: 'external', trackingMode: 'weight_reps' },
    { id: 'curl', name: 'Dumbbell Bicep Curl', target: 'Biceps', primaryMuscles: ['biceps'], secondaryMuscles: ['forearms'], equipment: ['dumbbell'], loadMode: 'external', trackingMode: 'weight_reps' },
    { id: 'skullcrusher', name: 'Skull Crusher', target: 'Triceps', primaryMuscles: ['triceps'], secondaryMuscles: [], equipment: ['barbell'], loadMode: 'external', trackingMode: 'weight_reps' },
    { id: 'lunge', name: 'Walking Lunge', target: 'Quads', primaryMuscles: ['quads', 'glutes'], secondaryMuscles: ['hamstrings'], equipment: ['dumbbell'], loadMode: 'external', trackingMode: 'weight_reps' }
  ];

  const defsMap = createExerciseDefinitionMap(defs);

  const routines: Routine[] = [
    {
      id: 'w_push',
      name: 'Push Day',
      badge: 'PUSH',
      type: 'push',
      status: 'active',
      createdAt: baseTimestamp,
      updatedAt: baseTimestamp,
      exerciseAssignments: [
        { id: 're_bench', exerciseDefinitionId: 'bench', order: 0, prescribedSets: 4, prescribedReps: '8-10', restSeconds: 120 },
        { id: 're_ohp', exerciseDefinitionId: 'ohp', order: 1, prescribedSets: 3, prescribedReps: '8-10', restSeconds: 90 },
        { id: 're_skullcrusher', exerciseDefinitionId: 'skullcrusher', order: 2, prescribedSets: 3, prescribedReps: '12-15', restSeconds: 60 }
      ]
    },
    {
      id: 'w_pull',
      name: 'Pull Day',
      badge: 'PULL',
      type: 'pull',
      status: 'active',
      createdAt: baseTimestamp,
      updatedAt: baseTimestamp,
      exerciseAssignments: [
        { id: 're_deadlift', exerciseDefinitionId: 'deadlift', order: 0, prescribedSets: 3, prescribedReps: '5', restSeconds: 180 },
        { id: 're_row', exerciseDefinitionId: 'row', order: 1, prescribedSets: 4, prescribedReps: '8-10', restSeconds: 90 },
        { id: 're_curl', exerciseDefinitionId: 'curl', order: 2, prescribedSets: 3, prescribedReps: '12', restSeconds: 60 }
      ]
    },
    {
      id: 'w_legs',
      name: 'Leg Day',
      badge: 'LEGS',
      type: 'lower',
      status: 'active',
      createdAt: baseTimestamp,
      updatedAt: baseTimestamp,
      exerciseAssignments: [
        { id: 're_squat', exerciseDefinitionId: 'squat', order: 0, prescribedSets: 5, prescribedReps: '5', restSeconds: 180 },
        { id: 're_lunge', exerciseDefinitionId: 'lunge', order: 1, prescribedSets: 3, prescribedReps: '10', restSeconds: 90 }
      ]
    }
  ];

  const workoutsMap = new Map<string, Routine>();
  const coreWorkoutMap = new Map<number, Routine>();
  routines.forEach((r, idx) => {
    workoutsMap.set(r.id, r);
    coreWorkoutMap.set(idx + 1, r);
  });

  const logs: Record<string, SessionLog> = {};
  const dayMs = 24 * 60 * 60 * 1000;

  let firstDate = '2020-01-01';
  let lastDate = '2020-01-01';

  const routineSnaps = new Map<string, RoutineSnapshot>();
  const exSnapsByRoutine = new Map<string, Record<string, ExerciseSnapshot>>();
  routines.forEach((r) => {
    routineSnaps.set(r.id, { name: r.name, type: r.type, ...(r.badge ? { badge: r.badge } : {}) });
    const exSnaps: Record<string, ExerciseSnapshot> = {};
    r.exerciseAssignments.forEach((a) => {
      exSnaps[a.id] = buildExerciseSnapshotFromDef(a.id, a.exerciseDefinitionId, defsMap.get(a.exerciseDefinitionId));
    });
    exSnapsByRoutine.set(r.id, exSnaps);
  });

  for (let i = 0; i < logCount; i++) {
    const sessionTime = new Date(baseTimestamp + i * dayMs);
    const dateStr = sessionTime.toISOString().split('T')[0];
    if (i === 0) firstDate = dateStr;
    if (i === logCount - 1) lastDate = dateStr;

    const logId = `log_bench_${i}`;
    const routine = routines[i % routines.length];

    const sets: Record<string, SetLog[]> = {};
    routine.exerciseAssignments.forEach((ex) => {
      const setList: SetLog[] = [];
      const count = ex.prescribedSets || 3;
      for (let s = 1; s <= count; s++) {
        const weight = 60 + (i % 50) * 1.5 + s * 2.5;
        const reps = 5 + (s % 6);
        setList.push({
          id: `set_${ex.exerciseDefinitionId}_${i}_${s}`,
          weight: String(weight),
          reps: String(reps),
          done: true
        });
      }
      sets[ex.id] = setList;
    });

    logs[logId] = {
      id: logId,
      routineId: routine.id,
      programId: 'prog_bench',
      date: dateStr,
      complete: true,
      durationMinutes: 45 + (i % 30),
      routineSnapshot: routineSnaps.get(routine.id)!,
      exerciseSnapshots: exSnapsByRoutine.get(routine.id)!,
      sets
    };
  }

  const programs: TrainingProgram[] = [
    {
      id: 'prog_bench',
      name: 'Benchmark Rotation',
      routineIds: routines.map((r) => r.id),
      schedule: {
        mode: 'rotation',
        anchorDate: firstDate,
        cycleLength: routines.length,
        progressionMode: 'strict_calendar',
        slots: routines.map((r, idx) => ({
          position: idx + 1,
          kind: 'routine',
          routineId: r.id,
        })),
      },
      status: 'active',
      createdAt: baseTimestamp,
      updatedAt: baseTimestamp,
    }
  ];

  const lastMs = new Date(`${lastDate}T10:00:00Z`).getTime();
  const clampStart = (daysBack: number): string => {
    const candidate = new Date(Math.max(baseTimestamp, lastMs - daysBack * dayMs));
    return candidate.toISOString().split('T')[0];
  };

  const recentRangeStart = clampStart(29);
  const range90Start = clampStart(89);
  const recentRangeEnd = lastDate;

  const snapshot: FitnessDatabaseSnapshot = {
    exerciseDefinitions: defs,
    programs,
    routines,
    logs,
    appState: {
      activeProgramId: 'prog_bench',
      preferences: DEFAULT_USER_PREFERENCES,
      cycleStart: firstDate,
    }
  };

  return {
    defs,
    defsMap,
    programs,
    routines,
    workouts: routines,
    workoutsMap,
    coreWorkoutMap,
    logs,
    snapshot,
    firstDate,
    lastDate,
    recentRangeStart,
    recentRangeEnd,
    range90Start
  };
}

/**
 * Minimal in-memory Web Storage mock for Node-mode benchmarks of persistFitnessDatabase().
 */
export function createInMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(String(key), String(value));
    }
  };
}
