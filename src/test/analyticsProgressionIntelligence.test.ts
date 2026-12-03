import { describe, it, expect } from 'vitest';
import {
  buildFitnessIndex,
  selectRepBandPRs,
  selectNonExternalExerciseProgressions,
  selectMovementPatternBalance,
  evaluateWeeklySetTargets,
  selectWeeklyAnalyticsTrends,
  isValidWeeklySetTarget,
} from '../utils/fitnessDerivedSelectors';
import {
  selectLongitudinalBalanceAlerts,
  selectEvidenceProgressFindings,
  selectExerciseProgressionComparisons,
} from '../utils/trainingIntelligence';
import { computeSessionVolumeByLoadMode, calculateSessionPRs } from '../components/SessionView';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { ExerciseDefinition, SessionLog, Workout } from '../types/fitness';

describe('Analytics Progression Intelligence, Targets, Movement Patterns & Load Modes (Phases D1–D7)', () => {
  const defs: ExerciseDefinition[] = [
    {
      id: 'bench',
      name: 'Barbell Bench Press',
      target: 'Chest',
      equipment: 'Barbell',
      loadMode: 'external',
      movementPattern: 'horizontal_push',
    },
    {
      id: 'row',
      name: 'Barbell Row',
      target: 'Back',
      equipment: 'Barbell',
      loadMode: 'external',
      movementPattern: 'horizontal_pull',
    },
    {
      id: 'squat',
      name: 'Barbell Back Squat',
      target: 'Quads',
      equipment: 'Barbell',
      loadMode: 'external',
      movementPattern: 'squat',
    },
    {
      id: 'pullup_bw',
      name: 'Pull-Ups',
      target: 'Lats',
      equipment: 'Bodyweight',
      loadMode: 'bodyweight',
      movementPattern: 'vertical_pull',
    },
    {
      id: 'dip_added',
      name: 'Weighted Dips',
      target: 'Chest',
      equipment: 'Bodyweight',
      loadMode: 'added_load',
      movementPattern: 'vertical_push',
    },
    {
      id: 'assist_pullup',
      name: 'Assisted Pull-Up Machine',
      target: 'Lats',
      equipment: 'Machine',
      loadMode: 'assistance',
      movementPattern: 'vertical_pull',
    },
    {
      id: 'unclassified_move',
      name: 'Custom Farmer Conditioning',
      target: 'Core',
      equipment: 'Other',
      loadMode: 'external',
    },
  ];
  const defsMap = createExerciseDefinitionMap(defs);

  it('D1 & D2: tracks rep-band PRs (1-5/6-10/11-15/16-20) and non-external progressions without barbell tonnage/e1RM leakage', () => {
    const today = '2026-10-15';
    const logs: SessionLog[] = [
      {
        id: 'sess-1',
        workoutId: 'w1',
        date: '2026-10-01',
        complete: true,
        durationMinutes: 45,
        sets: {
          bench: [
            { id: 'b1', weight: '100', reps: '5', done: true },
            { id: 'b2', weight: '80', reps: '10', done: true },
            { id: 'b3', weight: '60', reps: '15', done: true },
            { id: 'b4', weight: '45', reps: '18', done: true },
            { id: 'b5', weight: '30', reps: '25', done: true }, // >20 excluded
          ],
          pullup_bw: [{ id: 'p1', weight: '', reps: '10', done: true }],
          dip_added: [{ id: 'd1', weight: '15', reps: '8', done: true }],
          assist_pullup: [{ id: 'a1', weight: '40', reps: '10', done: true }],
        },
      },
      {
        id: 'sess-2',
        workoutId: 'w1',
        date: '2026-10-12',
        complete: true,
        durationMinutes: 45,
        sets: {
          pullup_bw: [{ id: 'p2', weight: '', reps: '13', done: true }],
          dip_added: [{ id: 'd2', weight: '20', reps: '8', done: true }],
          assist_pullup: [{ id: 'a2', weight: '35', reps: '10', done: true }], // lower assistance at matched 10 reps = progress!
        },
      },
    ];

    const index = buildFitnessIndex(logs, defsMap, today);

    const repBands = selectRepBandPRs(index);
    expect(repBands).toHaveLength(1);
    expect(repBands[0].exerciseDefinitionId).toBe('bench');
    expect(repBands[0].bands['1-5']?.weight).toBe(100);
    expect(repBands[0].bands['6-10']?.weight).toBe(80);
    expect(repBands[0].bands['11-15']?.weight).toBe(60);
    expect(repBands[0].bands['16-20']?.weight).toBe(45);

    const nonExt = selectNonExternalExerciseProgressions(index, '30d', today);
    expect(nonExt).toHaveLength(3);

    const pullupProg = nonExt.find((e) => e.exerciseDefinitionId === 'pullup_bw')!;
    expect(pullupProg.improved).toBe(true);
    expect(pullupProg.progressDeltaLabel).toBe('+3 best reps');

    const dipProg = nonExt.find((e) => e.exerciseDefinitionId === 'dip_added')!;
    expect(dipProg.improved).toBe(true);
    expect(dipProg.progressDeltaLabel).toBe('+5kg added load');

    const assistProg = nonExt.find((e) => e.exerciseDefinitionId === 'assist_pullup')!;
    expect(assistProg.improved).toBe(true);
    expect(assistProg.progressDeltaLabel).toBe('-5kg assistance at 10 reps');

    // SessionView runtime volume & PR calculation respects explicit loadMode
    const sampleWorkout: Workout = {
      id: 'w1',
      name: 'Mixed',
      badge: 'Mix',
      type: 'custom',
      isCore: false,
      exercises: [
        { exerciseDefinitionId: 'bench', sets: 1, reps: '5' },
        { exerciseDefinitionId: 'dip_added', sets: 1, reps: '8' },
        { exerciseDefinitionId: 'assist_pullup', sets: 1, reps: '10' },
      ],
    };
    const runtimeSets = {
      bench: [{ id: 'rb', weight: '110', reps: '5', done: true }],
      dip_added: [{ id: 'rd', weight: '25', reps: '8', done: true }],
      assist_pullup: [{ id: 'ra', weight: '30', reps: '10', done: true }],
    };
    expect(computeSessionVolumeByLoadMode(sampleWorkout, runtimeSets, defs)).toBe(550);
    const runtimePRs = calculateSessionPRs({
      workout: sampleWorkout,
      sessionSets: runtimeSets,
      exerciseDefinitions: defs,
      getWeightPRForExercise: (id) => index.weightPRsMap.get(id) || null,
      getE1RMPRForExercise: (id) => index.e1RMPRsMap.get(id) || null,
    });
    expect(runtimePRs.map((p) => p.exerciseDefinitionId)).toEqual(['bench']);
  });

  it('D3: computes 10-pattern + unclassified balance and limits Push/Pull & Horizontal/Vertical strictly to upper-body sets', () => {
    const today = '2026-10-15';
    const logs: SessionLog[] = [
      {
        id: 'mp-1',
        workoutId: 'w1',
        date: '2026-10-10',
        complete: true,
        durationMinutes: 50,
        sets: {
          bench: [{ id: '1', weight: '100', reps: '5', done: true }], // 1 horizontal_push
          row: [{ id: '2', weight: '80', reps: '8', done: true }, { id: '3', weight: '80', reps: '8', done: true }], // 2 horizontal_pull
          pullup_bw: [{ id: '4', weight: '', reps: '10', done: true }], // 1 vertical_pull
          squat: [{ id: '5', weight: '120', reps: '5', done: true }, { id: '6', weight: '120', reps: '5', done: true }], // 2 squat (must NOT enter push/pull!)
          unclassified_move: [{ id: '7', weight: '40', reps: '10', done: true }], // 1 unclassified
        },
      },
    ];
    const index = buildFitnessIndex(logs, defsMap, today);
    const mp = selectMovementPatternBalance(index, '2026-10-01', today);

    expect(mp.totalEligibleSets).toBe(7);
    expect(mp.classifiedSets).toBe(6);
    expect(mp.unclassifiedSets).toBe(1);
    expect(mp.coveragePercent).toBe(85.7);
    expect(mp.pushPullSummary).toEqual({
      pushSets: 1,
      pullSets: 3,
      available: true,
      note: 'Upper-body classified sets only (horizontal + vertical push vs pull).',
    });
    expect(mp.horizontalVerticalSummary).toEqual({
      horizontalSets: 3,
      verticalSets: 1,
      available: true,
      note: 'Upper-body classified sets only (horizontal vs vertical planes).',
    });
  });

  it('D4, D6, D7 & C9: validates weekly set targets, triggers conservative longitudinal alerts and deduplicated evidence findings', () => {
    expect(isValidWeeklySetTarget({ min: 8, max: 12 })).toBe(true);
    expect(isValidWeeklySetTarget({ min: 14, max: 10 })).toBe(false);
    expect(isValidWeeklySetTarget({ min: -1, max: 10 })).toBe(false);
    expect(isValidWeeklySetTarget({ min: 1, max: 101 })).toBe(false);
    expect(isValidWeeklySetTarget({ min: 1.5, max: 5 })).toBe(false);

    // Evaluate across 4 complete Mon-Sun weeks (Sep 28..Oct 25) + 1 current partial week (Oct 26..28, today = Oct 28)
    const today = '2026-10-28';
    const logs: SessionLog[] = [
      // Prior 30d window benchmark (Sep 01..Sep 27) for exercise comparison
      {
        id: 'prior-1',
        workoutId: 'w1',
        date: '2026-09-20',
        complete: true,
        durationMinutes: 40,
        sets: {
          bench: [{ id: 'pb', weight: '90', reps: '5', done: true }],
          row: [{ id: 'pr', weight: '70', reps: '8', done: true }],
        },
      },
      // Week 1 (Sep 28-Oct 04): 1 Chest set (below target 4-8)
      {
        id: 'w1',
        workoutId: 'w1',
        date: '2026-09-30',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's1', weight: '95', reps: '5', done: true }] },
      },
      // Week 2 (Oct 05-11): 1 Chest set
      {
        id: 'w2',
        workoutId: 'w1',
        date: '2026-10-07',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's2', weight: '97.5', reps: '5', done: true }] },
      },
      // Week 3 (Oct 12-18): 1 Chest set
      {
        id: 'w3',
        workoutId: 'w1',
        date: '2026-10-14',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's3', weight: '100', reps: '5', done: true }] },
      },
      // Week 4 (Oct 19-25): 1 Squat set (100% lower-body WSE concentration shift!) & 0 Chest sets
      {
        id: 'w4',
        workoutId: 'w1',
        date: '2026-10-21',
        complete: true,
        durationMinutes: 45,
        sets: {
          squat: [{ id: 'sq4', weight: '130', reps: '5', done: true }],
          row: [{ id: 'rw4', weight: '80', reps: '8', done: true }],
        },
      },
      // Week 5 partial (Oct 26-Nov 01, today Oct 28): 0 Chest sets -> must remain 'in_progress'
    ];

    const index = buildFitnessIndex(logs, defsMap, today);
    const weeklyTrends = selectWeeklyAnalyticsTrends(index, '90d', today);
    const targetEvals = evaluateWeeklySetTargets(weeklyTrends, { Chest: { min: 4, max: 8 } });

    const partialEval = targetEvals.find((e) => e.category === 'Chest' && e.weekStartDate === '2026-10-26');
    expect(partialEval?.status).toBe('in_progress');

    const belowCompleteEvals = targetEvals.filter((e) => e.category === 'Chest' && e.status === 'below');
    expect(belowCompleteEvals.length).toBeGreaterThanOrEqual(3);

    const alerts = selectLongitudinalBalanceAlerts({
      weeklyTrends,
      targetEvaluations: targetEvals,
    });
    expect(alerts.some((a) => a.kind === 'target_below' && a.category === 'Chest')).toBe(true);
    expect(alerts.some((a) => a.kind === 'muscle_distribution_shift' && a.muscle === 'quads')).toBe(true);

    const exProg = selectExerciseProgressionComparisons(
      index,
      { start: '2026-09-29', end: today },
      { start: '2026-08-30', end: '2026-09-28' }
    );
    expect(exProg.find((p) => p.exerciseDefinitionId === 'bench')?.status).toBe('improving');
    expect(exProg.find((p) => p.exerciseDefinitionId === 'row')?.status).toBe('improving');

    const findings = selectEvidenceProgressFindings({
      timeRange: '30d',
      periodComparison: null,
      weeklyTrends,
      exerciseProgressions: exProg,
      longitudinalAlerts: alerts,
    });
    expect(findings.length).toBeGreaterThanOrEqual(2);
    expect(findings[0].type).toBe('strength_improvement');
    expect(findings.some((f) => f.type === 'balance_alert')).toBe(true);
  });
});
