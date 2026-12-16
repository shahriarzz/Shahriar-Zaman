import { describe, it, expect } from 'vitest';
import {
  classifyExerciseCapability,
  compileMonthlySummaries,
  formatWorkoutTypeLabel,
  getAvailableMetricsForExercise,
  getDefaultMetricForExercise,
  getSessionPREvents,
  partitionSessionPREvents,
  selectExerciseDetailModel,
  selectHistoryExerciseListModel,
} from '../utils/historySelectors';
import { ExerciseDefinition, Routine, SessionLog } from '../types/fitness';
import { buildFitnessIndex } from '../utils/fitnessDerivedSelectors';
import { calculatePREvents, PREvent } from '../utils/trainingIntelligence';
import { makeTestExercise, makeTestRoutine, makeTestSessionLog } from './testFixtures';

const makeRoutine = (overrides: Partial<Routine> & { id: string }): Routine =>
  makeTestRoutine({
    name: 'Routine',
    badge: 'ROUT',
    type: 'push',
    ...overrides,
  });

const makeExercise = (overrides: Partial<ExerciseDefinition> & { id: string; name: string }): ExerciseDefinition =>
  makeTestExercise(overrides);

describe('historySelectors — Pure History & Exercise Progression Logic', () => {
  describe('compileMonthlySummaries', () => {
    it('excludes future dates and incomplete sessions while attributing unresolved workouts explicitly', () => {
      const today = '2026-10-15';
      const routines = new Map<string, Routine>([
        ['push-a', makeRoutine({ id: 'push-a', name: 'Push A', type: 'push' })],
      ]);

      const bench = makeExercise({ id: 'e1', name: 'Barbell Bench Press', target: 'Chest', equipment: ['barbell'] });
      const exerciseMetaById = buildFitnessIndex({}, new Map([[bench.id, bench]])).exerciseMetaById;

      const logs: SessionLog[] = [
        // Eligible completed known routine
        makeTestSessionLog({
          id: 'log-1',
          routineId: 'push-a',
          date: '2026-10-10',
          complete: true,
          durationMinutes: 45,
          sets: {
            [bench.id]: [{ id: 's1', weight: '100', reps: '5', done: true }],
          },
        }),
        // Eligible completed unresolved/deleted routine
        makeTestSessionLog({
          id: 'log-unresolved',
          routineId: 'deleted-routine-id',
          routineSnapshot: { name: 'Archived / Removed Routine', type: 'custom' },
          date: '2026-10-12',
          complete: true,
          durationMinutes: 30,
          sets: {
            [bench.id]: [{ id: 's2', weight: '110', reps: '5', done: true }],
          },
        }),
        // Incomplete session in same month -> MUST be excluded
        makeTestSessionLog({
          id: 'log-incomplete',
          routineId: 'push-a',
          date: '2026-10-13',
          complete: false,
          durationMinutes: 60,
          sets: {
            [bench.id]: [{ id: 's3', weight: '300', reps: '5', done: true }],
          },
        }),
        // Future session -> MUST be excluded
        makeTestSessionLog({
          id: 'log-future',
          routineId: 'push-a',
          date: '2026-10-20',
          complete: true,
          durationMinutes: 50,
          sets: {
            [bench.id]: [{ id: 's4', weight: '400', reps: '5', done: true }],
          },
        }),
      ];

      const prEvents: PREvent[] = [
        {
          id: 'pr-1',
          logId: 'log-1',
          date: '2026-10-10',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e1',
          exerciseName: 'Barbell Bench Press',
          isWeightPR: true,
          isE1RMPR: true,
          weight: 100,
          reps: 5,
          e1rm: 116.7,
        },
        {
          id: 'pr-future',
          logId: 'log-future',
          date: '2026-10-20',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e1',
          exerciseName: 'Barbell Bench Press',
          isWeightPR: true,
          isE1RMPR: true,
          weight: 400,
          reps: 5,
          e1rm: 466.7,
        },
      ];

      const summaries = compileMonthlySummaries({
        sortedLogs: logs,
        routineMap: routines,
        exerciseMetaById,
        prEvents,
        getVolumeForRange: () => 1050,
        todayStr: today,
      });

      expect(summaries).toHaveLength(1);
      expect(summaries[0].monthKey).toBe('2026-10');
      expect(summaries[0].sessionsCount).toBe(2);
      expect(summaries[0].totalDuration).toBe(75);
      expect(summaries[0].totalVolume).toBe(1050);
      expect(summaries[0].prCount).toBe(1);
      expect(summaries[0].peakLifts.e1.weight).toBe(110);
      expect(summaries[0].workoutsByType).toEqual({
        push: 1,
        unresolved: 1,
      });
      expect(formatWorkoutTypeLabel('unresolved')).toBe('Unresolved / Custom');
    });
  });

  describe('partitionSessionPREvents & getSessionPREvents', () => {
    it('attributes PRs by exact logId across same-date sessions and restricts legacy date fallback to single-session dates', () => {
      const morning = makeTestSessionLog({
        id: 'log-morning',
        routineId: 'push-a',
        date: '2026-10-10',
        complete: true,
        durationMinutes: 40,
        sets: {},
      });
      const evening = makeTestSessionLog({
        id: 'log-evening',
        routineId: 'push-a',
        date: '2026-10-10',
        complete: true,
        durationMinutes: 45,
        sets: {},
      });
      const singleDay = makeTestSessionLog({
        id: 'log-single',
        routineId: 'pull-a',
        date: '2026-10-08',
        complete: true,
        durationMinutes: 40,
        sets: {},
      });
      const incomplete = makeTestSessionLog({
        id: 'log-incomplete',
        routineId: 'push-a',
        date: '2026-10-09',
        complete: false,
        durationMinutes: 10,
        sets: {},
      });

      const events: PREvent[] = [
        {
          id: 'pr-evening',
          logId: 'log-evening',
          date: '2026-10-10',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e1',
          exerciseName: 'Bench Press',
          isWeightPR: true,
          isE1RMPR: true,
          weight: 120,
          reps: 5,
          e1rm: 140,
        },
        // Ambiguous legacy event (no logId on multi-session date) -> must NOT match morning or evening
        {
          id: 'pr-ambig',
          date: '2026-10-10',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e2',
          exerciseName: 'Overhead Press',
          isWeightPR: true,
          isE1RMPR: false,
          weight: 70,
          reps: 5,
          e1rm: 81.7,
        },
        // Unambiguous legacy event on single-completed-session date -> matches log-single
        {
          id: 'pr-single',
          date: '2026-10-08',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e3',
          exerciseName: 'Barbell Row',
          isWeightPR: true,
          isE1RMPR: true,
          weight: 100,
          reps: 6,
          e1rm: 120,
        },
      ];

      const partitioned = partitionSessionPREvents(events, [morning, evening, singleDay, incomplete]);

      expect(getSessionPREvents(partitioned, morning)).toEqual([]);
      expect(getSessionPREvents(partitioned, evening)).toHaveLength(1);
      expect(getSessionPREvents(partitioned, evening)[0].logId).toBe('log-evening');
      expect(getSessionPREvents(partitioned, singleDay)).toHaveLength(1);
      expect(getSessionPREvents(partitioned, singleDay)[0].exerciseDefinitionId).toBe('e3');
      expect(getSessionPREvents(partitioned, incomplete)).toEqual([]);
    });

    it('preserves complementary exact Weight PR + legacy e1RM PR (and vice versa) while deduplicating overlapping PRs', () => {
      const logA = makeTestSessionLog({
        id: 'log-a',
        routineId: 'push-a',
        date: '2026-10-10',
        complete: true,
        durationMinutes: 40,
        sets: {},
      });
      const logB = makeTestSessionLog({
        id: 'log-b',
        routineId: 'pull-a',
        date: '2026-10-11',
        complete: true,
        durationMinutes: 45,
        sets: {},
      });

      const events: PREvent[] = [
        // Exact Weight PR + complementary legacy e1RM PR on log-a
        {
          id: 'exact-weight-a',
          logId: 'log-a',
          date: '2026-10-10',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e1',
          exerciseName: 'Bench Press',
          isWeightPR: true,
          isE1RMPR: false,
          weight: 120,
          reps: 1,
          e1rm: 120,
        },
        {
          id: 'legacy-e1rm-a',
          date: '2026-10-10',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e1',
          exerciseName: 'Bench Press',
          isWeightPR: false,
          isE1RMPR: true,
          weight: 100,
          reps: 10,
          e1rm: 133.3,
        },
        // Overlapping legacy Weight PR duplicate on log-a -> dropped
        {
          id: 'legacy-weight-dup-a',
          date: '2026-10-10',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e1',
          exerciseName: 'Bench Press',
          isWeightPR: true,
          isE1RMPR: false,
          weight: 120,
          reps: 1,
          e1rm: 120,
        },
        // Exact e1RM PR + complementary legacy Weight PR on log-b
        {
          id: 'exact-e1rm-b',
          logId: 'log-b',
          date: '2026-10-11',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e2',
          exerciseName: 'Barbell Row',
          isWeightPR: false,
          isE1RMPR: true,
          weight: 90,
          reps: 10,
          e1rm: 120,
        },
        {
          id: 'legacy-weight-b',
          date: '2026-10-11',
          monthKey: '2026-10',
          exerciseDefinitionId: 'e2',
          exerciseName: 'Barbell Row',
          isWeightPR: true,
          isE1RMPR: false,
          weight: 110,
          reps: 1,
          e1rm: 110,
        },
      ];

      const partitioned = partitionSessionPREvents(events, [logA, logB], '2026-10-15');
      const mergedA = getSessionPREvents(partitioned, logA);
      expect(mergedA.map((e) => e.id)).toEqual(['exact-weight-a', 'legacy-e1rm-a']);

      const mergedB = getSessionPREvents(partitioned, logB);
      expect(mergedB.map((e) => e.id)).toEqual(['exact-e1rm-b', 'legacy-weight-b']);
    });
  });

  describe('classifyExerciseCapability & metric gating', () => {
    it('never classifies externally loaded barbell lifts as bodyweight even when logged with 0 weight', () => {
      const benchMeta = {
        id: 'e1',
        name: 'Barbell Bench Press',
        target: 'Chest',
        category: 'Chest' as const,
        equipment: 'Barbell',
        tags: ['compound'],
        isMissing: false,
        isResolved: true,
      };
      const cls = classifyExerciseCapability(benchMeta);
      expect(cls.capability).toBe('weighted');
      expect(getDefaultMetricForExercise(cls)).toBe('e1rm');
      expect(getAvailableMetricsForExercise(cls).map((m) => m.value)).toEqual([
        'e1rm',
        'maxWeight',
        'sessionVolume',
      ]);
    });

    it('classifies pure bodyweight and assisted movements conservatively without fake e1RM or volume', () => {
      const bwPullup = makeExercise({
        id: 'bw-1',
        name: 'Pull-Ups',
        target: 'Lats',
        equipment: ['bodyweight'],
        loadMode: 'bodyweight',
      });
      const assistedDip = makeExercise({
        id: 'as-1',
        name: 'Assisted Dip Machine',
        target: 'Chest',
        equipment: ['machine'],
        loadMode: 'assistance',
      });
      const weightedPullup = makeExercise({
        id: 'wp-1',
        name: 'Weighted Pull-Up',
        target: 'Lats',
        equipment: ['bodyweight'],
        loadMode: 'added_load',
      });

      const logs: Record<string, SessionLog> = {
        l1: makeTestSessionLog({
          id: 'l1',
          routineId: 'pull-a',
          date: '2026-10-10',
          complete: true,
          durationMinutes: 45,
          sets: {
            'bw-1': [{ id: 's1', weight: '', reps: '12', done: true }],
            'as-1': [{ id: 's2', weight: '25', reps: '10', done: true }],
            'wp-1': [{ id: 's3', weight: '15', reps: '8', done: true }],
          },
        }),
      };
      const defsMap = new Map<string, ExerciseDefinition>([
        [bwPullup.id, bwPullup],
        [assistedDip.id, assistedDip],
        [weightedPullup.id, weightedPullup],
      ]);

      const index = buildFitnessIndex(logs, defsMap, '2026-10-15');

      const bwClass = classifyExerciseCapability(
        index.exerciseIndex.get('bw-1')!.resolvedExercise,
        index.exerciseIndex.get('bw-1')!
      );
      expect(bwClass.capability).toBe('bodyweight_assisted');
      expect(bwClass.isBodyweight).toBe(true);
      expect(bwClass.hasMeaningfulAddedLoad).toBe(false);
      expect(getAvailableMetricsForExercise(bwClass).map((m) => m.value)).toEqual([
        'bestSetReps',
        'totalReps',
      ]);

      const assistedClass = classifyExerciseCapability(
        index.exerciseIndex.get('as-1')!.resolvedExercise,
        index.exerciseIndex.get('as-1')!
      );
      expect(assistedClass.capability).toBe('bodyweight_assisted');
      expect(assistedClass.isAssisted).toBe(true);
      expect(assistedClass.hasMeaningfulAddedLoad).toBe(false);
      expect(getAvailableMetricsForExercise(assistedClass).map((m) => m.value)).toEqual([
        'bestSetReps',
        'totalReps',
      ]);

      const weightedPullupClass = classifyExerciseCapability(
        index.exerciseIndex.get('wp-1')!.resolvedExercise,
        index.exerciseIndex.get('wp-1')!
      );
      expect(weightedPullupClass.capability).toBe('bodyweight_assisted');
      expect(weightedPullupClass.isBodyweight).toBe(true);
      expect(weightedPullupClass.isAssisted).toBe(false);
      expect(weightedPullupClass.hasMeaningfulAddedLoad).toBe(true);
      expect(getDefaultMetricForExercise(weightedPullupClass)).toBe('bestSetReps');
      expect(getAvailableMetricsForExercise(weightedPullupClass).map((m) => m.value)).toEqual([
        'bestSetReps',
        'totalReps',
        'maxAddedLoad',
      ]);
    });

    it('honors explicit ExerciseDefinition.loadMode over legacy name heuristics', () => {
      const explicitExternal = classifyExerciseCapability({
        name: 'Custom Push-Up Machine',
        equipment: 'Bodyweight',
        tags: [],
        loadMode: 'external',
      });
      expect(explicitExternal.loadMode).toBe('external');
      expect(explicitExternal.capability).toBe('weighted');
      expect(explicitExternal.isExplicitMode).toBe(true);

      const explicitAssistance = classifyExerciseCapability({
        name: 'Custom Lever Dip',
        equipment: 'Machine',
        tags: [],
        loadMode: 'assistance',
      });
      expect(explicitAssistance.loadMode).toBe('assistance');
      expect(explicitAssistance.isAssisted).toBe(true);
      expect(explicitAssistance.isExplicitMode).toBe(true);

      const explicitAdded = classifyExerciseCapability(
        {
          name: 'Custom Ring Dip',
          equipment: 'Bodyweight',
          tags: [],
          loadMode: 'added_load',
        },
        {
          sessions: [{ date: '2026-10-10', doneSetsCount: 1, sets: [{ id: 's1', weight: '15', reps: '8', done: true }] }],
        },
        '2026-10-15'
      );
      expect(explicitAdded.loadMode).toBe('added_load');
      expect(explicitAdded.hasMeaningfulAddedLoad).toBe(true);
    });
  });

  describe('selectHistoryExerciseListModel & selectExerciseDetailModel', () => {
    const today = '2026-10-15';
    const bench = makeExercise({ id: 'bench', name: 'Barbell Bench Press', target: 'Chest', primaryMuscles: ['chest'], equipment: ['barbell'] });
    const row = makeExercise({ id: 'row', name: 'Chest-Supported Row', target: 'Back', primaryMuscles: ['upper_back'], equipment: ['machine'] });
    const pullup = makeExercise({ id: 'pullup', name: 'Pull-Ups', target: 'Lats', primaryMuscles: ['lats'], equipment: ['bodyweight'], loadMode: 'bodyweight' });
    const skippedOnly = makeExercise({ id: 'skipped', name: 'Cable Fly', target: 'Chest', primaryMuscles: ['chest'], equipment: ['cable'] });

    const defsMap = new Map<string, ExerciseDefinition>([
      [bench.id, bench],
      [row.id, row],
      [pullup.id, pullup],
      [skippedOnly.id, skippedOnly],
    ]);

    const routineMap = new Map<string, Routine>([
      ['w-push', makeRoutine({ id: 'w-push', name: 'Push A', type: 'push' })],
      ['w-pull', makeRoutine({ id: 'w-pull', name: 'Pull A', type: 'pull' })],
      ['w-upper', makeRoutine({ id: 'w-upper', name: 'Upper Custom', type: 'upper' })],
    ]);

    // Bench appears in 2 same-day logs + 2 earlier 90d logs = 4 distinct logIds within 90d!
    const logs: Record<string, SessionLog> = {
      'b-old': makeTestSessionLog({
        id: 'b-old',
        routineId: 'w-push',
        routineSnapshot: { name: 'Push A', type: 'push' },
        date: '2026-05-01', // outside 90d window relative to 2026-10-15
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's1', weight: '80', reps: '8', done: true }] },
      }),
      'b-1': makeTestSessionLog({
        id: 'b-1',
        routineId: 'w-push',
        routineSnapshot: { name: 'Push A', type: 'push' },
        date: '2026-09-01',
        complete: true,
        durationMinutes: 40,
        sets: {
          bench: [{ id: 's2', weight: '90', reps: '5', done: true }],
          skipped: [{ id: 'sk1', weight: '20', reps: '12', done: false }], // 0 done sets
        },
      }),
      'b-2': makeTestSessionLog({
        id: 'b-2',
        routineId: 'w-push',
        routineSnapshot: { name: 'Push A', type: 'push' },
        date: '2026-10-01',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's3', weight: '95', reps: '5', done: true }] },
      }),
      'b-am': makeTestSessionLog({
        id: 'b-am',
        routineId: 'w-push',
        routineSnapshot: { name: 'Push A', type: 'push' },
        date: '2026-10-10',
        complete: true,
        durationMinutes: 35,
        sets: { bench: [{ id: 's4', weight: '100', reps: '5', done: true }] },
      }),
      'b-pm': makeTestSessionLog({
        id: 'b-pm',
        routineId: 'w-upper',
        routineSnapshot: { name: 'Upper Custom', type: 'upper' },
        date: '2026-10-10',
        complete: true,
        durationMinutes: 35,
        sets: {
          bench: [{ id: 's5', weight: '105', reps: '5', done: true }],
          pullup: [{ id: 'p1', weight: '', reps: '14', done: true }],
        },
      }),
      // Incomplete attempt more recent than b-pm -> must NOT override latest completed performance
      'b-incomplete': makeTestSessionLog({
        id: 'b-incomplete',
        routineId: 'w-push',
        routineSnapshot: { name: 'Push A', type: 'push' },
        date: '2026-10-14',
        complete: false,
        durationMinutes: 15,
        sets: { bench: [{ id: 's6', weight: '220', reps: '5', done: true }] },
      }),
      // Old outside-90d pull exercise (0 sessions in 90d)
      'r-old': makeTestSessionLog({
        id: 'r-old',
        routineId: 'w-pull',
        routineSnapshot: { name: 'Pull A', type: 'pull' },
        date: '2026-04-01',
        complete: true,
        durationMinutes: 40,
        sets: { row: [{ id: 'r1', weight: '70', reps: '10', done: true }] },
      }),
    };

    const index = buildFitnessIndex(logs, defsMap, today);
    const prEvents = calculatePREvents(index, today);

    it('omits exercises with 0 completed sets, counts distinct completed logIds in 90d, and applies AND filters + deterministic sorts', () => {
      const base = selectHistoryExerciseListModel({
        index,
        routineMap,
        filters: { search: '', muscle: 'all', workoutType: 'all', frequency: 'all', sort: 'recent' },
        todayStr: today,
      });

      expect(base.totalExercisesCount).toBe(3);
      expect(base.items.some((i) => i.exerciseDefinitionId === 'skipped')).toBe(false);
      const benchItem = base.items.find((i) => i.exerciseDefinitionId === 'bench')!;
      const rowItem = base.items.find((i) => i.exerciseDefinitionId === 'row')!;
      expect(benchItem.latestPerformanceLabel).toBe('105 × 5');
      expect(benchItem.lastCompletedDate).toBe('2026-10-10');
      expect(benchItem.lastCompletedDisplayDate).toBe('Oct 10');
      expect(benchItem.sessions90dCount).toBe(4);
      expect(benchItem.completedSessionCount).toBe(5);
      expect(rowItem.lastCompletedDisplayDate).toBe('Apr 01');
      expect(rowItem.sessions90dCount).toBe(0);

      // Unused detail-only fields are omitted from browser list items
      expect('weightPR' in benchItem).toBe(false);
      expect('e1RMPR' in benchItem).toBe(false);
      expect('bestRepPerformance' in benchItem).toBe(false);
      expect('classification' in benchItem).toBe(false);

      // Muscle filter uses Chest -> includes bench only
      const chestOnly = selectHistoryExerciseListModel({
        index,
        routineMap,
        filters: { search: '', muscle: 'Chest', workoutType: 'all', frequency: 'all', sort: 'recent' },
        todayStr: today,
      });
      expect(chestOnly.items.map((i) => i.exerciseDefinitionId)).toEqual(['bench']);

      // Workout type uses historical completed sessions ONLY ('upper' includes bench + pullup; 'pull' includes row only)
      const upperOnly = selectHistoryExerciseListModel({
        index,
        routineMap,
        filters: { search: '', muscle: 'all', workoutType: 'upper', frequency: 'all', sort: 'az' },
        todayStr: today,
      });
      expect(upperOnly.items.map((i) => i.exerciseDefinitionId)).toEqual(['bench', 'pullup']);

      // Combined AND filtering: 4plus + Chest
      const freq4Plus = selectHistoryExerciseListModel({
        index,
        routineMap,
        filters: { search: '', muscle: 'Chest', workoutType: 'all', frequency: '4plus', sort: 'frequent' },
        todayStr: today,
      });
      expect(freq4Plus.items.map((i) => i.exerciseDefinitionId)).toEqual(['bench']);

      // 0 frequency over 90d -> row only
      const freqZero = selectHistoryExerciseListModel({
        index,
        routineMap,
        filters: { search: '', muscle: 'all', workoutType: 'all', frequency: '0', sort: 'recent' },
        todayStr: today,
      });
      expect(freqZero.items.map((i) => i.exerciseDefinitionId)).toEqual(['row']);
    });

    it('sorts Exercises deterministically across recent, frequent, and az modes with exact tie-breakers and 90d boundaries', () => {
      // Fixture:
      // Alpha: oldest (2026-09-01), most completed sessions (20)
      // Bravo: newest (2026-10-14), fewest completed sessions (3)
      // Charlie: middle recency (2026-10-05), middle sessions (8)
      const sortDefs = new Map<string, ExerciseDefinition>([
        ['ex-alpha', makeExercise({ id: 'ex-alpha', name: 'Alpha Lift', target: 'Chest', primaryMuscles: ['chest'] })],
        ['ex-bravo', makeExercise({ id: 'ex-bravo', name: 'Bravo Lift', target: 'Back', primaryMuscles: ['upper_back'] })],
        ['ex-charlie', makeExercise({ id: 'ex-charlie', name: 'Charlie Lift', target: 'Legs', primaryMuscles: ['quads'] })],
      ]);
      const sortLogs: Record<string, SessionLog> = {};

      for (let i = 0; i < 20; i++) {
        const day = String((i % 20) + 1).padStart(2, '0');
        sortLogs[`alpha-${i}`] = makeTestSessionLog({
          id: `alpha-${i}`,
          routineId: 'w-push',
          date: i === 19 ? '2026-09-01' : `2026-07-${day}`,
          complete: true,
          durationMinutes: 30,
          sets: { 'ex-alpha': [{ id: `sa-${i}`, weight: '60', reps: '8', done: true }] },
        });
      }
      for (let i = 0; i < 3; i++) {
        sortLogs[`bravo-${i}`] = makeTestSessionLog({
          id: `bravo-${i}`,
          routineId: 'w-pull',
          date: i === 2 ? '2026-10-14' : `2026-10-0${i + 1}`,
          complete: true,
          durationMinutes: 30,
          sets: { 'ex-bravo': [{ id: `sb-${i}`, weight: '70', reps: '8', done: true }] },
        });
      }
      for (let i = 0; i < 8; i++) {
        const day = String(i + 1).padStart(2, '0');
        sortLogs[`charlie-${i}`] = makeTestSessionLog({
          id: `charlie-${i}`,
          routineId: 'w-upper',
          date: i === 7 ? '2026-10-05' : `2026-09-${day}`,
          complete: true,
          durationMinutes: 30,
          sets: { 'ex-charlie': [{ id: `sc-${i}`, weight: '80', reps: '8', done: true }] },
        });
      }

      const sortIndex = buildFitnessIndex(sortLogs, sortDefs, today);

      const recentSorted = selectHistoryExerciseListModel({
        index: sortIndex,
        routineMap,
        filters: { search: '', muscle: 'all', workoutType: 'all', frequency: 'all', sort: 'recent' },
        todayStr: today,
      });
      expect(recentSorted.items.map((i) => i.exerciseDefinitionId)).toEqual([
        'ex-bravo',
        'ex-charlie',
        'ex-alpha',
      ]);

      const frequentSorted = selectHistoryExerciseListModel({
        index: sortIndex,
        routineMap,
        filters: { search: '', muscle: 'all', workoutType: 'all', frequency: 'all', sort: 'frequent' },
        todayStr: today,
      });
      expect(frequentSorted.items.map((i) => i.exerciseDefinitionId)).toEqual([
        'ex-alpha',
        'ex-charlie',
        'ex-bravo',
      ]);

      const azSorted = selectHistoryExerciseListModel({
        index: sortIndex,
        routineMap,
        filters: { search: '', muscle: 'all', workoutType: 'all', frequency: 'all', sort: 'az' },
        todayStr: today,
      });
      expect(azSorted.items.map((i) => i.exerciseDefinitionId)).toEqual([
        'ex-alpha',
        'ex-bravo',
        'ex-charlie',
      ]);

      // Tie-breakers + 90-day boundary ('2026-07-18' inside vs '2026-07-17' outside relative to '2026-10-15')
      const tieDefs = new Map<string, ExerciseDefinition>([
        ['id-b', makeExercise({ id: 'id-b', name: 'squat 10', target: 'Legs', primaryMuscles: ['quads'] })],
        ['id-a', makeExercise({ id: 'id-a', name: 'Squat 2', target: 'Legs', primaryMuscles: ['quads'] })],
        ['id-c-2', makeExercise({ id: 'id-c-2', name: 'Bench Same', target: 'Chest', primaryMuscles: ['chest'] })],
        ['id-c-1', makeExercise({ id: 'id-c-1', name: 'Bench Same', target: 'Chest', primaryMuscles: ['chest'] })],
      ]);
      const tieLogs: Record<string, SessionLog> = {
        // Squat 2: trained on 2026-07-18 (inside 90d window) and 2026-10-10 (1 session on Oct 10)
        't-1': makeTestSessionLog({
          id: 't-1',
          routineId: 'w-push',
          date: '2026-07-18',
          complete: true,
          durationMinutes: 20,
          sets: { 'id-a': [{ id: 't1s', weight: '100', reps: '5', done: true }] },
        }),
        't-2': makeTestSessionLog({
          id: 't-2',
          routineId: 'w-push',
          date: '2026-10-10',
          complete: true,
          durationMinutes: 20,
          sets: { 'id-a': [{ id: 't2s', weight: '100', reps: '5', done: true }] },
        }),
        // squat 10: higher frequency (3 sessions: 2026-07-17 outside 90d + 2 same-day sessions on 2026-10-10)
        't-3': makeTestSessionLog({
          id: 't-3',
          routineId: 'w-push',
          date: '2026-07-17',
          complete: true,
          durationMinutes: 20,
          sets: { 'id-b': [{ id: 't3s', weight: '100', reps: '5', done: true }] },
        }),
        't-4': makeTestSessionLog({
          id: 't-4',
          routineId: 'w-push',
          date: '2026-10-10',
          complete: true,
          durationMinutes: 20,
          sets: { 'id-b': [{ id: 't4s', weight: '100', reps: '5', done: true }] },
        }),
        't-5': makeTestSessionLog({
          id: 't-5',
          routineId: 'w-push',
          date: '2026-10-10',
          complete: true,
          durationMinutes: 20,
          sets: { 'id-b': [{ id: 't5s', weight: '100', reps: '5', done: true }] },
        }),
        // Identical-name pair with equal date/count to verify exerciseDefinitionId tie-breaker & equal-count recency tie-breaker
        't-6': makeTestSessionLog({
          id: 't-6',
          routineId: 'w-push',
          date: '2026-09-10',
          complete: true,
          durationMinutes: 20,
          sets: { 'id-c-2': [{ id: 't6s', weight: '80', reps: '5', done: true }] },
        }),
        't-7': makeTestSessionLog({
          id: 't-7',
          routineId: 'w-push',
          date: '2026-09-10',
          complete: true,
          durationMinutes: 20,
          sets: { 'id-c-1': [{ id: 't7s', weight: '80', reps: '5', done: true }] },
        }),
      };
      const tieIndex = buildFitnessIndex(tieLogs, tieDefs, today);

      const recentTie = selectHistoryExerciseListModel({
        index: tieIndex,
        routineMap,
        filters: { search: '', muscle: 'all', workoutType: 'all', frequency: 'all', sort: 'recent' },
        todayStr: today,
      });
      // For equal date 2026-10-10, 'Squat 2' comes BEFORE 'squat 10' (natural collator order) despite squat 10 having higher session count
      // For equal date 2026-09-10 and equal name 'Bench Same', 'id-c-1' comes BEFORE 'id-c-2'
      expect(recentTie.items.map((i) => i.exerciseDefinitionId)).toEqual([
        'id-a',
        'id-b',
        'id-c-1',
        'id-c-2',
      ]);
      // Verify 90d boundary + multi same-day distinct logId counting
      expect(recentTie.items.find((i) => i.exerciseDefinitionId === 'id-a')?.sessions90dCount).toBe(2);
      expect(recentTie.items.find((i) => i.exerciseDefinitionId === 'id-b')?.sessions90dCount).toBe(2);
      expect(recentTie.items.find((i) => i.exerciseDefinitionId === 'id-b')?.completedSessionCount).toBe(3);

      const azTie = selectHistoryExerciseListModel({
        index: tieIndex,
        routineMap,
        filters: { search: '', muscle: 'all', workoutType: 'all', frequency: 'all', sort: 'az' },
        todayStr: today,
      });
      expect(azTie.items.map((i) => i.exerciseDefinitionId)).toEqual([
        'id-c-1',
        'id-c-2',
        'id-a',
        'id-b',
      ]);
    });

    it('preserves multi same-date chart points via unique pointKey while scoping chartRange and keeping all-time history unfiltered', () => {
      const detail30d = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: 'bench',
        range: '30d',
        requestedMetric: 'maxWeight',
        routineMap,
        prEvents,
        todayStr: today,
      });

      expect(detail30d).not.toBeNull();
      // 30d window relative to 2026-10-15 covers 2026-09-16..2026-10-15 -> b-2, b-am, b-pm (two on 2026-10-10!)
      expect(detail30d!.chartPoints.map((p) => p.logId)).toEqual(['b-2', 'b-am', 'b-pm']);
      expect(detail30d!.chartPoints.map((p) => p.pointKey)).toEqual(['b-2', 'b-am', 'b-pm']);
      expect(detail30d!.chartPoints.map((p) => p.value)).toEqual([95, 100, 105]);

      // All-time timeline remains unfiltered & newest-first (includes b-1 and b-old as well)
      expect(detail30d!.allTimeHistoryRows.map((r) => r.logId)).toEqual([
        'b-pm',
        'b-am',
        'b-2',
        'b-1',
        'b-old',
      ]);
      // PR belongs strictly to b-pm, NOT b-am on same date
      expect(detail30d!.allTimeHistoryRows.find((r) => r.logId === 'b-pm')?.prBadgeLabel).toBe('PR PEAK');
      expect(detail30d!.allTimeHistoryRows.find((r) => r.logId === 'b-am')?.prBadgeLabel).toBe('PR PEAK'); // Note: b-am beat b-2 before b-pm beat b-am!
    });

    it('handles bodyweight detail metrics cleanly and skips invalid 0-weight points on weighted lifts', () => {
      const pullupDetail = selectExerciseDetailModel({
        index,
        exerciseDefinitionId: 'pullup',
        range: 'all',
        routineMap,
        prEvents,
        todayStr: today,
      });

      expect(pullupDetail).not.toBeNull();
      expect(pullupDetail!.classification.capability).toBe('bodyweight_assisted');
      expect(pullupDetail!.activeMetric).toBe('bestSetReps');
      expect(pullupDetail!.bestRepPerformance?.reps).toBe(14);
      expect(pullupDetail!.chartPoints.map((p) => p.value)).toEqual([14]);
      expect(pullupDetail!.allTimeHistoryRows[0].hasPR).toBe(false);

      // Weighted lift with one rep-only completed set should skip invalid 0-kg e1rm chart point
      const weightedZeroLogs: Record<string, SessionLog> = {
        'wz-1': makeTestSessionLog({
          id: 'wz-1',
          routineId: 'w-push',
          date: '2026-10-11',
          complete: true,
          durationMinutes: 20,
          sets: { bench: [{ id: 's1', weight: '0', reps: '12', done: true }] },
        }),
        'wz-2': makeTestSessionLog({
          id: 'wz-2',
          routineId: 'w-push',
          date: '2026-10-12',
          complete: true,
          durationMinutes: 20,
          sets: { bench: [{ id: 's2', weight: '100', reps: '5', done: true }] },
        }),
      };
      const wzIndex = buildFitnessIndex(weightedZeroLogs, defsMap, today);
      const wzDetail = selectExerciseDetailModel({
        index: wzIndex,
        exerciseDefinitionId: 'bench',
        range: 'all',
        requestedMetric: 'e1rm',
        routineMap,
        prEvents: [],
        todayStr: today,
      });
      expect(wzDetail!.chartPoints.map((p) => p.logId)).toEqual(['wz-2']);
      expect(wzDetail!.allTimeHistoryRows.map((r) => r.logId)).toEqual(['wz-2', 'wz-1']);
    });

    it('deduplicates overlapping exact and legacy PRs and excludes future PRs/loads cleanly', () => {
      const benchOnlyLogs: Record<string, SessionLog> = {
        'd-1': makeTestSessionLog({
          id: 'd-1',
          routineId: 'w-push',
          date: '2026-10-08',
          complete: true,
          durationMinutes: 40,
          sets: { bench: [{ id: 's1', weight: '100', reps: '5', done: true }] },
        }),
        'd-future': makeTestSessionLog({
          id: 'd-future',
          routineId: 'w-push',
          date: '2026-10-25',
          complete: true,
          durationMinutes: 40,
          sets: { bench: [{ id: 's2', weight: '180', reps: '5', done: true }] },
        }),
      };
      // Build index with future reference date so entry contains d-future, then query with earlier cutoff today='2026-10-15'
      const fullIndex = buildFitnessIndex(benchOnlyLogs, defsMap, '2026-10-30');
      const overlappingPRs: PREvent[] = [
        {
          id: 'd-1_bench_0',
          logId: 'd-1',
          date: '2026-10-08',
          monthKey: '2026-10',
          exerciseDefinitionId: 'bench',
          exerciseName: 'Barbell Bench Press',
          isWeightPR: true,
          isE1RMPR: true,
          weight: 100,
          reps: 5,
          e1rm: 116.7,
        },
        // Overlapping legacy duplicate lacking logId for exact same date & exercise
        {
          id: 'legacy-dup-bench',
          date: '2026-10-08',
          monthKey: '2026-10',
          exerciseDefinitionId: 'bench',
          exerciseName: 'Barbell Bench Press',
          isWeightPR: true,
          isE1RMPR: false,
          weight: 100,
          reps: 5,
          e1rm: 116.7,
        },
        // Future PR that must be ignored under today='2026-10-15'
        {
          id: 'd-future_bench_0',
          logId: 'd-future',
          date: '2026-10-25',
          monthKey: '2026-10',
          exerciseDefinitionId: 'bench',
          exerciseName: 'Barbell Bench Press',
          isWeightPR: true,
          isE1RMPR: true,
          weight: 180,
          reps: 5,
          e1rm: 210,
        },
      ];

      const partitioned = partitionSessionPREvents(
        overlappingPRs,
        fullIndex.sortedLogsDescending,
        '2026-10-15'
      );
      const d1Events = getSessionPREvents(partitioned, benchOnlyLogs['d-1']);
      expect(d1Events).toHaveLength(1);
      expect(d1Events[0].id).toBe('d-1_bench_0');
      expect(getSessionPREvents(partitioned, benchOnlyLogs['d-future'])).toEqual([]);

      const detailAtOct15 = selectExerciseDetailModel({
        index: fullIndex,
        exerciseDefinitionId: 'bench',
        range: 'all',
        routineMap,
        prEvents: overlappingPRs,
        todayStr: '2026-10-15',
      });
      expect(detailAtOct15).not.toBeNull();
      expect(detailAtOct15!.allTimeHistoryRows.map((r) => r.logId)).toEqual(['d-1']);
      expect(detailAtOct15!.weightPR?.weight).toBe(100);
      expect(detailAtOct15!.e1RMPR?.weight).toBe(100);
    });

    it('gates weighted-bodyweight added load strictly on non-future completed sets and ignores assisted counterweights & invalid values', () => {
      const wpDef = makeExercise({
        id: 'wp',
        name: 'Weighted Pull-Up',
        target: 'Lats',
        primaryMuscles: ['lats'],
        equipment: ['bodyweight'],
        loadMode: 'added_load',
      });
      const assistedDef = makeExercise({
        id: 'ap',
        name: 'Assisted Pull-Up Machine',
        target: 'Lats',
        primaryMuscles: ['lats'],
        equipment: ['machine'],
        loadMode: 'assistance',
      });
      const deletedLogExerciseId = 'deleted-custom-ex';
      const customDefs = new Map<string, ExerciseDefinition>([
        [wpDef.id, wpDef],
        [assistedDef.id, assistedDef],
      ]);
      const customLogs: Record<string, SessionLog> = {
        'wp-bw-only': makeTestSessionLog({
          id: 'wp-bw-only',
          routineId: 'deleted-routine',
          routineSnapshot: { name: 'Archived / Removed Routine', type: 'custom' },
          date: '2026-10-10',
          complete: true,
          durationMinutes: 30,
          sets: {
            wp: [
              { id: 's1', weight: '', reps: '10', done: true },
              { id: 's2', weight: '25', reps: '8', done: false }, // unfinished set ignored
            ],
            ap: [
              { id: 's3', weight: '35', reps: '12', done: true },
              { id: 's4', weight: '-10', reps: 'abc', done: true }, // invalid input ignored
            ],
            [deletedLogExerciseId]: [
              { id: 's5', weight: '50', reps: '10', done: true },
            ],
          },
        }),
        'wp-future-added': makeTestSessionLog({
          id: 'wp-future-added',
          routineId: 'w-pull',
          routineSnapshot: { name: 'Pull A', type: 'pull' },
          date: '2026-10-20',
          complete: true,
          durationMinutes: 30,
          sets: {
            wp: [{ id: 's6', weight: '20', reps: '8', done: true }],
          },
        }),
      };

      const fullIdx = buildFitnessIndex(customLogs, customDefs, '2026-10-25');
      // As of 2026-10-15, wp has only bodyweight done sets (20kg is in future 2026-10-20), so maxAddedLoad must NOT unlock yet
      const wpDetailToday = selectExerciseDetailModel({
        index: fullIdx,
        exerciseDefinitionId: 'wp',
        range: 'all',
        routineMap,
        prEvents: [],
        todayStr: '2026-10-15',
      });
      expect(wpDetailToday!.classification.hasMeaningfulAddedLoad).toBe(false);
      expect(wpDetailToday!.availableMetrics.map((m) => m.value)).toEqual(['bestSetReps', 'totalReps']);
      expect(wpDetailToday!.bestRepPerformance?.reps).toBe(10);
      expect(wpDetailToday!.bestAddedLoadPerformance).toBeNull();

      // As of 2026-10-25, wp has 20kg added load done -> maxAddedLoad unlocks cleanly
      const wpDetailLater = selectExerciseDetailModel({
        index: fullIdx,
        exerciseDefinitionId: 'wp',
        range: 'all',
        requestedMetric: 'maxAddedLoad',
        routineMap,
        prEvents: [],
        todayStr: '2026-10-25',
      });
      expect(wpDetailLater!.classification.hasMeaningfulAddedLoad).toBe(true);
      expect(wpDetailLater!.activeMetric).toBe('maxAddedLoad');
      expect(wpDetailLater!.bestAddedLoadPerformance?.weight).toBe(20);

      // Assisted machine never shows added load or weight/e1RM PR
      const apDetail = selectExerciseDetailModel({
        index: fullIdx,
        exerciseDefinitionId: 'ap',
        range: 'all',
        routineMap,
        prEvents: [],
        todayStr: '2026-10-15',
      });
      expect(apDetail!.classification.isAssisted).toBe(true);
      expect(apDetail!.classification.hasMeaningfulAddedLoad).toBe(false);
      expect(apDetail!.availableMetrics.map((m) => m.value)).toEqual(['bestSetReps', 'totalReps']);
      expect(apDetail!.bestRepPerformance?.reps).toBe(12);
      expect(apDetail!.allTimeHistoryRows[0].totalReps).toBe(12);

      // Deleted exercise + unresolved workout appears cleanly under 'unresolved' workoutType filter
      const listModel = selectHistoryExerciseListModel({
        index: fullIdx,
        routineMap,
        filters: { search: '', muscle: 'all', workoutType: 'unresolved', frequency: 'all', sort: 'recent' },
        todayStr: '2026-10-15',
      });
      expect(listModel.items.some((i) => i.exerciseDefinitionId === deletedLogExerciseId)).toBe(true);
      expect(listModel.availableWorkoutTypes).toContain('unresolved');
    });
  });
});
