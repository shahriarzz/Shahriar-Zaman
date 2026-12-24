import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { ArrowLeftRight, CheckCircle2, ChevronDown, Plus, Trophy, Zap } from 'lucide-react';
import {
  DistanceUnit,
  ResolvedRoutineExercise,
  Routine,
  SetLog,
  UnitSystem,
  WorkoutType,
} from '../../types/fitness';
import { WORKOUT_COLORS } from '../../utils/fitnessHelpers';
import { resolveExerciseLoadMode } from '../../utils/exerciseResolver';
import { parseStrictWeight } from '../../utils/fitnessCalculations';
import {
  formatDistance,
  formatDurationSeconds,
  formatWeight,
  getWeightUnitLabel,
} from '../../utils/unitConversion';
import {
  compareExercisePerformanceToPrevious,
  ExerciseSessionHistoryEntry,
  getProgrammedFinishStatus,
  selectBestPreviousSet,
  WeightPRRecord,
} from '../../utils/fitnessDerivedSelectors';
import { haptics } from '../../utils/haptics';
import { cn, prefersReducedMotion } from '../../lib/utils';
import { Badge, Banner, Button } from '../ui';
import {
  BORDER,
  CONTROL_HEIGHT,
  DURATION,
  FOCUS,
  MOTION_CONFIG,
  RADIUS,
  SURFACE,
  TRANSITION,
  TYPOGRAPHY,
} from '../../styles/tokens';
import { SessionSetRow, SetInputField } from './SessionSetRow';

export interface GhostDataEntry {
  lastSession: ExerciseSessionHistoryEntry | null;
  allTimePR: WeightPRRecord | null;
}

export type ExerciseCardInput =
  | ResolvedRoutineExercise
  | {
      id: string;
      routineExerciseId?: string;
      exerciseDefinitionId?: string;
      name: string;
      target?: string;
      prescribedSets?: number;
      prescribedReps?: string;
      sets?: number;
      reps?: string;
      restSeconds?: number;
      note?: string;
      loadMode?: ResolvedRoutineExercise['loadMode'];
      trackingMode?: ResolvedRoutineExercise['trackingMode'];
      equipment?: ResolvedRoutineExercise['equipment'];
      tags?: string[];
      supersetGroupId?: string;
      alternativeExerciseDefinitionIds?: string[];
      setPrescriptions?: ResolvedRoutineExercise['setPrescriptions'];
    };

export interface ExerciseCardProps {
  ex: ExerciseCardInput;
  workoutType: WorkoutType;
  unitSystem?: UnitSystem;
  distanceUnit?: DistanceUnit;
  supersetLabel?: string | null;
  isSubstitution?: boolean;
  plannedExerciseName?: string;
  ghostData?: GhostDataEntry;
  advice?: string;
  isLoadingAdvice: boolean;
  sets: SetLog[];
  getAiAdvice: (ex: ExerciseCardInput) => void;
  updateSet: (assignmentKey: string, setIndex: number, field: keyof SetLog, value: string | number | boolean | undefined) => void;
  addSet: (assignmentKey: string) => void;
  deleteSet: (assignmentKey: string, setIndex: number) => void;
  isExpanded: boolean;
  onToggleExpand: (assignmentKey: string) => void;
  onOpenSwap?: (assignmentKey: string) => void;
  isLastExercise?: boolean;
  registerInput?: (assignmentKey: string, setKey: string, field: SetInputField, el: HTMLInputElement | null) => void;
  onInputEnter?: (assignmentKey: string, setIndex: number, field: SetInputField) => boolean;
  onInputFocus?: () => void;
  onCardCommit?: (assignmentKey: string) => void;
}

export const ExerciseCard: React.FC<ExerciseCardProps> = React.memo(({
  ex,
  workoutType,
  unitSystem = 'metric' as UnitSystem,
  distanceUnit = 'km' as DistanceUnit,
  supersetLabel,
  isSubstitution = false,
  plannedExerciseName,
  ghostData,
  advice,
  isLoadingAdvice,
  sets,
  getAiAdvice,
  updateSet,
  addSet,
  deleteSet,
  isExpanded,
  onToggleExpand,
  onOpenSwap,
  isLastExercise = false,
  registerInput,
  onInputEnter,
  onInputFocus,
  onCardCommit,
}) => {
  const assignmentKey = ex.routineExerciseId || ex.id;
  const loadMode = resolveExerciseLoadMode(ex as any);
  const trackingMode = ex.trackingMode ?? 'weight_reps';
  const unitLabel = getWeightUnitLabel(unitSystem);

  const weightColumnLabel =
    trackingMode === 'duration'
      ? 'Sec'
      : trackingMode === 'distance'
        ? distanceUnit.toUpperCase()
        : loadMode === 'added_load'
          ? 'Added'
          : loadMode === 'assistance'
            ? 'Assist'
            : loadMode === 'bodyweight'
              ? 'Opt.'
              : unitLabel.toUpperCase();

  const secondColumnLabel =
    trackingMode === 'duration'
      ? `Opt. (${unitLabel})`
      : trackingMode === 'distance'
        ? 'Sec'
        : 'Reps';

  const weightPlaceholder =
    loadMode === 'added_load'
      ? `+${unitLabel}`
      : loadMode === 'bodyweight'
        ? 'opt.'
        : unitLabel;

  const weightAriaLabelSuffix =
    trackingMode === 'duration'
      ? 'duration seconds'
      : trackingMode === 'distance'
        ? `distance (${distanceUnit})`
        : loadMode === 'added_load'
          ? 'added load'
          : loadMode === 'assistance'
            ? 'assistance'
            : loadMode === 'bodyweight'
              ? 'optional load'
              : 'weight';

  const loadModeHelperNote =
    trackingMode === 'duration'
      ? 'Timed exercise — record duration in seconds per set.'
      : trackingMode === 'distance'
        ? `Distance exercise — record distance (${distanceUnit}) and optional duration.`
        : loadMode === 'added_load'
          ? 'Bodyweight + added load — recorded load does not include bodyweight'
          : loadMode === 'assistance'
            ? 'Counterweight assistance — lower load at matched reps = progression'
            : loadMode === 'bodyweight'
              ? 'Bodyweight-only — load is optional and excluded from barbell tonnage & e1RM'
              : null;

  useEffect(() => {
    if (!onCardCommit) return;
    onCardCommit(assignmentKey);
  }, [onCardCommit, assignmentKey, ex, workoutType, ghostData, advice, isLoadingAdvice, sets, isExpanded]);

  const { lastSession, allTimePR } = ghostData || { lastSession: null, allTimePR: null };
  const setsForEx = sets;
  const prescribedRepsLabel = ex.prescribedReps ?? ex.reps ?? '10–12';
  const assignmentRoutineView: Routine = useMemo(
    () => ({
      id: '',
      name: '',
      type: workoutType,
      status: 'active',
      exerciseAssignments: [
        {
          id: assignmentKey,
          exerciseDefinitionId: ex.exerciseDefinitionId || assignmentKey,
          order: 0,
          prescribedSets: ex.prescribedSets ?? ex.sets ?? 0,
          prescribedReps: prescribedRepsLabel,
          ...(ex.setPrescriptions ? { setPrescriptions: ex.setPrescriptions } : {}),
        },
      ],
      createdAt: 0,
      updatedAt: 0,
    }),
    [assignmentKey, ex.exerciseDefinitionId, ex.prescribedSets, ex.sets, ex.setPrescriptions, prescribedRepsLabel, workoutType]
  );
  const programmedStatus = getProgrammedFinishStatus(assignmentRoutineView, {
    [assignmentKey]: setsForEx,
  });
  const programmedSetCount = programmedStatus.totalProgrammedSets;
  const doneCount = programmedStatus.completedProgrammedSets;
  const totalSets = programmedSetCount;
  const isDone = programmedSetCount > 0 && !programmedStatus.hasIncompleteProgrammedSets;

  const prevIsDoneRef = useRef(false);
  const [justCompleted, setJustCompleted] = useState(false);
  const [flashingSets, setFlashingSets] = useState<Set<number>>(new Set());
  const [showPrevBreakdown, setShowPrevBreakdown] = useState(false);
  const [expandedSetOptionsIdx, setExpandedSetOptionsIdx] = useState<number | null>(null);
  const [localWeightDrafts, setLocalWeightDrafts] = useState<Record<string, string>>({});
  const [localDistanceDrafts, setLocalDistanceDrafts] = useState<Record<string, string>>({});
  const focusedFieldRef = useRef<string | null>(null);

  useEffect(() => {
    setLocalWeightDrafts({});
    setLocalDistanceDrafts({});
  }, [unitSystem, distanceUnit]);

  const handleToggle = useCallback(() => {
    onToggleExpand(assignmentKey);
  }, [onToggleExpand, assignmentKey]);
  const timeoutsRef = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      timeoutsRef.current.forEach(clearTimeout);
    };
  }, []);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (isDone && !prevIsDoneRef.current) {
      setJustCompleted(true);
      timer = setTimeout(() => {
        setJustCompleted(false);
        timeoutsRef.current = timeoutsRef.current.filter((t) => t !== timer);
      }, 450);
      timeoutsRef.current.push(timer);
    }
    prevIsDoneRef.current = isDone;
    return () => {
      if (timer) {
        clearTimeout(timer);
        timeoutsRef.current = timeoutsRef.current.filter((t) => t !== timer);
      }
    };
  }, [isDone]);

  const handleSetDone = useCallback((exKey: string, si: number, currentDone: boolean) => {
    if (!currentDone) {
      haptics.success();
      setFlashingSets((prev) => new Set(prev).add(si));
      const timer = setTimeout(() => {
        setFlashingSets((prev) => {
          const next = new Set(prev);
          next.delete(si);
          return next;
        });
        timeoutsRef.current = timeoutsRef.current.filter((t) => t !== timer);
      }, 500);
      timeoutsRef.current.push(timer);
    } else {
      haptics.light();
    }
    updateSet(exKey, si, 'done', !currentDone);
  }, [updateSet]);

  const handleSetLocalWeightDraft = useCallback((setKey: string, value: string | undefined) => {
    setLocalWeightDrafts((prev) => {
      if (value === undefined) {
        if (!(setKey in prev)) return prev;
        const next = { ...prev };
        delete next[setKey];
        return next;
      }
      return { ...prev, [setKey]: value };
    });
  }, []);

  const handleSetLocalDistanceDraft = useCallback((setKey: string, value: string | undefined) => {
    setLocalDistanceDrafts((prev) => {
      if (value === undefined) {
        if (!(setKey in prev)) return prev;
        const next = { ...prev };
        delete next[setKey];
        return next;
      }
      return { ...prev, [setKey]: value };
    });
  }, []);

  const handleToggleOptions = useCallback((si: number) => {
    setExpandedSetOptionsIdx((prev) => (prev === si ? null : si));
  }, []);

  const handleFocusField = useCallback((fieldId: string | null) => {
    focusedFieldRef.current = fieldId;
  }, []);

  const motionReduced = useReducedMotion();
  const shouldReduceMotion = motionReduced ?? prefersReducedMotion();

  const bestPreviousSet = useMemo(
    () => (isExpanded ? selectBestPreviousSet(lastSession) : null),
    [isExpanded, lastSession]
  );
  const perfComparison = useMemo(
    () => (isExpanded ? compareExercisePerformanceToPrevious(setsForEx, lastSession) : null),
    [isExpanded, setsForEx, lastSession]
  );

  const panelId = `exercise-panel-${assignmentKey}`;
  const headerButtonRef = useRef<HTMLButtonElement | null>(null);
  const prevBreakdownId = `exercise-prev-sets-${assignmentKey}`;
  const prevDisplaySets = lastSession ? (lastSession.loggedSets ?? lastSession.sets ?? []) : [];
  const prevSetCount = prevDisplaySets.length;

  return (
    <motion.div
      key={assignmentKey}
      animate={justCompleted && !shouldReduceMotion ? MOTION_CONFIG.pulseSubtle : {}}
      className={cn(
        SURFACE.default,
        "border overflow-hidden",
        TRANSITION.interactive,
        RADIUS.card,
        isDone ? "border-emerald-500/30 bg-emerald-500/[0.03]" : cn(BORDER.standard, "border-l-2")
      )}
      style={!isDone ? { borderLeftColor: `${WORKOUT_COLORS[workoutType]}66` } : undefined}
    >
      {/* Header (strict collapsed hierarchy) */}
      <div className="p-4 sm:p-5 flex items-start justify-between gap-2">
        <button
          ref={headerButtonRef}
          type="button"
          onClick={handleToggle}
          aria-expanded={isExpanded}
          aria-controls={panelId}
          className={cn(
            "flex-1 min-w-0 text-left flex items-start justify-between gap-3 p-1 -m-1 hover:bg-zinc-800/20",
            CONTROL_HEIGHT.touchTarget,
            RADIUS.button,
            TRANSITION.colors,
            FOCUS.visible
          )}
        >
          <div className="space-y-1 min-w-0 flex-1">
            <h3 className={cn(TYPOGRAPHY.titleSubsection, "text-white flex items-center gap-2 min-w-0 break-words")}>
              <span className="min-w-0 break-words">{ex.name}</span>
              {isDone && <CheckCircle2 size={16} className="text-emerald-500 shrink-0" />}
            </h3>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-400 font-mono tracking-wider uppercase">
              {supersetLabel && (
                <Badge label={supersetLabel} color="orange" size="sm" dot={false} />
              )}
              {ex.target && <span>{ex.target}</span>}
              {ex.target && <span aria-hidden="true">·</span>}
              <span>{programmedSetCount} Sets</span>
              <span aria-hidden="true">·</span>
              <span>{prescribedRepsLabel} {trackingMode === 'duration' || trackingMode === 'distance' ? '' : 'Reps'}</span>
              <Badge
                label={`${doneCount}/${totalSets} Done`}
                color={isDone ? 'emerald' : 'zinc'}
                size="sm"
                dot={false}
              />
            </div>
            {isSubstitution && plannedExerciseName && (
              <p className={cn(TYPOGRAPHY.caption, "text-amber-400/90 pt-0.5")}>
                Swapped from {plannedExerciseName} (this session only)
              </p>
            )}
            {!isExpanded && ex.note && (
              <p className={cn(TYPOGRAPHY.bodySecondary, "truncate pt-0.5")}>
                {ex.note}
              </p>
            )}
          </div>
          <motion.span
            animate={shouldReduceMotion ? undefined : { rotate: isExpanded ? 180 : 0 }}
            style={shouldReduceMotion ? { transform: isExpanded ? 'rotate(180deg)' : 'rotate(0deg)' } : undefined}
            transition={shouldReduceMotion ? { duration: 0 } : { duration: DURATION.standard / 1000 }}
            aria-hidden="true"
            className="text-zinc-500 p-2 shrink-0 self-center"
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
              <path d="M2.5 4.5L6 8L9.5 4.5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
            </svg>
          </motion.span>
        </button>
      </div>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <ExerciseCollapsePanel
            key="exercise-content"
            panelId={panelId}
            headerButtonRef={headerButtonRef}
            shouldReduceMotion={shouldReduceMotion}
          >
          {/* Compact Previous-Performance Intelligence Strip */}
          <div className={cn("px-3 sm:px-6 py-2.5 border-y", SURFACE.recessed, BORDER.subtle)}>
            {!lastSession && !allTimePR ? (
              <div className={TYPOGRAPHY.metadata}>
                No prior session · Baseline set
              </div>
            ) : (
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 min-w-0">
                    {bestPreviousSet ? (
                      <span className={cn(TYPOGRAPHY.metadata, "text-zinc-300 tabular-nums")}>
                        Previous best: {formatWeight(bestPreviousSet.weight, unitSystem)}{unitLabel} × {bestPreviousSet.reps}
                      </span>
                    ) : lastSession ? (
                      <span className={cn(TYPOGRAPHY.metadata, "text-zinc-400")}>
                        Prior session logged · No completed sets
                      </span>
                    ) : null}
                    {allTimePR && (
                      <span className={cn(TYPOGRAPHY.metadata, "inline-flex items-center gap-1 text-orange-400 tabular-nums")}>
                        <Trophy size={11} className="text-orange-400 shrink-0" aria-hidden="true" />
                        Weight PR: {formatWeight(allTimePR.weight, unitSystem)}{unitLabel} × {allTimePR.reps}
                      </span>
                    )}
                    {perfComparison && (
                      <span
                        data-testid={`perf-comparison-${assignmentKey}`}
                        className={cn(
                          TYPOGRAPHY.micro,
                          perfComparison === 'exceeding'
                            ? 'text-emerald-400'
                            : perfComparison === 'matching'
                              ? 'text-zinc-300'
                              : 'text-amber-400'
                        )}
                      >
                        {perfComparison === 'exceeding'
                          ? 'Stronger vs last'
                          : perfComparison === 'matching'
                            ? 'Matching last'
                            : 'Below last'}
                      </span>
                    )}
                  </div>

                  {prevSetCount > 0 && lastSession && (
                    <button
                      type="button"
                      onClick={() => setShowPrevBreakdown((v) => !v)}
                      aria-expanded={showPrevBreakdown}
                      aria-controls={prevBreakdownId}
                      className={cn(
                        TYPOGRAPHY.caption,
                        CONTROL_HEIGHT.touchTarget,
                        "inline-flex items-center gap-1 text-zinc-400 hover:text-zinc-200 sm:min-h-[28px] sm:min-w-0 px-2 -my-1.5 shrink-0",
                        RADIUS.button,
                        TRANSITION.colors,
                        FOCUS.visible
                      )}
                    >
                      <span>{prevSetCount} {prevSetCount === 1 ? 'set' : 'sets'}</span>
                      <ChevronDown
                        size={12}
                        aria-hidden="true"
                        className={cn(TRANSITION.transform, showPrevBreakdown && "rotate-180")}
                      />
                    </button>
                  )}
                </div>

                {showPrevBreakdown && lastSession && prevSetCount > 0 && (
                  <div
                    id={prevBreakdownId}
                    className={cn(
                      "mt-2 pt-2 border-t flex flex-wrap gap-x-3 gap-y-1 tabular-nums",
                      BORDER.subtle,
                      TYPOGRAPHY.metadata,
                      "text-zinc-400"
                    )}
                  >
                    {prevDisplaySets.map((s: SetLog, idx: number) => {
                      const parsedW = parseStrictWeight(s.weight, 0.0001, 5000);
                      const weightDisp = parsedW !== null ? `${formatWeight(parsedW, unitSystem)}${unitLabel}` : '';
                      const hasReps = Boolean(String(s.reps ?? '').trim());
                      const detail =
                        trackingMode === 'duration' && s.durationSeconds
                          ? formatDurationSeconds(s.durationSeconds)
                          : trackingMode === 'distance' && s.distanceMeters
                            ? formatDistance(s.distanceMeters, distanceUnit)
                            : weightDisp && hasReps
                              ? `${weightDisp} × ${s.reps}${s.done ? '' : ' (incomplete)'}`
                              : s.done
                                ? `${weightDisp || '—'} × ${hasReps ? s.reps : '—'}`
                                : 'Incomplete';
                      return (
                        <span key={s.id || `ghost-set-${idx}`}>
                          Set {idx + 1}: {detail}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Sets Table (prioritized interactive logging area) */}
          <div className="px-2 py-3 sm:p-6 sm:pt-4 space-y-2.5">
            {loadModeHelperNote && (
              <p className={cn(TYPOGRAPHY.helperText, "px-0 sm:px-2")}>
                {loadModeHelperNote}
              </p>
            )}
            <div className={cn("grid grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_44px_44px] sm:grid-cols-[40px_1fr_1fr_60px_45px] gap-1 sm:gap-3 uppercase text-zinc-400 px-0 sm:px-2 text-center", TYPOGRAPHY.eyebrow)}>
              <span>Set</span>
              <span>{weightColumnLabel}</span>
              <span>{secondColumnLabel}</span>
              <span>Done</span>
              <span>Del</span>
            </div>

            <div className="space-y-2 sm:space-y-2.5">
              {setsForEx.map((s: SetLog, si: number) => {
                const setKey = s.id || String(si);
                return (
                  <SessionSetRow
                    key={s.id ? `set-${assignmentKey}-${s.id}-${si}` : `set-${assignmentKey}-${si}`}
                    assignmentKey={assignmentKey}
                    set={s}
                    setIndex={si}
                    totalSetsInExercise={setsForEx.length}
                    trackingMode={trackingMode}
                    unitSystem={unitSystem}
                    distanceUnit={distanceUnit}
                    unitLabel={unitLabel}
                    weightPlaceholder={weightPlaceholder}
                    weightAriaLabelSuffix={weightAriaLabelSuffix}
                    prescriptionHint={ex.setPrescriptions?.[si]}
                    isFlashing={flashingSets.has(si)}
                    isOptionsOpen={expandedSetOptionsIdx === si}
                    isLastExercise={isLastExercise}
                    localWeightDraft={localWeightDrafts[setKey]}
                    localDistanceDraft={localDistanceDrafts[setKey]}
                    onSetLocalWeightDraft={handleSetLocalWeightDraft}
                    onSetLocalDistanceDraft={handleSetLocalDistanceDraft}
                    onFocusField={handleFocusField}
                    onToggleOptions={handleToggleOptions}
                    onToggleDone={handleSetDone}
                    onUpdateSet={updateSet}
                    onDeleteSet={deleteSet}
                    registerInput={registerInput}
                    onInputEnter={onInputEnter}
                    onInputFocus={onInputFocus}
                  />
                );
              })}
            </div>

            <Button
              variant="outline"
              size="sm"
              fullWidth
              icon={<Plus size={14} />}
              onClick={() => {
                haptics.medium();
                addSet(assignmentKey);
              }}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[36px] sm:min-w-0 py-2 border-dashed font-mono text-xs")}
            >
              Add Additional Set
            </Button>
          </div>

          {/* Secondary Utilities Inside Expanded Card: Swap, Coach Tips & Subordinate Field Notes */}
          <div className={cn("px-3 sm:px-6 pb-4 sm:pb-5 pt-3 border-t space-y-3", BORDER.subtle)}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className={TYPOGRAPHY.caption}>Form & Load Cue</span>
              <div className="flex items-center gap-2">
                {onOpenSwap && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => onOpenSwap(assignmentKey)}
                    aria-label={`Swap ${ex.name}`}
                    className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[36px] px-3 text-zinc-300")}
                    icon={<ArrowLeftRight size={13} />}
                  >
                    Swap
                  </Button>
                )}
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => getAiAdvice(ex)}
                  disabled={isLoadingAdvice}
                  aria-label="Get Coach tip"
                  className={cn(
                    CONTROL_HEIGHT.touchTarget,
                    "sm:min-h-[36px] px-3 text-zinc-300"
                  )}
                  icon={
                    <Zap
                      size={14}
                      className={isLoadingAdvice ? 'opacity-50' : ''}
                      style={{ color: isLoadingAdvice ? WORKOUT_COLORS[workoutType] : undefined }}
                    />
                  }
                >
                  {isLoadingAdvice ? 'Loading...' : advice ? 'Refresh Tip' : 'Coach Tip'}
                </Button>
              </div>
            </div>

            {advice && (
              <Banner
                variant="achievement"
                size="compact"
                badge="COACH TIP"
                title={advice}
              />
            )}

            {ex.note && (
              <div className={cn("p-3 leading-relaxed border border-l-2 border-l-zinc-700", SURFACE.recessed, BORDER.subtle, RADIUS.card, TYPOGRAPHY.bodySecondary, "text-zinc-400")}>
                <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block mb-1")}>Coach&apos;s Field Notes</span>
                {ex.note}
              </div>
            )}
          </div>
          </ExerciseCollapsePanel>
        )}
      </AnimatePresence>
    </motion.div>
  );
});

interface ExerciseCollapsePanelProps {
  panelId: string;
  headerButtonRef: React.RefObject<HTMLButtonElement | null>;
  shouldReduceMotion: boolean;
  children: React.ReactNode;
}

const ExerciseCollapsePanel: React.FC<ExerciseCollapsePanelProps> = ({
  panelId,
  headerButtonRef,
  shouldReduceMotion,
  children,
}) => {
  const isPresent = useIsPresent();
  const panelRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!el) return;

    if (!isPresent) {
      // Transfer focus out of the collapsing panel BEFORE applying inert so focus is not stranded.
      if (el.contains(document.activeElement)) {
        headerButtonRef.current?.focus();
      }
      el.setAttribute('inert', '');
      el.setAttribute('aria-hidden', 'true');
    } else {
      el.removeAttribute('inert');
      el.removeAttribute('aria-hidden');
    }
  }, [isPresent, headerButtonRef]);

  // Also guard reduced-motion instant unmount when focus was inside the collapsing panel.
  useLayoutEffect(() => {
    const el = panelRef.current;
    return () => {
      if (el && el.contains(document.activeElement)) {
        headerButtonRef.current?.focus();
      }
    };
  }, [headerButtonRef]);

  return (
    <motion.div
      ref={panelRef}
      id={panelId}
      initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
      animate={MOTION_CONFIG.collapse.animate}
      exit={shouldReduceMotion ? undefined : MOTION_CONFIG.collapse.exit}
      transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
      className={cn("overflow-hidden", !isPresent && "pointer-events-none")}
    >
      {children}
    </motion.div>
  );
};
