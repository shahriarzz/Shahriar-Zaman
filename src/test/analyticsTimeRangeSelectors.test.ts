import { describe, it, expect } from 'vitest';
import {
  buildFitnessIndex,
  selectTimeRangeAnalytics,
  selectExercise1RMProgression,
  selectDefault1RMExerciseId,
} from '../utils/fitnessDerivedSelectors';
import { isValidCalendarDate } from '../utils/fitnessCalculations';
import { formatCompactTonnage } from '../utils/unitConversion';
import { createExerciseDefinitionMap, resolveExercise } from '../utils/exerciseResolver';
import { ExerciseDefinition, Routine, SessionLog, TrainingProgram } from '../types/fitness';
import {
  makeTestExercise,
  makeTestProgram,
  makeTestRoutine,
  makeTestSessionLog,
} from './testFixtures';

describe('Analytics Time Range Selectors, Date Safety & Comparisons (Phases A1–A3, B6, C8, C10)', () => {
  const defs: ExerciseDefinition[] = [
    makeTestExercise({ id: 'bench', name: 'Barbell Bench Press', target: 'Chest', primaryMuscles: ['chest'], equipment: ['barbell'], loadMode: 'external' }),
    makeTestExercise({ id: 'squat', name: 'Barbell Squat', target: 'Quads', primaryMuscles: ['quads'], equipment: ['barbell'], loadMode: 'external' }),
    makeTestExercise({ id: 'pullup', name: 'Pull-Ups', target: 'Lats', primaryMuscles: ['lats'], equipment: ['bodyweight'], loadMode: 'bodyweight' }),
  ];
  const defsMap = createExerciseDefinitionMap(defs);
  const priorityExercises = defs.map((d) => resolveExercise(d.id, defsMap));

  const routines: Routine[] = [
    makeTestRoutine({ id: 'w-push', name: 'Push A', badge: 'Push', type: 'push', exerciseAssignments: [] }),
    makeTestRoutine({ id: 'w-custom', name: 'Mobility Custom', badge: 'Custom', type: 'custom', exerciseAssignments: [] }),
  ];
  const routineMap = new Map<string, Routine>(routines.map((r) => [r.id, r]));
  const activeProgram: TrainingProgram = makeTestProgram({
    id: 'prog-test',
    routineIds: ['w-push', 'w-custom'],
    schedule: {
      mode: 'rotation',
      cycleLength: 8,
      anchorDate: '2026-10-01',
      progressionMode: 'carry_forward',
      slots: [
        { position: 1, kind: 'routine', routineId: 'w-push' },
        { position: 2, kind: 'rest' },
        { position: 3, kind: 'rest' },
        { position: 4, kind: 'rest' },
        { position: 5, kind: 'rest' },
        { position: 6, kind: 'rest' },
        { position: 7, kind: 'rest' },
        { position: 8, kind: 'rest' },
      ],
    },
  });
  const programOptions = { activeProgram, routines: routineMap };

  it('A1: validates strict calendar dates and rejects invalid/future dates across all time ranges', () => {
    expect(isValidCalendarDate('2026-10-15')).toBe(true);
    expect(isValidCalendarDate('2026-02-31')).toBe(false);
    expect(isValidCalendarDate('2026-04-31')).toBe(false);
    expect(isValidCalendarDate('not-a-date')).toBe(false);
    expect(isValidCalendarDate(null)).toBe(false);

    const logs: SessionLog[] = [
      makeTestSessionLog({
        id: 'valid-oct10',
        routineId: 'w-push',
        date: '2026-10-10',
        complete: true,
        durationMinutes: 45,
        sets: { bench: [{ id: 's1', weight: '100', reps: '5', done: true }] },
      }),
      makeTestSessionLog({
        id: 'bad-feb31',
        routineId: 'w-push',
        date: '2026-02-31',
        complete: true,
        durationMinutes: 45,
        sets: { bench: [{ id: 's2', weight: '200', reps: '5', done: true }] },
      }),
      makeTestSessionLog({
        id: 'future-nov01',
        routineId: 'w-push',
        date: '2026-11-01',
        complete: true,
        durationMinutes: 45,
        sets: { bench: [{ id: 's3', weight: '300', reps: '5', done: true }] },
      }),
    ];

    const today = '2026-10-15';
    const index = buildFitnessIndex(logs, defsMap, today);
    expect(index.lifetimeStats.totalSessions).toBe(1);
    expect(index.lifetimeStats.totalVolume).toBe(500);

    for (const range of ['7d', '30d', '90d', 'all'] as const) {
      const res = selectTimeRangeAnalytics(index, routineMap, undefined, range, '2026-10-01', 'bench', today, programOptions);
      expect(res.rangeLogsCount).toBe(1);
      expect(res.rangeVolume).toBe(500);
      expect(res.referenceTodayStr).toBe(today);
    }
  });

  it('A2: scopes 1RM progression strictly to active range and skips non-external exercises in default lift picker', () => {
    const logs: SessionLog[] = [
      makeTestSessionLog({
        id: 'old-90d',
        routineId: 'w-push',
        date: '2026-08-01',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's1', weight: '90', reps: '5', done: true }] },
      }),
      makeTestSessionLog({
        id: 'mid-30d',
        routineId: 'w-push',
        date: '2026-10-01',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's2', weight: '100', reps: '5', done: true }] },
      }),
      makeTestSessionLog({
        id: 'recent-7d',
        routineId: 'w-push',
        date: '2026-10-14',
        complete: true,
        durationMinutes: 40,
        sets: {
          bench: [{ id: 's3', weight: '105', reps: '5', done: true }],
          pullup: [{ id: 's4', weight: '', reps: '12', done: true }],
        },
      }),
    ];
    const index = buildFitnessIndex(logs, defsMap, '2026-10-15');

    expect(selectExercise1RMProgression(index, 'bench', '7d', '2026-10-15')).toHaveLength(1);
    expect(selectExercise1RMProgression(index, 'bench', '30d', '2026-10-15')).toHaveLength(2);
    expect(selectExercise1RMProgression(index, 'bench', 'all', '2026-10-15')).toHaveLength(3);

    // Asking for bodyweight exercise falls back to external lift
    const defPick = selectDefault1RMExerciseId(index, priorityExercises, 'pullup');
    expect(defPick.selectedId).toBe('bench');
    expect(defPick.selectableExercises.some((e) => e.id === 'pullup')).toBe(false);
    expect(defPick.isFallback).toBe(true);
  });

  it('A3 & C8: protects against zero/missing prior baseline instead of fabricating +100% and computes equal-length comparisons', () => {
    const today = '2026-10-15';

    // Case 1: 7D has 1000kg, prior 7D has 0 sessions -> 'new_activity', changePct null (NOT +100%)
    const currentOnlyLogs: SessionLog[] = [
      makeTestSessionLog({
        id: 'cur-1',
        routineId: 'w-push',
        date: '2026-10-12',
        complete: true,
        durationMinutes: 40,
        sets: { bench: [{ id: 's1', weight: '100', reps: '10', done: true }] },
      }),
    ];
    const curIndex = buildFitnessIndex(currentOnlyLogs, defsMap, today);
    const curAnalytics = selectTimeRangeAnalytics(curIndex, routineMap, undefined, '7d', '2026-10-01', 'bench', today, programOptions);
    expect(curAnalytics.volumeComparison.status).toBe('new_activity');
    expect(curAnalytics.volumeComparison.changePct).toBeNull();
    expect(curAnalytics.volumeComparison.label).toBe('New activity');
    expect(curAnalytics.volumeComparison.label).not.toContain('100%');

    // Case 2: Prior 7D had completed bodyweight-only session (0kg tonnage) -> 'no_prior_tonnage'
    const bwPriorLogs: SessionLog[] = [
      ...currentOnlyLogs,
      makeTestSessionLog({
        id: 'prior-bw',
        routineId: 'w-custom',
        routineSnapshot: { name: 'Mobility Custom', type: 'custom' },
        date: '2026-10-05', // inside prior 7d (Oct 02..Oct 08) relative to Oct 15
        complete: true,
        durationMinutes: 30,
        sets: { pullup: [{ id: 's2', weight: '', reps: '12', done: true }] },
      }),
    ];
    const bwPriorIndex = buildFitnessIndex(bwPriorLogs, defsMap, today);
    const bwAnalytics = selectTimeRangeAnalytics(bwPriorIndex, routineMap, undefined, '7d', '2026-10-01', 'bench', today, programOptions);
    expect(bwAnalytics.volumeComparison.status).toBe('no_prior_tonnage');
    expect(bwAnalytics.volumeComparison.changePct).toBeNull();
    expect(bwAnalytics.volumeComparison.label).toBe('No prior tonnage');

    // Case 3: Both windows have external tonnage -> valid periodComparison
    const pairedLogs: SessionLog[] = [
      ...currentOnlyLogs,
      makeTestSessionLog({
        id: 'prior-ext',
        routineId: 'w-push',
        date: '2026-10-05',
        complete: true,
        durationMinutes: 40,
        sets: { squat: [{ id: 's3', weight: '100', reps: '8', done: true }] },
      }),
    ];
    const pairedIndex = buildFitnessIndex(pairedLogs, defsMap, today);
    const paired7d = selectTimeRangeAnalytics(pairedIndex, routineMap, undefined, '7d', '2026-10-01', 'bench', today, programOptions);
    expect(paired7d.periodComparison).not.toBeNull();
    expect(paired7d.periodComparison!.currentRange).toEqual({ start: '2026-10-09', end: '2026-10-15' });
    expect(paired7d.periodComparison!.previousRange).toEqual({ start: '2026-10-02', end: '2026-10-08' });
    expect(paired7d.periodComparison!.volume.changePct).toBe(25); // 1000 vs 800

    const pairedAll = selectTimeRangeAnalytics(pairedIndex, routineMap, undefined, 'all', '2026-10-01', 'bench', today, programOptions);
    expect(pairedAll.periodComparison).toBeNull();
    expect(pairedAll.volumeComparison.status).toBe('not_applicable');
  });

  it('B6 & C10: separates explicit custom vs unresolved workout types and guards window cadence <2 active days', () => {
    const today = '2026-10-15';
    const logs: SessionLog[] = [
      makeTestSessionLog({
        id: 'c-log',
        routineId: 'w-custom',
        routineSnapshot: { name: 'Mobility Custom', type: 'custom' },
        date: '2026-10-12',
        complete: true,
        durationMinutes: 30,
        sets: { bench: [{ id: 's1', weight: '60', reps: '10', done: true }] },
      }),
      makeTestSessionLog({
        id: 'missing-wo-log',
        routineId: 'deleted-routine-id',
        routineSnapshot: { name: 'Archived / Removed Routine', type: 'custom' },
        date: '2026-10-14',
        complete: true,
        durationMinutes: 35,
        sets: { bench: [{ id: 's2', weight: '60', reps: '10', done: true }] },
      }),
    ];

    // Single session -> avgGapDaysInWindow must be null
    const singleIdx = buildFitnessIndex([logs[0]], defsMap, today);
    const single7d = selectTimeRangeAnalytics(singleIdx, routineMap, undefined, '7d', '2026-10-01', 'bench', today, programOptions);
    expect(single7d.windowCadence.distinctActiveDatesCount).toBe(1);
    expect(single7d.windowCadence.avgGapDaysInWindow).toBeNull();

    // Two distinct active dates (Oct 12 & Oct 14 -> gap = 2.0 days) + custom vs unresolved split
    const twoIdx = buildFitnessIndex(logs, defsMap, today);
    const two7d = selectTimeRangeAnalytics(twoIdx, routineMap, undefined, '7d', '2026-10-01', 'bench', today, programOptions);
    expect(two7d.workoutTypeDistribution.custom).toBe(1);
    expect(two7d.workoutTypeDistribution.unresolved).toBe(1);
    expect(two7d.windowCadence.distinctActiveDatesCount).toBe(2);
    expect(two7d.windowCadence.avgGapDaysInWindow).toBe(2);
    expect(two7d.windowCadence.completedSessionsPerWeek).toBe(2);
    expect(two7d.windowCadence.activeDaysPerWeek).toBe(2);
  });

  it('formats sub-1000 and >=1000 muscle tonnage consistently in metric and imperial without rounding 850kg to 0.9k', () => {
    expect(formatCompactTonnage(0, 'metric', true)).toBe('0 kg');
    expect(formatCompactTonnage(850, 'metric', true)).toBe('850 kg');
    expect(formatCompactTonnage(1500, 'metric', true)).toBe('1.5k kg');
    expect(formatCompactTonnage(400, 'imperial', true)).toBe('882 lbs');
    expect(formatCompactTonnage(500, 'imperial', true)).toBe('1.1k lbs');
  });
});
