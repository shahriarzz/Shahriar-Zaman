import {
  AppState,
  ExerciseDefinition,
  Routine,
  SessionLog,
  TrainingProgram,
} from '../../types/fitness';
import { safeGetItem, safeRemoveItem, safeSetItem } from '../../lib/safeStorage';

export interface DeletedIdsTracker {
  defs: string[];
  programs: string[];
  routines: string[];
  workouts: string[];
  logs: string[];
  weightDates?: Record<string, number>;
}

export type TombstoneEntityType = 'defs' | 'programs' | 'routines' | 'workouts' | 'logs';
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
  return { defs: [], programs: [], routines: [], workouts: [], logs: [], weightDates: {} };
}

function normalizeTracker(tracker: Partial<DeletedIdsTracker>): DeletedIdsTracker {
  const cleanWeightDates: Record<string, number> = {};
  if (tracker.weightDates && typeof tracker.weightDates === 'object') {
    for (const [date, ts] of Object.entries(tracker.weightDates)) {
      if (typeof date === 'string' && date.trim() && typeof ts === 'number' && Number.isFinite(ts) && ts >= 0) {
        cleanWeightDates[date] = ts;
      }
    }
  }
  return {
    defs: Array.from(new Set((tracker.defs || []).filter((v) => typeof v === 'string' && v.length > 0))),
    programs: Array.from(new Set((tracker.programs || []).filter((v) => typeof v === 'string' && v.length > 0))),
    routines: Array.from(new Set((tracker.routines || []).filter((v) => typeof v === 'string' && v.length > 0))),
    workouts: Array.from(new Set((tracker.workouts || []).filter((v) => typeof v === 'string' && v.length > 0))),
    logs: Array.from(new Set((tracker.logs || []).filter((v) => typeof v === 'string' && v.length > 0))),
    weightDates: cleanWeightDates,
  };
}

function isTrackerEmpty(tracker: DeletedIdsTracker): boolean {
  return (
    tracker.defs.length === 0 &&
    tracker.programs.length === 0 &&
    tracker.routines.length === 0 &&
    tracker.workouts.length === 0 &&
    tracker.logs.length === 0 &&
    Object.keys(tracker.weightDates || {}).length === 0
  );
}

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
    programs: [...(base.programs || []), ...(overlay.programs || [])],
    routines: [...(base.routines || []), ...(overlay.routines || [])],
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
  for (const field of ['defs', 'logs'] as const) {
    const val = record[field];
    if (!Array.isArray(val) || !val.every((item) => typeof item === 'string' && item.length > 0)) {
      return {
        ok: false,
        status: 'corrupt',
        error: `Deletion tombstones field "${field}" in ${key} is missing or malformed.`,
      };
    }
  }
  for (const optField of ['programs', 'routines', 'workouts'] as const) {
    const val = record[optField];
    if (val !== undefined && (!Array.isArray(val) || !val.every((item) => typeof item === 'string' && item.length > 0))) {
      return {
        ok: false,
        status: 'corrupt',
        error: `Deletion tombstones field "${optField}" in ${key} is malformed.`,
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
    programs: Array.isArray(record.programs) ? (record.programs as string[]) : [],
    routines: Array.isArray(record.routines) ? (record.routines as string[]) : [],
    workouts: Array.isArray(record.workouts) ? (record.workouts as string[]) : [],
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
    programs: normalized.programs,
    routines: normalized.routines,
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
    console.warn('Failed to save deleted ids tracker', errMsg);
    return { success: false, error: errMsg };
  }

  if (!uid) {
    const fallbackWrite = safeSetItem('gl_deleted_ids', serialized);
    if (!fallbackWrite.ok) {
      console.warn('Failed to mirror anonymous deleted ids tracker to gl_deleted_ids:', fallbackWrite.error?.message);
    }
  }

  return { success: true };
}

export function trackDeletedId(
  type: TombstoneEntityType,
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
  type: TombstoneEntityType,
  id: string,
  uid?: string | null
): TombstoneSaveResult {
  const scope = getTombstoneScopeKey(uid);
  const pending = inMemoryPendingTombstonesByScope.get(scope);
  if (pending) {
    pending[type] = pending[type].filter((item) => item !== id);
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
    [type]: readRes.tracker[type].filter((item) => item !== id),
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

export interface SnapshotTombstoneFilterInput {
  exerciseDefinitions?: ExerciseDefinition[];
  programs?: TrainingProgram[];
  routines?: Routine[];
  logs?: Record<string, SessionLog>;
  appState?: AppState;
}

export function filterTombstonesExcludingSnapshot(
  tracker: DeletedIdsTracker,
  snapshot?: SnapshotTombstoneFilterInput | null
): DeletedIdsTracker {
  if (!snapshot) return tracker;
  const restoredDefIds = new Set((snapshot.exerciseDefinitions || []).map((d) => d.id));
  const restoredProgramIds = new Set((snapshot.programs || []).map((p) => p.id));
  const restoredRoutineIds = new Set((snapshot.routines || []).map((r) => r.id));
  const restoredLogIds = new Set(Object.keys(snapshot.logs || {}));
  const restoredWeightDates = new Set(Object.keys(snapshot.appState?.weightLog || {}));

  const filteredWeightDates: Record<string, number> = {};
  for (const [date, ts] of Object.entries(tracker.weightDates || {})) {
    if (!restoredWeightDates.has(date)) {
      filteredWeightDates[date] = ts;
    }
  }

  return {
    defs: tracker.defs.filter((id) => !restoredDefIds.has(id)),
    programs: tracker.programs.filter((id) => !restoredProgramIds.has(id)),
    routines: tracker.routines.filter((id) => !restoredRoutineIds.has(id)),
    workouts: tracker.workouts.filter((id) => !restoredRoutineIds.has(id)),
    logs: tracker.logs.filter((id) => !restoredLogIds.has(id)),
    weightDates: filteredWeightDates,
  };
}

export function reconcileTombstonesWithRestoredSnapshot(
  snapshot: SnapshotTombstoneFilterInput,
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
    filtered.programs.length === readRes.tracker.programs.length &&
    filtered.routines.length === readRes.tracker.routines.length &&
    filtered.workouts.length === readRes.tracker.workouts.length &&
    filtered.logs.length === readRes.tracker.logs.length &&
    Object.keys(filtered.weightDates || {}).length === Object.keys(readRes.tracker.weightDates || {}).length
  ) {
    return { success: true };
  }

  return saveDeletedIdsTracker(filtered, uid);
}
