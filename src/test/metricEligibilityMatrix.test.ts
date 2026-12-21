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
  calculateTrainingStreak,
} from '../utils/trainingIntelligence';
import {
  compileMonthlySummaries,
  getAvailableMetricsForExercise,
  getDefaultMetricForExercise,
  selectExerciseDetailModel,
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

      // 6. History metric availability & detail model (skip archived-valid-snap where live def changed)
      if (tc.id !== 'archived-valid-snap') {
        const entry = index.exerciseIndex.get(tc.id)!;
        const cls = classifyExerciseCapability(entry.resolvedExercise, entry, TODAY);
        const metrics = getAvailableMetricsForExercise(cls, 'metric');
        const defaultMetric = getDefaultMetricForExercise(cls);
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

        if (tc.expectHistoryMetrics === 'external') {
          expect(metrics.map((m) => m.value)).toEqual(['e1rm', 'maxWeight', 'sessionVolume']);
          expect(defaultMetric).toBe('e1rm');
          expect(detail!.weightPR).not.toBeNull();
          expect(detail!.e1RMPR).not.toBeNull();
        } else if (tc.expectHistoryMetrics === 'added_load') {
          expect(metrics.map((m) => m.value)).toEqual(['bestSetReps', 'totalReps', 'maxAddedLoad']);
          expect(defaultMetric).toBe('bestSetReps');
          expect(detail!.weightPR).toBeNull();
          expect(detail!.e1RMPR).toBeNull();
        } else if (tc.expectHistoryMetrics === 'bodyweight') {
          expect(metrics.map((m) => m.value)).toEqual(['bestSetReps', 'totalReps']);
          expect(defaultMetric).toBe('bestSetReps');
          expect(detail!.weightPR).toBeNull();
          expect(detail!.e1RMPR).toBeNull();
        } else {
          expect(metrics).toEqual([]);
          expect(defaultMetric).toBeNull();
          expect(detail!.activeMetric).toBeNull();
          expect(detail!.activeMetricConfig).toBeNull();
          expect(detail!.chartPoints).toEqual([]);
          expect(detail!.weightPR).toBeNull();
          expect(detail!.e1RMPR).toBeNull();
        }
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
});
