// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import {
  calculateTrainingStreak,
  calculateTrainingFrequency,
  calculateAdherence,
  calculateStrengthTrend,
  calculatePerformanceScore,
  calculatePREvents,
  selectVolumeForRange,
  median
} from '../utils/trainingIntelligence';
import { buildFitnessIndex } from '../utils/fitnessDerivedSelectors';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { Routine, SessionLog, ExerciseDefinition, TrainingProgram } from '../types/fitness';
import {
  makeTestExercise,
  makeTestRoutine,
  makeTestRoutineExercise,
  makeTestProgram,
  makeTestSessionLog,
} from './testFixtures';

const createTestLog = (
  partial: Partial<SessionLog> & { id: string; routineId: string; date: string; complete: true; sets: SessionLog['sets'] }
): SessionLog =>
  makeTestSessionLog({
    durationMinutes: 45,
    ...partial,
  });

describe('Training Intelligence Canonical Invariants Suite', () => {
  const definitions: ExerciseDefinition[] = [
    makeTestExercise({ id: 'bench', name: 'Barbell Bench Press', primaryMuscles: ['chest'], equipment: ['barbell'] }),
    makeTestExercise({ id: 'squat', name: 'Barbell Squat', primaryMuscles: ['quads'], equipment: ['barbell'] }),
    makeTestExercise({ id: 'deadlift', name: 'Barbell Deadlift', primaryMuscles: ['upper_back'], equipment: ['barbell'] }),
  ];
  const defsMap = createExerciseDefinitionMap(definitions);

  const routines: Routine[] = [
    makeTestRoutine({
      id: 'wo_push',
      name: 'Push Routine',
      type: 'push',
      badge: 'Day 1',
      exerciseAssignments: [makeTestRoutineExercise({ id: 'a-push', exerciseDefinitionId: 'bench', order: 0, prescribedSets: 3, prescribedReps: '8-12' })],
    }),
    makeTestRoutine({
      id: 'wo_legs',
      name: 'Leg Routine',
      type: 'lower',
      badge: 'Day 2',
      exerciseAssignments: [makeTestRoutineExercise({ id: 'a-legs', exerciseDefinitionId: 'squat', order: 0, prescribedSets: 3, prescribedReps: '8-12' })],
    }),
    makeTestRoutine({
      id: 'wo_pull',
      name: 'Pull Routine',
      type: 'pull',
      badge: 'Day 3',
      exerciseAssignments: [makeTestRoutineExercise({ id: 'a-pull', exerciseDefinitionId: 'deadlift', order: 0, prescribedSets: 3, prescribedReps: '5' })],
    }),
    makeTestRoutine({
      id: 'wo_custom',
      name: 'Bonus Arms',
      type: 'custom',
      badge: 'Bonus',
      exerciseAssignments: [],
    }),
  ];
  const routineMap = new Map<string, Routine>(routines.map((r) => [r.id, r]));

  const makeCoreProgram = (anchorDate: string): TrainingProgram =>
    makeTestProgram({
      id: 'prog-intel',
      routineIds: routines.map((r) => r.id),
      schedule: {
        mode: 'rotation',
        cycleLength: 3,
        anchorDate,
        progressionMode: 'carry_forward',
        slots: [
          { position: 1, kind: 'routine', routineId: 'wo_push' },
          { position: 2, kind: 'routine', routineId: 'wo_legs' },
          { position: 3, kind: 'routine', routineId: 'wo_pull' },
        ],
      },
    });

  // 1. Scheduled vs. Bonus classification
  it('correctly distinguishes scheduled core workout completions from bonus workouts', () => {
    const cycleStart = '2026-08-01'; // Day 1 scheduled on 2026-08-01
    const activeProgram = makeCoreProgram(cycleStart);
    const testNow = new Date(2026, 7, 2, 12, 0, 0); // 2026-08-02

    // Scenario A: Completed a bonus workout on Day 1 instead of the scheduled Day 1 core workout
    const logsBonusOnly: SessionLog[] = [
      createTestLog({
        id: 'log_bonus',
        routineId: 'wo_custom', // Bonus workout, NOT wo_push!
        date: '2026-08-01',
        complete: true,
        sets: {
          bench: [{ id: 's1', weight: '80', reps: '10', done: true }]
        }
      })
    ];

    const indexBonus = buildFitnessIndex(logsBonusOnly, defsMap);
    const adherenceBonus = calculateAdherence({
      index: indexBonus,
      activeProgram,
      routines: routineMap,
      startDate: '2026-08-01',
      endDate: '2026-08-01',
      now: testNow
    });

    // Scheduled core was 2026-08-01 (1 scheduled core workout evaluated)
    expect(adherenceBonus.scheduledCoreWorkouts).toBe(1);
    expect(adherenceBonus.completedScheduled).toBe(0); // Did not complete wo_push
    expect(adherenceBonus.bonusCompletedSessions).toBe(1); // Classified as bonus
    expect(adherenceBonus.rate).toBe(0);

    // Scenario B: Completed the exact scheduled core workout
    const logsScheduled: SessionLog[] = [
      createTestLog({
        id: 'log_scheduled',
        routineId: 'wo_push', // Matches expected routine id!
        date: '2026-08-01',
        complete: true,
        sets: {
          bench: [{ id: 's1', weight: '80', reps: '10', done: true }]
        }
      })
    ];

    const indexScheduled = buildFitnessIndex(logsScheduled, defsMap);
    const adherenceScheduled = calculateAdherence({
      index: indexScheduled,
      activeProgram,
      routines: routineMap,
      startDate: '2026-08-01',
      endDate: '2026-08-01',
      now: testNow
    });

    expect(adherenceScheduled.scheduledCoreWorkouts).toBe(1);
    expect(adherenceScheduled.completedScheduled).toBe(1);
    expect(adherenceScheduled.bonusCompletedSessions).toBe(0);
    expect(adherenceScheduled.rate).toBe(1);
  });

  // 2. Pending-Today Performance Score & Adherence evaluation
  it('does not penalize adherence for pending workouts scheduled today and returns Unavailable when baseline is insufficient', () => {
    // Today is cycleStart: Day 1 is scheduled TODAY, but not yet worked out
    const cycleStart = '2026-08-05';
    const activeProgram = makeCoreProgram(cycleStart);
    const testNow = new Date(2026, 7, 5, 9, 0, 0); // 2026-08-05 morning, no logs yet

    const emptyIndex = buildFitnessIndex([], defsMap);
    const adherence = calculateAdherence({
      index: emptyIndex,
      activeProgram,
      routines: routineMap,
      startDate: '2026-08-05',
      endDate: '2026-08-05',
      now: testNow
    });

    // Scheduled today should be marked isTodayPending and not evaluated as missed
    expect(adherence.isTodayPending).toBe(true);
    expect(adherence.evaluatedScheduledWorkouts).toBe(0); // 0 past scheduled days
    expect(adherence.missedPastCoreDays).toBe(0);

    // Performance score must return Unavailable (not synthetic 70+) when insufficient samples exist
    const perf = calculatePerformanceScore({
      adherence,
      strengthTrend: { percentChange: 0, confidence: 'low', comparableExercises: 0, currentValue: null, previousValue: null, exerciseBreakdown: [] },
      index: emptyIndex,
      now: testNow
    });

    expect(perf.score).toBeNull();
    expect(perf.status).toBe('Unavailable');
    expect(perf.confidence).toBe('low');
    expect(perf.unavailableReason).toBeTruthy();
  });

  // 3. Historical schedule independence
  it('treats logs before cycleStart neutrally without projecting current cycle days into the past', () => {
    // Cycle started on 2026-08-10, but user logged earlier workouts on 2026-08-01 and 2026-08-02
    const cycleStart = '2026-08-10';
    const activeProgram = makeCoreProgram(cycleStart);
    const testNow = new Date(2026, 7, 12, 12, 0, 0); // 2026-08-12

    const historicalLogs: SessionLog[] = [
      createTestLog({
        id: 'hist_1',
        routineId: 'wo_custom',
        date: '2026-08-01',
        complete: true,
        sets: { bench: [{ id: 's1', weight: '80', reps: '10', done: true }] }
      }),
      createTestLog({
        id: 'hist_2',
        routineId: 'wo_push',
        date: '2026-08-10', // Scheduled Day 1
        complete: true,
        sets: { bench: [{ id: 's2', weight: '85', reps: '10', done: true }] }
      })
    ];

    const index = buildFitnessIndex(historicalLogs, defsMap);
    const adherence = calculateAdherence({
      index,
      activeProgram,
      routines: routineMap,
      startDate: '2026-08-01',
      endDate: '2026-08-11',
      now: testNow
    });

    // 2026-08-10 was Day 1 (completed), 2026-08-11 was Day 2 (missed)
    // 2026-08-01 was before cycleStart so it is counted as bonus rather than missed core
    expect(adherence.bonusCompletedSessions).toBe(1); // 2026-08-01 classified as bonus
    expect(adherence.completedScheduled).toBe(1); // 2026-08-10
    expect(adherence.evaluatedScheduledWorkouts).toBe(2); // 2026-08-10 and 2026-08-11
  });

  // 4. Strength Trend confidence and canonical medians
  it('correctly scales Strength Trend confidence based on comparable exercises count and provides canonical medians', () => {
    const logs: SessionLog[] = [
      // Previous range: 2026-07-01 to 2026-07-31
      createTestLog({
        id: 'p1',
        routineId: 'wo_push',
        date: '2026-07-10',
        complete: true,
        sets: {
          bench: [{ id: 's1', weight: '100', reps: '10', done: true }] // e1RM: ~133.3kg
        }
      }),
      // Current range: 2026-08-01 to 2026-08-31
      createTestLog({
        id: 'c1',
        routineId: 'wo_push',
        date: '2026-08-10',
        complete: true,
        sets: {
          bench: [{ id: 's2', weight: '110', reps: '10', done: true }] // e1RM: ~146.6kg (+10%)
        }
      })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const trend1 = calculateStrengthTrend({
      index,
      currentRange: { start: '2026-08-01', end: '2026-08-31' },
      comparisonRange: { start: '2026-07-01', end: '2026-07-31' }
    });

    expect(trend1.comparableExercises).toBe(1);
    expect(trend1.confidence).toBe('low');
    expect(trend1.percentChange).toBeCloseTo(10.0, 0);
    expect(trend1.currentValue).toBeGreaterThan(0);
    expect(trend1.previousValue).toBeGreaterThan(0);
    expect(trend1.currentValue).toBeGreaterThan(trend1.previousValue!);

    // Empty comparison: 0 exercises -> low confidence and null percentChange
    const emptyTrend = calculateStrengthTrend({
      index: buildFitnessIndex([], defsMap),
      currentRange: { start: '2026-08-01', end: '2026-08-31' },
      comparisonRange: { start: '2026-07-01', end: '2026-07-31' }
    });
    expect(emptyTrend.comparableExercises).toBe(0);
    expect(emptyTrend.confidence).toBe('low');
    expect(emptyTrend.percentChange).toBeNull();
    expect(emptyTrend.currentValue).toBeNull();
    expect(emptyTrend.previousValue).toBeNull();
  });

  // 5. Canonical PR events consolidation & non-external suppression
  it('deduplicates weight and e1RM PR established on the same set into a single canonical PR event and ignores non-external lifts', () => {
    const mixedDefs = createExerciseDefinitionMap([
      ...definitions,
      makeTestExercise({ id: 'pullup', name: 'Pull-Ups', primaryMuscles: ['lats'], equipment: ['bodyweight'], loadMode: 'bodyweight' }),
      makeTestExercise({ id: 'dip_added', name: 'Weighted Dips', primaryMuscles: ['chest'], equipment: ['bodyweight'], loadMode: 'added_load' }),
      makeTestExercise({ id: 'assist_pullup', name: 'Assisted Pull-Up', primaryMuscles: ['lats'], equipment: ['machine'], loadMode: 'assistance' })
    ]);

    const logs: SessionLog[] = [
      createTestLog({
        id: 'log1',
        routineId: 'wo_push',
        date: '2026-08-05',
        complete: true,
        sets: {
          bench: [
            { id: 'set_pr', weight: '120', reps: '8', done: true } // Sets both weight PR and e1RM PR
          ],
          pullup: [{ id: 's_bw', weight: '20', reps: '12', done: true }],
          dip_added: [{ id: 's_add', weight: '25', reps: '8', done: true }],
          assist_pullup: [{ id: 's_ast', weight: '30', reps: '10', done: true }]
        }
      })
    ];

    const index = buildFitnessIndex(logs, mixedDefs, '2026-08-06');
    const prEvents = calculatePREvents(index, '2026-08-06');

    // Exactly one event for bench, and zero PR events for bodyweight / added_load / assistance exercises
    expect(prEvents.length).toBe(1);
    expect(prEvents[0].exerciseDefinitionId).toBe('bench');
    expect(prEvents[0].date).toBe('2026-08-05');
    expect(prEvents[0].weight).toBe(120);
    expect(prEvents[0].reps).toBe(8);
    expect(prEvents[0].isWeightPR).toBe(true);
    expect(prEvents[0].isE1RMPR).toBe(true);
  });

  // 6. Composite eligibility gate rejects sparse/incomplete evidence and never assigns 'low' confidence to numeric score
  it('requires >= 4 components and >= 0.85 base weight for numeric composite score and never emits low confidence with numeric score', () => {
    const testNow = new Date(2026, 8, 1, 12, 0, 0); // 2026-09-01

    const adherenceMock = {
      rate: 1.0,
      percent: 100,
      completedScheduled: 6,
      scheduledCoreWorkouts: 6,
      evaluatedScheduledWorkouts: 6,
      pendingScheduledWorkouts: 0,
      missedPastCoreDays: 0,
      scheduledRestDays: 0,
      bonusCompletedSessions: 0,
      isTodayPending: false
    };

    // Only adherence + completion + 2 other non-strength components -> sum <= 0.70 < 0.85 => score must remain null
    const logsNoStrength: SessionLog[] = [
      createTestLog({ id: 'w1', routineId: 'wo_push', date: '2026-08-05', complete: true, sets: { bench: [{ id: 's1', weight: '100', reps: '8', done: true }, { id: 's2', weight: '100', reps: '8', done: true }, { id: 's3', weight: '100', reps: '8', done: true }] } }),
      createTestLog({ id: 'w2', routineId: 'wo_push', date: '2026-08-12', complete: true, sets: { bench: [{ id: 's4', weight: '100', reps: '8', done: true }, { id: 's5', weight: '100', reps: '8', done: true }, { id: 's6', weight: '100', reps: '8', done: true }] } }),
      createTestLog({ id: 'w3', routineId: 'wo_push', date: '2026-08-19', complete: true, sets: { squat: [{ id: 's7', weight: '120', reps: '8', done: true }, { id: 's8', weight: '120', reps: '8', done: true }, { id: 's9', weight: '120', reps: '8', done: true }] } }),
      createTestLog({ id: 'w4', routineId: 'wo_push', date: '2026-08-26', complete: true, sets: { deadlift: [{ id: 's10', weight: '140', reps: '5', done: true }] } })
    ];
    const indexNoStrength = buildFitnessIndex(logsNoStrength, defsMap, testNow);
    const unavailablePerf = calculatePerformanceScore({
      adherence: adherenceMock,
      strengthTrend: {
        percentChange: 0,
        confidence: 'low',
        comparableExercises: 1,
        currentValue: 120,
        previousValue: 120,
        exerciseBreakdown: []
      },
      index: indexNoStrength,
      now: testNow
    });

    expect(unavailablePerf.score).toBeNull();
    expect(unavailablePerf.status).toBe('Unavailable');
    expect(unavailablePerf.confidence).toBe('low');

    // When all 4 core components meet minimums (100% weight), score computes cleanly as Custom Index and Previous Session stays 0% diagnostic
    const strongPerf = calculatePerformanceScore({
      adherence: adherenceMock,
      strengthTrend: {
        percentChange: 4,
        confidence: 'high',
        comparableExercises: 3,
        currentValue: 130,
        previousValue: 125,
        exerciseBreakdown: []
      },
      index: indexNoStrength,
      now: testNow
    });

    expect(strongPerf.score).not.toBeNull();
    expect(strongPerf.confidence).not.toBe('low');
    expect(strongPerf.availableComponentsCount).toBe(4);
    expect(strongPerf.availableWeightSum).toBe(1);
    expect(strongPerf.components.adherence.baseWeight).toBe(0.30);
    expect(strongPerf.components.completion.baseWeight).toBe(0.15);
    expect(strongPerf.components.strengthProgression.baseWeight).toBe(0.35);
    expect(strongPerf.components.volumeConsistency.baseWeight).toBe(0.20);
    expect(strongPerf.components.performanceVsPrevious.baseWeight).toBe(0);
    expect(strongPerf.components.performanceVsPrevious.weight).toBe(0);
    expect(strongPerf.status).toBe('Custom Index');
  });

  // 7. Training streak & frequency
  it('computes training streaks and frequency across rolling intervals', () => {
    const testNow = new Date(2026, 7, 10, 12, 0, 0); // 2026-08-10
    const activeProgram = makeCoreProgram('2026-08-08');

    const logs: SessionLog[] = [
      createTestLog({
        id: 's1',
        routineId: 'wo_push',
        date: '2026-08-08',
        complete: true,
        sets: { bench: [{ id: '1', weight: '100', reps: '5', done: true }] }
      }),
      createTestLog({
        id: 's2',
        routineId: 'wo_legs',
        date: '2026-08-09',
        complete: true,
        sets: { squat: [{ id: '2', weight: '120', reps: '5', done: true }] }
      }),
      createTestLog({
        id: 's3',
        routineId: 'wo_pull',
        date: '2026-08-10',
        complete: true,
        sets: { deadlift: [{ id: '3', weight: '140', reps: '5', done: true }] }
      })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const streak = calculateTrainingStreak({
      index,
      activeProgram,
      routines: routineMap,
      now: testNow
    });

    expect(streak.currentStreak).toBe(3);
    expect(streak.longestStreak).toBeGreaterThanOrEqual(3);

    const freq = calculateTrainingFrequency({
      index,
      now: testNow,
      windowDays: 28
    });

    expect(freq.completedSessions).toBe(3);
    expect(freq.sessionsPerWeek).toBeCloseTo((3 / 28) * 7, 1);
  });

  // 8. Regression test: Empty/New-user dataset must never produce "0 / Struggling"
  it('returns score: null and status: "Unavailable" for empty datasets instead of "0 / Struggling"', () => {
    const testNow = new Date(2026, 7, 1, 12, 0, 0);
    const emptyIndex = buildFitnessIndex([], defsMap);
    const activeProgram = makeCoreProgram('2026-08-01');

    const adherence = calculateAdherence({
      index: emptyIndex,
      activeProgram,
      routines: routineMap,
      startDate: '2026-08-01',
      endDate: '2026-08-01',
      now: testNow
    });

    const perf = calculatePerformanceScore({
      adherence,
      index: emptyIndex,
      now: testNow
    });

    expect(perf.score).toBeNull();
    expect(perf.status).toBe('Unavailable');
    expect(perf.confidence).toBe('low');
  });

  // 9. Regression test: Adherence UI denominator (8 completed + today's pending -> 100%, denominator = 8)
  it('correctly calculates adherence when 8 past workouts completed and today is pending (100% adherence, 8 evaluated)', () => {
    // Cycle starts on 2026-08-01. Over 9 days: 8 past days have completed core workouts, day 9 (today) is scheduled but pending
    const testNow = new Date(2026, 7, 9, 9, 0, 0); // 2026-08-09 morning
    const eightDayRoutines = new Map<string, Routine>();
    const slots = [];
    for (let day = 1; day <= 8; day++) {
      const id = `wo_day_${day}`;
      eightDayRoutines.set(
        id,
        makeTestRoutine({
          id,
          name: `Day ${day} Routine`,
          type: 'push',
          badge: `Day ${day}`,
          exerciseAssignments: [makeTestRoutineExercise({ id: `a-day-${day}`, exerciseDefinitionId: 'bench', order: 0, prescribedSets: 3, prescribedReps: '10' })],
        })
      );
      slots.push({ position: day, kind: 'routine' as const, routineId: id });
    }
    const eightDayProgram = makeTestProgram({
      id: 'prog-8day',
      routineIds: Array.from(eightDayRoutines.keys()),
      schedule: {
        mode: 'rotation',
        cycleLength: 8,
        anchorDate: '2026-08-01',
        progressionMode: 'carry_forward',
        slots,
      },
    });

    const logs: SessionLog[] = [];
    const dates = [
      '2026-08-01', '2026-08-02', '2026-08-03',
      '2026-08-04', '2026-08-05', '2026-08-06',
      '2026-08-07', '2026-08-08'
    ];
    dates.forEach((date, i) => {
      logs.push(createTestLog({
        id: `log_${date}`,
        routineId: `wo_day_${i + 1}`,
        date,
        complete: true,
        sets: { bench: [{ id: 's1', weight: '80', reps: '10', done: true }] }
      }));
    });

    const index = buildFitnessIndex(logs, defsMap);
    const adherence = calculateAdherence({
      index,
      activeProgram: eightDayProgram,
      routines: eightDayRoutines,
      startDate: '2026-08-01',
      endDate: '2026-08-09',
      now: testNow
    });

    expect(adherence.completedScheduled).toBe(8);
    expect(adherence.evaluatedScheduledWorkouts).toBe(8);
    expect(adherence.scheduledCoreWorkouts).toBe(9); // Includes today
    expect(adherence.pendingScheduledWorkouts).toBe(1);
    expect(adherence.isTodayPending).toBe(true);
    expect(adherence.percent).toBe(100);
  });

  // 10. Regression test: Pre-cycleStart streak fallback resets on gap days
  it('resets streak on gap days prior to cycleStart without fabricating continuous streak', () => {
    const cycleStart = '2026-08-10';
    const activeProgram = makeCoreProgram(cycleStart);
    const testNow = new Date(2026, 7, 10, 8, 0, 0); // 2026-08-10 before workout

    // User logged on 2026-08-06 and 2026-08-07, but rest/gap on 2026-08-08 and 2026-08-09
    const logs: SessionLog[] = [
      createTestLog({
        id: 'l1',
        routineId: 'wo_custom',
        date: '2026-08-06',
        complete: true,
        sets: { bench: [{ id: 's1', weight: '80', reps: '10', done: true }] }
      }),
      createTestLog({
        id: 'l2',
        routineId: 'wo_custom',
        date: '2026-08-07',
        complete: true,
        sets: { bench: [{ id: 's2', weight: '80', reps: '10', done: true }] }
      })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const streak = calculateTrainingStreak({
      index,
      activeProgram,
      routines: routineMap,
      now: testNow
    });

    // Since there was a gap on 08-08 and 08-09 before cycleStart, currentStreak must reset to 0
    expect(streak.currentStreak).toBe(0);
    // Longest streak from the 2 contiguous days (08-06 and 08-07)
    expect(streak.longestStreak).toBe(2);
  });

  // 11. Regression test: Performance vs Previous (Component 4) 28-day window & 90-day comparison restriction
  it('Component 4 includes latest session within 28 days and excludes sessions older than 28 days or gaps > 90 days', () => {
    const testNow = new Date(2026, 7, 28, 12, 0, 0); // 2026-08-28

    // Exercise 1: Session 10 days ago (2026-08-18) and previous 20 days ago (2026-08-08) -> Valid!
    // Exercise 2: Session 40 days ago (2026-07-19) -> Excluded from 28d window!
    // Exercise 3: Session 10 days ago (2026-08-18) but previous 120 days ago (2026-04-20) -> Gap > 90d, excluded!
    const logs: SessionLog[] = [
      createTestLog({
        id: 'ex1_prev',
        routineId: 'wo_push',
        date: '2026-08-08',
        complete: true,
        sets: { bench: [{ id: 's1', weight: '100', reps: '5', done: true }] }
      }),
      createTestLog({
        id: 'ex1_latest',
        routineId: 'wo_push',
        date: '2026-08-18',
        complete: true,
        sets: { bench: [{ id: 's2', weight: '105', reps: '5', done: true }] }
      }),
      createTestLog({
        id: 'ex2_old',
        routineId: 'wo_legs',
        date: '2026-07-19',
        complete: true,
        sets: { squat: [{ id: 's3', weight: '120', reps: '5', done: true }] }
      }),
      createTestLog({
        id: 'ex3_ancient_prev',
        routineId: 'wo_pull',
        date: '2026-04-20',
        complete: true,
        sets: { deadlift: [{ id: 's4', weight: '140', reps: '5', done: true }] }
      }),
      createTestLog({
        id: 'ex3_latest',
        routineId: 'wo_pull',
        date: '2026-08-18',
        complete: true,
        sets: { deadlift: [{ id: 's5', weight: '145', reps: '5', done: true }] }
      })
    ];

    // Exercise 1 is counted (sampleCount=1), exercise 2 (>28d) and exercise 3 (>90d gap) are excluded;
    // with only 1 qualifying pair (<3 minimum), score remains null until >=3 pairs exist.
    const indexInsufficient = buildFitnessIndex(logs, defsMap);
    const adherenceMock = {
      rate: 1.0,
      percent: 100,
      completedScheduled: 2,
      scheduledCoreWorkouts: 2,
      evaluatedScheduledWorkouts: 2,
      pendingScheduledWorkouts: 0,
      missedPastCoreDays: 0,
      scheduledRestDays: 0,
      bonusCompletedSessions: 0,
      isTodayPending: false
    };

    const perfInsufficient = calculatePerformanceScore({
      adherence: adherenceMock,
      index: indexInsufficient,
      now: testNow
    });
    expect(perfInsufficient.components.performanceVsPrevious.sampleCount).toBe(1);
    expect(perfInsufficient.components.performanceVsPrevious.available).toBe(false);
    expect(perfInsufficient.components.performanceVsPrevious.score).toBeNull();

    // Add 2 more valid weighted exercises (+5% within 28d and <=90d gap) -> reaches minPrevPairSamples = 3, still excluding squat & deadlift
    const richDefsMap = createExerciseDefinitionMap([
      ...definitions,
      makeTestExercise({ id: 'ohp', name: 'Overhead Press', primaryMuscles: ['front_delts'], equipment: ['barbell'] }),
      makeTestExercise({ id: 'row', name: 'Barbell Row', primaryMuscles: ['upper_back'], equipment: ['barbell'] })
    ]);
    const logsWithThreeValid = [
      ...logs,
      createTestLog({ id: 'ohp_prev', routineId: 'wo_push', date: '2026-08-08', complete: true, sets: { ohp: [{ id: 'o1', weight: '60', reps: '5', done: true }] } }),
      createTestLog({ id: 'ohp_latest', routineId: 'wo_push', date: '2026-08-18', complete: true, sets: { ohp: [{ id: 'o2', weight: '65', reps: '5', done: true }] } }),
      createTestLog({ id: 'row_prev', routineId: 'wo_pull', date: '2026-08-08', complete: true, sets: { row: [{ id: 'r1', weight: '80', reps: '5', done: true }] } }),
      createTestLog({ id: 'row_latest', routineId: 'wo_pull', date: '2026-08-18', complete: true, sets: { row: [{ id: 'r2', weight: '85', reps: '5', done: true }] } })
    ];
    const indexFull = buildFitnessIndex(logsWithThreeValid, richDefsMap);
    const perfFull = calculatePerformanceScore({
      adherence: adherenceMock,
      index: indexFull,
      now: testNow
    });

    expect(perfFull.components.performanceVsPrevious.sampleCount).toBe(3);
    expect(perfFull.components.performanceVsPrevious.available).toBe(true);
    expect(perfFull.components.performanceVsPrevious.score).toBeGreaterThan(70);
  });

  // 12. Regression test: median helper correctness
  it('correctly calculates median for odd, even, and empty arrays', () => {
    expect(median([])).toBe(0);
    expect(median([10])).toBe(10);
    expect(median([10, 20, 30])).toBe(20);
    expect(median([30, 10, 20])).toBe(20); // handles unsorted input
    expect(median([10, 20, 30, 40])).toBe(25); // even count: average of middle two
    expect(median([40, 10, 20, 30])).toBe(25);
  });

  // 13. Regression test: History monthly volume equals selectVolumeForRange
  it('canonical selectVolumeForRange accurately sums volume for a calendar month', () => {
    const logs: SessionLog[] = [
      createTestLog({
        id: 'l1',
        routineId: 'wo_push',
        date: '2026-08-05',
        complete: true,
        sets: { bench: [{ id: 's1', weight: '100', reps: '10', done: true }] } // 1000 kg
      }),
      createTestLog({
        id: 'l2',
        routineId: 'wo_legs',
        date: '2026-08-20',
        complete: true,
        sets: { squat: [{ id: 's2', weight: '150', reps: '10', done: true }] } // 1500 kg
      }),
      createTestLog({
        id: 'l3_next_month',
        routineId: 'wo_pull',
        date: '2026-09-01',
        complete: true,
        sets: { deadlift: [{ id: 's3', weight: '200', reps: '5', done: true }] } // 1000 kg
      })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const augustVolume = selectVolumeForRange(index, '2026-08-01', '2026-08-31');
    expect(augustVolume).toBe(2500);

    const septemberVolume = selectVolumeForRange(index, '2026-09-01', '2026-09-30');
    expect(septemberVolume).toBe(1000);
  });
});
