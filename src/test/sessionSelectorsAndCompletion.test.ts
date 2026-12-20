import { describe, it, expect } from 'vitest';
import {
  calculateSessionPRs,
  computeSessionVolumeByLoadMode,
  getSessionSetCounts,
} from '../utils/sessionSelectors';
import { getProgrammedFinishStatus } from '../utils/fitnessDerivedSelectors';
import { ExerciseDefinition, ExerciseSnapshot, LegacyWorkout, Routine } from '../types/fitness';
import { makeTestRoutine, makeTestRoutineExercise } from './testFixtures';

const DEFS: ExerciseDefinition[] = [
  {
    id: 'ex-bench',
    name: 'Barbell Bench Press',
    target: 'Chest',
    primaryMuscles: ['chest'],
    secondaryMuscles: ['triceps', 'front_delts'],
    equipment: ['barbell'],
    loadMode: 'external',
    trackingMode: 'weight_reps',
    instructions: '',
    tags: [],
  },
  {
    id: 'ex-pushup',
    name: 'Push-Up',
    target: 'Chest',
    primaryMuscles: ['chest'],
    secondaryMuscles: ['triceps'],
    equipment: ['bodyweight'],
    loadMode: 'bodyweight',
    trackingMode: 'reps_only',
    instructions: '',
    tags: [],
  },
  {
    id: 'ex-dip-weighted',
    name: 'Weighted Dip',
    target: 'Chest',
    primaryMuscles: ['chest'],
    secondaryMuscles: ['triceps'],
    equipment: ['bodyweight'],
    loadMode: 'added_load',
    trackingMode: 'weight_reps',
    instructions: '',
    tags: [],
  },
  {
    id: 'ex-pullup-assist',
    name: 'Assisted Pull-Up',
    target: 'Back',
    primaryMuscles: ['lats'],
    secondaryMuscles: ['biceps'],
    equipment: ['machine'],
    loadMode: 'assistance',
    trackingMode: 'weight_reps',
    instructions: '',
    tags: [],
  },
  {
    id: 'ex-plank',
    name: 'Plank',
    target: 'Core',
    primaryMuscles: ['core'],
    secondaryMuscles: [],
    equipment: ['bodyweight'],
    loadMode: 'external', // intentionally mismatched loadMode to prove trackingMode guard blocks tonnage
    trackingMode: 'duration',
    instructions: '',
    tags: [],
  },
  {
    id: 'ex-carry',
    name: 'Sled Push',
    target: 'Legs',
    primaryMuscles: ['quads'],
    secondaryMuscles: ['glutes'],
    equipment: ['other'],
    loadMode: 'external', // intentionally external to prove distance trackingMode blocks tonnage
    trackingMode: 'distance',
    instructions: '',
    tags: [],
  },
  {
    id: 'ex-crunches',
    name: 'Crunches',
    target: 'Core',
    primaryMuscles: ['core'],
    secondaryMuscles: [],
    equipment: ['bodyweight'],
    loadMode: 'external',
    trackingMode: 'reps_only',
    instructions: '',
    tags: [],
  },
];

describe('computeSessionVolumeByLoadMode — hardened metadata & identity rules', () => {
  it('sums only completed non-warmup external weight_reps sets and excludes all other load/tracking modes', () => {
    const routine: Routine = makeTestRoutine({
      id: 'r-mixed',
      name: 'Mixed',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 'a-bench', exerciseDefinitionId: 'ex-bench', order: 0 }),
        makeTestRoutineExercise({ id: 'a-pushup', exerciseDefinitionId: 'ex-pushup', order: 1 }),
        makeTestRoutineExercise({ id: 'a-dip', exerciseDefinitionId: 'ex-dip-weighted', order: 2 }),
        makeTestRoutineExercise({ id: 'a-assist', exerciseDefinitionId: 'ex-pullup-assist', order: 3 }),
        makeTestRoutineExercise({ id: 'a-plank', exerciseDefinitionId: 'ex-plank', order: 4 }),
        makeTestRoutineExercise({ id: 'a-carry', exerciseDefinitionId: 'ex-carry', order: 5 }),
        makeTestRoutineExercise({ id: 'a-crunch', exerciseDefinitionId: 'ex-crunches', order: 6 }),
      ],
    });

    const volume = computeSessionVolumeByLoadMode(
      routine,
      {
        'a-bench': [
          { id: 'w1', weight: '60', reps: '10', done: true, setType: 'warmup' },
          { id: 's1', weight: '100', reps: '5', done: true },
          { id: 's2', weight: '100', reps: '5', done: false },
        ],
        'a-pushup': [{ id: 'p1', weight: '20', reps: '20', done: true }],
        'a-dip': [{ id: 'd1', weight: '25', reps: '10', done: true }],
        'a-assist': [{ id: 'as1', weight: '30', reps: '10', done: true }],
        'a-plank': [{ id: 'pl1', weight: '60', reps: '1', durationSeconds: 60, done: true }],
        'a-carry': [{ id: 'c1', weight: '100', reps: '1', distanceMeters: 40, done: true }],
        'a-crunch': [{ id: 'cr1', weight: '10', reps: '20', done: true }],
      },
      DEFS
    );

    expect(volume).toBe(500);
  });

  it('uses performed definition metadata for substitutions instead of stale planned snapshot', () => {
    const routine: Routine = makeTestRoutine({
      id: 'r-sub',
      name: 'Sub Test',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 'a-1', exerciseDefinitionId: 'ex-bench', order: 0 }),
      ],
    });
    const stalePlannedSnapshot: Record<string, ExerciseSnapshot> = {
      'a-1': {
        routineExerciseId: 'a-1',
        exerciseDefinitionId: 'ex-bench',
        name: 'Barbell Bench Press',
        target: 'Chest',
        primaryMuscles: ['chest'],
        secondaryMuscles: [],
        equipment: ['barbell'],
        loadMode: 'external',
        trackingMode: 'weight_reps',
      },
    };

    // Swapped external bench -> bodyweight push-up => must produce 0 external tonnage
    const bwVolume = computeSessionVolumeByLoadMode(
      routine,
      { 'a-1': [{ id: 's1', weight: '100', reps: '10', done: true }] },
      DEFS,
      { 'a-1': 'ex-pushup' },
      stalePlannedSnapshot
    );
    expect(bwVolume).toBe(0);

    // Swapped to missing unknown def => safe zero volume (never falls back to stale planned snapshot)
    const unknownSubVolume = computeSessionVolumeByLoadMode(
      routine,
      { 'a-1': [{ id: 's1', weight: '100', reps: '10', done: true }] },
      DEFS,
      { 'a-1': 'ex-deleted-never-existed' },
      stalePlannedSnapshot
    );
    expect(unknownSubVolume).toBe(0);
  });

  it('preserves archived session snapshot metadata when current definition disappeared or changed loadMode', () => {
    const archivedSnapshot: Record<string, ExerciseSnapshot> = {
      'a-old': {
        routineExerciseId: 'a-old',
        exerciseDefinitionId: 'ex-removed-from-library',
        name: 'Vintage Press',
        target: 'Chest',
        primaryMuscles: ['chest'],
        secondaryMuscles: [],
        equipment: ['barbell'],
        loadMode: 'external',
        trackingMode: 'weight_reps',
      },
    };
    const volume = computeSessionVolumeByLoadMode(
      null,
      { 'a-old': [{ id: 's1', weight: '80', reps: '5', done: true }] },
      DEFS,
      undefined,
      archivedSnapshot
    );
    expect(volume).toBe(400);

    // When snapshot recorded duration tracking, later changing current def to weight_reps must NOT inflate archived volume
    const archivedDurationSnap: Record<string, ExerciseSnapshot> = {
      'a-dur': {
        routineExerciseId: 'a-dur',
        exerciseDefinitionId: 'ex-bench',
        name: 'Timed Bench Hold',
        target: 'Chest',
        primaryMuscles: ['chest'],
        secondaryMuscles: [],
        equipment: ['barbell'],
        loadMode: 'external',
        trackingMode: 'duration',
      },
    };
    expect(
      computeSessionVolumeByLoadMode(
        null,
        { 'a-dur': [{ id: 's1', weight: '100', reps: '1', durationSeconds: 30, done: true }] },
        DEFS,
        undefined,
        archivedDurationSnap
      )
    ).toBe(0);
  });

  it('returns 0 for missing definitions without snapshot instead of fabricating external-load tonnage', () => {
    const routine: Routine = makeTestRoutine({
      id: 'r-missing',
      name: 'Missing Def',
      exerciseAssignments: [
        makeTestRoutineExercise({ id: 'a-miss', exerciseDefinitionId: 'does-not-exist', order: 0 }),
      ],
    });
    expect(
      computeSessionVolumeByLoadMode(
        routine,
        {
          'a-miss': [{ id: 's1', weight: '120', reps: '10', done: true }],
          'orphan-key': [{ id: 's2', weight: '100', reps: '10', done: true }],
        },
        DEFS
      )
    ).toBe(0);
  });
});

describe('calculateSessionPRs — hardened identity & substitution checks', () => {
  it('skips missing/unknown definitions and resolves substituted legacy workout definitions accurately', () => {
    const legacyWorkout: LegacyWorkout = {
      id: 'w-legacy',
      name: 'Legacy Push',
      badge: 'PUSH',
      type: 'push',
      exercises: [
        { id: 'le-1', exerciseDefinitionId: 'ex-bench', sets: 2, reps: '8', rest: '90s', note: '' },
        { id: 'le-missing', exerciseDefinitionId: 'ex-ghost', sets: 1, reps: '8', rest: '90s', note: '' },
      ],
    };

    const prs = calculateSessionPRs({
      workout: legacyWorkout,
      sessionSets: {
        'ex-bench': [{ id: 's1', weight: '100', reps: '5', done: true }],
        'ex-ghost': [{ id: 's2', weight: '100', reps: '5', done: true }],
      },
      exerciseDefinitions: DEFS,
      // Substituted ex-bench with bodyweight push-up => must NOT emit external bench PR
      exerciseSubstitutions: { 'le-1': 'ex-pushup' },
      getWeightPRForExercise: () => null,
    });
    expect(prs).toEqual([]);
  });
});

describe('getProgrammedFinishStatus vs getSessionSetCounts separation', () => {
  const routine: Routine = makeTestRoutine({
    id: 'r-prog',
    name: 'Programmed Test',
    exerciseAssignments: [
      makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'ex-bench', order: 0, prescribedSets: 2 }),
      makeTestRoutineExercise({ id: 'a2', exerciseDefinitionId: 'ex-pushup', order: 1, prescribedSets: 2 }),
    ],
  });

  it('handles deleted sets, manual extras, zero programmed sets, and incomplete sessions accurately', () => {
    // Deleted a row from a1 (only 1 of 2 programmed rows present)
    expect(
      getProgrammedFinishStatus(routine, {
        a1: [{ id: 's1', weight: '80', reps: '8', done: true }],
        a2: [
          { id: 'p1', weight: '', reps: '15', done: true },
          { id: 'p2', weight: '', reps: '15', done: true },
        ],
      })
    ).toEqual({
      totalProgrammedSets: 4,
      completedProgrammedSets: 3,
      remainingProgrammedSets: 1,
      hasIncompleteProgrammedSets: true,
    });

    // Manual extra set (undone) keeps programmed finish complete while logged progress tracks 5 rows
    const withExtra = {
      a1: [
        { id: 's1', weight: '80', reps: '8', done: true },
        { id: 's2', weight: '80', reps: '8', done: true },
        { id: 's3-extra', weight: '60', reps: '12', done: false },
      ],
      a2: [
        { id: 'p1', weight: '', reps: '15', done: true },
        { id: 'p2', weight: '', reps: '15', done: true },
      ],
    };
    expect(getProgrammedFinishStatus(routine, withExtra)).toEqual({
      totalProgrammedSets: 4,
      completedProgrammedSets: 4,
      remainingProgrammedSets: 0,
      hasIncompleteProgrammedSets: false,
    });
    expect(getSessionSetCounts(routine, withExtra)).toEqual({
      completedSets: 4,
      targetSets: 5,
    });

    // Zero programmed sets
    const zeroRoutine = makeTestRoutine({
      id: 'r-zero',
      name: 'Empty',
      exerciseAssignments: [],
    });
    expect(getProgrammedFinishStatus(zeroRoutine, {})).toEqual({
      totalProgrammedSets: 0,
      completedProgrammedSets: 0,
      remainingProgrammedSets: 0,
      hasIncompleteProgrammedSets: false,
    });
    expect(getSessionSetCounts(zeroRoutine, {})).toEqual({ completedSets: 0, targetSets: 0 });
  });
});
