// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  sanitizeSetLog,
  sanitizeWorkout,
  sanitizeAppState,
  normalizeWeightEntry
} from '../utils/fitnessCalculations';
import {
  canonicalizeWorkoutExercise,
  migrateV1ToV2,
  validateAndSanitizeFitnessData
} from '../utils/fitnessMigration';
import { mergeAppState } from '../utils/fitnessSyncHelpers';
import { getSessionSetCounts } from '../utils/sessionSelectors';
import { getProgrammedFinishStatus } from '../utils/fitnessDerivedSelectors';
import { normalizeActiveSession } from '../hooks/useActiveSession';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { useFitnessLogs } from '../hooks/useFitnessLogs';
import {
  AppState,
  ExerciseDefinition,
  Routine,
  SessionLog,
  TrainingProgram,
} from '../types/fitness';
import { DEFAULT_USER_PREFERENCES } from '../utils/unitConversion';
import { makeTestAppState, makeTestRoutine, makeTestRoutineExercise } from './testFixtures';

vi.mock('../services/fitnessFirestore', () => ({
  saveLog: vi.fn().mockResolvedValue(undefined),
  deleteLog: vi.fn().mockResolvedValue(undefined),
  saveAppState: vi.fn().mockResolvedValue(undefined),
  saveProgram: vi.fn().mockResolvedValue(undefined),
  deleteLogsBatch: vi.fn().mockResolvedValue(undefined),
  deleteBodyWeightFields: vi.fn().mockResolvedValue(undefined)
}));

describe('Issues #5, #6, #7, #10 — Sanitization, Bounds & Cycle-Anchor Sync', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
  });

  describe('Issue #5 — Legacy weight-entry timestamp fallback', () => {
    it('preserves parent AppState.updatedAt fallback for legacy weight entries without explicit timestamp, while respecting explicit updatedAt: 0', () => {
      const legacyCloud = sanitizeAppState({
        cycleStart: '2026-08-01',
        updatedAt: 5000,
        weightLog: {
          '2026-08-02': 78.2,
          '2026-08-03': { weight: 78.4 },
          '2026-08-04': { weight: 78.6, updatedAt: 0 }
        }
      });

      // Legacy omitted timestamps do NOT inject updatedAt: 0 during sanitization
      expect(legacyCloud.weightLog?.['2026-08-02']).toBe(78.2);
      expect(legacyCloud.weightLog?.['2026-08-03']).toEqual({ weight: 78.4 });
      expect((legacyCloud.weightLog?.['2026-08-03'] as any).updatedAt).toBeUndefined();
      // Explicit updatedAt: 0 stays explicit
      expect(legacyCloud.weightLog?.['2026-08-04']).toEqual({ weight: 78.6, updatedAt: 0 });

      // When merged against an older local entry (updatedAt: 2000), legacy cloud entries inherit cloud AppState.updatedAt (5000) and win!
      const olderLocal: AppState = makeTestAppState({
        cycleStart: '2026-08-01',
        updatedAt: 2000,
        weightLog: {
          '2026-08-02': { weight: 79.0, updatedAt: 2000 },
          '2026-08-03': { weight: 79.1, updatedAt: 2000 },
          '2026-08-04': { weight: 79.2, updatedAt: 2000 }
        }
      });

      const { merged } = mergeAppState(olderLocal, legacyCloud);
      expect(normalizeWeightEntry(merged.weightLog?.['2026-08-02'], merged.updatedAt)?.weight).toBe(78.2);
      expect(normalizeWeightEntry(merged.weightLog?.['2026-08-03'], merged.updatedAt)?.weight).toBe(78.4);
      // Explicit updatedAt: 0 loses to local 2000 as expected
      expect(normalizeWeightEntry(merged.weightLog?.['2026-08-04'], merged.updatedAt)?.weight).toBe(79.2);
    });

    it('migrateV1ToV2 omits updatedAt when legacy bodyWeightLogs entry lacks timestamp', () => {
      const migrated = migrateV1ToV2({
        rawDefs: [],
        rawWorkouts: [],
        rawLogs: {},
        rawState: {
          cycleStart: '2026-08-01',
          bodyWeightLogs: [
            { date: '2026-08-05', weightKg: 80.1 },
            { date: '2026-08-06', weightKg: 80.3, timestamp: 12345 }
          ]
        }
      });
      expect(migrated.appState.weightLog?.['2026-08-05']).toEqual({ weight: 80.1 });
      expect((migrated.appState.weightLog?.['2026-08-05'] as any).updatedAt).toBeUndefined();
      expect(migrated.appState.weightLog?.['2026-08-06']).toEqual({ weight: 80.3, updatedAt: 12345 });
    });
  });

  describe('Issue #6 — Strict boolean parsing (no unsafe Boolean() coercion)', () => {
    it('evaluates string/numeric falsey or non-boolean values ("false", "0", 0, null, "yes") to false', () => {
      const truthyNonBooleans = ['false', '0', 'yes', 'true', 1, 0, null, undefined, {}, []];

      for (const badVal of truthyNonBooleans) {
        const set = sanitizeSetLog({ id: 's1', weight: '80', reps: '8', done: badVal as any });
        expect(set.done).toBe(false);

        const setViaCompleted = sanitizeSetLog({ id: 's1', weight: '80', reps: '8', completed: badVal as any });
        expect(setViaCompleted.done).toBe(false);

        const wo = sanitizeWorkout({ id: 'w1', name: 'Push', exercises: [], isCore: badVal });
        expect(wo.isCore).toBe(false);

        const imported = validateAndSanitizeFitnessData({
          schemaVersion: 2,
          exerciseDefinitions: [{ id: 'e1', name: 'Bench', target: 'Chest' }],
          workouts: [{ id: 'w1', name: 'Push', badge: 'PUSH', type: 'push', isCore: badVal, exercises: [] }],
          logs: {},
          appState: { cycleStart: '2026-08-01' }
        });
        expect(imported.success).toBe(true);
        const importedSchedule = imported.data?.programs[0]?.schedule;
        const scheduledAsCore =
          importedSchedule?.mode === 'rotation' &&
          importedSchedule.slots.some((s) => s.routineId === 'w1');
        expect(scheduledAsCore).toBe(false);

        const active = normalizeActiveSession({
          workoutId: 'w1',
          startTime: 1000,
          sessionSets: {
            e1: [{ id: 's1', weight: '80', reps: '8', done: badVal }]
          }
        });
        expect(active?.sessionSets.e1[0].done).toBe(false);
      }

      // Only strict boolean true becomes true
      expect(sanitizeSetLog({ id: 's1', weight: '80', reps: '8', done: true }).done).toBe(true);
      expect(sanitizeSetLog({ id: 's1', weight: '80', reps: '8', completed: true }).done).toBe(true);
      expect(sanitizeWorkout({ id: 'w1', name: 'Push', exercises: [], isCore: true }).isCore).toBe(true);

      // SessionView helpers strictly check === true
      const fakeRoutine: Routine = makeTestRoutine({
        id: 'w1',
        name: 'Push',
        badge: 'PUSH',
        type: 'push',
        exerciseAssignments: [
          makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'e1', order: 0, prescribedSets: 1, prescribedReps: '8' })
        ]
      });
      const fakeSets: any = { a1: [{ id: 's1', weight: '80', reps: '8', done: 'false' }] };
      expect(getSessionSetCounts(fakeRoutine, fakeSets)).toEqual({ completedSets: 0, targetSets: 1 });
      const status = getProgrammedFinishStatus(fakeRoutine, fakeSets);
      expect(status.totalProgrammedSets > 0 && !status.hasIncompleteProgrammedSets).toBe(false);
    });
  });

  describe('Issue #7 — Bound imported/migrated workout set counts to canonical integer [1, 30]', () => {
    it('bounds out-of-range (including legacy 31–50), decimal, boolean, and non-numeric sets in sanitizeWorkout, canonicalizeWorkoutExercise, and import', () => {
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: 99999 }).sets).toBe(3);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: 0 }).sets).toBe(3);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: -5 }).sets).toBe(3);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: Infinity }).sets).toBe(3);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: Number.NaN }).sets).toBe(3);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: true }).sets).toBe(3);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: 4.8 }).sets).toBe(4);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: '5' }).sets).toBe(5);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: 30 }).sets).toBe(30);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: 31 }).sets).toBe(3);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: 50 }).sets).toBe(3);
      expect(canonicalizeWorkoutExercise({ exerciseDefinitionId: 'e1', sets: 51 }).sets).toBe(3);

      const importedV2 = validateAndSanitizeFitnessData({
        schemaVersion: 2,
        exerciseDefinitions: [{ id: 'e1', name: 'Squat', target: 'Quads' }],
        workouts: [
          {
            id: 'w1',
            name: 'Heavy',
            badge: 'LEGS',
            type: 'lower',
            exercises: [{ exerciseDefinitionId: 'e1', sets: 1000000, reps: '5' }]
          },
          {
            id: 'w2',
            name: 'Legacy High Volume',
            badge: 'VOL',
            type: 'lower',
            exercises: [{ exerciseDefinitionId: 'e1', sets: 42, reps: '5' }]
          }
        ],
        logs: {},
        appState: { cycleStart: '2026-08-01' }
      });
      expect(importedV2.success).toBe(true);
      expect(importedV2.data?.routines[0].exerciseAssignments[0].prescribedSets).toBe(3);
      expect(importedV2.data?.routines[1].exerciseAssignments[0].prescribedSets).toBe(3);

      const importedV3 = validateAndSanitizeFitnessData({
        schemaVersion: 3,
        exerciseDefinitions: [{ id: 'e1', name: 'Squat', target: 'Quads' }],
        programs: [],
        routines: [
          {
            id: 'r-legacy-vol',
            name: 'Legacy High Volume V3',
            badge: 'VOL',
            type: 'lower',
            status: 'active',
            createdAt: 1,
            updatedAt: 1,
            exerciseAssignments: [
              {
                id: 'a-42',
                exerciseDefinitionId: 'e1',
                order: 0,
                prescribedSets: 42,
                prescribedReps: '5',
                setPrescriptions: Array.from({ length: 42 }, (_, idx) => ({
                  id: `sp-${idx}`,
                  order: idx + 10,
                  type: 'working',
                })),
              },
              {
                id: 'a-30-excess',
                exerciseDefinitionId: 'e1',
                order: 1,
                prescribedSets: 30,
                prescribedReps: '5',
                setPrescriptions: Array.from({ length: 40 }, (_, idx) => ({
                  id: `sp30-${idx}`,
                  order: idx * 2 + 1,
                  type: 'working',
                })),
              },
            ],
          },
        ],
        logs: {},
        appState: { cycleStart: '2026-08-01' }
      });
      expect(importedV3.success).toBe(true);
      const a42 = importedV3.data?.routines[0].exerciseAssignments[0];
      expect(a42?.prescribedSets).toBe(3);
      expect(a42?.setPrescriptions?.length).toBe(3);
      expect(a42?.setPrescriptions?.map((s) => s.order)).toEqual([0, 1, 2]);
      const a30 = importedV3.data?.routines[0].exerciseAssignments[1];
      expect(a30?.prescribedSets).toBe(30);
      expect(a30?.setPrescriptions?.length).toBe(30);
      expect(a30?.setPrescriptions?.map((s) => s.order)).toEqual(Array.from({ length: 30 }, (_, i) => i));
      expect(sanitizeWorkout({ id: 'w1', name: 'W', exercises: [{ exerciseDefinitionId: 'e1', sets: 250 }] }).exercises[0].sets).toBe(3);
    });
  });

  describe('Issue #10 — Isolate cycleStart sync resolution from weightLog mutations', () => {
    it('prevents newer body-weight update on Device B from overwriting newer cycleStart from Device A', () => {
      // Device A updated cycleStart at T=2000
      const cloudFromDeviceA: AppState = makeTestAppState({
        cycleStart: '2026-10-05',
        cycleStartUpdatedAt: 2000,
        weightLog: { '2026-10-10': { weight: 78.0, updatedAt: 1500 } },
        updatedAt: 2000
      });

      // Device B had older cycleStart (T=1000), then logged body weight at T=3000
      const localDeviceB: AppState = makeTestAppState({
        cycleStart: '2026-10-01',
        cycleStartUpdatedAt: 1000,
        weightLog: {
          '2026-10-10': { weight: 78.0, updatedAt: 1500 },
          '2026-10-12': { weight: 77.6, updatedAt: 3000 }
        },
        updatedAt: 3000
      });

      const { merged, needsUpload } = mergeAppState(localDeviceB, cloudFromDeviceA);
      // Newer cycleStart from Device A wins even though Device B's AppState.updatedAt is higher (3000 > 2000)
      expect(merged.cycleStart).toBe('2026-10-05');
      expect(merged.cycleStartUpdatedAt).toBe(2000);
      // Device B's new weight entry is preserved and flagged for upload
      expect((merged.weightLog?.['2026-10-12'] as any)?.weight).toBe(77.6);
      expect(needsUpload).toBe(true);
    });

    it('logBodyWeight preserves prior cycleStartUpdatedAt instead of bumping it, while updateCycleStart bumps it', async () => {
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
      const appStateRef = {
        current: {
          cycleStart: '2026-10-01',
          activeProgramId: 'program-default',
          preferences: DEFAULT_USER_PREFERENCES,
          updatedAt: 1000,
          weightLog: {}
        } as AppState
      };
      const logsRef = { current: {} as Record<string, SessionLog> };
      const programsRef = { current: [] as TrainingProgram[] };
      const routinesRef = { current: [] as Routine[] };
      const exerciseDefsRef = { current: [] as ExerciseDefinition[] };
      const commitFitnessSnapshot = vi.fn((partial: any) => {
        if (partial.appState) appStateRef.current = partial.appState;
        return { success: true, snapshot: {} as any };
      });
      const pushAutoBackup = vi.fn().mockResolvedValue({ success: true });
      const setSyncStatus = vi.fn();
      const setSyncError = vi.fn();

      let hookApi: ReturnType<typeof useFitnessLogs> | null = null;
      function Harness() {
        hookApi = useFitnessLogs({
          user: null,
          logsRef,
          appStateRef,
          programsRef,
          routinesRef,
          exerciseDefsRef,
          commitFitnessSnapshot,
          pushAutoBackup,
          setSyncStatus,
          setSyncError
        });
        return null;
      }

      const container = document.createElement('div');
      document.body.appendChild(container);
      const root: Root = createRoot(container);
      act(() => {
        root.render(<Harness />);
      });

      await act(async () => {
        await hookApi!.logBodyWeight('2026-10-12', 78.4);
      });

      // Weight bump updated updatedAt to >1000, but preserved cycleStartUpdatedAt at 1000!
      expect(appStateRef.current.cycleStartUpdatedAt).toBe(1000);
      expect(appStateRef.current.updatedAt).toBeGreaterThan(1000);

      await act(async () => {
        await hookApi!.updateCycleStart('2026-10-15');
      });

      expect(appStateRef.current.cycleStart).toBe('2026-10-15');
      expect(appStateRef.current.cycleStartUpdatedAt).toBeGreaterThan(1000);

      act(() => {
        root.unmount();
      });
      container.remove();
    });
  });
});
