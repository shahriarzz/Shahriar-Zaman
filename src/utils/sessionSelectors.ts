import {
  ExerciseDefinition,
  ExerciseLoadMode,
  ExerciseSnapshot,
  ExerciseTrackingMode,
  LegacyWorkout,
  ResolvedRoutineExercise,
  Routine,
  SetLog,
} from '../types/fitness';
import {
  createExerciseDefinitionMap,
  resolveExercise,
  resolveExerciseMetricEligibility,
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
    if (!performedDefId || resolvedEx.isUnknown) return;
    const rawDef = defsMap.get(performedDefId);
    const eligibility = resolveExerciseMetricEligibility({
      meta: {
        loadMode: resolvedEx.loadMode,
        resolvedLoadMode: resolvedEx.loadMode,
        trackingMode: resolvedEx.trackingMode,
        isUnknown: resolvedEx.isUnknown,
      },
      rawDef,
    });
    if (!eligibility.supportsWeightPR && !eligibility.supportsE1RM) return;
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
      const subDefId =
        exerciseSubstitutions?.[ex.id] || exerciseSubstitutions?.[ex.exerciseDefinitionId];
      const performedDefId = subDefId || ex.exerciseDefinitionId;
      const resolvedEx = subDefId
        ? (() => {
            const meta = resolveExercise(performedDefId, defsMap);
            return {
              ...resolveWorkoutExercise(ex, defsMap),
              exerciseDefinitionId: meta.id,
              name: meta.name,
              loadMode: meta.resolvedLoadMode,
              trackingMode: meta.trackingMode,
              equipment: meta.equipmentCategories,
              customEquipment: meta.customEquipment,
              tags: meta.tags,
              isUnknown: meta.isUnknown,
            };
          })()
        : resolveWorkoutExercise(ex, defsMap);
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

/**
 * Counts logged-row progress across all rows (including manual additional sets).
 * Keep distinct from getProgrammedFinishStatus(), which evaluates strictly programmed sets.
 */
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

function resolveVolumeEligibility(
  assignmentKey: string,
  workout: Routine | LegacyWorkout | null | undefined,
  defsMap: Map<string, ExerciseDefinition>,
  exerciseSubstitutions?: Record<string, string>,
  exerciseSnapshots?: Record<string, ExerciseSnapshot>
): { loadMode: ExerciseLoadMode; trackingMode: ExerciseTrackingMode } | null {
  const snap = exerciseSnapshots?.[assignmentKey];
  const explicitSubDefId = exerciseSubstitutions?.[assignmentKey]?.trim() || undefined;

  let assignmentPlannedDefId: string | undefined;
  if (isRoutineShape(workout)) {
    const foundAssignment = workout.exerciseAssignments.find((a) => a.id === assignmentKey);
    assignmentPlannedDefId = foundAssignment?.exerciseDefinitionId;
  } else if (workout && 'exercises' in workout && Array.isArray(workout.exercises)) {
    const legacyEx = workout.exercises.find(
      (e) => e.exerciseDefinitionId === assignmentKey || e.id === assignmentKey
    );
    assignmentPlannedDefId = legacyEx?.exerciseDefinitionId;
  }

  // Case 1: Active/explicit session substitution — performed definition is authoritative.
  // Only reuse snapshot metadata when the snapshot itself captured that exact substituted definition.
  if (explicitSubDefId) {
    const subDef = defsMap.get(explicitSubDefId);
    const matchingSnap = snap && snap.exerciseDefinitionId === explicitSubDefId ? snap : undefined;
    if (!subDef && !matchingSnap) {
      return null;
    }
    const eligibility = resolveExerciseMetricEligibility({
      snapshot: matchingSnap ?? null,
      rawDef: subDef ?? null,
    });
    if (!eligibility.supportsExternalTonnage || !eligibility.loadMode || !eligibility.trackingMode) {
      return null;
    }
    return { loadMode: eligibility.loadMode, trackingMode: eligibility.trackingMode };
  }

  // Case 2: Preserved historical snapshot (protects archived sessions from later definition edits/deletions).
  // Incomplete or invalid snapshots must never be promoted to confirmed external weight/reps metrics.
  if (snap) {
    const eligibility = resolveExerciseMetricEligibility({ snapshot: snap });
    if (!eligibility.supportsExternalTonnage || !eligibility.loadMode || !eligibility.trackingMode) {
      return null;
    }
    return { loadMode: eligibility.loadMode, trackingMode: eligibility.trackingMode };
  }

  // Case 3: Routine/legacy assignment mapped to canonical ExerciseDefinition.
  const targetDefId = assignmentPlannedDefId || assignmentKey;
  const def = defsMap.get(targetDefId);
  if (!def) {
    // Missing definition must never fabricate external-load tonnage.
    return null;
  }

  const eligibility = resolveExerciseMetricEligibility({ rawDef: def });
  if (!eligibility.supportsExternalTonnage || !eligibility.loadMode || !eligibility.trackingMode) {
    return null;
  }
  return { loadMode: eligibility.loadMode, trackingMode: eligibility.trackingMode };
}

/**
 * Computes completed external-load working-set tonnage for a session.
 * - Never fabricates volume for missing/unknown exercise definitions.
 * - Never generates artificial tonnage for bodyweight, added_load, assistance, reps_only, duration, or distance sets.
 * - Uses performed definition metadata for substitutions and preserves archived snapshots when un-substituted.
 */
export function computeSessionVolumeByLoadMode(
  workout: Routine | LegacyWorkout | null | undefined,
  sessionSets: Record<string, SetLog[]>,
  exerciseDefinitions: ExerciseDefinition[],
  exerciseSubstitutions?: Record<string, string>,
  exerciseSnapshots?: Record<string, ExerciseSnapshot>
): number {
  if (!sessionSets) return 0;
  const defsMap = createExerciseDefinitionMap(exerciseDefinitions);
  const visitedKeys = new Set<string>();
  let total = 0;

  for (const [assignmentKey, sets] of Object.entries(sessionSets)) {
    if (visitedKeys.has(assignmentKey)) continue;
    visitedKeys.add(assignmentKey);
    if (!Array.isArray(sets) || sets.length === 0) continue;

    const eligibility = resolveVolumeEligibility(
      assignmentKey,
      workout,
      defsMap,
      exerciseSubstitutions,
      exerciseSnapshots
    );
    if (!eligibility) continue;
    if (eligibility.loadMode !== 'external' || eligibility.trackingMode !== 'weight_reps') {
      continue;
    }

    total += calculateSetsVolume(sets, eligibility.loadMode);
  }

  return total;
}
