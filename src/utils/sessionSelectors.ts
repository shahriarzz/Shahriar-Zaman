import {
  ExerciseDefinition,
  ExerciseSnapshot,
  LegacyWorkout,
  ResolvedRoutineExercise,
  Routine,
  SetLog,
} from '../types/fitness';
import {
  createExerciseDefinitionMap,
  resolveExerciseLoadMode,
  resolveRoutineExercise,
  resolveWorkoutExercise,
} from './exerciseResolver';
import {
  calculateE1RM,
  calculateSetsVolume,
  parseStrictReps,
  parseStrictWeight,
} from './fitnessCalculations';
import {
  E1RMPRRecord,
  WeightPRRecord,
  getProgrammedFinishStatus,
  isNewPersonalBest,
} from './fitnessDerivedSelectors';

export interface SessionPR {
  exerciseDefinitionId: string;
  name: string;
  weight: number;
  reps: string;
  isNew: boolean;
  isWeightPR?: boolean;
  isE1RMPR?: boolean;
}

export interface CalculateSessionPRsParams {
  routine?: Routine | LegacyWorkout;
  workout?: Routine | LegacyWorkout;
  sessionSets: Record<string, SetLog[]>;
  exerciseDefinitions: ExerciseDefinition[];
  exerciseSubstitutions?: Record<string, string>;
  getWeightPRForExercise: (exDefId: string) => WeightPRRecord | null;
  getE1RMPRForExercise?: (exDefId: string) => E1RMPRRecord | null;
}

export function isRoutineShape(target: Routine | LegacyWorkout | null | undefined): target is Routine {
  return Boolean(target && 'exerciseAssignments' in target && Array.isArray(target.exerciseAssignments));
}

/**
 * Pure evaluator for session qualifying PRs against pre-session canonical history.
 * Must be executed BEFORE persisting the session via addLog() so comparisons
 * evaluate today's performance against historical records rather than against itself.
 */
export function calculateSessionPRs({
  routine,
  workout,
  sessionSets,
  exerciseDefinitions,
  exerciseSubstitutions,
  getWeightPRForExercise,
  getE1RMPRForExercise,
}: CalculateSessionPRsParams): SessionPR[] {
  const target = routine ?? workout;
  if (!target) return [];

  const defsMap = createExerciseDefinitionMap(exerciseDefinitions);
  const aggregatedByDefId = new Map<string, { exName: string; validDoneToday: { w: number; r: number }[] }>();

  const collectAssignment = (assignmentKey: string, performedDefId: string, resolvedEx: ResolvedRoutineExercise) => {
    if (resolveExerciseLoadMode(resolvedEx) !== 'external') return;
    if (resolvedEx.trackingMode && resolvedEx.trackingMode !== 'weight_reps') return;
    const todaySets = sessionSets[assignmentKey] || [];
    const validDoneToday: { w: number; r: number }[] = [];
    todaySets.forEach((s) => {
      if (!s.done || s.setType === 'warmup') return;
      const w = parseStrictWeight(s.weight, 0.0001, 5000);
      const r = parseStrictReps(s.reps, 1, 1000);
      if (w !== null && r !== null) {
        validDoneToday.push({ w, r });
      }
    });
    if (validDoneToday.length === 0) return;

    const existing = aggregatedByDefId.get(performedDefId);
    if (existing) {
      existing.validDoneToday.push(...validDoneToday);
    } else {
      aggregatedByDefId.set(performedDefId, {
        exName: resolvedEx.name || 'Exercise',
        validDoneToday,
      });
    }
  };

  if (isRoutineShape(target)) {
    target.exerciseAssignments.forEach((assignment) => {
      const performedDefId = exerciseSubstitutions?.[assignment.id] || assignment.exerciseDefinitionId;
      const resolvedEx = resolveRoutineExercise(assignment, defsMap, performedDefId);
      collectAssignment(assignment.id, performedDefId, resolvedEx);
    });
  } else if (target && 'exercises' in target && Array.isArray(target.exercises)) {
    target.exercises.forEach((ex) => {
      const performedDefId = exerciseSubstitutions?.[ex.id] || ex.exerciseDefinitionId;
      const resolvedEx = resolveWorkoutExercise(ex, defsMap);
      collectAssignment(ex.exerciseDefinitionId, performedDefId, resolvedEx);
    });
  }

  const prs: SessionPR[] = [];

  aggregatedByDefId.forEach(({ exName, validDoneToday }, exDefId) => {
    let todayMaxWeight = 0;
    let todayMaxReps = 0;
    validDoneToday.forEach(({ w, r }) => {
      if (w > todayMaxWeight) {
        todayMaxWeight = w;
        todayMaxReps = r;
      } else if (w === todayMaxWeight && r > todayMaxReps) {
        todayMaxReps = r;
      }
    });

    if (todayMaxWeight <= 0) return;

    let todayMaxE1RM = 0;
    let bestE1RMWeight = 0;
    let bestE1RMReps = 0;
    validDoneToday.forEach(({ w, r }) => {
      const e1rm = calculateE1RM(w, r);
      if (e1rm > todayMaxE1RM) {
        todayMaxE1RM = e1rm;
        bestE1RMWeight = w;
        bestE1RMReps = r;
      }
    });

    const prevWeightPR = getWeightPRForExercise(exDefId);
    const prevE1RMPR = getE1RMPRForExercise ? getE1RMPRForExercise(exDefId) : null;

    const hasWeightHistory = !!prevWeightPR && prevWeightPR.weight > 0;
    const hasE1RMHistory = !!prevE1RMPR && prevE1RMPR.maxEpley > 0;
    const hasHistory = hasWeightHistory || hasE1RMHistory;

    if (!hasHistory) {
      prs.push({
        exerciseDefinitionId: exDefId,
        name: exName,
        weight: todayMaxWeight,
        reps: String(todayMaxReps),
        isNew: true,
        isWeightPR: true,
        isE1RMPR: true,
      });
      return;
    }

    const isWeightPR = isNewPersonalBest({ weight: todayMaxWeight, reps: todayMaxReps }, prevWeightPR);
    const prevMaxE1 =
      prevE1RMPR?.maxEpley ??
      (prevWeightPR && prevWeightPR.weight > 0 ? calculateE1RM(prevWeightPR.weight, prevWeightPR.reps) : 0);
    const isE1RMPR = prevMaxE1 > 0 ? todayMaxE1RM > prevMaxE1 : todayMaxE1RM > 0;

    if (isWeightPR || isE1RMPR) {
      if (isWeightPR) {
        prs.push({
          exerciseDefinitionId: exDefId,
          name: exName,
          weight: todayMaxWeight,
          reps: String(todayMaxReps),
          isNew: false,
          isWeightPR: true,
          isE1RMPR,
        });
      } else {
        prs.push({
          exerciseDefinitionId: exDefId,
          name: exName,
          weight: bestE1RMWeight,
          reps: String(bestE1RMReps),
          isNew: false,
          isWeightPR: false,
          isE1RMPR: true,
        });
      }
    }
  });

  return prs;
}

export function getSessionSetCounts(
  workout: Routine | LegacyWorkout | null | undefined,
  sessionSets: Record<string, SetLog[]>
): { completedSets: number; targetSets: number } {
  if (!workout) {
    return { completedSets: 0, targetSets: 0 };
  }

  let completedSets = 0;
  let targetSets = 0;

  if (isRoutineShape(workout)) {
    workout.exerciseAssignments.forEach((ex) => {
      const setsForEx = sessionSets[ex.id] || [];
      const exCompleted = setsForEx.filter((s) => s?.done === true).length;
      const prescribedCount =
        Array.isArray(ex.setPrescriptions) && ex.setPrescriptions.length > 0
          ? ex.setPrescriptions.length
          : ex.prescribedSets || 0;
      const exTarget = Math.max(prescribedCount, setsForEx.length);
      completedSets += exCompleted;
      targetSets += exTarget;
    });
  } else if ('exercises' in workout && Array.isArray(workout.exercises)) {
    workout.exercises.forEach((ex) => {
      const setsForEx = sessionSets[ex.exerciseDefinitionId] || [];
      const exCompleted = setsForEx.filter((s) => s?.done === true).length;
      const exTarget = Math.max(ex.sets || 0, setsForEx.length);
      completedSets += exCompleted;
      targetSets += exTarget;
    });
  }

  return { completedSets, targetSets };
}

export function areAllProgrammedSetsDone(
  workout: Routine | LegacyWorkout | null | undefined,
  sessionSets: Record<string, SetLog[]>
): boolean {
  const status = getProgrammedFinishStatus(workout, sessionSets);
  return status.totalProgrammedSets > 0 && !status.hasIncompleteProgrammedSets;
}

export function computeSessionVolumeByLoadMode(
  workout: Routine | LegacyWorkout | null | undefined,
  sessionSets: Record<string, SetLog[]>,
  exerciseDefinitions: ExerciseDefinition[],
  exerciseSubstitutions?: Record<string, string>,
  exerciseSnapshots?: Record<string, ExerciseSnapshot>
): number {
  if (!sessionSets) return 0;
  const defsMap = createExerciseDefinitionMap(exerciseDefinitions);
  let total = 0;

  Object.entries(sessionSets).forEach(([assignmentKey, sets]) => {
    if (!Array.isArray(sets) || sets.length === 0) return;

    let performedDefId = exerciseSubstitutions?.[assignmentKey] || exerciseSnapshots?.[assignmentKey]?.exerciseDefinitionId;
    if (!performedDefId && isRoutineShape(workout)) {
      const foundAssignment = workout.exerciseAssignments.find((a) => a.id === assignmentKey);
      performedDefId = foundAssignment?.exerciseDefinitionId;
    } else if (!performedDefId && workout && 'exercises' in workout && Array.isArray(workout.exercises)) {
      const legacyEx = workout.exercises.find((e) => e.exerciseDefinitionId === assignmentKey || e.id === assignmentKey);
      performedDefId = legacyEx?.exerciseDefinitionId;
    }
    performedDefId = performedDefId || assignmentKey;

    const def = defsMap.get(performedDefId);
    const snapLoadMode = exerciseSnapshots?.[assignmentKey]?.loadMode;
    const loadMode = snapLoadMode ?? resolveExerciseLoadMode(def);
    total += calculateSetsVolume(sets, loadMode);
  });

  return total;
}
