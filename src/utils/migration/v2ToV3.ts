import {
  AppState,
  ExerciseDefinition,
  ExerciseSnapshot,
  Routine,
  RoutineExercise,
  RoutineSnapshot,
  ScheduleSlot,
  SessionLog,
  SetLog,
  TrainingProgram,
  UnitSystem,
} from '../../types/fitness';
import { DEFAULT_PROGRAM_ID } from '../../types/initialData';
import { dk } from '../fitnessHelpers';
import {
  isValidCalendarDate,
  parseStrictBoolean,
  parseStrictWeight,
  sanitizeAppState,
  sanitizeRoutine,
  sanitizeSessionLog,
  sanitizeTimestamp,
  sanitizeTrainingProgram,
  sanitizeWorkoutSetCount,
} from '../fitnessCalculations';
import { applyBuiltInExerciseDefaults } from '../exerciseResolver';
import {
  convertWeightInputToKg,
  DEFAULT_USER_PREFERENCES,
  parseDurationToSeconds,
} from '../unitConversion';
import { sanitizeMigratedExerciseDefinition } from './v1ToV2';
import { buildExerciseSnapshotFromDef } from './activeDraftMigration';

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
