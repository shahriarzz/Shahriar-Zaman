import {
  AppState,
  CURRENT_SCHEMA_VERSION,
  ExerciseDefinition,
  LegacyWorkout,
  Routine,
  SessionLog,
  TrainingProgram,
} from '../types/fitness';
import {
  createInitialProgram,
  DEFAULT_PROGRAM_ID,
  INITIAL_EXERCISE_DEFINITIONS,
  INITIAL_ROUTINES,
} from '../types/initialData';
import { dk } from './fitnessHelpers';
import { isValidCalendarDate } from './fitnessCalculations';
import {
  SafeStorageError,
  probeLocalStorageWritable,
  safeGetItem,
  safeRemoveItem,
  safeSetItem,
} from '../lib/safeStorage';
import { backfillBuiltInExerciseDefinitions } from './exerciseResolver';
import { DEFAULT_USER_PREFERENCES } from './unitConversion';
import { migrateV1ToV2 } from './migration/v1ToV2';
import { migrateV2ToV3, MigrateV2ToV3Result } from './migration/v2ToV3';

export {
  canonicalizeWorkoutExercise,
  extractExerciseDefinitionsFromWorkouts,
  migrateV1ToV2,
} from './migration/v1ToV2';

export {
  buildExerciseSnapshotFromDef,
  migrateActiveSessionDraft,
} from './migration/activeDraftMigration';
export type {
  LegacyActiveSessionRaw,
  MigratedActiveSessionDraftResult,
} from './migration/activeDraftMigration';

export { migrateV2ToV3 } from './migration/v2ToV3';
export type { MigrateV2ToV3Input, MigrateV2ToV3Result } from './migration/v2ToV3';

export { validateAndSanitizeFitnessData } from './migration/backupValidation';
export type { ImportValidationSummary } from './migration/backupValidation';

export const PRE_V3_MIGRATION_BACKUP_KEY = 'gl_pre_v3_migration_backup';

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
