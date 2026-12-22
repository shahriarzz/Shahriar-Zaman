import {
  CURRENT_SCHEMA_VERSION,
  ExerciseDefinition,
  FitnessDatabase,
  UnitSystem,
} from '../../types/fitness';
import {
  isValidCalendarDate,
  sanitizeExerciseDefinition,
} from '../fitnessCalculations';
import { canonicalizeWorkoutExercise, migrateV1ToV2 } from './v1ToV2';
import { migrateV2ToV3 } from './v2ToV3';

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
