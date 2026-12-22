import {
  AppState,
  ExerciseDefinition,
  Routine,
  SessionLog,
  TrainingProgram,
  UserPreferences,
  WeightLogEntry,
} from '../../types/fitness';
import { normalizeWeightEntry } from '../fitnessCalculations';
import { DEFAULT_USER_PREFERENCES, sanitizeUserPreferences } from '../unitConversion';

export const areLogsEqual = (a: SessionLog, b: SessionLog): boolean => {
  if (!a || !b) return false;
  if (a.routineId !== b.routineId) return false;
  if ((a.programId ?? '') !== (b.programId ?? '')) return false;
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
      if (
        sA.reps !== sB.reps ||
        sA.weight !== sB.weight ||
        !!sA.done !== !!sB.done ||
        (sA.setType ?? undefined) !== (sB.setType ?? undefined) ||
        (sA.rpe ?? undefined) !== (sB.rpe ?? undefined) ||
        (sA.rir ?? undefined) !== (sB.rir ?? undefined) ||
        (sA.durationSeconds ?? undefined) !== (sB.durationSeconds ?? undefined) ||
        (sA.distanceMeters ?? undefined) !== (sB.distanceMeters ?? undefined)
      ) {
        return false;
      }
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

  if (JSON.stringify(local) !== JSON.stringify(cloud)) {
    return { winner: 'local', resolved: local!, needsUpload: true };
  }

  return { winner: 'equal', resolved: local!, needsUpload: false };
}

function mergeRecordArrays<T extends { id: string; updatedAt?: number }>(
  localItems: T[],
  cloudItems: T[],
  tombstones: string[] = []
): { merged: T[]; toUpload: T[] } {
  const tombstoneSet = new Set(tombstones);
  const cloudMap = new Map<string, T>();
  (cloudItems || []).forEach((item) => {
    if (item && item.id && !tombstoneSet.has(item.id)) {
      cloudMap.set(item.id, item);
    }
  });

  const mergedMap = new Map<string, T>();
  const toUpload: T[] = [];

  (localItems || []).forEach((localItem) => {
    if (!localItem || !localItem.id || tombstoneSet.has(localItem.id)) return;
    const cloudItem = cloudMap.get(localItem.id);
    const result = resolveLocalCloudRecord(localItem, cloudItem, false);

    if (result.resolved) {
      mergedMap.set(localItem.id, result.resolved);
      if (result.needsUpload) toUpload.push(result.resolved);
    }
    cloudMap.delete(localItem.id);
  });

  cloudMap.forEach((cloudItem) => {
    mergedMap.set(cloudItem.id, cloudItem);
  });

  return {
    merged: Array.from(mergedMap.values()),
    toUpload,
  };
}

export function mergeDefinitions(
  localDefs: ExerciseDefinition[],
  cloudDefs: ExerciseDefinition[],
  tombstones: string[] = []
): { merged: ExerciseDefinition[]; toUpload: ExerciseDefinition[] } {
  return mergeRecordArrays(localDefs, cloudDefs, tombstones);
}

export function mergePrograms(
  localPrograms: TrainingProgram[],
  cloudPrograms: TrainingProgram[],
  tombstones: string[] = []
): { merged: TrainingProgram[]; toUpload: TrainingProgram[] } {
  return mergeRecordArrays(localPrograms, cloudPrograms, tombstones);
}

export function mergeRoutines(
  localRoutines: Routine[],
  cloudRoutines: Routine[],
  tombstones: string[] = []
): { merged: Routine[]; toUpload: Routine[] } {
  return mergeRecordArrays(localRoutines, cloudRoutines, tombstones);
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

    if (result.resolved) {
      merged[id] = result.resolved;
      if (result.needsUpload) toUpload[id] = result.resolved;
    }
    cloudMap.delete(id);
  });

  cloudMap.forEach((cloudL, id) => {
    merged[id] = cloudL;
  });

  return {
    merged,
    toUpload,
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
  const localPrefs = sanitizeUserPreferences(localState.preferences ?? DEFAULT_USER_PREFERENCES);
  const localActiveProg = localState.activeProgramId ?? null;

  if (!cloudState) {
    const localDeletedDates = localState.deletedWeightDates || {};
    const mergedWeight: Record<string, number | WeightLogEntry> = {};
    const mergedDeletedWeightDates: Record<string, number> = {};
    const clearedWeightTombstones: string[] = [];
    const localUpdated = localState.updatedAt || 0;

    const allDates = new Set([
      ...Object.keys(localState.weightLog || {}),
      ...Object.keys(localDeletedDates),
      ...Object.keys(weightTombstones || {}),
    ]);

    allDates.forEach((date) => {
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
          if (tombstoneTs !== undefined) clearedWeightTombstones.push(date);
        } else {
          mergedDeletedWeightDates[date] = effectiveDeletedAt;
          if (tombstoneTs !== undefined) clearedWeightTombstones.push(date);
        }
        return;
      }

      if (localEntry) {
        mergedWeight[date] = localRaw !== undefined ? localRaw : localEntry;
      }
    });

    const hasMergedDeleted = Object.keys(mergedDeletedWeightDates).length > 0;
    const merged: AppState = {
      activeProgramId: localActiveProg,
      preferences: localPrefs,
      ...(localState.cycleStart ? { cycleStart: localState.cycleStart } : {}),
      ...(localState.cycleStartUpdatedAt !== undefined ? { cycleStartUpdatedAt: localState.cycleStartUpdatedAt } : {}),
      ...(localState.weightLog !== undefined || Object.keys(mergedWeight).length > 0 ? { weightLog: mergedWeight } : {}),
      ...(hasMergedDeleted ? { deletedWeightDates: mergedDeletedWeightDates } : {}),
      ...(localState.updatedAt !== undefined ? { updatedAt: localState.updatedAt } : {}),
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
    cycleStart = localState.cycleStart!;
    cycleStartUpdatedAt = localState.cycleStartUpdatedAt;
    cycleStartNeedsUpload = true;
  } else if (!hasLocalCycle && hasCloudCycle) {
    cycleStart = cloudState.cycleStart!;
    cycleStartUpdatedAt = cloudState.cycleStartUpdatedAt;
  } else if (hasLocalCycle && hasCloudCycle) {
    if (localCycleTs > cloudCycleTs) {
      cycleStart = localState.cycleStart!;
      cycleStartUpdatedAt = localState.cycleStartUpdatedAt ?? localUpdated;
      cycleStartNeedsUpload =
        localState.cycleStart !== cloudState.cycleStart ||
        cycleStartUpdatedAt !== cloudState.cycleStartUpdatedAt;
    } else if (cloudCycleTs > localCycleTs) {
      cycleStart = cloudState.cycleStart!;
      cycleStartUpdatedAt = cloudState.cycleStartUpdatedAt ?? cloudUpdated;
    } else {
      cycleStart = localState.cycleStart || cloudState.cycleStart || '';
      cycleStartUpdatedAt = localState.cycleStartUpdatedAt ?? cloudState.cycleStartUpdatedAt;
      cycleStartNeedsUpload = localState.cycleStart !== cloudState.cycleStart;
    }
  } else {
    cycleStart = localState.cycleStart || cloudState.cycleStart || '';
    cycleStartUpdatedAt = localState.cycleStartUpdatedAt ?? cloudState.cycleStartUpdatedAt;
  }

  // Merge activeProgramId & preferences deterministically
  const cloudActiveProg = cloudState.activeProgramId !== undefined ? cloudState.activeProgramId : localActiveProg;
  const cloudPrefsRaw = cloudState.preferences;
  const cloudHasPrefs = Boolean(cloudPrefsRaw && typeof cloudPrefsRaw === 'object');
  const cloudPrefs = cloudHasPrefs ? sanitizeUserPreferences(cloudPrefsRaw) : localPrefs;

  let mergedActiveProgramId: string | null;
  let mergedPreferences: UserPreferences;
  let metaNeedsUpload = false;

  if (cloudUpdated > localUpdated) {
    mergedActiveProgramId = cloudState.activeProgramId !== undefined ? cloudState.activeProgramId : localActiveProg;
    mergedPreferences = cloudPrefs;
  } else if (localUpdated > cloudUpdated) {
    mergedActiveProgramId = localActiveProg;
    mergedPreferences = localPrefs;
    if (
      localActiveProg !== cloudActiveProg ||
      !cloudHasPrefs ||
      JSON.stringify(localPrefs) !== JSON.stringify(cloudPrefs)
    ) {
      metaNeedsUpload = true;
    }
  } else {
    mergedActiveProgramId = localActiveProg ?? cloudActiveProg;
    mergedPreferences = localPrefs;
    if (
      !cloudHasPrefs ||
      mergedActiveProgramId !== cloudActiveProg ||
      JSON.stringify(localPrefs) !== JSON.stringify(cloudPrefs)
    ) {
      metaNeedsUpload = true;
    }
  }

  // Per-entry timestamp merge for weightLog
  const mergedWeight: Record<string, number | WeightLogEntry> = {};
  const mergedDeletedWeightDates: Record<string, number> = {};
  const allDates = new Set([
    ...Object.keys(localState.weightLog || {}),
    ...Object.keys(cloudState.weightLog || {}),
    ...Object.keys(localState.deletedWeightDates || {}),
    ...Object.keys(cloudState.deletedWeightDates || {}),
    ...Object.keys(weightTombstones || {}),
  ]);

  let weightNeedsUpload = false;
  const deletedWeightDatesToSync: string[] = [];
  const deletedWeightTimestamps: Record<string, number> = {};
  const clearedCloudWeightMarkers: string[] = [];
  const clearedWeightTombstones: string[] = [];

  allDates.forEach((date) => {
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
        if (cloudMarker !== undefined) clearedCloudWeightMarkers.push(date);
        if (tombstoneTs !== undefined) clearedWeightTombstones.push(date);
        return;
      }

      if (cloudRecreated && (!localRecreated || cloudEntry!.updatedAt > localEntry!.updatedAt)) {
        mergedWeight[date] = cloudRaw !== undefined ? cloudRaw : cloudEntry!;
        if (cloudMarker !== undefined) clearedCloudWeightMarkers.push(date);
        if (tombstoneTs !== undefined) clearedWeightTombstones.push(date);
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
        if (cloudMarker !== undefined) clearedCloudWeightMarkers.push(date);
        if (tombstoneTs !== undefined) clearedWeightTombstones.push(date);
        return;
      }

      mergedDeletedWeightDates[date] = effectiveDeletedAt;
      const cloudHasEntry = cloudEntry !== null;
      const cloudMarkerNeedsSync = cloudMarker === undefined || cloudMarker < effectiveDeletedAt;
      if (cloudHasEntry || cloudMarkerNeedsSync) {
        deletedWeightDatesToSync.push(date);
        deletedWeightTimestamps[date] = effectiveDeletedAt;
      } else if (tombstoneTs !== undefined) {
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
    activeProgramId: mergedActiveProgramId,
    preferences: mergedPreferences,
    ...(cycleStart ? { cycleStart } : {}),
    ...(cycleStartUpdatedAt !== undefined ? { cycleStartUpdatedAt } : {}),
    weightLog: mergedWeight,
    ...(Object.keys(mergedDeletedWeightDates).length > 0 ? { deletedWeightDates: mergedDeletedWeightDates } : {}),
    updatedAt: Math.max(localUpdated, cloudUpdated),
  };

  const needsUpload = weightNeedsUpload || cycleStartNeedsUpload || metaNeedsUpload || localUpdated > cloudUpdated;

  return {
    merged,
    needsUpload,
    deletedWeightDatesToSync,
    deletedWeightTimestamps,
    clearedCloudWeightMarkers,
    clearedWeightTombstones,
  };
}
