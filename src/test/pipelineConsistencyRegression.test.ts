// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  buildFitnessIndex,
  selectTimeRangeAnalytics,
  selectWeightSummary,
  selectNextCycleDay,
  selectCycleDayForDate,
  selectSessionExternalVolume
} from '../utils/fitnessDerivedSelectors';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { calculatePREvents } from '../utils/trainingIntelligence';
import { ExerciseDefinition, Routine, SessionLog } from '../types/fitness';
import { makeTestExercise, makeTestRoutine, makeTestSessionLog } from './testFixtures';

describe('P0 & P1 Pipeline Consistency Regressions', () => {
  const mockDefs: ExerciseDefinition[] = [
    makeTestExercise({ id: 'bench', name: 'Barbell Bench Press', target: 'Chest', primaryMuscles: ['chest'], updatedAt: 1000 }),
    makeTestExercise({ id: 'squat', name: 'Barbell Back Squat', target: 'Legs', primaryMuscles: ['quads'], updatedAt: 1000 }),
  ];
  const defsMap = createExerciseDefinitionMap(mockDefs);

  const mockRoutines: Routine[] = [
    makeTestRoutine({ id: 'w1', name: 'Push', type: 'push', badge: 'PUSH', exerciseAssignments: [], updatedAt: 1000 }),
  ];
  const routineMap = new Map<string, Routine>(mockRoutines.map(w => [w.id, w]));
  const coreRoutineByCycleDayMap = new Map<number, Routine>([[1, mockRoutines[0]]]);

  // P0.1: Future-dated logs must NEVER appear in 7D, 30D, 90D, or ALL analytics
  describe('P0.1 — Upper date boundary enforcement for analytics', () => {
    it('excludes future-dated logs from 7D, 30D, 90D, and ALL analytics queries', () => {
      const pastLog: SessionLog = makeTestSessionLog({
        id: 'past_log',
        routineId: 'w1',
        date: '2026-09-28',
        complete: true,
        durationMinutes: 45,
        sets: {
          bench: [{ id: 's1', weight: '100', reps: '10', done: true }]
        }
      });

      const futureLog: SessionLog = makeTestSessionLog({
        id: 'future_log',
        routineId: 'w1',
        date: '2026-10-15', // Future relative to eval date 2026-09-30
        complete: true,
        durationMinutes: 90,
        sets: {
          bench: [{ id: 's2', weight: '200', reps: '20', done: true }],
          squat: [{ id: 's3', weight: '300', reps: '10', done: true }]
        }
      });

      const evalDate = new Date('2026-09-30T12:00:00Z');
      const index = buildFitnessIndex([pastLog, futureLog], defsMap);

      const ranges: ('7d' | '30d' | '90d' | 'all')[] = ['7d', '30d', '90d', 'all'];

      ranges.forEach(range => {
        const analytics = selectTimeRangeAnalytics(
          index,
          routineMap,
          coreRoutineByCycleDayMap,
          range,
          '2026-09-01',
          undefined,
          evalDate
        );

        // Future log volume (200*20 + 300*10 = 7000kg) must NOT be present
        expect(analytics.rangeVolume).toBe(1000); // Only pastLog: 100 * 10 = 1000
        expect(analytics.rangeLogsCount).toBe(1);
        expect(analytics.rangeMuscleVolume.Chest).toBe(1000);
        expect(analytics.rangeMuscleVolume.Legs || 0).toBe(0);
      });
    });
  });

  // P0.3: Future weight entries do not affect Current Weight
  describe('P0.3 — Current Weight ignores future weight records', () => {
    it('displays the latest non-future weight as Current Weight', () => {
      const weightLog = {
        '2026-09-25': { weight: 70, updatedAt: 100 },
        '2026-09-30': { weight: 68.5, updatedAt: 200 },
        '2026-10-05': { weight: 65.0, updatedAt: 300 } // Future entry
      };

      const evalDate = new Date('2026-09-30T12:00:00Z');
      const summary = selectWeightSummary(weightLog, evalDate);

      expect(summary.currentWeight).toBe(68.5);
      expect(summary.weightEntries[0][0]).toBe('2026-09-30');
      expect(summary.weightEntries.some(([date]) => date > '2026-09-30')).toBe(false);
    });
  });

  // P1.6: Canonical PR event logic agrees with Weight PR logic
  describe('P1.6 — Canonical PR event consistency', () => {
    it('recognizes higher weight as a PR, same weight with higher reps as a PR, and lower weight as NOT a PR', () => {
      const logs: SessionLog[] = [
        makeTestSessionLog({
          id: 'log1',
          date: '2026-09-01',
          routineId: 'w1',
          complete: true,
          durationMinutes: 40,
          sets: {
            bench: [{ id: 's1', weight: '100', reps: '8', done: true }]
          }
        }),
        makeTestSessionLog({
          id: 'log2',
          date: '2026-09-08',
          routineId: 'w1',
          complete: true,
          durationMinutes: 40,
          sets: {
            bench: [{ id: 's2', weight: '100', reps: '10', done: true }] // Same weight + higher reps -> PR!
          }
        }),
        makeTestSessionLog({
          id: 'log3',
          date: '2026-09-15',
          routineId: 'w1',
          complete: true,
          durationMinutes: 40,
          sets: {
            bench: [{ id: 's3', weight: '90', reps: '12', done: true }] // Lower weight -> NOT a weight PR
          }
        }),
        makeTestSessionLog({
          id: 'log4',
          date: '2026-09-22',
          routineId: 'w1',
          complete: true,
          durationMinutes: 40,
          sets: {
            bench: [{ id: 's4', weight: '105', reps: '6', done: true }] // Higher weight -> PR!
          }
        })
      ];

      const index = buildFitnessIndex(logs, defsMap);
      const prEvents = calculatePREvents(index);

      const benchWeightPREvents = prEvents.filter(e => e.exerciseDefinitionId === 'bench' && e.isWeightPR);
      expect(benchWeightPREvents).toHaveLength(3); // log1, log2, log4
      expect(benchWeightPREvents[0].weight).toBe(100);
      expect(benchWeightPREvents[0].reps).toBe(8);

      expect(benchWeightPREvents[1].weight).toBe(100);
      expect(benchWeightPREvents[1].reps).toBe(10); // Same weight, higher reps

      expect(benchWeightPREvents[2].weight).toBe(105);
      expect(benchWeightPREvents[2].reps).toBe(6);
    });
  });

  // P1.7: Set Completion Rate semantics
  describe('P1.7 — Set completion rate and completed-session invariant', () => {
    it('enforces completed-session integrity: only completed sessions contribute to completedSetsByDate', () => {
      const incompleteLog: SessionLog = makeTestSessionLog({
        id: 'incomplete_session',
        routineId: 'w1',
        date: '2026-09-28',
        complete: false, // Abandoned session
        durationMinutes: 30,
        sets: {
          bench: [
            { id: 's1', weight: '80', reps: '10', done: true },
            { id: 's2', weight: '80', reps: '10', done: true },
            { id: 's3', weight: '80', reps: '10', done: false } // Not done
          ]
        }
      });

      const index = buildFitnessIndex([incompleteLog], defsMap);
      expect(index.plannedSetsByDate['2026-09-28']).toBe(3);
      expect(index.completedSetsByDate['2026-09-28']).toBeUndefined(); // Only completed sessions count in completedSetsByDate
      expect(index.lifetimeStats.totalSessions).toBe(0); // Lifetime session count remains 0 for incomplete
      expect(index.lifetimeStats.totalVolume).toBe(0); // Lifetime volume remains 0 for incomplete
    });
  });

  // P1.8: Clean cycle day selector API signatures
  describe('P1.8 — Clean cycle day selector API signatures', () => {
    it('supports modern clean 1-2 argument signature', () => {
      const day1 = selectNextCycleDay('2026-09-01', new Date('2026-09-01T10:00:00Z'));
      const day2 = selectNextCycleDay('2026-09-01', new Date('2026-09-02T10:00:00Z'));
      expect(day1).toBe(1);
      expect(day2).toBe(2);

      const targetDay = selectCycleDayForDate('2026-09-05', '2026-09-01');
      expect(targetDay).toBe(5);
    });
  });

  // P1 — Prevent future-dated workout logs from entering lifetime calculations
  describe('P1 — Future-dated completed logs cannot contaminate lifetime metrics', () => {
    it('strictly isolates lifetime volume, sets, sessions, PRs, e1RM history, and streaks from future logs', () => {
      const pastLog: SessionLog = makeTestSessionLog({
        id: 'past_1',
        routineId: 'w1',
        date: '2026-09-25',
        complete: true,
        durationMinutes: 45,
        sets: {
          bench: [{ id: 's1', weight: '100', reps: '5', done: true }] // volume = 500
        }
      });

      const futureLog: SessionLog = makeTestSessionLog({
        id: 'future_corrupted',
        routineId: 'w1',
        date: '2026-10-10', // future relative to 2026-09-30
        complete: true,
        durationMinutes: 60,
        sets: {
          bench: [{ id: 's2', weight: '300', reps: '10', done: true }] // volume = 3000
        }
      });

      const refDate = new Date('2026-09-30T12:00:00Z');
      const index = buildFitnessIndex([pastLog, futureLog], defsMap, refDate);

      // 1. Lifetime volume must only include past session (500, not 3500)
      expect(index.lifetimeStats.totalVolume).toBe(500);

      // 2. Lifetime sessions count must be 1 (not 2)
      expect(index.lifetimeStats.totalSessions).toBe(1);

      // 3. Lifetime sets must be 1 (not 2)
      expect(index.lifetimeStats.totalSets).toBe(1);

      // 4. Lifetime lastSessionDate must be 2026-09-25 (not future 2026-10-10)
      expect(index.lifetimeStats.lastSessionDate).toBe('2026-09-25');

      // 5. Weight PR must remain 100kg (not corrupted by future 300kg)
      const benchPR = index.weightPRs.find(pr => pr.exerciseDefinitionId === 'bench');
      expect(benchPR?.weight).toBe(100);

      // 6. E1RM PR must remain based on 100x5 (not 300x10)
      const benchE1RM = index.e1RMPRs.find(pr => pr.exerciseDefinitionId === 'bench');
      expect(benchE1RM?.weight).toBe(100);

      // 7. e1rmHistoryByExercise must not contain future progression points
      const progression = index.e1rmHistoryByExercise.get('bench') || [];
      expect(progression.every(p => p.date <= '2026-09-30')).toBe(true);

      // 8. Completed sets by date must not have entries for future date
      expect(index.completedSetsByDate['2026-10-10']).toBeUndefined();

      // 9. Volume by date must not have entries for future date
      expect(index.volumeByDate['2026-10-10']).toBeUndefined();
    });

    it('accurately uses injected reference date for calendar training streak instead of system clock', () => {
      const consecutiveLogs: SessionLog[] = [
        makeTestSessionLog({
          id: 'log_d1',
          routineId: 'w1',
          date: '2026-04-10',
          complete: true,
          durationMinutes: 45,
          sets: { bench: [{ id: 's1', weight: '100', reps: '10', done: true }] }
        }),
        makeTestSessionLog({
          id: 'log_d2',
          routineId: 'w1',
          date: '2026-04-11',
          complete: true,
          durationMinutes: 45,
          sets: { bench: [{ id: 's2', weight: '100', reps: '10', done: true }] }
        }),
        makeTestSessionLog({
          id: 'log_d3',
          routineId: 'w1',
          date: '2026-04-12',
          complete: true,
          durationMinutes: 45,
          sets: { bench: [{ id: 's3', weight: '100', reps: '10', done: true }] }
        })
      ];

      // 1. Injected date is exactly day 3 (2026-04-12) -> streak is 3
      const indexDay3 = buildFitnessIndex(consecutiveLogs, defsMap, new Date('2026-04-12T10:00:00Z'));
      expect(indexDay3.lifetimeStats.calendarTrainingStreak).toBe(3);

      // 2. Injected date is day 4 (2026-04-13, no workout yet today) -> streak is still 3 from yesterday
      const indexDay4 = buildFitnessIndex(consecutiveLogs, defsMap, new Date('2026-04-13T10:00:00Z'));
      expect(indexDay4.lifetimeStats.calendarTrainingStreak).toBe(3);

      // 3. Injected date is day 10 (2026-04-20, streak has lapsed) -> streak is 0
      const indexDay10 = buildFitnessIndex(consecutiveLogs, defsMap, new Date('2026-04-20T10:00:00Z'));
      expect(indexDay10.lifetimeStats.calendarTrainingStreak).toBe(0);
      expect(indexDay10.lifetimeStats.longestCalendarStreak).toBe(3);
    });

    it('keeps eligibleSetRowsByDate and per-date muscle category maps strictly aligned with completed non-future sessions', () => {
      const mixedLogs: SessionLog[] = [
        makeTestSessionLog({
          id: 'c-1',
          routineId: 'w1',
          date: '2026-09-28',
          complete: true,
          durationMinutes: 45,
          sets: {
            bench: [
              { id: 's1', weight: '100', reps: '10', done: true },
              { id: 's2', weight: '100', reps: '10', done: false },
            ],
          },
        }),
        makeTestSessionLog({
          id: 'inc-1',
          routineId: 'w1',
          date: '2026-09-28',
          complete: false,
          durationMinutes: 20,
          sets: {
            squat: [{ id: 's3', weight: '140', reps: '5', done: true }],
          },
        }),
        makeTestSessionLog({
          id: 'fut-1',
          routineId: 'w1',
          date: '2026-10-10',
          complete: true,
          durationMinutes: 45,
          sets: {
            bench: [{ id: 's4', weight: '120', reps: '5', done: true }],
          },
        }),
      ];

      const index = buildFitnessIndex(mixedLogs, defsMap, new Date('2026-10-01T12:00:00Z'));
      expect(index.plannedSetsByDate['2026-09-28']).toBe(3);
      expect(index.eligibleSetRowsByDate['2026-09-28']).toBe(2); // excludes inc-1
      expect(index.completedSetsByDate['2026-09-28']).toBe(1);
      expect(index.eligibleSetRowsByDate['2026-10-10']).toBeUndefined(); // future excluded
      expect(index.setsByMuscleCategoryByDate['2026-09-28']?.Chest).toBe(1);
      expect(index.setsByMuscleCategoryByDate['2026-09-28']?.Legs).toBe(0);
    });

    it('selectSessionExternalVolume excludes warmups and non-external load modes identically to FitnessIndex', () => {
      const mixedDefs: ExerciseDefinition[] = [
        ...mockDefs,
        makeTestExercise({
          id: 'dip',
          name: 'Weighted Dip',
          target: 'Chest',
          primaryMuscles: ['chest'],
          equipment: ['bodyweight'],
          loadMode: 'added_load',
          updatedAt: 1000,
        }),
      ];
      const mixedDefsMap = createExerciseDefinitionMap(mixedDefs);
      const log: SessionLog = makeTestSessionLog({
        id: 'log-mixed-modes',
        routineId: 'w1',
        date: '2026-09-29',
        complete: true,
        durationMinutes: 45,
        exerciseSnapshots: {
          a_bench: {
            routineExerciseId: 'a_bench',
            exerciseDefinitionId: 'bench',
            name: 'Barbell Bench Press',
            target: 'Chest',
            primaryMuscles: ['chest'],
            secondaryMuscles: [],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
          a_dip: {
            routineExerciseId: 'a_dip',
            exerciseDefinitionId: 'dip',
            name: 'Weighted Dip',
            target: 'Chest',
            primaryMuscles: ['chest'],
            secondaryMuscles: [],
            equipment: ['bodyweight'],
            loadMode: 'added_load',
            trackingMode: 'weight_reps',
          },
        },
        sets: {
          a_bench: [
            { id: 'w1', weight: '60', reps: '10', done: true, setType: 'warmup' },
            { id: 's1', weight: '100', reps: '8', done: true, setType: 'working' },
            { id: 's2', weight: '100', reps: '8', done: false, setType: 'working' },
          ],
          a_dip: [
            { id: 'd1', weight: '25', reps: '10', done: true, setType: 'working' },
          ],
        },
      });

      const index = buildFitnessIndex([log], mixedDefsMap, new Date('2026-10-01T12:00:00Z'));
      const singleSessionVol = selectSessionExternalVolume(log, index.exerciseMetaById);

      // Only the 100kg x 8 working external set counts (800kg); warmup (600kg), undone (800kg), and added_load (250kg) excluded
      expect(singleSessionVol).toBe(800);
      expect(index.lifetimeStats.totalVolume).toBe(800);
      expect(index.volumeByDate['2026-09-29']).toBe(800);
    });
  });
});
