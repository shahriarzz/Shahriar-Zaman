import React, { createContext, useContext, useEffect, useMemo, useRef } from 'react';
import { User } from 'firebase/auth';
import {
  AppState,
  ExerciseDefinition,
  ProgramSchedule,
  Routine,
  RoutineExercise,
  SessionLog,
  SetLog,
  TrainingProgram,
  UnitSystem,
  UserPreferences,
} from '../types/fitness';
import { useFitnessData, FitnessDatabaseSnapshot, CommitFitnessSnapshotOptions } from '../hooks/useFitnessData';
import { useFitnessSync, AccountResetStatus } from '../hooks/useFitnessSync';
import { useFitnessExercises } from '../hooks/useFitnessExercises';
import {
  useFitnessWorkouts,
  CreateProgramInput,
  CreateRoutineInput,
  RoutineArchivalResolution,
} from '../hooks/useFitnessWorkouts';
import { useFitnessLogs, AddLogResult } from '../hooks/useFitnessLogs';
import { ActiveSessionDraft, StartActiveSessionInput } from '../hooks/useActiveSession';
import {
  AutoBackupEntry,
  AutoBackupResult,
  BackupImportPreviewResult,
  PushAutoBackup,
  RestoreOperationResult,
  useFitnessBackups,
} from '../hooks/useFitnessBackups';
import { clearDeletedIdsTracker } from '../utils/fitnessSyncHelpers';
import { resolveActiveProgram } from '../utils/programSchedule';
import { DatabaseState } from '../state/persistence/databaseMachine';
import { isFirebaseEmulatorEnabled } from '../lib/firebase';
import { FitnessDerivedProvider } from './FitnessDerivedContext';
import { ActiveSessionProvider, useActiveSessionMeta, registerFitnessContextForFallback } from './ActiveSessionContext';

export interface FitnessContextType {
  // Auth & Sync state
  user: User | null;
  loading: boolean;
  syncStatus: 'idle' | 'syncing' | 'synced' | 'failed' | 'offline';
  syncError: string | null;
  authError?: string | null;
  login: () => Promise<void>;
  logout: () => Promise<void>;
  retrySync: () => void;
  accountResetStatus: AccountResetStatus;
  accountResetError: string | null;
  retryAccountReset: () => Promise<{ success: boolean; error?: string }>;

  // Domain State (Schema v3)
  exerciseDefinitions: ExerciseDefinition[];
  programs: TrainingProgram[];
  routines: Routine[];
  activeProgram: TrainingProgram | null;
  logs: Record<string, SessionLog>;
  appState: AppState;
  migrationWarnings: string[];
  dismissMigrationWarnings: () => void;
  databaseLifecycleState: DatabaseState;
  retryStorageCommit: () => { success: boolean; error?: string };

  // Exercise Definitions Actions
  addExerciseDefinition: (
    def: Omit<ExerciseDefinition, 'id' | 'primaryMuscles' | 'secondaryMuscles' | 'equipment' | 'loadMode' | 'trackingMode'> &
      Partial<Pick<ExerciseDefinition, 'id' | 'primaryMuscles' | 'secondaryMuscles' | 'equipment' | 'loadMode' | 'trackingMode'>>
  ) => Promise<ExerciseDefinition>;
  updateExerciseDefinition: (def: ExerciseDefinition) => Promise<void>;
  archiveExerciseDefinition: (id: string) => Promise<void>;
  unarchiveExerciseDefinition: (id: string) => Promise<void>;
  permanentlyDeleteUnusedExerciseDefinition: (id: string) => Promise<{ success: boolean; error?: string }>;

  // Program Actions
  createProgram: (input: CreateProgramInput) => Promise<TrainingProgram>;
  updateProgram: (program: TrainingProgram, options?: { syncCloud?: boolean; recordBackup?: boolean }) => Promise<void>;
  duplicateProgram: (
    programId: string,
    options?: { duplicateRoutines?: boolean; newName?: string }
  ) => Promise<TrainingProgram | null>;
  archiveProgram: (programId: string) => Promise<void>;
  restoreProgram: (programId: string) => Promise<void>;
  setActiveProgram: (programId: string | null) => Promise<{ success: boolean; error?: string }>;
  updateProgramSchedule: (
    programId: string,
    schedule: ProgramSchedule
  ) => Promise<{ success: boolean; warnings?: string[]; error?: string }>;

  // Routine & Assignment Actions
  createRoutine: (input: CreateRoutineInput) => Promise<Routine>;
  setRoutines: (routines: Routine[] | ((prev: Routine[]) => Routine[])) => Promise<void>;
  updateRoutine: (routine: Routine, options?: { syncCloud?: boolean; recordBackup?: boolean }) => Promise<void>;
  duplicateRoutine: (routineId: string, newName?: string) => Promise<Routine | null>;
  archiveRoutine: (routineId: string, resolutions?: RoutineArchivalResolution[]) => Promise<void>;
  restoreRoutine: (routineId: string) => Promise<void>;
  reorderRoutines: (orderedRoutineIds: string[]) => Promise<void>;
  assignExerciseToRoutine: (
    routineId: string,
    exerciseDefId: string,
    programming?: Partial<Omit<RoutineExercise, 'id' | 'exerciseDefinitionId' | 'order'>>
  ) => Promise<RoutineExercise | null>;
  removeExerciseFromRoutine: (routineId: string, routineExerciseId: string) => Promise<void>;
  reorderRoutineExercises: (routineId: string, orderedAssignmentIds: string[]) => Promise<void>;
  updateRoutineExercise: (
    routineId: string,
    routineExerciseId: string,
    patch: Partial<Omit<RoutineExercise, 'id'>>
  ) => Promise<void>;
  groupRoutineExercisesSuperset: (routineId: string, assignmentIds: string[]) => Promise<string | null>;
  ungroupRoutineExerciseSuperset: (routineId: string, assignmentId: string) => Promise<void>;

  // Preferences
  updateUserPreferences: (
    patch: Partial<UserPreferences>
  ) => Promise<{ success: boolean; preferences?: UserPreferences; error?: string }>;
  resetDefaultProgramsAndRoutines: () => Promise<void>;

  // Log Actions
  addLog: (logId: string, logOriginal: SessionLog) => Promise<AddLogResult>;
  deleteLog: (logId: string) => Promise<void>;
  resetLogs: () => Promise<void>;
  updateCycleStart: (date: string) => Promise<void>;
  commitFitnessSnapshot: (
    partialSnapshot: Partial<FitnessDatabaseSnapshot>,
    options?: CommitFitnessSnapshotOptions
  ) => { success: boolean; snapshot: FitnessDatabaseSnapshot };

  // Active Session Actions (Fallback compatibility)
  activeSession?: ActiveSessionDraft | null;
  startActiveSession?: (input: StartActiveSessionInput) => void;
  updateActiveSessionSets?: (sets: Record<string, SetLog[]>) => void;
  clearActiveSession?: () => void;

  // Body Weight Actions (canonical kg)
  logBodyWeight: (date: string, weightKg: number) => Promise<void>;
  deleteBodyWeight: (date: string) => Promise<void>;

  // Backup, CSV & Restore Actions
  pushAutoBackup: PushAutoBackup;
  getAutoBackups: () => AutoBackupEntry[];
  clearAutoBackups: () => Promise<AutoBackupResult>;
  restoreAutoBackup: (timestamp: string) => Promise<RestoreOperationResult>;
  createManualBackup: () => Promise<{ success: boolean; message: string }>;
  exportBackup: () => string;
  exportHistoryCsv: () => string;
  validateBackupImport: (backupJson: string, options?: { importUnitSystem?: UnitSystem }) => BackupImportPreviewResult;
  importBackup: (backupJson: string, options?: { importUnitSystem?: UnitSystem }) => Promise<RestoreOperationResult>;
  retryPendingCloudSync: () => Promise<RestoreOperationResult>;
  isBackupsLoading: boolean;
  hasPendingCloudSync: boolean;
  pendingCloudSyncError: string | null;
}

export const FitnessContext = createContext<FitnessContextType | undefined>(undefined);
registerFitnessContextForFallback(FitnessContext);

const FitnessProviderInner: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { clearActiveSession, reconcileLoadedDraft } = useActiveSessionMeta();
  const data = useFitnessData();
  const clearAutoBackupsForResetRef = useRef<() => Promise<AutoBackupResult>>(() =>
    Promise.resolve({ success: false, message: 'Backup manager unavailable during reset.' })
  );
  const hasPendingReconciliationForUidRef = useRef<(uid: string) => boolean>(() => false);
  const activeResetPromiseRef = useRef<Promise<void> | null>(null);

  // Upgrade legacy active-session drafts once canonical routines & definitions are ready
  useEffect(() => {
    const defsMap = new Map<string, ExerciseDefinition>(
      data.exerciseDefsRef.current.map((d): [string, ExerciseDefinition] => [d.id, d])
    );
    reconcileLoadedDraft(data.routinesRef.current, defsMap, data.appStateRef.current.activeProgramId);
  }, [reconcileLoadedDraft, data.exerciseDefsRef, data.routinesRef, data.appStateRef]);

  const resetAccountCoordinator = React.useCallback((): Promise<void> => {
    if (activeResetPromiseRef.current) {
      return activeResetPromiseRef.current;
    }

    const resetPromise = (async () => {
      try {
        data.resetToDefaultData();
        clearActiveSession();
        clearDeletedIdsTracker();

        const clearRes = await clearAutoBackupsForResetRef.current();
        if (!clearRes || !clearRes.success) {
          throw new Error(clearRes?.message || 'Failed to clear previous account backups cleanly.');
        }
      } catch (err) {
        console.error('Account boundary reset coordinator error:', err);
        throw err;
      } finally {
        activeResetPromiseRef.current = null;
      }
    })();

    activeResetPromiseRef.current = resetPromise;
    return resetPromise;
  }, [data.resetToDefaultData, clearActiveSession]);

  const sync = useFitnessSync({
    exerciseDefsRef: data.exerciseDefsRef,
    programsRef: data.programsRef,
    routinesRef: data.routinesRef,
    logsRef: data.logsRef,
    appStateRef: data.appStateRef,
    commitFitnessSnapshot: data.commitFitnessSnapshot,
    resetToDefaultData: resetAccountCoordinator,
    hasPendingReconciliationForUid: (uid: string) => hasPendingReconciliationForUidRef.current(uid),
  });

  const backups = useFitnessBackups({
    user: sync.user,
    exerciseDefsRef: data.exerciseDefsRef,
    programsRef: data.programsRef,
    routinesRef: data.routinesRef,
    logsRef: data.logsRef,
    appStateRef: data.appStateRef,
    commitFitnessSnapshot: data.commitFitnessSnapshot,
  });
  clearAutoBackupsForResetRef.current = backups.clearAutoBackupsForAccountReset;
  hasPendingReconciliationForUidRef.current = backups.hasPendingReconciliationForUid;

  const exercises = useFitnessExercises({
    user: sync.user,
    exerciseDefsRef: data.exerciseDefsRef,
    programsRef: data.programsRef,
    routinesRef: data.routinesRef,
    logsRef: data.logsRef,
    appStateRef: data.appStateRef,
    commitFitnessSnapshot: data.commitFitnessSnapshot,
    pushAutoBackup: backups.pushAutoBackup,
    setSyncStatus: sync.setSyncStatus,
    setSyncError: sync.setSyncError,
  });

  const workoutsAndPrograms = useFitnessWorkouts({
    user: sync.user,
    programsRef: data.programsRef,
    routinesRef: data.routinesRef,
    exerciseDefsRef: data.exerciseDefsRef,
    logsRef: data.logsRef,
    appStateRef: data.appStateRef,
    commitFitnessSnapshot: data.commitFitnessSnapshot,
    pushAutoBackup: backups.pushAutoBackup,
    setSyncStatus: sync.setSyncStatus,
    setSyncError: sync.setSyncError,
  });

  const logs = useFitnessLogs({
    user: sync.user,
    logsRef: data.logsRef,
    appStateRef: data.appStateRef,
    programsRef: data.programsRef,
    routinesRef: data.routinesRef,
    exerciseDefsRef: data.exerciseDefsRef,
    commitFitnessSnapshot: data.commitFitnessSnapshot,
    pushAutoBackup: backups.pushAutoBackup,
    setSyncStatus: sync.setSyncStatus,
    setSyncError: sync.setSyncError,
  });

  const activeProgram = useMemo(
    () => resolveActiveProgram(data.programs, data.appState.activeProgramId),
    [data.programs, data.appState.activeProgramId]
  );

  const e2eUiOverride = useMemo(() => {
    if (!isFirebaseEmulatorEnabled || typeof window === 'undefined') return null;
    try {
      const raw = window.sessionStorage.getItem('__GAINLOG_E2E_UI_STATE__');
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }, []);

  const resolvedUser = e2eUiOverride && 'user' in e2eUiOverride ? e2eUiOverride.user : sync.user;
  const resolvedSyncStatus = e2eUiOverride?.syncStatus ?? sync.syncStatus;
  const resolvedSyncError = e2eUiOverride && 'syncError' in e2eUiOverride ? e2eUiOverride.syncError : sync.syncError;
  const resolvedHasPendingCloudSync = e2eUiOverride?.hasPendingCloudSync ?? backups.hasPendingCloudSync;
  const resolvedPendingCloudSyncError =
    e2eUiOverride && 'pendingCloudSyncError' in e2eUiOverride
      ? e2eUiOverride.pendingCloudSyncError
      : backups.pendingCloudSyncError;

  const value = useMemo<FitnessContextType>(
    () => ({
      user: resolvedUser,
      loading: sync.loading,
      syncStatus: resolvedSyncStatus,
      syncError: resolvedSyncError,
      authError: sync.authError,
      login: sync.login,
      logout: sync.logout,
      retrySync: sync.retrySync,
      accountResetStatus: sync.accountResetStatus,
      accountResetError: sync.accountResetError,
      retryAccountReset: sync.retryAccountReset,

      exerciseDefinitions: data.exerciseDefinitions,
      programs: data.programs,
      routines: data.routines,
      activeProgram,
      logs: data.logs,
      appState: data.appState,
      migrationWarnings: data.migrationWarnings,
      dismissMigrationWarnings: data.dismissMigrationWarnings,
      databaseLifecycleState: data.databaseLifecycleState,
      retryStorageCommit: data.retryStorageCommit,

      addExerciseDefinition: exercises.addExerciseDefinition,
      updateExerciseDefinition: exercises.updateExerciseDefinition,
      archiveExerciseDefinition: exercises.archiveExerciseDefinition,
      unarchiveExerciseDefinition: exercises.unarchiveExerciseDefinition,
      permanentlyDeleteUnusedExerciseDefinition: exercises.permanentlyDeleteUnusedExerciseDefinition,

      createProgram: workoutsAndPrograms.createProgram,
      updateProgram: workoutsAndPrograms.updateProgram,
      duplicateProgram: workoutsAndPrograms.duplicateProgram,
      archiveProgram: workoutsAndPrograms.archiveProgram,
      restoreProgram: workoutsAndPrograms.restoreProgram,
      setActiveProgram: workoutsAndPrograms.setActiveProgram,
      updateProgramSchedule: workoutsAndPrograms.updateProgramSchedule,

      createRoutine: workoutsAndPrograms.createRoutine,
      setRoutines: workoutsAndPrograms.setRoutines,
      updateRoutine: workoutsAndPrograms.updateRoutine,
      duplicateRoutine: workoutsAndPrograms.duplicateRoutine,
      archiveRoutine: workoutsAndPrograms.archiveRoutine,
      restoreRoutine: workoutsAndPrograms.restoreRoutine,
      reorderRoutines: workoutsAndPrograms.reorderRoutines,
      assignExerciseToRoutine: workoutsAndPrograms.assignExerciseToRoutine,
      removeExerciseFromRoutine: workoutsAndPrograms.removeExerciseFromRoutine,
      reorderRoutineExercises: workoutsAndPrograms.reorderRoutineExercises,
      updateRoutineExercise: workoutsAndPrograms.updateRoutineExercise,
      groupRoutineExercisesSuperset: workoutsAndPrograms.groupRoutineExercisesSuperset,
      ungroupRoutineExerciseSuperset: workoutsAndPrograms.ungroupRoutineExerciseSuperset,

      updateUserPreferences: workoutsAndPrograms.updateUserPreferences,
      resetDefaultProgramsAndRoutines: workoutsAndPrograms.resetDefaultProgramsAndRoutines,

      addLog: logs.addLog,
      deleteLog: logs.deleteLog,
      resetLogs: logs.resetLogs,
      updateCycleStart: logs.updateCycleStart,

      logBodyWeight: logs.logBodyWeight,
      deleteBodyWeight: logs.deleteBodyWeight,

      commitFitnessSnapshot: data.commitFitnessSnapshot,
      pushAutoBackup: backups.pushAutoBackup,
      getAutoBackups: backups.getAutoBackups,
      clearAutoBackups: backups.clearAutoBackups,
      restoreAutoBackup: backups.restoreAutoBackup,
      createManualBackup: backups.createManualBackup,
      exportBackup: backups.exportBackup,
      exportHistoryCsv: backups.exportHistoryCsv,
      validateBackupImport: backups.validateBackupImport,
      importBackup: backups.importBackup,
      retryPendingCloudSync: backups.retryPendingCloudSync,
      isBackupsLoading: backups.isBackupsLoading,
      hasPendingCloudSync: resolvedHasPendingCloudSync,
      pendingCloudSyncError: resolvedPendingCloudSyncError,
    }),
    [
      resolvedUser,
      sync.loading,
      resolvedSyncStatus,
      resolvedSyncError,
      sync.authError,
      sync.login,
      sync.logout,
      sync.retrySync,
      sync.accountResetStatus,
      sync.accountResetError,
      sync.retryAccountReset,
      data.exerciseDefinitions,
      data.programs,
      data.routines,
      activeProgram,
      data.logs,
      data.appState,
      data.migrationWarnings,
      data.dismissMigrationWarnings,
      data.databaseLifecycleState,
      data.retryStorageCommit,
      data.commitFitnessSnapshot,
      exercises.addExerciseDefinition,
      exercises.updateExerciseDefinition,
      exercises.archiveExerciseDefinition,
      exercises.unarchiveExerciseDefinition,
      exercises.permanentlyDeleteUnusedExerciseDefinition,
      workoutsAndPrograms.createProgram,
      workoutsAndPrograms.updateProgram,
      workoutsAndPrograms.duplicateProgram,
      workoutsAndPrograms.archiveProgram,
      workoutsAndPrograms.restoreProgram,
      workoutsAndPrograms.setActiveProgram,
      workoutsAndPrograms.updateProgramSchedule,
      workoutsAndPrograms.createRoutine,
      workoutsAndPrograms.setRoutines,
      workoutsAndPrograms.updateRoutine,
      workoutsAndPrograms.duplicateRoutine,
      workoutsAndPrograms.archiveRoutine,
      workoutsAndPrograms.restoreRoutine,
      workoutsAndPrograms.reorderRoutines,
      workoutsAndPrograms.assignExerciseToRoutine,
      workoutsAndPrograms.removeExerciseFromRoutine,
      workoutsAndPrograms.reorderRoutineExercises,
      workoutsAndPrograms.updateRoutineExercise,
      workoutsAndPrograms.groupRoutineExercisesSuperset,
      workoutsAndPrograms.ungroupRoutineExerciseSuperset,
      workoutsAndPrograms.updateUserPreferences,
      workoutsAndPrograms.resetDefaultProgramsAndRoutines,
      logs.addLog,
      logs.deleteLog,
      logs.resetLogs,
      logs.updateCycleStart,
      logs.logBodyWeight,
      logs.deleteBodyWeight,
      backups.pushAutoBackup,
      backups.getAutoBackups,
      backups.clearAutoBackups,
      backups.restoreAutoBackup,
      backups.createManualBackup,
      backups.exportBackup,
      backups.exportHistoryCsv,
      backups.validateBackupImport,
      backups.importBackup,
      backups.retryPendingCloudSync,
      backups.isBackupsLoading,
      resolvedHasPendingCloudSync,
      resolvedPendingCloudSyncError,
    ]
  );

  return (
    <FitnessContext.Provider value={value}>
      <FitnessDerivedProvider>
        {children}
      </FitnessDerivedProvider>
    </FitnessContext.Provider>
  );
};

export const FitnessProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  return (
    <ActiveSessionProvider>
      <FitnessProviderInner>
        {children}
      </FitnessProviderInner>
    </ActiveSessionProvider>
  );
};

export const useFitness = () => {
  const context = useContext(FitnessContext);
  if (!context) {
    throw new Error('useFitness must be used within a FitnessProvider');
  }
  return context;
};
