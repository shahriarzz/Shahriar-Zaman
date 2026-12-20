import {
  ActiveSessionDraft,
  ExerciseDefinition,
  ExerciseSnapshot,
  HistoricalScheduleSnapshot,
  Routine,
  RoutineExercise,
  RoutineSnapshot,
  SetLog,
  TrainingProgram,
  WeekdayIndex,
} from '../../types/fitness';
import { generateId } from '../../utils/fitnessHelpers';
import {
  filterExerciseDefinitions,
  resolveRoutineExercise,
} from '../../utils/exerciseResolver';
import {
  parseStrictReps,
  parseStrictWeight,
  sanitizeWorkoutSetCount,
} from '../../utils/fitnessCalculations';
import { buildExerciseSnapshotFromDef } from '../../utils/fitnessMigration';
import { computeSessionVolumeByLoadMode } from '../../utils/sessionSelectors';
import {
  ExerciseSessionHistoryEntry,
  getProgrammedFinishStatus,
} from '../../utils/fitnessDerivedSelectors';
import type { SetInputField, SetInputFocusTarget } from './SessionSetRow';

export interface ActiveRoutineResolution {
  activeRoutine: Routine | null;
  isUsingArchivedSnapshot: boolean;
}

export function buildRoutineSnapshotSafe(routine: Routine): RoutineSnapshot {
  return {
    name: routine.name || 'Training Session',
    type: routine.type || 'custom',
    ...(routine.description ? { description: routine.description } : {}),
  };
}

/**
 * Resolves the authoritative routine for an in-flight session.
 * Prefers frozen routineSnapshotAtStart so concurrent Manage edits never mutate a running workout.
 */
export function resolveActiveRoutineView(params: {
  targetRoutineId: string | null;
  routines: readonly Routine[] | undefined;
  activeSession: ActiveSessionDraft | null;
}): ActiveRoutineResolution {
  const { targetRoutineId, routines, activeSession } = params;
  if (!targetRoutineId) {
    return { activeRoutine: null, isUsingArchivedSnapshot: false };
  }

  const found = (routines || []).find((r) => r.id === targetRoutineId);
  if (activeSession && activeSession.routineId === targetRoutineId && activeSession.routineSnapshotAtStart) {
    return {
      activeRoutine: activeSession.routineSnapshotAtStart,
      isUsingArchivedSnapshot: !found || found.status === 'archived',
    };
  }
  if (found) {
    return {
      activeRoutine: found,
      isUsingArchivedSnapshot: found.status === 'archived',
    };
  }
  if (activeSession && activeSession.routineId === targetRoutineId && activeSession.routineSnapshot) {
    const snapshotKeys = Object.keys(activeSession.sessionSets || {});
    const assignments: RoutineExercise[] = snapshotKeys.map((key, idx) => {
      const snap = activeSession.exerciseSnapshots?.[key];
      const setsList = activeSession.sessionSets[key] || [];
      return {
        id: key,
        exerciseDefinitionId: snap?.plannedExerciseDefinitionId || snap?.exerciseDefinitionId || key,
        order: idx,
        prescribedSets: Math.max(1, setsList.length || 3),
        prescribedReps: '10–12',
      };
    });
    return {
      activeRoutine: {
        id: targetRoutineId,
        name: activeSession.routineSnapshot.name,
        type: activeSession.routineSnapshot.type,
        description: activeSession.routineSnapshot.description || '',
        status: 'archived',
        exerciseAssignments: assignments,
        createdAt: activeSession.startTime,
        updatedAt: activeSession.startTime,
      },
      isUsingArchivedSnapshot: true,
    };
  }

  return { activeRoutine: null, isUsingArchivedSnapshot: false };
}

export interface ScheduleDayStateLike {
  occurrenceId?: string | null;
  schedulePosition: number;
  weekday?: WeekdayIndex;
  kind: HistoricalScheduleSnapshot['kind'];
  routineId: string | null;
  expectedRoutine?: { name?: string } | null;
  isExpectedTrainingDay: boolean;
}

export function buildInitialSessionPayload(params: {
  routine: Routine;
  defsMap: Map<string, ExerciseDefinition>;
  activeProgram: TrainingProgram | null | undefined;
  getLatestForAssignment?: (assignmentId: string) => ExerciseSessionHistoryEntry | null;
  getLatestForExercise: (exDefId: string) => ExerciseSessionHistoryEntry | null;
  todayScheduleState: ScheduleDayStateLike | null;
  sessionStart: number;
}): Omit<ActiveSessionDraft, 'draftSchemaVersion'> {
  const {
    routine,
    defsMap,
    activeProgram,
    getLatestForAssignment,
    getLatestForExercise,
    todayScheduleState,
    sessionStart,
  } = params;

  const initialSets: Record<string, SetLog[]> = {};
  const initialExerciseSnapshots: Record<string, ExerciseSnapshot> = {};

  (routine.exerciseAssignments || []).forEach((assignment) => {
    const latestForAssignment = getLatestForAssignment?.(assignment.id);
    const latestForDef = getLatestForExercise(assignment.exerciseDefinitionId);
    const lastExSets = (latestForAssignment ?? latestForDef)?.sets || null;
    const prescriptions = assignment.setPrescriptions;
    const safeSetCount =
      Array.isArray(prescriptions) && prescriptions.length > 0
        ? prescriptions.length
        : sanitizeWorkoutSetCount(assignment.prescribedSets, 3);

    initialSets[assignment.id] = Array.from({ length: safeSetCount }, (_, idx) => {
      const prevSet = lastExSets?.[idx];
      const presc = prescriptions?.[idx];
      const weightVal =
        presc?.targetWeightKg !== undefined
          ? String(presc.targetWeightKg)
          : prevSet?.weight || '';
      const repsVal =
        presc?.targetReps !== undefined
          ? (/^\d+$/.test(String(presc.targetReps).trim()) ? String(presc.targetReps).trim() : '')
          : prevSet?.reps || '';
      return {
        id: generateId(),
        weight: weightVal,
        reps: repsVal,
        done: false,
        ...(presc?.type && presc.type !== 'working' ? { setType: presc.type } : {}),
        ...(presc?.targetDurationSeconds !== undefined
          ? { durationSeconds: presc.targetDurationSeconds }
          : prevSet?.durationSeconds !== undefined
            ? { durationSeconds: prevSet.durationSeconds }
            : {}),
        ...(presc?.targetDistanceMeters !== undefined
          ? { distanceMeters: presc.targetDistanceMeters }
          : prevSet?.distanceMeters !== undefined
            ? { distanceMeters: prevSet.distanceMeters }
            : {}),
      };
    });

    initialExerciseSnapshots[assignment.id] = buildExerciseSnapshotFromDef(
      assignment.id,
      assignment.exerciseDefinitionId,
      defsMap.get(assignment.exerciseDefinitionId)
    );
  });

  const scheduleOccurrenceId = todayScheduleState?.occurrenceId ?? null;
  const scheduleSnapshot: HistoricalScheduleSnapshot | null =
    activeProgram && todayScheduleState
      ? {
          programId: activeProgram.id,
          programName: activeProgram.name,
          mode: activeProgram.schedule.mode,
          schedulePosition: todayScheduleState.schedulePosition,
          weekday: todayScheduleState.weekday,
          kind: todayScheduleState.kind,
          expectedRoutineId: todayScheduleState.routineId,
          ...(todayScheduleState.expectedRoutine?.name
            ? { expectedRoutineName: todayScheduleState.expectedRoutine.name }
            : {}),
          wasScheduledRoutineMatch: Boolean(
            todayScheduleState.isExpectedTrainingDay && todayScheduleState.routineId === routine.id
          ),
        }
      : null;

  return {
    routineId: routine.id,
    programId: activeProgram?.id ?? null,
    sessionSets: initialSets,
    routineSnapshot: buildRoutineSnapshotSafe(routine),
    routineSnapshotAtStart: routine,
    ...(scheduleOccurrenceId ? { scheduleOccurrenceId } : {}),
    ...(scheduleSnapshot ? { scheduleSnapshot } : {}),
    exerciseSnapshots: initialExerciseSnapshots,
    startTime: sessionStart,
  };
}

export function computeSupersetLabelsByAssignment(routine: Routine | null): Map<string, string> {
  const map = new Map<string, string>();
  if (!routine) return map;
  const groupLetters = new Map<string, string>();
  let letterIdx = 0;
  const groupCounts = new Map<string, number>();

  routine.exerciseAssignments.forEach((a) => {
    if (a.supersetGroupId) {
      groupCounts.set(a.supersetGroupId, (groupCounts.get(a.supersetGroupId) || 0) + 1);
    }
  });

  routine.exerciseAssignments.forEach((a) => {
    if (!a.supersetGroupId || (groupCounts.get(a.supersetGroupId) || 0) < 2) return;
    let letter = groupLetters.get(a.supersetGroupId);
    if (!letter) {
      letter = String.fromCharCode(65 + (letterIdx % 26));
      letterIdx += 1;
      groupLetters.set(a.supersetGroupId, letter);
    }
    map.set(a.id, `Superset ${letter}`);
  });
  return map;
}

/**
 * Finds the first exercise assignment with incomplete programmed sets using canonical getProgrammedFinishStatus().
 */
export function findFirstIncompleteAssignmentId(
  routine: Routine,
  sessionSets: Record<string, SetLog[]>
): string | null {
  const firstIncomplete = routine.exerciseAssignments.find((assignment) => {
    const singleAssignmentRoutine: Routine = {
      ...routine,
      exerciseAssignments: [assignment],
    };
    const status = getProgrammedFinishStatus(singleAssignmentRoutine, sessionSets);
    return status.totalProgrammedSets === 0
      ? (sessionSets[assignment.id] || []).length === 0
      : status.hasIncompleteProgrammedSets;
  });
  return firstIncomplete?.id || routine.exerciseAssignments[0]?.id || null;
}

export function applySetFieldUpdate(
  prev: Record<string, SetLog[]>,
  assignmentKey: string,
  setIndex: number,
  field: keyof SetLog,
  value: string | number | boolean | undefined
): Record<string, SetLog[]> {
  const currentSets = prev[assignmentKey] || [];
  if (setIndex < 0 || setIndex >= currentSets.length) return prev;
  const updatedExSets = currentSets.map((s, i) => {
    if (i !== setIndex) return s;
    const nextSet = { ...s };
    if (value === undefined) {
      delete (nextSet as Record<string, unknown>)[field];
    } else {
      (nextSet as Record<string, unknown>)[field] = value;
    }
    return nextSet;
  });
  return { ...prev, [assignmentKey]: updatedExSets };
}

export function resolveNextFocusTarget(params: {
  routine: Routine | null;
  sessionSets: Record<string, SetLog[]>;
  assignmentKey: string;
  setIndex: number;
  field: SetInputField;
}): SetInputFocusTarget | null {
  const { routine, sessionSets, assignmentKey, setIndex, field } = params;
  const setsForEx = sessionSets[assignmentKey] || [];
  if (setIndex < 0 || setIndex >= setsForEx.length) return null;

  if (field === 'weight') {
    return {
      assignmentKey,
      setKey: setsForEx[setIndex].id || String(setIndex),
      field: 'reps',
    };
  }

  if (setIndex + 1 < setsForEx.length) {
    return {
      assignmentKey,
      setKey: setsForEx[setIndex + 1].id || String(setIndex + 1),
      field: 'reps',
    };
  }

  if (!routine || routine.exerciseAssignments.length === 0) return null;
  const currentExIdx = routine.exerciseAssignments.findIndex((e) => e.id === assignmentKey);
  if (currentExIdx < 0) return null;

  for (let idx = currentExIdx + 1; idx < routine.exerciseAssignments.length; idx++) {
    const nextEx = routine.exerciseAssignments[idx];
    const nextSets = sessionSets[nextEx.id] || [];
    if (nextSets.length > 0) {
      return {
        assignmentKey: nextEx.id,
        setKey: nextSets[0].id || '0',
        field: 'reps',
      };
    }
  }
  return null;
}

export interface ExtremeSetWarning {
  exName: string;
  weight: number;
  reps: number;
}

export function detectExtremeCompletedSets(params: {
  routine: Routine;
  sessionSets: Record<string, SetLog[]>;
  defsMap: Map<string, ExerciseDefinition>;
  substitutions?: Record<string, string>;
  existingSnapshots?: Record<string, ExerciseSnapshot>;
}): ExtremeSetWarning[] {
  const { routine, sessionSets, defsMap, substitutions, existingSnapshots } = params;
  const extremeSets: ExtremeSetWarning[] = [];

  Object.entries(sessionSets).forEach(([assignmentKey, sets]) => {
    const assignment = routine.exerciseAssignments.find((e) => e.id === assignmentKey);
    const performedDefId = substitutions?.[assignmentKey] ?? assignment?.exerciseDefinitionId;
    const resolvedName = assignment
      ? resolveRoutineExercise(assignment, defsMap, performedDefId).name
      : existingSnapshots?.[assignmentKey]?.name || 'Exercise';
    (sets as SetLog[]).forEach((s) => {
      if (s.done === true) {
        const w = parseStrictWeight(s.weight, 0.0001, 5000) || 0;
        const r = parseStrictReps(s.reps, 1, 1000) || 0;
        if (w > 500 || r > 100) {
          extremeSets.push({ exName: resolvedName, weight: w, reps: r });
        }
      }
    });
  });

  return extremeSets;
}

export function buildFinalExerciseSnapshots(params: {
  routine: Routine;
  sessionSets: Record<string, SetLog[]>;
  defsMap: Map<string, ExerciseDefinition>;
  substitutions?: Record<string, string>;
  existingSnapshots?: Record<string, ExerciseSnapshot>;
}): Record<string, ExerciseSnapshot> {
  const { routine, sessionSets, defsMap, substitutions, existingSnapshots } = params;
  const finalExerciseSnapshots: Record<string, ExerciseSnapshot> = {};

  routine.exerciseAssignments.forEach((assignment) => {
    const existingSnap = existingSnapshots?.[assignment.id];
    const subDefId = substitutions?.[assignment.id];
    const performedDefId = subDefId || existingSnap?.exerciseDefinitionId || assignment.exerciseDefinitionId;
    const def = defsMap.get(performedDefId);
    if (def) {
      finalExerciseSnapshots[assignment.id] = buildExerciseSnapshotFromDef(
        assignment.id,
        performedDefId,
        def,
        subDefId && subDefId !== assignment.exerciseDefinitionId
          ? { plannedExerciseDefinitionId: assignment.exerciseDefinitionId, isSubstitution: true }
          : undefined
      );
    } else if (existingSnap) {
      finalExerciseSnapshots[assignment.id] = existingSnap;
    } else {
      finalExerciseSnapshots[assignment.id] = buildExerciseSnapshotFromDef(
        assignment.id,
        performedDefId,
        undefined
      );
    }
  });

  Object.keys(sessionSets).forEach((k) => {
    if (!finalExerciseSnapshots[k]) {
      const existingSnap = existingSnapshots?.[k];
      finalExerciseSnapshots[k] = existingSnap ?? buildExerciseSnapshotFromDef(k, k, defsMap.get(k));
    }
  });

  return finalExerciseSnapshots;
}

export interface SessionFinishSummaryData {
  completedSets: number;
  programmedSets: number;
  totalVolume: number;
  wasPartial: boolean;
}

export function buildSessionFinishSummary(params: {
  routine: Routine;
  summarySetsSource: Record<string, SetLog[]>;
  exerciseDefinitions: ExerciseDefinition[];
  substitutions?: Record<string, string>;
  exerciseSnapshots?: Record<string, ExerciseSnapshot>;
}): SessionFinishSummaryData {
  const { routine, summarySetsSource, exerciseDefinitions, substitutions, exerciseSnapshots } = params;
  const status = getProgrammedFinishStatus(routine, summarySetsSource);
  return {
    completedSets: status.completedProgrammedSets,
    programmedSets: status.totalProgrammedSets,
    totalVolume: computeSessionVolumeByLoadMode(
      routine,
      summarySetsSource,
      exerciseDefinitions,
      substitutions,
      exerciseSnapshots
    ),
    wasPartial: status.hasIncompleteProgrammedSets,
  };
}

export function resolveSwapDialogOptions(params: {
  swapAssignment: RoutineExercise | null;
  activeSession: ActiveSessionDraft | null;
  defsMap: Map<string, ExerciseDefinition>;
  exerciseDefinitions: ExerciseDefinition[];
  swapSearchQuery: string;
}): {
  currentPerformedDefId: string | null;
  alternativeDefs: ExerciseDefinition[];
  libraryCandidates: ExerciseDefinition[];
} {
  const { swapAssignment, activeSession, defsMap, exerciseDefinitions, swapSearchQuery } = params;
  if (!swapAssignment) {
    return {
      currentPerformedDefId: null,
      alternativeDefs: [],
      libraryCandidates: [],
    };
  }

  const currentPerformedDefId =
    activeSession?.exerciseSubstitutions?.[swapAssignment.id] ?? swapAssignment.exerciseDefinitionId;

  const altSet = new Set(swapAssignment.alternativeExerciseDefinitionIds || []);
  const alternativeDefs = (swapAssignment.alternativeExerciseDefinitionIds || [])
    .map((id) => defsMap.get(id))
    .filter((d): d is ExerciseDefinition => Boolean(d && !d.archivedAt && d.id !== currentPerformedDefId));

  const libraryCandidates = filterExerciseDefinitions(exerciseDefinitions, {
    archiveFilter: 'active',
    query: swapSearchQuery,
  }).filter((d) => d.id !== currentPerformedDefId && !altSet.has(d.id));

  return { currentPerformedDefId, alternativeDefs, libraryCandidates };
}
