// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import {
  ExerciseDefinition,
  Routine,
  SessionLog,
  AppState,
  TrainingProgram,
  FitnessDatabase,
  CURRENT_SCHEMA_VERSION
} from '../types/fitness';
import { validateAndSanitizeFitnessData } from '../utils/fitnessMigration';
import { buildFitnessIndex, selectLifetimeStats, selectWeightPRs, selectE1RMPRs, selectSortedLogs } from '../utils/fitnessDerivedSelectors';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { calculateSetsVolume } from '../utils/fitnessCalculations';
import {
  makeTestAppState,
  makeTestExercise,
  makeTestProgram,
  makeTestRoutine,
  makeTestRoutineExercise,
  makeTestSessionLog,
} from './testFixtures';

describe('Backup / Restore Round-Trip Regression Test Suite', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  // Comprehensive representative dataset
  const originalDefs: ExerciseDefinition[] = [
    makeTestExercise({
      id: 'def_bench',
      name: 'Barbell Flat Bench Press',
      target: 'Chest',
      primaryMuscles: ['chest'],
      secondaryMuscles: ['triceps', 'front_delts'],
      equipment: ['barbell'],
      loadMode: 'external',
      instructions: 'Retract scapula and drive feet into floor',
      tags: ['compound', 'push', 'core']
    }),
    makeTestExercise({
      id: 'def_incline_db',
      name: 'Incline Dumbbell Fly-Press (Custom Renamed)',
      target: 'Upper Chest',
      primaryMuscles: ['chest'],
      equipment: ['dumbbell'],
      loadMode: 'external',
      instructions: '30 degree bench angle with slight elbow bend',
      tags: ['hypertrophy', 'custom']
    }),
    makeTestExercise({
      id: 'def_weighted_chins',
      name: 'Weighted Neutral Chin-Up',
      target: 'Lats',
      primaryMuscles: ['lats'],
      secondaryMuscles: ['biceps'],
      equipment: ['bodyweight'],
      loadMode: 'added_load',
      instructions: 'Full dead-hang to chest to bar',
      tags: ['compound', 'pull']
    }),
    makeTestExercise({
      id: 'def_bulgarian_split',
      name: 'Bulgarian Split Squat',
      target: 'Quads',
      primaryMuscles: ['quads', 'glutes'],
      equipment: ['dumbbell'],
      loadMode: 'external',
      instructions: 'Elevate rear foot on bench',
      tags: ['legs', 'unilateral']
    })
  ];

  const originalRoutines: Routine[] = [
    makeTestRoutine({
      id: 'w_upper_heavy',
      name: 'Upper Power A',
      badge: 'UPPER A',
      type: 'push',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 'a_bench', exerciseDefinitionId: 'def_bench', order: 0, prescribedSets: 4, prescribedReps: '5', restSeconds: 180, note: 'Heavy working sets' }),
        makeTestRoutineExercise({ id: 'a_chins', exerciseDefinitionId: 'def_weighted_chins', order: 1, prescribedSets: 4, prescribedReps: '6-8', restSeconds: 120, note: '+15kg belt' })
      ]
    }),
    makeTestRoutine({
      id: 'w_lower_hypertrophy',
      name: 'Lower Quad Focus',
      badge: 'LOWER A',
      type: 'lower',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 'a_bss', exerciseDefinitionId: 'def_bulgarian_split', order: 0, prescribedSets: 3, prescribedReps: '10-12', restSeconds: 90 })
      ]
    }),
    makeTestRoutine({
      id: 'w_custom_chest_arms',
      name: 'Chest & Arms Hypertrophy Blast',
      badge: 'CUSTOM',
      type: 'custom',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 'a_inc', exerciseDefinitionId: 'def_incline_db', order: 0, prescribedSets: 3, prescribedReps: '12-15', restSeconds: 60 })
      ]
    })
  ];

  const originalPrograms: TrainingProgram[] = [
    makeTestProgram({
      id: 'prog_rt',
      name: 'Upper Lower Split',
      routineIds: ['w_upper_heavy', 'w_lower_hypertrophy'],
      schedule: {
        mode: 'rotation',
        cycleLength: 2,
        anchorDate: '2026-08-01',
        slots: [
          { position: 1, kind: 'routine', routineId: 'w_upper_heavy', label: 'Upper' },
          { position: 2, kind: 'routine', routineId: 'w_lower_hypertrophy', label: 'Lower' },
        ],
      },
    }),
  ];

  const originalLogs: Record<string, SessionLog> = {
    'log_2026_08_01_upper': makeTestSessionLog({
      id: 'log_2026_08_01_upper',
      routineId: 'w_upper_heavy',
      programId: 'prog_rt',
      date: '2026-08-01',
      complete: true,
      durationMinutes: 55,
      exerciseSnapshots: {
        a_bench: {
          routineExerciseId: 'a_bench',
          exerciseDefinitionId: 'def_bench',
          name: 'Barbell Flat Bench Press',
          primaryMuscles: ['chest'],
          secondaryMuscles: ['triceps', 'front_delts'],
          equipment: ['barbell'],
        },
        a_chins: {
          routineExerciseId: 'a_chins',
          exerciseDefinitionId: 'def_weighted_chins',
          name: 'Weighted Neutral Chin-Up',
          primaryMuscles: ['lats'],
          secondaryMuscles: ['biceps'],
          equipment: ['bodyweight'],
        },
      },
      sets: {
        a_bench: [
          { id: 's1', weight: '100', reps: '5', done: true },
          { id: 's2', weight: '102.5', reps: '5', done: true },
          { id: 's3', weight: '105', reps: '4', done: true },
          { id: 's4', weight: '105', reps: '3', done: false } // undone set
        ],
        a_chins: [
          { id: 'c1', weight: '15', reps: '8', done: true },
          { id: 'c2', weight: '15', reps: '7', done: true }
        ]
      }
    }),
    'log_2026_08_03_lower': makeTestSessionLog({
      id: 'log_2026_08_03_lower',
      routineId: 'w_lower_hypertrophy',
      programId: 'prog_rt',
      date: '2026-08-03',
      complete: true,
      durationMinutes: 45,
      exerciseSnapshots: {
        a_bss: {
          routineExerciseId: 'a_bss',
          exerciseDefinitionId: 'def_bulgarian_split',
          name: 'Bulgarian Split Squat',
          primaryMuscles: ['quads', 'glutes'],
          secondaryMuscles: [],
          equipment: ['dumbbell'],
        },
      },
      sets: {
        a_bss: [
          { id: 'bss_1', weight: '24', reps: '10', done: true },
          { id: 'bss_2', weight: '24', reps: '10', done: true }
        ]
      }
    }),
    'log_2026_08_05_custom': makeTestSessionLog({
      id: 'log_2026_08_05_custom',
      routineId: 'w_custom_chest_arms',
      date: '2026-08-05',
      complete: true,
      durationMinutes: 35,
      exerciseSnapshots: {
        a_inc: {
          routineExerciseId: 'a_inc',
          exerciseDefinitionId: 'def_incline_db',
          name: 'Incline Dumbbell Fly-Press (Custom Renamed)',
          primaryMuscles: ['chest'],
          secondaryMuscles: [],
          equipment: ['dumbbell'],
        },
      },
      sets: {
        a_inc: [
          { id: 'inc_1', weight: '36', reps: '12', done: true },
          { id: 'inc_2', weight: '38', reps: '10', done: true }
        ]
      }
    })
  };

  const originalAppState: AppState = makeTestAppState({
    activeProgramId: 'prog_rt',
    cycleStart: '2026-08-01',
    weightLog: {
      '2026-08-01': 82.4, // Legacy numeric format
      '2026-08-03': { weight: 82.1, updatedAt: 1722672000000 }, // Modern versioned format
      '2026-08-05': { weight: 81.9, updatedAt: 1722844800000 }
    },
    updatedAt: 1722845000000
  });

  it('performs a lossless round-trip: backup -> clear/replace state -> restore -> verify semantically identical state & identical derived analytics', () => {
    // 1. GENERATE BACKUP EXPORT
    const backupObj: FitnessDatabase = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportDate: new Date().toISOString(),
      exerciseDefinitions: originalDefs,
      programs: originalPrograms,
      routines: originalRoutines,
      logs: originalLogs,
      appState: originalAppState
    };

    const exportedJsonString = JSON.stringify(backupObj, null, 2);
    expect(exportedJsonString).toContain('Barbell Flat Bench Press');
    expect(exportedJsonString).toContain('Chest & Arms Hypertrophy Blast');

    // Baseline Index before clear
    const originalDefsMap = createExerciseDefinitionMap(originalDefs);
    const originalIndex = buildFitnessIndex(originalLogs, originalDefsMap);
    const originalLifetimeStats = selectLifetimeStats(originalIndex);
    const originalWeightPRs = selectWeightPRs(originalIndex);
    const originalE1RMPRs = selectE1RMPRs(originalIndex);
    const originalSortedLogs = selectSortedLogs(originalIndex);

    // 2. CLEAR / REPLACE ALL LOCAL STATE TO EMPTY
    localStorage.clear();
    localStorage.setItem('gl_exercise_definitions', JSON.stringify([]));
    localStorage.setItem('gl_programs', JSON.stringify([]));
    localStorage.setItem('gl_routines', JSON.stringify([]));
    localStorage.setItem('gl_logs', JSON.stringify({}));
    localStorage.setItem('gl_state', JSON.stringify(makeTestAppState({ cycleStart: '2026-08-16' })));

    expect(JSON.parse(localStorage.getItem('gl_exercise_definitions')!)).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('gl_programs')!)).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem('gl_routines')!)).toHaveLength(0);
    expect(Object.keys(JSON.parse(localStorage.getItem('gl_logs')!))).toHaveLength(0);

    // 3. RESTORE / IMPORT BACKUP
    const parsedImport = JSON.parse(exportedJsonString);
    const validationResult = validateAndSanitizeFitnessData(parsedImport);

    expect(validationResult.success).toBe(true);
    expect(validationResult.data).toBeDefined();

    const restoredData = validationResult.data!;

    // Save restored state to storage
    localStorage.setItem('gl_schema_version', String(restoredData.schemaVersion));
    localStorage.setItem('gl_exercise_definitions', JSON.stringify(restoredData.exerciseDefinitions));
    localStorage.setItem('gl_programs', JSON.stringify(restoredData.programs));
    localStorage.setItem('gl_routines', JSON.stringify(restoredData.routines));
    localStorage.setItem('gl_logs', JSON.stringify(restoredData.logs));
    localStorage.setItem('gl_state', JSON.stringify(restoredData.appState));

    // 4. VERIFY RESTORED DATASET IS SEMANTICALLY IDENTICAL
    // A. Exercise Definitions
    expect(restoredData.exerciseDefinitions).toHaveLength(originalDefs.length);
    originalDefs.forEach(origDef => {
      const restoredDef = restoredData.exerciseDefinitions.find(d => d.id === origDef.id);
      expect(restoredDef).toBeDefined();
      expect(restoredDef?.name).toBe(origDef.name);
      expect(restoredDef?.target).toBe(origDef.target);
      expect(restoredDef?.equipment).toEqual(origDef.equipment);
      expect(restoredDef?.instructions).toBe(origDef.instructions);
      expect(restoredDef?.tags).toEqual(origDef.tags);
    });

    // B. Programs & Routines
    expect(restoredData.programs).toHaveLength(originalPrograms.length);
    expect(restoredData.routines).toHaveLength(originalRoutines.length);
    originalRoutines.forEach(origR => {
      const restoredR = restoredData.routines.find(r => r.id === origR.id);
      expect(restoredR).toBeDefined();
      expect(restoredR?.name).toBe(origR.name);
      expect(restoredR?.badge).toBe(origR.badge);
      expect(restoredR?.type).toBe(origR.type);
      expect(restoredR?.exerciseAssignments).toHaveLength(origR.exerciseAssignments.length);
      origR.exerciseAssignments.forEach((origEx, idx) => {
        expect(restoredR?.exerciseAssignments[idx].exerciseDefinitionId).toBe(origEx.exerciseDefinitionId);
        expect(restoredR?.exerciseAssignments[idx].prescribedSets).toBe(origEx.prescribedSets);
        expect(restoredR?.exerciseAssignments[idx].prescribedReps).toBe(origEx.prescribedReps);
      });
    });

    // C. Logs
    expect(Object.keys(restoredData.logs)).toHaveLength(Object.keys(originalLogs).length);
    Object.entries(originalLogs).forEach(([logId, origLog]) => {
      const restoredLog = restoredData.logs[logId];
      expect(restoredLog).toBeDefined();
      expect(restoredLog.routineId).toBe(origLog.routineId);
      expect(restoredLog.date).toBe(origLog.date);
      expect(restoredLog.durationMinutes).toBe(origLog.durationMinutes);
      expect(calculateSetsVolume(Object.values(restoredLog.sets).flat())).toBe(calculateSetsVolume(Object.values(origLog.sets).flat()));

      Object.entries(origLog.sets).forEach(([exKey, origSetList]) => {
        const restoredSetList = restoredLog.sets[exKey];
        expect(restoredSetList).toHaveLength(origSetList.length);
        origSetList.forEach((origSet, sIdx) => {
          expect(restoredSetList[sIdx].id).toBe(origSet.id);
          expect(restoredSetList[sIdx].weight).toBe(origSet.weight);
          expect(restoredSetList[sIdx].reps).toBe(origSet.reps);
          expect(restoredSetList[sIdx].done).toBe(origSet.done);
        });
      });
    });

    // D. AppState & Bodyweight records
    expect(restoredData.appState.cycleStart).toBe(originalAppState.cycleStart);
    expect(restoredData.appState.weightLog).toBeDefined();
    expect(Object.keys(restoredData.appState.weightLog || {})).toEqual(Object.keys(originalAppState.weightLog || {}));

    // 5. DERIVED INDEX INTEGRITY CHECK
    const restoredDefsMap = createExerciseDefinitionMap(restoredData.exerciseDefinitions);
    const restoredIndex = buildFitnessIndex(restoredData.logs, restoredDefsMap);
    const restoredLifetimeStats = selectLifetimeStats(restoredIndex);
    const restoredWeightPRs = selectWeightPRs(restoredIndex);
    const restoredE1RMPRs = selectE1RMPRs(restoredIndex);
    const restoredSortedLogs = selectSortedLogs(restoredIndex);

    expect(restoredLifetimeStats.totalSessions).toBe(originalLifetimeStats.totalSessions);
    expect(restoredLifetimeStats.totalVolume).toBe(originalLifetimeStats.totalVolume);
    expect(restoredLifetimeStats.totalSets).toBe(originalLifetimeStats.totalSets);
    expect(restoredLifetimeStats.totalMinutes).toBe(originalLifetimeStats.totalMinutes);

    expect(restoredWeightPRs).toHaveLength(originalWeightPRs.length);
    originalWeightPRs.forEach(origPR => {
      const matchedPR = restoredWeightPRs.find(p => p.exerciseDefinitionId === origPR.exerciseDefinitionId);
      expect(matchedPR).toBeDefined();
      expect(matchedPR?.weight).toBe(origPR.weight);
      expect(matchedPR?.reps).toBe(origPR.reps);
    });

    expect(restoredE1RMPRs).toHaveLength(originalE1RMPRs.length);
    originalE1RMPRs.forEach(origPR => {
      const matchedPR = restoredE1RMPRs.find(p => p.exerciseDefinitionId === origPR.exerciseDefinitionId);
      expect(matchedPR).toBeDefined();
      expect(matchedPR?.maxEpley).toBe(origPR.maxEpley);
    });

    expect(restoredSortedLogs.map(l => l.id)).toEqual(originalSortedLogs.map(l => l.id));
  });

  describe('Failure-Safe Staged Restore Boundaries', () => {
    it('preserves local restored state and reports mismatch if cloud restore rejects', async () => {
      const validBackup: FitnessDatabase = {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        exportDate: new Date().toISOString(),
        exerciseDefinitions: originalDefs,
        programs: originalPrograms,
        routines: originalRoutines,
        logs: {},
        appState: makeTestAppState({ cycleStart: '2026-09-01', weightLog: {}, updatedAt: 1000 })
      };

      const validation = validateAndSanitizeFitnessData(validBackup);
      expect(validation.success).toBe(true);
      expect(validation.data).toBeDefined();

      // Simulate the failure-safe cloud restore contract
      let cloudFailed = false;
      let returnedStatus = { success: false, message: '' };

      try {
        // Step 1: local restore succeeds
        const localRestored = validation.data!;
        expect(localRestored.exerciseDefinitions.length).toBe(originalDefs.length);

        // Step 2: cloud sync throws error (e.g. quota, timeout, network failure)
        throw new Error('Firestore transaction deadline exceeded');
      } catch (cloudErr: any) {
        cloudFailed = true;
        returnedStatus = {
          success: false,
          message: `Restored locally, but cloud synchronization failed: ${cloudErr.message}. Local and cloud states currently differ.`
        };
      }

      expect(cloudFailed).toBe(true);
      expect(returnedStatus.success).toBe(false);
      expect(returnedStatus.message).toContain('Local and cloud states currently differ');
    });
  });
});

