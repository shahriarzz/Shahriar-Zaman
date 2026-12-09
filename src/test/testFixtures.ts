import { vi } from 'vitest';
import {
  AppState,
  ExerciseDefinition,
  Routine,
  RoutineExercise,
  SessionLog,
  TrainingProgram,
  UserPreferences,
} from '../types/fitness';
import {
  INITIAL_EXERCISE_DEFINITIONS,
  INITIAL_ROUTINES,
  createInitialProgram,
  DEFAULT_PROGRAM_ID,
} from '../types/initialData';
import { DEFAULT_USER_PREFERENCES } from '../utils/unitConversion';
import { FitnessContextType } from '../context/FitnessContext';
import { buildFitnessIndex } from '../utils/fitnessDerivedSelectors';
import { buildProgramScheduleResolver } from '../utils/programSchedule';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';

export function makeTestPreferences(overrides: Partial<UserPreferences> = {}): UserPreferences {
  return {
    ...DEFAULT_USER_PREFERENCES,
    ...overrides,
  };
}

export function makeTestAppState(overrides: Partial<AppState> = {}): AppState {
  return {
    activeProgramId: DEFAULT_PROGRAM_ID,
    preferences: makeTestPreferences(overrides.preferences),
    cycleStart: '2026-01-01',
    ...overrides,
  };
}

export function makeTestExercise(
  idOrOverrides: string | Partial<ExerciseDefinition> = {},
  extra: Partial<ExerciseDefinition> = {}
): ExerciseDefinition {
  const overrides = typeof idOrOverrides === 'string' ? { id: idOrOverrides, ...extra } : idOrOverrides;
  return {
    id: overrides.id ?? 'ex-test',
    name: overrides.name ?? 'Test Exercise',
    target: overrides.target ?? 'Chest',
    primaryMuscles: overrides.primaryMuscles ?? ['chest'],
    secondaryMuscles: overrides.secondaryMuscles ?? [],
    equipment: overrides.equipment ?? ['barbell'],
    loadMode: overrides.loadMode ?? 'external',
    trackingMode: overrides.trackingMode ?? 'weight_reps',
    laterality: overrides.laterality ?? 'bilateral',
    ...overrides,
  };
}

export function makeTestRoutineExercise(
  overrides: Partial<RoutineExercise> = {}
): RoutineExercise {
  const exId = overrides.exerciseDefinitionId ?? 'e1';
  return {
    id: overrides.id ?? `assign_${exId}`,
    exerciseDefinitionId: exId,
    order: overrides.order ?? 0,
    prescribedSets: overrides.prescribedSets ?? 3,
    prescribedReps: overrides.prescribedReps ?? '8-10',
    restSeconds: overrides.restSeconds ?? 90,
    ...overrides,
  };
}

export function makeTestRoutine(
  overrides: Partial<Routine> = {}
): Routine {
  return {
    id: overrides.id ?? 'routine-test',
    name: overrides.name ?? 'Test Routine',
    badge: overrides.badge ?? 'TEST',
    type: overrides.type ?? 'push',
    exerciseAssignments: overrides.exerciseAssignments ?? [],
    status: overrides.status ?? 'active',
    createdAt: overrides.createdAt ?? 0,
    updatedAt: overrides.updatedAt ?? 0,
    ...overrides,
  };
}

export function makeTestProgram(
  overrides: Partial<TrainingProgram> = {}
): TrainingProgram {
  const base = createInitialProgram(
    overrides.schedule?.mode === 'rotation' ? overrides.schedule.anchorDate : '2026-01-01'
  );
  return {
    ...base,
    ...overrides,
  };
}

export function makeTestSessionLog(
  overrides: Partial<SessionLog> & { id: string; date: string; workoutId?: string }
): SessionLog {
  const routineId = overrides.routineId ?? overrides.workoutId ?? 'push-a';
  return {
    id: overrides.id,
    routineId,
    programId: overrides.programId,
    date: overrides.date,
    sets: overrides.sets ?? {},
    routineSnapshot: overrides.routineSnapshot ?? {
      name: routineId,
      type: 'push',
    },
    exerciseSnapshots: overrides.exerciseSnapshots ?? {},
    complete: overrides.complete ?? true,
    durationMinutes: overrides.durationMinutes ?? 45,
    ...(overrides.updatedAt !== undefined ? { updatedAt: overrides.updatedAt } : {}),
    ...(overrides.migrationWarnings ? { migrationWarnings: overrides.migrationWarnings } : {}),
  };
}

export function createMockFitnessContext(
  overrides: Partial<FitnessContextType> = {}
): FitnessContextType {
  const defaultProgram = createInitialProgram(overrides.appState?.cycleStart ?? '2026-01-01');
  const routines = overrides.routines ?? INITIAL_ROUTINES;
  const programs = overrides.programs ?? [defaultProgram];
  const exerciseDefinitions = overrides.exerciseDefinitions ?? INITIAL_EXERCISE_DEFINITIONS;
  const appState = overrides.appState ?? makeTestAppState();

  return {
    user: null,
    loading: false,
    syncStatus: 'idle',
    syncError: null,
    authError: null,
    login: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
    retrySync: vi.fn(),
    accountResetStatus: 'idle',
    accountResetError: null,
    retryAccountReset: vi.fn().mockResolvedValue({ success: true }),
    exerciseDefinitions,
    programs,
    routines,
    activeProgram: programs[0] ?? null,
    logs: {},
    appState,
    migrationWarnings: [],
    dismissMigrationWarnings: vi.fn(),
    databaseLifecycleState: { phase: 'ready' },
    retryStorageCommit: vi.fn().mockReturnValue({ success: true }),
    addExerciseDefinition: vi.fn().mockImplementation(async (def) =>
      makeTestExercise({
        id: def.id ?? `ex_${Date.now()}`,
        ...def,
      })
    ),
    updateExerciseDefinition: vi.fn().mockResolvedValue(undefined),
    archiveExerciseDefinition: vi.fn().mockResolvedValue(undefined),
    unarchiveExerciseDefinition: vi.fn().mockResolvedValue(undefined),
    permanentlyDeleteUnusedExerciseDefinition: vi.fn().mockResolvedValue({ success: true }),
    createProgram: vi.fn().mockImplementation(async (input) =>
      makeTestProgram({ id: `prog_${Date.now()}`, name: input.name })
    ),
    updateProgram: vi.fn().mockResolvedValue(undefined),
    duplicateProgram: vi.fn().mockResolvedValue(null),
    archiveProgram: vi.fn().mockResolvedValue(undefined),
    restoreProgram: vi.fn().mockResolvedValue(undefined),
    setActiveProgram: vi.fn().mockResolvedValue({ success: true }),
    updateProgramSchedule: vi.fn().mockResolvedValue({ success: true }),
    createRoutine: vi.fn().mockImplementation(async (input) =>
      makeTestRoutine({ id: `routine_${Date.now()}`, name: input.name, type: input.type })
    ),
    setRoutines: vi.fn().mockResolvedValue(undefined),
    updateRoutine: vi.fn().mockResolvedValue(undefined),
    duplicateRoutine: vi.fn().mockResolvedValue(null),
    archiveRoutine: vi.fn().mockResolvedValue(undefined),
    restoreRoutine: vi.fn().mockResolvedValue(undefined),
    reorderRoutines: vi.fn().mockResolvedValue(undefined),
    assignExerciseToRoutine: vi.fn().mockResolvedValue(null),
    removeExerciseFromRoutine: vi.fn().mockResolvedValue(undefined),
    reorderRoutineExercises: vi.fn().mockResolvedValue(undefined),
    updateRoutineExercise: vi.fn().mockResolvedValue(undefined),
    groupRoutineExercisesSuperset: vi.fn().mockResolvedValue(null),
    ungroupRoutineExerciseSuperset: vi.fn().mockResolvedValue(undefined),
    updateUserPreferences: vi.fn().mockResolvedValue({ success: true, preferences: appState.preferences }),
    resetDefaultProgramsAndRoutines: vi.fn().mockResolvedValue(undefined),
    addLog: vi.fn().mockResolvedValue({
      success: true,
      localPersisted: true,
      cloudPersisted: false,
      cloudAttempted: false,
    }),
    deleteLog: vi.fn().mockResolvedValue(undefined),
    resetLogs: vi.fn().mockResolvedValue(undefined),
    updateCycleStart: vi.fn().mockResolvedValue(undefined),
    commitFitnessSnapshot: vi.fn((partial) => ({
      success: true,
      snapshot: {
        exerciseDefinitions: partial.exerciseDefinitions ?? exerciseDefinitions,
        programs: partial.programs ?? programs,
        routines: partial.routines ?? routines,
        logs: partial.logs ?? {},
        appState: partial.appState ?? appState,
      },
    })),
    activeSession: null,
    startActiveSession: vi.fn(),
    updateActiveSessionSets: vi.fn(),
    clearActiveSession: vi.fn(),
    logBodyWeight: vi.fn().mockResolvedValue(undefined),
    deleteBodyWeight: vi.fn().mockResolvedValue(undefined),
    pushAutoBackup: vi.fn().mockResolvedValue({ success: true }),
    getAutoBackups: vi.fn().mockReturnValue([]),
    clearAutoBackups: vi.fn().mockResolvedValue({ success: true }),
    restoreAutoBackup: vi.fn().mockResolvedValue({
      success: true,
      message: '',
      restoreStatus: 'restored_locally',
    }),
    createManualBackup: vi.fn().mockResolvedValue({ success: true, message: '' }),
    exportBackup: vi.fn().mockReturnValue('{}'),
    exportHistoryCsv: vi.fn().mockReturnValue(''),
    validateBackupImport: vi.fn().mockReturnValue({
      valid: true,
      warnings: [],
      requiresUnitConfirmation: false,
      summary: { exerciseCount: 0, programCount: 0, routineCount: 0, sessionCount: 0, isLegacyMigration: false },
    }),
    importBackup: vi.fn().mockResolvedValue({
      success: true,
      message: '',
      restoreStatus: 'restored_locally',
    }),
    retryPendingCloudSync: vi.fn().mockResolvedValue({
      success: true,
      message: '',
      restoreStatus: 'fully_synced',
    }),
    isBackupsLoading: false,
    hasPendingCloudSync: false,
    pendingCloudSyncError: null,
    ...overrides,
  };
}

export function buildDerivedDefaultsForTest(
  exerciseDefinitions: ExerciseDefinition[] = INITIAL_EXERCISE_DEFINITIONS,
  routines: Routine[] = INITIAL_ROUTINES,
  programs: TrainingProgram[] = [createInitialProgram('2026-01-01')],
  logs: Record<string, SessionLog> = {},
  referenceDate: Date = new Date('2026-10-15T12:00:00Z')
) {
  const defsMap = createExerciseDefinitionMap(exerciseDefinitions);
  const routineMap = new Map<string, Routine>(routines.map((r): [string, Routine] => [r.id, r]));
  const index = buildFitnessIndex(logs, defsMap, referenceDate);
  const activeProgram = programs[0] ?? null;
  const programScheduleResolver = buildProgramScheduleResolver({
    program: activeProgram,
    routines: routineMap,
    logsByDate: index.logsByDate,
    referenceToday: referenceDate,
  });
  return { defsMap, routineMap, index, activeProgram, programScheduleResolver };
}
