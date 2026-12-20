import {
  ExerciseDefinition,
  Routine,
  RoutineExercise,
  SetPrescription,
} from '../../types/fitness';
import {
  DEFAULT_ASSIGNMENT_SETS,
  MAX_ASSIGNMENT_SETS,
  MIN_ASSIGNMENT_SETS,
  VALID_SET_TYPES,
} from '../../utils/fitnessCalculations';
import { buildSupersetGroupLabels } from '../../utils/supersetLabels';
import {
  formatDurationSeconds,
  parseDurationToSeconds,
} from '../../utils/unitConversion';

export { DEFAULT_ASSIGNMENT_SETS, MAX_ASSIGNMENT_SETS, MIN_ASSIGNMENT_SETS };

export function clampAssignmentSetCount(
  raw: number | string,
  fallback: number = DEFAULT_ASSIGNMENT_SETS
): number {
  const numeric = typeof raw === 'string' ? Number(raw.trim()) : raw;
  if (!Number.isFinite(numeric)) return fallback;
  const intVal = Math.trunc(numeric);
  if (intVal < MIN_ASSIGNMENT_SETS) return MIN_ASSIGNMENT_SETS;
  if (intVal > MAX_ASSIGNMENT_SETS) return MAX_ASSIGNMENT_SETS;
  return intVal;
}

export interface SetCountValidationResult {
  ok: boolean;
  sets?: number;
  error?: string;
}

export function validateNewAssignmentSetCount(
  raw: number | string
): SetCountValidationResult {
  const str = typeof raw === 'string' ? raw.trim() : String(raw);
  if (!str) {
    return { ok: false, error: `Initial sets must be a whole number between ${MIN_ASSIGNMENT_SETS} and ${MAX_ASSIGNMENT_SETS}.` };
  }
  const numeric = Number(str);
  if (!Number.isFinite(numeric) || !Number.isInteger(numeric)) {
    return { ok: false, error: `Initial sets must be a whole number between ${MIN_ASSIGNMENT_SETS} and ${MAX_ASSIGNMENT_SETS}.` };
  }
  if (numeric < MIN_ASSIGNMENT_SETS || numeric > MAX_ASSIGNMENT_SETS) {
    return { ok: false, error: `Initial sets must be between ${MIN_ASSIGNMENT_SETS} and ${MAX_ASSIGNMENT_SETS}.` };
  }
  return { ok: true, sets: numeric };
}

/**
 * Normalizes exercise assignment ordering, clamps set counts to [MIN_ASSIGNMENT_SETS, MAX_ASSIGNMENT_SETS],
 * truncates excess custom prescriptions with sequential ordering, and removes orphaned single-member superset group IDs.
 */
export function normalizeAssignments(assignments: RoutineExercise[]): RoutineExercise[] {
  const counts = new Map<string, number>();
  assignments.forEach((a) => {
    if (a.supersetGroupId) {
      counts.set(a.supersetGroupId, (counts.get(a.supersetGroupId) ?? 0) + 1);
    }
  });
  return assignments.map((a, idx) => {
    const keepGroup = Boolean(a.supersetGroupId && (counts.get(a.supersetGroupId) ?? 0) >= 2);
    const prescribedSets = clampAssignmentSetCount(a.prescribedSets, DEFAULT_ASSIGNMENT_SETS);
    const normalizedPrescriptions =
      Array.isArray(a.setPrescriptions) && a.setPrescriptions.length > 0
        ? a.setPrescriptions
            .slice(0, prescribedSets)
            .map((sp, spIdx) => ({ ...sp, order: spIdx }))
        : undefined;
    const { supersetGroupId: _dropGroup, setPrescriptions: _dropPrescriptions, ...rest } = a;
    return {
      ...rest,
      order: idx,
      prescribedSets,
      ...(normalizedPrescriptions ? { setPrescriptions: normalizedPrescriptions } : {}),
      ...(keepGroup ? { supersetGroupId: a.supersetGroupId } : {}),
    };
  });
}

/**
 * Produces deterministic superset labels ("Superset A", ..., "Superset Z", "Superset AA", ...)
 * keyed by supersetGroupId for groups with 2+ members.
 */
export function getSupersetLabels(assignments: RoutineExercise[]): Map<string, string> {
  return buildSupersetGroupLabels(assignments);
}

export function buildRestTextMap(
  assignments: readonly RoutineExercise[] | undefined,
  defaultRestSec: number
): Record<string, string> {
  const restMap: Record<string, string> = {};
  (assignments || []).forEach((a) => {
    restMap[a.id] = formatDurationSeconds(a.restSeconds ?? defaultRestSec);
  });
  return restMap;
}

export function resizeSetPrescriptions(
  assignment: RoutineExercise,
  nextCount: number,
  createId: () => string
): SetPrescription[] | undefined {
  const existing = assignment.setPrescriptions;
  if (!existing || existing.length === 0) return undefined;
  const boundedCount = clampAssignmentSetCount(nextCount, DEFAULT_ASSIGNMENT_SETS);
  const reindexed = existing.map((sp, i) => ({ ...sp, order: i }));
  if (boundedCount > reindexed.length) {
    const extra: SetPrescription[] = Array.from(
      { length: boundedCount - reindexed.length },
      (_, i) => ({
        id: `sp-${createId().slice(0, 8)}`,
        order: reindexed.length + i,
        type: 'working',
        targetReps: assignment.prescribedReps,
        restSeconds: assignment.restSeconds,
      })
    );
    return [...reindexed, ...extra];
  }
  return reindexed.slice(0, boundedCount);
}

export function validateRoutineDraft(
  draft: Routine,
  restTextById: Record<string, string>,
  defsMap: Map<string, ExerciseDefinition>
): string | null {
  if (!draft.name.trim()) {
    return 'Routine name cannot be empty.';
  }
  for (const a of draft.exerciseAssignments) {
    const meta = defsMap.get(a.exerciseDefinitionId);
    const exName = meta?.name || 'exercise';

    const setCheck = validateNewAssignmentSetCount(a.prescribedSets);
    if (!setCheck.ok) {
      return `Invalid set count on ${exName}: ${setCheck.error}`;
    }

    const restText = restTextById[a.id];
    if (restText !== undefined && parseDurationToSeconds(restText) === undefined) {
      return `Invalid rest duration "${restText}" on ${exName}. Use e.g. 90s, 2m, or 1:30.`;
    }

    if (a.setPrescriptions !== undefined) {
      if (!Array.isArray(a.setPrescriptions)) {
        return `Invalid set prescriptions on ${exName}.`;
      }
      if (a.setPrescriptions.length > MAX_ASSIGNMENT_SETS) {
        return `Custom set prescriptions on ${exName} cannot exceed ${MAX_ASSIGNMENT_SETS} sets.`;
      }
      if (a.setPrescriptions.length > 0 && a.setPrescriptions.length !== setCheck.sets) {
        return `Custom set prescriptions count (${a.setPrescriptions.length}) must match prescribed sets (${setCheck.sets}) on ${exName}.`;
      }
      for (let i = 0; i < a.setPrescriptions.length; i++) {
        const sp = a.setPrescriptions[i];
        if (!Number.isInteger(sp.order) || sp.order !== i) {
          return `Set ${i + 1} on ${exName} has invalid order (${sp.order}); expected ${i}.`;
        }
        if (!VALID_SET_TYPES.has(sp.type)) {
          return `Set ${i + 1} on ${exName} has unsupported set type "${String(sp.type)}".`;
        }
        if (sp.targetWeightKg !== undefined && (!Number.isFinite(sp.targetWeightKg) || sp.targetWeightKg < 0)) {
          return `Set ${i + 1} weight must be a finite number >= 0.`;
        }
        if (sp.targetDurationSeconds !== undefined && (!Number.isFinite(sp.targetDurationSeconds) || sp.targetDurationSeconds < 0)) {
          return `Set ${i + 1} duration must be a finite number >= 0.`;
        }
        if (sp.targetDistanceMeters !== undefined && (!Number.isFinite(sp.targetDistanceMeters) || sp.targetDistanceMeters < 0)) {
          return `Set ${i + 1} distance must be a finite number >= 0.`;
        }
        if (sp.targetRpe !== undefined && (!Number.isFinite(sp.targetRpe) || sp.targetRpe < 1 || sp.targetRpe > 10)) {
          return `Set ${i + 1} RPE must be between 1 and 10.`;
        }
        if (sp.targetRir !== undefined && (!Number.isFinite(sp.targetRir) || sp.targetRir < 0 || sp.targetRir > 10)) {
          return `Set ${i + 1} RIR must be between 0 and 10.`;
        }
        if (sp.restSeconds !== undefined && (!Number.isFinite(sp.restSeconds) || sp.restSeconds < 0 || sp.restSeconds > 3600)) {
          return `Set ${i + 1} rest must be between 0 and 3600 seconds.`;
        }
      }
    }
  }
  return null;
}

export function normalizeRoutineForSave(
  draft: Routine,
  restTextById: Record<string, string>,
  defaultRestSec: number
): Routine {
  return {
    ...draft,
    name: draft.name.trim(),
    badge: draft.badge?.trim() || draft.type.toUpperCase(),
    description: draft.description?.trim() || undefined,
    exerciseAssignments: normalizeAssignments(
      draft.exerciseAssignments.map((a) => {
        const parsedRest =
          restTextById[a.id] !== undefined
            ? parseDurationToSeconds(restTextById[a.id]) ?? a.restSeconds ?? defaultRestSec
            : a.restSeconds ?? defaultRestSec;
        return {
          ...a,
          prescribedSets: clampAssignmentSetCount(a.prescribedSets, DEFAULT_ASSIGNMENT_SETS),
          restSeconds: parsedRest,
        };
      })
    ),
  };
}
