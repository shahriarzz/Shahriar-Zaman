// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from 'vitest';
import { Routine, ExerciseDefinition, SessionLog, SetLog } from '../types/fitness';
import { resolveRoutineExercise } from '../utils/exerciseResolver';
import { dk } from '../utils/fitnessHelpers';
import { normalizeActiveSession } from '../hooks/useActiveSession';
import {
  makeTestExercise,
  makeTestRoutine,
  makeTestRoutineExercise,
  makeTestSessionLog,
} from './testFixtures';

describe('SessionView Exercise Identity & State-Key Regression Suite', () => {
  const mockDefs: ExerciseDefinition[] = [
    makeTestExercise({ id: 'def_bench', name: 'Barbell Bench Press', target: 'Chest', primaryMuscles: ['chest'], equipment: ['barbell'] }),
    makeTestExercise({ id: 'def_incline', name: 'Incline Dumbbell Press', target: 'Upper Chest', primaryMuscles: ['chest'], equipment: ['dumbbell'] }),
    makeTestExercise({ id: 'def_triceps', name: 'Tricep Rope Pushdown', target: 'Triceps', primaryMuscles: ['triceps'], equipment: ['cable'] }),
  ];

  const mockRoutine: Routine = makeTestRoutine({
    id: 'w_push',
    name: 'Push Protocol',
    badge: 'PUSH',
    type: 'push',
    exerciseAssignments: [
      makeTestRoutineExercise({ id: 'a_bench', exerciseDefinitionId: 'def_bench', order: 0, prescribedSets: 3, prescribedReps: '8-10' }),
      makeTestRoutineExercise({ id: 'a_incline', exerciseDefinitionId: 'def_incline', order: 1, prescribedSets: 3, prescribedReps: '10-12' }),
      makeTestRoutineExercise({ id: 'a_triceps', exerciseDefinitionId: 'def_triceps', order: 2, prescribedSets: 3, prescribedReps: '12-15' }),
    ],
  });

  beforeEach(() => {
    localStorage.clear();
  });

  describe('1. Resolution & Identity Matching', () => {
    it('resolves RoutineExercise to canonical assignment & definition IDs', () => {
      const assignment = mockRoutine.exerciseAssignments[0];
      const resolved = resolveRoutineExercise(assignment, mockDefs);

      expect(resolved.id).toBe('a_bench');
      expect(resolved.routineExerciseId).toBe('a_bench');
      expect(resolved.exerciseDefinitionId).toBe('def_bench');
      expect(resolved.name).toBe('Barbell Bench Press');
      expect(resolved.target).toBe('Chest');
      expect(resolved.prescribedSets).toBe(3);
      expect(resolved.prescribedReps).toBe('8-10');
    });
  });

  describe('2. sessionSets Initialization by Assignment ID', () => {
    it('initializes sessionSets keyed by RoutineExercise assignment id instead of undefined id', () => {
      const sessionSets: Record<string, SetLog[]> = {};
      mockRoutine.exerciseAssignments.forEach((ex) => {
        sessionSets[ex.id] = Array.from({ length: ex.prescribedSets }, () => ({
          id: 'set_' + Math.random(),
          weight: '',
          reps: '',
          done: false
        }));
      });

      expect(sessionSets['a_bench']).toBeDefined();
      expect(sessionSets['a_bench']).toHaveLength(3);
      expect(sessionSets['a_incline']).toBeDefined();
      expect(sessionSets['a_incline']).toHaveLength(3);
      expect(sessionSets['a_triceps']).toBeDefined();
      expect(sessionSets['a_triceps']).toHaveLength(3);
      expect(sessionSets['undefined']).toBeUndefined();
    });
  });

  describe('3. Auto-Expand Logic & Completion Checks', () => {
    it('identifies the first incomplete exercise using canonical assignment id', () => {
      const sessionSets: Record<string, SetLog[]> = {
        a_bench: [
          { id: 's1', weight: '100', reps: '8', done: true },
          { id: 's2', weight: '100', reps: '8', done: true },
          { id: 's3', weight: '100', reps: '8', done: true }
        ],
        a_incline: [
          { id: 's4', weight: '30', reps: '10', done: true },
          { id: 's5', weight: '30', reps: '10', done: false },
          { id: 's6', weight: '30', reps: '10', done: false }
        ],
        a_triceps: [
          { id: 's7', weight: '25', reps: '12', done: false },
          { id: 's8', weight: '25', reps: '12', done: false },
          { id: 's9', weight: '25', reps: '12', done: false }
        ]
      };

      const firstIncomplete = mockRoutine.exerciseAssignments.find((ex) =>
        !sessionSets[ex.id]?.slice(0, ex.prescribedSets).every((s) => s.done)
      );

      expect(firstIncomplete).toBeDefined();
      expect(firstIncomplete?.id).toBe('a_incline');
      expect(firstIncomplete?.exerciseDefinitionId).toBe('def_incline');
    });

    it('advances to next incomplete exercise when all sets of current exercise are done', () => {
      const sessionSets: Record<string, SetLog[]> = {
        a_bench: [
          { id: 's1', weight: '100', reps: '8', done: true },
          { id: 's2', weight: '100', reps: '8', done: true },
          { id: 's3', weight: '100', reps: '8', done: true }
        ],
        a_incline: [
          { id: 's4', weight: '30', reps: '10', done: true },
          { id: 's5', weight: '30', reps: '10', done: true },
          { id: 's6', weight: '30', reps: '10', done: true }
        ],
        a_triceps: [
          { id: 's7', weight: '25', reps: '12', done: false },
          { id: 's8', weight: '25', reps: '12', done: false },
          { id: 's9', weight: '25', reps: '12', done: false }
        ]
      };

      const nextIncomplete = mockRoutine.exerciseAssignments.find((e) =>
        !sessionSets[e.id]?.slice(0, e.prescribedSets).every((s) => s.done)
      );

      expect(nextIncomplete?.id).toBe('a_triceps');
    });

    it('verifies allExercisesDone check completes when all sets are done', () => {
      const sessionSets: Record<string, SetLog[]> = {
        a_bench: [
          { id: 's1', weight: '100', reps: '8', done: true },
          { id: 's2', weight: '100', reps: '8', done: true },
          { id: 's3', weight: '100', reps: '8', done: true }
        ],
        a_incline: [
          { id: 's4', weight: '30', reps: '10', done: true },
          { id: 's5', weight: '30', reps: '10', done: true },
          { id: 's6', weight: '30', reps: '10', done: true }
        ],
        a_triceps: [
          { id: 's7', weight: '25', reps: '12', done: true },
          { id: 's8', weight: '25', reps: '12', done: true },
          { id: 's9', weight: '25', reps: '12', done: true }
        ]
      };

      const allExercisesDone = mockRoutine.exerciseAssignments.every((ex) =>
        (sessionSets[ex.id] || []).slice(0, ex.prescribedSets).every((s) => s.done)
      );

      expect(allExercisesDone).toBe(true);
    });
  });

  describe('4. Independent Exercise State Updates', () => {
    it('updates set for one exercise without affecting another exercise', () => {
      let sessionSets: Record<string, SetLog[]> = {
        a_bench: [
          { id: 's1', weight: '100', reps: '8', done: false },
          { id: 's2', weight: '100', reps: '8', done: false },
          { id: 's3', weight: '100', reps: '8', done: false }
        ],
        a_incline: [
          { id: 's4', weight: '30', reps: '10', done: false },
          { id: 's5', weight: '30', reps: '10', done: false },
          { id: 's6', weight: '30', reps: '10', done: false }
        ]
      };

      const updateSet = (exId: string, setIndex: number, field: keyof SetLog, value: string | boolean) => {
        sessionSets = {
          ...sessionSets,
          [exId]: sessionSets[exId].map((s, i) => (i === setIndex ? { ...s, [field]: value } : s))
        };
      };

      // Set weight and reps for bench set 0
      updateSet('a_bench', 0, 'weight', '102.5');
      updateSet('a_bench', 0, 'reps', '9');
      updateSet('a_bench', 0, 'done', true);

      // Verify bench updated
      expect(sessionSets['a_bench'][0].weight).toBe('102.5');
      expect(sessionSets['a_bench'][0].reps).toBe('9');
      expect(sessionSets['a_bench'][0].done).toBe(true);

      // Verify incline remained untouched
      expect(sessionSets['a_incline'][0].weight).toBe('30');
      expect(sessionSets['a_incline'][0].reps).toBe('10');
      expect(sessionSets['a_incline'][0].done).toBe(false);
    });
  });

  describe('5. Ghost Data & Personal Records', () => {
    it('correlates ghost data and all-time PR correctly with historical logs', () => {
      const logs: Record<string, SessionLog> = {
        log1: makeTestSessionLog({
          id: 'log1',
          date: '2026-08-01',
          routineId: 'w_push',
          complete: true,
          durationMinutes: 50,
          sets: {
            def_bench: [
              { id: 's1', weight: '100', reps: '8', done: true },
              { id: 's2', weight: '100', reps: '8', done: true }
            ]
          }
        }),
        log2: makeTestSessionLog({
          id: 'log2',
          date: '2026-08-08',
          routineId: 'w_push',
          complete: true,
          durationMinutes: 55,
          sets: {
            def_bench: [
              { id: 's3', weight: '105', reps: '6', done: true },
              { id: 's4', weight: '105', reps: '6', done: true }
            ]
          }
        })
      };

      // Ghost data calculation
      const ghostData: Record<string, { lastSession: any; allTimePR: any }> = {};
      mockRoutine.exerciseAssignments.forEach((ex) => {
        const exDefId = ex.exerciseDefinitionId;
        const exLogs = Object.values(logs)
          .map((l) => ({ date: l.date, sets: l.sets?.[exDefId] }))
          .filter((l) => l.sets && l.sets.some((s) => s.done && s.weight));

        const lastSession = exLogs.length > 0 ? exLogs[exLogs.length - 1] : null;

        let allTimePR: { weight: number; reps: string; date: string } | null = null;
        exLogs.forEach((l) => {
          l.sets!.forEach((s) => {
            const w = parseFloat(s.weight);
            if (s.done && (!allTimePR || w > allTimePR.weight)) {
              allTimePR = { weight: w, reps: s.reps, date: l.date };
            }
          });
        });
        ghostData[exDefId] = { lastSession, allTimePR };
      });

      expect(ghostData['def_bench'].lastSession).toBeDefined();
      expect(ghostData['def_bench'].lastSession.date).toBe('2026-08-08');
      expect(ghostData['def_bench'].allTimePR?.weight).toBe(105);
      expect(ghostData['def_bench'].allTimePR?.reps).toBe('6');

      expect(ghostData['def_incline'].lastSession).toBeNull();
      expect(ghostData['def_incline'].allTimePR).toBeNull();
    });
  });

  describe('6. Active Session Restoring & Persistence Structure', () => {
    it('serializes and deserializes active session maintaining keys and values', () => {
      const activeSession = {
        draftSchemaVersion: 2,
        routineId: 'w_push',
        startTime: Date.now() - 15 * 60 * 1000,
        sessionSets: {
          a_bench: [
            { id: 's1', weight: '100', reps: '8', done: true },
            { id: 's2', weight: '100', reps: '8', done: true },
            { id: 's3', weight: '100', reps: '', done: false }
          ]
        }
      };

      const serialized = JSON.stringify(activeSession);
      const restored = JSON.parse(serialized);

      expect(restored.routineId).toBe('w_push');
      expect(restored.sessionSets['a_bench']).toHaveLength(3);
      expect(restored.sessionSets['a_bench'][0].done).toBe(true);
      expect(restored.sessionSets['a_bench'][0].weight).toBe('100');
    });

    it('creates completed SessionLog with canonical structure', () => {
      const sessionSets: Record<string, SetLog[]> = {
        def_bench: [
          { id: 's1', weight: '100', reps: '8', done: true },
          { id: 's2', weight: '100', reps: '8', done: true }
        ],
        def_incline: [
          { id: 's3', weight: '32', reps: '10', done: true }
        ]
      };

      const finalLog: SessionLog = makeTestSessionLog({
        id: `${dk()}_${mockRoutine.id}_12345`,
        routineId: mockRoutine.id,
        date: dk(),
        sets: sessionSets,
        complete: true,
        durationMinutes: 48
      });

      expect(finalLog.sets['def_bench']).toBeDefined();
      expect(finalLog.sets['def_incline']).toBeDefined();
      expect(finalLog.complete).toBe(true);
      expect(finalLog.durationMinutes).toBe(48);
    });
  });

  describe('7. Programmed vs Additional Sets Completion Semantics', () => {
    it('exercise is completed when programmed sets are done even if extra sets exist', () => {
      const ex = mockRoutine.exerciseAssignments[0]; // prescribedSets: 3
      const sessionSets: SetLog[] = [
        { id: 's1', weight: '100', reps: '8', done: true },
        { id: 's2', weight: '100', reps: '8', done: true },
        { id: 's3', weight: '100', reps: '8', done: true },
        { id: 's4_extra', weight: '80', reps: '12', done: false } // Bonus drop set
      ];

      const isProgrammedComplete = sessionSets.slice(0, ex.prescribedSets).every((s) => s.done);
      expect(isProgrammedComplete).toBe(true);
    });

    it('exercise is incomplete if any programmed set is not done', () => {
      const ex = mockRoutine.exerciseAssignments[0]; // prescribedSets: 3
      const sessionSets: SetLog[] = [
        { id: 's1', weight: '100', reps: '8', done: true },
        { id: 's2', weight: '100', reps: '8', done: false },
        { id: 's3', weight: '100', reps: '8', done: true }
      ];

      const isProgrammedComplete = sessionSets.slice(0, ex.prescribedSets).every((s) => s.done);
      expect(isProgrammedComplete).toBe(false);
    });
  });

  describe('8. Exercise Definition Modifications During Active Session', () => {
    it('preserves set logs and updates resolved exercise display when definition name changes', () => {
      const assignment = mockRoutine.exerciseAssignments[0];
      const initialResolved = resolveRoutineExercise(assignment, mockDefs);
      expect(initialResolved.name).toBe('Barbell Bench Press');

      // User modifies exercise definition name mid-session in Exercise Editor
      const updatedDefs: ExerciseDefinition[] = [
        makeTestExercise({
          id: 'def_bench',
          name: 'Competition Flat Barbell Bench Press',
          target: 'Chest',
          primaryMuscles: ['chest'],
          equipment: ['barbell'],
        }),
        ...mockDefs.slice(1)
      ];

      const updatedResolved = resolveRoutineExercise(assignment, updatedDefs);
      expect(updatedResolved.id).toBe('a_bench');
      expect(updatedResolved.exerciseDefinitionId).toBe('def_bench');
      expect(updatedResolved.name).toBe('Competition Flat Barbell Bench Press');
    });
  });

  describe('9. Active-Session Normalization & Boundary Invariants', () => {
    it('missing set ID generates stable deterministic migration ID set_${exId}_${idx}', () => {
      const rawLegacy = {
        workoutId: 'w_push',
        startTime: 1700000000000,
        sessionSets: {
          def_bench: [
            { weight: 100, reps: 8, done: true } // missing ID
          ]
        }
      };

      const normalized = normalizeActiveSession(rawLegacy);
      expect(normalized).not.toBeNull();
      expect(normalized?.routineId).toBe('w_push');
      expect(normalized?.sessionSets['def_bench'][0].id).toBe('set_def_bench_0');
    });

    it('existing set ID is preserved unchanged', () => {
      const raw = {
        routineId: 'w_push',
        startTime: 1700000000000,
        sessionSets: {
          a_bench: [
            { id: 'custom_stable_id_123', weight: '100', reps: '8', done: true }
          ]
        }
      };

      const normalized = normalizeActiveSession(raw);
      expect(normalized?.sessionSets['a_bench'][0].id).toBe('custom_stable_id_123');
    });

    it('converts numeric weight and reps to strings', () => {
      const raw = {
        routineId: 'w_push',
        startTime: 1700000000000,
        sessionSets: {
          a_bench: [
            { id: 's1', weight: 102.5, reps: 6, done: true }
          ]
        }
      };

      const normalized = normalizeActiveSession(raw);
      expect(normalized?.sessionSets['a_bench'][0].weight).toBe('102.5');
      expect(normalized?.sessionSets['a_bench'][0].reps).toBe('6');
    });

    it('maps legacy completed: true to done: true', () => {
      const raw = {
        workoutId: 'w_push',
        startTime: 1700000000000,
        sessionSets: {
          def_bench: [
            { id: 's1', weight: '100', reps: '8', completed: true }
          ]
        }
      };

      const normalized = normalizeActiveSession(raw);
      expect(normalized?.sessionSets['def_bench'][0].done).toBe(true);
    });

    it('returns null for invalid or missing sessions', () => {
      expect(normalizeActiveSession(null)).toBeNull();
      expect(normalizeActiveSession(undefined)).toBeNull();
      expect(normalizeActiveSession({})).toBeNull();
      expect(normalizeActiveSession({ routineId: '' })).toBeNull();
      expect(normalizeActiveSession({ routineId: 'w1' })).toBeNull(); // missing sessionSets
      expect(normalizeActiveSession('not an object')).toBeNull();
    });

    it('safely normalizes malformed sets inside array', () => {
      const raw = {
        routineId: 'w_push',
        startTime: 1700000000000,
        sessionSets: {
          a_bench: [
            null,
            'invalid_set_item',
            { id: 's3', weight: undefined, reps: null, done: undefined }
          ]
        }
      };

      const normalized = normalizeActiveSession(raw);
      expect(normalized).not.toBeNull();
      expect(normalized?.sessionSets['a_bench']).toHaveLength(3);
      expect(normalized?.sessionSets['a_bench'][0]).toEqual({
        id: 'set_a_bench_0',
        weight: '',
        reps: '',
        done: false
      });
      expect(normalized?.sessionSets['a_bench'][1]).toEqual({
        id: 'set_a_bench_1',
        weight: '',
        reps: '',
        done: false
      });
      expect(normalized?.sessionSets['a_bench'][2]).toEqual({
        id: 's3',
        weight: '',
        reps: '',
        done: false
      });
    });

    it('normalization is idempotent: normalize(normalize(session)) === normalize(session)', () => {
      const rawLegacy = {
        workoutId: 'w_push',
        startTime: 1700000000000,
        sessionSets: {
          def_bench: [
            { weight: 100, reps: 8, completed: true },
            { id: 'custom_id_2', weight: 80, reps: 12, done: false }
          ]
        }
      };

      const normalizedOnce = normalizeActiveSession(rawLegacy);
      const normalizedTwice = normalizeActiveSession(normalizedOnce);

      expect(normalizedOnce).toEqual(normalizedTwice);
      expect(normalizedTwice?.sessionSets['def_bench'][0].id).toBe('set_def_bench_0');
      expect(normalizedTwice?.sessionSets['def_bench'][1].id).toBe('custom_id_2');
    });

    it('normalizing the exact same legacy active session twice produces identical Set IDs', () => {
      const rawLegacy = {
        workoutId: 'w_push',
        startTime: 1700000000000,
        sessionSets: {
          def_bench: [
            { weight: 100, reps: 8, done: true },
            { weight: 100, reps: 8, done: true }
          ]
        }
      };

      const run1 = normalizeActiveSession(rawLegacy);
      const run2 = normalizeActiveSession(rawLegacy);

      expect(run1?.sessionSets['def_bench'][0].id).toBe(run2?.sessionSets['def_bench'][0].id);
      expect(run1?.sessionSets['def_bench'][1].id).toBe(run2?.sessionSets['def_bench'][1].id);
      expect(run1?.sessionSets['def_bench'][0].id).toBe('set_def_bench_0');
      expect(run1?.sessionSets['def_bench'][1].id).toBe('set_def_bench_1');
    });
  });

  describe('10. Atomic Session Mutations Invariant', () => {
    it('rapid consecutive mutations via functional updater pattern produce complete persisted state', () => {
      let inMemorySets: Record<string, SetLog[]> = {
        a_bench: [
          { id: 's1', weight: '', reps: '', done: false }
        ]
      };
      let persistedSets: Record<string, SetLog[]> = { ...inMemorySets };

      const updateActiveSessionSets = (next: Record<string, SetLog[]>) => {
        persistedSets = next;
      };

      const mutate = (updater: (prev: Record<string, SetLog[]>) => Record<string, SetLog[]>) => {
        inMemorySets = updater(inMemorySets);
        updateActiveSessionSets(inMemorySets);
      };

      // 1. Rapid mutation: update weight
      mutate((prev) => ({
        ...prev,
        a_bench: prev.a_bench.map((s, idx) => (idx === 0 ? { ...s, weight: '100' } : s))
      }));

      // 2. Rapid mutation: update reps immediately
      mutate((prev) => ({
        ...prev,
        a_bench: prev.a_bench.map((s, idx) => (idx === 0 ? { ...s, reps: '8' } : s))
      }));

      // 3. Rapid mutation: mark done immediately
      mutate((prev) => ({
        ...prev,
        a_bench: prev.a_bench.map((s, idx) => (idx === 0 ? { ...s, done: true } : s))
      }));

      // Verify that persisted sets reflect all three rapid consecutive operations
      expect(persistedSets.a_bench[0].weight).toBe('100');
      expect(persistedSets.a_bench[0].reps).toBe('8');
      expect(persistedSets.a_bench[0].done).toBe(true);
      expect(inMemorySets).toEqual(persistedSets);
    });
  });
});
