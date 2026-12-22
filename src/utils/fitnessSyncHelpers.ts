import { db, doc, writeBatch, collection, getDocs } from '../lib/firebase';
import {
  ExerciseDefinition,
  Routine,
  SessionLog,
  TrainingProgram,
} from '../types/fitness';

export {
  TombstoneStorageError,
  hasTombstonePersistenceFailure,
  getTombstonePersistenceError,
  getEffectivePendingTombstones,
  readDeletedIdsTracker,
  getDeletedIdsTracker,
  saveDeletedIdsTracker,
  trackDeletedId,
  trackDeletedWeightDate,
  removeDeletedId,
  removeDeletedWeightDate,
  flushPendingInMemoryTombstones,
  clearDeletedIdsTracker,
  _resetInMemoryTombstoneGuardsForTests,
  filterTombstonesExcludingSnapshot,
  reconcileTombstonesWithRestoredSnapshot,
} from './sync/tombstones';
export type {
  DeletedIdsTracker,
  TombstoneEntityType,
  TombstoneErrorReason,
  DeletedIdsTrackerReadResult,
  TombstoneSaveResult,
  TrackTombstoneResult,
  SnapshotTombstoneFilterInput,
} from './sync/tombstones';

export {
  areLogsEqual,
  resolveLocalCloudRecord,
  mergeDefinitions,
  mergePrograms,
  mergeRoutines,
  mergeLogs,
  mergeAppState,
} from './sync/mergeAndReconcile';
export type {
  ConflictWinner,
  ResolveRecordResult,
  MergeAppStateResult,
} from './sync/mergeAndReconcile';

// Chunked batch operations helper to prevent Firestore 500-operation limits
export async function commitBatchOperations<T>(
  items: T[],
  op: (batch: ReturnType<typeof writeBatch>, item: T) => void,
  chunkSize = 400
): Promise<void> {
  if (items.length === 0) return;
  for (let i = 0; i < items.length; i += chunkSize) {
    const chunk = items.slice(i, i + chunkSize);
    const batch = writeBatch(db);
    chunk.forEach((item) => op(batch, item));
    await batch.commit();
  }
}

function stripUndefinedPlain(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => stripUndefinedPlain(item));
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (v !== undefined) {
      out[k] = stripUndefinedPlain(v);
    }
  }
  return out;
}

export const syncCloudDataWithRestored = async (
  uid: string,
  restoredDefs: ExerciseDefinition[],
  restoredPrograms: TrainingProgram[],
  restoredRoutines: Routine[],
  restoredLogs: Record<string, SessionLog>
) => {
  // Staged, failure-safe cloud restore:
  // STEP 1: Upload all restored definitions, programs, routines, and logs FIRST.
  const defsColRef = collection(db, 'users', uid, 'exerciseDefinitions');
  await commitBatchOperations<ExerciseDefinition>(restoredDefs, (batch, d) => {
    batch.set(doc(defsColRef, d.id), stripUndefinedPlain(d) as ExerciseDefinition);
  });

  const programsColRef = collection(db, 'users', uid, 'programs');
  await commitBatchOperations<TrainingProgram>(restoredPrograms, (batch, p) => {
    batch.set(doc(programsColRef, p.id), stripUndefinedPlain(p) as TrainingProgram);
  });

  const routinesColRef = collection(db, 'users', uid, 'routines');
  await commitBatchOperations<Routine>(restoredRoutines, (batch, r) => {
    batch.set(doc(routinesColRef, r.id), stripUndefinedPlain(r) as Routine);
  });

  const logsColRef = collection(db, 'users', uid, 'logs');
  const logEntries = Object.entries(restoredLogs);
  await commitBatchOperations<[string, SessionLog]>(logEntries, (batch, [id, log]) => {
    batch.set(doc(logsColRef, id), stripUndefinedPlain(log) as SessionLog);
  });

  // STEP 2: Purge orphaned cloud documents ONLY after canonical uploads succeed
  const cloudDefsSnap = await getDocs(defsColRef);
  const restoredDefIds = new Set(restoredDefs.map((d) => d.id));
  const orphanedDefDocs = cloudDefsSnap.docs.filter((d) => !restoredDefIds.has(d.id));
  if (orphanedDefDocs.length > 0) {
    await commitBatchOperations(orphanedDefDocs, (batch, docSnap) => {
      batch.delete(docSnap.ref);
    });
  }

  const cloudProgramsSnap = await getDocs(programsColRef);
  const restoredProgramIds = new Set(restoredPrograms.map((p) => p.id));
  const orphanedProgramDocs = cloudProgramsSnap.docs.filter((d) => !restoredProgramIds.has(d.id));
  if (orphanedProgramDocs.length > 0) {
    await commitBatchOperations(orphanedProgramDocs, (batch, docSnap) => {
      batch.delete(docSnap.ref);
    });
  }

  const cloudRoutinesSnap = await getDocs(routinesColRef);
  const restoredRoutineIds = new Set(restoredRoutines.map((r) => r.id));
  const orphanedRoutineDocs = cloudRoutinesSnap.docs.filter((d) => !restoredRoutineIds.has(d.id));
  if (orphanedRoutineDocs.length > 0) {
    await commitBatchOperations(orphanedRoutineDocs, (batch, docSnap) => {
      batch.delete(docSnap.ref);
    });
  }

  const cloudLogsSnap = await getDocs(logsColRef);
  const restoredLogIds = new Set(Object.keys(restoredLogs));
  const orphanedLogDocs = cloudLogsSnap.docs.filter((d) => !restoredLogIds.has(d.id));
  if (orphanedLogDocs.length > 0) {
    await commitBatchOperations(orphanedLogDocs, (batch, docSnap) => {
      batch.delete(docSnap.ref);
    });
  }

  // Clean up legacy workouts collection only after canonical collections are confirmed persisted
  const legacyWorkoutsColRef = collection(db, 'users', uid, 'workouts');
  const legacyWorkoutsSnap = await getDocs(legacyWorkoutsColRef);
  if (legacyWorkoutsSnap.docs.length > 0) {
    await commitBatchOperations(legacyWorkoutsSnap.docs, (batch, docSnap) => {
      batch.delete(docSnap.ref);
    });
  }
};
