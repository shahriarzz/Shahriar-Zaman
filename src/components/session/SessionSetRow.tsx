import React from 'react';
import { CheckCircle2, Trash2 } from 'lucide-react';
import {
  DistanceUnit,
  ExerciseTrackingMode,
  SetLog,
  SetPrescription,
  SetType,
  UnitSystem,
} from '../../types/fitness';
import {
  parseStrictReps,
  parseStrictRir,
  parseStrictRpe,
  parseStrictWeight,
} from '../../utils/fitnessCalculations';
import {
  convertDistanceForDisplay,
  convertDistanceInputToMeters,
  convertWeightForDisplay,
  formatDistance,
  formatStoredWeightStringForInput,
  formatWeight,
  parseWeightInputToCanonicalString,
  roundWeightForDisplay,
} from '../../utils/unitConversion';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import { Button, Input } from '../ui';
import { BORDER, CONTROL_HEIGHT, RADIUS, SURFACE, TRANSITION, TYPOGRAPHY } from '../../styles/tokens';

export type SetInputField = 'weight' | 'reps';

export interface SetInputFocusTarget {
  assignmentKey: string;
  setKey: string;
  field: SetInputField;
}

const SET_TYPE_SHORT: Record<SetType, string> = {
  working: 'W',
  warmup: 'WU',
  drop: 'D',
  failure: 'F',
  amrap: 'A',
};

const SET_TYPE_OPTIONS: { value: SetType; label: string }[] = [
  { value: 'working', label: 'Work' },
  { value: 'warmup', label: 'Warmup' },
  { value: 'drop', label: 'Drop' },
  { value: 'failure', label: 'Fail' },
  { value: 'amrap', label: 'AMRAP' },
];

export interface SessionSetRowProps {
  assignmentKey: string;
  set: SetLog;
  setIndex: number;
  totalSetsInExercise: number;
  trackingMode: ExerciseTrackingMode;
  unitSystem: UnitSystem;
  distanceUnit: DistanceUnit;
  unitLabel: string;
  weightPlaceholder: string;
  weightAriaLabelSuffix: string;
  prescriptionHint?: SetPrescription;
  isFlashing: boolean;
  isOptionsOpen: boolean;
  isLastExercise: boolean;
  localWeightDraft?: string;
  localDistanceDraft?: string;
  onSetLocalWeightDraft: (setKey: string, value: string | undefined) => void;
  onSetLocalDistanceDraft: (setKey: string, value: string | undefined) => void;
  onFocusField: (fieldId: string | null) => void;
  onToggleOptions: (setIndex: number) => void;
  onToggleDone: (assignmentKey: string, setIndex: number, currentDone: boolean) => void;
  onUpdateSet: (
    assignmentKey: string,
    setIndex: number,
    field: keyof SetLog,
    value: string | number | boolean | undefined
  ) => void;
  onDeleteSet: (assignmentKey: string, setIndex: number) => void;
  registerInput?: (assignmentKey: string, setKey: string, field: SetInputField, el: HTMLInputElement | null) => void;
  onInputEnter?: (assignmentKey: string, setIndex: number, field: SetInputField) => boolean;
  onInputFocus?: () => void;
}

export const SessionSetRow: React.FC<SessionSetRowProps> = ({
  assignmentKey,
  set: s,
  setIndex: si,
  totalSetsInExercise,
  trackingMode,
  unitSystem,
  distanceUnit,
  unitLabel,
  weightPlaceholder,
  weightAriaLabelSuffix,
  prescriptionHint,
  isFlashing,
  isOptionsOpen,
  isLastExercise,
  localWeightDraft,
  localDistanceDraft,
  onSetLocalWeightDraft,
  onSetLocalDistanceDraft,
  onFocusField,
  onToggleOptions,
  onToggleDone,
  onUpdateSet,
  onDeleteSet,
  registerInput,
  onInputEnter,
  onInputFocus,
}) => {
  const setKey = s.id || String(si);
  const parsedW = parseStrictWeight(s.weight, 0, 5000);
  const parsedR = parseStrictReps(s.reps, 0, 1000);
  const isExtremeWeight = parsedW !== null && parsedW > 500;
  const isExtremeReps = parsedR !== null && parsedR > 100;
  const isExtreme = isExtremeWeight || isExtremeReps;
  const isFinalWorkoutSet = isLastExercise && si === totalSetsInExercise - 1;
  const hasSetMeta =
    (s.setType && s.setType !== 'working') ||
    s.rpe !== undefined ||
    s.rir !== undefined;

  const weightDisplayValue =
    localWeightDraft !== undefined
      ? localWeightDraft
      : formatStoredWeightStringForInput(s.weight, unitSystem);

  const distanceDisplayValue =
    localDistanceDraft !== undefined
      ? localDistanceDraft
      : s.distanceMeters !== undefined && s.distanceMeters > 0
        ? String(Math.round(convertDistanceForDisplay(s.distanceMeters, distanceUnit) * 100) / 100)
        : '';

  return (
    <div
      className={cn(
        "space-y-1.5 px-0 sm:px-2 py-1",
        TRANSITION.colors,
        RADIUS.card,
        isFlashing ? "bg-emerald-500/10" : "bg-transparent"
      )}
    >
      <div className="grid grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_44px_44px] sm:grid-cols-[40px_1fr_1fr_60px_45px] gap-1 sm:gap-3 items-center">
        <button
          type="button"
          onClick={() => onToggleOptions(si)}
          aria-expanded={isOptionsOpen}
          aria-label={`Set ${si + 1} options`}
          title="Set type & RPE/RIR"
          className={cn(
            TYPOGRAPHY.metadata,
            CONTROL_HEIGHT.touchTarget,
            RADIUS.button,
            TRANSITION.colors,
            "sm:min-h-[36px] sm:min-w-[40px] flex items-center justify-center text-center tabular-nums cursor-pointer hover:text-orange-400",
            hasSetMeta ? "text-orange-400 font-bold" : "text-zinc-400"
          )}
        >
          {s.setType && s.setType !== 'working' ? SET_TYPE_SHORT[s.setType] : si + 1}
        </button>

        {/* Primary Column (Weight in kg/lbs, or Duration seconds, or Distance) */}
        {trackingMode === 'duration' ? (
          <Input
            ref={registerInput ? (el) => registerInput(assignmentKey, setKey, 'weight', el) : undefined}
            type="number"
            variant="standard"
            size="lg"
            placeholder={prescriptionHint?.targetDurationSeconds !== undefined ? String(prescriptionHint.targetDurationSeconds) : 'sec'}
            value={s.durationSeconds !== undefined ? String(s.durationSeconds) : ''}
            inputMode="numeric"
            enterKeyHint="next"
            onFocus={onInputFocus}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onInputEnter?.(assignmentKey, si, 'weight')) {
                e.preventDefault();
              }
            }}
            onChange={(e) => {
              const raw = e.target.value.trim();
              if (!raw) {
                onUpdateSet(assignmentKey, si, 'durationSeconds', undefined);
                return;
              }
              if (/^\d+$/.test(raw)) {
                const num = Number(raw);
                if (num >= 0 && num <= 86400) {
                  onUpdateSet(assignmentKey, si, 'durationSeconds', num);
                }
              }
            }}
            aria-label={`Set ${si + 1} ${weightAriaLabelSuffix}`}
            className={cn(
              "text-center font-mono tabular-nums px-1 sm:px-3",
              s.done && "border-emerald-500/25 text-zinc-200"
            )}
          />
        ) : trackingMode === 'distance' ? (
          <Input
            ref={registerInput ? (el) => registerInput(assignmentKey, setKey, 'weight', el) : undefined}
            type="number"
            variant="standard"
            size="lg"
            placeholder={
              prescriptionHint?.targetDistanceMeters !== undefined
                ? String(Math.round(convertDistanceForDisplay(prescriptionHint.targetDistanceMeters, distanceUnit) * 100) / 100)
                : distanceUnit
            }
            value={distanceDisplayValue}
            inputMode="decimal"
            enterKeyHint="next"
            onFocus={() => {
              onFocusField(`${setKey}:distance`);
              onInputFocus?.();
            }}
            onBlur={() => {
              onFocusField(null);
              onSetLocalDistanceDraft(setKey, undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onInputEnter?.(assignmentKey, si, 'weight')) {
                e.preventDefault();
              }
            }}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw.length > 7 || !/^\d*\.?\d*$/.test(raw)) return;
              onSetLocalDistanceDraft(setKey, raw);
              if (!raw) {
                onUpdateSet(assignmentKey, si, 'distanceMeters', undefined);
                return;
              }
              if (/^\d+(\.\d+)?$/.test(raw)) {
                const meters = Math.round(convertDistanceInputToMeters(Number(raw), distanceUnit));
                if (meters >= 0 && meters <= 500000) {
                  onUpdateSet(assignmentKey, si, 'distanceMeters', meters);
                }
              }
            }}
            aria-label={`Set ${si + 1} ${weightAriaLabelSuffix}`}
            className={cn(
              "text-center font-mono tabular-nums px-1 sm:px-3",
              s.done && "border-emerald-500/25 text-zinc-200"
            )}
          />
        ) : (
          <Input
            ref={registerInput ? (el) => registerInput(assignmentKey, setKey, 'weight', el) : undefined}
            type="number"
            variant="standard"
            size="lg"
            placeholder={
              prescriptionHint?.targetWeightKg !== undefined
                ? String(roundWeightForDisplay(convertWeightForDisplay(prescriptionHint.targetWeightKg, unitSystem), 1))
                : weightPlaceholder
            }
            value={weightDisplayValue}
            inputMode="decimal"
            enterKeyHint="next"
            onFocus={() => {
              onFocusField(`${setKey}:weight`);
              onInputFocus?.();
            }}
            onBlur={() => {
              onFocusField(null);
              onSetLocalWeightDraft(setKey, undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (onInputEnter?.(assignmentKey, si, 'weight')) {
                  e.preventDefault();
                }
              }
            }}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw.length > 8 || !/^\d*\.?\d*$/.test(raw)) return;
              onSetLocalWeightDraft(setKey, raw);
              if (raw === '') {
                onUpdateSet(assignmentKey, si, 'weight', '');
                return;
              }
              const cleaned = raw.endsWith('.') ? raw.slice(0, -1) : raw;
              if (cleaned === '') {
                onUpdateSet(assignmentKey, si, 'weight', '');
                return;
              }
              const canonicalKg = parseWeightInputToCanonicalString(cleaned, unitSystem);
              onUpdateSet(assignmentKey, si, 'weight', canonicalKg);
            }}
            aria-label={`Set ${si + 1} ${weightAriaLabelSuffix}`}
            className={cn(
              "text-center font-mono tabular-nums px-1 sm:px-3",
              isExtremeWeight && "border-amber-500/80 text-amber-400 focus:border-amber-400",
              !isExtremeWeight && s.done && "border-emerald-500/25 text-zinc-200"
            )}
          />
        )}

        {/* Secondary Column (Reps, or Duration seconds for distance, or Optional load for duration) */}
        {trackingMode === 'duration' ? (
          <Input
            ref={registerInput ? (el) => registerInput(assignmentKey, setKey, 'reps', el) : undefined}
            type="number"
            variant="standard"
            size="lg"
            placeholder={`opt.${unitLabel}`}
            value={weightDisplayValue}
            inputMode="decimal"
            enterKeyHint={isFinalWorkoutSet ? 'done' : 'next'}
            onFocus={onInputFocus}
            onBlur={() => {
              onSetLocalWeightDraft(setKey, undefined);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onInputEnter?.(assignmentKey, si, 'reps')) {
                e.preventDefault();
              }
            }}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw.length > 8 || !/^\d*\.?\d*$/.test(raw)) return;
              onSetLocalWeightDraft(setKey, raw);
              const cleaned = raw.endsWith('.') ? raw.slice(0, -1) : raw;
              onUpdateSet(
                assignmentKey,
                si,
                'weight',
                cleaned ? parseWeightInputToCanonicalString(cleaned, unitSystem) : ''
              );
            }}
            aria-label={`Set ${si + 1} optional load`}
            className={cn(
              "text-center font-mono tabular-nums px-1 sm:px-3",
              s.done && "border-emerald-500/25 text-zinc-200"
            )}
          />
        ) : trackingMode === 'distance' ? (
          <Input
            ref={registerInput ? (el) => registerInput(assignmentKey, setKey, 'reps', el) : undefined}
            type="number"
            variant="standard"
            size="lg"
            placeholder="sec"
            value={s.durationSeconds !== undefined ? String(s.durationSeconds) : ''}
            inputMode="numeric"
            enterKeyHint={isFinalWorkoutSet ? 'done' : 'next'}
            onFocus={onInputFocus}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && onInputEnter?.(assignmentKey, si, 'reps')) {
                e.preventDefault();
              }
            }}
            onChange={(e) => {
              const raw = e.target.value.trim();
              if (!raw) {
                onUpdateSet(assignmentKey, si, 'durationSeconds', undefined);
                return;
              }
              if (/^\d+$/.test(raw)) {
                const num = Number(raw);
                if (num >= 0 && num <= 86400) {
                  onUpdateSet(assignmentKey, si, 'durationSeconds', num);
                }
              }
            }}
            aria-label={`Set ${si + 1} duration seconds`}
            className={cn(
              "text-center font-mono tabular-nums px-1 sm:px-3",
              s.done && "border-emerald-500/25 text-zinc-200"
            )}
          />
        ) : (
          <Input
            ref={registerInput ? (el) => registerInput(assignmentKey, setKey, 'reps', el) : undefined}
            type="number"
            variant="standard"
            size="lg"
            placeholder={prescriptionHint?.targetReps || 'reps'}
            value={s.reps}
            inputMode="numeric"
            enterKeyHint={isFinalWorkoutSet ? 'done' : 'next'}
            onFocus={onInputFocus}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (onInputEnter?.(assignmentKey, si, 'reps')) {
                  e.preventDefault();
                }
              }
            }}
            onChange={(e) => onUpdateSet(assignmentKey, si, 'reps', e.target.value)}
            aria-label={`Set ${si + 1} reps`}
            className={cn(
              "text-center font-mono tabular-nums px-1 sm:px-3",
              isExtremeReps && "border-amber-500/80 text-amber-400 focus:border-amber-400",
              !isExtremeReps && s.done && "border-emerald-500/25 text-zinc-200"
            )}
          />
        )}

        <div className="flex justify-center">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => onToggleDone(assignmentKey, si, s.done)}
            className={cn(
              "relative after:content-[''] after:absolute after:-inset-y-1 after:-left-1 after:-right-0.5 border",
              TRANSITION.interactive,
              RADIUS.button,
              s.done ? "bg-emerald-500 border-emerald-400 text-black hover:bg-emerald-400" : cn(SURFACE.recessed, BORDER.standard, "text-zinc-500 hover:text-zinc-300")
            )}
            icon={
              <CheckCircle2
                size={20}
                className={cn(
                  "transition-[transform,opacity] duration-[120ms] ease-out motion-reduce:transition-none",
                  s.done ? "scale-100 opacity-100" : "scale-[0.96] opacity-75"
                )}
              />
            }
            aria-label={s.done ? "Mark set incomplete" : "Mark set complete"}
          />
        </div>
        <div className="flex justify-center">
          <Button
            variant="ghost"
            size="icon"
            icon={<Trash2 size={14} />}
            onClick={() => {
              haptics.warning();
              onDeleteSet(assignmentKey, si);
            }}
            disabled={totalSetsInExercise <= 1}
            className={cn(
              "relative after:content-[''] after:absolute after:-inset-y-1 after:-left-0.5 after:-right-1 border border-transparent bg-transparent text-zinc-600 hover:text-red-400 hover:border-red-500/35 hover:bg-red-500/10 disabled:opacity-15",
              RADIUS.button
            )}
            title="Delete this set"
            aria-label="Delete this set"
          />
        </div>
      </div>

      {isOptionsOpen && (
        <div className={cn("mx-1 sm:mx-10 p-2.5 border flex flex-wrap items-center justify-between gap-2", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
          <div className="flex flex-wrap items-center gap-1">
            {SET_TYPE_OPTIONS.map((opt) => {
              const active = (s.setType ?? 'working') === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    haptics.selection();
                    onUpdateSet(assignmentKey, si, 'setType', opt.value);
                  }}
                  aria-pressed={active}
                  className={cn(
                    "px-2 py-1 text-xs font-mono border cursor-pointer",
                    RADIUS.button,
                    TRANSITION.colors,
                    active
                      ? "bg-orange-500/15 border-orange-500/40 text-orange-400 font-bold"
                      : cn(SURFACE.default, BORDER.subtle, "text-zinc-400 hover:text-zinc-200")
                  )}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-2">
            <label className={cn(TYPOGRAPHY.caption, "text-zinc-400 flex items-center gap-1")}>
              RPE
              <input
                type="number"
                inputMode="decimal"
                min={1}
                max={10}
                step="0.5"
                placeholder={prescriptionHint?.targetRpe !== undefined ? String(prescriptionHint.targetRpe) : '—'}
                value={s.rpe !== undefined ? String(s.rpe) : ''}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  if (!raw) {
                    onUpdateSet(assignmentKey, si, 'rpe', undefined);
                    return;
                  }
                  const parsed = parseStrictRpe(Number(raw));
                  if (parsed !== undefined) {
                    onUpdateSet(assignmentKey, si, 'rpe', parsed);
                  }
                }}
                aria-label={`Set ${si + 1} RPE`}
                className={cn("w-12 px-1.5 py-1 text-center font-mono text-xs border text-white", SURFACE.default, BORDER.standard, RADIUS.button)}
              />
            </label>
            <label className={cn(TYPOGRAPHY.caption, "text-zinc-400 flex items-center gap-1")}>
              RIR
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={10}
                step="1"
                placeholder={prescriptionHint?.targetRir !== undefined ? String(prescriptionHint.targetRir) : '—'}
                value={s.rir !== undefined ? String(s.rir) : ''}
                onChange={(e) => {
                  const raw = e.target.value.trim();
                  if (!raw) {
                    onUpdateSet(assignmentKey, si, 'rir', undefined);
                    return;
                  }
                  const parsed = parseStrictRir(Number(raw));
                  if (parsed !== undefined) {
                    onUpdateSet(assignmentKey, si, 'rir', parsed);
                  }
                }}
                aria-label={`Set ${si + 1} RIR`}
                className={cn("w-12 px-1.5 py-1 text-center font-mono text-xs border text-white", SURFACE.default, BORDER.standard, RADIUS.button)}
              />
            </label>
          </div>
        </div>
      )}

      {prescriptionHint && (
        prescriptionHint.type !== 'working' ||
        prescriptionHint.targetWeightKg !== undefined ||
        prescriptionHint.targetDurationSeconds !== undefined ||
        prescriptionHint.targetDistanceMeters !== undefined ||
        prescriptionHint.targetRpe !== undefined ||
        prescriptionHint.targetRir !== undefined ||
        prescriptionHint.tempo
      ) && (
        <div
          data-testid={`set-prescription-hint-${assignmentKey}-${si}`}
          className={cn(TYPOGRAPHY.micro, "text-zinc-400 px-1 sm:px-10 flex flex-wrap items-center gap-x-2 gap-y-0.5 tabular-nums")}
        >
          <span className="text-zinc-500 uppercase">Target</span>
          {prescriptionHint.type !== 'working' && (
            <span className="text-orange-400">{SET_TYPE_SHORT[prescriptionHint.type]}</span>
          )}
          {prescriptionHint.targetWeightKg !== undefined && (
            <span>{formatWeight(prescriptionHint.targetWeightKg, unitSystem)} {unitLabel}</span>
          )}
          {prescriptionHint.targetReps && (
            <span>× {prescriptionHint.targetReps} reps</span>
          )}
          {prescriptionHint.targetDurationSeconds !== undefined && (
            <span>{prescriptionHint.targetDurationSeconds}s</span>
          )}
          {prescriptionHint.targetDistanceMeters !== undefined && (
            <span>{formatDistance(prescriptionHint.targetDistanceMeters, distanceUnit)}</span>
          )}
          {prescriptionHint.targetRpe !== undefined && (
            <span>RPE {prescriptionHint.targetRpe}</span>
          )}
          {prescriptionHint.targetRir !== undefined && (
            <span>RIR {prescriptionHint.targetRir}</span>
          )}
          {prescriptionHint.tempo && (
            <span>Tempo {prescriptionHint.tempo}</span>
          )}
        </div>
      )}

      {isExtreme && (
        <div className={cn("mx-1 sm:mx-10 p-2 bg-amber-500/10 border border-amber-500/30 flex items-center gap-2 text-amber-400", RADIUS.button, TYPOGRAPHY.metadata)}>
          <span className="shrink-0 font-bold">⚠️ UNUSUAL PARAMETER:</span>
          <span>
            {isExtremeWeight
              ? `Weight exceeds ${unitSystem === 'imperial' ? '1100lbs' : '500kg'}.`
              : ''}{' '}
            {isExtremeReps ? 'Reps exceed 100.' : ''} Double-check spelling!
          </span>
        </div>
      )}
    </div>
  );
};
