import { MutableRefObject } from 'react';
import { deleteField } from '../../lib/firebase';
import { AppState, ExerciseDefinition, Routine, SessionLog, TrainingProgram } from '../../types/fitness';
import { FitnessDatabaseSnapshot, CommitFitnessSnapshotOptions } from '../useFitnessData';
import { migrateV2ToV3 } from '../../utils/fitnessMigration';
import {
  readDeletedIdsTracker,
  flushPendingInMemoryTombstones,
  hasTombstonePersistenceFailure,
  getTombstonePersistenceError,
  removeDeletedId,
  removeDeletedWeightDate,
  filterTombstonesExcludingSnapshot,
  mergeDefinitions,
  mergePrograms,
  mergeRoutines,
  mergeLogs,
  mergeAppState,
} from '../../utils/fitnessSyncHelpers';
import { getPendingCloudReconciliationFromDb, PendingCloudReconciliation } from '../../utils/fitnessBackupDb';
import {
  getExerciseDefinitions,
  getPrograms,
  getRoutines,
  getLegacyWorkouts,
  getLogs,
  getAppState,
  saveExerciseDefinitionsBatch,
  saveProgramsBatch,
  saveRoutinesBatch,
  saveLogsBatch,
  saveAppState,
  deleteBodyWeightFields,
  deleteExerciseDefinition,
  deleteProgram,
  deleteRoutine,
  deleteLegacyWorkout,
  deleteLegacyWorkoutsBatch,
  deleteLog,
} from '../../services/fitnessFirestore';

export interface RunBackgroundSyncParams {
  uid: string;
  currentGen: number;
  isStale: () => boolean;
  resetFencedRef: MutableRefObject<boolean>;
  pendingReconciliationRef: MutableRefObject<{ uid: string; generation: number; record: PendingCloudReconciliation } | null>;
  hasPendingReconciliationForUidRef: MutableRefObject<((uid: string) => boolean) | undefined>;
  exerciseDefsRef: MutableRefObject<ExerciseDefinition[]>;
  programsRef: MutableRefObject<TrainingProgram[]>;
  routinesRef: MutableRefObject<Routine[]>;
  logsRef: MutableRefObject<Record<string, SessionLog>>;
  appStateRef: MutableRefObject<AppState>;
  commitFitnessSnapshot: (
    partialSnapshot: Partial<FitnessDatabaseSnapshot>,
    options?: CommitFitnessSnapshotOptions
  ) => { success: boolean; snapshot: FitnessDatabaseSnapshot };
  setDomainSyncOverride: (override: { status: 'failed' | 'offline'; error: string | null } | null) => void;
}

/**
 * Executes one deterministic background cloud synchronization cycle:
 * tombstone flush & purge -> cloud download -> legacy v2 upgrade -> deterministic merge ->
 * cloud upload -> canonical local snapshot commit -> safe legacy cleanup.
 */
export async function runBackgroundSync({
  uid,
  currentGen,
  isStale,
  resetFencedRef,
  pendingReconciliationRef,
  hasPendingReconciliationForUidRef,
  exerciseDefsRef,
  programsRef,
  routinesRef,
  logsRef,
  appStateRef,
  commitFitnessSnapshot,
  setDomainSyncOverride,
}: RunBackgroundSyncParams): Promise<void> {
  let pendingReconciliation: PendingCloudReconciliation | null = null;
  try {
    const readRecord = await getPendingCloudReconciliationFromDb(uid);
    pendingReconciliation = readRecord && readRecord.uid === uid ? readRecord : null;
  } catch (pendingReadErr: any) {
    const cached = pendingReconciliationRef.current;
    if (cached && cached.uid === uid && cached.generation === currentGen && !resetFencedRef.current) {
      pendingReconciliation = cached.record;
    } else {
      const abortMsg = `Aborted background sync before tombstone purge: pending cloud reconciliation read failed (${pendingReadErr?.message || String(pendingReadErr)})`;
      setDomainSyncOverride({ status: 'failed', error: abortMsg });
      throw new Error(abortMsg);
    }
  }
  if (isStale()) return;
  pendingReconciliationRef.current = pendingReconciliation
    ? { uid, generation: currentGen, record: pendingReconciliation }
    : null;

  // 0. Flush and purge tombstones safely before syncing
  const flushBeforeSync = flushPendingInMemoryTombstones(uid);
  if (!flushBeforeSync.success) {
    const abortMsg = `Aborted background sync: failed to persist pending deletion tombstones (${flushBeforeSync.error || 'storage unavailable'}).`;
    setDomainSyncOverride({ status: 'failed', error: abortMsg });
    throw new Error(abortMsg);
  }
  const rawTrackerRead = readDeletedIdsTracker(uid);
  if (!rawTrackerRead.ok) {
    const abortMsg = `Aborted background sync: deletion tombstone state is unavailable or corrupt (${rawTrackerRead.error}).`;
    setDomainSyncOverride({ status: 'failed', error: abortMsg });
    throw new Error(abortMsg);
  }
  if (hasTombstonePersistenceFailure(uid)) {
    const abortMsg = getTombstonePersistenceError(uid) || 'Aborted background sync: unresolved tombstone persistence failure.';
    setDomainSyncOverride({ status: 'failed', error: abortMsg });
    throw new Error(abortMsg);
  }

  const deletedTracker = filterTombstonesExcludingSnapshot(
    rawTrackerRead.tracker,
    pendingReconciliation?.snapshot
  );
  const purgedDefs = new Set<string>();
  const purgedPrograms = new Set<string>();
  const purgedRoutines = new Set<string>();
  const purgedWorkouts = new Set<string>();
  const purgedLogs = new Set<string>();

  for (const defId of [...deletedTracker.defs]) {
    if (isStale()) return;
    try {
      await deleteExerciseDefinition(uid, defId);
      purgedDefs.add(defId);
      removeDeletedId('defs', defId, uid);
    } catch (e) {
      console.warn(`Cloud deletion failed for def ${defId}, retaining in retry queue:`, e);
    }
  }
  for (const progId of [...deletedTracker.programs]) {
    if (isStale()) return;
    try {
      await deleteProgram(uid, progId);
      purgedPrograms.add(progId);
      removeDeletedId('programs', progId, uid);
    } catch (e) {
      console.warn(`Cloud deletion failed for program ${progId}, retaining in retry queue:`, e);
    }
  }
  for (const routineId of [...deletedTracker.routines]) {
    if (isStale()) return;
    try {
      await deleteRoutine(uid, routineId);
      purgedRoutines.add(routineId);
      removeDeletedId('routines', routineId, uid);
    } catch (e) {
      console.warn(`Cloud deletion failed for routine ${routineId}, retaining in retry queue:`, e);
    }
  }
  for (const woId of [...deletedTracker.workouts]) {
    if (isStale()) return;
    try {
      await deleteLegacyWorkout(uid, woId);
      purgedWorkouts.add(woId);
      removeDeletedId('workouts', woId, uid);
    } catch (e) {
      console.warn(`Cloud deletion failed for legacy workout ${woId}, retaining in retry queue:`, e);
    }
  }
  for (const logId of [...deletedTracker.logs]) {
    if (isStale()) return;
    try {
      await deleteLog(uid, logId);
      purgedLogs.add(logId);
      removeDeletedId('logs', logId, uid);
    } catch (e) {
      console.warn(`Cloud deletion failed for log ${logId}, retaining in retry queue:`, e);
    }
  }

  if (isStale()) return;

  // Parallel download (including compatibility check on legacy /workouts sub-collection)
  const [rawCloudDefs, rawCloudPrograms, rawCloudRoutines, rawCloudLegacyWorkouts, rawCloudLogs, rawCloudState] =
    await Promise.all([
      getExerciseDefinitions(uid),
      getPrograms(uid),
      getRoutines(uid),
      getLegacyWorkouts(uid).catch(() => []),
      getLogs(uid),
      getAppState(uid),
    ]);

  if (isStale()) return;

  try {
    const refreshed = await getPendingCloudReconciliationFromDb(uid);
    pendingReconciliation = refreshed && refreshed.uid === uid ? refreshed : null;
  } catch {}
  if (isStale()) return;
  pendingReconciliationRef.current = pendingReconciliation
    ? { uid, generation: currentGen, record: pendingReconciliation }
    : null;

  if (pendingReconciliation || hasPendingReconciliationForUidRef.current?.(uid)) {
    return;
  }

  const refreshedTrackerRead = readDeletedIdsTracker(uid);
  if (!refreshedTrackerRead.ok || hasTombstonePersistenceFailure(uid)) {
    const abortMsg =
      (!refreshedTrackerRead.ok ? refreshedTrackerRead.error : null) ||
      getTombstonePersistenceError(uid) ||
      'Aborted cloud reconciliation: tombstone tracker became unreadable or invalid.';
    setDomainSyncOverride({ status: 'failed', error: abortMsg });
    throw new Error(abortMsg);
  }

  const baseActiveTracker = filterTombstonesExcludingSnapshot(
    refreshedTrackerRead.tracker,
    pendingReconciliation?.snapshot
  );
  const activeTracker = {
    defs: Array.from(new Set([...baseActiveTracker.defs, ...purgedDefs])),
    programs: Array.from(new Set([...baseActiveTracker.programs, ...purgedPrograms])),
    routines: Array.from(new Set([...baseActiveTracker.routines, ...purgedRoutines])),
    workouts: Array.from(new Set([...baseActiveTracker.workouts, ...purgedWorkouts])),
    logs: Array.from(new Set([...baseActiveTracker.logs, ...purgedLogs])),
    weightDates: baseActiveTracker.weightDates || {},
  };

  let effectiveCloudDefs = rawCloudDefs.filter((d) => !activeTracker.defs.includes(d.id));
  let effectiveCloudPrograms = rawCloudPrograms.filter((p) => !activeTracker.programs.includes(p.id));
  let effectiveCloudRoutines = rawCloudRoutines.filter((r) => !activeTracker.routines.includes(r.id));
  let effectiveCloudState = rawCloudState;
  let effectiveCloudLogsMap: Record<string, SessionLog> = {};
  Object.entries(rawCloudLogs || {}).forEach(([id, l]) => {
    if (!activeTracker.logs.includes(id)) {
      effectiveCloudLogsMap[id] = l as SessionLog;
    }
  });

  // Legacy v2 cloud migration check (idempotent, never destroys legacy workouts before canonical persistence is confirmed)
  const legacyCloudWorkoutsToCleanup: string[] = [];
  let migratedLegacyFromCloud = false;

  if (rawCloudLegacyWorkouts.length > 0) {
    const canonicalRoutineIdSet = new Set([
      ...rawCloudRoutines.map((r) => r.id),
      ...activeTracker.routines,
      ...activeTracker.workouts,
    ]);
    const unmigratedWorkouts = rawCloudLegacyWorkouts.filter((w) => !canonicalRoutineIdSet.has(w.id));

    if (rawCloudPrograms.length === 0 && rawCloudRoutines.length === 0 && unmigratedWorkouts.length > 0) {
      // Account has not yet migrated on cloud: convert full v2 cloud dataset deterministically
      const migrated = migrateV2ToV3({
        defs: effectiveCloudDefs,
        workouts: unmigratedWorkouts,
        logs: effectiveCloudLogsMap,
        appState: effectiveCloudState,
      });
      effectiveCloudDefs = migrated.defs;
      effectiveCloudPrograms = migrated.programs;
      effectiveCloudRoutines = migrated.routines;
      effectiveCloudLogsMap = migrated.logs;
      effectiveCloudState = migrated.appState;
      migratedLegacyFromCloud = true;
    } else if (unmigratedWorkouts.length > 0) {
      // Partial coexistence: upgrade any unmigrated legacy workouts into canonical routines without creating a second default program
      const partialMigrated = migrateV2ToV3({
        defs: effectiveCloudDefs,
        workouts: unmigratedWorkouts,
        logs: effectiveCloudLogsMap,
        appState: effectiveCloudState,
      });
      effectiveCloudRoutines = [...effectiveCloudRoutines, ...partialMigrated.routines];
      migratedLegacyFromCloud = true;
    }

    // Only eligible for cleanup AFTER canonical programs/routines writes succeed
    rawCloudLegacyWorkouts.forEach((w) => legacyCloudWorkoutsToCleanup.push(w.id));
  }

  // 1. Deterministic App State Sync
  const {
    merged: mergedState,
    needsUpload: stateNeedsUpload,
    deletedWeightDatesToSync,
    deletedWeightTimestamps,
    clearedCloudWeightMarkers,
    clearedWeightTombstones,
  } = mergeAppState(appStateRef.current, effectiveCloudState, activeTracker.weightDates);

  if (stateNeedsUpload || migratedLegacyFromCloud || clearedCloudWeightMarkers.length > 0) {
    if (isStale()) return;
    if (clearedCloudWeightMarkers.length > 0) {
      const deletedWeightMarkersPatch: Record<string, number | ReturnType<typeof deleteField>> = {
        ...(stateNeedsUpload || migratedLegacyFromCloud ? mergedState.deletedWeightDates || {} : {}),
      };
      clearedCloudWeightMarkers.forEach((date) => {
        deletedWeightMarkersPatch[date] = deleteField();
      });
      const appStateUploadPayload =
        stateNeedsUpload || migratedLegacyFromCloud
          ? { ...mergedState, deletedWeightDates: deletedWeightMarkersPatch }
          : {
              updatedAt: mergedState.updatedAt || Date.now(),
              deletedWeightDates: deletedWeightMarkersPatch,
            };
      await saveAppState(uid, appStateUploadPayload, true);
    } else {
      await saveAppState(uid, mergedState, true);
    }
  }
  if (deletedWeightDatesToSync.length > 0) {
    if (isStale()) return;
    await deleteBodyWeightFields(
      uid,
      deletedWeightDatesToSync,
      mergedState.updatedAt || Date.now(),
      deletedWeightTimestamps
    );
    deletedWeightDatesToSync.forEach((date) => {
      removeDeletedWeightDate(date, uid);
    });
  }
  if (clearedWeightTombstones.length > 0) {
    clearedWeightTombstones.forEach((date) => {
      removeDeletedWeightDate(date, uid);
    });
  }

  // 2. Deterministic Defs Sync
  const { merged: mergedDefs, toUpload: defsToUpload } = mergeDefinitions(
    exerciseDefsRef.current,
    effectiveCloudDefs,
    activeTracker.defs
  );
  if (defsToUpload.length > 0) {
    if (isStale()) return;
    await saveExerciseDefinitionsBatch(uid, defsToUpload);
  }

  // 3. Deterministic Programs Sync
  const { merged: mergedPrograms, toUpload: programsToUpload } = mergePrograms(
    programsRef.current,
    effectiveCloudPrograms,
    activeTracker.programs
  );
  const cloudProgramsToPersist = migratedLegacyFromCloud
    ? Array.from(new Map([...effectiveCloudPrograms, ...programsToUpload].map((p) => [p.id, p])).values())
    : programsToUpload;
  if (cloudProgramsToPersist.length > 0) {
    if (isStale()) return;
    await saveProgramsBatch(uid, cloudProgramsToPersist);
  }

  // 4. Deterministic Routines Sync
  const { merged: mergedRoutines, toUpload: routinesToUpload } = mergeRoutines(
    routinesRef.current,
    effectiveCloudRoutines,
    activeTracker.routines
  );
  const cloudRoutinesToPersist = migratedLegacyFromCloud
    ? Array.from(new Map([...effectiveCloudRoutines, ...routinesToUpload].map((r) => [r.id, r])).values())
    : routinesToUpload;
  if (cloudRoutinesToPersist.length > 0) {
    if (isStale()) return;
    await saveRoutinesBatch(uid, cloudRoutinesToPersist);
  }

  // 5. Deterministic Logs Sync
  const { merged: mergedLogs, toUpload: logsToUpload } = mergeLogs(
    logsRef.current,
    effectiveCloudLogsMap,
    activeTracker.logs
  );
  if (Object.keys(logsToUpload).length > 0) {
    if (isStale()) return;
    await saveLogsBatch(uid, logsToUpload);
  }

  if (isStale()) return;

  // Commit canonical local snapshot BEFORE deleting any legacy cloud workouts
  const commitResult = commitFitnessSnapshot(
    {
      appState: mergedState,
      exerciseDefinitions: mergedDefs,
      programs: mergedPrograms,
      routines: mergedRoutines,
      logs: mergedLogs,
    },
    pendingReconciliation ? { preserveResetOrigin: true } : undefined
  );
  if (!commitResult || commitResult.success !== true) {
    const commitErrMsg = 'Local snapshot commit returned unsuccessful result during background sync.';
    setDomainSyncOverride({ status: 'failed', error: commitErrMsg });
    throw new Error(commitErrMsg);
  }

  // 6. Clean up legacy /workouts documents ONLY after canonical programs & routines are persisted locally and in cloud
  if (legacyCloudWorkoutsToCleanup.length > 0 && mergedRoutines.length >= 0 && mergedPrograms.length >= 0) {
    try {
      await deleteLegacyWorkoutsBatch(uid, legacyCloudWorkoutsToCleanup);
    } catch (cleanupErr) {
      console.warn('Non-fatal error cleaning up migrated legacy cloud workouts:', cleanupErr);
    }
  }
}
