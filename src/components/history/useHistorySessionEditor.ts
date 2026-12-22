import { useCallback, useId, useState } from 'react';
import {
  DistanceUnit,
  ExerciseTrackingMode,
  SessionLog,
  SetLog,
  UnitSystem,
} from '../../types/fitness';
import { ResolvedExerciseMeta, resolveHistoricalTrackingMode } from '../../utils/exerciseResolver';
import {
  parseStrictDistanceMeters,
  parseStrictDurationSeconds,
} from '../../utils/fitnessCalculations';
import { generateId } from '../../utils/fitnessHelpers';
import {
  formatDistance,
  formatDurationSeconds,
  formatStoredDistanceMetersForInput,
  formatStoredWeightStringForInput,
  formatWeight,
  parseDistanceInputToCanonicalMeters,
  parseWeightInputToCanonicalString,
} from '../../utils/unitConversion';
import { AddLogResult } from '../../hooks/useFitnessLogs';
import { haptics } from '../../utils/haptics';

export type HistoryEditableSetField = 'weight' | 'reps' | 'durationSeconds' | 'distanceMeters';

export interface HistorySetExtremeFlags {
  isExtremeWeight: boolean;
  isExtremeReps: boolean;
  isExtremeDuration: boolean;
  isExtremeDistance: boolean;
  isAnyExtreme: boolean;
}

export const EXTREME_WEIGHT_KG = 500;
export const EXTREME_REPS = 100;
export const EXTREME_DURATION_SECONDS = 14400; // 4 hours
export const EXTREME_DISTANCE_METERS = 100000; // 100 km

export function getHistorySetExtremeFlags(
  set: SetLog,
  trackingMode: ExerciseTrackingMode | 'unknown'
): HistorySetExtremeFlags {
  const checkWeight = trackingMode === 'weight_reps' || trackingMode === 'unknown';
  const checkReps = trackingMode === 'weight_reps' || trackingMode === 'reps_only' || trackingMode === 'unknown';
  const checkDuration = trackingMode === 'duration' || trackingMode === 'unknown';
  const checkDistance = trackingMode === 'distance' || trackingMode === 'unknown';

  const isExtremeWeight = checkWeight && (parseFloat(set.weight) || 0) > EXTREME_WEIGHT_KG;
  const isExtremeReps = checkReps && (parseInt(set.reps, 10) || 0) > EXTREME_REPS;
  const isExtremeDuration =
    checkDuration &&
    typeof set.durationSeconds === 'number' &&
    set.durationSeconds > EXTREME_DURATION_SECONDS;
  const isExtremeDistance =
    checkDistance &&
    typeof set.distanceMeters === 'number' &&
    set.distanceMeters > EXTREME_DISTANCE_METERS;

  return {
    isExtremeWeight,
    isExtremeReps,
    isExtremeDuration,
    isExtremeDistance,
    isAnyExtreme: isExtremeWeight || isExtremeReps || isExtremeDuration || isExtremeDistance,
  };
}

export function createEmptySetForTrackingMode(): SetLog {
  // Always keep canonical SetLog fields valid; mode-specific optional metrics are populated on input
  return { id: generateId(), weight: '', reps: '', done: true };
}

function buildInitialInputs(
  draft: SessionLog,
  unitSystem: UnitSystem,
  distanceUnit: DistanceUnit
): {
  weightInputs: Record<string, string>;
  durationInputs: Record<string, string>;
  distanceInputs: Record<string, string>;
} {
  const weightInputs: Record<string, string> = {};
  const durationInputs: Record<string, string> = {};
  const distanceInputs: Record<string, string> = {};

  Object.entries(draft.sets || {}).forEach(([exId, rows]) => {
    (rows as SetLog[]).forEach((row, idx) => {
      const key = `${exId}_${idx}`;
      weightInputs[key] = formatStoredWeightStringForInput(row.weight ?? '', unitSystem);
      durationInputs[key] =
        typeof row.durationSeconds === 'number' && Number.isFinite(row.durationSeconds)
          ? String(Math.round(row.durationSeconds))
          : '';
      distanceInputs[key] = formatStoredDistanceMetersForInput(row.distanceMeters, distanceUnit);
    });
  });

  return { weightInputs, durationInputs, distanceInputs };
}

function formatExtremeSetDescription(
  exName: string,
  setIndex: number,
  set: SetLog,
  flags: HistorySetExtremeFlags,
  unitSystem: UnitSystem,
  distanceUnit: DistanceUnit
): string {
  const parts: string[] = [];
  if (flags.isExtremeWeight) {
    parts.push(formatWeight(parseFloat(set.weight) || 0, unitSystem));
  }
  if (flags.isExtremeReps) {
    parts.push(`${set.reps} reps`);
  }
  if (flags.isExtremeDuration && typeof set.durationSeconds === 'number') {
    parts.push(formatDurationSeconds(set.durationSeconds));
  }
  if (flags.isExtremeDistance && typeof set.distanceMeters === 'number') {
    parts.push(formatDistance(set.distanceMeters, distanceUnit));
  }
  return `${exName} Set ${setIndex + 1}: ${parts.join(' · ')}`;
}

export interface ConfirmOptions {
  title: string;
  message: string;
  isDanger?: boolean;
}

export interface UseHistorySessionEditorParams {
  addLog: (logId: string, log: SessionLog) => Promise<AddLogResult>;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  unitSystem: UnitSystem;
  distanceUnit: DistanceUnit;
  onCloudSyncWarning?: (message: string) => void;
}

export function useHistorySessionEditor({
  addLog,
  confirm,
  exerciseMetaById,
  unitSystem,
  distanceUnit,
  onCloudSyncWarning,
}: UseHistorySessionEditorParams) {
  const [editingLogId, setEditingLogId] = useState<string | null>(null);
  const [editSessionState, setEditSessionState] = useState<SessionLog | null>(null);
  const [editWeightInputs, setEditWeightInputs] = useState<Record<string, string>>({});
  const [editDurationInputs, setEditDurationInputs] = useState<Record<string, string>>({});
  const [editDistanceInputs, setEditDistanceInputs] = useState<Record<string, string>>({});
  const [editVerified, setEditVerified] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const editVerifyCheckboxId = useId();

  const resetEditState = useCallback(() => {
    setEditingLogId(null);
    setEditSessionState(null);
    setEditWeightInputs({});
    setEditDurationInputs({});
    setEditDistanceInputs({});
    setEditVerified(false);
    setSaveError(null);
    setIsSaving(false);
  }, []);

  const startEdit = useCallback(
    (session: SessionLog): string => {
      const draft = JSON.parse(JSON.stringify(session)) as SessionLog;
      const { weightInputs, durationInputs, distanceInputs } = buildInitialInputs(
        draft,
        unitSystem,
        distanceUnit
      );
      setEditingLogId(session.id);
      setEditSessionState(draft);
      setEditWeightInputs(weightInputs);
      setEditDurationInputs(durationInputs);
      setEditDistanceInputs(distanceInputs);
      setEditVerified(false);
      setSaveError(null);
      setIsSaving(false);
      return session.id;
    },
    [unitSystem, distanceUnit]
  );

  const handleDurationChange = useCallback((rawVal: string) => {
    setSaveError(null);
    if (rawVal === '') {
      setEditSessionState((prev) => (prev ? { ...prev, durationMinutes: 0 } : null));
      return;
    }
    let val = parseInt(rawVal, 10) || 0;
    if (val < 0) val = 0;
    if (val > 600) val = 600;
    setEditSessionState((prev) => (prev ? { ...prev, durationMinutes: val } : null));
  }, []);

  const handleFieldChange = useCallback(
    (exId: string, setIndex: number, field: HistoryEditableSetField, rawVal: string) => {
      const inputKey = `${exId}_${setIndex}`;
      setSaveError(null);

      if (field === 'weight') {
        if (rawVal.length > 7) return;
        setEditWeightInputs((prev) => ({ ...prev, [inputKey]: rawVal }));
        const canonicalKg = parseWeightInputToCanonicalString(rawVal, unitSystem);
        setEditSessionState((prev) => {
          if (!prev) return null;
          const rows = (prev.sets[exId] as SetLog[]) || [];
          const nextRows = rows.map((curS, curI) =>
            curI === setIndex ? { ...curS, weight: canonicalKg } : curS
          );
          return { ...prev, sets: { ...prev.sets, [exId]: nextRows } };
        });
        return;
      }

      if (field === 'reps') {
        if (rawVal.length > 4 || !/^\d*$/.test(rawVal)) return;
        setEditSessionState((prev) => {
          if (!prev) return null;
          const rows = (prev.sets[exId] as SetLog[]) || [];
          const nextRows = rows.map((curS, curI) =>
            curI === setIndex ? { ...curS, reps: rawVal } : curS
          );
          return { ...prev, sets: { ...prev.sets, [exId]: nextRows } };
        });
        return;
      }

      if (field === 'durationSeconds') {
        if (rawVal.length > 6 || !/^\d*$/.test(rawVal)) return;
        setEditDurationInputs((prev) => ({ ...prev, [inputKey]: rawVal }));
        if (rawVal === '') {
          setEditSessionState((prev) => {
            if (!prev) return null;
            const rows = (prev.sets[exId] as SetLog[]) || [];
            const nextRows = rows.map((curS, curI) => {
              if (curI !== setIndex) return curS;
              const copy = { ...curS };
              delete copy.durationSeconds;
              return copy;
            });
            return { ...prev, sets: { ...prev.sets, [exId]: nextRows } };
          });
          return;
        }
        const parsedSec = parseStrictDurationSeconds(rawVal);
        if (parsedSec === undefined) return;
        setEditSessionState((prev) => {
          if (!prev) return null;
          const rows = (prev.sets[exId] as SetLog[]) || [];
          const nextRows = rows.map((curS, curI) =>
            curI === setIndex ? { ...curS, durationSeconds: parsedSec } : curS
          );
          return { ...prev, sets: { ...prev.sets, [exId]: nextRows } };
        });
        return;
      }

      if (field === 'distanceMeters') {
        if (rawVal.length > 8 || !/^\d*(\.\d*)?$/.test(rawVal)) return;
        setEditDistanceInputs((prev) => ({ ...prev, [inputKey]: rawVal }));
        if (rawVal === '') {
          setEditSessionState((prev) => {
            if (!prev) return null;
            const rows = (prev.sets[exId] as SetLog[]) || [];
            const nextRows = rows.map((curS, curI) => {
              if (curI !== setIndex) return curS;
              const copy = { ...curS };
              delete copy.distanceMeters;
              return copy;
            });
            return { ...prev, sets: { ...prev.sets, [exId]: nextRows } };
          });
          return;
        }
        const convertedMeters = parseDistanceInputToCanonicalMeters(rawVal, distanceUnit);
        const validMeters = parseStrictDistanceMeters(convertedMeters);
        if (validMeters === undefined) return;
        setEditSessionState((prev) => {
          if (!prev) return null;
          const rows = (prev.sets[exId] as SetLog[]) || [];
          const nextRows = rows.map((curS, curI) =>
            curI === setIndex ? { ...curS, distanceMeters: validMeters } : curS
          );
          return { ...prev, sets: { ...prev.sets, [exId]: nextRows } };
        });
      }
    },
    [unitSystem, distanceUnit]
  );

  const handleAddSet = useCallback(
    (exId: string) => {
      if (!editSessionState) return;
      setSaveError(null);
      const currentRows = (editSessionState.sets[exId] as SetLog[]) || [];
      const nextIndex = currentRows.length;
      const nextKey = `${exId}_${nextIndex}`;
      setEditSessionState({
        ...editSessionState,
        sets: {
          ...editSessionState.sets,
          [exId]: [...currentRows, createEmptySetForTrackingMode()],
        },
      });
      setEditWeightInputs((wPrev) => ({ ...wPrev, [nextKey]: '' }));
      setEditDurationInputs((dPrev) => ({ ...dPrev, [nextKey]: '' }));
      setEditDistanceInputs((distPrev) => ({ ...distPrev, [nextKey]: '' }));
    },
    [editSessionState]
  );

  const handleRemoveSet = useCallback(
    (exId: string, setIndex: number) => {
      if (!editSessionState) return;
      setSaveError(null);
      const updatedSets = ((editSessionState.sets[exId] as SetLog[]) || []).filter(
        (_, curI) => curI !== setIndex
      );
      const reindex = (
        prevMap: Record<string, string>,
        formatRow: (row: SetLog) => string
      ): Record<string, string> => {
        const next = { ...prevMap };
        Object.keys(next).forEach((k) => {
          if (k.startsWith(`${exId}_`)) delete next[k];
        });
        updatedSets.forEach((row, newIdx) => {
          next[`${exId}_${newIdx}`] = formatRow(row);
        });
        return next;
      };
      setEditSessionState({
        ...editSessionState,
        sets: {
          ...editSessionState.sets,
          [exId]: updatedSets,
        },
      });
      setEditWeightInputs((wPrev) =>
        reindex(wPrev, (row) => formatStoredWeightStringForInput(row.weight ?? '', unitSystem))
      );
      setEditDurationInputs((dPrev) =>
        reindex(dPrev, (row) =>
          typeof row.durationSeconds === 'number' && Number.isFinite(row.durationSeconds)
            ? String(Math.round(row.durationSeconds))
            : ''
        )
      );
      setEditDistanceInputs((distPrev) =>
        reindex(distPrev, (row) =>
          formatStoredDistanceMetersForInput(row.distanceMeters, distanceUnit)
        )
      );
    },
    [editSessionState, unitSystem, distanceUnit]
  );

  const handleVerificationChange = useCallback((verified: boolean) => {
    setEditVerified(verified);
    if (verified) {
      setSaveError(null);
    }
  }, []);

  const handleSaveEdit = useCallback(async (): Promise<{ saved: boolean }> => {
    if (!editSessionState || !editingLogId || isSaving) {
      return { saved: false };
    }

    if (!editVerified) {
      await confirm({
        title: 'Verification Required',
        message:
          'Please click the checkbox below to verify these alterations before confirming modifications.',
      });
      return { saved: false };
    }

    const extremeSets: string[] = [];
    Object.entries(editSessionState.sets).forEach(([exId, sets]) => {
      const snap = editSessionState.exerciseSnapshots?.[exId];
      const performedDefId = snap?.exerciseDefinitionId || exId;
      const meta = exerciseMetaById.get(performedDefId);
      const exName = snap?.name || meta?.name || 'Deleted or Custom Exercise';
      const trackingMode = resolveHistoricalTrackingMode(snap, meta);

      (sets as SetLog[]).forEach((s, idx) => {
        const flags = getHistorySetExtremeFlags(s, trackingMode);
        if (flags.isAnyExtreme) {
          extremeSets.push(
            formatExtremeSetDescription(exName, idx, s, flags, unitSystem, distanceUnit)
          );
        }
      });
    });

    if (extremeSets.length > 0) {
      const textLines = extremeSets.map((e) => `• ${e}`).join('\n');
      const proceed = await confirm({
        title: 'Abnormal Tracking Warning',
        message: `Abnormally high parameters detected:\n${textLines}\n\nProceed only if these are genuine, intentional data edits and NOT typos.`,
        isDanger: true,
      });
      if (!proceed) return { saved: false };
    }

    setIsSaving(true);
    setSaveError(null);

    let result: AddLogResult | undefined;
    try {
      result = await addLog(editingLogId, editSessionState);
    } catch (err: unknown) {
      const errMsg =
        err instanceof Error ? err.message : 'Could not save changes locally. Please try again.';
      setSaveError(errMsg);
      setIsSaving(false);
      return { saved: false };
    }

    if (!result || result.success !== true || result.localPersisted !== true) {
      setSaveError(
        result?.error || 'Could not save changes locally. Your edits are still open — please try again.'
      );
      setIsSaving(false);
      return { saved: false };
    }

    haptics.success();
    resetEditState();

    if (result.cloudAttempted && !result.cloudPersisted) {
      onCloudSyncWarning?.('Saved locally, but cloud sync failed.');
    }

    return { saved: true };
  }, [
    editSessionState,
    editingLogId,
    isSaving,
    editVerified,
    confirm,
    exerciseMetaById,
    unitSystem,
    distanceUnit,
    addLog,
    resetEditState,
    onCloudSyncWarning,
  ]);

  const handleDiscardEdit = useCallback(() => {
    resetEditState();
  }, [resetEditState]);

  return {
    editingLogId,
    editSessionState,
    editWeightInputs,
    editDurationInputs,
    editDistanceInputs,
    editVerified,
    editVerifyCheckboxId,
    saveError,
    isSaving,
    startEdit,
    resetEditState,
    handleDurationChange,
    handleFieldChange,
    handleAddSet,
    handleRemoveSet,
    handleVerificationChange,
    handleSaveEdit,
    handleDiscardEdit,
  };
}
