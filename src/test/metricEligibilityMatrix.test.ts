import { describe, it, expect } from 'vitest';
import {
  ExerciseDefinition,
  ExerciseSnapshot,
  Routine,
  SessionLog,
} from '../types/fitness';
import {
  classifyExerciseCapability,
  createExerciseDefinitionMap,
  resolveExerciseMetricEligibility,
} from '../utils/exerciseResolver';
import {
  buildFitnessIndex,
  selectDefault1RMExerciseId,
  selectSessionExternalVolume,
  selectTimeRangeAnalytics,
} from '../utils/fitnessDerivedSelectors';
import {
  calculatePREvents,
  calculatePerformanceScore,
  calculateTrainingStreak,
  selectExerciseProgressionComparisons,
} from '../utils/trainingIntelligence';
import {
  compileMonthlySummaries,
  getAvailableMetricsForExercise,
  getDefaultMetricForExercise,
  selectExerciseDetailModel,
  selectHistoryExerciseListModel,
} from '../utils/historySelectors';
import { computeSessionVolumeByLoadMode } from '../utils/sessionSelectors';
import { countSessionSetRows } from '../utils/fitnessCalculations';
import { makeTestExercise, makeTestSessionLog } from './testFixtures';

const TODAY = '2026-06-15';

interface MatrixCase {
  id: string;
  label: string;
  definition?: ExerciseDefinition;
  snapshot?: ExerciseSnapshot;
  expectExternalStrength: boolean;
  expectHistoryMetrics: 'external' | 'added_load' | 'bodyweight' | 'none';
  expectedVolume: number;
  set: { weight: string; reps: string; done: true; durationSeconds?: number; distanceMeters?: number };
}

function buildMatrixCases(): MatrixCase[] {
  return [
    {
      id: 'ext-wr',
      label: 'external + weight_reps',
      definition: makeTestExercise({
        id: 'ext-wr',
        name: 'Barbell Bench Press',
        loadMode: 'external',
        trackingMode: 'weight_reps',
        equipment: ['barbell'],
        target: 'Chest',
      }),
      expectExternalStrength: true,
      expectHistoryMetrics: 'external',
      expectedVolume: 1000,
      set: { weight: '100', reps: '10', done: true },
    },
    {
      id: 'ext-dur',
      label: 'external + duration',
      definition: makeTestExercise({
        id: 'ext-dur',
        name: 'Weighted Plank Hold',
        loadMode: 'external',
        trackingMode: 'duration',
        equipment: ['plate'],
        target: 'Core',
      }),
      expectExternalStrength: false,
      expectHistoryMetrics: 'none',
      expectedVolume: 0,
      set: { weight: '20', reps: '1', durationSeconds: 60, done: true },
    },
    {
      id: 'ext-dist',
      label: 'external + distance',
      definition: makeTestExercise({
        id: 'ext-dist',
        name: 'Farmers Carry',
        loadMode: 'external',
        trackingMode: 'distance',
        equipment: ['dumbbell'],
        target: 'Core',
      }),
      expectExternalStrength: false,
      expectHistoryMetrics: 'none',
      expectedVolume: 0,
      set: { weight: '40', reps: '1', distanceMeters: 40, done: true },
    },
    {
      id: 'ext-reps',
      label: 'external + reps_only',
      definition: makeTestExercise({
        id: 'ext-reps',
        name: 'Medicine Ball Slam',
        loadMode: 'external',
        trackingMode: 'reps_only',
        equipment: ['other'],
        target: 'Core',
      }),
      expectExternalStrength: false,
      expectHistoryMetrics: 'bodyweight',
      expectedVolume: 0,
      set: { weight: '10', reps: '15', done: true },
    },
    {
      id: 'added-wr',
      label: 'added_load + weight_reps',
      definition: makeTestExercise({
        id: 'added-wr',
        name: 'Weighted Pull-Up',
        loadMode: 'added_load',
        trackingMode: 'weight_reps',
        equipment: ['bodyweight'],
        target: 'Lats',
      }),
      expectExternalStrength: false,
      expectHistoryMetrics: 'added_load',
      expectedVolume: 0,
      set: { weight: '20', reps: '8', done: true },
    },
    {
      id: 'bw-reps',
      label: 'bodyweight + reps_only',
      definition: makeTestExercise({
        id: 'bw-reps',
        name: 'Push-Up',
        loadMode: 'bodyweight',
        trackingMode: 'reps_only',
        equipment: ['bodyweight'],
        target: 'Chest',
      }),
      expectExternalStrength: false,
      expectHistoryMetrics: 'bodyweight',
      expectedVolume: 0,
      set: { weight: '0', reps: '20', done: true },
    },
    {
      id: 'unknown-no-snap',
      label: 'unknown exercise without snapshot',
      definition: undefined,
      expectExternalStrength: false,
      expectHistoryMetrics: 'none',
      expectedVolume: 0,
      set: { weight: '100', reps: '5', done: true },
    },
    {
      id: 'incomplete-snap',
      label: 'incomplete snapshot metadata',
      definition: undefined,
      snapshot: {
        routineExerciseId: 'incomplete-snap',
        exerciseDefinitionId: 'incomplete-snap',
        name: 'Legacy Archived Lift',
        loadMode: 'external',
        trackingMode: 'weight_reps',
        primaryMuscles: [],
        secondaryMuscles: [],
        equipment: [],
        metadataIncomplete: true,
      },
      expectExternalStrength: false,
      expectHistoryMetrics: 'none',
      expectedVolume: 0,
      set: { weight: '120', reps: '5', done: true },
    },
    {
      id: 'archived-valid-snap',
      label: 'valid archived snapshot after definition changed',
      definition: makeTestExercise({
        id: 'archived-valid-snap',
        name: 'Changed To Duration',
        loadMode: 'bodyweight',
        trackingMode: 'duration',
        equipment: ['bodyweight'],
        target: 'Core',
      }),
      snapshot: {
        routineExerciseId: 'archived-valid-snap',
        exerciseDefinitionId: 'archived-valid-snap',
        name: 'Archived Barbell Press',
        loadMode: 'external',
        trackingMode: 'weight_reps',
        primaryMuscles: ['chest'],
        secondaryMuscles: ['triceps'],
        equipment: ['barbell'],
        target: 'Chest',
      },
      expectExternalStrength: true,
      expectHistoryMetrics: 'external',
      expectedVolume: 800,
      set: { weight: '80', reps: '10', done: true },
    },
  ];
}

describe('Canonical Metric Eligibility Matrix & Cross-Surface Parity', () => {
  const matrix = buildMatrixCases();

  it.each(matrix)(
    'enforces identical eligibility across all selectors for $label',
    (tc) => {
      const defs = tc.definition ? [tc.definition] : [];
      const defsMap = createExerciseDefinitionMap(defs);
      const log: SessionLog = makeTestSessionLog({
        id: `log-${tc.id}`,
        routineId: 'r-test',
        date: '2026-06-10',
        complete: true,
        durationMinutes: 40,
        sets: {
          [tc.id]: [{ id: 's1', ...tc.set }],
        },
        ...(tc.snapshot ? { exerciseSnapshots: { [tc.id]: tc.snapshot } } : {}),
      });

      const index = buildFitnessIndex([log], defsMap, TODAY);
      const prEvents = calculatePREvents(index, TODAY);
      const routineMap = new Map<string, Routine>();

      // 1. Direct resolver
      const directElig = resolveExerciseMetricEligibility({
        snapshot: tc.snapshot ?? null,
        rawDef: tc.definition ?? null,
      });
      expect(directElig.supportsExternalTonnage).toBe(tc.expectExternalStrength);
      expect(directElig.supportsWeightPR).toBe(tc.expectExternalStrength);
      expect(directElig.supportsE1RM).toBe(tc.expectExternalStrength);
      expect(directElig.supportsRepBandPR).toBe(tc.expectExternalStrength);

      // 2. Session-level external volume (both selectors must agree)
      expect(selectSessionExternalVolume(log, index.exerciseMetaById)).toBe(tc.expectedVolume);
      expect(
        computeSessionVolumeByLoadMode(
          null,
          log.sets,
          defs,
          undefined,
          log.exerciseSnapshots
        )
      ).toBe(tc.expectedVolume);

      // 3. Index lifetime / date / range volume
      expect(index.lifetimeStats.totalVolume).toBe(tc.expectedVolume);
      expect(index.volumeByDate['2026-06-10'] ?? 0).toBe(tc.expectedVolume);

      // 4. PR events & e1RM history
      expect(prEvents.length > 0).toBe(tc.expectExternalStrength);
      expect((index.e1rmHistoryByExercise.get(tc.id)?.length ?? 0) > 0).toBe(tc.expectExternalStrength);
      expect(index.weightPRsMap.has(tc.id)).toBe(tc.expectExternalStrength);
      expect(index.e1RMPRsMap.has(tc.id)).toBe(tc.expectExternalStrength);
      expect(index.repBandPRsMap.has(tc.id)).toBe(tc.expectExternalStrength);

      // 5. Default 1RM selector
      const selection = selectDefault1RMExerciseId(index, []);
      if (tc.expectExternalStrength) {
        expect(selection.selectedId).toBe(tc.id);
        expect(selection.selectableExercises.map((e) => e.id)).toContain(tc.id);
      } else {
        expect(selection.selectedId).toBe('');
        expect(selection.selectableExercises).toEqual([]);
      }

      // 6. History metric availability & detail model (including archived-valid-snap where live def changed)
      const entry = index.exerciseIndex.get(tc.id)!;
      const cls = classifyExerciseCapability(entry.resolvedExercise, entry, TODAY);
      const liveMetrics = getAvailableMetricsForExercise(cls, 'metric');
      const liveDefaultMetric = getDefaultMetricForExercise(cls);
      const detail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: tc.id,
        range: 'all',
        routineMap,
        prEvents,
        todayStr: TODAY,
      });

      expect(detail).not.toBeNull();
      expect(detail!.allTimeHistoryRows.length).toBe(1);

      if (tc.id !== 'archived-valid-snap') {
        if (tc.expectHistoryMetrics === 'external') {
          expect(liveMetrics.map((m) => m.value)).toEqual(['e1rm', 'maxWeight', 'sessionVolume']);
          expect(liveDefaultMetric).toBe('e1rm');
        } else if (tc.expectHistoryMetrics === 'added_load') {
          expect(liveMetrics.map((m) => m.value)).toEqual(['bestSetReps', 'totalReps', 'maxAddedLoad']);
          expect(liveDefaultMetric).toBe('bestSetReps');
        } else if (tc.expectHistoryMetrics === 'bodyweight') {
          expect(liveMetrics.map((m) => m.value)).toEqual(['bestSetReps', 'totalReps']);
          expect(liveDefaultMetric).toBe('bestSetReps');
        } else {
          expect(liveMetrics).toEqual([]);
          expect(liveDefaultMetric).toBeNull();
        }
      }

      if (tc.expectHistoryMetrics === 'external') {
        expect(detail!.availableMetrics.map((m) => m.value)).toEqual(['e1rm', 'maxWeight', 'sessionVolume']);
        expect(detail!.activeMetric).toBe('e1rm');
        expect(detail!.weightPR).not.toBeNull();
        expect(detail!.e1RMPR).not.toBeNull();
      } else if (tc.expectHistoryMetrics === 'added_load') {
        expect(detail!.availableMetrics.map((m) => m.value)).toEqual(['bestSetReps', 'totalReps', 'maxAddedLoad']);
        expect(detail!.activeMetric).toBe('bestSetReps');
        expect(detail!.weightPR).toBeNull();
        expect(detail!.e1RMPR).toBeNull();
      } else if (tc.expectHistoryMetrics === 'bodyweight') {
        expect(detail!.availableMetrics.map((m) => m.value)).toEqual(['bestSetReps', 'totalReps']);
        expect(detail!.activeMetric).toBe('bestSetReps');
        expect(detail!.weightPR).toBeNull();
        expect(detail!.e1RMPR).toBeNull();
      } else {
        expect(detail!.availableMetrics).toEqual([]);
        expect(detail!.activeMetric).toBeNull();
        expect(detail!.activeMetricConfig).toBeNull();
        expect(detail!.chartPoints).toEqual([]);
        expect(detail!.weightPR).toBeNull();
        expect(detail!.e1RMPR).toBeNull();
      }
    }
  );

  it('maintains cross-surface parity for volume and set counts across Dashboard, Analytics, Calendar, and History', () => {
    const bench = makeTestExercise({
      id: 'bench',
      name: 'Barbell Bench Press',
      loadMode: 'external',
      trackingMode: 'weight_reps',
      equipment: ['barbell'],
      target: 'Chest',
    });
    const defsMap = createExerciseDefinitionMap([bench]);
    const logs: SessionLog[] = [
      makeTestSessionLog({
        id: 'log-1',
        routineId: 'push',
        date: '2026-06-10',
        complete: true,
        durationMinutes: 50,
        sets: {
          bench: [
            { id: 'w1', weight: '60', reps: '10', setType: 'warmup', done: true },
            { id: 's1', weight: '100', reps: '5', setType: 'working', done: true },
            { id: 's2', weight: '100', reps: '5', setType: 'working', done: true },
          ],
        },
      }),
      makeTestSessionLog({
        id: 'log-2',
        routineId: 'push',
        date: '2026-06-12',
        complete: true,
        durationMinutes: 45,
        sets: {
          bench: [
            { id: 's3', weight: '105', reps: '5', setType: 'working', done: true },
            { id: 's4', weight: '105', reps: '5', setType: 'working', done: true },
          ],
        },
      }),
    ];

    const index = buildFitnessIndex(logs, defsMap, TODAY);
    const prEvents = calculatePREvents(index, TODAY);
    const routineMap = new Map<string, Routine>();
    const expectedTotalVol = 100 * 5 * 2 + 105 * 5 * 2; // 2050kg (warm-up excluded)

    // Analytics time-range selector
    const analytics = selectTimeRangeAnalytics(
      index,
      routineMap,
      undefined,
      '30d',
      '2026-06-01',
      undefined,
      TODAY,
      { activeProgram: null }
    );
    expect(analytics.rangeVolume).toBe(expectedTotalVol);

    // Calendar date sum
    const calendarVolSum =
      (index.volumeByDate['2026-06-10'] ?? 0) + (index.volumeByDate['2026-06-12'] ?? 0);
    expect(calendarVolSum).toBe(expectedTotalVol);

    // History session sum & monthly summary (uses canonical getVolumeForRange)
    const historySessionSum = logs.reduce(
      (sum, l) => sum + selectSessionExternalVolume(l, index.exerciseMetaById),
      0
    );
    expect(historySessionSum).toBe(expectedTotalVol);

    const monthly = compileMonthlySummaries({
      sortedLogs: index.sortedLogsDescending,
      routineMap,
      exerciseMetaById: index.exerciseMetaById,
      prEvents,
      getVolumeForRange: (start, end) =>
        Object.entries(index.volumeByDate).reduce(
          (sum, [d, v]) => (d >= start && d <= end ? sum + v : sum),
          0
        ),
      todayStr: TODAY,
    });
    expect(monthly[0].totalVolume).toBe(expectedTotalVol);

    // Lifetime & set-row definition consistency (5 completed rows incl. 1 warm-up, 4 working sets)
    expect(index.lifetimeStats.totalVolume).toBe(expectedTotalVol);
    expect(index.lifetimeStats.totalSets).toBe(5);
    expect(index.lifetimeStats.totalWorkingSets).toBe(4);
    expect(countSessionSetRows(logs[0])).toEqual({
      completedSetRows: 3,
      completedWorkingSets: 2,
      eligibleSetRows: 3,
    });
  });

  it('marks scheduled streak unavailable when no active program exists', () => {
    const bench = makeTestExercise({
      id: 'bench',
      name: 'Barbell Bench Press',
      loadMode: 'external',
      trackingMode: 'weight_reps',
      equipment: ['barbell'],
      target: 'Chest',
    });
    const index = buildFitnessIndex(
      [
        makeTestSessionLog({
          id: 'log-1',
          routineId: 'push',
          date: '2026-06-10',
          complete: true,
          durationMinutes: 40,
          sets: { bench: [{ id: 's1', weight: '100', reps: '5', done: true }] },
        }),
      ],
      createExerciseDefinitionMap([bench]),
      TODAY
    );

    const streak = calculateTrainingStreak({
      index,
      activeProgram: null,
      now: TODAY,
    });
    expect(streak.isUnavailable).toBe(true);
    expect(streak.currentStreak).toBe(0);
    expect(streak.longestStreak).toBe(0);
  });

  describe('Mixed historical eligibility & same-log assignment isolation', () => {
    it.each([
      { label: 'duration', trackingMode: 'duration' as const, set: { weight: '999', reps: '10', durationSeconds: 90, done: true as const } },
      { label: 'distance', trackingMode: 'distance' as const, set: { weight: '999', reps: '10', distanceMeters: 400, done: true as const } },
    ])('isolates older valid external+weight_reps snapshot from newer $label snapshot', ({ trackingMode, set }) => {
      const exId = 'mixed-cardio';
      const liveDef = makeTestExercise({
        id: exId,
        name: 'Converted Carry',
        loadMode: 'bodyweight',
        trackingMode,
        equipment: ['bodyweight'],
        target: 'Core',
      });
      const olderLog = makeTestSessionLog({
        id: 'log-old',
        routineId: 'r1',
        date: '2026-06-05',
        complete: true,
        sets: { [exId]: [{ id: 's1', weight: '100', reps: '5', done: true }] },
        exerciseSnapshots: {
          [exId]: {
            routineExerciseId: exId,
            exerciseDefinitionId: exId,
            name: 'Converted Carry',
            target: 'Core',
            primaryMuscles: ['core'],
            secondaryMuscles: [],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
        },
      });
      const newerLog = makeTestSessionLog({
        id: 'log-new',
        routineId: 'r1',
        date: '2026-06-12',
        complete: true,
        sets: { [exId]: [{ id: 's2', ...set }] },
        exerciseSnapshots: {
          [exId]: {
            routineExerciseId: exId,
            exerciseDefinitionId: exId,
            name: 'Converted Carry',
            target: 'Core',
            primaryMuscles: ['core'],
            secondaryMuscles: [],
            equipment: ['bodyweight'],
            loadMode: 'bodyweight',
            trackingMode,
          },
        },
      });

      const index = buildFitnessIndex([olderLog, newerLog], createExerciseDefinitionMap([liveDef]), TODAY);
      const prEvents = calculatePREvents(index, TODAY);
      const detail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: exId,
        range: 'all',
        routineMap: new Map<string, Routine>(),
        prEvents,
        todayStr: TODAY,
      });

      expect(index.lifetimeStats.totalVolume).toBe(500);
      expect(index.volumeByDate['2026-06-05']).toBe(500);
      expect(index.volumeByDate['2026-06-12'] ?? 0).toBe(0);
      expect(detail).not.toBeNull();
      expect(detail!.allTimeHistoryRows).toHaveLength(2);
      expect(detail!.chartPoints).toHaveLength(1);
      expect(detail!.chartPoints[0].date).toBe('2026-06-05');
      expect(detail!.weightPR?.weight).toBe(100);
      expect(detail!.e1RMPR?.date).toBe('2026-06-05');

      const newerRow = detail!.allTimeHistoryRows.find((r) => r.date === '2026-06-12')!;
      expect(newerRow.volume).toBe(0);
      expect(newerRow.maxW).toBe(0);
      expect(newerRow.maxE1RM).toBe(0);
      expect(newerRow.hasPR).toBe(false);
    });

    it.each([
      { label: 'added_load', loadMode: 'added_load' as const, trackingMode: 'weight_reps' as const, expectedMetrics: ['bestSetReps', 'totalReps', 'maxAddedLoad'] },
      { label: 'bodyweight', loadMode: 'bodyweight' as const, trackingMode: 'reps_only' as const, expectedMetrics: ['bestSetReps', 'totalReps'] },
    ])('preserves older external+weight_reps e1RM while isolating newer $label rep metrics', ({ loadMode, trackingMode, expectedMetrics }) => {
      const exId = 'mixed-bw';
      const liveDef = makeTestExercise({
        id: exId,
        name: 'Converted Dip',
        loadMode,
        trackingMode,
        equipment: ['bodyweight'],
        target: 'Chest',
      });
      const olderLog = makeTestSessionLog({
        id: 'log-old',
        routineId: 'r1',
        date: '2026-06-05',
        complete: true,
        sets: { [exId]: [{ id: 's1', weight: '80', reps: '5', done: true }] },
        exerciseSnapshots: {
          [exId]: {
            routineExerciseId: exId,
            exerciseDefinitionId: exId,
            name: 'Converted Dip',
            target: 'Chest',
            primaryMuscles: ['chest'],
            secondaryMuscles: ['triceps'],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
        },
      });
      const newerLog = makeTestSessionLog({
        id: 'log-new',
        routineId: 'r1',
        date: '2026-06-12',
        complete: true,
        sets: { [exId]: [{ id: 's2', weight: loadMode === 'added_load' ? '20' : '', reps: '12', done: true }] },
        exerciseSnapshots: {
          [exId]: {
            routineExerciseId: exId,
            exerciseDefinitionId: exId,
            name: 'Converted Dip',
            target: 'Chest',
            primaryMuscles: ['chest'],
            secondaryMuscles: ['triceps'],
            equipment: ['bodyweight'],
            loadMode,
            trackingMode,
          },
        },
      });

      const index = buildFitnessIndex([olderLog, newerLog], createExerciseDefinitionMap([liveDef]), TODAY);
      const prEvents = calculatePREvents(index, TODAY);
      const detail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: exId,
        range: 'all',
        routineMap: new Map<string, Routine>(),
        prEvents,
        todayStr: TODAY,
        requestedMetric: 'e1rm',
      });

      expect(detail).not.toBeNull();
      expect(detail!.availableMetrics.map((m) => m.value)).toEqual(
        expect.arrayContaining(['e1rm', 'maxWeight', 'sessionVolume', ...expectedMetrics])
      );
      expect(detail!.activeMetric).toBe('e1rm');
      expect(detail!.chartPoints).toHaveLength(1);
      expect(detail!.chartPoints[0].date).toBe('2026-06-05');

      const repDetail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: exId,
        range: 'all',
        routineMap: new Map<string, Routine>(),
        prEvents,
        todayStr: TODAY,
        requestedMetric: 'bestSetReps',
      });
      expect(repDetail!.chartPoints).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ date: '2026-06-05', value: 5 }),
          expect.objectContaining({ date: '2026-06-12', value: 12 }),
        ])
      );
      expect(repDetail!.chartPoints).toHaveLength(2);
    });

    it('merges same-mode snapshot and definition assignments into one canonical session without flagging conflict', () => {
      const defId = 'prov-def';
      const liveDef = makeTestExercise({
        id: defId,
        name: 'Back Squat',
        loadMode: 'external',
        trackingMode: 'weight_reps',
        equipment: ['barbell'],
        target: 'Legs',
      });
      const log = makeTestSessionLog({
        id: 'log-prov',
        routineId: 'r1',
        date: '2026-06-10',
        complete: true,
        sets: {
          'assign-snap': [{ id: 's1', weight: '100', reps: '5', done: true }],
          [defId]: [{ id: 's2', weight: '120', reps: '3', done: true }],
        },
        exerciseSnapshots: {
          'assign-snap': {
            routineExerciseId: 'assign-snap',
            exerciseDefinitionId: defId,
            name: 'Back Squat',
            target: 'Legs',
            primaryMuscles: ['quads'],
            secondaryMuscles: [],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
        },
      });

      const index = buildFitnessIndex([log], createExerciseDefinitionMap([liveDef]), TODAY);
      const prEvents = calculatePREvents(index, TODAY);
      const entry = index.exerciseIndex.get(defId)!;

      expect(entry.sessions).toHaveLength(1);
      expect(entry.sessions[0].hasConflictingAssignmentEligibility).toBeUndefined();
      expect(entry.sessions[0].assignmentSegments).toHaveLength(2);
      expect(entry.sessions[0].assignmentSegments!.map((s) => s.metricSource).sort()).toEqual(['definition', 'snapshot']);
      expect(index.frequencyByExercise.find((f) => f.exerciseDefinitionId === defId)?.count).toBe(1);
      expect(index.lifetimeStats.totalVolume).toBe(100 * 5 + 120 * 3);
      expect(index.weightPRsMap.get(defId)?.weight).toBe(120);

      const detail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: defId,
        range: 'all',
        routineMap: new Map<string, Routine>(),
        prEvents,
        todayStr: TODAY,
      });
      expect(detail!.allTimeHistoryRows).toHaveLength(1);
      expect(detail!.chartPoints).toHaveLength(1);
      expect(detail!.chartPoints[0].pointKey).toBe('log-prov');
      expect(detail!.allTimeHistoryRows[0].hasConflictingAssignmentEligibility).toBeUndefined();
    });

    it('aggregates conflicting external and duration assignments into one canonical session using only eligible segments', () => {
      const defId = 'shared-def';
      const liveDef = makeTestExercise({
        id: defId,
        name: 'Shared Move',
        loadMode: 'external',
        trackingMode: 'weight_reps',
        equipment: ['barbell'],
        target: 'Legs',
      });
      const log = makeTestSessionLog({
        id: 'log-conflict',
        routineId: 'r1',
        date: '2026-06-10',
        complete: true,
        sets: {
          'assign-a': [{ id: 's1', weight: '100', reps: '5', done: true }],
          'assign-b': [{ id: 's2', weight: '500', reps: '10', durationSeconds: 60, done: true }],
        },
        exerciseSnapshots: {
          'assign-a': {
            routineExerciseId: 'assign-a',
            exerciseDefinitionId: defId,
            name: 'Shared Move',
            target: 'Legs',
            primaryMuscles: ['quads'],
            secondaryMuscles: [],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
          'assign-b': {
            routineExerciseId: 'assign-b',
            exerciseDefinitionId: defId,
            name: 'Shared Move',
            target: 'Legs',
            primaryMuscles: ['quads'],
            secondaryMuscles: [],
            equipment: ['bodyweight'],
            loadMode: 'bodyweight',
            trackingMode: 'duration',
          },
        },
      });

      const index = buildFitnessIndex([log], createExerciseDefinitionMap([liveDef]), TODAY);
      const prEvents = calculatePREvents(index, TODAY);
      const entry = index.exerciseIndex.get(defId)!;

      expect(entry.sessions).toHaveLength(1);
      expect(entry.sessions[0].hasConflictingAssignmentEligibility).toBe(true);
      expect(entry.sessions[0].assignmentSegments).toHaveLength(2);
      expect(index.frequencyByExercise.find((f) => f.exerciseDefinitionId === defId)?.count).toBe(1);
      expect(index.lifetimeStats.totalVolume).toBe(500);
      expect(index.weightPRsMap.get(defId)?.weight).toBe(100);
      expect(prEvents.filter((p) => p.isWeightPR)).toHaveLength(1);

      const detail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: defId,
        range: 'all',
        routineMap: new Map<string, Routine>(),
        prEvents,
        todayStr: TODAY,
      });
      expect(detail!.allTimeHistoryRows).toHaveLength(1);
      expect(detail!.chartPoints).toHaveLength(1);
      const row = detail!.allTimeHistoryRows[0];
      expect(row.hasConflictingAssignmentEligibility).toBe(true);
      expect(row.volume).toBe(500);
      expect(row.maxW).toBe(100);
      const durationSeg = row.assignmentSegments!.find((seg) => seg.trackingMode === 'duration')!;
      expect(durationSeg.volume).toBe(0);
      expect(durationSeg.maxW).toBe(0);
      expect(durationSeg.maxE1RM).toBe(0);
    });

    it('isolates external and added_load/bodyweight assignments inside a single log across every metric', () => {
      const defId = 'mixed-one-log';
      const liveDef = makeTestExercise({
        id: defId,
        name: 'Mixed Dip',
        loadMode: 'external',
        trackingMode: 'weight_reps',
        equipment: ['barbell'],
        target: 'Chest',
      });
      const log = makeTestSessionLog({
        id: 'log-mixed-modes',
        routineId: 'r1',
        date: '2026-06-10',
        complete: true,
        sets: {
          'assign-ext': [{ id: 's1', weight: '100', reps: '5', done: true }],
          'assign-added': [{ id: 's2', weight: '25', reps: '12', done: true }],
        },
        exerciseSnapshots: {
          'assign-ext': {
            routineExerciseId: 'assign-ext',
            exerciseDefinitionId: defId,
            name: 'Mixed Dip',
            target: 'Chest',
            primaryMuscles: ['chest'],
            secondaryMuscles: ['triceps'],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
          'assign-added': {
            routineExerciseId: 'assign-added',
            exerciseDefinitionId: defId,
            name: 'Mixed Dip',
            target: 'Chest',
            primaryMuscles: ['chest'],
            secondaryMuscles: ['triceps'],
            equipment: ['bodyweight'],
            loadMode: 'added_load',
            trackingMode: 'weight_reps',
          },
        },
      });

      const index = buildFitnessIndex([log], createExerciseDefinitionMap([liveDef]), TODAY);
      const prEvents = calculatePREvents(index, TODAY);
      const entry = index.exerciseIndex.get(defId)!;

      expect(entry.sessions).toHaveLength(1);
      expect(entry.sessions[0].hasConflictingAssignmentEligibility).toBe(true);
      expect(index.lifetimeStats.totalVolume).toBe(500);
      expect(index.weightPRsMap.get(defId)?.weight).toBe(100);

      const volDetail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: defId,
        range: 'all',
        requestedMetric: 'sessionVolume',
        routineMap: new Map<string, Routine>(),
        prEvents,
        todayStr: TODAY,
      });
      expect(volDetail!.allTimeHistoryRows).toHaveLength(1);
      expect(volDetail!.chartPoints).toHaveLength(1);
      expect(volDetail!.chartPoints[0].value).toBe(500);
      expect(volDetail!.weightPR?.weight).toBe(100);
      expect(volDetail!.e1RMPR?.weight).toBe(100);

      const addedDetail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: defId,
        range: 'all',
        requestedMetric: 'maxAddedLoad',
        routineMap: new Map<string, Routine>(),
        prEvents,
        todayStr: TODAY,
      });
      expect(addedDetail!.chartPoints).toHaveLength(1);
      expect(addedDetail!.chartPoints[0].value).toBe(25);
      expect(addedDetail!.bestAddedLoadPerformance?.weight).toBe(25);
      expect(addedDetail!.bestAddedLoadPerformance?.reps).toBe(12);

      const repDetail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: defId,
        range: 'all',
        requestedMetric: 'bestSetReps',
        routineMap: new Map<string, Routine>(),
        prEvents,
        todayStr: TODAY,
      });
      expect(repDetail!.chartPoints).toHaveLength(1);
      expect(repDetail!.chartPoints[0].value).toBe(12);
    });

    it('never counts two eligible assignments in one log as two sessions in Performance Score or progression comparisons', () => {
      const defId = 'bench-dup';
      const liveDef = makeTestExercise({
        id: defId,
        name: 'Barbell Bench Press',
        loadMode: 'external',
        trackingMode: 'weight_reps',
        equipment: ['barbell'],
        target: 'Chest',
      });
      const priorLog = makeTestSessionLog({
        id: 'log-prior',
        routineId: 'r1',
        date: '2026-05-10',
        complete: true,
        sets: {
          'assign-1': [{ id: 'p1', weight: '90', reps: '5', done: true }],
        },
        exerciseSnapshots: {
          'assign-1': {
            routineExerciseId: 'assign-1',
            exerciseDefinitionId: defId,
            name: 'Barbell Bench Press',
            target: 'Chest',
            primaryMuscles: ['chest'],
            secondaryMuscles: ['triceps'],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
        },
      });
      const currentLog = makeTestSessionLog({
        id: 'log-current-dup',
        routineId: 'r1',
        date: '2026-06-10',
        complete: true,
        sets: {
          'assign-1': [{ id: 'c1', weight: '100', reps: '5', done: true }],
          'assign-2': [{ id: 'c2', weight: '105', reps: '5', done: true }],
        },
        exerciseSnapshots: {
          'assign-1': {
            routineExerciseId: 'assign-1',
            exerciseDefinitionId: defId,
            name: 'Barbell Bench Press',
            target: 'Chest',
            primaryMuscles: ['chest'],
            secondaryMuscles: ['triceps'],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
          'assign-2': {
            routineExerciseId: 'assign-2',
            exerciseDefinitionId: defId,
            name: 'Barbell Bench Press',
            target: 'Chest',
            primaryMuscles: ['chest'],
            secondaryMuscles: ['triceps'],
            equipment: ['barbell'],
            loadMode: 'external',
            trackingMode: 'weight_reps',
          },
        },
      });

      const index = buildFitnessIndex([priorLog, currentLog], createExerciseDefinitionMap([liveDef]), TODAY);
      const comparisons = selectExerciseProgressionComparisons(
        index,
        { start: '2026-06-01', end: '2026-06-15' },
        { start: '2026-05-01', end: '2026-05-15' }
      );
      expect(comparisons).toHaveLength(1);
      expect(comparisons[0].currentSamples).toBe(1);
      expect(comparisons[0].previousSamples).toBe(1);

      // Single current log with two eligible assignments must NOT form a self-comparison pair in Performance Score
      const singleIndex = buildFitnessIndex([currentLog], createExerciseDefinitionMap([liveDef]), TODAY);
      const score = calculatePerformanceScore({
        adherence: {
          rate: 0,
          percent: 0,
          completedScheduled: 0,
          scheduledCoreWorkouts: 0,
          evaluatedScheduledWorkouts: 0,
          pendingScheduledWorkouts: 0,
          missedPastCoreDays: 0,
          scheduledRestDays: 0,
          bonusCompletedSessions: 1,
          isTodayPending: false,
        },
        index: singleIndex,
        now: TODAY,
        evaluationWindow: {
          currentRange: { start: '2026-06-01', end: '2026-06-15' },
          previousRange: { start: '2026-05-17', end: '2026-05-31' },
        },
      });
      expect(score.components.performanceVsPrevious.sampleCount).toBe(0);
    });

    it.each([
      { label: 'duration', loadMode: 'bodyweight' as const, trackingMode: 'duration' as const, set: { weight: '', reps: '', durationSeconds: 90, done: true as const } },
      { label: 'assistance', loadMode: 'assistance' as const, trackingMode: 'weight_reps' as const, set: { weight: '30', reps: '8', done: true as const } },
    ])('never infers $label configuration from a changed live definition for explicitly unknown historical snapshots', ({ loadMode, trackingMode, set }) => {
      const defId = 'unknown-then-changed';
      const liveDef = makeTestExercise({
        id: defId,
        name: 'Changed Move',
        loadMode,
        trackingMode,
        equipment: ['bodyweight'],
        target: 'Back',
      });
      const legacyLog = makeTestSessionLog({
        id: 'log-unknown-snap',
        routineId: 'r1',
        date: '2026-06-08',
        complete: true,
        sets: { [defId]: [{ id: 's1', ...set }] },
        exerciseSnapshots: {
          [defId]: {
            routineExerciseId: defId,
            exerciseDefinitionId: defId,
            name: 'Legacy Unknown Move',
            primaryMuscles: [],
            secondaryMuscles: [],
            equipment: [],
            loadMode: 'external',
            trackingMode: 'weight_reps',
            metadataIncomplete: true,
          },
        },
      });

      const index = buildFitnessIndex([legacyLog], createExerciseDefinitionMap([liveDef]), TODAY);
      const prEvents = calculatePREvents(index, TODAY);

      const listModel = selectHistoryExerciseListModel({
        index,
        routineMap: new Map<string, Routine>(),
        filters: { search: '', muscle: 'all', workoutType: 'all', frequency: 'all', sort: 'recent' },
        todayStr: TODAY,
      });
      expect(listModel.items).toHaveLength(1);
      expect(listModel.items[0].latestPerformanceLabel).toBe('1 sets');

      const detail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: defId,
        range: 'all',
        routineMap: new Map<string, Routine>(),
        prEvents,
        todayStr: TODAY,
      });
      expect(detail).not.toBeNull();
      expect(detail!.availableMetrics).toEqual([]);
      expect(detail!.chartPoints).toEqual([]);
      const row = detail!.allTimeHistoryRows[0];
      expect(row.hasValidMetadata).toBe(false);
      expect(row.metricSource).toBe('unknown');
      expect(row.hasSessionMetadata).toBe(true);
      expect(row.trackingMode).toBeNull();
      expect(row.loadMode).toBeNull();
      expect(row.isWeightedEligible).toBe(false);
      expect(row.volume).toBe(0);
    });
  });
});
