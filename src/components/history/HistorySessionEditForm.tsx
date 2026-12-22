import React from 'react';
import { AlertCircle, Plus, X } from 'lucide-react';
import { DistanceUnit, SessionLog, SetLog, UnitSystem } from '../../types/fitness';
import { ResolvedExerciseMeta, resolveHistoricalTrackingMode } from '../../utils/exerciseResolver';
import {
  formatStoredDistanceMetersForInput,
  formatStoredWeightStringForInput,
  formatWeight,
} from '../../utils/unitConversion';
import { cn } from '../../lib/utils';
import {
  Button,
  Checkbox,
  Input,
  BORDER,
  CONTROL_HEIGHT,
  RADIUS,
  SURFACE,
  TYPOGRAPHY,
} from '../ui';
import {
  EXTREME_DISTANCE_METERS,
  EXTREME_DURATION_SECONDS,
  EXTREME_REPS,
  EXTREME_WEIGHT_KG,
  HistoryEditableSetField,
  getHistorySetExtremeFlags,
} from './useHistorySessionEditor';

export interface HistorySessionEditFormProps {
  editSessionState: SessionLog;
  editWeightInputs: Record<string, string>;
  editDurationInputs: Record<string, string>;
  editDistanceInputs: Record<string, string>;
  editVerified: boolean;
  editVerifyCheckboxId: string;
  saveError: string | null;
  isSaving: boolean;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  unitSystem: UnitSystem;
  distanceUnit: DistanceUnit;
  unitLabel: string;
  onDurationChange: (rawVal: string) => void;
  onFieldChange: (
    exId: string,
    setIndex: number,
    field: HistoryEditableSetField,
    rawVal: string
  ) => void;
  onAddSet: (exId: string) => void;
  onRemoveSet: (exId: string, setIndex: number) => void;
  onVerificationChange: (verified: boolean) => void;
  onSaveEdit: () => void;
  onDiscard: () => void;
}

export const HistorySessionEditForm: React.FC<HistorySessionEditFormProps> = ({
  editSessionState,
  editWeightInputs,
  editDurationInputs,
  editDistanceInputs,
  editVerified,
  editVerifyCheckboxId,
  saveError,
  isSaving,
  exerciseMetaById,
  unitSystem,
  distanceUnit,
  unitLabel,
  onDurationChange,
  onFieldChange,
  onAddSet,
  onRemoveSet,
  onVerificationChange,
  onSaveEdit,
  onDiscard,
}) => {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-orange-400")}>
          Modifying Session Logs
        </h4>
        <div className="w-32">
          <Input
            type="number"
            size="sm"
            suffix="min"
            aria-label="Session duration in minutes"
            value={editSessionState.durationMinutes}
            onChange={(e) => onDurationChange(e.target.value)}
            className="text-center font-mono"
          />
        </div>
      </div>

      <div className="space-y-6">
        {Object.entries(editSessionState.sets).map(([exId, sets]) => {
          const snap = editSessionState.exerciseSnapshots?.[exId];
          const performedDefId = snap?.exerciseDefinitionId || exId;
          const meta = exerciseMetaById.get(performedDefId);
          const plannedMeta = snap?.plannedExerciseDefinitionId
            ? exerciseMetaById.get(snap.plannedExerciseDefinitionId)
            : undefined;
          const exName = snap?.name || meta?.name || 'Deleted or Custom Exercise';
          const trackingMode = resolveHistoricalTrackingMode(snap, meta);

          const isSingleMetricMode =
            trackingMode === 'reps_only' ||
            trackingMode === 'duration' ||
            trackingMode === 'distance';

          const gridClass = isSingleMetricMode
            ? "grid grid-cols-[20px_minmax(0,1fr)_44px] gap-1.5 sm:grid-cols-[36px_1fr_44px] sm:gap-2.5 items-center"
            : "grid grid-cols-[20px_minmax(0,1fr)_minmax(0,1fr)_44px] gap-1.5 sm:grid-cols-[36px_1fr_1fr_44px] sm:gap-2.5 items-center";

          const singleMetricLabel =
            trackingMode === 'duration'
              ? 'Duration (s)'
              : trackingMode === 'distance'
                ? `Distance (${distanceUnit.toUpperCase()})`
                : 'Reps';

          return (
            <div
              key={exId}
              className={cn(
                "border p-3 sm:p-5 space-y-4 text-zinc-300",
                SURFACE.subtle,
                BORDER.standard,
                RADIUS.card
              )}
            >
              <div className="flex items-center gap-2 flex-wrap">
                <span className="w-2 h-2 rounded-full bg-orange-500" />
                <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-xs sm:text-sm text-white")}>
                  {exName}
                </h5>
                {snap?.isSubstitution && plannedMeta && !plannedMeta.isUnknown && (
                  <span className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                    Swapped from {plannedMeta.name}
                  </span>
                )}
                {trackingMode === 'unknown' && (
                  <span className={cn(TYPOGRAPHY.micro, "text-amber-400")}>
                    Unknown tracking mode
                  </span>
                )}
              </div>

              <div className={cn(gridClass, TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                <span className="text-center font-bold">Set</span>
                {isSingleMetricMode ? (
                  <span className="text-center font-bold">{singleMetricLabel}</span>
                ) : (
                  <>
                    <span className="text-center font-bold">Weight ({unitLabel.toUpperCase()})</span>
                    <span className="text-center font-bold">Reps</span>
                  </>
                )}
                <span className="text-center font-bold">Del</span>
              </div>

              <div className="space-y-2.5">
                {(sets as SetLog[]).map((s, idx) => {
                  const extreme = getHistorySetExtremeFlags(s, trackingMode);
                  const inputKey = `${exId}_${idx}`;
                  const weightInputValue =
                    editWeightInputs[inputKey] ??
                    formatStoredWeightStringForInput(s.weight ?? '', unitSystem);
                  const durationInputValue =
                    editDurationInputs[inputKey] ??
                    (typeof s.durationSeconds === 'number' && Number.isFinite(s.durationSeconds)
                      ? String(Math.round(s.durationSeconds))
                      : '');
                  const distanceInputValue =
                    editDistanceInputs[inputKey] ??
                    formatStoredDistanceMetersForInput(s.distanceMeters, distanceUnit);

                  const warningMessages: string[] = [];
                  if (extreme.isExtremeWeight) {
                    warningMessages.push(`Weight exceeds ${formatWeight(EXTREME_WEIGHT_KG, unitSystem)}.`);
                  }
                  if (extreme.isExtremeReps) {
                    warningMessages.push(`Reps exceed ${EXTREME_REPS}.`);
                  }
                  if (extreme.isExtremeDuration) {
                    warningMessages.push(`Duration exceeds ${Math.round(EXTREME_DURATION_SECONDS / 60)} min.`);
                  }
                  if (extreme.isExtremeDistance) {
                    warningMessages.push(`Distance exceeds ${distanceUnit === 'mi' ? '62.1 mi' : `${EXTREME_DISTANCE_METERS / 1000} km`}.`);
                  }

                  return (
                    <div
                      key={s.id ? `edit-set-${s.id}-${idx}` : `edit-set-${exId}-${idx}`}
                      className="space-y-1.5"
                    >
                      <div className={gridClass}>
                        <span className="font-mono text-xs text-zinc-400 text-center font-bold tabular-nums">
                          {idx + 1}
                        </span>

                        {trackingMode === 'duration' ? (
                          <Input
                            type="number"
                            variant="standard"
                            size="md"
                            placeholder="0"
                            value={durationInputValue}
                            onChange={(e) =>
                              onFieldChange(exId, idx, 'durationSeconds', e.target.value)
                            }
                            aria-label={`Set ${idx + 1} duration`}
                            className={cn(
                              "text-center text-xs",
                              extreme.isExtremeDuration && "border-amber-500 text-amber-400 font-bold"
                            )}
                          />
                        ) : trackingMode === 'distance' ? (
                          <Input
                            type="number"
                            variant="standard"
                            size="md"
                            placeholder="0"
                            value={distanceInputValue}
                            onChange={(e) =>
                              onFieldChange(exId, idx, 'distanceMeters', e.target.value)
                            }
                            aria-label={`Set ${idx + 1} distance`}
                            className={cn(
                              "text-center text-xs",
                              extreme.isExtremeDistance && "border-amber-500 text-amber-400 font-bold"
                            )}
                          />
                        ) : trackingMode === 'reps_only' ? (
                          <Input
                            type="number"
                            variant="standard"
                            size="md"
                            placeholder="0"
                            value={s.reps}
                            onChange={(e) => onFieldChange(exId, idx, 'reps', e.target.value)}
                            aria-label={`Set ${idx + 1} reps`}
                            className={cn(
                              "text-center text-xs",
                              extreme.isExtremeReps && "border-amber-500 text-amber-400 font-bold"
                            )}
                          />
                        ) : (
                          <>
                            <Input
                              type="number"
                              variant="standard"
                              size="md"
                              placeholder="0"
                              value={weightInputValue}
                              onChange={(e) => onFieldChange(exId, idx, 'weight', e.target.value)}
                              aria-label={`Set ${idx + 1} weight`}
                              className={cn(
                                "text-center text-xs",
                                extreme.isExtremeWeight && "border-amber-500 text-amber-400 font-bold"
                              )}
                            />
                            <Input
                              type="number"
                              variant="standard"
                              size="md"
                              placeholder="0"
                              value={s.reps}
                              onChange={(e) => onFieldChange(exId, idx, 'reps', e.target.value)}
                              aria-label={`Set ${idx + 1} reps`}
                              className={cn(
                                "text-center text-xs",
                                extreme.isExtremeReps && "border-amber-500 text-amber-400 font-bold"
                              )}
                            />
                          </>
                        )}

                        <div className="flex items-center justify-center">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            icon={<X size={14} />}
                            onClick={() => onRemoveSet(exId, idx)}
                            className="relative after:content-[''] after:absolute after:-inset-0.5 hover:text-red-400"
                            aria-label="Remove set"
                            title="Remove set"
                          />
                        </div>
                      </div>

                      {trackingMode === 'unknown' &&
                        (s.durationSeconds !== undefined || s.distanceMeters !== undefined) && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pl-6 sm:pl-11 pr-11">
                            {s.durationSeconds !== undefined && (
                              <Input
                                type="number"
                                size="sm"
                                suffix="s"
                                value={durationInputValue}
                                onChange={(e) =>
                                  onFieldChange(exId, idx, 'durationSeconds', e.target.value)
                                }
                                aria-label={`Set ${idx + 1} duration`}
                                className={cn(
                                  "text-center text-xs",
                                  extreme.isExtremeDuration && "border-amber-500 text-amber-400 font-bold"
                                )}
                              />
                            )}
                            {s.distanceMeters !== undefined && (
                              <Input
                                type="number"
                                size="sm"
                                suffix={distanceUnit}
                                value={distanceInputValue}
                                onChange={(e) =>
                                  onFieldChange(exId, idx, 'distanceMeters', e.target.value)
                                }
                                aria-label={`Set ${idx + 1} distance`}
                                className={cn(
                                  "text-center text-xs",
                                  extreme.isExtremeDistance && "border-amber-500 text-amber-400 font-bold"
                                )}
                              />
                            )}
                          </div>
                        )}

                      {extreme.isAnyExtreme && (
                        <div
                          className={cn(
                            "ml-9 p-2 bg-amber-500/10 border border-amber-500/20 text-amber-400",
                            RADIUS.button,
                            TYPOGRAPHY.micro
                          )}
                        >
                          ⚠️ Unusual volume bounds: {warningMessages.join(' ')} Check typographical mistakes.
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <Button
                variant="outline"
                size="sm"
                fullWidth
                icon={<Plus size={13} />}
                onClick={() => onAddSet(exId)}
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0 py-2.5 border-dashed")}
              >
                Add Set
              </Button>
            </div>
          );
        })}
      </div>

      <div className={cn("p-3 sm:p-4 border text-zinc-300", SURFACE.recessed, BORDER.standard, RADIUS.card)}>
        <Checkbox
          id={editVerifyCheckboxId}
          checked={editVerified}
          onChange={(e) => onVerificationChange(e.target.checked)}
          containerClassName="w-full"
          label={
            <span>
              I verify that these data alterations are{' '}
              <strong className="text-white">intentional, accurate, and correct</strong>. I want to sync
              updates securely to my history archives.
            </span>
          }
        />
      </div>

      {saveError && (
        <div
          role="alert"
          data-testid="history-edit-save-error"
          className={cn(
            "p-3 border border-red-500/30 bg-red-500/10 text-red-300 flex items-start gap-2",
            RADIUS.card,
            TYPOGRAPHY.bodySecondary
          )}
        >
          <AlertCircle size={15} className="shrink-0 mt-0.5 text-red-400" aria-hidden="true" />
          <span>{saveError}</span>
        </div>
      )}

      <div className="flex items-center gap-3">
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={!editVerified || isSaving}
          onClick={onSaveEdit}
        >
          {isSaving ? 'Saving…' : 'Confirm Modifications'}
        </Button>
        <Button
          variant="outline"
          size="lg"
          disabled={isSaving}
          onClick={onDiscard}
        >
          Discard
        </Button>
      </div>
    </div>
  );
};
