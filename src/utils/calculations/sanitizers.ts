import {
  SessionLog,
  SetLog,
  SetPrescription,
  SetType,
  ExerciseDefinition,
  ExerciseLoadMode,
  ExerciseTrackingMode,
  ExerciseLaterality,
  EquipmentCategory,
  MuscleGroup,
  MovementPattern,
  Routine,
  RoutineExercise,
  TrainingProgram,
  ProgramSchedule,
  ScheduleSlot,
  ScheduleSlotKind,
  WeeklyScheduleSlot,
  WeekdayIndex,
  CardioFinisher,
  WorkoutType,
  AppState,
  WeightLogEntry,
  RoutineSnapshot,
  ExerciseSnapshot,
  HistoricalScheduleSnapshot,
  LegacyWorkout
} from '../../types/fitness';
import {
  DEFAULT_USER_PREFERENCES,
  parseDurationToSeconds,
  sanitizeUserPreferences,
} from '../unitConversion';
import { stripOrphanSupersetGroupIds } from '../supersetLabels';
import { CYCLE_LENGTH, dk, isValidCalendarDate } from './dateHelpers';

export const BODY_WEIGHT_LIMITS = {
  min: 20,
  max: 300,
} as const;

/**
 * Sanitizes a millisecond timestamp into a non-negative finite integer.
 */
export function sanitizeTimestamp(raw: any, fallback: number = 0): number {
  if (raw === null || raw === undefined || raw === false) return fallback;
  if (typeof raw === 'string' && raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
}

/**
 * Strictly parses persisted boolean flags so stringified falsey values like "false" or "0"
 * never coerce to true via Boolean(val).
 */
export function parseStrictBoolean(val: unknown): boolean {
  return val === true;
}

export const MIN_ASSIGNMENT_SETS = 1;
export const MAX_ASSIGNMENT_SETS = 30;
export const DEFAULT_ASSIGNMENT_SETS = 3;

/**
 * Canonical integer set count sanitizer enforcing bounds [MIN_ASSIGNMENT_SETS, MAX_ASSIGNMENT_SETS] (1–30).
 * Rejects booleans, non-finite numbers, negative/zero values, and unreasonable counts.
 */
export function sanitizeWorkoutSetCount(
  rawSets: unknown,
  fallback: number = DEFAULT_ASSIGNMENT_SETS
): number {
  if (typeof rawSets === 'boolean' || rawSets === null || rawSets === undefined) {
    return fallback;
  }
  if (typeof rawSets === 'string' && rawSets.trim() === '') {
    return fallback;
  }
  const num = typeof rawSets === 'number' ? rawSets : Number(String(rawSets).trim());
  if (!Number.isFinite(num) || num < MIN_ASSIGNMENT_SETS || num > MAX_ASSIGNMENT_SETS) {
    return fallback;
  }
  return Math.floor(num);
}

export interface RawSetLog {
  id?: string;
  weight?: string | number;
  weightKg?: string | number;
  reps?: string | number;
  done?: boolean;
  completed?: boolean;
  setType?: SetType | string;
  type?: SetType | string;
  rpe?: string | number;
  rir?: string | number;
  durationSeconds?: string | number;
  distanceMeters?: string | number;
  tempo?: string;
  note?: string;
  notes?: string;
  targetReps?: string | number;
  targetWeight?: string | number;
  isWarmup?: boolean;
  warmup?: boolean;
}

export interface RawSessionLogInput {
  id: string;
  routineId?: string;
  workoutId?: string;
  programId?: string;
  date?: string;
  sets?: Record<string, RawSetLog[] | undefined>;
  routineSnapshot?: Partial<RoutineSnapshot>;
  exerciseSnapshots?: Record<string, Partial<ExerciseSnapshot>>;
  scheduleOccurrenceId?: string | null;
  scheduleSnapshot?: Partial<HistoricalScheduleSnapshot> | null;
  complete?: boolean;
  durationMinutes?: number | string;
  duration?: number | string;
  migrationWarnings?: string[];
  updatedAt?: number;
}

export const VALID_SET_TYPES: ReadonlySet<SetType> = new Set([
  'warmup',
  'working',
  'drop',
  'failure',
  'amrap',
]);

export const VALID_TRACKING_MODES: ReadonlySet<ExerciseTrackingMode> = new Set([
  'weight_reps',
  'reps_only',
  'duration',
  'distance',
]);

export const VALID_LATERALITY_VALUES: ReadonlySet<ExerciseLaterality> = new Set([
  'bilateral',
  'unilateral',
  'alternating',
  'not_applicable',
]);

export const VALID_EQUIPMENT_CATEGORIES: ReadonlySet<EquipmentCategory> = new Set([
  'barbell',
  'dumbbell',
  'cable',
  'machine',
  'kettlebell',
  'bodyweight',
  'band',
  'smith_machine',
  'trap_bar',
  'ez_bar',
  'plate',
  'cardio_machine',
  'other',
]);

export const VALID_MUSCLE_GROUPS: ReadonlySet<MuscleGroup> = new Set([
  'chest',
  'front_delts',
  'side_delts',
  'rear_delts',
  'lats',
  'upper_back',
  'lower_back',
  'biceps',
  'triceps',
  'forearms',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'core',
]);

/**
 * Shared strict parser for weight values.
 * - Accepts finite positive numbers or numeric strings representing valid integers/decimals.
 * - Rejects non-numeric characters (e.g. "12abc"), negative values, and extreme out-of-range values.
 * - Default range: min = 0, max = 5000 (kg)
 */
export function parseStrictWeight(val: unknown, min: number = 0, max: number = 5000): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return (Number.isFinite(val) && val >= min && val <= max) ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return (Number.isFinite(num) && num >= min && num <= max) ? num : null;
  }
  return null;
}

/**
 * Shared strict parser for repetitions (reps).
 * - Reps must be strictly WHOLE positive numbers (integers).
 * - Rejects decimals (e.g. "5.5"), non-numeric strings (e.g. "12abc"), negative values, and non-finite values.
 * - Default range: min = 0, max = 1000
 */
export function parseStrictReps(val: unknown, min: number = 0, max: number = 1000): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return (Number.isFinite(val) && Number.isInteger(val) && val >= min && val <= max) ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed) return null;
    if (!/^\d+$/.test(trimmed)) return null;
    const num = Number(trimmed);
    return (Number.isFinite(num) && Number.isInteger(num) && num >= min && num <= max) ? num : null;
  }
  return null;
}

export function parseStrictRpe(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return undefined;
  const num = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(num) || num < 1 || num > 10) return undefined;
  return Math.round(num * 2) / 2;
}

export function parseStrictRir(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return undefined;
  const num = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(num) || num < 0 || num > 10) return undefined;
  return Math.round(num * 2) / 2;
}

export function parseStrictDurationSeconds(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return undefined;
  const num = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(num) || num < 0 || num > 86400) return undefined;
  return Math.round(num);
}

export function parseStrictDistanceMeters(val: unknown): number | undefined {
  if (val === null || val === undefined || val === '' || typeof val === 'boolean') return undefined;
  const num = typeof val === 'number' ? val : Number(String(val).trim());
  if (!Number.isFinite(num) || num < 0 || num > 1_000_000) return undefined;
  return Math.round(num * 100) / 100;
}

export function sanitizeSetType(raw: unknown, isWarmupFlag?: unknown): SetType | undefined {
  if (isWarmupFlag === true) return 'warmup';
  if (typeof raw !== 'string') return undefined;
  const normalized = raw.trim().toLowerCase() as SetType;
  return VALID_SET_TYPES.has(normalized) ? normalized : undefined;
}

/**
 * Pure helper to sanitize a single SetLog ensuring valid types and defaults.
 * Guaranteed 100% deterministic: NEVER generates random IDs under any circumstances.
 */
export function sanitizeSetLog(set: RawSetLog | null | undefined, fallbackId: string = 'set_0'): SetLog {
  const id = (set?.id && String(set.id).trim().length > 0)
    ? String(set.id).trim()
    : (fallbackId && fallbackId.trim().length > 0 ? fallbackId.trim() : 'set_0');
  const rawWeight = set?.weight !== undefined ? set.weight : (set?.weightKg !== undefined ? set.weightKg : '');
  const parsedW = parseStrictWeight(rawWeight, 0, 5000);
  const weightStr = parsedW !== null ? String(rawWeight).trim() : '';

  const parsedR = parseStrictReps(set?.reps, 0, 1000);
  const repsStr = parsedR !== null ? String(set?.reps).trim() : '';
  const done = parseStrictBoolean(set?.done ?? set?.completed);

  const setType = sanitizeSetType(set?.setType ?? set?.type, set?.isWarmup ?? set?.warmup);
  const rpe = parseStrictRpe(set?.rpe);
  const rir = parseStrictRir(set?.rir);
  const durationSeconds = parseStrictDurationSeconds(set?.durationSeconds);
  const distanceMeters = parseStrictDistanceMeters(set?.distanceMeters);
  const tempo = typeof set?.tempo === 'string' && set.tempo.trim() ? set.tempo.trim().slice(0, 32) : undefined;
  const rawNote = typeof set?.note === 'string' ? set.note : (typeof set?.notes === 'string' ? set.notes : '');
  const note = rawNote.trim() ? rawNote.trim().slice(0, 240) : undefined;

  return {
    id,
    weight: weightStr,
    reps: repsStr,
    done,
    ...(setType ? { setType } : {}),
    ...(rpe !== undefined ? { rpe } : {}),
    ...(rir !== undefined ? { rir } : {}),
    ...(durationSeconds !== undefined ? { durationSeconds } : {}),
    ...(distanceMeters !== undefined ? { distanceMeters } : {}),
    ...(tempo ? { tempo } : {}),
    ...(note ? { note } : {}),
  };
}

export function sanitizeSetPrescription(
  raw: any,
  order: number,
  fallbackId: string = `sp_${order}`
): SetPrescription {
  const id = (typeof raw?.id === 'string' && raw.id.trim().length > 0)
    ? raw.id.trim()
    : fallbackId;
  const type = sanitizeSetType(raw?.type ?? raw?.setType) ?? 'working';
  const targetReps = typeof raw?.targetReps === 'string' && raw.targetReps.trim()
    ? raw.targetReps.trim().slice(0, 32)
    : undefined;
  const parsedWeight = parseStrictWeight(raw?.targetWeightKg, 0, 5000);
  const parsedDuration = parseStrictDurationSeconds(raw?.targetDurationSeconds);
  const targetDurationSeconds = parsedDuration !== undefined && parsedDuration > 0 ? parsedDuration : undefined;
  const parsedDistance = parseStrictDistanceMeters(raw?.targetDistanceMeters);
  const targetDistanceMeters = parsedDistance !== undefined && parsedDistance > 0 ? parsedDistance : undefined;
  const targetRpe = parseStrictRpe(raw?.targetRpe);
  const targetRir = parseStrictRir(raw?.targetRir);
  const restSeconds = parseDurationToSeconds(raw?.restSeconds);
  const tempo = typeof raw?.tempo === 'string' && raw.tempo.trim() ? raw.tempo.trim().slice(0, 32) : undefined;

  return {
    id,
    order: Number.isInteger(raw?.order) && raw.order >= 0 ? raw.order : order,
    type,
    ...(targetReps !== undefined ? { targetReps } : {}),
    ...(parsedWeight !== null ? { targetWeightKg: parsedWeight } : {}),
    ...(targetDurationSeconds !== undefined ? { targetDurationSeconds } : {}),
    ...(targetDistanceMeters !== undefined ? { targetDistanceMeters } : {}),
    ...(targetRpe !== undefined ? { targetRpe } : {}),
    ...(targetRir !== undefined ? { targetRir } : {}),
    ...(restSeconds !== undefined ? { restSeconds } : {}),
    ...(tempo !== undefined ? { tempo } : {}),
  };
}

export function normalizeLegacyEquipmentToCategories(raw: unknown, existingCustom?: string): {
  equipment: EquipmentCategory[];
  customEquipment?: string;
} {
  const categories = new Set<EquipmentCategory>();
  const customParts: string[] = [];

  if (typeof existingCustom === 'string' && existingCustom.trim()) {
    customParts.push(existingCustom.trim());
  }

  const processToken = (token: string) => {
    const trimmed = token.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase().replace(/[\s-]+/g, '_');

    if (VALID_EQUIPMENT_CATEGORIES.has(lower as EquipmentCategory)) {
      categories.add(lower as EquipmentCategory);
      return;
    }

    if (/\b(barbell|bb)\b/i.test(trimmed)) categories.add('barbell');
    else if (/\b(dumbbell|dumbbells|db)\b/i.test(trimmed)) categories.add('dumbbell');
    else if (/\bcable\b/i.test(trimmed)) categories.add('cable');
    else if (/\bsmith\b/i.test(trimmed)) categories.add('smith_machine');
    else if (/\btrap\b/i.test(trimmed)) categories.add('trap_bar');
    else if (/\bez[- ]?bar\b/i.test(trimmed)) categories.add('ez_bar');
    else if (/\bmachine\b/i.test(trimmed)) categories.add('machine');
    else if (/\b(kettlebell|kb)\b/i.test(trimmed)) categories.add('kettlebell');
    else if (/\b(bodyweight|body[- ]?weight|calisthenic)\b/i.test(trimmed)) categories.add('bodyweight');
    else if (/\bbands?\b/i.test(trimmed)) categories.add('band');
    else if (/\bplates?\b/i.test(trimmed)) categories.add('plate');
    else if (/\b(treadmill|bike|erg|rower|elliptical|cardio)\b/i.test(trimmed)) categories.add('cardio_machine');
    else {
      categories.add('other');
      customParts.push(trimmed);
    }
  };

  if (Array.isArray(raw)) {
    raw.forEach((item) => {
      if (typeof item === 'string') processToken(item);
    });
  } else if (typeof raw === 'string' && raw.trim()) {
    raw.split(/[,/|]/).forEach(processToken);
  }

  const customEquipment = customParts.length > 0 ? Array.from(new Set(customParts)).join(', ') : undefined;
  return {
    equipment: Array.from(categories),
    ...(customEquipment ? { customEquipment } : {}),
  };
}

export function sanitizeMuscleGroupList(raw: unknown, exclude?: ReadonlySet<MuscleGroup>): MuscleGroup[] {
  if (!Array.isArray(raw)) return [];
  const result: MuscleGroup[] = [];
  const seen = new Set<MuscleGroup>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const normalized = item.trim().toLowerCase() as MuscleGroup;
    if (VALID_MUSCLE_GROUPS.has(normalized) && !seen.has(normalized) && !exclude?.has(normalized)) {
      seen.add(normalized);
      result.push(normalized);
    }
  }
  return result;
}

export function sanitizeExerciseSnapshot(
  raw: any,
  fallbackRoutineExerciseId: string
): ExerciseSnapshot {
  const routineExerciseId = (typeof raw?.routineExerciseId === 'string' && raw.routineExerciseId.trim())
    ? raw.routineExerciseId.trim()
    : fallbackRoutineExerciseId;
  const exerciseDefinitionId = (typeof raw?.exerciseDefinitionId === 'string' && raw.exerciseDefinitionId.trim())
    ? raw.exerciseDefinitionId.trim()
    : 'unknown';
  const plannedExerciseDefinitionId = (typeof raw?.plannedExerciseDefinitionId === 'string' && raw.plannedExerciseDefinitionId.trim())
    ? raw.plannedExerciseDefinitionId.trim()
    : undefined;

  const primaryMuscles = sanitizeMuscleGroupList(raw?.primaryMuscles);
  const primarySet = new Set<MuscleGroup>(primaryMuscles);
  const secondaryMuscles = sanitizeMuscleGroupList(raw?.secondaryMuscles, primarySet);
  const { equipment, customEquipment } = normalizeLegacyEquipmentToCategories(raw?.equipment, raw?.customEquipment);

  const rawLoadMode = typeof raw?.loadMode === 'string' ? raw.loadMode.trim() : '';
  const loadMode = VALID_LOAD_MODES.has(rawLoadMode as ExerciseLoadMode) ? (rawLoadMode as ExerciseLoadMode) : undefined;
  const rawPattern = typeof raw?.movementPattern === 'string' ? raw.movementPattern.trim() : '';
  const movementPattern = VALID_MOVEMENT_PATTERNS.has(rawPattern as MovementPattern) ? (rawPattern as MovementPattern) : undefined;
  const rawTracking = typeof raw?.trackingMode === 'string' ? raw.trackingMode.trim() : '';
  const trackingMode = VALID_TRACKING_MODES.has(rawTracking as ExerciseTrackingMode) ? (rawTracking as ExerciseTrackingMode) : undefined;
  const rawLat = typeof raw?.laterality === 'string' ? raw.laterality.trim() : '';
  const laterality = VALID_LATERALITY_VALUES.has(rawLat as ExerciseLaterality) ? (rawLat as ExerciseLaterality) : undefined;

  return {
    routineExerciseId,
    exerciseDefinitionId,
    ...(plannedExerciseDefinitionId ? { plannedExerciseDefinitionId } : {}),
    ...(raw?.isSubstitution === true ? { isSubstitution: true } : {}),
    name: (typeof raw?.name === 'string' && raw.name.trim()) ? raw.name.trim() : 'Unknown Exercise',
    primaryMuscles,
    secondaryMuscles,
    equipment,
    ...(customEquipment ? { customEquipment } : {}),
    ...(movementPattern ? { movementPattern } : {}),
    ...(loadMode ? { loadMode } : {}),
    ...(trackingMode ? { trackingMode } : {}),
    ...(laterality ? { laterality } : {}),
    ...(typeof raw?.target === 'string' && raw.target.trim() ? { target: raw.target.trim() } : {}),
    ...(raw?.metadataIncomplete === true ? { metadataIncomplete: true } : {}),
  };
}

/**
 * Hardens and sanitizes a complete SessionLog according to the GainLog schema v3 data contract.
 * Guaranteed 100% idempotent.
 */
export function sanitizeSessionLog(rawLog: RawSessionLogInput): SessionLog {
  const rawId = String(rawLog?.id || '').trim();
  const rawRoutineId = String(rawLog?.routineId || rawLog?.workoutId || '').trim();
  const rawProgramId = typeof rawLog?.programId === 'string' && rawLog.programId.trim()
    ? rawLog.programId.trim()
    : undefined;

  const rawDateStr = typeof rawLog?.date === 'string' ? rawLog.date.trim() : '';
  const validDate = isValidCalendarDate(rawDateStr) ? rawDateStr : '';

  const sanitizedSets: Record<string, SetLog[]> = {};
  if (rawLog?.sets && typeof rawLog.sets === 'object') {
    Object.entries(rawLog.sets).forEach(([assignmentOrDefKey, setsList]) => {
      if (Array.isArray(setsList)) {
        sanitizedSets[assignmentOrDefKey] = setsList.map((s, idx) =>
          sanitizeSetLog(s, `${assignmentOrDefKey}_set_${idx}`)
        );
      }
    });
  }

  const rawRoutineSnapshot = rawLog?.routineSnapshot;
  const rawType = String(rawRoutineSnapshot?.type || '').toLowerCase();
  const routineType: WorkoutType = VALID_WORKOUT_TYPES.has(rawType as WorkoutType) ? (rawType as WorkoutType) : 'custom';
  const routineSnapshot: RoutineSnapshot = {
    name: (typeof rawRoutineSnapshot?.name === 'string' && rawRoutineSnapshot.name.trim())
      ? rawRoutineSnapshot.name.trim()
      : 'Workout',
    type: routineType,
    ...(typeof rawRoutineSnapshot?.badge === 'string' && rawRoutineSnapshot.badge.trim()
      ? { badge: rawRoutineSnapshot.badge.trim() }
      : {}),
    ...(typeof rawRoutineSnapshot?.description === 'string' && rawRoutineSnapshot.description.trim()
      ? { description: rawRoutineSnapshot.description.trim() }
      : {}),
  };

  const exerciseSnapshots: Record<string, ExerciseSnapshot> = {};
  if (rawLog?.exerciseSnapshots && typeof rawLog.exerciseSnapshots === 'object') {
    Object.entries(rawLog.exerciseSnapshots).forEach(([key, snap]) => {
      if (snap && typeof snap === 'object') {
        exerciseSnapshots[key] = sanitizeExerciseSnapshot(snap, key);
      }
    });
  }

  const scheduleOccurrenceId =
    typeof rawLog?.scheduleOccurrenceId === 'string' && rawLog.scheduleOccurrenceId.trim()
      ? rawLog.scheduleOccurrenceId.trim().slice(0, 128)
      : rawLog?.scheduleOccurrenceId === null
        ? null
        : undefined;

  let scheduleSnapshot: HistoricalScheduleSnapshot | null | undefined;
  if (rawLog?.scheduleSnapshot === null) {
    scheduleSnapshot = null;
  } else if (rawLog?.scheduleSnapshot && typeof rawLog.scheduleSnapshot === 'object' && !Array.isArray(rawLog.scheduleSnapshot)) {
    const rawSched = rawLog.scheduleSnapshot;
    const validKinds = new Set<ScheduleSlotKind | 'unassigned'>(['routine', 'rest', 'recovery', 'unassigned']);
    const schedKind = typeof rawSched.kind === 'string' && validKinds.has(rawSched.kind as ScheduleSlotKind | 'unassigned')
      ? (rawSched.kind as ScheduleSlotKind | 'unassigned')
      : undefined;
    const schedMode = rawSched.mode === 'rotation' || rawSched.mode === 'weekly' ? rawSched.mode : undefined;
    const schedPos = typeof rawSched.schedulePosition === 'number' && Number.isInteger(rawSched.schedulePosition) && rawSched.schedulePosition >= 1 && rawSched.schedulePosition <= 28
      ? rawSched.schedulePosition
      : rawSched.schedulePosition === null
        ? null
        : undefined;
    const schedWeekday = typeof rawSched.weekday === 'number' && Number.isInteger(rawSched.weekday) && rawSched.weekday >= 0 && rawSched.weekday <= 6
      ? (rawSched.weekday as WeekdayIndex)
      : undefined;
    scheduleSnapshot = {
      ...(typeof rawSched.programId === 'string' && rawSched.programId.trim() ? { programId: rawSched.programId.trim() } : {}),
      ...(typeof rawSched.programName === 'string' && rawSched.programName.trim() ? { programName: rawSched.programName.trim() } : {}),
      ...(schedMode ? { mode: schedMode } : {}),
      ...(schedPos !== undefined ? { schedulePosition: schedPos } : {}),
      ...(schedWeekday !== undefined ? { weekday: schedWeekday } : {}),
      ...(schedKind ? { kind: schedKind } : {}),
      ...(typeof rawSched.expectedRoutineId === 'string' && rawSched.expectedRoutineId.trim()
        ? { expectedRoutineId: rawSched.expectedRoutineId.trim() }
        : rawSched.expectedRoutineId === null
          ? { expectedRoutineId: null }
          : {}),
      ...(typeof rawSched.expectedRoutineName === 'string' && rawSched.expectedRoutineName.trim() ? { expectedRoutineName: rawSched.expectedRoutineName.trim() } : {}),
      ...(typeof rawSched.wasScheduledDay === 'boolean' ? { wasScheduledDay: rawSched.wasScheduledDay } : {}),
      ...(typeof rawSched.wasScheduledRoutineMatch === 'boolean' ? { wasScheduledRoutineMatch: rawSched.wasScheduledRoutineMatch } : {}),
      ...(typeof rawSched.label === 'string' && rawSched.label.trim() ? { label: rawSched.label.trim() } : {}),
    };
  }

  const rawDuration = rawLog?.durationMinutes !== undefined ? rawLog?.durationMinutes : rawLog?.duration;
  const durationMin = Number(rawDuration);

  let isComplete = false;
  if (typeof rawLog?.complete === 'boolean') {
    isComplete = rawLog.complete;
  } else if (rawLog?.complete === undefined) {
    if (typeof (rawLog as any)?.completed === 'boolean') {
      isComplete = (rawLog as any).completed;
    } else if (typeof (rawLog as any)?.isComplete === 'boolean') {
      isComplete = (rawLog as any).isComplete;
    } else {
      const hasAnyDoneSet = Object.values(sanitizedSets).some(sets =>
        Array.isArray(sets) && sets.some(s => s && s.done)
      );
      isComplete = hasAnyDoneSet;
    }
  } else {
    isComplete = false;
  }

  if (isComplete && (!rawId || !rawRoutineId || !validDate)) {
    isComplete = false;
  }

  const migrationWarnings = Array.isArray(rawLog?.migrationWarnings)
    ? rawLog.migrationWarnings.filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
    : undefined;

  return {
    id: rawId,
    routineId: rawRoutineId,
    ...(rawProgramId ? { programId: rawProgramId } : {}),
    date: validDate,
    sets: sanitizedSets,
    routineSnapshot,
    exerciseSnapshots,
    ...(scheduleOccurrenceId !== undefined ? { scheduleOccurrenceId } : {}),
    ...(scheduleSnapshot !== undefined ? { scheduleSnapshot } : {}),
    complete: isComplete,
    durationMinutes: Number.isFinite(durationMin) && durationMin >= 0 ? Math.floor(durationMin) : 0,
    ...(migrationWarnings && migrationWarnings.length > 0 ? { migrationWarnings } : {}),
    ...(rawLog?.updatedAt !== undefined ? { updatedAt: sanitizeTimestamp(rawLog.updatedAt, 0) } : {})
  };
}

const VALID_LOAD_MODES: Set<ExerciseLoadMode> = new Set([
  'external',
  'bodyweight',
  'added_load',
  'assistance'
]);

const VALID_MOVEMENT_PATTERNS: Set<MovementPattern> = new Set([
  'horizontal_push',
  'vertical_push',
  'horizontal_pull',
  'vertical_pull',
  'squat',
  'hinge',
  'lunge',
  'carry',
  'core_stability',
  'rotation'
]);

/**
 * Sanitizes and validates a schema-v3 ExerciseDefinition ensuring disjoint primary/secondary muscles,
 * controlled equipment categories, tracking/load/laterality modes, aliases, and non-destructive archival timestamp.
 */
export function sanitizeExerciseDefinition(raw: any, fallbackId: string = ''): ExerciseDefinition {
  const id = String(raw?.id || fallbackId || '').trim();
  const rawLoadMode = typeof raw?.loadMode === 'string' ? raw.loadMode.trim() : '';
  const loadMode: ExerciseLoadMode = VALID_LOAD_MODES.has(rawLoadMode as ExerciseLoadMode)
    ? (rawLoadMode as ExerciseLoadMode)
    : 'external';
  const rawTrackingMode = typeof raw?.trackingMode === 'string' ? raw.trackingMode.trim() : '';
  const trackingMode: ExerciseTrackingMode = VALID_TRACKING_MODES.has(rawTrackingMode as ExerciseTrackingMode)
    ? (rawTrackingMode as ExerciseTrackingMode)
    : (loadMode === 'bodyweight' ? 'reps_only' : 'weight_reps');
  const rawLaterality = typeof raw?.laterality === 'string' ? raw.laterality.trim() : '';
  const laterality = VALID_LATERALITY_VALUES.has(rawLaterality as ExerciseLaterality)
    ? (rawLaterality as ExerciseLaterality)
    : undefined;
  const rawPattern = typeof raw?.movementPattern === 'string' ? raw.movementPattern.trim() : '';
  const movementPattern = VALID_MOVEMENT_PATTERNS.has(rawPattern as MovementPattern)
    ? (rawPattern as MovementPattern)
    : undefined;

  const primaryMuscles = sanitizeMuscleGroupList(raw?.primaryMuscles);
  const primarySet = new Set<MuscleGroup>(primaryMuscles);
  const secondaryMuscles = sanitizeMuscleGroupList(raw?.secondaryMuscles, primarySet);
  const { equipment, customEquipment } = normalizeLegacyEquipmentToCategories(raw?.equipment, raw?.customEquipment);

  const aliases: string[] | undefined = Array.isArray(raw?.aliases)
    ? Array.from(new Set(raw.aliases.map((a: unknown) => String(a ?? '').trim()).filter(Boolean)))
    : undefined;
  const tags: string[] = Array.isArray(raw?.tags)
    ? Array.from(new Set(raw.tags.map((t: unknown) => String(t ?? '').trim()).filter(Boolean)))
    : [];

  const archivedAt = typeof raw?.archivedAt === 'number' && Number.isFinite(raw.archivedAt) && raw.archivedAt > 0
    ? Math.floor(raw.archivedAt)
    : undefined;
  const createdAt = raw?.createdAt !== undefined ? sanitizeTimestamp(raw.createdAt, 0) : undefined;

  return {
    id,
    name: String(raw?.name || '').trim() || 'Exercise',
    ...(aliases && aliases.length > 0 ? { aliases } : {}),
    target: String(raw?.target || '').trim(),
    primaryMuscles,
    secondaryMuscles,
    equipment,
    ...(customEquipment ? { customEquipment } : {}),
    ...(movementPattern ? { movementPattern } : {}),
    loadMode,
    trackingMode,
    ...(laterality ? { laterality } : {}),
    instructions: String(raw?.instructions || '').trim(),
    tags,
    ...(archivedAt !== undefined ? { archivedAt } : {}),
    ...(createdAt !== undefined ? { createdAt } : {}),
    updatedAt: sanitizeTimestamp(raw?.updatedAt, 0)
  };
}

const VALID_WORKOUT_TYPES: Set<WorkoutType> = new Set([
  'push', 'pull', 'hybrid', 'rest', 'date', 'upper', 'lower', 'custom'
]);

export function sanitizeRoutineExercise(
  raw: any,
  order: number,
  fallbackId: string = `re_${order}`
): RoutineExercise {
  const exerciseDefinitionId = String(raw?.exerciseDefinitionId || raw?.exerciseId || '').trim();
  const rawId = typeof raw?.id === 'string' ? raw.id.trim() : '';
  // Guard: never allow RoutineExercise.id to equal exerciseDefinitionId
  const id = (rawId && rawId !== exerciseDefinitionId) ? rawId : fallbackId;

  const prescribedSets = sanitizeWorkoutSetCount(
    raw?.prescribedSets ?? raw?.sets,
    DEFAULT_ASSIGNMENT_SETS
  );
  const prescribedReps = String(raw?.prescribedReps ?? raw?.reps ?? '10–12').trim() || '10–12';
  const restSeconds = parseDurationToSeconds(raw?.restSeconds ?? raw?.rest);
  const note = String(raw?.note || '').trim();
  const tags: string[] = Array.isArray(raw?.tags)
    ? Array.from(new Set(raw.tags.map((t: unknown) => String(t ?? '').trim()).filter(Boolean)))
    : [];

  const setPrescriptions = Array.isArray(raw?.setPrescriptions)
    ? raw.setPrescriptions
        .slice(0, prescribedSets)
        .map((sp: any, idx: number) => ({
          ...sanitizeSetPrescription(sp, idx, `${id}_sp_${idx}`),
          order: idx,
        }))
    : undefined;

  const alternativeExerciseDefinitionIds: string[] | undefined = Array.isArray(raw?.alternativeExerciseDefinitionIds)
    ? Array.from(new Set(
        raw.alternativeExerciseDefinitionIds
          .map((altId: unknown) => String(altId ?? '').trim())
          .filter((altId: string) => altId.length > 0 && altId !== exerciseDefinitionId)
      ))
    : undefined;

  const supersetGroupId = typeof raw?.supersetGroupId === 'string' && raw.supersetGroupId.trim()
    ? raw.supersetGroupId.trim()
    : undefined;

  return {
    id,
    exerciseDefinitionId,
    order: Number.isInteger(raw?.order) && raw.order >= 0 ? raw.order : order,
    prescribedSets,
    prescribedReps,
    ...(restSeconds !== undefined ? { restSeconds } : { restSeconds: DEFAULT_USER_PREFERENCES.defaultRestSeconds }),
    ...(note ? { note } : {}),
    ...(tags.length > 0 ? { tags } : {}),
    ...(setPrescriptions && setPrescriptions.length > 0 ? { setPrescriptions } : {}),
    ...(alternativeExerciseDefinitionIds && alternativeExerciseDefinitionIds.length > 0
      ? { alternativeExerciseDefinitionIds }
      : {}),
    ...(supersetGroupId ? { supersetGroupId } : {}),
  };
}

export function sanitizeRoutine(raw: any, fallbackId: string = ''): Routine {
  const id = String(raw?.id || fallbackId || '').trim();
  const rawAssignments = Array.isArray(raw?.exerciseAssignments)
    ? raw.exerciseAssignments
    : (Array.isArray(raw?.exercises) ? raw.exercises : []);

  const seenAssignmentIds = new Set<string>();
  const exerciseAssignments: RoutineExercise[] = rawAssignments.map((ex: any, idx: number) => {
    const candidate = sanitizeRoutineExercise(ex, idx, `${id || 'routine'}__ex_${idx}`);
    let uniqueId = candidate.id;
    let counter = 1;
    while (seenAssignmentIds.has(uniqueId)) {
      uniqueId = `${candidate.id}_${counter++}`;
    }
    seenAssignmentIds.add(uniqueId);
    return uniqueId === candidate.id ? candidate : { ...candidate, id: uniqueId };
  });

  // Clean up supersetGroupIds that only have 1 member or keep valid groupings
  const normalizedAssignments = stripOrphanSupersetGroupIds(exerciseAssignments).map((a, idx) => ({
    ...a,
    order: idx,
  }));

  let cardio: CardioFinisher | null = null;
  if (raw?.cardio && typeof raw.cardio === 'object') {
    cardio = {
      name: String(raw.cardio.name || '').trim(),
      detail: String(raw.cardio.detail || '').trim(),
      duration: String(raw.cardio.duration || '').trim()
    };
  }

  const rawType = String(raw?.type || '').toLowerCase();
  const type: WorkoutType = VALID_WORKOUT_TYPES.has(rawType as WorkoutType) ? (rawType as WorkoutType) : 'custom';
  const status: 'active' | 'archived' = raw?.status === 'archived' ? 'archived' : 'active';
  const createdAt = sanitizeTimestamp(raw?.createdAt, sanitizeTimestamp(raw?.updatedAt, 0));

  return {
    id,
    name: String(raw?.name || '').trim() || 'Routine',
    ...(typeof raw?.badge === 'string' && raw.badge.trim() ? { badge: raw.badge.trim() } : {}),
    ...(typeof raw?.description === 'string' && raw.description.trim() ? { description: raw.description.trim() } : {}),
    type,
    exerciseAssignments: normalizedAssignments,
    cardio,
    restNotes: Array.isArray(raw?.restNotes) ? raw.restNotes.map(String) : [],
    status,
    createdAt,
    updatedAt: sanitizeTimestamp(raw?.updatedAt, 0),
  };
}

export function sanitizeProgramSchedule(raw: any, fallbackAnchorDate: string = dk()): ProgramSchedule {
  if (raw?.mode === 'weekly') {
    const dayMap = new Map<WeekdayIndex, WeeklyScheduleSlot>();
    if (Array.isArray(raw.days)) {
      raw.days.forEach((d: any) => {
        const wd = Number(d?.weekday);
        if (Number.isInteger(wd) && wd >= 0 && wd <= 6) {
          const weekday = wd as WeekdayIndex;
          const kindRaw = d?.kind;
          const kind: WeeklyScheduleSlot['kind'] =
            kindRaw === 'routine' || kindRaw === 'rest' || kindRaw === 'recovery' || kindRaw === 'unassigned'
              ? kindRaw
              : (d?.routineId ? 'routine' : 'unassigned');
          const routineId = (kind === 'routine' || kind === 'recovery' || kind === 'rest') && typeof d?.routineId === 'string' && d.routineId.trim()
            ? d.routineId.trim()
            : null;
          dayMap.set(weekday, {
            weekday,
            kind: kind === 'routine' && !routineId ? 'unassigned' : kind,
            ...(routineId ? { routineId } : {}),
            ...(typeof d?.label === 'string' && d.label.trim() ? { label: d.label.trim() } : {}),
            ...(typeof d?.note === 'string' && d.note.trim() ? { note: d.note.trim() } : {}),
          });
        }
      });
    }
    const days: WeeklyScheduleSlot[] = ([0, 1, 2, 3, 4, 5, 6] as WeekdayIndex[]).map(
      (weekday) => dayMap.get(weekday) ?? { weekday, kind: 'unassigned' }
    );
    return { mode: 'weekly', days };
  }

  const rawLen = Number(raw?.cycleLength);
  const cycleLength = Number.isInteger(rawLen) && rawLen >= 1 && rawLen <= 28 ? rawLen : 8;
  const anchorDate = isValidCalendarDate(raw?.anchorDate) ? raw.anchorDate.trim() : fallbackAnchorDate;
  const progressionMode = raw?.progressionMode === 'strict_calendar' ? 'strict_calendar' : 'carry_forward';

  const slotMap = new Map<number, ScheduleSlot>();
  if (Array.isArray(raw?.slots)) {
    raw.slots.forEach((s: any) => {
      const pos = Number(s?.position);
      if (Number.isInteger(pos) && pos >= 1 && pos <= cycleLength && !slotMap.has(pos)) {
        const routineId = typeof s?.routineId === 'string' && s.routineId.trim() ? s.routineId.trim() : null;
        const kind: ScheduleSlot['kind'] =
          s?.kind === 'recovery'
            ? 'recovery'
            : s?.kind === 'rest'
              ? 'rest'
              : routineId
                ? 'routine'
                : 'rest';
        slotMap.set(pos, {
          position: pos,
          kind,
          ...(routineId ? { routineId } : {}),
          ...(typeof s?.label === 'string' && s.label.trim() ? { label: s.label.trim() } : {}),
          ...(typeof s?.note === 'string' && s.note.trim() ? { note: s.note.trim() } : {}),
        });
      }
    });
  }

  const slots: ScheduleSlot[] = Array.from({ length: cycleLength }, (_, idx) => {
    const pos = idx + 1;
    return slotMap.get(pos) ?? { position: pos, kind: 'rest' };
  });

  return {
    mode: 'rotation',
    anchorDate,
    cycleLength,
    slots,
    progressionMode,
  };
}

export function sanitizeTrainingProgram(raw: any, fallbackId: string = ''): TrainingProgram {
  const id = String(raw?.id || fallbackId || '').trim();
  const schedule = sanitizeProgramSchedule(raw?.schedule);
  const routineIds: string[] = Array.isArray(raw?.routineIds)
    ? Array.from(new Set(raw.routineIds.map((r: unknown) => String(r ?? '').trim()).filter(Boolean)))
    : [];
  const status: 'active' | 'archived' = raw?.status === 'archived' ? 'archived' : 'active';
  const createdAt = sanitizeTimestamp(raw?.createdAt, sanitizeTimestamp(raw?.updatedAt, 0));

  return {
    id,
    name: String(raw?.name || '').trim() || 'Training Program',
    ...(typeof raw?.description === 'string' && raw.description.trim() ? { description: raw.description.trim() } : {}),
    routineIds,
    schedule,
    status,
    createdAt,
    updatedAt: sanitizeTimestamp(raw?.updatedAt, 0),
  };
}

/**
 * Legacy v2 workout sanitizer retained strictly for v2->v3 migration & legacy remote doc normalization.
 */
export function sanitizeWorkout(raw: any, fallbackId: string = ''): LegacyWorkout {
  const id = String(raw?.id || fallbackId || '').trim();
  const rawExercises = Array.isArray(raw?.exercises) ? raw.exercises : [];
  const exercises = rawExercises.map((e: any) => ({
    exerciseDefinitionId: String(e?.exerciseDefinitionId || e?.exerciseId || e?.id || '').trim(),
    sets: sanitizeWorkoutSetCount(e?.sets, 3),
    reps: String(e?.reps || '10–12').trim(),
    rest: String(e?.rest || '90s').trim(),
    note: String(e?.note || '').trim(),
    tags: Array.isArray(e?.tags) ? e.tags.map(String) : []
  }));

  let cardio: CardioFinisher | null = null;
  if (raw?.cardio && typeof raw.cardio === 'object') {
    cardio = {
      name: String(raw.cardio.name || '').trim(),
      detail: String(raw.cardio.detail || '').trim(),
      duration: String(raw.cardio.duration || '').trim()
    };
  }

  const rawType = String(raw?.type || '').toLowerCase();
  const type: WorkoutType = VALID_WORKOUT_TYPES.has(rawType as WorkoutType) ? (rawType as WorkoutType) : 'custom';

  let cycleDay: number | null = null;
  if (typeof raw?.cycleDay === 'number' && Number.isInteger(raw.cycleDay) && raw.cycleDay >= 1 && raw.cycleDay <= CYCLE_LENGTH) {
    cycleDay = raw.cycleDay;
  }

  return {
    id,
    name: String(raw?.name || '').trim() || 'Workout',
    badge: String(raw?.badge || '').trim(),
    type,
    exercises,
    cardio,
    cycleDay,
    isCore: parseStrictBoolean(raw?.isCore),
    restNotes: Array.isArray(raw?.restNotes) ? raw.restNotes.map(String) : [],
    updatedAt: sanitizeTimestamp(raw?.updatedAt, 0)
  };
}

export function normalizeWeightEntry(
  entry: number | { weight: number; updatedAt?: number } | undefined | null,
  defaultTimestamp = 0
): { weight: number; updatedAt: number } | null {
  if (entry === undefined || entry === null) return null;
  const safeDefault = sanitizeTimestamp(defaultTimestamp, 0);
  if (typeof entry === 'number') {
    return Number.isFinite(entry) ? { weight: entry, updatedAt: safeDefault } : null;
  }
  if (typeof entry === 'object' && typeof entry.weight === 'number' && Number.isFinite(entry.weight)) {
    const hasValidEntryTimestamp =
      typeof entry.updatedAt === 'number' && Number.isFinite(entry.updatedAt) && entry.updatedAt >= 0;
    return {
      weight: entry.weight,
      updatedAt: hasValidEntryTimestamp ? sanitizeTimestamp(entry.updatedAt, safeDefault) : safeDefault
    };
  }
  return null;
}

export function sanitizeDeletedWeightDatesMap(raw: unknown): Record<string, number> | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const sanitized: Record<string, number> = {};
  Object.entries(raw as Record<string, unknown>).forEach(([date, ts]) => {
    if (!isValidCalendarDate(date)) return;
    if (typeof ts !== 'number' || !Number.isFinite(ts) || ts < 0) return;
    sanitized[date.trim()] = Math.floor(ts);
  });
  return sanitized;
}

/**
 * Sanitizes and validates AppState loaded from remote sync or external imports.
 */
export function sanitizeAppState(raw: any): AppState {
  const activeProgramId = typeof raw?.activeProgramId === 'string' && raw.activeProgramId.trim()
    ? raw.activeProgramId.trim()
    : null;
  const preferences = sanitizeUserPreferences(raw?.preferences ?? DEFAULT_USER_PREFERENCES);
  const rawCycleStart = typeof raw?.cycleStart === 'string' ? raw.cycleStart.trim() : '';
  const cycleStart = isValidCalendarDate(rawCycleStart) ? rawCycleStart : undefined;

  const rawWeightLog = raw?.weightLog;
  const hasWeightLog = Boolean(rawWeightLog && typeof rawWeightLog === 'object' && !Array.isArray(rawWeightLog));
  const sanitizedWeightLog: Record<string, number | WeightLogEntry> = {};

  if (hasWeightLog) {
    Object.entries(rawWeightLog).forEach(([date, entry]) => {
      if (!isValidCalendarDate(date)) return;
      const norm = normalizeWeightEntry(entry as any, 0);
      if (!norm || !Number.isFinite(norm.weight)) return;
      if (norm.weight < BODY_WEIGHT_LIMITS.min || norm.weight > BODY_WEIGHT_LIMITS.max) return;
      if (typeof entry === 'number') {
        sanitizedWeightLog[date] = norm.weight;
      } else {
        const hasExplicitUpdatedAtKey =
          entry !== null && typeof entry === 'object' && (entry as any).updatedAt !== undefined;
        sanitizedWeightLog[date] = hasExplicitUpdatedAtKey
          ? { weight: norm.weight, updatedAt: sanitizeTimestamp((entry as any).updatedAt, 0) }
          : { weight: norm.weight };
      }
    });
  }

  const sanitizedDeletedWeightDates = sanitizeDeletedWeightDatesMap(raw?.deletedWeightDates);

  return {
    activeProgramId,
    preferences,
    ...(cycleStart ? { cycleStart } : {}),
    ...(raw?.cycleStartUpdatedAt !== undefined
      ? { cycleStartUpdatedAt: sanitizeTimestamp(raw.cycleStartUpdatedAt, 0) }
      : {}),
    ...(hasWeightLog ? { weightLog: sanitizedWeightLog } : {}),
    ...(sanitizedDeletedWeightDates !== undefined
      ? { deletedWeightDates: sanitizedDeletedWeightDates }
      : {}),
    ...(raw?.updatedAt !== undefined ? { updatedAt: sanitizeTimestamp(raw.updatedAt, 0) } : {})
  };
}
