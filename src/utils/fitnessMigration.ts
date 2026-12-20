import {
  AppState,
  CURRENT_SCHEMA_VERSION,
  ExerciseDefinition,
  ExerciseSnapshot,
  FitnessDatabase,
  LegacyWorkout,
  LegacyWorkoutExercise,
  Routine,
  RoutineExercise,
  RoutineSnapshot,
  ScheduleSlot,
  SessionLog,
  SetLog,
  TrainingProgram,
  UnitSystem,
} from '../types/fitness';
import {
  createInitialProgram,
  DEFAULT_PROGRAM_ID,
  INITIAL_EXERCISE_DEFINITIONS,
  INITIAL_PROGRAM_SLOTS,
  INITIAL_ROUTINES,
} from '../types/initialData';
import { dk, generateId } from './fitnessHelpers';
import {
  isValidCalendarDate,
  parseStrictBoolean,
  parseStrictWeight,
  sanitizeAppState,
  sanitizeDeletedWeightDatesMap,
  sanitizeExerciseDefinition,
  sanitizeRoutine,
  sanitizeSessionLog,
  sanitizeTimestamp,
  sanitizeTrainingProgram,
  sanitizeWorkoutSetCount,
} from './fitnessCalculations';
import {
  SafeStorageError,
  probeLocalStorageWritable,
  safeGetItem,
  safeRemoveItem,
  safeSetItem,
} from '../lib/safeStorage';
import {
  applyBuiltInExerciseDefaults,
  backfillBuiltInExerciseDefinitions,
  isValidExerciseLoadMode,
  isValidMovementPattern,
  resolveExerciseLoadMode,
} from './exerciseResolver';
import {
  convertWeightInputToKg,
  DEFAULT_USER_PREFERENCES,
  parseDurationToSeconds,
  sanitizeUserPreferences,
} from './unitConversion';

export const PRE_V3_MIGRATION_BACKUP_KEY = 'gl_pre_v3_migration_backup';

function sanitizeMigratedExerciseDefinition(raw: any, fallbackId: string = ''): ExerciseDefinition {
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

function convertWeightStringIfImperial(weightStr: string, importUnitSystem?: UnitSystem): string {
  if (importUnitSystem !== 'imperial' || !weightStr.trim()) return weightStr;
  const parsed = parseStrictWeight(weightStr, 0.0001, 10000);
  if (parsed === null) return weightStr;
  const kg = convertWeightInputToKg(parsed, 'imperial');
  return String(Math.round(kg * 10000) / 10000);
}

export interface MigrateV2ToV3Input {
  defs?: any[] | null;
  workouts?: any[] | null;
  programs?: any[] | null;
  routines?: any[] | null;
  logs?: Record<string, any> | null;
  appState?: any | null;
  importUnitSystem?: UnitSystem;
}

export interface MigrateV2ToV3Result {
  defs: ExerciseDefinition[];
  programs: TrainingProgram[];
  routines: Routine[];
  logs: Record<string, SessionLog>;
  appState: AppState;
  migrationWarnings: string[];
}

/**
 * Deterministic, idempotent schema v2 -> v3 migration.
 * - Converts legacy Workouts -> Routines with deterministic placement IDs (`${routineId}__ex_${idx}`),
 *   never reusing `exerciseDefinitionId` as `RoutineExercise.id`.
 * - Converts 8-day `cycleDay` / `isCore` / `cycleStart` into a canonical `TrainingProgram`,
 *   recording warnings on duplicate or invalid cycle positions without discarding any routine.
 * - Rekeys `SessionLog.sets` from `exerciseDefinitionId` -> `routineExerciseId` (first placement on
 *   duplicate definitions with a warning; never duplicates sets across placements) and builds
 *   immutable historical `routineSnapshot` & `exerciseSnapshots` without fabricating missing metadata.
 */
export function migrateV2ToV3(input: MigrateV2ToV3Input): MigrateV2ToV3Result {
  const migrationWarnings: string[] = [];
  const rawDefs = Array.isArray(input.defs) ? input.defs : [];

  // 1. Definitions (sanitized + safe built-in defaults only)
  const defs: ExerciseDefinition[] = [];
  const defMap = new Map<string, ExerciseDefinition>();
  rawDefs.forEach((rawDef, idx) => {
    if (!rawDef || typeof rawDef !== 'object') return;
    const sanitized = sanitizeMigratedExerciseDefinition(rawDef, rawDef.id || `ex_${idx}`);
    if (!sanitized.id || defMap.has(sanitized.id)) return;
    const { def: withDefaults } = applyBuiltInExerciseDefaults(sanitized);
    defMap.set(withDefaults.id, withDefaults);
    defs.push(withDefaults);
  });

  const isAlreadyV3Routines = Array.isArray(input.routines);
  const rawWorkouts = Array.isArray(input.workouts) ? input.workouts : [];

  // 2. Routines
  const routines: Routine[] = [];
  const routineSeen = new Set<string>();
  const legacyWorkoutMetaById = new Map<string, { rawCycleDay: unknown; cycleDay: number | null; isCore: boolean; name: string; type: string }>();

  if (isAlreadyV3Routines) {
    (input.routines || []).forEach((rawRoutine, idx) => {
      if (!rawRoutine || typeof rawRoutine !== 'object') return;
      const sanitized = sanitizeRoutine(rawRoutine, rawRoutine.id || `routine_${idx}`);
      if (!sanitized.id || routineSeen.has(sanitized.id)) return;
      routineSeen.add(sanitized.id);
      if (input.importUnitSystem === 'imperial') {
        sanitized.exerciseAssignments = sanitized.exerciseAssignments.map((a) =>
          a.setPrescriptions
            ? {
                ...a,
                setPrescriptions: a.setPrescriptions.map((sp) =>
                  sp.targetWeightKg !== undefined
                    ? { ...sp, targetWeightKg: Math.round(convertWeightInputToKg(sp.targetWeightKg, 'imperial') * 10000) / 10000 }
                    : sp
                ),
              }
            : a
        );
      }
      routines.push(sanitized);
    });
  } else {
    rawWorkouts.forEach((rawW, wIdx) => {
      if (!rawW || typeof rawW !== 'object') return;
      const routineId = String(rawW.id || `routine_${wIdx}`).trim();
      if (!routineId || routineSeen.has(routineId)) return;
      routineSeen.add(routineId);

      const rawList = Array.isArray(rawW.exercises)
        ? rawW.exercises
        : Array.isArray(rawW.exerciseAssignments)
          ? rawW.exerciseAssignments
          : [];

      const seenPlacementIds = new Set<string>();
      const assignments: RoutineExercise[] = rawList.map((rawEx: any, exIdx: number) => {
        const defId = String(rawEx?.exerciseDefinitionId || rawEx?.exerciseId || rawEx?.id || '').trim();
        const rawAssignmentId = typeof rawEx?.id === 'string' ? rawEx.id.trim() : '';
        let assignmentId =
          rawAssignmentId && rawAssignmentId !== defId ? rawAssignmentId : `${routineId}__ex_${exIdx}`;
        let suffix = 1;
        while (seenPlacementIds.has(assignmentId)) {
          assignmentId = `${routineId}__ex_${exIdx}_${suffix++}`;
        }
        seenPlacementIds.add(assignmentId);

        const restSeconds =
          parseDurationToSeconds(rawEx?.restSeconds ?? rawEx?.rest) ?? DEFAULT_USER_PREFERENCES.defaultRestSeconds;

        return {
          id: assignmentId,
          exerciseDefinitionId: defId,
          order: exIdx,
          prescribedSets: sanitizeWorkoutSetCount(rawEx?.prescribedSets ?? rawEx?.sets, 3),
          prescribedReps: String(rawEx?.prescribedReps ?? rawEx?.reps ?? '10–12').trim() || '10–12',
          restSeconds,
          ...(rawEx?.note ? { note: String(rawEx.note).trim() } : {}),
          ...(Array.isArray(rawEx?.tags) && rawEx.tags.length > 0
            ? { tags: Array.from(new Set(rawEx.tags.map(String).map((t: string) => t.trim()).filter(Boolean))) }
            : {}),
          ...(Array.isArray(rawEx?.alternativeExerciseDefinitionIds) && rawEx.alternativeExerciseDefinitionIds.length > 0
            ? { alternativeExerciseDefinitionIds: rawEx.alternativeExerciseDefinitionIds.map(String) }
            : {}),
          ...(typeof rawEx?.supersetGroupId === 'string' && rawEx.supersetGroupId.trim()
            ? { supersetGroupId: rawEx.supersetGroupId.trim() }
            : {}),
        };
      });

      const sanitizedRoutine = sanitizeRoutine(
        {
          id: routineId,
          name: rawW.name,
          badge: rawW.badge,
          description: rawW.description,
          type: rawW.type,
          exerciseAssignments: assignments,
          cardio: rawW.cardio ?? null,
          restNotes: rawW.restNotes,
          status: rawW.status === 'archived' ? 'archived' : 'active',
          createdAt: rawW.createdAt ?? rawW.updatedAt ?? 0,
          updatedAt: rawW.updatedAt ?? 0,
        },
        routineId
      );

      routines.push(sanitizedRoutine);

      const rawCycleDay = rawW.cycleDay;
      const validCycleDay =
        typeof rawCycleDay === 'number' && Number.isInteger(rawCycleDay) && rawCycleDay >= 1 && rawCycleDay <= 8
          ? rawCycleDay
          : null;
      legacyWorkoutMetaById.set(routineId, {
        rawCycleDay,
        cycleDay: validCycleDay,
        isCore: parseStrictBoolean(rawW.isCore),
        name: sanitizedRoutine.name,
        type: sanitizedRoutine.type,
      });
    });
  }

  const routinesById = new Map<string, Routine>(routines.map((r) => [r.id, r]));

  // 3. AppState base (anchorDate & preferences)
  const rawState = input.appState && typeof input.appState === 'object' ? input.appState : {};
  const fallbackAnchor = isValidCalendarDate(rawState.cycleStart) ? rawState.cycleStart.trim() : dk();

  let preparedRawWeightLog = rawState.weightLog;
  if (
    input.importUnitSystem === 'imperial' &&
    rawState.weightLog &&
    typeof rawState.weightLog === 'object' &&
    !Array.isArray(rawState.weightLog)
  ) {
    const preConverted: Record<string, any> = {};
    Object.entries(rawState.weightLog).forEach(([date, entry]: [string, any]) => {
      if (typeof entry === 'number' && Number.isFinite(entry)) {
        preConverted[date] = Math.round(convertWeightInputToKg(entry, 'imperial') * 100) / 100;
      } else if (entry && typeof entry === 'object' && typeof entry.weight === 'number' && Number.isFinite(entry.weight)) {
        preConverted[date] = {
          ...entry,
          weight: Math.round(convertWeightInputToKg(entry.weight, 'imperial') * 100) / 100,
        };
      }
    });
    preparedRawWeightLog = preConverted;
  }

  const baseAppState = sanitizeAppState({
    ...rawState,
    ...(preparedRawWeightLog !== undefined ? { weightLog: preparedRawWeightLog } : {}),
    cycleStart: fallbackAnchor,
  });

  // 4. Programs
  let programs: TrainingProgram[] = [];
  if (Array.isArray(input.programs)) {
    const seenProg = new Set<string>();
    input.programs.forEach((rawProg, idx) => {
      if (!rawProg || typeof rawProg !== 'object') return;
      const sanitizedProg = sanitizeTrainingProgram(rawProg, rawProg.id || `program_${idx}`);
      if (!sanitizedProg.id || seenProg.has(sanitizedProg.id)) return;
      seenProg.add(sanitizedProg.id);
      programs.push(sanitizedProg);
    });
  } else {
    // Convert legacy v2 8-day split into one canonical TrainingProgram without inventing missing routines
    const slotByPos = new Map<number, ScheduleSlot>();
    routines.forEach((routine) => {
      const meta = legacyWorkoutMetaById.get(routine.id);
      if (!meta) return;

      if (meta.rawCycleDay !== null && meta.rawCycleDay !== undefined && meta.cycleDay === null) {
        migrationWarnings.push(
          `Invalid cycle position (${String(meta.rawCycleDay)}) on routine "${routine.name}"; preserved in routine library.`
        );
        return;
      }

      if (meta.cycleDay !== null) {
        const shouldOccupySlot = meta.isCore || meta.type === 'rest';
        if (shouldOccupySlot) {
          if (slotByPos.has(meta.cycleDay)) {
            migrationWarnings.push(
              `Duplicate cycle position Day ${meta.cycleDay} for routine "${routine.name}"; preserved routine without overwriting existing slot.`
            );
          } else {
            slotByPos.set(meta.cycleDay, {
              position: meta.cycleDay,
              kind: routine.type === 'rest' ? 'recovery' : 'routine',
              routineId: routine.id,
              ...(routine.type === 'rest' ? { label: routine.name } : {}),
            });
          }
        }
      }
    });

    const slots: ScheduleSlot[] = Array.from({ length: 8 }, (_, idx) => {
      const pos = idx + 1;
      return slotByPos.get(pos) ?? { position: pos, kind: 'rest' };
    });

    programs = [
      {
        id: DEFAULT_PROGRAM_ID,
        name: '8-Day Hypertrophy Split',
        description: 'Push / Pull / Hybrid 8-day rotation with scheduled recovery days.',
        routineIds: routines.map((r) => r.id),
        schedule: {
          mode: 'rotation',
          anchorDate: fallbackAnchor,
          cycleLength: 8,
          slots,
          progressionMode: 'carry_forward',
        },
        status: 'active',
        createdAt: sanitizeTimestamp(rawState.updatedAt, 0),
        updatedAt: sanitizeTimestamp(rawState.updatedAt, 0),
      },
    ];
  }

  // Ensure activeProgramId resolves cleanly (never auto-activating an archived program)
  const programMap = new Map(programs.map((p) => [p.id, p]));
  let activeProgramId: string | null = baseAppState.activeProgramId;
  if (!Array.isArray(input.programs) && rawState.activeProgramId === undefined) {
    activeProgramId = programs[0]?.id ?? null;
  } else if (activeProgramId) {
    const activeProg = programMap.get(activeProgramId);
    if (!activeProg || activeProg.status === 'archived') {
      activeProgramId = null;
    }
  }

  const defaultProgramId = activeProgramId ?? programs[0]?.id;

  // 5. SessionLogs: migrate sets from definition keys -> assignment IDs & capture snapshots
  const logs: Record<string, SessionLog> = {};
  if (input.logs && typeof input.logs === 'object') {
    Object.entries(input.logs).forEach(([logId, rawLog]) => {
      if (!rawLog || typeof rawLog !== 'object') return;
      const routineId = String(rawLog.routineId || rawLog.workoutId || '').trim();
      const routine = routineId ? routinesById.get(routineId) : undefined;
      const logWarnings: string[] = Array.isArray(rawLog.migrationWarnings)
        ? rawLog.migrationWarnings.filter((w: unknown): w is string => typeof w === 'string' && w.trim().length > 0)
        : [];

      let routineSnapshot: RoutineSnapshot;
      if (rawLog.routineSnapshot && typeof rawLog.routineSnapshot.name === 'string' && rawLog.routineSnapshot.name.trim()) {
        routineSnapshot = {
          name: rawLog.routineSnapshot.name.trim(),
          type: rawLog.routineSnapshot.type || 'custom',
          ...(rawLog.routineSnapshot.badge ? { badge: rawLog.routineSnapshot.badge } : {}),
        };
      } else if (routine) {
        routineSnapshot = {
          name: routine.name,
          type: routine.type,
          ...(routine.badge ? { badge: routine.badge } : {}),
        };
      } else {
        routineSnapshot = {
          name: 'Archived / Removed Routine',
          type: 'custom',
        };
        if (routineId) {
          logWarnings.push(`Missing routine "${routineId}" for historical session "${logId}".`);
        }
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

      const migratedSets: Record<string, SetLog[]> = {};
      const existingSnapshots: Record<string, ExerciseSnapshot> =
        rawLog.exerciseSnapshots && typeof rawLog.exerciseSnapshots === 'object'
          ? { ...rawLog.exerciseSnapshots }
          : {};
      const migratedSnapshots: Record<string, ExerciseSnapshot> = {};

      const rawSetsObj = rawLog.sets && typeof rawLog.sets === 'object' ? rawLog.sets : {};
      Object.entries(rawSetsObj).forEach(([rawKey, rawSetList]) => {
        if (!Array.isArray(rawSetList)) return;

        const convertedSetList = rawSetList.map((s: any) =>
          s && typeof s === 'object' && input.importUnitSystem === 'imperial' && s.weight !== undefined
            ? { ...s, weight: convertWeightStringIfImperial(String(s.weight), 'imperial') }
            : s
        );

        const existingSnap = existingSnapshots[rawKey];
        const isAlreadyAssignmentKey =
          assignmentById.has(rawKey) ||
          Boolean(
            existingSnap &&
              typeof existingSnap === 'object' &&
              existingSnap.routineExerciseId === rawKey &&
              rawKey !== existingSnap.exerciseDefinitionId
          ) ||
          rawKey.startsWith('unassigned_');

        if (isAlreadyAssignmentKey) {
          migratedSets[rawKey] = convertedSetList;
          if (existingSnap && typeof existingSnap === 'object') {
            migratedSnapshots[rawKey] = existingSnap as ExerciseSnapshot;
          } else {
            const matchedAssignment = assignmentById.get(rawKey);
            const defId = matchedAssignment?.exerciseDefinitionId || rawKey;
            migratedSnapshots[rawKey] = buildExerciseSnapshotFromDef(rawKey, defId, defMap.get(defId));
          }
          return;
        }

        // Legacy definition-keyed entry: resolve against routine assignments
        const matchedFirst = firstAssignmentByDefId.get(rawKey);
        const targetKey = matchedFirst ? matchedFirst.id : `unassigned_${routineId || 'unknown'}_${rawKey}`;

        if (matchedFirst && (defCountInRoutine.get(rawKey) ?? 0) > 1) {
          const warnMsg = `Ambiguous duplicate exercise "${rawKey}" in routine "${routine?.name || routineId}"; mapped legacy sets to first placement (${matchedFirst.id}).`;
          if (!logWarnings.includes(warnMsg)) logWarnings.push(warnMsg);
        } else if (!matchedFirst) {
          const warnMsg = `Exercise "${rawKey}" is no longer assigned in routine "${routine?.name || routineId}"; preserved sets under "${targetKey}".`;
          if (!logWarnings.includes(warnMsg)) logWarnings.push(warnMsg);
        }

        // Never overwrite/duplicate if targetKey already received data
        if (!migratedSets[targetKey]) {
          migratedSets[targetKey] = convertedSetList;
        } else {
          migratedSets[targetKey] = [...migratedSets[targetKey], ...convertedSetList];
        }

        const def = defMap.get(rawKey) ?? (matchedFirst ? defMap.get(matchedFirst.exerciseDefinitionId) : undefined);
        if (!def) {
          const missingMsg = `Missing exercise definition "${rawKey}" for session "${logId}"; metadata preserved as incomplete.`;
          if (!logWarnings.includes(missingMsg)) logWarnings.push(missingMsg);
        }
        migratedSnapshots[targetKey] = buildExerciseSnapshotFromDef(targetKey, rawKey, def);
      });

      // Preserve any orphaned snapshots present on a v3 log
      Object.entries(existingSnapshots).forEach(([snapKey, snap]) => {
        if (!migratedSnapshots[snapKey] && snap && typeof snap === 'object') {
          migratedSnapshots[snapKey] = snap as ExerciseSnapshot;
        }
      });

      const uniqueWarnings = Array.from(new Set(logWarnings));
      uniqueWarnings.forEach((w) => {
        if (!migrationWarnings.includes(w)) migrationWarnings.push(w);
      });

      logs[logId] = sanitizeSessionLog({
        ...rawLog,
        id: logId,
        routineId,
        programId: rawLog.programId || defaultProgramId,
        sets: migratedSets,
        routineSnapshot,
        exerciseSnapshots: migratedSnapshots,
        ...(uniqueWarnings.length > 0 ? { migrationWarnings: uniqueWarnings } : {}),
      });
    });
  }

  return {
    defs,
    programs,
    routines,
    logs,
    appState: {
      ...baseAppState,
      activeProgramId,
    },
    migrationWarnings,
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

export interface ImportValidationSummary {
  sourceSchemaVersion: number;
  programsCount: number;
  routinesCount: number;
  exerciseDefinitionsCount: number;
  archivedDefinitionsCount: number;
  logsCount: number;
  warnings: string[];
}

export function validateAndSanitizeFitnessData(
  parsed: any,
  options?: { importUnitSystem?: UnitSystem }
): {
  success: boolean;
  message?: string;
  summary?: ImportValidationSummary;
  data?: FitnessDatabase;
} {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { success: false, message: 'Invalid JSON file structure.' };
  }

  const rawVersion = parsed.schemaVersion ?? parsed.version;
  if (rawVersion !== undefined && (typeof rawVersion !== 'number' || !Number.isInteger(rawVersion) || rawVersion <= 0)) {
    return { success: false, message: 'Invalid backup schema version.' };
  }
  const version = typeof rawVersion === 'number' ? rawVersion : 1;

  if (version > CURRENT_SCHEMA_VERSION) {
    return {
      success: false,
      message: `Unsupported backup schema version (v${version}). Please update GainLog to import this file.`,
    };
  }

  // Schema v3 strict import validation before migration/sanitization
  if (version === 3) {
    const payload = parsed.data && typeof parsed.data === 'object' && !Array.isArray(parsed.data) ? parsed.data : parsed;
    if (
      !Array.isArray(payload.exerciseDefinitions) ||
      !Array.isArray(payload.programs) ||
      !Array.isArray(payload.routines) ||
      !payload.logs ||
      typeof payload.logs !== 'object' ||
      Array.isArray(payload.logs) ||
      !payload.appState ||
      typeof payload.appState !== 'object' ||
      Array.isArray(payload.appState)
    ) {
      return {
        success: false,
        message: 'Schema v3 backup is missing required programs, routines, exerciseDefinitions, logs, or appState fields.',
      };
    }

    // Duplicate ID checks
    const defIds = new Set<string>();
    for (const d of payload.exerciseDefinitions) {
      if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id.trim() || typeof d.name !== 'string') {
        return { success: false, message: 'Backup contains malformed exercise definition entry.' };
      }
      if (defIds.has(d.id)) {
        return { success: false, message: `Backup contains duplicate exercise definition ID "${d.id}".` };
      }
      defIds.add(d.id);
    }

    const routineIds = new Set<string>();
    for (const r of payload.routines) {
      if (!r || typeof r !== 'object' || typeof r.id !== 'string' || !r.id.trim() || typeof r.name !== 'string') {
        return { success: false, message: 'Backup contains malformed routine entry.' };
      }
      if (routineIds.has(r.id)) {
        return { success: false, message: `Backup contains duplicate routine ID "${r.id}".` };
      }
      routineIds.add(r.id);

      const assignIds = new Set<string>();
      const assigns = Array.isArray(r.exerciseAssignments) ? r.exerciseAssignments : [];
      for (const a of assigns) {
        if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !a.id.trim()) {
          return { success: false, message: `Routine "${r.name}" contains an invalid assignment ID.` };
        }
        if (assignIds.has(a.id)) {
          return { success: false, message: `Routine "${r.name}" contains duplicate assignment ID "${a.id}".` };
        }
        assignIds.add(a.id);
      }
    }

    const progIds = new Set<string>();
    for (const p of payload.programs) {
      if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id.trim() || typeof p.name !== 'string') {
        return { success: false, message: 'Backup contains malformed training program entry.' };
      }
      if (progIds.has(p.id)) {
        return { success: false, message: `Backup contains duplicate program ID "${p.id}".` };
      }
      progIds.add(p.id);

      // Validate schedule fields & routine references
      if (!p.schedule || typeof p.schedule !== 'object') {
        return { success: false, message: `Program "${p.name}" is missing schedule configuration.` };
      }
      if (p.schedule.mode === 'rotation') {
        const len = p.schedule.cycleLength;
        if (!Number.isInteger(len) || len < 1 || len > 28) {
          return { success: false, message: `Program "${p.name}" has an invalid rotation length (${len}).` };
        }
        if (!isValidCalendarDate(p.schedule.anchorDate)) {
          return { success: false, message: `Program "${p.name}" has an invalid anchor date.` };
        }
        const slots = Array.isArray(p.schedule.slots) ? p.schedule.slots : [];
        const seenPos = new Set<number>();
        for (const slot of slots) {
          if (!Number.isInteger(slot?.position) || slot.position < 1 || slot.position > len) {
            return { success: false, message: `Program "${p.name}" has invalid schedule position ${slot?.position}.` };
          }
          if (seenPos.has(slot.position)) {
            return { success: false, message: `Program "${p.name}" has duplicate schedule position ${slot.position}.` };
          }
          seenPos.add(slot.position);
          if (slot?.routineId && !routineIds.has(slot.routineId)) {
            return { success: false, message: `Program "${p.name}" references missing routine "${slot.routineId}".` };
          }
        }
      } else if (p.schedule.mode === 'weekly') {
        const days = Array.isArray(p.schedule.days) ? p.schedule.days : [];
        for (const day of days) {
          if (!Number.isInteger(day?.weekday) || day.weekday < 0 || day.weekday > 6) {
            return { success: false, message: `Program "${p.name}" has invalid weekday index ${day?.weekday}.` };
          }
          if (day?.routineId && !routineIds.has(day.routineId)) {
            return { success: false, message: `Program "${p.name}" references missing routine "${day.routineId}".` };
          }
        }
      } else {
        return { success: false, message: `Program "${p.name}" has an unknown schedule mode.` };
      }
    }

    // Validate log dates and set payloads
    for (const [logId, logVal] of Object.entries<any>(payload.logs)) {
      if (!logVal || typeof logVal !== 'object' || Array.isArray(logVal)) {
        return { success: false, message: `Session log "${logId}" has invalid structure.` };
      }
      if (!isValidCalendarDate(logVal.date)) {
        return { success: false, message: `Session log "${logId}" has invalid calendar date "${logVal.date}".` };
      }
    }

    const migratedV3 = migrateV2ToV3({
      defs: payload.exerciseDefinitions,
      programs: payload.programs,
      routines: payload.routines,
      logs: payload.logs,
      appState: payload.appState,
    });

    const summary: ImportValidationSummary = {
      sourceSchemaVersion: 3,
      programsCount: migratedV3.programs.length,
      routinesCount: migratedV3.routines.length,
      exerciseDefinitionsCount: migratedV3.defs.length,
      archivedDefinitionsCount: migratedV3.defs.filter((d) => d.archivedAt !== undefined && d.archivedAt > 0).length,
      logsCount: Object.keys(migratedV3.logs).length,
      warnings: migratedV3.migrationWarnings,
    };

    return {
      success: true,
      summary,
      data: {
        schemaVersion: CURRENT_SCHEMA_VERSION,
        exportDate: parsed.exportDate || new Date().toISOString(),
        exerciseDefinitions: migratedV3.defs,
        programs: migratedV3.programs,
        routines: migratedV3.routines,
        logs: migratedV3.logs,
        appState: migratedV3.appState,
        ...(migratedV3.migrationWarnings.length > 0 ? { migrationWarnings: migratedV3.migrationWarnings } : {}),
      },
    };
  }

  // Schema v1 / v2 import path
  let rawDefs: any[] | null = null;
  let rawWorkouts: any[] | null = null;
  let rawLogs: any = null;
  let rawState: any = null;

  if (version === 2 && Array.isArray(parsed.exerciseDefinitions)) {
    rawDefs = parsed.exerciseDefinitions;
    rawWorkouts = Array.isArray(parsed.workouts) ? parsed.workouts : [];
    rawLogs = parsed.logs || {};
    rawState = parsed.appState || null;
  } else if (Array.isArray(parsed.workouts)) {
    rawDefs = Array.isArray(parsed.exerciseDefinitions) ? parsed.exerciseDefinitions : null;
    rawWorkouts = parsed.workouts;
    rawLogs = parsed.logs || {};
    rawState = parsed.appState || null;
  } else {
    return {
      success: false,
      message: 'Unrecognized backup format. File missing workouts, routines, or exerciseDefinitions array.',
    };
  }

  // Validate calendar dates on provided logs when date field is explicitly invalid (non-empty)
  if (rawLogs && typeof rawLogs === 'object' && !Array.isArray(rawLogs)) {
    for (const [logId, logVal] of Object.entries<any>(rawLogs)) {
      if (logVal && typeof logVal === 'object' && logVal.date !== undefined && !isValidCalendarDate(logVal.date)) {
        return {
          success: false,
          message: `Backup session log "${logId}" has invalid calendar date "${logVal.date}".`,
        };
      }
    }
  }

  const migratedV2 = migrateV1ToV2({
    rawDefs,
    rawWorkouts,
    rawLogs,
    rawState,
  });

  // Ensure orphan-reference prevention on legacy v1/v2 imports without fabricating muscles
  const defMap = new Map<string, ExerciseDefinition>();
  migratedV2.defs.forEach((d) => {
    if (d && d.id) defMap.set(d.id, { ...d });
  });

  const normalizedWorkouts = migratedV2.workouts.map((w) => {
    const normalizedExercises = (w.exercises || []).map((ex: any) => {
      const canonicalEx = canonicalizeWorkoutExercise(ex, defMap);
      const defId = canonicalEx.exerciseDefinitionId;
      if (!defMap.has(defId)) {
        defMap.set(
          defId,
          sanitizeExerciseDefinition(
            {
              id: defId,
              name: ex?.name?.trim() || 'Exercise',
              target: ex?.target || '',
              equipment: ex?.equipment ?? [],
              primaryMuscles: [],
              secondaryMuscles: [],
              instructions: ex?.instructions || '',
              tags: Array.isArray(ex?.tags) ? ex.tags : [],
            },
            defId
          )
        );
      }
      return canonicalEx;
    });
    return { ...w, exercises: normalizedExercises };
  });

  const migratedV3 = migrateV2ToV3({
    defs: Array.from(defMap.values()),
    workouts: normalizedWorkouts,
    logs: migratedV2.logs,
    appState: migratedV2.appState,
    importUnitSystem: options?.importUnitSystem,
  });

  const summary: ImportValidationSummary = {
    sourceSchemaVersion: version,
    programsCount: migratedV3.programs.length,
    routinesCount: migratedV3.routines.length,
    exerciseDefinitionsCount: migratedV3.defs.length,
    archivedDefinitionsCount: migratedV3.defs.filter((d) => d.archivedAt !== undefined && d.archivedAt > 0).length,
    logsCount: Object.keys(migratedV3.logs).length,
    warnings: migratedV3.migrationWarnings,
  };

  return {
    success: true,
    summary,
    data: {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      exportDate: parsed.exportDate || new Date().toISOString(),
      exerciseDefinitions: migratedV3.defs,
      programs: migratedV3.programs,
      routines: migratedV3.routines,
      logs: migratedV3.logs,
      appState: migratedV3.appState,
      ...(migratedV3.migrationWarnings.length > 0 ? { migrationWarnings: migratedV3.migrationWarnings } : {}),
    },
  };
}

export interface ValidatedSnapshotData {
  schemaVersion: number;
  exerciseDefinitions: ExerciseDefinition[];
  programs?: TrainingProgram[];
  routines?: Routine[];
  workouts?: LegacyWorkout[];
  logs: Record<string, SessionLog>;
  appState: AppState;
}

/**
 * Validates the schema version (1..CURRENT_SCHEMA_VERSION) and full snapshot structure strictly.
 * Rejects objects with missing fields, wrong types, or unsupported future schema versions.
 */
export function validateSnapshotStructure(candidate: unknown): ValidatedSnapshotData | null {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null;
  }

  const obj = candidate as Record<string, any>;

  const schemaVer = obj.schemaVersion;
  if (typeof schemaVer !== 'number' || !Number.isInteger(schemaVer) || schemaVer <= 0 || schemaVer > CURRENT_SCHEMA_VERSION) {
    return null;
  }

  const data = obj.data && typeof obj.data === 'object' && !Array.isArray(obj.data) ? obj.data : obj;

  if (!Array.isArray(data.exerciseDefinitions)) return null;
  if (!data.logs || typeof data.logs !== 'object' || Array.isArray(data.logs)) return null;
  if (!data.appState || typeof data.appState !== 'object' || Array.isArray(data.appState)) return null;

  const defsValid = data.exerciseDefinitions.every(
    (d: any) => d && typeof d === 'object' && typeof d.id === 'string' && typeof d.name === 'string'
  );
  if (!defsValid) return null;

  if (schemaVer >= 3) {
    if (!Array.isArray(data.programs) || !Array.isArray(data.routines)) return null;
    const progsValid = data.programs.every(
      (p: any) => p && typeof p === 'object' && typeof p.id === 'string' && typeof p.name === 'string'
    );
    const routinesValid = data.routines.every(
      (r: any) => r && typeof r === 'object' && typeof r.id === 'string' && typeof r.name === 'string'
    );
    if (!progsValid || !routinesValid) return null;

    return {
      schemaVersion: schemaVer,
      exerciseDefinitions: data.exerciseDefinitions,
      programs: data.programs,
      routines: data.routines,
      logs: data.logs,
      appState: data.appState,
    };
  }

  // Legacy v1 / v2 snapshot validation
  if (!Array.isArray(data.workouts)) return null;
  const workoutsValid = data.workouts.every(
    (w: any) => w && typeof w === 'object' && typeof w.id === 'string' && typeof w.name === 'string'
  );
  if (!workoutsValid) return null;

  return {
    schemaVersion: schemaVer,
    exerciseDefinitions: data.exerciseDefinitions,
    workouts: data.workouts,
    logs: data.logs,
    appState: data.appState,
  };
}

export type CanonicalSnapshotEnvelope =
  | { status: 'storage_unavailable'; error: string }
  | { status: 'missing' }
  | { status: 'corrupt' }
  | {
      status: 'ok';
      snapshot: ValidatedSnapshotData;
      lastReconciliationOperationId: string | null;
      resetOrigin: boolean;
    };

export type LocalFitnessStorageState =
  | 'storage_unavailable'
  | 'missing'
  | 'valid'
  | 'corrupt'
  | 'staging_recoverable';

export interface LocalFitnessStorageInspection {
  state: LocalFitnessStorageState;
  error?: SafeStorageError;
}

export function inspectLocalFitnessStorage(): LocalFitnessStorageInspection {
  const snapshotRes = safeGetItem('gl_database_snapshot');
  if (!snapshotRes.ok) {
    return { state: 'storage_unavailable', error: snapshotRes.error };
  }

  if (snapshotRes.value !== null) {
    try {
      const parsedSnapshot = JSON.parse(snapshotRes.value);
      if (validateSnapshotStructure(parsedSnapshot)) {
        return { state: 'valid' };
      }
    } catch {
      // Fall through to staging recovery check
    }
  }

  const stagingRes = safeGetItem('gl_snapshot_staging');
  if (!stagingRes.ok) {
    return { state: 'storage_unavailable', error: stagingRes.error };
  }

  if (stagingRes.value !== null) {
    try {
      const parsedStaging = JSON.parse(stagingRes.value);
      if (validateSnapshotStructure(parsedStaging)) {
        return { state: 'staging_recoverable' };
      }
    } catch {
      // Staging is corrupt as well
    }
  }

  if (snapshotRes.value !== null || stagingRes.value !== null) {
    return { state: 'corrupt' };
  }

  const defsRes = safeGetItem('gl_exercise_definitions');
  if (!defsRes.ok) return { state: 'storage_unavailable', error: defsRes.error };
  const routinesRes = safeGetItem('gl_routines');
  if (!routinesRes.ok) return { state: 'storage_unavailable', error: routinesRes.error };
  const workoutsRes = safeGetItem('gl_workouts');
  if (!workoutsRes.ok) return { state: 'storage_unavailable', error: workoutsRes.error };
  const logsRes = safeGetItem('gl_logs');
  if (!logsRes.ok) return { state: 'storage_unavailable', error: logsRes.error };
  const stateRes = safeGetItem('gl_state');
  if (!stateRes.ok) return { state: 'storage_unavailable', error: stateRes.error };

  const allMissing =
    defsRes.value === null &&
    routinesRes.value === null &&
    workoutsRes.value === null &&
    logsRes.value === null &&
    stateRes.value === null;

  if (allMissing) {
    const probe = probeLocalStorageWritable();
    if (!probe.ok) {
      return { state: 'storage_unavailable', error: probe.error };
    }
    return { state: 'missing' };
  }

  try {
    if (defsRes.value !== null && !Array.isArray(JSON.parse(defsRes.value))) return { state: 'corrupt' };
    if (routinesRes.value !== null && !Array.isArray(JSON.parse(routinesRes.value))) return { state: 'corrupt' };
    if (workoutsRes.value !== null && !Array.isArray(JSON.parse(workoutsRes.value))) return { state: 'corrupt' };
    if (logsRes.value !== null) {
      const parsedLogs = JSON.parse(logsRes.value);
      if (!parsedLogs || typeof parsedLogs !== 'object' || Array.isArray(parsedLogs)) return { state: 'corrupt' };
    }
    if (stateRes.value !== null) {
      const parsedState = JSON.parse(stateRes.value);
      if (!parsedState || typeof parsedState !== 'object' || Array.isArray(parsedState)) return { state: 'corrupt' };
    }
    return { state: 'valid' };
  } catch {
    return { state: 'corrupt' };
  }
}

export function readCanonicalSnapshotEnvelope(): CanonicalSnapshotEnvelope {
  const readRes = safeGetItem('gl_database_snapshot');
  if (!readRes.ok) {
    return { status: 'storage_unavailable', error: readRes.error.message };
  }
  const snapshotKey = readRes.value;
  if (snapshotKey === null) {
    return { status: 'missing' };
  }
  try {
    const parsedSnapshot = JSON.parse(snapshotKey);
    const validated = validateSnapshotStructure(parsedSnapshot);
    if (!validated) {
      return { status: 'corrupt' };
    }
    const rawOpId = (parsedSnapshot as Record<string, unknown>).lastReconciliationOperationId;
    const rawResetOrigin = (parsedSnapshot as Record<string, unknown>).resetOrigin;
    return {
      status: 'ok',
      snapshot: validated,
      lastReconciliationOperationId: typeof rawOpId === 'string' && rawOpId.length > 0 ? rawOpId : null,
      resetOrigin: rawResetOrigin === true,
    };
  } catch {
    return { status: 'corrupt' };
  }
}

function commitStagedV3Snapshot(
  migrated: MigrateV2ToV3Result,
  meta?: { lastReconciliationOperationId?: unknown; resetOrigin?: unknown }
): boolean {
  const versionedPayload: Record<string, unknown> = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    timestamp: Date.now(),
    data: {
      exerciseDefinitions: migrated.defs,
      programs: migrated.programs,
      routines: migrated.routines,
      logs: migrated.logs,
      appState: migrated.appState,
    },
  };
  if (meta && (typeof meta.lastReconciliationOperationId === 'string' || meta.lastReconciliationOperationId === null)) {
    versionedPayload.lastReconciliationOperationId = meta.lastReconciliationOperationId;
  }
  if (meta && typeof meta.resetOrigin === 'boolean') {
    versionedPayload.resetOrigin = meta.resetOrigin;
  }

  const serialized = JSON.stringify(versionedPayload);
  const stagingWrite = safeSetItem('gl_snapshot_staging', serialized);
  if (!stagingWrite.ok) return false;

  const canonicalWrite = safeSetItem('gl_database_snapshot', serialized);
  if (!canonicalWrite.ok) return false;

  const readBack = safeGetItem('gl_database_snapshot');
  if (!readBack.ok || readBack.value !== serialized) return false;

  safeRemoveItem('gl_snapshot_staging');
  safeSetItem('gl_schema_version', String(CURRENT_SCHEMA_VERSION));
  safeSetItem('gl_exercise_definitions', JSON.stringify(migrated.defs));
  safeSetItem('gl_programs', JSON.stringify(migrated.programs));
  safeSetItem('gl_routines', JSON.stringify(migrated.routines));
  safeSetItem('gl_state', JSON.stringify(migrated.appState));
  safeRemoveItem('gl_workouts');
  safeRemoveItem('gl_logs');
  return true;
}

export function loadInitialFitnessData(): {
  defs: ExerciseDefinition[];
  programs: TrainingProgram[];
  routines: Routine[];
  logs: Record<string, SessionLog>;
  appState: AppState;
  migrationWarnings?: string[];
} {
  // 1. Check canonical database snapshot
  const snapshotRead = safeGetItem('gl_database_snapshot');
  if (!snapshotRead.ok) {
    throw snapshotRead.error;
  }
  const snapshotKey = snapshotRead.value;
  let hasValidSnapshot = false;

  const processValidatedSnapshot = (
    validated: ValidatedSnapshotData,
    rawEnvelope: Record<string, unknown>,
    rawSerialized: string
  ) => {
    const isUpgradeFromLegacy = validated.schemaVersion < CURRENT_SCHEMA_VERSION;
    if (isUpgradeFromLegacy) {
      const backupWrite = safeSetItem(PRE_V3_MIGRATION_BACKUP_KEY, rawSerialized);
      if (!backupWrite.ok) {
        throw backupWrite.error;
      }
      const backupVerify = safeGetItem(PRE_V3_MIGRATION_BACKUP_KEY);
      if (!backupVerify.ok || backupVerify.value !== rawSerialized) {
        throw new SafeStorageError(
          'storage_unavailable',
          'getItem',
          'Pre-v3 migration backup read-back verification failed; original snapshot retained.',
          PRE_V3_MIGRATION_BACKUP_KEY
        );
      }
    }

    let migrated: MigrateV2ToV3Result;
    if (validated.schemaVersion < CURRENT_SCHEMA_VERSION) {
      const v2 = migrateV1ToV2({
        rawDefs: validated.exerciseDefinitions,
        rawWorkouts: validated.workouts ?? [],
        rawLogs: validated.logs,
        rawState: validated.appState,
      });
      migrated = migrateV2ToV3({
        defs: v2.defs,
        workouts: v2.workouts,
        logs: v2.logs,
        appState: v2.appState,
      });
    } else {
      migrated = migrateV2ToV3({
        defs: validated.exerciseDefinitions,
        programs: validated.programs,
        routines: validated.routines,
        logs: validated.logs,
        appState: validated.appState,
      });
    }

    const activeProg = migrated.programs.find((p) => p.id === migrated.appState.activeProgramId);
    const activeAnchor = activeProg?.schedule.mode === 'rotation' ? activeProg.schedule.anchorDate : undefined;
    const needsCycleAnchorRepair = Boolean(
      validated.appState?.cycleStart && !isValidCalendarDate(validated.appState.cycleStart)
    ) || Boolean(activeAnchor && !isValidCalendarDate(activeAnchor));
    const defsBackfillNeeded = backfillBuiltInExerciseDefinitions(validated.exerciseDefinitions).changed;

    if (isUpgradeFromLegacy || needsCycleAnchorRepair || defsBackfillNeeded) {
      const committed = commitStagedV3Snapshot(migrated, {
        lastReconciliationOperationId: rawEnvelope.lastReconciliationOperationId,
        resetOrigin: rawEnvelope.resetOrigin,
      });
      if (!committed && isUpgradeFromLegacy) {
        throw new SafeStorageError(
          'storage_unavailable',
          'setItem',
          'Schema v3 migration staged commit could not be verified; original pre-migration snapshot retained.',
          'gl_database_snapshot'
        );
      }
    }

    return {
      defs: migrated.defs,
      programs: migrated.programs,
      routines: migrated.routines,
      logs: migrated.logs,
      appState: migrated.appState,
      ...(migrated.migrationWarnings.length > 0 ? { migrationWarnings: migrated.migrationWarnings } : {}),
    };
  };

  if (snapshotKey !== null) {
    let parsedSnapshot: unknown = null;
    let validated: ValidatedSnapshotData | null = null;
    try {
      parsedSnapshot = JSON.parse(snapshotKey);
      validated = validateSnapshotStructure(parsedSnapshot);
      if (!validated) {
        console.warn('Invalid snapshot structure in gl_database_snapshot; backing up and attempting recovery.');
        safeSetItem('gl_corrupt_snapshot_backup', snapshotKey);
      }
    } catch (e) {
      console.error('Corrupted gl_database_snapshot JSON, backing up and checking staging / discrete keys:', e);
      safeSetItem('gl_corrupt_snapshot_backup', snapshotKey);
    }
    if (validated) {
      hasValidSnapshot = true;
      return processValidatedSnapshot(validated, parsedSnapshot as Record<string, unknown>, snapshotKey);
    }
  }

  // 2. Check staging snapshot for crash recovery
  const stagingRead = safeGetItem('gl_snapshot_staging');
  if (!stagingRead.ok) {
    throw stagingRead.error;
  }
  const stagingKey = stagingRead.value;
  if (stagingKey !== null && !hasValidSnapshot) {
    let parsedStaging: unknown = null;
    let validatedStaging: ValidatedSnapshotData | null = null;
    try {
      parsedStaging = JSON.parse(stagingKey);
      validatedStaging = validateSnapshotStructure(parsedStaging);
    } catch (e) {
      console.warn('Failed to parse gl_snapshot_staging during recovery:', e);
    }
    if (validatedStaging) {
      console.info('Recovered state from valid gl_snapshot_staging; promoting to canonical snapshot.');
      const promoted = safeSetItem('gl_database_snapshot', stagingKey);
      if (promoted.ok) {
        safeRemoveItem('gl_snapshot_staging');
      }
      return processValidatedSnapshot(validatedStaging, parsedStaging as Record<string, unknown>, stagingKey);
    }
  }

  // 3. Check discrete storage keys / first install
  const defsRead = safeGetItem('gl_exercise_definitions');
  if (!defsRead.ok) throw defsRead.error;
  const programsRead = safeGetItem('gl_programs');
  if (!programsRead.ok) throw programsRead.error;
  const routinesRead = safeGetItem('gl_routines');
  if (!routinesRead.ok) throw routinesRead.error;
  const workoutsRead = safeGetItem('gl_workouts');
  if (!workoutsRead.ok) throw workoutsRead.error;
  const logsRead = safeGetItem('gl_logs');
  if (!logsRead.ok) throw logsRead.error;
  const stateRead = safeGetItem('gl_state');
  if (!stateRead.ok) throw stateRead.error;

  const defsKey = defsRead.value;
  const programsKey = programsRead.value;
  const routinesKey = routinesRead.value;
  const workoutsKey = workoutsRead.value;
  const logsKey = logsRead.value;
  const stateKey = stateRead.value;

  const isFirstInstall =
    defsKey === null &&
    programsKey === null &&
    routinesKey === null &&
    workoutsKey === null &&
    logsKey === null &&
    stateKey === null &&
    snapshotKey === null &&
    stagingKey === null;

  if (isFirstInstall) {
    const today = dk();
    const seedDefs = INITIAL_EXERCISE_DEFINITIONS.map((d) => ({ ...d }));
    const seedRoutines = INITIAL_ROUTINES.map((r) => ({ ...r }));
    const seedPrograms = [createInitialProgram(today)];
    const seedLogs: Record<string, SessionLog> = {};
    const seedState: AppState = {
      activeProgramId: DEFAULT_PROGRAM_ID,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      cycleStart: today,
    };

    const committed = commitStagedV3Snapshot({
      defs: seedDefs,
      programs: seedPrograms,
      routines: seedRoutines,
      logs: seedLogs,
      appState: seedState,
      migrationWarnings: [],
    });

    if (!committed) {
      throw new SafeStorageError(
        'storage_unavailable',
        'probe',
        'Initial installation snapshot write could not be verified in localStorage.',
        'gl_database_snapshot'
      );
    }

    return {
      defs: seedDefs,
      programs: seedPrograms,
      routines: seedRoutines,
      logs: seedLogs,
      appState: seedState,
    };
  }

  let rawDefs: ExerciseDefinition[] | null = null;
  if (defsKey !== null) {
    try {
      const parsed = JSON.parse(defsKey);
      if (Array.isArray(parsed)) rawDefs = parsed;
    } catch (e) {
      console.error('Failed to parse gl_exercise_definitions', e);
    }
  }

  let rawPrograms: TrainingProgram[] | null = null;
  if (programsKey !== null) {
    try {
      const parsed = JSON.parse(programsKey);
      if (Array.isArray(parsed)) rawPrograms = parsed;
    } catch (e) {
      console.error('Failed to parse gl_programs', e);
    }
  }

  let rawRoutines: Routine[] | null = null;
  if (routinesKey !== null) {
    try {
      const parsed = JSON.parse(routinesKey);
      if (Array.isArray(parsed)) rawRoutines = parsed;
    } catch (e) {
      console.error('Failed to parse gl_routines', e);
    }
  }

  let rawWorkouts: LegacyWorkout[] | null = null;
  if (workoutsKey !== null) {
    try {
      const parsed = JSON.parse(workoutsKey);
      if (Array.isArray(parsed)) rawWorkouts = parsed;
    } catch (e) {
      console.error('Failed to parse gl_workouts', e);
    }
  }

  let rawLogs: Record<string, SessionLog> | null = null;
  if (logsKey !== null) {
    try {
      const parsed = JSON.parse(logsKey);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) rawLogs = parsed;
    } catch (e) {
      console.error('Failed to parse gl_logs', e);
    }
  }

  let rawState: any | null = null;
  if (stateKey !== null) {
    try {
      const parsed = JSON.parse(stateKey);
      if (parsed && typeof parsed === 'object') rawState = parsed;
    } catch (e) {
      console.error('Failed to parse gl_state', e);
    }
  }

  // Backup discrete pre-v3 keys before upgrading
  if (rawWorkouts !== null && rawRoutines === null) {
    const legacyBackupPayload = JSON.stringify({
      schemaVersion: 2,
      data: {
        exerciseDefinitions: rawDefs,
        workouts: rawWorkouts,
        logs: rawLogs,
        appState: rawState,
      },
    });
    const backupWrite = safeSetItem(PRE_V3_MIGRATION_BACKUP_KEY, legacyBackupPayload);
    if (!backupWrite.ok) {
      throw backupWrite.error;
    }
    const backupVerify = safeGetItem(PRE_V3_MIGRATION_BACKUP_KEY);
    if (!backupVerify.ok || backupVerify.value !== legacyBackupPayload) {
      throw new SafeStorageError(
        'storage_unavailable',
        'getItem',
        'Pre-v3 migration backup read-back verification failed; original legacy keys retained.',
        PRE_V3_MIGRATION_BACKUP_KEY
      );
    }
  }

  let migratedV3: MigrateV2ToV3Result;
  if (rawRoutines !== null || rawPrograms !== null) {
    migratedV3 = migrateV2ToV3({
      defs: rawDefs ?? INITIAL_EXERCISE_DEFINITIONS,
      programs: rawPrograms,
      routines: rawRoutines ?? [],
      logs: rawLogs ?? {},
      appState: rawState,
    });
  } else {
    const v2 = migrateV1ToV2({
      rawDefs,
      rawWorkouts,
      rawLogs,
      rawState,
    });
    migratedV3 = migrateV2ToV3({
      defs: v2.defs,
      workouts: v2.workouts,
      logs: v2.logs,
      appState: v2.appState,
    });
  }

  const committed = commitStagedV3Snapshot(migratedV3);
  if (!committed) {
    console.warn('Failed to commit migrated v3 snapshot to localStorage.');
  }

  return {
    defs: migratedV3.defs,
    programs: migratedV3.programs,
    routines: migratedV3.routines,
    logs: migratedV3.logs,
    appState: migratedV3.appState,
    ...(migratedV3.migrationWarnings.length > 0 ? { migrationWarnings: migratedV3.migrationWarnings } : {}),
  };
}
