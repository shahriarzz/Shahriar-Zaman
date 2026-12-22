import React from 'react';
import { Plus, X } from 'lucide-react';
import { SessionLog, SetLog, UnitSystem } from '../../types/fitness';
import { ResolvedExerciseMeta } from '../../utils/exerciseResolver';
import { generateId } from '../../utils/fitnessHelpers';
import {
  formatStoredWeightStringForInput,
  formatWeight,
  parseWeightInputToCanonicalString,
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

export interface HistorySessionEditFormProps {
  editSessionState: SessionLog;
  editWeightInputs: Record<string, string>;
  editVerified: boolean;
  editVerifyCheckboxId: string;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  unitSystem: UnitSystem;
  unitLabel: string;
  setEditSessionState: React.Dispatch<React.SetStateAction<SessionLog | null>>;
  setEditWeightInputs: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setEditVerified: React.Dispatch<React.SetStateAction<boolean>>;
  onSaveEdit: () => void;
  onDiscard: () => void;
}

export const HistorySessionEditForm: React.FC<HistorySessionEditFormProps> = ({
  editSessionState,
  editWeightInputs,
  editVerified,
  editVerifyCheckboxId,
  exerciseMetaById,
  unitSystem,
  unitLabel,
  setEditSessionState,
  setEditWeightInputs,
  setEditVerified,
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
            value={editSessionState.durationMinutes}
            onChange={(e) => {
              const rawVal = e.target.value;
              if (rawVal === '') {
                setEditSessionState((prev) =>
                  prev ? { ...prev, durationMinutes: 0 } : null
                );
                return;
              }
              let val = parseInt(rawVal, 10) || 0;
              if (val < 0) val = 0;
              if (val > 600) val = 600;
              setEditSessionState((prev) =>
                prev ? { ...prev, durationMinutes: val } : null
              );
            }}
            className="text-center font-mono"
          />
        </div>
      </div>

      <div className="space-y-6">
        {Object.entries(editSessionState.sets).map(([exId, sets]) => {
          const snap = editSessionState.exerciseSnapshots?.[exId];
          const performedDefId = snap?.exerciseDefinitionId || exId;
          const meta = exerciseMetaById.get(performedDefId);
          const exName = snap?.name || meta?.name || 'Deleted or Custom Exercise';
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
                {snap?.isSubstitution && snap.substitutedFromName && (
                  <span className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                    Swapped from {snap.substitutedFromName}
                  </span>
                )}
              </div>

              <div className={cn("grid grid-cols-[20px_minmax(0,1fr)_minmax(0,1fr)_44px] gap-1.5 sm:grid-cols-[36px_1fr_1fr_44px] sm:gap-2.5 items-center", TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                <span className="text-center font-bold">Set</span>
                <span className="text-center font-bold">Weight ({unitLabel.toUpperCase()})</span>
                <span className="text-center font-bold">Reps</span>
                <span className="text-center font-bold">Del</span>
              </div>

              <div className="space-y-2.5">
                {(sets as SetLog[]).map((s, idx) => {
                  const isExtremeW = (parseFloat(s.weight) || 0) > 500;
                  const isExtremeR = (parseInt(s.reps, 10) || 0) > 100;
                  const isSetExtreme = isExtremeW || isExtremeR;
                  const weightInputKey = `${exId}_${idx}`;
                  const weightInputValue =
                    editWeightInputs[weightInputKey] ??
                    formatStoredWeightStringForInput(s.weight, unitSystem);

                  return (
                    <div
                      key={s.id ? `edit-set-${s.id}-${idx}` : `edit-set-${exId}-${idx}`}
                      className="space-y-1.5"
                    >
                      <div className="grid grid-cols-[20px_minmax(0,1fr)_minmax(0,1fr)_44px] gap-1.5 sm:grid-cols-[36px_1fr_1fr_44px] sm:gap-2.5 items-center">
                        <span className="font-mono text-xs text-zinc-400 text-center font-bold tabular-nums">
                          {idx + 1}
                        </span>
                        <Input
                          type="number"
                          variant="standard"
                          size="md"
                          placeholder="0"
                          value={weightInputValue}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val.length > 7) return;
                            setEditWeightInputs((prev) => ({
                              ...prev,
                              [weightInputKey]: val,
                            }));
                            const canonicalKg = parseWeightInputToCanonicalString(val, unitSystem);
                            setEditSessionState((prev) => {
                              if (!prev) return null;
                              const newSets = { ...prev.sets };
                              newSets[exId] = (newSets[exId] as SetLog[]).map((curS, curI) =>
                                curI === idx ? { ...curS, weight: canonicalKg } : curS
                              );
                              return { ...prev, sets: newSets };
                            });
                          }}
                          aria-label={`Set ${idx + 1} weight`}
                          className={cn(
                            "text-center text-xs",
                            isExtremeW && "border-amber-500 text-amber-400 font-bold"
                          )}
                        />
                        <Input
                          type="number"
                          variant="standard"
                          size="md"
                          placeholder="0"
                          value={s.reps}
                          onChange={(e) => {
                            const val = e.target.value;
                            if (val.length > 4 || !/^\d*$/.test(val)) return;
                            setEditSessionState((prev) => {
                              if (!prev) return null;
                              const newSets = { ...prev.sets };
                              newSets[exId] = (newSets[exId] as SetLog[]).map((curS, curI) =>
                                curI === idx ? { ...curS, reps: val } : curS
                              );
                              return { ...prev, sets: newSets };
                            });
                          }}
                          aria-label={`Set ${idx + 1} reps`}
                          className={cn(
                            "text-center text-xs",
                            isExtremeR && "border-amber-500 text-amber-400 font-bold"
                          )}
                        />
                        <div className="flex items-center justify-center">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            icon={<X size={14} />}
                            onClick={() => {
                              const updatedSets = (editSessionState.sets[exId] as SetLog[]).filter(
                                (_, curI) => curI !== idx
                              );
                              setEditSessionState((prev) => {
                                if (!prev) return null;
                                const newSets = { ...prev.sets };
                                newSets[exId] = updatedSets;
                                return { ...prev, sets: newSets };
                              });
                              setEditWeightInputs((prev) => {
                                const next = { ...prev };
                                Object.keys(next).forEach((k) => {
                                  if (k.startsWith(`${exId}_`)) delete next[k];
                                });
                                updatedSets.forEach((row, newIdx) => {
                                  next[`${exId}_${newIdx}`] = formatStoredWeightStringForInput(row.weight, unitSystem);
                                });
                                return next;
                              });
                            }}
                            className="relative after:content-[''] after:absolute after:-inset-0.5 hover:text-red-400"
                            aria-label="Remove set"
                            title="Remove set"
                          />
                        </div>
                      </div>

                      {isSetExtreme && (
                        <div
                          className={cn(
                            "ml-9 p-2 bg-amber-500/10 border border-amber-500/20 text-amber-400",
                            RADIUS.button,
                            TYPOGRAPHY.micro
                          )}
                        >
                          ⚠️ Unusual volume bounds: {isExtremeW ? `Weight exceeds ${formatWeight(500, unitSystem)}.` : ''}{' '}
                          {isExtremeR ? 'Reps exceed 100.' : ''} Check typographical mistakes.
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
                onClick={() => {
                  const currentRows = (editSessionState.sets[exId] as SetLog[]) || [];
                  const nextIndex = currentRows.length;
                  setEditSessionState((prev) => {
                    if (!prev) return null;
                    const newSets = { ...prev.sets };
                    newSets[exId] = [
                      ...currentRows,
                      { id: generateId(), weight: '', reps: '', done: true },
                    ];
                    return { ...prev, sets: newSets };
                  });
                  setEditWeightInputs((prev) => ({
                    ...prev,
                    [`${exId}_${nextIndex}`]: '',
                  }));
                }}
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
          onChange={(e) => setEditVerified(e.target.checked)}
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

      <div className="flex items-center gap-3">
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={!editVerified}
          onClick={onSaveEdit}
        >
          Confirm Modifications
        </Button>
        <Button
          variant="outline"
          size="lg"
          onClick={onDiscard}
        >
          Discard
        </Button>
      </div>
    </div>
  );
};
