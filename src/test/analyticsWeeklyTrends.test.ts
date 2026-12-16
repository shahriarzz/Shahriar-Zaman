import { describe, it, expect } from 'vitest';
import {
  buildFitnessIndex,
  selectWeeklyAnalyticsTrends,
} from '../utils/fitnessDerivedSelectors';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { ExerciseDefinition, SessionLog } from '../types/fitness';
import { makeTestExercise, makeTestSessionLog } from './testFixtures';

describe('Weekly Training Trends & Category Attribution (Phases C1–C7, C12)', () => {
  const defs: ExerciseDefinition[] = [
    makeTestExercise({ id: 'ex_chest', name: 'Barbell Bench Press', target: 'Chest', primaryMuscles: ['chest'], equipment: ['barbell'], loadMode: 'external' }),
    makeTestExercise({ id: 'ex_back', name: 'Barbell Row', target: 'Back', primaryMuscles: ['upper_back'], equipment: ['barbell'], loadMode: 'external' }),
    makeTestExercise({ id: 'ex_legs', name: 'Barbell Squat', target: 'Quads', primaryMuscles: ['quads'], equipment: ['barbell'], loadMode: 'external' }),
    makeTestExercise({ id: 'ex_shoulders', name: 'Overhead Press', target: 'Shoulders', primaryMuscles: ['front_delts'], equipment: ['barbell'], loadMode: 'external' }),
    makeTestExercise({ id: 'ex_biceps', name: 'Barbell Curl', target: 'Biceps', primaryMuscles: ['biceps'], equipment: ['barbell'], loadMode: 'external' }),
    makeTestExercise({ id: 'ex_triceps', name: 'Skullcrusher', target: 'Triceps', primaryMuscles: ['triceps'], equipment: ['barbell'], loadMode: 'external' }),
    makeTestExercise({ id: 'ex_mystery', name: 'Mystery Conditioning', target: 'Conditioning', primaryMuscles: [], secondaryMuscles: [], equipment: ['other'], customEquipment: 'Sled', loadMode: 'external' }),
  ];
  const defsMap = createExerciseDefinitionMap(defs);

  it('aligns buckets Mon-Sun, fills zero-activity weeks, excludes future dates, and protects partial boundary weeks from WoW deltas', () => {
    // Reference today = Wednesday 2026-10-21
    // 30D rolling window = 2026-09-22..2026-10-21 (Sep 22 is Tuesday -> Sep 21-27 is PARTIAL!)
    // Week 1: Sep 21-27 (partial at start)
    // Week 2: Sep 28-Oct 04 (complete)
    // Week 3: Oct 05-Oct 11 (complete, zero-activity)
    // Week 4: Oct 12-Oct 18 (complete)
    // Week 5: Oct 19-Oct 25 (partial current week)
    const today = '2026-10-21';
    const logs: SessionLog[] = [
      makeTestSessionLog({
        id: 'l-sep24',
        routineId: 'w1',
        date: '2026-09-24',
        complete: true,
        durationMinutes: 40,
        sets: { ex_chest: [{ id: 's1', weight: '100', reps: '10', done: true }] },
      }),
      makeTestSessionLog({
        id: 'l-sep29',
        routineId: 'w1',
        date: '2026-09-29',
        complete: true,
        durationMinutes: 45,
        sets: { ex_chest: [{ id: 's2', weight: '100', reps: '10', done: true }] },
      }),
      // Zero activity in Oct 05-Oct 11
      makeTestSessionLog({
        id: 'l-oct14',
        routineId: 'w1',
        date: '2026-10-14',
        complete: true,
        durationMinutes: 50,
        sets: { ex_chest: [{ id: 's3', weight: '100', reps: '10', done: true }] },
      }),
      makeTestSessionLog({
        id: 'l-oct20',
        routineId: 'w1',
        date: '2026-10-20',
        complete: true,
        durationMinutes: 35,
        sets: { ex_chest: [{ id: 's4', weight: '100', reps: '10', done: true }] },
      }),
      makeTestSessionLog({
        id: 'l-future',
        routineId: 'w1',
        date: '2026-10-24',
        complete: true,
        durationMinutes: 35,
        sets: { ex_chest: [{ id: 's5', weight: '500', reps: '10', done: true }] },
      }),
    ];

    const index = buildFitnessIndex(logs, defsMap, today);
    const trends = selectWeeklyAnalyticsTrends(index, '30d', today);

    expect(trends.weeks).toHaveLength(5);
    expect(trends.completeWeeksCount).toBe(3);
    expect(trends.partialWeeksCount).toBe(2);

    const [w1, w2, w3, w4, w5] = trends.weeks;
    expect(w1.weekStartDate).toBe('2026-09-21');
    expect(w1.status).toBe('partial');
    expect(w1.volumeWoWPct).toBeNull();

    expect(w2.weekStartDate).toBe('2026-09-28');
    expect(w2.status).toBe('complete');
    expect(w2.volume).toBe(1000);
    // Previous week w1 is partial -> WoW delta must be null
    expect(w2.volumeWoWPct).toBeNull();

    expect(w3.weekStartDate).toBe('2026-10-05');
    expect(w3.status).toBe('complete');
    expect(w3.volume).toBe(0);
    expect(w3.volumeWoWPct).toBe(-100); // complete 0 vs complete 1000 = valid -100% drop

    expect(w4.weekStartDate).toBe('2026-10-12');
    expect(w4.status).toBe('complete');
    expect(w4.volume).toBe(1000);
    // Prior complete week w3 had 0kg -> volumeWoWPct is null (no division-by-zero/+100% fabrication)
    expect(w4.volumeWoWPct).toBeNull();
    expect(w4.volumeWoWDelta).toBe(1000);

    expect(w5.weekStartDate).toBe('2026-10-19');
    expect(w5.status).toBe('partial');
    expect(w5.volume).toBe(1000); // excludes Oct 24 future session!
    expect(w5.volumeWoWPct).toBeNull();
  });

  it('C12: groups >5 active primary categories into top 4 + Other preserving totals while keeping multi-muscle WSE separate', () => {
    const today = '2026-10-18'; // Sunday -> full Mon-Sun week Oct 12..18
    const logs: SessionLog[] = [
      makeTestSessionLog({
        id: 'l-six-cats',
        routineId: 'w1',
        date: '2026-10-14',
        complete: true,
        durationMinutes: 60,
        sets: {
          ex_chest: [{ id: 'c1', weight: '100', reps: '10', done: true }],     // 1000
          ex_back: [{ id: 'b1', weight: '90', reps: '10', done: true }],       // 900
          ex_legs: [{ id: 'l1', weight: '80', reps: '10', done: true }],       // 800
          ex_shoulders: [{ id: 's1', weight: '70', reps: '10', done: true }],  // 700
          ex_biceps: [{ id: 'bi1', weight: '40', reps: '10', done: true }],    // 400
          ex_triceps: [{ id: 'tr1', weight: '30', reps: '10', done: true }],   // 300
          ex_mystery: [{ id: 'm1', weight: '20', reps: '10', done: true }],    // 200 Uncategorized (unclassified WSE!)
        },
      }),
    ];

    const index = buildFitnessIndex(logs, defsMap, today);
    const trends = selectWeeklyAnalyticsTrends(index, '7d', today);
    expect(trends.weeks).toHaveLength(1);
    const week = trends.weeks[0];
    expect(week.status).toBe('complete');

    // Top 4 + Other = 5 entries summing exactly to total tonnage (4300kg)
    expect(week.categoryDistributionGroups).toHaveLength(5);
    expect(week.categoryDistributionGroups[4].category).toBe('Other');
    expect(week.categoryDistributionGroups[4].volume).toBe(400 + 300 + 200);
    expect(week.categoryDistributionGroups[4].underlyingCategories).toEqual(['Biceps', 'Triceps', 'Uncategorized']);
    const groupedSum = week.categoryDistributionGroups.reduce((s, g) => s + g.volume, 0);
    expect(groupedSum).toBe(week.volume);

    // Attribution coverage reflects the 1 unclassified set out of 7 eligible sets cleanly
    expect(week.attributionCoverage.totalEligibleSets).toBe(7);
    expect(week.attributionCoverage.unclassifiedSets).toBe(1);
    expect(week.attributionCoverage.coveragePercent).toBe(85.7);
  });
});
