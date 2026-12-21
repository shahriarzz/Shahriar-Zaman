import { describe, it, expect } from 'vitest';
import {
  ALL_MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
  ROLE_WEIGHTS,
  getRoleWeight,
  normalizeTargetFingerprint,
  CURATED_EXERCISE_PROFILES,
  inferMuscleProfileFromTarget,
  resolveExerciseMuscleProfile,
  selectMuscleBalanceForRange,
  selectMuscleRecovery,
  selectMuscleWorkloadContext,
} from '../utils/muscleIntelligence';
import { buildFitnessIndex } from '../utils/fitnessDerivedSelectors';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { SessionLog } from '../types/fitness';
import { makeTestExercise, makeTestSessionLog } from './testFixtures';

describe('Muscle Intelligence & Workload Recovery Analytics', () => {
  const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);

  describe('1. 15 Canonical Anatomical Taxonomy & Role Weights', () => {
    it('defines exactly 15 unique anatomical muscle groups', () => {
      expect(ALL_MUSCLE_GROUPS).toHaveLength(15);
      const unique = new Set(ALL_MUSCLE_GROUPS);
      expect(unique.size).toBe(15);
      expect(ALL_MUSCLE_GROUPS).toContain('chest');
      expect(ALL_MUSCLE_GROUPS).toContain('front_delts');
      expect(ALL_MUSCLE_GROUPS).toContain('side_delts');
      expect(ALL_MUSCLE_GROUPS).toContain('rear_delts');
      expect(ALL_MUSCLE_GROUPS).toContain('lats');
      expect(ALL_MUSCLE_GROUPS).toContain('upper_back');
      expect(ALL_MUSCLE_GROUPS).toContain('lower_back');
      expect(ALL_MUSCLE_GROUPS).toContain('biceps');
      expect(ALL_MUSCLE_GROUPS).toContain('triceps');
      expect(ALL_MUSCLE_GROUPS).toContain('forearms');
      expect(ALL_MUSCLE_GROUPS).toContain('quads');
      expect(ALL_MUSCLE_GROUPS).toContain('hamstrings');
      expect(ALL_MUSCLE_GROUPS).toContain('glutes');
      expect(ALL_MUSCLE_GROUPS).toContain('calves');
      expect(ALL_MUSCLE_GROUPS).toContain('core');
    });

    it('has human-readable labels for all 15 muscle groups', () => {
      ALL_MUSCLE_GROUPS.forEach(m => {
        expect(MUSCLE_GROUP_LABELS[m]).toBeTruthy();
      });
    });

    it('maps three involvement tiers to strict WSE weights', () => {
      expect(ROLE_WEIGHTS.primary).toBe(1.0);
      expect(ROLE_WEIGHTS.secondary_strong).toBe(0.5);
      expect(ROLE_WEIGHTS.secondary_moderate).toBe(0.25);
      expect(getRoleWeight('primary')).toBe(1.0);
      expect(getRoleWeight('secondary_strong')).toBe(0.5);
      expect(getRoleWeight('secondary_moderate')).toBe(0.25);
    });
  });

  describe('2. Fingerprint Guard & Curated Profile Matching', () => {
    it('matches built-in exercises when ID and target fingerprint match', () => {
      const e1Def = INITIAL_EXERCISE_DEFINITIONS.find(d => d.id === 'e1')!;
      const profile = resolveExerciseMuscleProfile(e1Def);

      expect(profile.source).toBe('curated');
      expect(profile.involvements).toEqual(CURATED_EXERCISE_PROFILES.e1.involvements);
    });

    it('does NOT silently apply curated profile if target has been customized', () => {
      // Modify target of built-in exercise e1 from "Upper Chest" to "Hamstring Glute"
      const modifiedDef = makeTestExercise({
        id: 'e1',
        name: 'Incline DB Press (Customized)',
        target: 'Hamstrings / Glutes',
        primaryMuscles: [],
        secondaryMuscles: [],
      });
      const profile = resolveExerciseMuscleProfile(modifiedDef);

      // Must fall back to inference, not curated e1 upper chest involvements!
      expect(profile.source).toBe('inferred');
      const involvedMuscles = profile.involvements.map(i => i.muscle);
      expect(involvedMuscles).toContain('hamstrings');
      expect(involvedMuscles).toContain('glutes');
      expect(involvedMuscles).not.toContain('chest');
    });

    it('falls back to unclassified if customized target cannot be inferred', () => {
      const unclassifiedDef = makeTestExercise({
        id: 'e1',
        name: 'Incline DB Press (Unknown Target)',
        target: 'Special Gizmo Movement',
        primaryMuscles: [],
        secondaryMuscles: [],
      });
      const profile = resolveExerciseMuscleProfile(unclassifiedDef);
      expect(profile.source).toBe('unclassified');
      expect(profile.involvements).toHaveLength(0);
    });

    it('handles custom user-created exercises via conservative inference', () => {
      const customDef = makeTestExercise({
        id: 'custom-123',
        name: 'Cable Flyes Variant',
        target: 'Chest Isolation',
        primaryMuscles: [],
        secondaryMuscles: [],
      });
      const profile = resolveExerciseMuscleProfile(customDef);
      expect(profile.source).toBe('inferred');
      expect(profile.involvements).toEqual([
        { muscle: 'chest', role: 'primary' },
      ]);
    });
  });

  describe('3. Exercise-Specific Role Mapping (Biceps Pulldown vs Row)', () => {
    it('classifies biceps as secondary_strong in wide lat pulldowns (e7)', () => {
      const e7Def = INITIAL_EXERCISE_DEFINITIONS.find(d => d.id === 'e7')!;
      const profile = resolveExerciseMuscleProfile(e7Def);
      const bicepInv = profile.involvements.find(i => i.muscle === 'biceps');

      expect(bicepInv).toBeDefined();
      expect(bicepInv?.role).toBe('secondary_strong');
    });

    it('classifies biceps as secondary_moderate in mid-back seated cable rows (e8)', () => {
      const e8Def = INITIAL_EXERCISE_DEFINITIONS.find(d => d.id === 'e8')!;
      const profile = resolveExerciseMuscleProfile(e8Def);
      const bicepInv = profile.involvements.find(i => i.muscle === 'biceps');

      expect(bicepInv).toBeDefined();
      expect(bicepInv?.role).toBe('secondary_moderate');
    });
  });

  describe('4. Attribution Coverage Accounting & Denominator Invariant', () => {
    it('counts each completed set in totalEligibleSets exactly once even for multi-muscle exercises', () => {
      // e37 (Weighted Pull-Up) has 3 dynamic muscle involvements: lats, upper_back, biceps
      const log: SessionLog = makeTestSessionLog({
        id: 'log-multi-1',
        routineId: 'test-workout',
        date: '2026-04-10',
        complete: true,
        durationMinutes: 45,
        sets: {
          e37: [
            { id: 's1', weight: '10', reps: '8', done: true },
            { id: 's2', weight: '10', reps: '8', done: true },
            { id: 's3', weight: '10', reps: '8', done: true },
          ],
        },
      });

      const index = buildFitnessIndex([log], defsMap, '2026-04-15');
      const coverage = index.muscleAttributionCoverageByDate['2026-04-10'];

      expect(coverage).toBeDefined();
      // Crucial: 3 completed sets must equal 3 in the denominator, NOT 9 (3 * 3)!
      expect(coverage.totalEligibleSets).toBe(3);
      expect(coverage.curatedSets).toBe(3);
      expect(coverage.inferredSets).toBe(0);
      expect(coverage.unclassifiedSets).toBe(0);

      // And stimulus for e37 must reflect all involvements:
      // lats: 3 * 1.0 = 3.0 WSE
      // upper_back: 3 * 0.5 = 1.5 WSE
      // biceps: 3 * 0.5 = 1.5 WSE
      const stimulus = index.muscleStimulusByDate['2026-04-10'];
      expect(stimulus.lats).toBe(3.0);
      expect(stimulus.upper_back).toBe(1.5);
      expect(stimulus.biceps).toBe(1.5);
    });

    it('tracks mixed curated, inferred, and unclassified exercises transparently', () => {
      const customDefs = createExerciseDefinitionMap([
        ...INITIAL_EXERCISE_DEFINITIONS,
        makeTestExercise({ id: 'custom-inferred', name: 'Leg Extension', target: 'Quads Isolation', primaryMuscles: [], secondaryMuscles: [] }),
        makeTestExercise({ id: 'custom-unclassified', name: 'Random Machine', target: 'Unlisted', primaryMuscles: [], secondaryMuscles: [] }),
      ]);

      const log: SessionLog = makeTestSessionLog({
        id: 'log-mixed',
        routineId: 'mixed',
        date: '2026-04-10',
        complete: true,
        durationMinutes: 40,
        sets: {
          e1: [{ id: 's1', weight: '20', reps: '10', done: true }], // Curated (1 set)
          'custom-inferred': [{ id: 's2', weight: '40', reps: '12', done: true }], // Inferred (1 set)
          'custom-unclassified': [{ id: 's3', weight: '30', reps: '10', done: true }], // Unclassified (1 set)
        },
      });

      const index = buildFitnessIndex([log], customDefs, '2026-04-15');
      const cov = index.muscleAttributionCoverageByDate['2026-04-10'];

      expect(cov.totalEligibleSets).toBe(3);
      expect(cov.curatedSets).toBe(1);
      expect(cov.inferredSets).toBe(1);
      expect(cov.unclassifiedSets).toBe(1);

      const balance = selectMuscleBalanceForRange(index, '2026-04-01', '2026-04-15');
      // Coverage = (1 curated + 1 inferred) / 3 total * 100 = 66.7%
      expect(balance.coverage.coveragePercent).toBe(66.7);
      expect(balance.coverage.unclassifiedSets).toBe(1);
    });

    it('distinguishes user_structured custom muscles from app-curated profiles', () => {
      const customStructured = makeTestExercise({
        id: 'custom-structured-1',
        name: 'My Custom Press',
        target: 'Upper Body',
        primaryMuscles: ['chest'],
        secondaryMuscles: ['triceps'],
      });
      const modifiedCurated = makeTestExercise({
        id: 'e1',
        name: 'Incline DB Press (Customized Muscles)',
        target: 'Custom Target',
        primaryMuscles: ['shoulders' as any],
        secondaryMuscles: ['core'],
      });
      expect(resolveExerciseMuscleProfile(customStructured).source).toBe('user_structured');
      expect(resolveExerciseMuscleProfile(modifiedCurated).source).toBe('user_structured');

      const customDefs = createExerciseDefinitionMap([
        ...INITIAL_EXERCISE_DEFINITIONS,
        customStructured,
        makeTestExercise({ id: 'custom-inferred-2', name: 'Leg Ext', target: 'Quads Isolation', primaryMuscles: [], secondaryMuscles: [] }),
        makeTestExercise({ id: 'custom-unclassified-2', name: 'Mystery', target: 'Unknown', primaryMuscles: [], secondaryMuscles: [] }),
      ]);
      const log: SessionLog = makeTestSessionLog({
        id: 'log-4-sources',
        routineId: 'r1',
        date: '2026-04-10',
        complete: true,
        durationMinutes: 40,
        sets: {
          e1: [{ id: 's1', weight: '20', reps: '10', done: true }], // curated
          'custom-structured-1': [{ id: 's2', weight: '30', reps: '10', done: true }, { id: 's3', weight: '30', reps: '10', done: true }], // user_structured
          'custom-inferred-2': [{ id: 's4', weight: '40', reps: '12', done: true }], // inferred
          'custom-unclassified-2': [{ id: 's5', weight: '10', reps: '10', done: true }], // unclassified
        },
      });
      const index = buildFitnessIndex([log], customDefs, '2026-04-15');
      const cov = index.muscleAttributionCoverageByDate['2026-04-10'];
      expect(cov.curatedSets).toBe(1);
      expect(cov.userStructuredSets).toBe(2);
      expect(cov.inferredSets).toBe(1);
      expect(cov.unclassifiedSets).toBe(1);
      expect(cov.totalEligibleSets).toBe(5);

      const balance = selectMuscleBalanceForRange(index, '2026-04-01', '2026-04-15');
      expect(balance.coverage.curatedSets).toBe(1);
      expect(balance.coverage.userStructuredSets).toBe(2);
      expect(balance.coverage.inferredSets).toBe(1);
      expect(balance.coverage.unclassifiedSets).toBe(1);
      expect(balance.coverage.coveragePercent).toBe(80);
    });

    it('returns coveragePercent as null when totalEligibleSets is 0 instead of false 100%', () => {
      const emptyIndex = buildFitnessIndex([], defsMap, '2026-04-15');
      const balance = selectMuscleBalanceForRange(emptyIndex, '2026-04-01', '2026-04-15');
      expect(balance.coverage.totalEligibleSets).toBe(0);
      expect(balance.coverage.coveragePercent).toBeNull();
      expect(balance.totalAttributedWSE).toBe(0);
    });
  });

  describe('5. Stimulus Consolidation & 14-Day Deterministic Residual Decay', () => {
    it('consolidates multiple sessions/exercises on the same date before applying decay', () => {
      // 2 sessions on 2026-04-10: session 1 has 2 sets of e5 (triceps), session 2 has 2 sets of e21 (triceps)
      const log1: SessionLog = makeTestSessionLog({
        id: 'log-day-1',
        routineId: 'w1',
        date: '2026-04-10',
        complete: true,
        durationMinutes: 30,
        sets: {
          e5: [
            { id: 's1', weight: '20', reps: '10', done: true },
            { id: 's2', weight: '20', reps: '10', done: true },
          ],
        },
      });

      const log2: SessionLog = makeTestSessionLog({
        id: 'log-day-2',
        routineId: 'w2',
        date: '2026-04-10',
        complete: true,
        durationMinutes: 30,
        sets: {
          e21: [
            { id: 's3', weight: '20', reps: '10', done: true },
            { id: 's4', weight: '20', reps: '10', done: true },
          ],
        },
      });

      const index = buildFitnessIndex([log1, log2], defsMap, '2026-04-15');
      expect(index.muscleStimulusByDate['2026-04-10'].triceps).toBe(4.0); // 2 + 2 = 4 WSE
    });

    it('computes exact 14-day exponential decay with 2-day half-life', () => {
      // Reference date: 2026-04-14 (day 0)
      // Day 0: 2026-04-14 -> 2^0 = 1.0
      // Day 2: 2026-04-12 -> 2^(-2/2) = 0.5
      // Day 4: 2026-04-10 -> 2^(-4/2) = 0.25
      const logDay0: SessionLog = makeTestSessionLog({
        id: 'log-d0',
        routineId: 'w',
        date: '2026-04-14',
        complete: true,
        durationMinutes: 30,
        sets: {
          e5: [{ id: 's1', weight: '20', reps: '10', done: true }], // 1 set triceps = 1.0 WSE
        },
      });

      const logDay2: SessionLog = makeTestSessionLog({
        id: 'log-d2',
        routineId: 'w',
        date: '2026-04-12',
        complete: true,
        durationMinutes: 30,
        sets: {
          e5: [{ id: 's2', weight: '20', reps: '10', done: true }], // 1 set triceps = 1.0 WSE
        },
      });

      const logDay4: SessionLog = makeTestSessionLog({
        id: 'log-d4',
        routineId: 'w',
        date: '2026-04-10',
        complete: true,
        durationMinutes: 30,
        sets: {
          e5: [{ id: 's3', weight: '20', reps: '10', done: true }], // 1 set triceps = 1.0 WSE
        },
      });

      const index = buildFitnessIndex([logDay0, logDay2, logDay4], defsMap, '2026-04-14');
      const recovery = selectMuscleRecovery(index, '2026-04-14');
      const tricepItem = recovery.items.find(i => i.muscle === 'triceps')!;

      // Residual = 1.0 * 1.0 + 1.0 * 0.5 + 1.0 * 0.25 = 1.75
      expect(tricepItem.residualStimulus).toBe(1.75);
      expect(tricepItem.recentStimulus).toBe(3.0); // un-decayed total
      expect(tricepItem.relativeLabel).toBe('Today');
    });

    it('excludes sessions older than 13 days from 14-day recovery window while preserving lifetime date', () => {
      // 20 days ago: 2026-03-25
      const oldLog: SessionLog = makeTestSessionLog({
        id: 'log-old',
        routineId: 'w',
        date: '2026-03-25',
        complete: true,
        durationMinutes: 30,
        sets: {
          e31: [{ id: 's1', weight: '50', reps: '15', done: true }], // calves
        },
      });

      const index = buildFitnessIndex([oldLog], defsMap, '2026-04-14');
      const recovery = selectMuscleRecovery(index, '2026-04-14');
      const calfItem = recovery.items.find(i => i.muscle === 'calves')!;

      expect(calfItem.residualStimulus).toBe(0);
      expect(calfItem.lastTrainedInWindow).toBeNull();
      expect(calfItem.relativeLabel).toBe('No recent history');
      // Crucial: Lifetime last trained date is still preserved!
      expect(calfItem.lifetimeLastTrainedDate).toBe('2026-03-25');
    });
  });

  describe('6. 15-Group View All & Zero-Exposure Differentiation', () => {
    it('includes all 15 anatomical groups in allGroups with 0 WSE for unaddressed groups', () => {
      // Only Chest was trained
      const chestLog: SessionLog = makeTestSessionLog({
        id: 'log-chest-only',
        routineId: 'w',
        date: '2026-04-10',
        complete: true,
        durationMinutes: 30,
        sets: {
          e12: [{ id: 's1', weight: '30', reps: '10', done: true }], // Pec Deck: chest + front_delts
        },
      });

      const index = buildFitnessIndex([chestLog], defsMap, '2026-04-14');
      const balance = selectMuscleBalanceForRange(index, '2026-04-01', '2026-04-14');

      expect(balance.allGroups).toHaveLength(15);
      const calvesGroup = balance.allGroups.find(g => g.muscle === 'calves');
      expect(calvesGroup).toBeDefined();
      expect(calvesGroup?.wse).toBe(0);
      expect(calvesGroup?.sharePercent).toBe(0);
    });
  });

  describe('7. Canonical Invariant Parity Verification', () => {
    it('preserves existing volumeByMuscle, setsByMuscle, frequencyByMuscle, PRs, and streaks identically', () => {
      const logs: SessionLog[] = [
        makeTestSessionLog({
          id: 'log-1',
          routineId: 'push-a',
          date: '2026-04-10',
          complete: true,
          durationMinutes: 45,
          sets: {
            e1: [
              { id: 's1', weight: '24', reps: '10', done: true },
              { id: 's2', weight: '26', reps: '8', done: true },
            ],
          },
        }),
        makeTestSessionLog({
          id: 'log-2',
          routineId: 'pull-a',
          date: '2026-04-11',
          complete: true,
          durationMinutes: 40,
          sets: {
            e7: [
              { id: 's3', weight: '60', reps: '10', done: true },
            ],
          },
        }),
      ];

      const index = buildFitnessIndex(logs, defsMap, '2026-04-12');

      // Legacy broad categories
      expect(index.volumeByMuscle.Chest).toBe(24 * 10 + 26 * 8); // 448
      expect(index.volumeByMuscle.Back).toBe(60 * 10); // 600
      expect(index.setsByMuscle.Chest).toBe(2);
      expect(index.setsByMuscle.Back).toBe(1);
      expect(index.lifetimeStats.currentStreak).toBe(2);
      expect(index.weightPRs.length).toBeGreaterThan(0);
    });
  });

  describe('8. Conservative Back Region Inference Regressions', () => {
    it('classifies "Lower Back" specifically as lower_back without generic upper_back or lats', () => {
      const profile = inferMuscleProfileFromTarget('Lower Back');
      expect(profile.source).toBe('inferred');
      const muscles = profile.involvements.map(i => i.muscle);
      expect(muscles).toEqual(['lower_back']);
      expect(profile.involvements[0].role).toBe('primary');
      expect(muscles).not.toContain('upper_back');
      expect(muscles).not.toContain('lats');
    });

    it('classifies "Upper Back" specifically as upper_back without generic lats fallback', () => {
      const profile = inferMuscleProfileFromTarget('Upper Back');
      expect(profile.source).toBe('inferred');
      const muscles = profile.involvements.map(i => i.muscle);
      expect(muscles).toEqual(['upper_back']);
      expect(profile.involvements[0].role).toBe('primary');
      expect(muscles).not.toContain('lats');
      expect(muscles).not.toContain('lower_back');
    });

    it('applies generic-back fallback to "Back" because no specific region was identified', () => {
      const profile = inferMuscleProfileFromTarget('Back');
      expect(profile.source).toBe('inferred');
      const muscles = profile.involvements.map(i => i.muscle);
      expect(muscles).toContain('upper_back');
      expect(muscles).toContain('lats');
      expect(muscles).not.toContain('lower_back');
    });

    it('classifies "Hamstrings/Back" with primary hamstrings and fallback back attribution without lower_back', () => {
      const profile = inferMuscleProfileFromTarget('Hamstrings/Back');
      expect(profile.source).toBe('inferred');
      const muscles = profile.involvements.map(i => i.muscle);
      expect(muscles).toContain('hamstrings');
      expect(muscles).toContain('upper_back');
      expect(muscles).toContain('lats');
      expect(muscles).not.toContain('lower_back');
    });
  });

  describe('9. Deterministic Date Validation & Error Rejection Contract', () => {
    const emptyIndex = {
      muscleStimulusByDate: {},
      lifetimeLastTrainedDateByMuscle: {} as any,
    };

    it('rejects missing or falsy reference dates with TypeError', () => {
      expect(() => selectMuscleRecovery(emptyIndex, '' as any)).toThrow(TypeError);
      expect(() => selectMuscleRecovery(emptyIndex, null as any)).toThrow(TypeError);
      expect(() => selectMuscleRecovery(emptyIndex, undefined as any)).toThrow(TypeError);
    });

    it('rejects invalid date format strings with RangeError', () => {
      expect(() => selectMuscleRecovery(emptyIndex, 'not-a-date')).toThrow(RangeError);
      expect(() => selectMuscleRecovery(emptyIndex, '2026/04/14')).toThrow(RangeError);
      expect(() => selectMuscleRecovery(emptyIndex, '2026-4-14')).toThrow(RangeError);
    });

    it('rejects calendar-invalid dates (e.g. Feb 31 or April 31) with RangeError', () => {
      expect(() => selectMuscleRecovery(emptyIndex, '2026-02-31')).toThrow(RangeError);
      expect(() => selectMuscleRecovery(emptyIndex, '2026-04-31')).toThrow(RangeError);
    });

    it('rejects invalid Date instances with RangeError', () => {
      expect(() => selectMuscleRecovery(emptyIndex, new Date('invalid'))).toThrow(RangeError);
    });

    it('is purely deterministic: identical inputs yield identical outputs', () => {
      const res1 = selectMuscleRecovery(emptyIndex, '2026-04-14');
      const res2 = selectMuscleRecovery(emptyIndex, '2026-04-14');
      expect(res1).toEqual(res2);
      expect(res1.referenceDate).toBe('2026-04-14');
      expect(res1.windowEndDate).toBe('2026-04-14');
      expect(res1.windowStartDate).toBe('2026-04-01');
      expect(res1.maxResidualStimulus).toBe(0);
    });

    it('preserves small residual values with full precision, distinguishing genuine small exposure from true zero', () => {
      // 1 set of moderate secondary (0.25 WSE) trained 13 days ago (decay = 2^(-13/2) = 0.0110485)
      // 0.25 * 0.0110485 = 0.0027621 WSE -> would round to 0.00 if rounded prematurely
      const rawResidual = 0.25 * Math.pow(2, -13 / 2);
      const smallIndex = {
        muscleStimulusByDate: {
          '2026-04-01': { side_delts: 0.25 } as any,
        },
        lifetimeLastTrainedDateByMuscle: { side_delts: '2026-04-01' } as any,
      };
      const res = selectMuscleRecovery(smallIndex, '2026-04-14');
      const sideDelts = res.items.find(i => i.muscle === 'side_delts')!;
      const calves = res.items.find(i => i.muscle === 'calves')!;

      // True zero vs small positive
      expect(calves.residualStimulus).toBe(0);
      expect(sideDelts.residualStimulus).toBeCloseTo(rawResidual, 6);
      expect(sideDelts.residualStimulus).toBeGreaterThan(0);

      // maxResidualStimulus retains full precision and is strictly positive
      expect(res.maxResidualStimulus).toBeCloseTo(rawResidual, 6);
      expect(res.maxResidualStimulus).toBeGreaterThan(0);

      // Display rounding remains formatted to 2 decimals
      expect(sideDelts.residualStimulus.toFixed(2)).toBe('0.00');
    });

    it('orders muscles by exact floating-point value when rounded 2-decimal display values are identical', () => {
      // Muscle A has 0.0040 WSE residual; Muscle B has 0.0015 WSE residual
      // Both round to "0.00" via toFixed(2), but Muscle A must be ranked ahead of Muscle B
      const compareIndex = {
        muscleStimulusByDate: {
          '2026-04-01': {
            chest: 0.362, // 0.362 * 2^(-13/2) ≈ 0.00400
            lats: 0.136,  // 0.136 * 2^(-13/2) ≈ 0.00150
          } as any,
        },
        lifetimeLastTrainedDateByMuscle: { chest: '2026-04-01', lats: '2026-04-01' } as any,
      };
      const res = selectMuscleRecovery(compareIndex, '2026-04-14');
      const chestItem = res.items.find(i => i.muscle === 'chest')!;
      const latsItem = res.items.find(i => i.muscle === 'lats')!;

      expect(chestItem.residualStimulus.toFixed(2)).toBe('0.00');
      expect(latsItem.residualStimulus.toFixed(2)).toBe('0.00');
      expect(chestItem.residualStimulus).toBeGreaterThan(latsItem.residualStimulus);

      // Top item must be chest because of exact unrounded ordering
      expect(res.items[0].muscle).toBe('chest');
      expect(res.items[1].muscle).toBe('lats');
    });

    it('strictly validates selectMuscleBalanceForRange dates and rejects invalid format and calendar dates', () => {
      const balanceIndex = {
        muscleStimulusByDate: {},
        muscleAttributionCoverageByDate: {},
      };

      // Type validation
      expect(() => selectMuscleBalanceForRange(balanceIndex, null as any, '2026-04-14')).toThrow(TypeError);
      expect(() => selectMuscleBalanceForRange(balanceIndex, '2026-04-01', undefined as any)).toThrow(TypeError);

      // Format validation
      expect(() => selectMuscleBalanceForRange(balanceIndex, '04-01-2026', '2026-04-14')).toThrow(RangeError);
      expect(() => selectMuscleBalanceForRange(balanceIndex, '2026-04-01', 'not-a-date')).toThrow(RangeError);

      // Calendar validity
      expect(() => selectMuscleBalanceForRange(balanceIndex, '2026-02-30', '2026-04-14')).toThrow(RangeError);
      expect(() => selectMuscleBalanceForRange(balanceIndex, '2026-04-01', '2026-04-31')).toThrow(RangeError);

      // Reversed range (startDate > endDate)
      expect(() => selectMuscleBalanceForRange(balanceIndex, '2026-04-15', '2026-04-14')).toThrow(RangeError);
      expect(() => selectMuscleBalanceForRange(balanceIndex, '2026-05-01', '2026-04-01')).toThrow(
        /Invalid date range: startDate .* is after endDate/
      );
    });

    it('selectMuscleBalanceForRange correctly evaluates inclusive boundary dates', () => {
      const balanceIndex = {
        muscleStimulusByDate: {
          '2026-04-01': { chest: 1.0 } as any, // start boundary
          '2026-04-07': { triceps: 0.5 } as any, // inside
          '2026-04-14': { lats: 2.0 } as any, // end boundary
          '2026-04-15': { calves: 1.0 } as any, // outside
        },
        muscleAttributionCoverageByDate: {
          '2026-04-01': { curatedSets: 1, userStructuredSets: 0, inferredSets: 0, unclassifiedSets: 0, totalEligibleSets: 1 },
          '2026-04-07': { curatedSets: 1, userStructuredSets: 0, inferredSets: 0, unclassifiedSets: 0, totalEligibleSets: 1 },
          '2026-04-14': { curatedSets: 2, userStructuredSets: 0, inferredSets: 0, unclassifiedSets: 0, totalEligibleSets: 2 },
          '2026-04-15': { curatedSets: 1, userStructuredSets: 0, inferredSets: 0, unclassifiedSets: 0, totalEligibleSets: 1 },
        },
      };

      const result = selectMuscleBalanceForRange(balanceIndex, '2026-04-01', '2026-04-14');
      expect(result.totalAttributedWSE).toBe(3.5); // 1.0 + 0.5 + 2.0
      expect(result.coverage.totalEligibleSets).toBe(4); // 1 + 1 + 2 (excludes 2026-04-15)

      const calves = result.allGroups.find(g => g.muscle === 'calves')!;
      expect(calves.wse).toBe(0); // 2026-04-15 excluded
    });
  });

  describe('10. Curated Profile Registry Quality Audit & Muscle Uniqueness', () => {
    const validRoles = new Set(['primary', 'secondary_strong', 'secondary_moderate']);

    it('contains all 41 built-in exercise profiles without duplicates or stabilizer inflation', () => {
      const profileKeys = Object.keys(CURATED_EXERCISE_PROFILES);
      expect(profileKeys.length).toBe(41);

      profileKeys.forEach(exId => {
        const profile = CURATED_EXERCISE_PROFILES[exId];
        const def = INITIAL_EXERCISE_DEFINITIONS.find(d => d.id === exId);
        expect(def).toBeDefined();

        // Target fingerprint matches definition
        expect(profile.targetFingerprint).toBe(normalizeTargetFingerprint(def!.target));

        // Must have at least 1 involvement
        expect(profile.involvements.length).toBeGreaterThan(0);

        // Exactly one primary muscle per profile
        const primaries = profile.involvements.filter(i => i.role === 'primary');
        expect(primaries).toHaveLength(1);

        // Muscle uniqueness within profile (no duplicates)
        const seenMuscles = new Set<string>();
        profile.involvements.forEach(inv => {
          expect(seenMuscles.has(inv.muscle)).toBe(false);
          seenMuscles.add(inv.muscle);

          // Role validity
          expect(validRoles.has(inv.role)).toBe(true);

          // Valid canonical muscle group
          expect(ALL_MUSCLE_GROUPS).toContain(inv.muscle);
        });
      });
    });

    it('enforces audited biomechanical role changes for e2, e7, e9, e10, e15, e18, e22, e25, and e33', () => {
      // e2: DB Shoulder Press (side_delts reassessed to secondary_moderate)
      const e2 = CURATED_EXERCISE_PROFILES['e2'];
      expect(e2.involvements).toEqual([
        { muscle: 'front_delts', role: 'primary' },
        { muscle: 'triceps', role: 'secondary_strong' },
        { muscle: 'side_delts', role: 'secondary_moderate' },
      ]);

      // e7: Lat Pulldown Wide (upper_back reassessed to secondary_moderate)
      const e7 = CURATED_EXERCISE_PROFILES['e7'];
      expect(e7.involvements).toEqual([
        { muscle: 'lats', role: 'primary' },
        { muscle: 'biceps', role: 'secondary_strong' },
        { muscle: 'upper_back', role: 'secondary_moderate' },
      ]);

      // e9: Face Pulls (side_delts removed; posterior deltoid primary + upper back synergist)
      const e9 = CURATED_EXERCISE_PROFILES['e9'];
      expect(e9.involvements).toEqual([
        { muscle: 'rear_delts', role: 'primary' },
        { muscle: 'upper_back', role: 'secondary_strong' },
      ]);
      expect(e9.involvements.some(i => i.muscle === 'side_delts')).toBe(false);

      // e10: Straight-Arm Pulldown (triceps removed; pure shoulder extension)
      const e10 = CURATED_EXERCISE_PROFILES['e10'];
      expect(e10.involvements).toEqual([
        { muscle: 'lats', role: 'primary' },
        { muscle: 'upper_back', role: 'secondary_moderate' },
      ]);
      expect(e10.involvements.some(i => i.muscle === 'triceps')).toBe(false);

      // e15: Romanian Deadlift (lower_back reassessed to secondary_moderate due to isometric erector role)
      const e15 = CURATED_EXERCISE_PROFILES['e15'];
      expect(e15.involvements).toEqual([
        { muscle: 'hamstrings', role: 'primary' },
        { muscle: 'glutes', role: 'secondary_strong' },
        { muscle: 'lower_back', role: 'secondary_moderate' },
      ]);

      // e18: Machine Shoulder Press (side_delts reassessed to secondary_moderate)
      const e18 = CURATED_EXERCISE_PROFILES['e18'];
      expect(e18.involvements).toEqual([
        { muscle: 'front_delts', role: 'primary' },
        { muscle: 'triceps', role: 'secondary_strong' },
        { muscle: 'side_delts', role: 'secondary_moderate' },
      ]);

      // e22: Reverse BB Curl (biceps reassessed to secondary_moderate due to pronated mechanical disadvantage)
      const e22 = CURATED_EXERCISE_PROFILES['e22'];
      expect(e22.involvements).toEqual([
        { muscle: 'forearms', role: 'primary' },
        { muscle: 'biceps', role: 'secondary_moderate' },
      ]);

      // e25: Single-Arm Cable Fly (verified rear delt reverse fly from Pull Day B)
      const e25 = CURATED_EXERCISE_PROFILES['e25'];
      expect(e25.targetFingerprint).toBe('rear delts');
      expect(e25.involvements).toEqual([
        { muscle: 'rear_delts', role: 'primary' },
        { muscle: 'upper_back', role: 'secondary_moderate' },
      ]);
      expect(e25.involvements.some(i => i.muscle === 'chest')).toBe(false);

      // e33: Behind-Back Curls (forearms only; biceps removed)
      const e33 = CURATED_EXERCISE_PROFILES['e33'];
      expect(e33.involvements).toEqual([
        { muscle: 'forearms', role: 'primary' },
      ]);
      expect(e33.involvements.some(i => i.muscle === 'biceps')).toBe(false);
    });

    it('confirms e33 does not attribute any stimulus to biceps in workout logging', () => {
      const e33Def = INITIAL_EXERCISE_DEFINITIONS.find(d => d.id === 'e33')!;
      expect(e33Def.name).toBe('Behind-Back Curls');
      expect(e33Def.target).toBe('Inner Forearm');

      const profile = resolveExerciseMuscleProfile(e33Def);
      expect(profile.source).toBe('curated');
      expect(profile.involvements.map(i => i.muscle)).toEqual(['forearms']);
      expect(profile.involvements.some(i => i.muscle === 'biceps')).toBe(false);

      const log: SessionLog = makeTestSessionLog({
        id: 'log-e33',
        routineId: 'w',
        date: '2026-04-10',
        complete: true,
        durationMinutes: 20,
        sets: {
          e33: [
            { id: 's1', weight: '30', reps: '15', done: true },
            { id: 's2', weight: '30', reps: '15', done: true },
          ],
        },
      });

      const index = buildFitnessIndex([log], defsMap, '2026-04-14');
      const balance = selectMuscleBalanceForRange(index, '2026-04-01', '2026-04-14');
      const bicepsGroup = balance.allGroups.find(g => g.muscle === 'biceps')!;
      const forearmGroup = balance.allGroups.find(g => g.muscle === 'forearms')!;

      // 2 sets of e33 should attribute 2.0 WSE to forearms and exactly 0 WSE to biceps
      expect(forearmGroup.wse).toBe(2.0);
      expect(bicepsGroup.wse).toBe(0);
    });

    it('confirms e25 matches verified definition and does not attribute chest', () => {
      const e25Def = INITIAL_EXERCISE_DEFINITIONS.find(d => d.id === 'e25')!;
      expect(e25Def.name).toBe('Single-Arm Cable Fly');
      expect(e25Def.target).toBe('Rear Delts');

      const profile = resolveExerciseMuscleProfile(e25Def);
      expect(profile.source).toBe('curated');
      expect(profile.involvements.find(i => i.muscle === 'rear_delts')?.role).toBe('primary');
      expect(profile.involvements.find(i => i.muscle === 'upper_back')?.role).toBe('secondary_moderate');
      expect(profile.involvements.some(i => i.muscle === 'chest')).toBe(false);
    });

    it('keeps ambiguous and non-muscle targets unclassified without inventing secondary involvement', () => {
      const ambiguousCases = ['Cardio', 'Full Body', 'Mobility', 'Warmup', 'Warm-Up', 'Conditioning', 'Stretching', 'General', 'Unknown', 'Recovery'];
      ambiguousCases.forEach(target => {
        const result = inferMuscleProfileFromTarget(target);
        expect(result.source).toBe('unclassified');
        expect(result.involvements).toEqual([]);
      });

      // Specific target words do not invent unmentioned secondary muscles
      const bicepsOnly = inferMuscleProfileFromTarget('Biceps');
      expect(bicepsOnly.source).toBe('inferred');
      expect(bicepsOnly.involvements).toEqual([{ muscle: 'biceps', role: 'primary' }]);

      const latsOnly = inferMuscleProfileFromTarget('Lats');
      expect(latsOnly.source).toBe('inferred');
      expect(latsOnly.involvements).toEqual([{ muscle: 'lats', role: 'primary' }]);

      const chestOnly = inferMuscleProfileFromTarget('Chest');
      expect(chestOnly.source).toBe('inferred');
      expect(chestOnly.involvements).toEqual([{ muscle: 'chest', role: 'primary' }]);
    });

    it('safely falls back to inference when exercise target was modified', () => {
      const modifiedDef = makeTestExercise({
        id: 'e1',
        name: 'Incline DB Press',
        target: 'Biceps Isolation', // modified from 'Upper Chest'
        primaryMuscles: [],
        secondaryMuscles: [],
      });
      const resolved = resolveExerciseMuscleProfile(modifiedDef);
      expect(resolved.source).toBe('inferred');
      expect(resolved.involvements.map(i => i.muscle)).toContain('biceps');
    });
  });

  describe('11. Top 6 Groups vs Full 15 Groups Separation Contract', () => {
    it('returns top 6 ranked in groups and full 15 in allGroups', () => {
      const log: SessionLog = makeTestSessionLog({
        id: 'log-full',
        routineId: 'w',
        date: '2026-04-10',
        complete: true,
        durationMinutes: 45,
        sets: {
          e1: [{ id: 's1', weight: '60', reps: '10', done: true }],
          e7: [{ id: 's2', weight: '50', reps: '10', done: true }],
          e14: [{ id: 's3', weight: '30', reps: '10', done: true }],
          e15: [{ id: 's4', weight: '80', reps: '10', done: true }],
        },
      });

      const index = buildFitnessIndex([log], defsMap, '2026-04-14');
      const balance = selectMuscleBalanceForRange(index, '2026-04-01', '2026-04-14');

      expect(balance.groups).toHaveLength(6);
      expect(balance.allGroups).toHaveLength(15);
      // groups is exactly the top 6 slice of allGroups
      expect(balance.groups).toEqual(balance.allGroups.slice(0, 6));
      // sharePercent across all 15 groups represents distribution summing to ~100%
      const totalShare = balance.allGroups.reduce((sum, g) => sum + g.sharePercent, 0);
      expect(totalShare).toBeCloseTo(100, 0);
    });
  });

  describe('12. 7D / 14D / 28D Raw WSE Workload Context Contract (D5)', () => {
    it('computes equal-length 7D/14D/28D raw completed WSE totals and guards prior-zero baseline', () => {
      // referenceDate = 2026-04-28
      // 7D current: 2026-04-22..2026-04-28, prior: 2026-04-15..2026-04-21
      // 14D current: 2026-04-15..2026-04-28, prior: 2026-04-01..2026-04-14
      const logs: SessionLog[] = [
        makeTestSessionLog({
          id: 'l-cur-7d',
          routineId: 'w',
          date: '2026-04-26',
          complete: true,
          durationMinutes: 40,
          sets: {
            e5: [
              { id: 's1', weight: '20', reps: '12', done: true }, // Triceps: 1.0 WSE each
              { id: 's2', weight: '20', reps: '12', done: true },
              { id: 's3', weight: '20', reps: '12', done: true },
            ],
          },
        }),
        makeTestSessionLog({
          id: 'l-prior-7d',
          routineId: 'w',
          date: '2026-04-18',
          complete: true,
          durationMinutes: 40,
          sets: {
            e5: [
              { id: 's4', weight: '20', reps: '12', done: true },
              { id: 's5', weight: '20', reps: '12', done: true },
            ],
          },
        }),
      ];

      const index = buildFitnessIndex(logs, defsMap, '2026-04-28');
      const ctx = selectMuscleWorkloadContext(index, '2026-04-28');

      // 7D: current 3.0 WSE vs prior 2.0 WSE => +50% valid change
      expect(ctx.window7d.current.totalAttributedWSE).toBe(3);
      expect(ctx.window7d.previous.totalAttributedWSE).toBe(2);
      expect(ctx.window7d.comparisonStatus).toBe('valid');
      expect(ctx.window7d.changePct).toBe(50);

      // 14D: current (Apr 15..28) has 5.0 WSE, prior (Apr 01..14) has 0 => new_activity (changePct null, no +100% invention)
      expect(ctx.window14d.current.totalAttributedWSE).toBe(5);
      expect(ctx.window14d.previous.totalAttributedWSE).toBe(0);
      expect(ctx.window14d.comparisonStatus).toBe('new_activity');
      expect(ctx.window14d.changePct).toBeNull();
    });
  });
});
