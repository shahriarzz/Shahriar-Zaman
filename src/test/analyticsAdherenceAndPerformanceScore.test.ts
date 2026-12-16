import { describe, it, expect } from 'vitest';
import { ExerciseDefinition, Routine, SessionLog, TrainingProgram } from '../types/fitness';
import { buildFitnessIndex, selectTimeRangeAnalytics, computeConsecutiveDaysStreak } from '../utils/fitnessDerivedSelectors';
import {
  calculateAdherence,
  calculatePerformanceScore,
  calculateTrainingStreak
} from '../utils/trainingIntelligence';
import {
  makeTestExercise,
  makeTestProgram,
  makeTestRoutine,
  makeTestRoutineExercise,
  makeTestSessionLog,
} from './testFixtures';

function createTestLog(overrides: Partial<SessionLog> & { id: string; routineId: string; date: string }): SessionLog {
  return makeTestSessionLog({
    durationMinutes: 45,
    complete: true,
    sets: {},
    ...overrides,
  });
}

describe('Analytics Adherence, Performance Score Consistency & Canonical Streaks', () => {
  const defsMap = new Map<string, ExerciseDefinition>([
    ['bench', makeTestExercise({ id: 'bench', name: 'Bench Press', target: 'Chest', primaryMuscles: ['chest'], equipment: ['barbell'], loadMode: 'external' })],
    ['squat', makeTestExercise({ id: 'squat', name: 'Squat', target: 'Legs', primaryMuscles: ['quads'], equipment: ['barbell'], loadMode: 'external' })],
    ['pullup', makeTestExercise({ id: 'pullup', name: 'Pull-up', target: 'Back', primaryMuscles: ['lats'], equipment: ['bodyweight'], loadMode: 'bodyweight' })],
  ]);

  const routinesList: Routine[] = [
    makeTestRoutine({ id: 'wo_push_a', name: 'Push A', type: 'push', badge: 'Push A', exerciseAssignments: [makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'bench', prescribedSets: 3, prescribedReps: '10' })] }),
    makeTestRoutine({ id: 'wo_pull_a', name: 'Pull A', type: 'pull', badge: 'Pull A', exerciseAssignments: [makeTestRoutineExercise({ id: 'a2', exerciseDefinitionId: 'pullup', prescribedSets: 3, prescribedReps: '10' })] }),
    makeTestRoutine({ id: 'wo_hybrid_a', name: 'Hybrid A', type: 'hybrid', badge: 'Hybrid A', exerciseAssignments: [makeTestRoutineExercise({ id: 'a3', exerciseDefinitionId: 'squat', prescribedSets: 3, prescribedReps: '10' })] }),
    makeTestRoutine({ id: 'wo_recovery_1', name: 'Recovery', type: 'rest', badge: 'Recovery', exerciseAssignments: [] }),
    makeTestRoutine({ id: 'wo_push_b', name: 'Push B', type: 'push', badge: 'Push B', exerciseAssignments: [makeTestRoutineExercise({ id: 'a5', exerciseDefinitionId: 'bench', prescribedSets: 3, prescribedReps: '10' })] }),
    makeTestRoutine({ id: 'wo_pull_b', name: 'Pull B', type: 'pull', badge: 'Pull B', exerciseAssignments: [makeTestRoutineExercise({ id: 'a6', exerciseDefinitionId: 'pullup', prescribedSets: 3, prescribedReps: '10' })] }),
    makeTestRoutine({ id: 'wo_hybrid_b', name: 'Hybrid B', type: 'hybrid', badge: 'Hybrid B', exerciseAssignments: [makeTestRoutineExercise({ id: 'a7', exerciseDefinitionId: 'squat', prescribedSets: 3, prescribedReps: '10' })] }),
    makeTestRoutine({ id: 'wo_recovery_2', name: 'Recovery', type: 'rest', badge: 'Recovery', exerciseAssignments: [] }),
    makeTestRoutine({ id: 'wo_bonus_datenight', name: 'Date Night Mobility', type: 'date', badge: 'Bonus', exerciseAssignments: [] }),
  ];
  const routineMap = new Map<string, Routine>(routinesList.map((r) => [r.id, r]));

  const activeProgram: TrainingProgram = makeTestProgram({
    id: 'prog-adherence-test',
    routineIds: routinesList.map((r) => r.id),
    schedule: {
      mode: 'rotation',
      cycleLength: 8,
      anchorDate: '2026-08-01',
      progressionMode: 'carry_forward',
      slots: [
        { position: 1, kind: 'routine', routineId: 'wo_push_a' },
        { position: 2, kind: 'routine', routineId: 'wo_pull_a' },
        { position: 3, kind: 'routine', routineId: 'wo_hybrid_a' },
        { position: 4, kind: 'recovery', routineId: 'wo_recovery_1', label: 'Recovery' },
        { position: 5, kind: 'routine', routineId: 'wo_push_b' },
        { position: 6, kind: 'routine', routineId: 'wo_pull_b' },
        { position: 7, kind: 'routine', routineId: 'wo_hybrid_b' },
        { position: 8, kind: 'recovery', routineId: 'wo_recovery_2', label: 'Recovery' },
      ],
    },
  });
  const programOptions = { activeProgram, routines: routineMap };

  // Test 1: Bonus workouts never satisfy core adherence in selectTimeRangeAnalytics
  it('1. Bonus workouts never satisfy core adherence and rest days do not enter denominator', () => {
    const testNow = new Date(2026, 7, 3, 12, 0, 0); // 2026-08-03
    const logs: SessionLog[] = [
      createTestLog({
        id: 'log_bonus',
        routineId: 'wo_bonus_datenight',
        date: '2026-08-01',
        complete: true,
        sets: { bench: [{ id: 's1', weight: '50', reps: '10', done: true }] }
      }),
      createTestLog({
        id: 'log_pull_a',
        routineId: 'wo_pull_a',
        date: '2026-08-02',
        complete: true,
        sets: { pullup: [{ id: 's2', weight: '0', reps: '10', done: true }] }
      })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const analytics = selectTimeRangeAnalytics(
      index,
      routineMap,
      undefined,
      '7d',
      '2026-08-01',
      undefined,
      testNow,
      programOptions
    );

    // On 2026-08-01: Push A was missed (bonus completed does not satisfy core Push A)
    // On 2026-08-02: Pull A was completed
    // Evaluated scheduled core workouts = 2 past days (Aug 1 and Aug 2)
    expect(analytics.completedScheduledCore).toBe(1);
    expect(analytics.bonusCompletedSessions).toBe(1);
    expect(analytics.missedPastCoreDays).toBe(1);
    // Adherence must be 50% (1/2), not 100%
    expect(analytics.adherencePct).toBe(50);
  });

  // Test 2: Rest days never enter the adherence denominator
  it('2. Scheduled rest days (recovery days) are excluded from the adherence denominator', () => {
    const testNow = new Date(2026, 7, 5, 12, 0, 0);
    const logs: SessionLog[] = [
      createTestLog({ id: 'l1', routineId: 'wo_push_a', date: '2026-08-01', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '5', done: true }] } }),
      createTestLog({ id: 'l2', routineId: 'wo_pull_a', date: '2026-08-02', complete: true, sets: { pullup: [{ id: '2', weight: '0', reps: '5', done: true }] } }),
      createTestLog({ id: 'l3', routineId: 'wo_hybrid_a', date: '2026-08-03', complete: true, sets: { squat: [{ id: '3', weight: '120', reps: '5', done: true }] } })
      // Aug 4 is Day 4 Recovery: no log required!
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const analytics = selectTimeRangeAnalytics(
      index,
      routineMap,
      undefined,
      '7d',
      '2026-08-01',
      undefined,
      testNow,
      programOptions
    );

    expect(analytics.scheduledRestDays).toBe(1);
    expect(analytics.completedScheduledCore).toBe(3);
    // Evaluated scheduled workouts must be 3 (not 4)
    expect(analytics.adherencePct).toBe(100);
  });

  // Test 3: Today's pending workout is excluded from evaluated denominator
  it('3. Today pending scheduled core workout is excluded from evaluated adherence denominator', () => {
    const testNow = new Date(2026, 7, 2, 9, 0, 0);
    const logs: SessionLog[] = [
      createTestLog({ id: 'l1', routineId: 'wo_push_a', date: '2026-08-01', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '5', done: true }] } })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const analytics = selectTimeRangeAnalytics(
      index,
      routineMap,
      undefined,
      '7d',
      '2026-08-01',
      undefined,
      testNow,
      programOptions
    );

    expect(analytics.isTodayCorePending).toBe(true);
    expect(analytics.completedScheduledCore).toBe(1);
    // Only 1 past workout evaluated; adherence is 100% (not penalized for pending workout today)
    expect(analytics.adherencePct).toBe(100);
  });

  // Test 4: Prevent pre-cycle dates from fabricating scheduled adherence
  it('4. Dates before cycleStart must not generate scheduled core or missed obligations', () => {
    const testNow = new Date(2026, 7, 2, 12, 0, 0);
    const logs: SessionLog[] = [
      createTestLog({ id: 'old_1', routineId: 'wo_push_a', date: '2026-07-20', complete: true, sets: { bench: [{ id: 's1', weight: '90', reps: '5', done: true }] } }),
      createTestLog({ id: 'old_2', routineId: 'wo_pull_a', date: '2026-07-25', complete: true, sets: { pullup: [{ id: 's2', weight: '0', reps: '5', done: true }] } }),
      createTestLog({ id: 'l1', routineId: 'wo_push_a', date: '2026-08-01', complete: true, sets: { bench: [{ id: 's3', weight: '100', reps: '5', done: true }] } })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const analytics = selectTimeRangeAnalytics(
      index,
      routineMap,
      undefined,
      '30d',
      '2026-08-01',
      undefined,
      testNow,
      programOptions
    );

    // Historical sessions before cycleStart are treated as bonus/historical data, not missed core days!
    expect(analytics.missedPastCoreDays).toBe(0);
    expect(analytics.completedScheduledCore).toBe(1);
    expect(analytics.bonusCompletedSessions).toBe(2);
    expect(analytics.adherencePct).toBe(100);
  });

  // Test 5: Zero-volume elapsed week remains present in Performance Score volume consistency (not deleted)
  it('5. Zero-volume elapsed week remains present in Performance Score consistency', () => {
    const testNow = new Date(2026, 7, 28, 12, 0, 0); // 2026-08-28 (Friday; elapsed Mon-Sun weeks are Aug 03-09, Aug 10-16, Aug 17-23)

    const logs: SessionLog[] = [
      createTestLog({ id: 'w1', routineId: 'wo_push_a', date: '2026-08-05', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '10', done: true }, { id: '2', weight: '100', reps: '10', done: true }] } }),
      // Elapsed week 2 (Aug 10-16) has NO logs (0 kg external tonnage)
      createTestLog({ id: 'w3', routineId: 'wo_push_a', date: '2026-08-19', complete: true, sets: { bench: [{ id: '3', weight: '100', reps: '10', done: true }, { id: '4', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'w4', routineId: 'wo_push_a', date: '2026-08-26', complete: true, sets: { bench: [{ id: '5', weight: '100', reps: '10', done: true }, { id: '6', weight: '100', reps: '10', done: true }] } })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const adherence = calculateAdherence({
      index,
      activeProgram,
      routines: routineMap,
      now: testNow
    });

    const perf = calculatePerformanceScore({
      adherence,
      index,
      now: testNow
    });

    expect(perf.components.volumeConsistency.available).toBe(true);
    expect(perf.components.volumeConsistency.sampleCount).toBe(3);
    expect(perf.components.volumeConsistency.score).toBe(50);
    // Composite remains null because < 4 available components / < 0.85 base weight
    expect(perf.score).toBeNull();
    expect(perf.status).toBe('Unavailable');
    expect(perf.confidence).toBe('low');
  });

  // Test 6: Four weeks with one zero week -> composite & consistency decrease compared to all-active weeks
  it('6. Four weeks with one zero week decreases volume consistency and composite score appropriately', () => {
    const testNow = new Date(2026, 8, 1, 12, 0, 0); // 2026-09-01 (Tuesday -> 4 complete Mon-Sun weeks in Aug: Aug 03-09, 10-16, 17-23, 24-30)
    const richDefsMap = new Map<string, ExerciseDefinition>([
      ...Array.from(defsMap.entries()),
      ['row', makeTestExercise({ id: 'row', name: 'Barbell Row', target: 'Back', primaryMuscles: ['upper_back'], equipment: ['barbell'], loadMode: 'external' })]
    ]);

    const prevBaselineLog = createTestLog({
      id: 'prev_jul_20',
      routineId: 'wo_push_a',
      date: '2026-07-20',
      complete: true,
      sets: {
        bench: [{ id: 'p1', weight: '95', reps: '10', done: true }],
        squat: [{ id: 'p2', weight: '115', reps: '10', done: true }],
        row: [{ id: 'p3', weight: '75', reps: '10', done: true }]
      }
    });

    const makeFullSets = (prefix: string) => ({
      bench: [
        { id: `${prefix}_b1`, weight: '100', reps: '10', done: true },
        { id: `${prefix}_b2`, weight: '100', reps: '10', done: true }
      ],
      squat: [
        { id: `${prefix}_s1`, weight: '120', reps: '10', done: true }
      ],
      row: [
        { id: `${prefix}_r1`, weight: '80', reps: '10', done: true }
      ]
    });

    const logsConsistent: SessionLog[] = [
      prevBaselineLog,
      createTestLog({ id: 'a1', routineId: 'wo_push_a', date: '2026-08-05', complete: true, sets: makeFullSets('a1') }),
      createTestLog({ id: 'a2', routineId: 'wo_pull_a', date: '2026-08-12', complete: true, sets: makeFullSets('a2') }),
      createTestLog({ id: 'a3', routineId: 'wo_hybrid_a', date: '2026-08-19', complete: true, sets: makeFullSets('a3') }),
      createTestLog({ id: 'a4', routineId: 'wo_push_b', date: '2026-08-26', complete: true, sets: makeFullSets('a4') })
    ];

    const logsWithZeroWeek: SessionLog[] = [
      prevBaselineLog,
      createTestLog({ id: 'b1', routineId: 'wo_push_a', date: '2026-08-05', complete: true, sets: makeFullSets('b1') }),
      // Aug 10-16 missed (zero external volume week)
      createTestLog({ id: 'b3', routineId: 'wo_hybrid_a', date: '2026-08-19', complete: true, sets: makeFullSets('b3') }),
      createTestLog({ id: 'b4', routineId: 'wo_push_b', date: '2026-08-26', complete: true, sets: makeFullSets('b4') })
    ];

    const evalWindow = {
      currentRange: { start: '2026-08-05', end: '2026-09-01' },
      previousRange: { start: '2026-07-08', end: '2026-08-04' }
    };

    const indexConsistent = buildFitnessIndex(logsConsistent, richDefsMap, testNow);
    const indexWithZero = buildFitnessIndex(logsWithZeroWeek, richDefsMap, testNow);

    const adherenceConsistent = calculateAdherence({ index: indexConsistent, activeProgram, routines: routineMap, now: testNow });
    const adherenceWithZero = calculateAdherence({ index: indexWithZero, activeProgram, routines: routineMap, now: testNow });

    const strengthConsistent = {
      percentChange: 5,
      confidence: 'high' as const,
      comparableExercises: 3,
      currentValue: 133.3,
      previousValue: 126.7,
      exerciseBreakdown: []
    };

    const perfConsistent = calculatePerformanceScore({
      adherence: adherenceConsistent,
      strengthTrend: strengthConsistent,
      index: indexConsistent,
      now: testNow,
      evaluationWindow: evalWindow
    });
    const perfWithZero = calculatePerformanceScore({
      adherence: adherenceWithZero,
      strengthTrend: strengthConsistent,
      index: indexWithZero,
      now: testNow,
      evaluationWindow: evalWindow
    });

    expect(perfConsistent.score).not.toBeNull();
    expect(perfWithZero.score).not.toBeNull();
    expect(perfConsistent.confidence).not.toBe('low');
    expect(perfConsistent.components.volumeConsistency.score).toBe(90);
    expect(perfWithZero.components.volumeConsistency.score).toBe(50);
    expect(perfWithZero.primaryFactors).toContain('Inconsistent weekly volume regularity (zero-volume elapsed week detected)');
    expect(perfWithZero.score!).toBeLessThan(perfConsistent.score!);
  });

  // Test 7: Dashboard and Analytics Training Streak -> identical result
  it('7. Dashboard and Analytics Training Streak produce identical result', () => {
    const testNow = new Date(2026, 7, 5, 12, 0, 0); // Day 5
    const logs: SessionLog[] = [
      createTestLog({ id: 'l1', routineId: 'wo_push_a', date: '2026-08-01', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '5', done: true }] } }),
      createTestLog({ id: 'l2', routineId: 'wo_pull_a', date: '2026-08-02', complete: true, sets: { pullup: [{ id: '2', weight: '0', reps: '5', done: true }] } }),
      createTestLog({ id: 'l3', routineId: 'wo_hybrid_a', date: '2026-08-03', complete: true, sets: { squat: [{ id: '3', weight: '120', reps: '5', done: true }] } }),
      createTestLog({ id: 'l4', routineId: 'wo_push_b', date: '2026-08-05', complete: true, sets: { bench: [{ id: '4', weight: '105', reps: '5', done: true }] } })
    ];

    const index = buildFitnessIndex(logs, defsMap);

    // 1. Training Streak computed by intelligence selector (Dashboard consumption)
    const trainingStreak = calculateTrainingStreak({
      index,
      activeProgram,
      routines: routineMap,
      now: testNow
    });

    // 2. Training Streak returned by selectTimeRangeAnalytics (Analytics consumption)
    const analytics = selectTimeRangeAnalytics(
      index,
      routineMap,
      undefined,
      '30d',
      '2026-08-01',
      undefined,
      testNow,
      programOptions
    );

    // Both surfaces MUST agree identically on the training streak (4 scheduled workouts completed across Recovery Day 4)
    expect(analytics.currentStreak).toBe(trainingStreak.currentStreak);
    expect(analytics.longestStreak).toBe(trainingStreak.longestStreak);
    expect(analytics.currentStreak).toBe(4);

    // Meanwhile, the calendar days streak is exposed distinctly (Aug 4 was a rest day, so calendar streak is 1)
    expect(analytics.consecutiveDaysStreak).toBe(1);
    expect(computeConsecutiveDaysStreak(index.sortedLogsDescending, testNow)).toBe(1);
  });

  // Test 8: Insufficient calendar history returns volumeConsistency unavailable and null composite
  it('8. Insufficient calendar history returns volumeConsistency unavailable and composite Unavailable', () => {
    const testNow = new Date(2026, 7, 1, 12, 0, 0);
    const logs: SessionLog[] = [
      createTestLog({ id: 'l1', routineId: 'wo_push_a', date: '2026-08-01', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '5', done: true }] } })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const adherence = calculateAdherence({
      index,
      activeProgram,
      routines: routineMap,
      now: testNow
    });

    const perf = calculatePerformanceScore({
      adherence,
      index,
      now: testNow
    });

    expect(perf.components.volumeConsistency.available).toBe(false);
    expect(perf.components.volumeConsistency.score).toBeNull();
    expect(perf.score).toBeNull();
    expect(perf.status).toBe('Unavailable');
    expect(perf.unavailableReason).toBeTruthy();
  });

  // Test 9: Performance Score components declare evaluation windows and minimum sample metadata
  it('9. Performance Score components declare evaluation windows and minimum sample provenance', () => {
    const testNow = new Date(2026, 7, 28, 12, 0, 0);
    const logs: SessionLog[] = [
      createTestLog({ id: 'l1', routineId: 'wo_push_a', date: '2026-08-20', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '5', done: true }] } })
    ];

    const index = buildFitnessIndex(logs, defsMap);
    const adherence = calculateAdherence({ index, activeProgram, routines: routineMap, now: testNow });

    const perf = calculatePerformanceScore({
      adherence,
      index,
      now: testNow,
      evaluationWindow: {
        currentRange: { start: '2026-08-01', end: '2026-08-28' },
        previousRange: { start: '2026-07-04', end: '2026-07-31' }
      }
    });

    expect(perf.evaluationWindow).toBeDefined();
    expect(perf.evaluationWindow.currentRange.start).toBe('2026-08-01');
    expect(perf.evaluationWindow.currentRange.end).toBe('2026-08-28');

    expect(perf.components.adherence.windowType).toBe('current_window');
    expect(perf.components.adherence.minimumSampleCount).toBe(4);
    expect(perf.components.completion.minimumSampleCount).toBe(10);
    expect(perf.components.strengthProgression.windowType).toBe('previous_window');
    expect(perf.components.strengthProgression.minimumSampleCount).toBe(3);
    expect(perf.components.performanceVsPrevious.minimumSampleCount).toBe(3);
    expect(perf.components.volumeConsistency.minimumSampleCount).toBe(3);
    expect(perf.components.volumeConsistency.windowType).toBe('calendar_weeks');
  });

  // Test 10: No deload override + bodyweight-only week exclusion + partial week exclusion
  it('10. Evaluates objective volume regularity without deload override and excludes partial or bodyweight-only weeks', () => {
    const testNow = new Date(2026, 8, 1, 12, 0, 0); // 2026-09-01: 4 elapsed Mon-Sun weeks in Aug (Aug 03-09, 10-16, 17-23, 24-30), partial Sep 01 excluded
    const logs: SessionLog[] = [
      createTestLog({ id: 'w1', routineId: 'wo_push_a', date: '2026-08-05', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'w2', routineId: 'wo_pull_a', date: '2026-08-12', complete: true, sets: { bench: [{ id: '2', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'w3', routineId: 'wo_hybrid_a', date: '2026-08-19', complete: true, sets: { squat: [{ id: '3', weight: '100', reps: '10', done: true }] } }),
      // Drop to 35% of baseline week without any hardcoded deload override
      createTestLog({ id: 'w4', routineId: 'wo_push_b', date: '2026-08-26', complete: true, sets: { bench: [{ id: '4', weight: '35', reps: '10', done: true }] } })
    ];

    const index = buildFitnessIndex(logs, defsMap, testNow);
    const adherence = calculateAdherence({ index, activeProgram, routines: routineMap, now: testNow });

    const perf = calculatePerformanceScore({
      adherence,
      index,
      now: testNow,
      evaluationWindow: {
        currentRange: { start: '2026-08-03', end: '2026-09-01' },
        previousRange: { start: '2026-07-06', end: '2026-08-02' }
      }
    });

    // minV/maxV = 350/1000 = 0.35 < 0.5 -> objective score is 60 (no deload bump to 75)
    expect(perf.components.volumeConsistency.score).toBe(60);

    // Bodyweight-only completed week should be excluded from tonnage regularity rather than treated as 0kg
    const bwWeekLogs: SessionLog[] = [
      createTestLog({ id: 'bw1', routineId: 'wo_push_a', date: '2026-08-05', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'bw2', routineId: 'wo_pull_a', date: '2026-08-12', complete: true, sets: { pullup: [{ id: '2', weight: '', reps: '12', done: true }] } }),
      createTestLog({ id: 'bw3', routineId: 'wo_hybrid_a', date: '2026-08-19', complete: true, sets: { squat: [{ id: '3', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'bw4', routineId: 'wo_push_b', date: '2026-08-26', complete: true, sets: { bench: [{ id: '4', weight: '100', reps: '10', done: true }] } })
    ];
    const bwIndex = buildFitnessIndex(bwWeekLogs, defsMap, testNow);
    const bwAdherence = calculateAdherence({ index: bwIndex, activeProgram, routines: routineMap, now: testNow });
    const bwPerf = calculatePerformanceScore({
      adherence: bwAdherence,
      index: bwIndex,
      now: testNow,
      evaluationWindow: {
        currentRange: { start: '2026-08-03', end: '2026-09-01' },
        previousRange: { start: '2026-07-06', end: '2026-08-02' }
      }
    });
    expect(bwPerf.components.volumeConsistency.available).toBe(true);
    expect(bwPerf.components.volumeConsistency.sampleCount).toBe(3); // excludes bw2 week cleanly
    expect(bwPerf.components.volumeConsistency.score).toBe(90);

    // Default rolling 28D window from Sep 01 still evaluates the latest 4 elapsed Mon-Sun weeks (including Aug 03-09)
    const defaultWindowPerf = calculatePerformanceScore({
      adherence: bwAdherence,
      index: bwIndex,
      now: testNow
    });
    expect(defaultWindowPerf.components.volumeConsistency.sampleCount).toBe(3);
    expect(defaultWindowPerf.components.volumeConsistency.available).toBe(true);
    expect(defaultWindowPerf.components.volumeConsistency.score).toBe(90);
    expect(defaultWindowPerf.components.volumeConsistency.dateRange).toEqual({
      start: '2026-08-03',
      end: '2026-08-30'
    });
    expect(defaultWindowPerf.components.volumeConsistency.windowDescription).toContain('2026-08-03');
    expect(defaultWindowPerf.components.volumeConsistency.windowDescription).toContain('2026-08-30');
  });

  // Test 11: 7-weekday stability across Mon-Sun for default rolling 28D Performance Score
  it('11. Keeps Volume Consistency available across all 7 weekdays without rolling-28D start drift and exposes exact Mon-Sun range', () => {
    // 4 elapsed Mon-Sun calendar weeks: Aug 03-09, Aug 10-16, Aug 17-23, Aug 24-30
    // Evaluated across 7 consecutive weekdays in the following week (Mon Aug 31 .. Sun Sep 06)
    const logs: SessionLog[] = [
      createTestLog({ id: 'wk1', routineId: 'wo_push_a', date: '2026-08-05', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'wk2', routineId: 'wo_pull_a', date: '2026-08-12', complete: true, sets: { bench: [{ id: '2', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'wk3', routineId: 'wo_hybrid_a', date: '2026-08-19', complete: true, sets: { squat: [{ id: '3', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'wk4', routineId: 'wo_push_b', date: '2026-08-26', complete: true, sets: { bench: [{ id: '4', weight: '100', reps: '10', done: true }] } })
    ];

    const weekdays = [
      '2026-08-31', // Mon -> current incomplete week is Aug 31..Sep 06 -> latest 4 elapsed are Aug 03..Aug 30
      '2026-09-01', // Tue
      '2026-09-02', // Wed
      '2026-09-03', // Thu
      '2026-09-04', // Fri
      '2026-09-05', // Sat
      '2026-09-06'  // Sun -> still ends within Aug 31..Sep 06, so Aug 31 week is current incomplete & excluded!
    ];

    weekdays.forEach((dateStr) => {
      const [y, m, d] = dateStr.split('-').map(Number);
      const dayNow = new Date(y, m - 1, d, 12, 0, 0);
      // Include a log in the incomplete week (2026-08-31) to prove current partial week is always excluded even on Sunday
      const dayLogs: SessionLog[] = [
        ...logs,
        createTestLog({ id: 'partial-cur', routineId: 'wo_push_a', date: '2026-08-31', complete: true, sets: { bench: [{ id: 'p', weight: '200', reps: '10', done: true }] } })
      ];
      const idx = buildFitnessIndex(dayLogs, defsMap, dayNow);
      const adherence = calculateAdherence({ index: idx, activeProgram, routines: routineMap, now: dayNow });
      const perf = calculatePerformanceScore({ adherence, index: idx, now: dayNow });

      expect(perf.components.volumeConsistency.available, `Expected available on ${dateStr}`).toBe(true);
      expect(perf.components.volumeConsistency.sampleCount, `Expected 4 weeks on ${dateStr}`).toBe(4);
      expect(perf.components.volumeConsistency.score, `Expected score 90 on ${dateStr}`).toBe(90);
      expect(perf.components.volumeConsistency.dateRange).toEqual({
        start: '2026-08-03',
        end: '2026-08-30'
      });
      expect(perf.components.volumeConsistency.windowDescription).toContain('2026-08-03');
      expect(perf.components.volumeConsistency.windowDescription).toContain('2026-08-30');
    });
  });

  // Test 12: Volume Consistency zero-week distinction (no-session vs zero-external vs mixed-load)
  it('12. Distinguishes no-session zero-volume weeks, completed zero-external-tonnage weeks, and mixed-load weeks', () => {
    const testNow = new Date(2026, 8, 1, 12, 0, 0); // 2026-09-01 -> latest 4 elapsed Mon-Sun weeks: Aug 03-09, 10-16, 17-23, 24-30
    const evalWindow = {
      currentRange: { start: '2026-08-03', end: '2026-09-01' },
      previousRange: { start: '2026-07-06', end: '2026-08-02' }
    };

    // Case A: Elapsed week 2 (Aug 10-16) has NO completed sessions at all -> included as 0 kg (sampleCount=4, score=50)
    const noSessionLogs: SessionLog[] = [
      createTestLog({ id: 'a1', routineId: 'wo_push_a', date: '2026-08-05', complete: true, sets: { bench: [{ id: '1', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'a3', routineId: 'wo_hybrid_a', date: '2026-08-19', complete: true, sets: { squat: [{ id: '3', weight: '100', reps: '10', done: true }] } }),
      createTestLog({ id: 'a4', routineId: 'wo_push_b', date: '2026-08-26', complete: true, sets: { bench: [{ id: '4', weight: '100', reps: '10', done: true }] } })
    ];
    const noSessIdx = buildFitnessIndex(noSessionLogs, defsMap, testNow);
    const noSessAdh = calculateAdherence({ index: noSessIdx, activeProgram, routines: routineMap, now: testNow });
    const noSessPerf = calculatePerformanceScore({ adherence: noSessAdh, index: noSessIdx, now: testNow, evaluationWindow: evalWindow });
    expect(noSessPerf.components.volumeConsistency.sampleCount).toBe(4);
    expect(noSessPerf.components.volumeConsistency.score).toBe(50);
    expect(noSessPerf.components.volumeConsistency.windowType).toBe('calendar_weeks');

    // Case B: Elapsed week 2 has a completed session with zero external tonnage (e.g. bodyweight only) -> excluded cleanly (sampleCount=3, score=90)
    const zeroExtLogs: SessionLog[] = [
      ...noSessionLogs,
      createTestLog({ id: 'b2', routineId: 'wo_pull_a', date: '2026-08-12', complete: true, sets: { pullup: [{ id: '2', weight: '0', reps: '12', done: true }] } })
    ];
    const zeroExtIdx = buildFitnessIndex(zeroExtLogs, defsMap, testNow);
    const zeroExtAdh = calculateAdherence({ index: zeroExtIdx, activeProgram, routines: routineMap, now: testNow });
    const zeroExtPerf = calculatePerformanceScore({ adherence: zeroExtAdh, index: zeroExtIdx, now: testNow, evaluationWindow: evalWindow });
    expect(zeroExtPerf.components.volumeConsistency.sampleCount).toBe(3);
    expect(zeroExtPerf.components.volumeConsistency.score).toBe(90);

    // Case C: Elapsed week 2 mixes bodyweight sets AND external-load sets -> remains eligible (sampleCount=4)
    const mixedLogs: SessionLog[] = [
      ...noSessionLogs,
      createTestLog({
        id: 'm2',
        routineId: 'wo_pull_a',
        date: '2026-08-12',
        complete: true,
        sets: {
          pullup: [{ id: '2a', weight: '', reps: '10', done: true }],
          bench: [{ id: '2b', weight: '100', reps: '10', done: true }]
        }
      })
    ];
    const mixedIdx = buildFitnessIndex(mixedLogs, defsMap, testNow);
    const mixedAdh = calculateAdherence({ index: mixedIdx, activeProgram, routines: routineMap, now: testNow });
    const mixedPerf = calculatePerformanceScore({ adherence: mixedAdh, index: mixedIdx, now: testNow, evaluationWindow: evalWindow });
    expect(mixedPerf.components.volumeConsistency.sampleCount).toBe(4);
    expect(mixedPerf.components.volumeConsistency.score).toBe(90);
  });
});
