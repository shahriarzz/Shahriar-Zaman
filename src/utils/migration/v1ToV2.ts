import {
  AppState,
  ExerciseDefinition,
  LegacyWorkout,
  LegacyWorkoutExercise,
  ScheduleSlot,
  SessionLog,
} from '../../types/fitness';
import {
  DEFAULT_PROGRAM_ID,
  INITIAL_EXERCISE_DEFINITIONS,
  INITIAL_PROGRAM_SLOTS,
  INITIAL_ROUTINES,
} from '../../types/initialData';
import { dk, generateId } from '../fitnessHelpers';
import {
  isValidCalendarDate,
  sanitizeDeletedWeightDatesMap,
  sanitizeExerciseDefinition,
  sanitizeSessionLog,
  sanitizeTimestamp,
  sanitizeWorkoutSetCount,
} from '../fitnessCalculations';
import {
  backfillBuiltInExerciseDefinitions,
  isValidExerciseLoadMode,
  isValidMovementPattern,
  resolveExerciseLoadMode,
} from '../exerciseResolver';
import {
  DEFAULT_USER_PREFERENCES,
  sanitizeUserPreferences,
} from '../unitConversion';

export function sanitizeMigratedExerciseDefinition(raw: any, fallbackId: string = ''): ExerciseDefinition {
  const sanitized = sanitizeExerciseDefinition(raw, fallbackId);
  if (isValidExerciseLoadMode(raw?.loadMode)) {
    return sanitized;
  }
  const inferredLoadMode = resolveExerciseLoadMode({
    name: sanitized.name,
    equipment: sanitized.equipment,
    customEquipment: sanitized.customEquipment,
    tags: sanitized.tags,
    loadMode: raw?.loadMode,
  });
  const hasExplicitTrackingMode = typeof raw?.trackingMode === 'string' && raw.trackingMode.trim().length > 0;
  return {
    ...sanitized,
    loadMode: inferredLoadMode,
    ...(!hasExplicitTrackingMode && inferredLoadMode === 'bodyweight' ? { trackingMode: 'reps_only' as const } : {}),
  };
}

function deriveInitialLegacyWorkouts(): LegacyWorkout[] {
  const slotByRoutineId = new Map<string, ScheduleSlot>();
  INITIAL_PROGRAM_SLOTS.forEach((slot) => {
    if (slot.routineId) slotByRoutineId.set(slot.routineId, slot);
  });

  return INITIAL_ROUTINES.map((routine) => {
    const slot = slotByRoutineId.get(routine.id);
    return {
      id: routine.id,
      name: routine.name,
      badge: routine.badge,
      type: routine.type,
      exercises: routine.exerciseAssignments.map((a) => ({
        exerciseDefinitionId: a.exerciseDefinitionId,
        sets: a.prescribedSets,
        reps: a.prescribedReps,
        rest: `${a.restSeconds ?? DEFAULT_USER_PREFERENCES.defaultRestSeconds}s`,
        note: a.note ?? '',
        tags: a.tags ?? [],
      })),
      cardio: routine.cardio ?? null,
      cycleDay: slot ? slot.position : null,
      isCore: Boolean(slot),
      restNotes: routine.restNotes ?? [],
      updatedAt: routine.updatedAt,
    };
  });
}

function cleanOptionalExerciseMetadata(def: ExerciseDefinition): ExerciseDefinition {
  const sanitized = sanitizeMigratedExerciseDefinition(def, def.id);
  const { loadMode: rawLoadMode, movementPattern: rawPattern, ...rest } = sanitized;
  return {
    ...rest,
    loadMode: isValidExerciseLoadMode(rawLoadMode) ? rawLoadMode : 'external',
    ...(isValidMovementPattern(rawPattern) ? { movementPattern: rawPattern } : {}),
  };
}

// Extract exercise definitions from legacy workouts if migrating v1/v2 data
export function canonicalizeWorkoutExercise(
  rawEx: any,
  fallbackDefMap?: Map<string, ExerciseDefinition>,
  nameToIdMap?: Map<string, string>
): LegacyWorkoutExercise & { exerciseDefinitionId: string; sets: number; reps: string; rest: string; note: string; tags: string[] } {
  if (!rawEx || typeof rawEx !== 'object') {
    return {
      exerciseDefinitionId: `ex-${generateId()}`,
      sets: 3,
      reps: '10–12',
      rest: '90s',
      note: '',
      tags: [],
    };
  }

  let defId = rawEx.exerciseDefinitionId || rawEx.exerciseId || rawEx.id;

  if (rawEx.name && nameToIdMap && (!defId || (fallbackDefMap && !fallbackDefMap.has(defId)))) {
    const lowerName = String(rawEx.name).trim().toLowerCase();
    if (nameToIdMap.has(lowerName)) {
      defId = nameToIdMap.get(lowerName)!;
    }
  }

  if (!defId) {
    defId = `ex-${generateId()}`;
  }

  return {
    exerciseDefinitionId: String(defId).trim(),
    sets: sanitizeWorkoutSetCount(rawEx.sets ?? rawEx.prescribedSets, 3),
    reps: String(rawEx.reps ?? rawEx.prescribedReps ?? '10–12'),
    rest: rawEx.restSeconds !== undefined ? `${rawEx.restSeconds}s` : String(rawEx.rest || '90s'),
    note: String(rawEx.note || ''),
    tags: Array.isArray(rawEx.tags) ? rawEx.tags : [],
  };
}

export function extractExerciseDefinitionsFromWorkouts(
  rawWorkouts: any[],
  existingDefs?: ExerciseDefinition[]
): { defs: ExerciseDefinition[]; workouts: LegacyWorkout[] } {
  const defMap = new Map<string, ExerciseDefinition>();
  const nameToIdMap = new Map<string, string>();

  if (Array.isArray(existingDefs)) {
    existingDefs.forEach((def) => {
      if (def && def.id) {
        defMap.set(def.id, cleanOptionalExerciseMetadata(def));
        if (def.name) {
          nameToIdMap.set(def.name.trim().toLowerCase(), def.id);
        }
      }
    });
  }

  const migratedWorkouts: LegacyWorkout[] = (rawWorkouts || []).map((w) => {
    const rawList = Array.isArray(w?.exercises) ? w.exercises : Array.isArray(w?.exerciseAssignments) ? w.exerciseAssignments : [];
    const migratedExercises: LegacyWorkoutExercise[] = rawList.map((ex: any) => {
      const canonicalEx = canonicalizeWorkoutExercise(ex, defMap, nameToIdMap);
      const defId = canonicalEx.exerciseDefinitionId;

      if (!defMap.has(defId)) {
        const defName = ex?.name?.trim() || 'Exercise';
        const newDef = sanitizeMigratedExerciseDefinition(
          {
            id: defId,
            name: defName,
            target: ex?.target || '',
            equipment: ex?.equipment ?? [],
            primaryMuscles: ex?.primaryMuscles ?? [],
            secondaryMuscles: ex?.secondaryMuscles ?? [],
            instructions: ex?.instructions || '',
            tags: Array.isArray(ex?.tags) ? ex.tags : [],
            loadMode: ex?.loadMode,
            movementPattern: ex?.movementPattern,
            trackingMode: ex?.trackingMode,
            laterality: ex?.laterality,
          },
          defId
        );
        defMap.set(defId, newDef);
        nameToIdMap.set(defName.toLowerCase(), defId);
      }

      return canonicalEx;
    });

    return {
      ...w,
      exercises: migratedExercises,
    };
  });

  return {
    defs: Array.from(defMap.values()),
    workouts: migratedWorkouts,
  };
}

export function migrateV1ToV2(raw: {
  rawDefs: ExerciseDefinition[] | null;
  rawWorkouts: LegacyWorkout[] | null;
  rawLogs: Record<string, any> | null;
  rawState: any | null;
}): {
  defs: ExerciseDefinition[];
  workouts: LegacyWorkout[];
  logs: Record<string, SessionLog>;
  appState: AppState;
} {
  let initialDefs = raw.rawDefs ?? undefined;

  if (raw.rawDefs === null && raw.rawWorkouts === null) {
    initialDefs = INITIAL_EXERCISE_DEFINITIONS;
  }

  const workoutsToMigrate =
    raw.rawWorkouts !== null
      ? raw.rawWorkouts
      : raw.rawDefs === null
        ? deriveInitialLegacyWorkouts()
        : [];

  const { defs: extractedDefs, workouts: migratedWorkouts } = extractExerciseDefinitionsFromWorkouts(
    workoutsToMigrate,
    initialDefs
  );
  const { defs: finalDefs } = backfillBuiltInExerciseDefinitions(extractedDefs);

  const logs: Record<string, SessionLog> = {};
  if (raw.rawLogs && typeof raw.rawLogs === 'object') {
    Object.entries(raw.rawLogs).forEach(([id, logVal]: [string, any]) => {
      if (logVal && typeof logVal === 'object') {
        logs[id] = sanitizeSessionLog({
          ...logVal,
          id,
        });
      }
    });
  }

  let appState: AppState = {
    activeProgramId: DEFAULT_PROGRAM_ID,
    preferences: { ...DEFAULT_USER_PREFERENCES },
    cycleStart: dk(),
  };

  if (raw.rawState && typeof raw.rawState === 'object') {
    const rawCycleStart = raw.rawState.cycleStart;
    const cycleStart = isValidCalendarDate(rawCycleStart) ? rawCycleStart.trim() : dk();
    let weightLog: Record<string, number | { weight: number; updatedAt?: number }> = {};

    if (raw.rawState.weightLog && typeof raw.rawState.weightLog === 'object') {
      weightLog = { ...raw.rawState.weightLog };
    } else if (Array.isArray(raw.rawState.bodyWeightLogs)) {
      raw.rawState.bodyWeightLogs.forEach((entry: any) => {
        if (entry && entry.date && typeof entry.weightKg === 'number') {
          const hasValidTs =
            typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp) && entry.timestamp >= 0;
          weightLog[entry.date] = hasValidTs
            ? { weight: entry.weightKg, updatedAt: Math.floor(entry.timestamp) }
            : { weight: entry.weightKg };
        }
      });
    }

    const sanitizedDeletedWeightDates = sanitizeDeletedWeightDatesMap(raw.rawState.deletedWeightDates);

    appState = {
      activeProgramId:
        typeof raw.rawState.activeProgramId === 'string' || raw.rawState.activeProgramId === null
          ? raw.rawState.activeProgramId
          : DEFAULT_PROGRAM_ID,
      preferences: sanitizeUserPreferences(raw.rawState.preferences),
      cycleStart,
      ...(raw.rawState.cycleStartUpdatedAt !== undefined
        ? { cycleStartUpdatedAt: sanitizeTimestamp(raw.rawState.cycleStartUpdatedAt, 0) }
        : {}),
      weightLog,
      ...(sanitizedDeletedWeightDates !== undefined
        ? { deletedWeightDates: sanitizedDeletedWeightDates }
        : {}),
      ...(raw.rawState.updatedAt !== undefined
        ? { updatedAt: sanitizeTimestamp(raw.rawState.updatedAt, 0) }
        : {}),
    };
  }

  return {
    defs: finalDefs,
    workouts: migratedWorkouts,
    logs,
    appState,
  };
}
