import { db, doc, writeBatch, collection, getDocs } from '../lib/firebase';
import { ExerciseDefinition, Workout, SessionLog, AppState, WeightLogEntry } from '../types/fitness';
import { normalizeWeightEntry } from './fitnessCalculations';
import { safeGetItem, safeRemoveItem, safeSetItem } from '../lib/safeStorage';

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
    chunk.forEach(item => op(batch, item));
    await batch.commit();
  }
}

export interface DeletedIdsTracker {
  defs: string[];
  workouts: string[];
  logs: string[];
  weightDates?: Record<string, number>;
}

export type TombstoneErrorReason = 'read_error' | 'parse_error' | 'corrupt';

export class TombstoneStorageError extends Error {
  public readonly reason: TombstoneErrorReason;
  public readonly key: string;

  constructor(reason: TombstoneErrorReason, message: string, key: string) {
    super(message);
    this.name = 'TombstoneStorageError';
    this.reason = reason;
    this.key = key;
  }
}

export type DeletedIdsTrackerReadResult =
  | { ok: true; status: 'empty' | 'ok'; isEmpty: boolean; tracker: DeletedIdsTracker; error?: undefined }
  | { ok: false; status: TombstoneErrorReason; error: string; isEmpty?: undefined; tracker?: undefined };

export interface TombstoneSaveResult {
  success: boolean;
  error?: string;
}

export interface TrackTombstoneResult {
  success: boolean;
  persisted: boolean;
  error?: string;
}

function getTombstoneScopeKey(uid?: string | null): string {
  if (uid && typeof uid === 'string' && uid.trim()) {
    return uid.trim();
  }
  return '__anon__';
}

function getTombstoneStorageKey(uid?: string | null): string {
  if (uid && typeof uid === 'string' && uid.trim()) {
    return `gl_deleted_ids_${uid.trim()}`;
  }
  return 'gl_deleted_ids_anon';
}

function createEmptyTracker(): DeletedIdsTracker {
  return { defs: [], workouts: [], logs: [], weightDates: {} };
}

function normalizeTracker(tracker: DeletedIdsTracker): DeletedIdsTracker {
  const cleanWeightDates: Record<string, number> = {};
  if (tracker.weightDates && typeof tracker.weightDates === 'object') {
    for (const [date, ts] of Object.entries(tracker.weightDates)) {
      if (typeof date === 'string' && date.trim() && typeof ts === 'number' && Number.isFinite(ts) && ts >= 0) {
        cleanWeightDates[date] = ts;
      }
    }
  }
  return {
    defs: Array.from(new Set((tracker.defs || []).filter(v => typeof v === 'string' && v.length > 0))),
    workouts: Array.from(new Set((tracker.workouts || []).filter(v => typeof v === 'string' && v.length > 0))),
    logs: Array.from(new Set((tracker.logs || []).filter(v => typeof v === 'string' && v.length > 0))),
    weightDates: cleanWeightDates,
  };
}

function isTrackerEmpty(tracker: DeletedIdsTracker): boolean {
  return (
    tracker.defs.length === 0 &&
    tracker.workouts.length === 0 &&
    tracker.logs.length === 0 &&
    Object.keys(tracker.weightDates || {}).length === 0
  );
}

// In-memory guard preventing silent resurrection when tombstone persistence fails within a session.
const inMemoryPendingTombstonesByScope = new Map<string, DeletedIdsTracker>();
const tombstonePersistenceErrorsByScope = new Map<string, string>();

function getOrCreateInMemoryPending(scope: string): DeletedIdsTracker {
  const existing = inMemoryPendingTombstonesByScope.get(scope);
  if (existing) return existing;
  const fresh = createEmptyTracker();
  inMemoryPendingTombstonesByScope.set(scope, fresh);
  return fresh;
}

function mergeTrackers(base: DeletedIdsTracker, overlay?: DeletedIdsTracker): DeletedIdsTracker {
  if (!overlay) return normalizeTracker(base);
  const weightDates: Record<string, number> = { ...(base.weightDates || {}) };
  for (const [date, ts] of Object.entries(overlay.weightDates || {})) {
    const existingTs = weightDates[date] ?? -1;
    if (ts > existingTs) {
      weightDates[date] = ts;
    }
  }
  return normalizeTracker({
    defs: [...(base.defs || []), ...(overlay.defs || [])],
    workouts: [...(base.workouts || []), ...(overlay.workouts || [])],
    logs: [...(base.logs || []), ...(overlay.logs || [])],
    weightDates,
  });
}

export function hasTombstonePersistenceFailure(uid?: string | null): boolean {
  const scope = getTombstoneScopeKey(uid);
  if (tombstonePersistenceErrorsByScope.has(scope)) {
    return true;
  }
  const readRes = readDeletedIdsTracker(uid);
  return !readRes.ok;
}

export function getTombstonePersistenceError(uid?: string | null): string | null {
  const scope = getTombstoneScopeKey(uid);
  const recorded = tombstonePersistenceErrorsByScope.get(scope);
  if (recorded) return recorded;
  const readRes = readDeletedIdsTracker(uid);
  return readRes.ok ? null : readRes.error;
}

export function getEffectivePendingTombstones(uid?: string | null): DeletedIdsTracker | null {
  return inMemoryPendingTombstonesByScope.get(getTombstoneScopeKey(uid)) ?? null;
}

export function readDeletedIdsTracker(uid?: string | null): DeletedIdsTrackerReadResult {
  const key = getTombstoneStorageKey(uid);
  const primaryRead = safeGetItem(key);
  if (!primaryRead.ok) {
    return {
      ok: false,
      status: 'read_error',
      error: primaryRead.error?.message || `Failed to read deletion tombstones from ${key}.`,
    };
  }

  let saved = primaryRead.value;
  if (saved === null && !uid) {
    const fallbackRead = safeGetItem('gl_deleted_ids');
    if (!fallbackRead.ok) {
      return {
        ok: false,
        status: 'read_error',
        error: fallbackRead.error?.message || 'Failed to read legacy deletion tombstones from gl_deleted_ids.',
      };
    }
    saved = fallbackRead.value;
  }

  if (saved === null) {
    const emptyTracker = createEmptyTracker();
    return {
      ok: true,
      status: 'empty',
      isEmpty: true,
      tracker: emptyTracker,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(saved);
  } catch (err: any) {
    return {
      ok: false,
      status: 'parse_error',
      error: `Failed to parse deletion tombstones JSON in ${key}: ${err?.message || String(err)}`,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      status: 'corrupt',
      error: `Deletion tombstones payload in ${key} is not a valid object.`,
    };
  }

  const record = parsed as Record<string, unknown>;
  for (const field of ['defs', 'workouts', 'logs'] as const) {
    const val = record[field];
    if (!Array.isArray(val) || !val.every(item => typeof item === 'string' && item.length > 0)) {
      return {
        ok: false,
        status: 'corrupt',
        error: `Deletion tombstones field "${field}" in ${key} is missing or malformed.`,
      };
    }
  }

  const cleanWeightDates: Record<string, number> = {};
  if (record.weightDates !== undefined) {
    if (!record.weightDates || typeof record.weightDates !== 'object' || Array.isArray(record.weightDates)) {
      return {
        ok: false,
        status: 'corrupt',
        error: `Deletion tombstones field "weightDates" in ${key} is malformed.`,
      };
    }
    for (const [dateKey, tsVal] of Object.entries(record.weightDates as Record<string, unknown>)) {
      if (typeof dateKey !== 'string' || !dateKey.trim() || typeof tsVal !== 'number' || !Number.isFinite(tsVal) || tsVal < 0) {
        return {
          ok: false,
          status: 'corrupt',
          error: `Deletion tombstones weightDates entry "${dateKey}" in ${key} is invalid.`,
        };
      }
      cleanWeightDates[dateKey] = tsVal;
    }
  }

  const normalized: DeletedIdsTracker = normalizeTracker({
    defs: record.defs as string[],
    workouts: record.workouts as string[],
    logs: record.logs as string[],
    weightDates: cleanWeightDates,
  });

  return {
    ok: true,
    status: 'ok',
    isEmpty: isTrackerEmpty(normalized),
    tracker: normalized,
  };
}

export function getDeletedIdsTracker(uid?: string | null): DeletedIdsTracker {
  const result = readDeletedIdsTracker(uid);
  if (result.status === 'read_error' || result.status === 'parse_error' || result.status === 'corrupt') {
    throw new TombstoneStorageError(result.status, result.error, getTombstoneStorageKey(uid));
  }
  return result.tracker;
}

export function saveDeletedIdsTracker(tracker: DeletedIdsTracker, uid?: string | null): TombstoneSaveResult {
  const key = getTombstoneStorageKey(uid);
  const normalized = normalizeTracker(tracker);
  const payloadToStore: Record<string, unknown> = {
    defs: normalized.defs,
    workouts: normalized.workouts,
    logs: normalized.logs,
  };
  if (normalized.weightDates && Object.keys(normalized.weightDates).length > 0) {
    payloadToStore.weightDates = normalized.weightDates;
  }

  let serialized: string;
  try {
    serialized = JSON.stringify(payloadToStore);
  } catch (err: any) {
    return {
      success: false,
      error: `Failed to serialize deletion tombstones: ${err?.message || String(err)}`,
    };
  }

  const primaryWrite = safeSetItem(key, serialized);
  if (!primaryWrite.ok) {
    const errMsg = primaryWrite.error?.message || `Failed to save deletion tombstones to ${key}.`;
    console.warn("Failed to save deleted ids tracker", errMsg);
    return { success: false, error: errMsg };
  }

  if (!uid) {
    const fallbackWrite = safeSetItem('gl_deleted_ids', serialized);
    if (!fallbackWrite.ok) {
      console.warn("Failed to mirror anonymous deleted ids tracker to gl_deleted_ids:", fallbackWrite.error?.message);
    }
  }

  return { success: true };
}

export function trackDeletedId(
  type: 'defs' | 'workouts' | 'logs',
  id: string,
  uid?: string | null
): TrackTombstoneResult {
  const scope = getTombstoneScopeKey(uid);
  const readRes = readDeletedIdsTracker(uid);

  if (!readRes.ok) {
    const pending = getOrCreateInMemoryPending(scope);
    if (!pending[type].includes(id)) {
      pending[type].push(id);
    }
    tombstonePersistenceErrorsByScope.set(scope, readRes.error);
    return { success: false, persisted: false, error: readRes.error };
  }

  const merged = mergeTrackers(readRes.tracker, inMemoryPendingTombstonesByScope.get(scope));
  if (!merged[type].includes(id)) {
    merged[type].push(id);
  }

  const saveRes = saveDeletedIdsTracker(merged, uid);
  if (!saveRes.success) {
    const pending = getOrCreateInMemoryPending(scope);
    if (!pending[type].includes(id)) {
      pending[type].push(id);
    }
    const errMsg = saveRes.error || 'Failed to persist deletion tombstone.';
    tombstonePersistenceErrorsByScope.set(scope, errMsg);
    return { success: false, persisted: false, error: errMsg };
  }

  inMemoryPendingTombstonesByScope.delete(scope);
  tombstonePersistenceErrorsByScope.delete(scope);
  return { success: true, persisted: true };
}

export function trackDeletedWeightDate(
  date: string,
  deletedAt = Date.now(),
  uid?: string | null
): TrackTombstoneResult {
  const scope = getTombstoneScopeKey(uid);
  const safeTs = Number.isFinite(deletedAt) && deletedAt >= 0 ? deletedAt : Date.now();
  const readRes = readDeletedIdsTracker(uid);

  if (!readRes.ok) {
    const pending = getOrCreateInMemoryPending(scope);
    pending.weightDates = { ...(pending.weightDates || {}), [date]: safeTs };
    tombstonePersistenceErrorsByScope.set(scope, readRes.error);
    return { success: false, persisted: false, error: readRes.error };
  }

  const merged = mergeTrackers(readRes.tracker, inMemoryPendingTombstonesByScope.get(scope));
  merged.weightDates = { ...(merged.weightDates || {}), [date]: safeTs };

  const saveRes = saveDeletedIdsTracker(merged, uid);
  if (!saveRes.success) {
    const pending = getOrCreateInMemoryPending(scope);
    pending.weightDates = { ...(pending.weightDates || {}), [date]: safeTs };
    const errMsg = saveRes.error || 'Failed to persist body-weight deletion tombstone.';
    tombstonePersistenceErrorsByScope.set(scope, errMsg);
    return { success: false, persisted: false, error: errMsg };
  }

  inMemoryPendingTombstonesByScope.delete(scope);
  tombstonePersistenceErrorsByScope.delete(scope);
  return { success: true, persisted: true };
}

export function removeDeletedId(
  type: 'defs' | 'workouts' | 'logs',
  id: string,
  uid?: string | null
): TombstoneSaveResult {
  const scope = getTombstoneScopeKey(uid);
  const pending = inMemoryPendingTombstonesByScope.get(scope);
  if (pending) {
    pending[type] = pending[type].filter(item => item !== id);
    if (isTrackerEmpty(pending)) {
      inMemoryPendingTombstonesByScope.delete(scope);
    }
  }

  const readRes = readDeletedIdsTracker(uid);
  if (!readRes.ok) {
    return { success: false, error: readRes.error };
  }

  if (!readRes.tracker[type].includes(id)) {
    if (!inMemoryPendingTombstonesByScope.has(scope)) {
      tombstonePersistenceErrorsByScope.delete(scope);
    }
    return { success: true };
  }

  const next = {
    ...readRes.tracker,
    [type]: readRes.tracker[type].filter(item => item !== id),
  };
  const saveRes = saveDeletedIdsTracker(next, uid);
  if (saveRes.success && !inMemoryPendingTombstonesByScope.has(scope)) {
    tombstonePersistenceErrorsByScope.delete(scope);
  }
  return saveRes;
}

export function removeDeletedWeightDate(
  date: string,
  uid?: string | null
): TombstoneSaveResult {
  const scope = getTombstoneScopeKey(uid);
  const pending = inMemoryPendingTombstonesByScope.get(scope);
  if (pending?.weightDates && date in pending.weightDates) {
    delete pending.weightDates[date];
    if (isTrackerEmpty(pending)) {
      inMemoryPendingTombstonesByScope.delete(scope);
    }
  }

  const readRes = readDeletedIdsTracker(uid);
  if (!readRes.ok) {
    return { success: false, error: readRes.error };
  }

  const existingDates = readRes.tracker.weightDates || {};
  if (!(date in existingDates)) {
    if (!inMemoryPendingTombstonesByScope.has(scope)) {
      tombstonePersistenceErrorsByScope.delete(scope);
    }
    return { success: true };
  }

  const nextDates = { ...existingDates };
  delete nextDates[date];
  const saveRes = saveDeletedIdsTracker({ ...readRes.tracker, weightDates: nextDates }, uid);
  if (saveRes.success && !inMemoryPendingTombstonesByScope.has(scope)) {
    tombstonePersistenceErrorsByScope.delete(scope);
  }
  return saveRes;
}

export function flushPendingInMemoryTombstones(uid?: string | null): TombstoneSaveResult {
  const scope = getTombstoneScopeKey(uid);
  const pending = inMemoryPendingTombstonesByScope.get(scope);
  const recordedError = tombstonePersistenceErrorsByScope.get(scope);

  const readRes = readDeletedIdsTracker(uid);
  if (!readRes.ok) {
    tombstonePersistenceErrorsByScope.set(scope, readRes.error);
    return { success: false, error: readRes.error };
  }

  if (!pending && !recordedError) {
    return { success: true };
  }

  if (!pending) {
    // No unpersisted IDs remain and storage is readable; try a no-op write if previously write-blocked
    const saveRes = saveDeletedIdsTracker(readRes.tracker, uid);
    if (saveRes.success) {
      tombstonePersistenceErrorsByScope.delete(scope);
    }
    return saveRes;
  }

  const merged = mergeTrackers(readRes.tracker, pending);
  const saveRes = saveDeletedIdsTracker(merged, uid);
  if (!saveRes.success) {
    tombstonePersistenceErrorsByScope.set(scope, saveRes.error || 'Failed to persist deletion tombstones.');
    return saveRes;
  }

  inMemoryPendingTombstonesByScope.delete(scope);
  tombstonePersistenceErrorsByScope.delete(scope);
  return { success: true };
}

export function clearDeletedIdsTracker(uid?: string | null): TombstoneSaveResult {
  const scope = getTombstoneScopeKey(uid);
  if (uid) {
    const res = safeRemoveItem(getTombstoneStorageKey(uid));
    if (!res.ok) {
      const errMsg = res.error?.message || `Failed to clear deletion tombstones for ${uid}.`;
      tombstonePersistenceErrorsByScope.set(scope, errMsg);
      return { success: false, error: errMsg };
    }
    inMemoryPendingTombstonesByScope.delete(scope);
    tombstonePersistenceErrorsByScope.delete(scope);
    return { success: true };
  }

  // Clear anonymous and fallback keys
  const primaryRes = safeRemoveItem('gl_deleted_ids_anon');
  const fallbackRes = safeRemoveItem('gl_deleted_ids');
  if (!primaryRes.ok) {
    const errMsg = primaryRes.error?.message || 'Failed to clear anonymous deletion tombstones.';
    tombstonePersistenceErrorsByScope.set(scope, errMsg);
    return { success: false, error: errMsg };
  }
  if (!fallbackRes.ok) {
    console.warn('Failed to clear legacy anonymous tombstones gl_deleted_ids:', fallbackRes.error?.message);
  }
  inMemoryPendingTombstonesByScope.delete(scope);
  tombstonePersistenceErrorsByScope.delete(scope);
  return { success: true };
}

export function _resetInMemoryTombstoneGuardsForTests(): void {
  inMemoryPendingTombstonesByScope.clear();
  tombstonePersistenceErrorsByScope.clear();
}

/**
 * Excludes IDs and body-weight dates present in a pending restored/imported snapshot from active
 * deletion tombstones so stale tombstones cannot delete restored records while cloud
 * reconciliation is still pending.
 */
export function filterTombstonesExcludingSnapshot(
  tracker: DeletedIdsTracker,
  snapshot?: {
    exerciseDefinitions?: ExerciseDefinition[];
    workouts?: Workout[];
    logs?: Record<string, SessionLog>;
    appState?: AppState;
  } | null
): DeletedIdsTracker {
  if (!snapshot) return tracker;
  const restoredDefIds = new Set((snapshot.exerciseDefinitions || []).map(d => d.id));
  const restoredWorkoutIds = new Set((snapshot.workouts || []).map(w => w.id));
  const restoredLogIds = new Set(Object.keys(snapshot.logs || {}));
  const restoredWeightDates = new Set(Object.keys(snapshot.appState?.weightLog || {}));

  const filteredWeightDates: Record<string, number> = {};
  for (const [date, ts] of Object.entries(tracker.weightDates || {})) {
    if (!restoredWeightDates.has(date)) {
      filteredWeightDates[date] = ts;
    }
  }

  return {
    defs: tracker.defs.filter(id => !restoredDefIds.has(id)),
    workouts: tracker.workouts.filter(id => !restoredWorkoutIds.has(id)),
    logs: tracker.logs.filter(id => !restoredLogIds.has(id)),
    weightDates: filteredWeightDates,
  };
}

/**
 * Actively removes stale tombstone markers for records present in a restored/imported snapshot
 * so restored records cannot be deleted by pre-restore deletion tombstones.
 */
export function reconcileTombstonesWithRestoredSnapshot(
  snapshot: {
    exerciseDefinitions?: ExerciseDefinition[];
    workouts?: Workout[];
    logs?: Record<string, SessionLog>;
    appState?: AppState;
  },
  uid?: string | null
): TombstoneSaveResult {
  const scope = getTombstoneScopeKey(uid);
  const pending = inMemoryPendingTombstonesByScope.get(scope);
  if (pending) {
    const filteredPending = filterTombstonesExcludingSnapshot(pending, snapshot);
    if (isTrackerEmpty(filteredPending)) {
      inMemoryPendingTombstonesByScope.delete(scope);
    } else {
      inMemoryPendingTombstonesByScope.set(scope, filteredPending);
    }
  }

  const readRes = readDeletedIdsTracker(uid);
  if (!readRes.ok) {
    return { success: false, error: readRes.error };
  }

  const filtered = filterTombstonesExcludingSnapshot(readRes.tracker, snapshot);
  if (
    filtered.defs.length === readRes.tracker.defs.length &&
    filtered.workouts.length === readRes.tracker.workouts.length &&
    filtered.logs.length === readRes.tracker.logs.length &&
    Object.keys(filtered.weightDates || {}).length === Object.keys(readRes.tracker.weightDates || {}).length
  ) {
    return { success: true };
  }

  return saveDeletedIdsTracker(filtered, uid);
}

export const syncCloudDataWithRestored = async (
  uid: string,
  restoredDefs: ExerciseDefinition[],
  restoredWorkouts: Workout[],
  restoredLogs: Record<string, SessionLog>
) => {
  // Staged, failure-safe cloud restore:
  // STEP 1: Upload all restored definitions, workouts, and logs FIRST.
  // If an upload fails, existing cloud data has not been prematurely destroyed.
  const defsColRef = collection(db, 'users', uid, 'exerciseDefinitions');
  await commitBatchOperations<ExerciseDefinition>(restoredDefs, (batch, d) => {
    batch.set(doc(defsColRef, d.id), d);
  });

  const workoutsColRef = collection(db, 'users', uid, 'workouts');
  await commitBatchOperations<Workout>(restoredWorkouts, (batch, w) => {
    batch.set(doc(workoutsColRef, w.id), w);
  });

  const logsColRef = collection(db, 'users', uid, 'logs');
  const logEntries = Object.entries(restoredLogs);
  await commitBatchOperations<[string, SessionLog]>(logEntries, (batch, [id, log]) => {
    batch.set(doc(logsColRef, id), log);
  });

  // STEP 2: Only after all restored items are successfully written to the cloud,
  // query current cloud collections and purge any orphaned documents absent from the restored snapshot.
  const cloudDefsSnap = await getDocs(defsColRef);
  const restoredDefIds = new Set(restoredDefs.map(d => d.id));
  const orphanedDefDocs = cloudDefsSnap.docs.filter(d => !restoredDefIds.has(d.id));
  if (orphanedDefDocs.length > 0) {
    await commitBatchOperations(orphanedDefDocs, (batch, docSnap) => {
      batch.delete(docSnap.ref);
    });
  }

  const cloudWorkoutsSnap = await getDocs(workoutsColRef);
  const restoredWorkoutIds = new Set(restoredWorkouts.map(w => w.id));
  const orphanedWorkoutDocs = cloudWorkoutsSnap.docs.filter(d => !restoredWorkoutIds.has(d.id));
  if (orphanedWorkoutDocs.length > 0) {
    await commitBatchOperations(orphanedWorkoutDocs, (batch, docSnap) => {
      batch.delete(docSnap.ref);
    });
  }

  const cloudLogsSnap = await getDocs(logsColRef);
  const restoredLogIds = new Set(Object.keys(restoredLogs));
  const orphanedLogDocs = cloudLogsSnap.docs.filter(d => !restoredLogIds.has(d.id));
  if (orphanedLogDocs.length > 0) {
    await commitBatchOperations(orphanedLogDocs, (batch, docSnap) => {
      batch.delete(docSnap.ref);
    });
  }
};

/**
 * Structural log equality helper verified by regression tests (`fullSuite.test.ts`, `canonicalDataContract.test.ts`).
 * Runtime sync conflict tie-breaking in `resolveLocalCloudRecord` uses canonical JSON comparison.
 */
export const areLogsEqual = (a: SessionLog, b: SessionLog): boolean => {
  if (!a || !b) return false;
  if (a.workoutId !== b.workoutId) return false;
  if (a.date !== b.date) return false;
  if (a.complete !== b.complete) return false;
  if (a.durationMinutes !== b.durationMinutes) return false;

  const aSets = a.sets || {};
  const bSets = b.sets || {};
  const aKeys = Object.keys(aSets);
  const bKeys = Object.keys(bSets);
  if (aKeys.length !== bKeys.length) return false;

  for (const k of aKeys) {
    const aSetList = aSets[k] || [];
    const bSetList = bSets[k] || [];
    if (aSetList.length !== bSetList.length) return false;
    for (let i = 0; i < aSetList.length; i++) {
      const sA = aSetList[i];
      const sB = bSetList[i];
      if (sA.reps !== sB.reps || sA.weight !== sB.weight || !!sA.done !== !!sB.done) return false;
    }
  }
  return true;
};

// ==========================================
// DETERMINISTIC SYNC MERGE UTILITIES
// ==========================================

export type ConflictWinner = 'local' | 'cloud' | 'equal' | 'tombstone';

export interface ResolveRecordResult<T> {
  winner: ConflictWinner;
  resolved: T | null;
  needsUpload: boolean;
}

/**
 * Canonical conflict resolution function between local and cloud records.
 * Follows strict updatedAt rules and offline deletion tombstones.
 */
export function resolveLocalCloudRecord<T extends { id?: string; updatedAt?: number }>(
  local: T | undefined | null,
  cloud: T | undefined | null,
  isTombstoned = false
): ResolveRecordResult<T> {
  if (isTombstoned) {
    return { winner: 'tombstone', resolved: null, needsUpload: false };
  }

  if (local && !cloud) {
    return { winner: 'local', resolved: local, needsUpload: true };
  }

  if (!local && cloud) {
    return { winner: 'cloud', resolved: cloud, needsUpload: false };
  }

  if (!local && !cloud) {
    return { winner: 'equal', resolved: null, needsUpload: false };
  }

  const localUpdated = local!.updatedAt || 0;
  const cloudUpdated = cloud!.updatedAt || 0;

  if (localUpdated > cloudUpdated) {
    return { winner: 'local', resolved: local!, needsUpload: true };
  }

  if (cloudUpdated > localUpdated) {
    return { winner: 'cloud', resolved: cloud!, needsUpload: false };
  }

  // Same timestamp: compare content
  if (JSON.stringify(local) !== JSON.stringify(cloud)) {
    // If content differs at equal timestamps, local is preferred and uploaded
    return { winner: 'local', resolved: local!, needsUpload: true };
  }

  return { winner: 'equal', resolved: local!, needsUpload: false };
}

export function mergeDefinitions(
  localDefs: ExerciseDefinition[],
  cloudDefs: ExerciseDefinition[],
  tombstones: string[] = []
): { merged: ExerciseDefinition[]; toUpload: ExerciseDefinition[] } {
  const tombstoneSet = new Set(tombstones);
  const cloudMap = new Map<string, ExerciseDefinition>();
  (cloudDefs || []).forEach(d => {
    if (d && d.id && !tombstoneSet.has(d.id)) {
      cloudMap.set(d.id, d);
    }
  });

  const mergedMap = new Map<string, ExerciseDefinition>();
  const toUpload: ExerciseDefinition[] = [];

  (localDefs || []).forEach(localDef => {
    if (!localDef || !localDef.id || tombstoneSet.has(localDef.id)) return;
    const cloudDef = cloudMap.get(localDef.id);
    const result = resolveLocalCloudRecord(localDef, cloudDef, false);

    if (result.winner === 'local' && result.resolved) {
      mergedMap.set(localDef.id, result.resolved);
      if (result.needsUpload) toUpload.push(result.resolved);
    } else if (result.winner === 'cloud' && result.resolved) {
      mergedMap.set(localDef.id, result.resolved);
    } else if (result.resolved) {
      mergedMap.set(localDef.id, result.resolved);
    }
    cloudMap.delete(localDef.id);
  });

  cloudMap.forEach(cloudDef => {
    mergedMap.set(cloudDef.id, cloudDef);
  });

  return {
    merged: Array.from(mergedMap.values()),
    toUpload
  };
}

export function mergeWorkouts(
  localWorkouts: Workout[],
  cloudWorkouts: Workout[],
  tombstones: string[] = []
): { merged: Workout[]; toUpload: Workout[] } {
  const tombstoneSet = new Set(tombstones);
  const cloudMap = new Map<string, Workout>();
  (cloudWorkouts || []).forEach(w => {
    if (w && w.id && !tombstoneSet.has(w.id)) {
      cloudMap.set(w.id, w);
    }
  });

  const mergedMap = new Map<string, Workout>();
  const toUpload: Workout[] = [];

  (localWorkouts || []).forEach(localW => {
    if (!localW || !localW.id || tombstoneSet.has(localW.id)) return;
    const cloudW = cloudMap.get(localW.id);
    const result = resolveLocalCloudRecord(localW, cloudW, false);

    if (result.winner === 'local' && result.resolved) {
      mergedMap.set(localW.id, result.resolved);
      if (result.needsUpload) toUpload.push(result.resolved);
    } else if (result.winner === 'cloud' && result.resolved) {
      mergedMap.set(localW.id, result.resolved);
    } else if (result.resolved) {
      mergedMap.set(localW.id, result.resolved);
    }
    cloudMap.delete(localW.id);
  });

  cloudMap.forEach(cloudW => {
    mergedMap.set(cloudW.id, cloudW);
  });

  return {
    merged: Array.from(mergedMap.values()),
    toUpload
  };
}

export function mergeLogs(
  localLogs: Record<string, SessionLog>,
  cloudLogs: Record<string, SessionLog>,
  tombstones: string[] = []
): { merged: Record<string, SessionLog>; toUpload: Record<string, SessionLog> } {
  const tombstoneSet = new Set(tombstones);
  const cloudMap = new Map<string, SessionLog>();
  Object.entries(cloudLogs || {}).forEach(([id, l]) => {
    if (l && !tombstoneSet.has(id)) {
      cloudMap.set(id, l);
    }
  });

  const merged: Record<string, SessionLog> = {};
  const toUpload: Record<string, SessionLog> = {};

  Object.entries(localLogs || {}).forEach(([id, localL]) => {
    if (!localL || tombstoneSet.has(id)) return;
    const cloudL = cloudMap.get(id);
    const result = resolveLocalCloudRecord(localL, cloudL, false);

    if (result.winner === 'local' && result.resolved) {
      merged[id] = result.resolved;
      if (result.needsUpload) toUpload[id] = result.resolved;
    } else if (result.winner === 'cloud' && result.resolved) {
      merged[id] = result.resolved;
    } else if (result.resolved) {
      merged[id] = result.resolved;
    }
    cloudMap.delete(id);
  });

  cloudMap.forEach((cloudL, id) => {
    merged[id] = cloudL;
  });

  return {
    merged,
    toUpload
  };
}

function hasExplicitWeightTimestamp(raw: number | WeightLogEntry | undefined): boolean {
  return Boolean(
    raw &&
    typeof raw === 'object' &&
    typeof raw.updatedAt === 'number' &&
    Number.isFinite(raw.updatedAt) &&
    raw.updatedAt >= 0
  );
}

function isValidDeletionMarkerTimestamp(val: unknown): val is number {
  return typeof val === 'number' && Number.isFinite(val) && val >= 0;
}

export interface MergeAppStateResult {
  merged: AppState;
  needsUpload: boolean;
  deletedWeightDatesToSync: string[];
  deletedWeightTimestamps: Record<string, number>;
  clearedCloudWeightMarkers: string[];
  clearedWeightTombstones: string[];
}

export function mergeAppState(
  localState: AppState,
  cloudState: AppState | null,
  weightTombstones: Record<string, number> = {}
): MergeAppStateResult {
  if (!cloudState) {
    const localDeletedDates = localState.deletedWeightDates || {};
    const mergedWeight: Record<string, number | WeightLogEntry> = {};
    const mergedDeletedWeightDates: Record<string, number> = {};
    const clearedWeightTombstones: string[] = [];
    const localUpdated = localState.updatedAt || 0;

    const allDates = new Set([
      ...Object.keys(localState.weightLog || {}),
      ...Object.keys(localDeletedDates),
      ...Object.keys(weightTombstones || {})
    ]);

    allDates.forEach(date => {
      const localRaw = localState.weightLog?.[date];
      const localEntry = normalizeWeightEntry(localRaw, localUpdated);
      const localMarker = isValidDeletionMarkerTimestamp(localDeletedDates[date]) ? localDeletedDates[date] : undefined;
      const tombstoneTs = isValidDeletionMarkerTimestamp(weightTombstones?.[date]) ? weightTombstones[date] : undefined;
      const effectiveDeletedAt =
        localMarker !== undefined || tombstoneTs !== undefined
          ? Math.max(localMarker ?? -1, tombstoneTs ?? -1)
          : undefined;

      if (effectiveDeletedAt !== undefined) {
        const localRecreated = Boolean(
          localEntry && hasExplicitWeightTimestamp(localRaw) && localEntry.updatedAt > effectiveDeletedAt
        );
        if (localRecreated) {
          mergedWeight[date] = localRaw !== undefined ? localRaw : localEntry!;
          if (tombstoneTs !== undefined) {
            clearedWeightTombstones.push(date);
          }
        } else {
          mergedDeletedWeightDates[date] = effectiveDeletedAt;
          if (tombstoneTs !== undefined) {
            clearedWeightTombstones.push(date);
          }
        }
        return;
      }

      if (localEntry) {
        mergedWeight[date] = localRaw !== undefined ? localRaw : localEntry;
      }
    });

    const hasMergedDeleted = Object.keys(mergedDeletedWeightDates).length > 0;
    const merged: AppState = {
      cycleStart: localState.cycleStart,
      ...(localState.cycleStartUpdatedAt !== undefined ? { cycleStartUpdatedAt: localState.cycleStartUpdatedAt } : {}),
      ...(localState.weightLog !== undefined || Object.keys(mergedWeight).length > 0 ? { weightLog: mergedWeight } : {}),
      ...(hasMergedDeleted ? { deletedWeightDates: mergedDeletedWeightDates } : {}),
      ...(localState.updatedAt !== undefined ? { updatedAt: localState.updatedAt } : {})
    };

    return {
      merged,
      needsUpload: true,
      deletedWeightDatesToSync: [],
      deletedWeightTimestamps: {},
      clearedCloudWeightMarkers: [],
      clearedWeightTombstones,
    };
  }

  const localUpdated = localState.updatedAt || 0;
  const cloudUpdated = cloudState.updatedAt || 0;

  const hasLocalCycle = Boolean(localState.cycleStart && localState.cycleStart.trim());
  const hasCloudCycle = Boolean(cloudState.cycleStart && cloudState.cycleStart.trim());
  const localCycleTs =
    typeof localState.cycleStartUpdatedAt === 'number' && Number.isFinite(localState.cycleStartUpdatedAt)
      ? localState.cycleStartUpdatedAt
      : localUpdated;
  const cloudCycleTs =
    typeof cloudState.cycleStartUpdatedAt === 'number' && Number.isFinite(cloudState.cycleStartUpdatedAt)
      ? cloudState.cycleStartUpdatedAt
      : cloudUpdated;

  let cycleStart = '';
  let cycleStartUpdatedAt: number | undefined;
  let cycleStartNeedsUpload = false;

  if (hasLocalCycle && !hasCloudCycle) {
    cycleStart = localState.cycleStart;
    cycleStartUpdatedAt = localState.cycleStartUpdatedAt;
    cycleStartNeedsUpload = true;
  } else if (!hasLocalCycle && hasCloudCycle) {
    cycleStart = cloudState.cycleStart;
    cycleStartUpdatedAt = cloudState.cycleStartUpdatedAt;
  } else if (hasLocalCycle && hasCloudCycle) {
    if (localCycleTs > cloudCycleTs) {
      cycleStart = localState.cycleStart;
      cycleStartUpdatedAt = localState.cycleStartUpdatedAt ?? localUpdated;
      cycleStartNeedsUpload =
        localState.cycleStart !== cloudState.cycleStart ||
        cycleStartUpdatedAt !== cloudState.cycleStartUpdatedAt;
    } else if (cloudCycleTs > localCycleTs) {
      cycleStart = cloudState.cycleStart;
      cycleStartUpdatedAt = cloudState.cycleStartUpdatedAt ?? cloudUpdated;
    } else {
      cycleStart = localState.cycleStart || cloudState.cycleStart;
      cycleStartUpdatedAt = localState.cycleStartUpdatedAt ?? cloudState.cycleStartUpdatedAt;
      cycleStartNeedsUpload = localState.cycleStart !== cloudState.cycleStart;
    }
  } else {
    cycleStart = localState.cycleStart || cloudState.cycleStart || '';
    cycleStartUpdatedAt = localState.cycleStartUpdatedAt ?? cloudState.cycleStartUpdatedAt;
  }

  // Per-entry timestamp merge for weightLog, respecting cloud deletedWeightDates markers & local deletion tombstones
  const mergedWeight: Record<string, number | WeightLogEntry> = {};
  const mergedDeletedWeightDates: Record<string, number> = {};
  const allDates = new Set([
    ...Object.keys(localState.weightLog || {}),
    ...Object.keys(cloudState.weightLog || {}),
    ...Object.keys(localState.deletedWeightDates || {}),
    ...Object.keys(cloudState.deletedWeightDates || {}),
    ...Object.keys(weightTombstones || {})
  ]);

  let weightNeedsUpload = false;
  const deletedWeightDatesToSync: string[] = [];
  const deletedWeightTimestamps: Record<string, number> = {};
  const clearedCloudWeightMarkers: string[] = [];
  const clearedWeightTombstones: string[] = [];

  allDates.forEach(date => {
    const localRaw = localState.weightLog?.[date];
    const cloudRaw = cloudState.weightLog?.[date];

    const localEntry = normalizeWeightEntry(localRaw, localUpdated);
    const cloudEntry = normalizeWeightEntry(cloudRaw, cloudUpdated);
    const localMarker = isValidDeletionMarkerTimestamp(localState.deletedWeightDates?.[date])
      ? localState.deletedWeightDates![date]
      : undefined;
    const cloudMarker = isValidDeletionMarkerTimestamp(cloudState.deletedWeightDates?.[date])
      ? cloudState.deletedWeightDates![date]
      : undefined;
    const tombstoneTs = isValidDeletionMarkerTimestamp(weightTombstones?.[date])
      ? weightTombstones[date]
      : undefined;

    const effectiveDeletedAt =
      localMarker !== undefined || cloudMarker !== undefined || tombstoneTs !== undefined
        ? Math.max(localMarker ?? -1, cloudMarker ?? -1, tombstoneTs ?? -1)
        : undefined;

    if (effectiveDeletedAt !== undefined) {
      const localRecreated = Boolean(
        localEntry && hasExplicitWeightTimestamp(localRaw) && localEntry.updatedAt > effectiveDeletedAt
      );
      const cloudRecreated = Boolean(
        cloudEntry && hasExplicitWeightTimestamp(cloudRaw) && cloudEntry.updatedAt > effectiveDeletedAt
      );

      if (localRecreated && !cloudRecreated) {
        mergedWeight[date] = localRaw !== undefined ? localRaw : localEntry!;
        weightNeedsUpload = true;
        if (cloudMarker !== undefined) {
          clearedCloudWeightMarkers.push(date);
        }
        if (tombstoneTs !== undefined) {
          clearedWeightTombstones.push(date);
        }
        return;
      }

      if (cloudRecreated && (!localRecreated || cloudEntry!.updatedAt > localEntry!.updatedAt)) {
        mergedWeight[date] = cloudRaw !== undefined ? cloudRaw : cloudEntry!;
        if (cloudMarker !== undefined) {
          clearedCloudWeightMarkers.push(date);
        }
        if (tombstoneTs !== undefined) {
          clearedWeightTombstones.push(date);
        }
        return;
      }

      if (localRecreated && cloudRecreated) {
        if (localEntry!.updatedAt >= cloudEntry!.updatedAt) {
          mergedWeight[date] = localRaw !== undefined ? localRaw : localEntry!;
          if (localEntry!.updatedAt > cloudEntry!.updatedAt || localEntry!.weight !== cloudEntry!.weight) {
            weightNeedsUpload = true;
          }
        } else {
          mergedWeight[date] = cloudRaw !== undefined ? cloudRaw : cloudEntry!;
        }
        if (cloudMarker !== undefined) {
          clearedCloudWeightMarkers.push(date);
        }
        if (tombstoneTs !== undefined) {
          clearedWeightTombstones.push(date);
        }
        return;
      }

      // Active deletion marker wins: suppress older or legacy entries and keep cloud/local marker synchronized
      mergedDeletedWeightDates[date] = effectiveDeletedAt;
      const cloudHasEntry = cloudEntry !== null;
      const cloudMarkerNeedsSync = cloudMarker === undefined || cloudMarker < effectiveDeletedAt;
      if (cloudHasEntry || cloudMarkerNeedsSync) {
        deletedWeightDatesToSync.push(date);
        deletedWeightTimestamps[date] = effectiveDeletedAt;
      } else if (tombstoneTs !== undefined) {
        // Cloud already persists a >= marker and has no weight entry for this date; safe to clear local retry queue
        clearedWeightTombstones.push(date);
      }
      return;
    }

    if (localEntry && !cloudEntry) {
      mergedWeight[date] = localRaw !== undefined ? localRaw : localEntry;
      weightNeedsUpload = true;
    } else if (!localEntry && cloudEntry) {
      mergedWeight[date] = cloudRaw !== undefined ? cloudRaw : cloudEntry;
    } else if (localEntry && cloudEntry) {
      const lTime = localEntry.updatedAt;
      const cTime = cloudEntry.updatedAt;
      if (lTime > cTime) {
        mergedWeight[date] = localRaw !== undefined ? localRaw : localEntry;
        weightNeedsUpload = true;
      } else if (cTime > lTime) {
        mergedWeight[date] = cloudRaw !== undefined ? cloudRaw : cloudEntry;
      } else {
        // Equal timestamps: deterministic comparison (prefer local if content differs)
        if (localEntry.weight !== cloudEntry.weight) {
          mergedWeight[date] = localRaw !== undefined ? localRaw : localEntry;
          weightNeedsUpload = true;
        } else {
          mergedWeight[date] = localRaw !== undefined ? localRaw : localEntry;
        }
      }
    }
  });

  const merged: AppState = {
    cycleStart,
    ...(cycleStartUpdatedAt !== undefined ? { cycleStartUpdatedAt } : {}),
    weightLog: mergedWeight,
    ...(Object.keys(mergedDeletedWeightDates).length > 0 ? { deletedWeightDates: mergedDeletedWeightDates } : {}),
    updatedAt: Math.max(localUpdated, cloudUpdated)
  };

  const needsUpload = weightNeedsUpload || cycleStartNeedsUpload || (localUpdated > cloudUpdated);

  return {
    merged,
    needsUpload,
    deletedWeightDatesToSync,
    deletedWeightTimestamps,
    clearedCloudWeightMarkers,
    clearedWeightTombstones
  };
}

