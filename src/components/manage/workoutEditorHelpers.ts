import {
  ExerciseDefinition,
  Routine,
  RoutineExercise,
  SetPrescription,
} from '../../types/fitness';
import {
  formatDurationSeconds,
  parseDurationToSeconds,
} from '../../utils/unitConversion';

export const MIN_ASSIGNMENT_SETS = 1;
export const MAX_ASSIGNMENT_SETS = 30;
export const DEFAULT_ASSIGNMENT_SETS = 3;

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
 * Normalizes exercise assignment ordering and removes orphaned single-member superset group IDs.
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
    const { supersetGroupId: _drop, ...rest } = a;
    return {
      ...rest,
      order: idx,
      prescribedSets: clampAssignmentSetCount(a.prescribedSets, DEFAULT_ASSIGNMENT_SETS),
      ...(keepGroup ? { supersetGroupId: a.supersetGroupId } : {}),
    };
  });
}

/**
 * Produces deterministic superset labels ("Superset A", "Superset B", ...) for groups with 2+ members.
 */
export function getSupersetLabels(assignments: RoutineExercise[]): Map<string, string> {
  const counts = new Map<string, number>();
  for (const a of assignments) {
    if (a.supersetGroupId) {
      counts.set(a.supersetGroupId, (counts.get(a.supersetGroupId) ?? 0) + 1);
    }
  }
  const map = new Map<string, string>();
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let idx = 0;
  for (const a of assignments) {
    if (a.supersetGroupId && (counts.get(a.supersetGroupId) ?? 0) >= 2 && !map.has(a.supersetGroupId)) {
      const letter = alphabet[idx % alphabet.length];
      map.set(a.supersetGroupId, `Superset ${letter}`);
      idx += 1;
    }
  }
  return map;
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
  if (nextCount > existing.length) {
    const extra: SetPrescription[] = Array.from(
      { length: nextCount - existing.length },
      (_, i) => ({
        id: `sp-${createId().slice(0, 8)}`,
        order: existing.length + i,
        type: 'working',
        targetReps: assignment.prescribedReps,
        restSeconds: assignment.restSeconds,
      })
    );
    return [...existing, ...extra];
  }
  return existing.slice(0, nextCount).map((sp, i) => ({ ...sp, order: i }));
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

    if (a.setPrescriptions) {
      for (let i = 0; i < a.setPrescriptions.length; i++) {
        const sp = a.setPrescriptions[i];
        if (sp.targetWeightKg !== undefined && (sp.targetWeightKg < 0 || !Number.isFinite(sp.targetWeightKg))) {
          return `Set ${i + 1} weight must be >= 0.`;
        }
        if (sp.targetRpe !== undefined && (sp.targetRpe < 1 || sp.targetRpe > 10)) {
          return `Set ${i + 1} RPE must be between 1 and 10.`;
        }
        if (sp.targetRir !== undefined && (sp.targetRir < 0 || sp.targetRir > 10)) {
          return `Set ${i + 1} RIR must be between 0 and 10.`;
        }
        if (sp.restSeconds !== undefined && (sp.restSeconds < 0 || sp.restSeconds > 3600)) {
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
