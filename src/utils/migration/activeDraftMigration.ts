import {
  ExerciseDefinition,
  ExerciseSnapshot,
  Routine,
  RoutineExercise,
  RoutineSnapshot,
  SetLog,
} from '../../types/fitness';
import { parseStrictBoolean } from '../fitnessCalculations';

export function buildExerciseSnapshotFromDef(
  routineExerciseId: string,
  defId: string,
  def: ExerciseDefinition | undefined,
  options?: { plannedExerciseDefinitionId?: string; isSubstitution?: boolean }
): ExerciseSnapshot {
  if (!def) {
    return {
      routineExerciseId,
      exerciseDefinitionId: defId || 'unknown',
      ...(options?.plannedExerciseDefinitionId
        ? { plannedExerciseDefinitionId: options.plannedExerciseDefinitionId }
        : {}),
      ...(options?.isSubstitution ? { isSubstitution: true } : {}),
      name: 'Unknown Exercise',
      primaryMuscles: [],
      secondaryMuscles: [],
      equipment: [],
      metadataIncomplete: true,
    };
  }

  return {
    routineExerciseId,
    exerciseDefinitionId: def.id,
    ...(options?.plannedExerciseDefinitionId
      ? { plannedExerciseDefinitionId: options.plannedExerciseDefinitionId }
      : {}),
    ...(options?.isSubstitution ? { isSubstitution: true } : {}),
    name: def.name,
    primaryMuscles: [...(def.primaryMuscles || [])],
    secondaryMuscles: [...(def.secondaryMuscles || [])],
    equipment: [...(def.equipment || [])],
    ...(def.customEquipment ? { customEquipment: def.customEquipment } : {}),
    ...(def.movementPattern ? { movementPattern: def.movementPattern } : {}),
    ...(def.loadMode ? { loadMode: def.loadMode } : {}),
    ...(def.trackingMode ? { trackingMode: def.trackingMode } : {}),
    ...(def.laterality ? { laterality: def.laterality } : {}),
    ...(def.target ? { target: def.target } : {}),
    ...(def.primaryMuscles.length === 0 && !def.target ? { metadataIncomplete: true } : {}),
  };
}

export interface LegacyActiveSessionRaw {
  draftSchemaVersion?: unknown;
  workoutId?: unknown;
  routineId?: unknown;
  programId?: unknown;
  startTime?: unknown;
  sessionSets?: Record<string, unknown>;
  exerciseSubstitutions?: Record<string, unknown>;
  routineSnapshot?: unknown;
  exerciseSnapshots?: Record<string, unknown>;
  completionLogId?: unknown;
  migrationWarning?: unknown;
}

export interface MigratedActiveSessionDraftResult {
  draftSchemaVersion: 2;
  routineId: string;
  programId?: string | null;
  startTime: number;
  sessionSets: Record<string, SetLog[]>;
  exerciseSubstitutions?: Record<string, string>;
  routineSnapshot: RoutineSnapshot;
  exerciseSnapshots: Record<string, ExerciseSnapshot>;
  completionLogId?: string;
  migrationWarning?: string;
}

/**
 * Safely migrates a legacy `gl_active_session` (v1 workoutId + exerciseDefinitionId-keyed sets)
 * or normalizes a v2 `ActiveSessionDraft` without silently discarding drafts when routines are missing.
 */
export function migrateActiveSessionDraft(
  raw: unknown,
  routines: readonly Routine[],
  defsMap: Map<string, ExerciseDefinition>,
  activeProgramId?: string | null
): MigratedActiveSessionDraftResult | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as LegacyActiveSessionRaw;

  const routineIdRaw = obj.routineId ?? obj.workoutId;
  if (typeof routineIdRaw !== 'string' && typeof routineIdRaw !== 'number') {
    return null;
  }
  const routineId = String(routineIdRaw).trim();
  if (!routineId) return null;

  if (!obj.sessionSets || typeof obj.sessionSets !== 'object' || Array.isArray(obj.sessionSets)) {
    return null;
  }

  const startTime =
    typeof obj.startTime === 'number' && Number.isFinite(obj.startTime) && obj.startTime > 0
      ? obj.startTime
      : Date.now();

  const completionLogId =
    typeof obj.completionLogId === 'string' && obj.completionLogId.trim()
      ? obj.completionLogId.trim()
      : undefined;

  const routine = routines.find((r) => r.id === routineId);
  const warnings: string[] = [];
  if (typeof obj.migrationWarning === 'string' && obj.migrationWarning.trim()) {
    warnings.push(obj.migrationWarning.trim());
  }

  const routineSnapshot: RoutineSnapshot =
    obj.routineSnapshot &&
    typeof obj.routineSnapshot === 'object' &&
    typeof (obj.routineSnapshot as any).name === 'string' &&
    (obj.routineSnapshot as any).name.trim()
      ? {
          name: (obj.routineSnapshot as any).name.trim(),
          type: (obj.routineSnapshot as any).type || 'custom',
          ...((obj.routineSnapshot as any).badge ? { badge: String((obj.routineSnapshot as any).badge) } : {}),
        }
      : routine
        ? {
            name: routine.name,
            type: routine.type,
            ...(routine.badge ? { badge: routine.badge } : {}),
          }
        : {
            name: 'Unavailable Routine',
            type: 'custom',
          };

  if (!routine && obj.draftSchemaVersion !== 2) {
    warnings.push(`Routine "${routineId}" is no longer available; recovered unsaved session draft.`);
  }

  const assignments = routine?.exerciseAssignments || [];
  const assignmentById = new Map<string, RoutineExercise>(assignments.map((a) => [a.id, a]));
  const firstAssignmentByDefId = new Map<string, RoutineExercise>();
  const defCountInRoutine = new Map<string, number>();

  assignments.forEach((a) => {
    defCountInRoutine.set(a.exerciseDefinitionId, (defCountInRoutine.get(a.exerciseDefinitionId) ?? 0) + 1);
    if (!firstAssignmentByDefId.has(a.exerciseDefinitionId)) {
      firstAssignmentByDefId.set(a.exerciseDefinitionId, a);
    }
  });

  const substitutions: Record<string, string> = {};
  if (obj.exerciseSubstitutions && typeof obj.exerciseSubstitutions === 'object') {
    Object.entries(obj.exerciseSubstitutions).forEach(([k, v]) => {
      if (typeof v === 'string' && v.trim()) substitutions[k] = v.trim();
    });
  }

  const existingSnaps =
    obj.exerciseSnapshots && typeof obj.exerciseSnapshots === 'object'
      ? (obj.exerciseSnapshots as Record<string, ExerciseSnapshot>)
      : {};

  const sessionSets: Record<string, SetLog[]> = {};
  const exerciseSnapshots: Record<string, ExerciseSnapshot> = {};

  Object.entries(obj.sessionSets).forEach(([rawKey, rawList]) => {
    if (!Array.isArray(rawList)) return;

    const existingSnap = existingSnaps[rawKey];
    const isAlreadyAssignmentKey =
      obj.draftSchemaVersion === 2 ||
      assignmentById.has(rawKey) ||
      Boolean(existingSnap && existingSnap.routineExerciseId === rawKey && rawKey !== existingSnap.exerciseDefinitionId) ||
      rawKey.startsWith('unassigned_');

    let targetKey = rawKey;
    let matchedAssignment: RoutineExercise | undefined = assignmentById.get(rawKey);
    if (!isAlreadyAssignmentKey) {
      matchedAssignment = firstAssignmentByDefId.get(rawKey);
      if (matchedAssignment) {
        targetKey = matchedAssignment.id;
        if ((defCountInRoutine.get(rawKey) ?? 0) > 1) {
          warnings.push(`Duplicate exercise "${rawKey}" in active session mapped to first placement.`);
        }
      } else {
        targetKey = `unassigned_${routineId}_${rawKey}`;
      }
    }

    const mappedSets: SetLog[] = rawList.map((item: unknown, idx: number): SetLog => {
      if (!item || typeof item !== 'object') {
        return { id: `set_${targetKey}_${idx}`, weight: '', reps: '', done: false };
      }
      const s = item as Record<string, unknown>;
      return {
        id: typeof s.id === 'string' && s.id.trim() ? s.id : `set_${targetKey}_${idx}`,
        weight: typeof s.weight === 'number' || typeof s.weight === 'string' ? String(s.weight) : '',
        reps: typeof s.reps === 'number' || typeof s.reps === 'string' ? String(s.reps) : '',
        done: parseStrictBoolean(s.done ?? s.completed),
        ...(typeof s.setType === 'string' ? { setType: s.setType as SetLog['setType'] } : {}),
        ...(typeof s.rpe === 'number' && Number.isFinite(s.rpe) ? { rpe: s.rpe } : {}),
        ...(typeof s.rir === 'number' && Number.isFinite(s.rir) ? { rir: s.rir } : {}),
        ...(typeof s.durationSeconds === 'number' && Number.isFinite(s.durationSeconds)
          ? { durationSeconds: s.durationSeconds }
          : {}),
        ...(typeof s.distanceMeters === 'number' && Number.isFinite(s.distanceMeters)
          ? { distanceMeters: s.distanceMeters }
          : {}),
        ...(typeof s.tempo === 'string' && s.tempo ? { tempo: s.tempo } : {}),
        ...(typeof s.note === 'string' && s.note ? { note: s.note } : {}),
      };
    });

    sessionSets[targetKey] = mappedSets;

    if (existingSnap && typeof existingSnap === 'object') {
      exerciseSnapshots[targetKey] = existingSnap;
    } else if (existingSnaps[targetKey] && typeof existingSnaps[targetKey] === 'object') {
      exerciseSnapshots[targetKey] = existingSnaps[targetKey];
    } else {
      const subDefId = substitutions[targetKey];
      const plannedDefId = matchedAssignment?.exerciseDefinitionId || rawKey;
      const performedDefId = subDefId || plannedDefId;
      exerciseSnapshots[targetKey] = buildExerciseSnapshotFromDef(
        targetKey,
        performedDefId,
        defsMap.get(performedDefId),
        subDefId && subDefId !== plannedDefId
          ? { plannedExerciseDefinitionId: plannedDefId, isSubstitution: true }
          : undefined
      );
    }
  });

  const programId: string | null | undefined =
    typeof obj.programId === 'string' || obj.programId === null
      ? (obj.programId as string | null)
      : activeProgramId ?? undefined;
  const migrationWarning = warnings.length > 0 ? Array.from(new Set(warnings)).join(' ') : undefined;

  return {
    draftSchemaVersion: 2,
    routineId,
    ...(programId !== undefined ? { programId } : {}),
    startTime,
    sessionSets,
    ...(Object.keys(substitutions).length > 0 ? { exerciseSubstitutions: substitutions } : {}),
    routineSnapshot,
    exerciseSnapshots,
    ...(completionLogId ? { completionLogId } : {}),
    ...(migrationWarning ? { migrationWarning } : {}),
  };
}
