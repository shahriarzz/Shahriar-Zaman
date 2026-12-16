import { describe, it, expect, beforeEach } from 'vitest';
import {
  buildFitnessIndex,
  selectRepBandPRs,
  selectNonExternalExerciseProgressions,
  selectMovementPatternBalance,
  selectWeeklyAnalyticsTrends,
} from '../utils/fitnessDerivedSelectors';
import {
  selectLongitudinalBalanceAlerts,
  selectEvidenceProgressFindings,
  selectExerciseProgressionComparisons,
  selectUnifiedPerformanceInsights,
} from '../utils/trainingIntelligence';
import { computeSessionVolumeByLoadMode, calculateSessionPRs } from '../components/SessionView';
import {
  applyBuiltInExerciseDefaults,
  backfillBuiltInExerciseDefinitions,
  createExerciseDefinitionMap,
  resolveMovementPattern,
} from '../utils/exerciseResolver';
import { loadInitialFitnessData, readCanonicalSnapshotEnvelope } from '../utils/fitnessMigration';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { ExerciseDefinition, LegacyWorkout, Routine, SessionLog } from '../types/fitness';
import {
  makeTestExercise,
  makeTestRoutine,
  makeTestRoutineExercise,
  makeTestSessionLog,
} from './testFixtures';

describe('Analytics Progression Intelligence, Movement Patterns, Backfill & Load Modes', () => {
  const defs: ExerciseDefinition[] = [
    makeTestExercise({
      id: 'bench',
      name: 'Barbell Bench Press',
      target: 'Chest',
      primaryMuscles: ['chest'],
      equipment: ['barbell'],
      loadMode: 'external',
      movementPattern: 'horizontal_push',
    }),
    makeTestExercise({
      id: 'row',
      name: 'Barbell Row',
      target: 'Back',
      primaryMuscles: ['upper_back'],
      equipment: ['barbell'],
      loadMode: 'external',
      movementPattern: 'horizontal_pull',
    }),
    makeTestExercise({
      id: 'squat',
      name: 'Barbell Back Squat',
      target: 'Quads',
      primaryMuscles: ['quads'],
      equipment: ['barbell'],
      loadMode: 'external',
      movementPattern: 'squat',
    }),
    makeTestExercise({
      id: 'pullup_bw',
      name: 'Pull-Ups',
      target: 'Lats',
      primaryMuscles: ['lats'],
      equipment: ['bodyweight'],
      loadMode: 'bodyweight',
      movementPattern: 'vertical_pull',
    }),
    makeTestExercise({
      id: 'dip_added',
      name: 'Weighted Dips',
      target: 'Chest',
      primaryMuscles: ['chest'],
      equipment: ['bodyweight'],
      loadMode: 'added_load',
      movementPattern: 'vertical_push',
    }),
    makeTestExercise({
      id: 'assist_pullup',
      name: 'Assisted Pull-Up Machine',
      target: 'Lats',
      primaryMuscles: ['lats'],
      equipment: ['machine'],
      loadMode: 'assistance',
      movementPattern: 'vertical_pull',
    }),
    makeTestExercise({
      id: 'unclassified_move',
      name: 'Custom Farmer Conditioning',
      target: 'Core',
      primaryMuscles: ['core'],
      equipment: ['other'],
      loadMode: 'external',
    }),
  ];
  const defsMap = createExerciseDefinitionMap(defs);

  beforeEach(() => {
    window.localStorage.clear();
  });

  it('D1 & D2: tracks rep-band PRs (1-5/6-10/11-15/16-20) and non-external progressions with rep-aware added_load evaluation', () => {
    const today = '2026-10-15';
    const logs: SessionLog[] = [
      makeTestSessionLog({
        id: 'sess-1',
        routineId: 'w1',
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
      }),
      makeTestSessionLog({
        id: 'sess-2',
        routineId: 'w1',
        date: '2026-10-12',
        complete: true,
        durationMinutes: 45,
        sets: {
          pullup_bw: [{ id: 'p2', weight: '', reps: '13', done: true }],
          dip_added: [{ id: 'd2', weight: '20', reps: '8', done: true }],
          assist_pullup: [{ id: 'a2', weight: '35', reps: '10', done: true }], // lower assistance at matched 10 reps = progress!
        },
      }),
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
    expect(dipProg.progressDeltaLabel).toBe('+5kg added at 8 reps');

    const assistProg = nonExt.find((e) => e.exerciseDefinitionId === 'assist_pullup')!;
    expect(assistProg.improved).toBe(true);
    expect(assistProg.progressDeltaLabel).toBe('-5kg assistance at 10 reps');

    // Rep-aware added_load tradeoff: heavier added weight with FEWER reps is NOT unconditionally improved
    const tradeoffLogs: SessionLog[] = [
      makeTestSessionLog({
        id: 't1',
        routineId: 'w1',
        date: '2026-10-01',
        complete: true,
        durationMinutes: 30,
        sets: { dip_added: [{ id: 'td1', weight: '15', reps: '10', done: true }] },
      }),
      makeTestSessionLog({
        id: 't2',
        routineId: 'w1',
        date: '2026-10-12',
        complete: true,
        durationMinutes: 30,
        sets: { dip_added: [{ id: 'td2', weight: '20', reps: '5', done: true }] },
      }),
    ];
    const tradeoffIndex = buildFitnessIndex(tradeoffLogs, defsMap, today);
    const tradeoffProg = selectNonExternalExerciseProgressions(tradeoffIndex, '30d', today)
      .find((e) => e.exerciseDefinitionId === 'dip_added')!;
    expect(tradeoffProg.improved).toBeNull();
    expect(tradeoffProg.progressDeltaLabel).toBe('+5kg added (5 vs 10 reps)');

    // SessionView runtime volume & PR calculation respects explicit loadMode
    const sampleRoutine: Routine = makeTestRoutine({
      id: 'w1',
      name: 'Mixed',
      badge: 'Mix',
      type: 'custom',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 'assign_bench', exerciseDefinitionId: 'bench', order: 0, prescribedSets: 1, prescribedReps: '5' }),
        makeTestRoutineExercise({ id: 'assign_dip', exerciseDefinitionId: 'dip_added', order: 1, prescribedSets: 1, prescribedReps: '8' }),
        makeTestRoutineExercise({ id: 'assign_assist', exerciseDefinitionId: 'assist_pullup', order: 2, prescribedSets: 1, prescribedReps: '10' }),
      ],
    });
    const runtimeSets = {
      assign_bench: [{ id: 'rb', weight: '110', reps: '5', done: true }],
      assign_dip: [{ id: 'rd', weight: '25', reps: '8', done: true }],
      assign_assist: [{ id: 'ra', weight: '30', reps: '10', done: true }],
    };
    expect(computeSessionVolumeByLoadMode(sampleRoutine, runtimeSets, defs)).toBe(550);
    const runtimePRs = calculateSessionPRs({
      routine: sampleRoutine,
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
      makeTestSessionLog({
        id: 'mp-1',
        routineId: 'w1',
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
      }),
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

  it('D6, D7 & C9: triggers pattern alerts (without weekly targets) and produces deduplicated unified performance insights', () => {
    const today = '2026-10-28';
    const logs: SessionLog[] = [
      makeTestSessionLog({
        id: 'prior-1',
        routineId: 'w1',
        date: '2026-09-20',
        complete: true,
        durationMinutes: 40,
        sets: {
          bench: [{ id: 'pb', weight: '90', reps: '5', done: true }],
          row: [{ id: 'pr', weight: '70', reps: '8', done: true }],
        },
      }),
      makeTestSessionLog({
        id: 'w1',
        routineId: 'w1',
        date: '2026-09-30',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's1', weight: '95', reps: '5', done: true }] },
      }),
      makeTestSessionLog({
        id: 'w2',
        routineId: 'w1',
        date: '2026-10-07',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's2', weight: '97.5', reps: '5', done: true }] },
      }),
      makeTestSessionLog({
        id: 'w3',
        routineId: 'w1',
        date: '2026-10-14',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's3', weight: '100', reps: '5', done: true }] },
      }),
      makeTestSessionLog({
        id: 'w4',
        routineId: 'w1',
        date: '2026-10-21',
        complete: true,
        durationMinutes: 45,
        sets: {
          squat: [{ id: 'sq4', weight: '130', reps: '5', done: true }],
          row: [{ id: 'rw4', weight: '80', reps: '8', done: true }],
        },
      }),
    ];

    const index = buildFitnessIndex(logs, defsMap, today);
    const weeklyTrends = selectWeeklyAnalyticsTrends(index, '90d', today);
    const alerts = selectLongitudinalBalanceAlerts({
      weeklyTrends,
      movementPatternBalance: selectMovementPatternBalance(index, '2026-09-29', today),
    });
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

    // Unified insights deduplicate alerts already surfaced inside evidenceFindings and map caution alerts to amber Review badge
    const unified = selectUnifiedPerformanceInsights({
      evidenceFindings: findings,
      longitudinalAlerts: [
        ...alerts,
        {
          id: 'caution-coverage-notice',
          kind: 'coverage_notice',
          severity: 'caution',
          title: 'Low movement-pattern coverage',
          summary: 'Several logged exercises are missing movement-pattern classification.',
          weeksObserved: 4,
          matchingWeeksCount: 4,
          coveragePercent: 55,
        },
      ],
    });
    const alertIds = unified.filter((i) => i.id.includes('wse-shift-quads'));
    expect(alertIds).toHaveLength(1);
    const cautionItem = unified.find((i) => i.id === 'caution-coverage-notice');
    expect(cautionItem?.badgeLabel).toBe('Review');
    expect(cautionItem?.badgeColor).toBe('amber');
  });

  it('backfills built-in exercise movementPattern & loadMode across all 6 cases and remains idempotent without overwriting logs/workouts/lifecycle markers', () => {
    const builtInE1 = INITIAL_EXERCISE_DEFINITIONS.find((d) => d.id === 'e1')!;
    const builtInE3 = INITIAL_EXERCISE_DEFINITIONS.find((d) => d.id === 'e3')!;
    const legacyDefs = [
      // 1. Unmodified built-in missing movementPattern & loadMode -> should backfill from canonical INITIAL_EXERCISE_DEFINITIONS
      { id: builtInE1.id, name: builtInE1.name, target: builtInE1.target, equipment: builtInE1.equipment },
      // 2. Renamed built-in -> must NOT inherit defaults for the original movement
      { id: 'e2', name: 'My Custom Overhead Press', target: 'Shoulders', equipment: 'Barbell' },
      // 3. Retargeted built-in (same ID/name, changed target) -> must NOT inherit defaults
      { id: builtInE3.id, name: builtInE3.name, target: 'Rear Delts Isolation', equipment: builtInE3.equipment },
      // 4. Valid explicit user override -> must NOT be overwritten
      { id: 'e7', name: 'Wide-Grip Pull-Ups', target: 'Lats', equipment: 'Bodyweight', loadMode: 'added_load', movementPattern: 'vertical_pull' },
      // 5. Brand new custom exercise -> stays unclassified unless explicitly assigned
      { id: 'cust_1', name: 'Sled Drag', target: 'Quads', equipment: 'Other' },
      // 5b. Custom exercise with explicit user-assigned pattern -> preserved
      { id: 'cust_2', name: 'Farmer Carry', target: 'Forearms', equipment: 'Dumbbell', movementPattern: 'carry', loadMode: 'external' },
    ] as unknown as ExerciseDefinition[];

    const backfilled = backfillBuiltInExerciseDefinitions(legacyDefs, INITIAL_EXERCISE_DEFINITIONS);
    expect(backfilled.changed).toBe(true);
    expect(backfilled.defs[0].movementPattern).toBe(builtInE1.movementPattern);
    expect(backfilled.defs[0].loadMode).toBe(builtInE1.loadMode);
    expect(backfilled.defs[1].movementPattern).toBeUndefined();
    expect(backfilled.defs[2].movementPattern).toBeUndefined();
    expect(backfilled.defs[3].loadMode).toBe('added_load');
    expect(backfilled.defs[4].movementPattern).toBeUndefined();
    expect(backfilled.defs[5].movementPattern).toBe('carry');

    // Resolver helper handles single definitions identically
    expect(resolveMovementPattern(legacyDefs[0])).toBe(builtInE1.movementPattern);
    expect(applyBuiltInExerciseDefaults(legacyDefs[1], INITIAL_EXERCISE_DEFINITIONS).def.movementPattern).toBeUndefined();
    expect(applyBuiltInExerciseDefaults(legacyDefs[2], INITIAL_EXERCISE_DEFINITIONS).def.movementPattern).toBeUndefined();
    expect(resolveMovementPattern(legacyDefs[4])).toBe('unclassified');

    // 6. End-to-end loadInitialFitnessData repeated calls are idempotent & preserve logs/routines/appState/lifecycle markers
    const preservedWorkout: LegacyWorkout = {
      id: 'w-custom-keep',
      name: 'Preserved Custom',
      badge: 'Keep',
      type: 'custom',
      isCore: false,
      exercises: [{ exerciseDefinitionId: 'e1', sets: 3, reps: '8' }],
    };
    const preservedLog = {
      id: 'log-keep-1',
      workoutId: 'w-custom-keep',
      date: '2026-10-05',
      complete: true,
      durationMinutes: 42,
      sets: { e1: [{ id: 's1', weight: '80', reps: '8', done: true }] },
    };
    window.localStorage.setItem('gl_database_snapshot', JSON.stringify({
      schemaVersion: 2,
      timestamp: Date.now(),
      lastReconciliationOperationId: 'op-keep-123',
      resetOrigin: true,
      data: {
        exerciseDefinitions: legacyDefs,
        workouts: [preservedWorkout],
        logs: { 'log-keep-1': preservedLog },
        appState: {
          cycleStart: '2026-10-01',
        },
      },
    }));

    const loadedFirst = loadInitialFitnessData();
    const loadedSecond = loadInitialFitnessData();
    expect(loadedFirst.defs).toEqual(loadedSecond.defs);
    expect(loadedFirst.defs.find((d) => d.id === 'e1')?.movementPattern).toBe(builtInE1.movementPattern);
    expect(loadedFirst.defs.find((d) => d.id === 'e2')?.movementPattern).toBeUndefined();
    expect(loadedFirst.defs.find((d) => d.id === builtInE3.id)?.movementPattern).toBeUndefined();
    expect(loadedFirst.routines).toHaveLength(1);
    expect(loadedFirst.routines[0].id).toBe('w-custom-keep');
    expect(loadedFirst.logs['log-keep-1']?.durationMinutes).toBe(42);
    expect(loadedFirst.appState.cycleStart).toBe('2026-10-01');
    const envelope = readCanonicalSnapshotEnvelope();
    expect(envelope.status).toBe('ok');
    if (envelope.status === 'ok') {
      expect(envelope.lastReconciliationOperationId).toBe('op-keep-123');
      expect(envelope.resetOrigin).toBe(true);
    }
  });

  it('computes movement-pattern coverage accurately for 0 sets, all-unclassified sets, and mixed sets', () => {
    const today = '2026-10-15';
    // Case 1: 0 eligible sets -> coveragePercent null
    const emptyMp = selectMovementPatternBalance(buildFitnessIndex([], defsMap, today), '2026-10-01', today);
    expect(emptyMp.totalEligibleSets).toBe(0);
    expect(emptyMp.classifiedSets).toBe(0);
    expect(emptyMp.unclassifiedSets).toBe(0);
    expect(emptyMp.coveragePercent).toBeNull();

    // Case 2: All unclassified sets -> coveragePercent 0, unclassifiedSets === totalEligibleSets
    const unclassLogs: SessionLog[] = [makeTestSessionLog({
      id: 'u-only',
      routineId: 'w1',
      date: '2026-10-10',
      complete: true,
      durationMinutes: 25,
      sets: {
        unclassified_move: [
          { id: 'u1', weight: '40', reps: '10', done: true },
          { id: 'u2', weight: '40', reps: '10', done: true },
        ],
      },
    })];
    const unclassMp = selectMovementPatternBalance(buildFitnessIndex(unclassLogs, defsMap, today), '2026-10-01', today);
    expect(unclassMp.totalEligibleSets).toBe(2);
    expect(unclassMp.classifiedSets).toBe(0);
    expect(unclassMp.unclassifiedSets).toBe(2);
    expect(unclassMp.coveragePercent).toBe(0);

    // Case 3: Mixed classified + unclassified -> invariant classifiedSets + unclassifiedSets === totalEligibleSets
    const mixedLogs: SessionLog[] = [makeTestSessionLog({
      id: 'mix',
      routineId: 'w1',
      date: '2026-10-10',
      complete: true,
      durationMinutes: 30,
      sets: {
        bench: [{ id: 'm1', weight: '100', reps: '5', done: true }],
        unclassified_move: [
          { id: 'm2', weight: '40', reps: '10', done: true },
          { id: 'm3', weight: '40', reps: '10', done: true },
          { id: 'm4', weight: '40', reps: '10', done: true },
        ],
      },
    })];
    const mixedMp = selectMovementPatternBalance(buildFitnessIndex(mixedLogs, defsMap, today), '2026-10-01', today);
    expect(mixedMp.totalEligibleSets).toBe(4);
    expect(mixedMp.classifiedSets).toBe(1);
    expect(mixedMp.unclassifiedSets).toBe(3);
    expect(mixedMp.classifiedSets + mixedMp.unclassifiedSets).toBe(mixedMp.totalEligibleSets);
    expect(mixedMp.coveragePercent).toBe(25);
  });
});
