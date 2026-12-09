import React, { useState, useRef, useEffect, useCallback, useReducer } from 'react';
import {
  TrainingProgram,
  Routine,
  SessionLog,
  AppState,
  ExerciseDefinition,
  CURRENT_SCHEMA_VERSION,
} from '../types/fitness';
import { loadInitialFitnessData, readCanonicalSnapshotEnvelope } from '../utils/fitnessMigration';
import { databaseTransition } from '../state/persistence/databaseMachine';
import { safeGetItem, safeRemoveItem, safeSetItem } from '../lib/safeStorage';

export interface FitnessDatabaseSnapshot {
  exerciseDefinitions: ExerciseDefinition[];
  programs: TrainingProgram[];
  routines: Routine[];
  logs: Record<string, SessionLog>;
  appState: AppState;
}

export interface VersionedFitnessSnapshot {
  schemaVersion: number;
  timestamp: number;
  data: FitnessDatabaseSnapshot;
  lastReconciliationOperationId?: string | null;
  resetOrigin?: boolean;
}

export interface PersistFitnessDatabaseOptions {
  lastReconciliationOperationId?: string | null;
  resetOrigin?: boolean;
}

export interface CommitFitnessSnapshotOptions {
  reconciliationOperationId?: string | null;
  resetOrigin?: boolean;
  preserveResetOrigin?: boolean;
}

/**
 * Unified persistence function writing a single versioned schema-v3 snapshot payload
 * with staged commit protection against interrupted writes or quota exhaustion.
 */
export function persistFitnessDatabase(
  snapshot: FitnessDatabaseSnapshot,
  options?: PersistFitnessDatabaseOptions
): { success: boolean; error?: string } {
  const versionedPayload: VersionedFitnessSnapshot = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    timestamp: Date.now(),
    data: snapshot,
  };
  if (options && 'lastReconciliationOperationId' in options) {
    versionedPayload.lastReconciliationOperationId = options.lastReconciliationOperationId ?? null;
  }
  if (options && options.resetOrigin !== undefined) {
    versionedPayload.resetOrigin = options.resetOrigin;
  }

  const serialized = JSON.stringify(versionedPayload);

  // 1. Stage the write first
  const stagingWrite = safeSetItem('gl_snapshot_staging', serialized);
  if (!stagingWrite.ok) {
    const errorMsg = `Staging write failure: ${stagingWrite.error.message}`;
    console.warn(errorMsg);
    throw new Error(errorMsg);
  }

  // 2. Commit the canonical snapshot atomically
  const canonicalWrite = safeSetItem('gl_database_snapshot', serialized);
  if (!canonicalWrite.ok) {
    const errorMsg = `Canonical snapshot write failure: ${canonicalWrite.error.message}`;
    console.warn(errorMsg, '; preserving staging copy for recovery');
    throw new Error(errorMsg);
  }

  // 3. Verify canonical write succeeded before removing staging
  const readBackRes = safeGetItem('gl_database_snapshot');
  if (!readBackRes.ok) {
    const errorMsg = `Read-back verification failed: ${readBackRes.error.message}`;
    console.warn(errorMsg);
    throw new Error(errorMsg);
  }
  if (readBackRes.value !== serialized) {
    const errorMsg = 'Read-back verification failed: written snapshot does not match serialized payload';
    console.warn(errorMsg);
    throw new Error(errorMsg);
  }

  safeRemoveItem('gl_snapshot_staging');

  // 4. Best-effort mirror to lightweight discrete keys (without duplicating full logs history)
  safeSetItem('gl_exercise_definitions', JSON.stringify(snapshot.exerciseDefinitions));
  safeSetItem('gl_programs', JSON.stringify(snapshot.programs));
  safeSetItem('gl_routines', JSON.stringify(snapshot.routines));
  safeSetItem('gl_state', JSON.stringify(snapshot.appState));
  safeSetItem('gl_schema_version', String(CURRENT_SCHEMA_VERSION));
  safeRemoveItem('gl_workouts');
  safeRemoveItem('gl_logs');

  return { success: true };
}

export function useFitnessData() {
  const [initialBoot] = useState(() => {
    const data = loadInitialFitnessData();
    const env = readCanonicalSnapshotEnvelope();
    return {
      data,
      lastReconciliationOperationId: env.status === 'ok' ? env.lastReconciliationOperationId : null,
      resetOrigin: env.status === 'ok' ? env.resetOrigin : false,
    };
  });
  const initialData = initialBoot.data;

  const [exerciseDefinitions, setExerciseDefinitionsState] = useState<ExerciseDefinition[]>(initialData.defs);
  const [programs, setProgramsState] = useState<TrainingProgram[]>(initialData.programs);
  const [routines, setRoutinesState] = useState<Routine[]>(initialData.routines);
  const [logs, setLogsState] = useState<Record<string, SessionLog>>(initialData.logs);
  const [appState, setAppStateState] = useState<AppState>(initialData.appState);
  const [migrationWarnings, setMigrationWarnings] = useState<string[]>(initialData.migrationWarnings ?? []);

  // Synchronous refs for async & subscription operations
  const exerciseDefsRef = useRef<ExerciseDefinition[]>(exerciseDefinitions);
  const programsRef = useRef<TrainingProgram[]>(programs);
  const routinesRef = useRef<Routine[]>(routines);
  const logsRef = useRef<Record<string, SessionLog>>(logs);
  const appStateRef = useRef<AppState>(appState);

  const setExerciseDefinitions = useCallback((action: React.SetStateAction<ExerciseDefinition[]>) => {
    setExerciseDefinitionsState((prev) => {
      const next = typeof action === 'function' ? (action as (p: ExerciseDefinition[]) => ExerciseDefinition[])(prev) : action;
      exerciseDefsRef.current = next;
      return next;
    });
  }, []);

  const setPrograms = useCallback((action: React.SetStateAction<TrainingProgram[]>) => {
    setProgramsState((prev) => {
      const next = typeof action === 'function' ? (action as (p: TrainingProgram[]) => TrainingProgram[])(prev) : action;
      programsRef.current = next;
      return next;
    });
  }, []);

  const setRoutines = useCallback((action: React.SetStateAction<Routine[]>) => {
    setRoutinesState((prev) => {
      const next = typeof action === 'function' ? (action as (p: Routine[]) => Routine[])(prev) : action;
      routinesRef.current = next;
      return next;
    });
  }, []);

  const setLogs = useCallback((action: React.SetStateAction<Record<string, SessionLog>>) => {
    setLogsState((prev) => {
      const next = typeof action === 'function' ? (action as (p: Record<string, SessionLog>) => Record<string, SessionLog>)(prev) : action;
      logsRef.current = next;
      return next;
    });
  }, []);

  const setAppState = useCallback((action: React.SetStateAction<AppState>) => {
    setAppStateState((prev) => {
      const next = typeof action === 'function' ? (action as (p: AppState) => AppState)(prev) : action;
      appStateRef.current = next;
      return next;
    });
  }, []);

  const [databaseLifecycleState, dispatchDb] = useReducer(databaseTransition, { phase: 'ready' });
  const lastCommittedSnapshotRef = useRef<FitnessDatabaseSnapshot | null>(null);
  const lastReconciliationOperationIdRef = useRef<string | null>(initialBoot.lastReconciliationOperationId);
  const resetOriginRef = useRef<boolean>(initialBoot.resetOrigin);

  const applyFitnessDatabaseSnapshot = useCallback((snapshot: FitnessDatabaseSnapshot) => {
    exerciseDefsRef.current = snapshot.exerciseDefinitions;
    programsRef.current = snapshot.programs;
    routinesRef.current = snapshot.routines;
    logsRef.current = snapshot.logs;
    appStateRef.current = snapshot.appState;

    setExerciseDefinitionsState(snapshot.exerciseDefinitions);
    setProgramsState(snapshot.programs);
    setRoutinesState(snapshot.routines);
    setLogsState(snapshot.logs);
    setAppStateState(snapshot.appState);
  }, []);

  const resetToDefaultData = useCallback((): FitnessDatabaseSnapshot => {
    const removals = [
      safeRemoveItem('gl_database_snapshot'),
      safeRemoveItem('gl_snapshot_staging'),
      safeRemoveItem('gl_exercise_definitions'),
      safeRemoveItem('gl_programs'),
      safeRemoveItem('gl_routines'),
      safeRemoveItem('gl_workouts'),
      safeRemoveItem('gl_logs'),
      safeRemoveItem('gl_state'),
    ];
    const failedRemoval = removals.find((r) => !r.ok);
    if (failedRemoval && !failedRemoval.ok) {
      throw failedRemoval.error;
    }

    lastCommittedSnapshotRef.current = null;
    lastReconciliationOperationIdRef.current = null;
    resetOriginRef.current = true;
    const fresh = loadInitialFitnessData();
    const snapshot: FitnessDatabaseSnapshot = {
      exerciseDefinitions: fresh.defs,
      programs: fresh.programs,
      routines: fresh.routines,
      logs: fresh.logs,
      appState: fresh.appState,
    };
    try {
      persistFitnessDatabase(snapshot, {
        lastReconciliationOperationId: null,
        resetOrigin: true,
      });
      lastCommittedSnapshotRef.current = snapshot;
    } catch {
      // Best-effort marker write; loadInitialFitnessData already seeded defaults
    }
    setMigrationWarnings(fresh.migrationWarnings ?? []);
    dispatchDb({ type: 'RESET' });
    applyFitnessDatabaseSnapshot(snapshot);
    return snapshot;
  }, [applyFitnessDatabaseSnapshot]);

  const commitFitnessSnapshot = useCallback((
    partialSnapshot: Partial<FitnessDatabaseSnapshot>,
    options?: CommitFitnessSnapshotOptions
  ): { success: boolean; snapshot: FitnessDatabaseSnapshot } => {
    const nextSnapshot: FitnessDatabaseSnapshot = {
      exerciseDefinitions: partialSnapshot.exerciseDefinitions ?? exerciseDefsRef.current,
      programs: partialSnapshot.programs ?? programsRef.current,
      routines: partialSnapshot.routines ?? routinesRef.current,
      logs: partialSnapshot.logs ?? logsRef.current,
      appState: partialSnapshot.appState ?? appStateRef.current,
    };

    const nextReconciliationOpId =
      options && 'reconciliationOperationId' in options
        ? (options.reconciliationOperationId ?? null)
        : lastReconciliationOperationIdRef.current;
    const nextResetOrigin =
      options?.resetOrigin !== undefined
        ? options.resetOrigin
        : options?.preserveResetOrigin
          ? resetOriginRef.current
          : false;

    dispatchDb({ type: 'WRITE_STARTED' });
    try {
      persistFitnessDatabase(nextSnapshot, {
        lastReconciliationOperationId: nextReconciliationOpId,
        resetOrigin: nextResetOrigin,
      });
      lastCommittedSnapshotRef.current = nextSnapshot;
      lastReconciliationOperationIdRef.current = nextReconciliationOpId;
      resetOriginRef.current = nextResetOrigin;
      dispatchDb({ type: 'WRITE_COMMITTED' });
    } catch (err: any) {
      dispatchDb({ type: 'WRITE_FAILED', error: err?.message || String(err) });
      throw err;
    }

    exerciseDefsRef.current = nextSnapshot.exerciseDefinitions;
    programsRef.current = nextSnapshot.programs;
    routinesRef.current = nextSnapshot.routines;
    logsRef.current = nextSnapshot.logs;
    appStateRef.current = nextSnapshot.appState;

    if (partialSnapshot.exerciseDefinitions !== undefined) setExerciseDefinitionsState(nextSnapshot.exerciseDefinitions);
    if (partialSnapshot.programs !== undefined) setProgramsState(nextSnapshot.programs);
    if (partialSnapshot.routines !== undefined) setRoutinesState(nextSnapshot.routines);
    if (partialSnapshot.logs !== undefined) setLogsState(nextSnapshot.logs);
    if (partialSnapshot.appState !== undefined) setAppStateState(nextSnapshot.appState);

    return { success: true, snapshot: nextSnapshot };
  }, []);

  const retryStorageCommit = useCallback((): { success: boolean; error?: string } => {
    const currentSnapshot: FitnessDatabaseSnapshot = {
      exerciseDefinitions: exerciseDefsRef.current,
      programs: programsRef.current,
      routines: routinesRef.current,
      logs: logsRef.current,
      appState: appStateRef.current,
    };

    dispatchDb({ type: 'RECOVERY_STARTED' });
    try {
      persistFitnessDatabase(currentSnapshot, {
        lastReconciliationOperationId: lastReconciliationOperationIdRef.current,
        resetOrigin: resetOriginRef.current,
      });
      lastCommittedSnapshotRef.current = currentSnapshot;
      dispatchDb({ type: 'RECOVERY_SUCCEEDED' });
      return { success: true };
    } catch (err: any) {
      const errorMsg = err?.message || String(err);
      dispatchDb({ type: 'WRITE_FAILED', error: errorMsg });
      return { success: false, error: errorMsg };
    }
  }, []);

  const isFirstMountRef = useRef(true);
  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      return;
    }
    const lastCommitted = lastCommittedSnapshotRef.current;
    if (
      lastCommitted &&
      lastCommitted.exerciseDefinitions === exerciseDefinitions &&
      lastCommitted.programs === programs &&
      lastCommitted.routines === routines &&
      lastCommitted.logs === logs &&
      lastCommitted.appState === appState
    ) {
      return;
    }

    const currentSnapshot: FitnessDatabaseSnapshot = {
      exerciseDefinitions,
      programs,
      routines,
      logs,
      appState,
    };

    dispatchDb({ type: 'WRITE_STARTED' });
    try {
      persistFitnessDatabase(currentSnapshot, {
        lastReconciliationOperationId: lastReconciliationOperationIdRef.current,
        resetOrigin: false,
      });
      lastCommittedSnapshotRef.current = currentSnapshot;
      resetOriginRef.current = false;
      dispatchDb({ type: 'WRITE_COMMITTED' });
    } catch (err: any) {
      dispatchDb({ type: 'WRITE_FAILED', error: err?.message || String(err) });
    }
  }, [exerciseDefinitions, programs, routines, logs, appState]);

  const dismissMigrationWarnings = useCallback(() => {
    setMigrationWarnings([]);
  }, []);

  return {
    exerciseDefinitions,
    setExerciseDefinitions,
    exerciseDefsRef,

    programs,
    setPrograms,
    programsRef,

    routines,
    setRoutines,
    routinesRef,

    logs,
    setLogs,
    logsRef,

    appState,
    setAppState,
    appStateRef,

    migrationWarnings,
    dismissMigrationWarnings,
    databaseLifecycleState,
    applyFitnessDatabaseSnapshot,
    resetToDefaultData,
    commitFitnessSnapshot,
    retryStorageCommit,
  };
}
