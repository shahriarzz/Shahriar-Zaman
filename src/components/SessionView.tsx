import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronDown, Plus, Check, CheckCircle2, Trophy, Clock, Zap, Trash2 } from 'lucide-react';
import { useFitness } from '../context/FitnessContext';
import { useActiveSessionContext } from '../context/ActiveSessionContext';
import { useConfirm } from '../context/ConfirmContext';
import { Workout, Exercise, SetLog, WorkoutType, ExerciseDefinition } from '../types/fitness';
import { WORKOUT_COLORS, dk, generateId, getAdjustedCycleStart, resolveWorkoutExercise, formatCompactWeight } from '../utils/fitnessHelpers';
import { resolveExerciseLoadMode } from '../utils/exerciseResolver';
import {
  sanitizeSessionLog,
  calculateSetsVolume,
  calculateE1RM,
  parseStrictWeight,
  parseStrictReps,
  sanitizeWorkoutSetCount,
  CYCLE_LENGTH,
  isValidCalendarDate
} from '../utils/fitnessCalculations';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import {
  ExerciseSessionHistoryEntry,
  WeightPRRecord,
  E1RMPRRecord,
  isNewPersonalBest,
  selectBestPreviousSet,
  compareExercisePerformanceToPrevious,
  getProgrammedFinishStatus
} from '../utils/fitnessDerivedSelectors';
import { cn } from '../lib/utils';
import { haptics } from '../utils/haptics';
import { buildApiUrl } from '../utils/apiConfig';
import { generateClientCoachingFallback } from '../utils/aiAdviceFallback';
import {
  initialSessionLifecycleState,
  sessionLifecycleTransition
} from '../state/session/sessionMachine';
import {
  initialCoachingState,
  coachingTransition
} from '../state/session/coachingMachine';
import {
  Card,
  Badge,
  Button,
  Input,
  Banner,
  Stack,
  Grid,
  StatCard,
  SectionHeader,
  ProgressBar,
  Dialog,
  DialogHeader,
  DialogBody,
  DialogFooter
} from './ui';
import { TYPOGRAPHY, SURFACE, BORDER, RADIUS, TRANSITION, MOTION_CONFIG, DURATION, CONTROL_HEIGHT, FOCUS } from '../styles/tokens';

export interface SessionPR {
  exerciseDefinitionId: string;
  name: string;
  weight: number;
  reps: string;
  isNew: boolean;
  isWeightPR?: boolean;
  isE1RMPR?: boolean;
}

export interface CalculateSessionPRsParams {
  workout: Workout;
  sessionSets: Record<string, SetLog[]>;
  exerciseDefinitions: ExerciseDefinition[];
  getWeightPRForExercise: (exDefId: string) => WeightPRRecord | null;
  getE1RMPRForExercise?: (exDefId: string) => E1RMPRRecord | null;
}

/**
 * Pure evaluator for session qualifying PRs against pre-session canonical history.
 * Must be executed BEFORE persisting the session via addLog() so comparisons
 * evaluate today's performance against historical records rather than against itself.
 *
 * Invariants:
 * - Only completed sets (done === true, weight > 0, reps > 0) are considered.
 * - Compares today's heaviest weight and highest reps against pre-session getWeightPRForExercise().
 * - Compares today's highest calculated e1RM against pre-session getE1RMPRForExercise().
 * - New exercises with no previous PR count as baseline PRs (isNew: true).
 * - Smashed existing PRs have isNew: false.
 * - Sets establishing both weight PR and e1RM PR count as exactly ONE PR event.
 */
export function calculateSessionPRs({
  workout,
  sessionSets,
  exerciseDefinitions,
  getWeightPRForExercise,
  getE1RMPRForExercise
}: CalculateSessionPRsParams): SessionPR[] {
  if (!workout || !workout.exercises) return [];
  const prs: SessionPR[] = [];

  workout.exercises.forEach(ex => {
    const exDefId = ex.exerciseDefinitionId;
    const resolvedEx = resolveWorkoutExercise(ex, exerciseDefinitions);
    const exName = resolvedEx.name || 'Exercise';
    if (resolveExerciseLoadMode(resolvedEx) !== 'external') return;
    const todaySets = sessionSets[exDefId] || [];
    const validDoneToday: { w: number; r: number }[] = [];
    todaySets.forEach(s => {
      if (!s.done) return;
      const w = parseStrictWeight(s.weight, 0.0001, 5000);
      const r = parseStrictReps(s.reps, 1, 1000);
      if (w !== null && r !== null) {
        validDoneToday.push({ w, r });
      }
    });
    if (validDoneToday.length === 0) return;

    // 1. Find heaviest weight lifted today, and highest reps at that max weight
    let todayMaxWeight = 0;
    let todayMaxReps = 0;
    validDoneToday.forEach(({ w, r }) => {
      if (w > todayMaxWeight) {
        todayMaxWeight = w;
        todayMaxReps = r;
      } else if (w === todayMaxWeight && r > todayMaxReps) {
        todayMaxReps = r;
      }
    });

    if (todayMaxWeight <= 0) return;

    // 2. Find best e1RM lifted today and the set details for that best e1RM
    let todayMaxE1RM = 0;
    let bestE1RMWeight = 0;
    let bestE1RMReps = 0;
    validDoneToday.forEach(({ w, r }) => {
      const e1rm = calculateE1RM(w, r);
      if (e1rm > todayMaxE1RM) {
        todayMaxE1RM = e1rm;
        bestE1RMWeight = w;
        bestE1RMReps = r;
      }
    });

    const prevWeightPR = getWeightPRForExercise(exDefId);
    const prevE1RMPR = getE1RMPRForExercise ? getE1RMPRForExercise(exDefId) : null;

    const hasWeightHistory = !!prevWeightPR && prevWeightPR.weight > 0;
    const hasE1RMHistory = !!prevE1RMPR && prevE1RMPR.maxEpley > 0;
    const hasHistory = hasWeightHistory || hasE1RMHistory;

    if (!hasHistory) {
      // New exercise with no previous PR counts as a baseline PR
      prs.push({
        exerciseDefinitionId: exDefId,
        name: exName,
        weight: todayMaxWeight,
        reps: String(todayMaxReps),
        isNew: true,
        isWeightPR: true,
        isE1RMPR: true
      });
      return;
    }

    // Evaluate Weight PR using canonical isNewPersonalBest helper
    const isWeightPR = isNewPersonalBest({ weight: todayMaxWeight, reps: todayMaxReps }, prevWeightPR);

    // Evaluate e1RM PR
    const prevMaxE1 = prevE1RMPR?.maxEpley ?? (prevWeightPR && prevWeightPR.weight > 0 ? calculateE1RM(prevWeightPR.weight, prevWeightPR.reps) : 0);
    const isE1RMPR = prevMaxE1 > 0 ? todayMaxE1RM > prevMaxE1 : todayMaxE1RM > 0;

    if (isWeightPR || isE1RMPR) {
      // Exactly ONE PR event for this exercise even if both weight PR and e1RM PR are established
      if (isWeightPR) {
        prs.push({
          exerciseDefinitionId: exDefId,
          name: exName,
          weight: todayMaxWeight,
          reps: String(todayMaxReps),
          isNew: false,
          isWeightPR: true,
          isE1RMPR
        });
      } else {
        // e1RM PR only
        prs.push({
          exerciseDefinitionId: exDefId,
          name: exName,
          weight: bestE1RMWeight,
          reps: String(bestE1RMReps),
          isNew: false,
          isWeightPR: false,
          isE1RMPR: true
        });
      }
    }
  });

  return prs;
}

export function getSessionSetCounts(
  workout: Workout | null | undefined,
  sessionSets: Record<string, SetLog[]>
): { completedSets: number; targetSets: number } {
  if (!workout || !Array.isArray(workout.exercises) || workout.exercises.length === 0) {
    return { completedSets: 0, targetSets: 0 };
  }

  let completedSets = 0;
  let targetSets = 0;

  workout.exercises.forEach((ex) => {
    const setsForEx = sessionSets[ex.exerciseDefinitionId] || [];
    const exCompleted = setsForEx.filter((s) => s?.done === true).length;
    const exTarget = Math.max(ex.sets || 0, setsForEx.length);
    completedSets += exCompleted;
    targetSets += exTarget;
  });

  return { completedSets, targetSets };
}

export function areAllProgrammedSetsDone(
  workout: Workout | null | undefined,
  sessionSets: Record<string, SetLog[]>
): boolean {
  const status = getProgrammedFinishStatus(workout, sessionSets);
  return status.totalProgrammedSets > 0 && !status.hasIncompleteProgrammedSets;
}

export function computeSessionVolumeByLoadMode(
  workout: Workout | null | undefined,
  sessionSets: Record<string, SetLog[]>,
  exerciseDefinitions: ExerciseDefinition[]
): number {
  if (!sessionSets) return 0;
  let total = 0;
  Object.entries(sessionSets).forEach(([exDefId, sets]) => {
    if (!Array.isArray(sets) || sets.length === 0) return;
    const workoutEx = workout?.exercises?.find((e) => e.exerciseDefinitionId === exDefId);
    const def = exerciseDefinitions.find((d) => d.id === exDefId);
    const resolved = workoutEx
      ? resolveWorkoutExercise(workoutEx, exerciseDefinitions)
      : def;
    const loadMode = resolveExerciseLoadMode(resolved);
    total += calculateSetsVolume(sets, loadMode);
  });
  return total;
}

export type SetInputField = 'weight' | 'reps';

export interface SetInputFocusTarget {
  exDefId: string;
  setKey: string;
  field: SetInputField;
}

export interface GhostDataEntry {
  lastSession: ExerciseSessionHistoryEntry | null;
  allTimePR: WeightPRRecord | null;
}

const SessionClock: React.FC<{ startTime: number | null }> = React.memo(({ startTime }) => {
  const [elapsed, setElapsed] = useState(() => {
    return startTime ? Math.floor((Date.now() - startTime) / 1000) : 0;
  });

  useEffect(() => {
    if (!startTime) return;
    setElapsed(Math.floor((Date.now() - startTime) / 1000));
    const interval = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [startTime]);

  const m = Math.floor(elapsed / 60);
  const s = elapsed % 60;
  return (
    <span className="text-sm sm:text-base font-bold tabular-nums text-white">
      {`${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`}
    </span>
  );
});

export interface ExerciseCardProps {
  ex: Exercise;
  workoutType: WorkoutType;
  ghostData?: GhostDataEntry;
  advice?: string;
  isLoadingAdvice: boolean;
  sets: SetLog[];
  getAiAdvice: (ex: Exercise) => void;
  updateSet: (exId: string, setIndex: number, field: keyof SetLog, value: string | boolean) => void;
  addSet: (exId: string) => void;
  deleteSet: (exId: string, setIndex: number) => void;
  isExpanded: boolean;
  onToggleExpand: (exDefId: string) => void;
  isLastExercise?: boolean;
  registerInput?: (exDefId: string, setKey: string, field: SetInputField, el: HTMLInputElement | null) => void;
  onInputEnter?: (exDefId: string, setIndex: number, field: SetInputField) => boolean;
  onInputFocus?: () => void;
  onCardCommit?: (exDefId: string) => void;
}

export const ExerciseCard: React.FC<ExerciseCardProps> = React.memo(({
  ex,
  workoutType,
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
  isLastExercise = false,
  registerInput,
  onInputEnter,
  onInputFocus,
  onCardCommit,
}) => {
  const exDefId = ex.exerciseDefinitionId || ex.id;
  const loadMode = resolveExerciseLoadMode(ex);
  const weightColumnLabel =
    loadMode === 'added_load'
      ? 'Added'
      : loadMode === 'assistance'
      ? 'Assist'
      : loadMode === 'bodyweight'
      ? 'Opt.'
      : 'KG';
  const weightPlaceholder =
    loadMode === 'added_load'
      ? '+kg'
      : loadMode === 'bodyweight'
      ? 'opt.'
      : 'kg';
  const weightAriaLabelSuffix =
    loadMode === 'added_load'
      ? 'added load'
      : loadMode === 'assistance'
      ? 'assistance'
      : loadMode === 'bodyweight'
      ? 'optional load'
      : 'weight';
  const loadModeHelperNote =
    loadMode === 'added_load'
      ? 'Bodyweight + added load — recorded load does not include bodyweight'
      : loadMode === 'assistance'
      ? 'Counterweight assistance — lower load at matched reps = progression'
      : loadMode === 'bodyweight'
      ? 'Bodyweight-only — load is optional and excluded from barbell tonnage & e1RM'
      : null;

  useEffect(() => {
    if (!onCardCommit) return;
    onCardCommit(exDefId);
  }, [onCardCommit, exDefId, ex, workoutType, ghostData, advice, isLoadingAdvice, sets, isExpanded]);

  const { lastSession, allTimePR } = ghostData || { lastSession: null, allTimePR: null };
  const setsForEx = sets;
  const programmedSetCount =
    typeof ex.sets === 'number' && Number.isFinite(ex.sets) && ex.sets > 0
      ? Math.floor(ex.sets)
      : 0;
  const programmedRows = setsForEx.slice(0, programmedSetCount);
  const doneCount = programmedRows.filter((s) => s?.done === true).length;
  const totalSets = programmedSetCount;
  const isDone =
    programmedSetCount > 0 &&
    programmedRows.length === programmedSetCount &&
    doneCount === programmedSetCount;

  const prevIsDoneRef = useRef(false);
  const [justCompleted, setJustCompleted] = useState(false);
  const [flashingSets, setFlashingSets] = useState<Set<number>>(new Set());
  const [showPrevBreakdown, setShowPrevBreakdown] = useState(false);

  const handleToggle = useCallback(() => {
    onToggleExpand(ex.exerciseDefinitionId || ex.id);
  }, [onToggleExpand, ex.exerciseDefinitionId, ex.id]);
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
      timer = setTimeout(() => setJustCompleted(false), 450);
      timeoutsRef.current.push(timer);
    }
    prevIsDoneRef.current = isDone;
    return () => {
      if (timer) {
        clearTimeout(timer);
        timeoutsRef.current = timeoutsRef.current.filter(t => t !== timer);
      }
    };
  }, [isDone]);

  const handleSetDone = (exId: string, si: number, currentDone: boolean) => {
    if (!currentDone) {
      haptics.success();
      setFlashingSets(prev => new Set(prev).add(si));
      const timer = setTimeout(() => {
        setFlashingSets(prev => {
          const next = new Set(prev);
          next.delete(si);
          return next;
        });
        timeoutsRef.current = timeoutsRef.current.filter(t => t !== timer);
      }, 500);
      timeoutsRef.current.push(timer);
    } else {
      haptics.light();
    }
    updateSet(exId, si, 'done', !currentDone);
  };

  const shouldReduceMotion = useReducedMotion();

  const bestPreviousSet = React.useMemo(
    () => (isExpanded ? selectBestPreviousSet(lastSession) : null),
    [isExpanded, lastSession]
  );
  const perfComparison = React.useMemo(
    () => (isExpanded ? compareExercisePerformanceToPrevious(setsForEx, lastSession) : null),
    [isExpanded, setsForEx, lastSession]
  );

  const panelId = `exercise-panel-${exDefId}`;
  const prevBreakdownId = `exercise-prev-sets-${exDefId}`;
  const prevDisplaySets = lastSession ? (lastSession.loggedSets ?? lastSession.sets ?? []) : [];
  const prevSetCount = prevDisplaySets.length;

  return (
    <motion.div
      key={ex.id}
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
      {/* Header (strict collapsed hierarchy: 1. Name, 2. Target, 3. Programmed sets + completion, 4. Subordinate note) */}
      <div className="p-4 sm:p-5 flex items-start justify-between gap-2">
        <button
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
              <span>{ex.target}</span>
              <span aria-hidden="true">·</span>
              <span>{ex.sets} Sets</span>
              <span aria-hidden="true">·</span>
              <span>{ex.reps} Reps</span>
              <Badge
                label={`${doneCount}/${totalSets} Done`}
                color={isDone ? 'emerald' : 'zinc'}
                size="sm"
                dot={false}
              />
            </div>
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

      {isExpanded && (
        <motion.div
          id={panelId}
          initial={shouldReduceMotion ? false : { opacity: 0, y: -4 }}
          animate={{ opacity: 1, y: 0 }}
          transition={shouldReduceMotion ? { duration: 0 } : { duration: DURATION.fast / 1000, ease: 'easeOut' }}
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
                        Previous best: {bestPreviousSet.weight}kg × {bestPreviousSet.reps}
                      </span>
                    ) : lastSession ? (
                      <span className={cn(TYPOGRAPHY.metadata, "text-zinc-400")}>
                        Prior session logged · No completed sets
                      </span>
                    ) : null}
                    {allTimePR && (
                      <span className={cn(TYPOGRAPHY.metadata, "inline-flex items-center gap-1 text-orange-400 tabular-nums")}>
                        <Trophy size={11} className="text-orange-400 shrink-0" aria-hidden="true" />
                        Weight PR: {allTimePR.weight}kg × {allTimePR.reps}
                      </span>
                    )}
                    {perfComparison && (
                      <span
                        data-testid={`perf-comparison-${exDefId}`}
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
                      const hasWeight = Boolean(String(s.weight ?? '').trim());
                      const hasReps = Boolean(String(s.reps ?? '').trim());
                      const detail =
                        hasWeight && hasReps
                          ? `${s.weight}kg × ${s.reps}${s.done ? '' : ' (incomplete)'}`
                          : s.done
                            ? `${hasWeight ? `${s.weight}kg` : '—'} × ${hasReps ? s.reps : '—'}`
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
            <div className={cn("grid grid-cols-[16px_minmax(0,1fr)_minmax(0,1fr)_44px_44px] sm:grid-cols-[40px_1fr_1fr_60px_45px] gap-1 sm:gap-3 uppercase text-zinc-400 px-0 sm:px-2 text-center", TYPOGRAPHY.eyebrow)}>
              <span>Set</span>
              <span>{weightColumnLabel}</span>
              <span>Reps</span>
              <span>Done</span>
              <span>Del</span>
            </div>

            <div className="space-y-2 sm:space-y-2.5">
              {setsForEx.map((s: SetLog, si: number) => {
                const setKey = s.id || String(si);
                const parsedW = parseStrictWeight(s.weight, 0, 5000);
                const parsedR = parseStrictReps(s.reps, 0, 1000);
                const isExtremeWeight = parsedW !== null && parsedW > 500;
                const isExtremeReps = parsedR !== null && parsedR > 100;
                const isExtreme = isExtremeWeight || isExtremeReps;
                const isFinalWorkoutSet = isLastExercise && si === setsForEx.length - 1;

                return (
                  <div
                    key={s.id ? `set-${ex.id}-${s.id}-${si}` : `set-${ex.id}-${si}`}
                    className={cn(
                      // Deliberate 500ms set-completion celebration flash (differs from canonical 200ms TRANSITION.colors to provide clear visual acknowledgement)
                      "space-y-1.5 px-0 sm:px-2 py-1 transition-colors duration-500 motion-reduce:transition-none",
                      RADIUS.card,
                      flashingSets.has(si) ? "bg-emerald-500/10" : "bg-transparent"
                    )}
                  >
                    <div className="grid grid-cols-[16px_minmax(0,1fr)_minmax(0,1fr)_44px_44px] sm:grid-cols-[40px_1fr_1fr_60px_45px] gap-1 sm:gap-3 items-center">
                      <span className={cn(TYPOGRAPHY.metadata, "text-zinc-400 text-center tabular-nums")}>{si + 1}</span>
                      {/* specialized table/matrix input for active workout set weight */}
                      <Input
                        ref={registerInput ? (el) => registerInput(exDefId, setKey, 'weight', el) : undefined}
                        type="number"
                        variant="standard"
                        size="lg"
                        placeholder={weightPlaceholder}
                        value={s.weight}
                        inputMode="decimal"
                        enterKeyHint="next"
                        onFocus={onInputFocus}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            if (onInputEnter?.(exDefId, si, 'weight')) {
                              e.preventDefault();
                            }
                          }
                        }}
                        onChange={(e) => updateSet(ex.id, si, 'weight', e.target.value)}
                        aria-label={`Set ${si + 1} ${weightAriaLabelSuffix}`}
                        className={cn(
                          "text-center font-mono tabular-nums px-1 sm:px-3",
                          isExtremeWeight && "border-amber-500/80 text-amber-400 focus:border-amber-400",
                          !isExtremeWeight && s.done && "border-emerald-500/25 text-zinc-200"
                        )}
                      />
                      {/* specialized table/matrix input for active workout set reps */}
                      <Input
                        ref={registerInput ? (el) => registerInput(exDefId, setKey, 'reps', el) : undefined}
                        type="number"
                        variant="standard"
                        size="lg"
                        placeholder="reps"
                        value={s.reps}
                        inputMode="numeric"
                        enterKeyHint={isFinalWorkoutSet ? 'done' : 'next'}
                        onFocus={onInputFocus}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            if (onInputEnter?.(exDefId, si, 'reps')) {
                              e.preventDefault();
                            }
                          }
                        }}
                        onChange={(e) => updateSet(ex.id, si, 'reps', e.target.value)}
                        aria-label={`Set ${si + 1} reps`}
                        className={cn(
                          "text-center font-mono tabular-nums px-1 sm:px-3",
                          isExtremeReps && "border-amber-500/80 text-amber-400 focus:border-amber-400",
                          !isExtremeReps && s.done && "border-emerald-500/25 text-zinc-200"
                        )}
                      />
                      <div className="flex justify-center">
                        <Button
                          variant="ghost"
                          size="icon"
                          onClick={() => handleSetDone(ex.id, si, s.done)}
                          className={cn(
                            "relative after:content-[''] after:absolute after:-inset-y-1 after:-left-1 after:-right-0.5 border",
                            TRANSITION.interactive,
                            RADIUS.button,
                            s.done ? "bg-emerald-500 border-emerald-400 text-black hover:bg-emerald-400" : cn(SURFACE.recessed, BORDER.standard, "text-zinc-500 hover:text-zinc-300")
                          )}
                          icon={<CheckCircle2 size={20} />}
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
                            deleteSet(ex.id, si);
                          }}
                          disabled={setsForEx.length <= 1}
                          className={cn(
                            "relative after:content-[''] after:absolute after:-inset-y-1 after:-left-0.5 after:-right-1 border border-transparent bg-transparent text-zinc-600 hover:text-red-400 hover:border-red-500/35 hover:bg-red-500/10 disabled:opacity-15",
                            RADIUS.button
                          )}
                          title="Delete this set"
                          aria-label="Delete this set"
                        />
                      </div>
                    </div>

                    {isExtreme && (
                      <div className={cn("mx-1 sm:mx-10 p-2 bg-amber-500/10 border border-amber-500/30 flex items-center gap-2 text-amber-400", RADIUS.button, TYPOGRAPHY.metadata)}>
                        <span className="shrink-0 font-bold">⚠️ UNUSUAL PARAMETER:</span>
                        <span>{isExtremeWeight ? 'Weight exceeds 500kg.' : ''} {isExtremeReps ? 'Reps exceed 100.' : ''} Double-check spelling!</span>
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
              icon={<Plus size={14} />}
              onClick={() => {
                haptics.medium();
                addSet(ex.id);
              }}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[36px] sm:min-w-0 py-2 border-dashed font-mono text-xs")}
            >
              Add Additional Set
            </Button>
          </div>

          {/* Secondary Utilities Inside Expanded Card: Coach Tips & Subordinate Field Notes */}
          <div className={cn("px-3 sm:px-6 pb-4 sm:pb-5 pt-3 border-t space-y-3", BORDER.subtle)}>
            <div className="flex items-center justify-between gap-2">
              <span className={TYPOGRAPHY.caption}>Form & Load Cue</span>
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
        </motion.div>
      )}
    </motion.div>
  );
});

export interface SessionViewProps {
  onExit: () => void;
  workoutId?: string | null;
  onCardCommit?: (exDefId: string) => void;
}

const EMPTY_SESSION_SETS: Record<string, SetLog[]> = {};

export const SessionView: React.FC<SessionViewProps> = ({ onExit, workoutId, onCardCommit }) => {
  const { 
    workouts, 
    exerciseDefinitions,
    logs,
    appState,
    addLog, 
    updateCycleStart,
    user
  } = useFitness();
  const {
    activeSession,
    startActiveSession,
    updateActiveSessionSets,
    clearActiveSession,
    flushActiveSession,
    recordCompletionLogId,
    persistenceError
  } = useActiveSessionContext();
  const { getLatestForExercise, getWeightPRForExercise, getE1RMPRForExercise, getHistoryForExercise } = useFitnessDerivedData();
  const { confirm } = useConfirm();

  const [selectedWorkoutId, setSelectedWorkoutId] = useState<string | null>(null);
  const [activeWorkout, setActiveWorkout] = useState<Workout | null>(null);

  // Target Workout ID to run
  const targetWorkoutId = workoutId || selectedWorkoutId || activeSession?.workoutId || null;

  // Canonical session sets derived directly from activeSession without duplicate local state
  const sessionSets = (activeSession && activeSession.workoutId === targetWorkoutId && activeSession.sessionSets)
    ? activeSession.sessionSets
    : EMPTY_SESSION_SETS;

  const [startTime, setStartTime] = useState<number | null>(null);
  const [finishedDuration, setFinishedDuration] = useState(0);
  const [finishedSummary, setFinishedSummary] = useState<{
    completedSets: number;
    programmedSets: number;
    totalVolume: number;
    wasPartial: boolean;
  } | null>(null);
  const [sessionPRs, setSessionPRs] = useState<SessionPR[]>([]);
  const [isIncompleteConfirmOpen, setIsIncompleteConfirmOpen] = useState(false);
  const [sessionLifecycle, dispatchSessionLifecycle] = React.useReducer(
    sessionLifecycleTransition,
    initialSessionLifecycleState
  );
  const isSubmitting = sessionLifecycle.phase === 'validating' || sessionLifecycle.phase === 'committing';
  const isFinishing = sessionLifecycle.phase === 'completed';
  const [coachingMap, dispatchCoaching] = React.useReducer(coachingTransition, initialCoachingState);
  const [expandedExId, setExpandedExId] = useState<string | null>(null);
  const shouldReduceMotion = useReducedMotion();
  const [finishAnimationCount, setFinishAnimationCount] = useState(0);
  const [isFinishAnimating, setIsFinishAnimating] = useState(false);
  const prevAllExercisesDoneRef = useRef<boolean | null>(null);
  const finishAnimTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  // Deterministic focus registry & async focus coordinator (zero global listeners or extra rerenders)
  const inputRegistryRef = useRef<Map<string, HTMLInputElement>>(new Map());
  const pendingFocusRef = useRef<(SetInputFocusTarget & { token: number }) | null>(null);
  const focusTokenRef = useRef<number>(0);

  // Storing stable refs to prevent initialization effect from re-running when context state updates
  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;

  const startActiveSessionRef = useRef(startActiveSession);
  startActiveSessionRef.current = startActiveSession;

  const getLatestForExerciseRef = useRef(getLatestForExercise);
  getLatestForExerciseRef.current = getLatestForExercise;

  const activeWorkoutRef = useRef(activeWorkout);
  activeWorkoutRef.current = activeWorkout;

  const sessionSetsRef = useRef(sessionSets);
  sessionSetsRef.current = sessionSets;

  const expandedExIdRef = useRef(expandedExId);
  expandedExIdRef.current = expandedExId;

  const initializedWorkoutIdRef = useRef<string | null>(null);
  const isInitializedRef = useRef<boolean>(false);
  const autoExpandedWorkoutIdRef = useRef<string | null>(null);
  const finishInFlightRef = useRef<boolean>(false);
  const committedLogIdRef = useRef<string | null>(null);

  const cancelPendingFocus = useCallback(() => {
    focusTokenRef.current += 1;
    pendingFocusRef.current = null;
  }, []);

  const registerInput = useCallback(
    (exDefId: string, setKey: string, field: SetInputField, el: HTMLInputElement | null) => {
      const key = `${exDefId}:${setKey}:${field}`;
      if (el) {
        inputRegistryRef.current.set(key, el);
      } else {
        inputRegistryRef.current.delete(key);
      }
    },
    []
  );

  const requestFocus = useCallback((target: SetInputFocusTarget) => {
    const token = ++focusTokenRef.current;
    const key = `${target.exDefId}:${target.setKey}:${target.field}`;

    if (expandedExIdRef.current === target.exDefId) {
      const el = inputRegistryRef.current.get(key);
      if (el && el.isConnected && !el.disabled) {
        pendingFocusRef.current = null;
        el.focus();
        return;
      }
    }

    pendingFocusRef.current = { token, ...target };
    if (expandedExIdRef.current !== target.exDefId) {
      setExpandedExId(target.exDefId);
    }
  }, []);

  // Fulfill queued post-render focus (e.g. after cross-exercise card expansion)
  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;

    if (pending.token !== focusTokenRef.current) {
      pendingFocusRef.current = null;
      return;
    }

    if (expandedExId !== pending.exDefId) return;

    const currentSets = sessionSets[pending.exDefId] || [];
    const targetStillExists = currentSets.some((s, idx) => (s.id || String(idx)) === pending.setKey);
    if (!targetStillExists) {
      pendingFocusRef.current = null;
      return;
    }

    const key = `${pending.exDefId}:${pending.setKey}:${pending.field}`;
    const el = inputRegistryRef.current.get(key);
    if (el && el.isConnected && !el.disabled) {
      pendingFocusRef.current = null;
      el.focus();
    }
  }, [expandedExId, sessionSets]);

  // Synchronize activeWorkout when targetWorkoutId or workouts list changes
  useEffect(() => {
    if (!targetWorkoutId) {
      setActiveWorkout(null);
      return;
    }
    const resolvedWorkout = workouts.find(w => w.id === targetWorkoutId) || null;
    setActiveWorkout(resolvedWorkout);
  }, [targetWorkoutId, workouts]);

  // Clean up AbortControllers and pending focus on unmount or workout switch
  useEffect(() => {
    cancelPendingFocus();
  }, [activeWorkout?.id, cancelPendingFocus]);

  useEffect(() => {
    return () => {
      cancelPendingFocus();
      // eslint-disable-next-line react-hooks/exhaustive-deps
      abortControllersRef.current.forEach(controller => controller.abort());
    };
  }, [cancelPendingFocus]);

  // Flush any pending 250ms debounced active-session edits when leaving SessionView
  const flushActiveSessionRef = useRef(flushActiveSession);
  flushActiveSessionRef.current = flushActiveSession;
  useEffect(() => {
    return () => {
      if (activeSessionRef.current) {
        flushActiveSessionRef.current?.({ onlyIfPending: true });
      }
    };
  }, []);

  // Auto-expand first incomplete exercise once per workout load (never re-expands when user manually collapses)
  useEffect(() => {
    if (!activeWorkout) {
      autoExpandedWorkoutIdRef.current = null;
      return;
    }
    if (autoExpandedWorkoutIdRef.current === activeWorkout.id) return;
    if (activeWorkout.exercises.length === 0) {
      autoExpandedWorkoutIdRef.current = activeWorkout.id;
      return;
    }

    const hasSessionSetsInitialized = activeWorkout.exercises.some(
      (ex) => (sessionSets[ex.exerciseDefinitionId] || []).length > 0
    );
    if (!hasSessionSetsInitialized) return;

    autoExpandedWorkoutIdRef.current = activeWorkout.id;
    const firstIncomplete = activeWorkout.exercises.find((ex) => {
      const setsForEx = sessionSets[ex.exerciseDefinitionId] || [];
      return !(
        setsForEx.length >= (ex.sets || 0) &&
        setsForEx.length > 0 &&
        setsForEx.every((s) => s?.done === true)
      );
    });
    setExpandedExId(firstIncomplete?.exerciseDefinitionId || activeWorkout.exercises[0]?.exerciseDefinitionId || null);
  }, [activeWorkout, sessionSets]);

  // Session Initialization:
  // Depends only on targetWorkoutId and workouts.
  // Never re-runs or reinitializes due to activeSession or activeWorkout changes.
  useEffect(() => {
    if (!targetWorkoutId) return;

    const wo = workouts.find(w => w.id === targetWorkoutId);
    if (!wo) return;

    // Protection: If this workout is already initialized in state, do not overwrite
    if (isInitializedRef.current && initializedWorkoutIdRef.current === targetWorkoutId) {
      return;
    }

    const currentActiveSession = activeSessionRef.current;

    // If restoring an active in-flight session
    if (currentActiveSession && currentActiveSession.workoutId === targetWorkoutId) {
      initializedWorkoutIdRef.current = targetWorkoutId;
      isInitializedRef.current = true;
      setStartTime(currentActiveSession.startTime);
      setFinishedDuration(Math.floor((Date.now() - currentActiveSession.startTime) / 1000));
      dispatchSessionLifecycle({
        type: 'RESTORE_DRAFT',
        workoutId: targetWorkoutId,
        startTime: currentActiveSession.startTime
      });
      return;
    }

    // Otherwise, initialize a fresh session for this workout
    initializedWorkoutIdRef.current = targetWorkoutId;
    isInitializedRef.current = true;
    const sessionStart = Date.now();
    setStartTime(sessionStart);
    setFinishedDuration(0);
    setFinishedSummary(null);
    dispatchSessionLifecycle({
      type: 'START',
      workoutId: wo.id,
      startTime: sessionStart
    });
    setSessionPRs([]);
    
    const initialSets: Record<string, SetLog[]> = {};

    wo.exercises.forEach(ex => {
      const exDefId = ex.exerciseDefinitionId;
      const latestHistorical = getLatestForExerciseRef.current(exDefId);
      const lastExSets = latestHistorical?.sets || null;

      // Programmed sets count (bounded 1..50) determines initial displayed rows
      const safeSetCount = sanitizeWorkoutSetCount(ex.sets, 3);
      initialSets[exDefId] = Array.from({ length: safeSetCount }, (_, idx) => {
        const prevSet = lastExSets?.[idx];
        return {
          id: generateId(),
          weight: prevSet?.weight || '',
          reps: prevSet?.reps || '',
          done: false
        };
      });
    });

    startActiveSessionRef.current(wo.id, initialSets, sessionStart);
  }, [targetWorkoutId, workouts]);

  // Ghost data & All-Time Weight PR computed via canonical derived index (O(exercises in workout) map lookup)
  const ghostData = React.useMemo<Record<string, GhostDataEntry>>(() => {
    const data: Record<string, GhostDataEntry> = {};
    if (!activeWorkout) return data;

    activeWorkout.exercises.forEach(ex => {
      const exDefId = ex.exerciseDefinitionId;
      data[exDefId] = {
        lastSession: getLatestForExercise(exDefId),
        allTimePR: getWeightPRForExercise(exDefId)
      };
    });
    return data;
  }, [activeWorkout, getLatestForExercise, getWeightPRForExercise]);

  // Memoize resolved workout exercises so references remain stable across transient set updates
  const resolvedExercises = React.useMemo<Record<string, Exercise>>(() => {
    const map: Record<string, Exercise> = {};
    if (!activeWorkout) return map;
    activeWorkout.exercises.forEach(ex => {
      map[ex.exerciseDefinitionId] = resolveWorkoutExercise(ex, exerciseDefinitions);
    });
    return map;
  }, [activeWorkout, exerciseDefinitions]);

  const updateActiveSessionSetsRef = useRef(updateActiveSessionSets);
  updateActiveSessionSetsRef.current = updateActiveSessionSets;

  // Resilient set mutation directly updating canonical active session sets.
  // Done-button clicks keep focus on the Done button and never trigger focus navigation or card changes.
  const updateSet = useCallback((exId: string, setIndex: number, field: keyof SetLog, value: string | boolean) => {
    // Input validation & sanitization
    if (typeof value === 'string') {
      if (value.length > 7) return; // Prevent unreasonable input length
      if (field === 'reps') {
        // Reps: allow empty while typing, or positive integers
        if (!/^\d*$/.test(value)) return;
      }
      if (field === 'weight') {
        // Weight: allow empty, positive integers or positive decimals (e.g. 0, 0.5, 10, 100.25)
        if (!/^\d*\.?\d*$/.test(value)) return;
      }
    }

    cancelPendingFocus();
    const shouldFlushImmediately = field === 'done';

    const currentSnapshot = sessionSetsRef.current;
    const currentExSets = currentSnapshot[exId] || [];
    if (setIndex < 0 || setIndex >= currentExSets.length) return;

    updateActiveSessionSetsRef.current(prev => {
      const currentSets = prev[exId] || [];
      if (setIndex < 0 || setIndex >= currentSets.length) return prev;
      const updatedExSets = currentSets.map((s, i) => i === setIndex ? { ...s, [field]: value } : s);
      return { ...prev, [exId]: updatedExSets };
    }, shouldFlushImmediately);
  }, [cancelPendingFocus]);

  const handleInputEnter = useCallback((exDefId: string, setIndex: number, field: SetInputField): boolean => {
    const workout = activeWorkoutRef.current;
    const setsForEx = sessionSetsRef.current[exDefId] || [];
    if (setIndex < 0 || setIndex >= setsForEx.length) return false;

    if (field === 'weight') {
      const targetSet = setsForEx[setIndex];
      requestFocus({
        exDefId,
        setKey: targetSet.id || String(setIndex),
        field: 'reps',
      });
      return true;
    }

    // Pressing Next from Reps moves to the Reps field of the next set (never Weight)
    if (setIndex + 1 < setsForEx.length) {
      const nextSet = setsForEx[setIndex + 1];
      requestFocus({
        exDefId,
        setKey: nextSet.id || String(setIndex + 1),
        field: 'reps',
      });
      return true;
    }

    if (!workout || workout.exercises.length === 0) {
      cancelPendingFocus();
      return false;
    }

    const currentExIdx = workout.exercises.findIndex((e) => e.exerciseDefinitionId === exDefId);
    if (currentExIdx < 0) {
      cancelPendingFocus();
      return false;
    }

    for (let idx = currentExIdx + 1; idx < workout.exercises.length; idx++) {
      const nextEx = workout.exercises[idx];
      const nextSets = sessionSetsRef.current[nextEx.exerciseDefinitionId] || [];
      if (nextSets.length > 0) {
        requestFocus({
          exDefId: nextEx.exerciseDefinitionId,
          setKey: nextSets[0].id || '0',
          field: 'reps',
        });
        return true;
      }
    }

    // At final set of workout: preserve native IME Done behavior and do not redirect focus
    cancelPendingFocus();
    return false;
  }, [cancelPendingFocus, requestFocus]);

  const addSet = useCallback((exId: string) => {
    cancelPendingFocus();
    updateActiveSessionSetsRef.current(prev => {
      const currentSets = prev[exId] || [];
      return {
        ...prev,
        [exId]: [...currentSets, { id: generateId(), weight: '', reps: '', done: false }]
      };
    }, true);
  }, [cancelPendingFocus]);

  const deleteSet = useCallback(async (exId: string, setIndex: number) => {
    cancelPendingFocus();
    const sets = sessionSetsRef.current[exId] || [];
    if (sets.length <= 1) return;
    
    const setToDelete = sets[setIndex];
    if (setToDelete?.done) {
      const proceed = await confirm({
        title: 'Delete Completed Set',
        message: `Are you sure you want to delete Set ${setIndex + 1}? This set is marked as completed and will be lost.`,
        isDanger: true
      });
      if (!proceed) return;
    }

    updateActiveSessionSetsRef.current(prev => {
      const currentSets = prev[exId] || [];
      if (setIndex < 0 || setIndex >= currentSets.length) return prev;
      return {
        ...prev,
        [exId]: currentSets.filter((_, i) => i !== setIndex)
      };
    }, true);
  }, [cancelPendingFocus, confirm]);

  const handleToggleExpand = useCallback((exDefId: string) => {
    cancelPendingFocus();
    setExpandedExId(prev => prev === exDefId ? null : exDefId);
  }, [cancelPendingFocus]);

  const userRef = useRef(user);
  userRef.current = user;

  const getHistoryForExerciseRef = useRef(getHistoryForExercise);
  getHistoryForExerciseRef.current = getHistoryForExercise;

  const getAiAdvice = useCallback(async (ex: Exercise) => {
    cancelPendingFocus();
    // Canonical data identity: ex is the resolved Exercise where ex.id === ex.exerciseDefinitionId
    const exDefId = ex.exerciseDefinitionId || ex.id;

    // Abort previous advice request for this exercise if one is active
    if (abortControllersRef.current.has(exDefId)) {
      abortControllersRef.current.get(exDefId)?.abort();
    }

    const requestId = `advice_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const controller = new AbortController();
    abortControllersRef.current.set(exDefId, controller);

    dispatchCoaching({ type: 'REQUEST_STARTED', exerciseId: exDefId, requestId });
    let history: any[] = [];
    try {
      // Historical lookup using canonical derived index (most recent 3 sessions)
      history = getHistoryForExerciseRef.current(exDefId).slice(0, 3);

      let idToken = '';
      const currentUser = userRef.current;
      if (currentUser && typeof currentUser.getIdToken === 'function') {
        try {
          idToken = await currentUser.getIdToken();
        } catch (tokenErr) {
          console.warn("Could not retrieve Firebase ID token:", tokenErr);
        }
      }

      const headers: Record<string, string> = {
        'Content-Type': 'application/json'
      };
      if (idToken) {
        headers['Authorization'] = `Bearer ${idToken}`;
      }

      const targetApiUrl = buildApiUrl('/api/fitness/advice');
      if (!targetApiUrl) {
        const clientAdvice = generateClientCoachingFallback(ex.name, ex.reps || '', history as any);
        dispatchCoaching({ type: 'REQUEST_FALLBACK', exerciseId: exDefId, requestId, advice: clientAdvice });
        return;
      }

      const response = await fetch(targetApiUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          exercise: ex,
          history
        }),
        signal: controller.signal
      });
      
      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.includes('application/json');

      if (!response.ok) {
        let serverErrorMsg = `Server error (${response.status})`;
        if (isJson) {
          const errData = await response.json().catch(() => null);
          if (errData && errData.error) {
            serverErrorMsg = errData.error;
          }
        } else {
          const textData = await response.text().catch(() => '');
          if (textData) {
            serverErrorMsg = textData.substring(0, 150);
          }
        }
        throw new Error(serverErrorMsg);
      }

      if (!isJson) {
        throw new Error('Server returned an invalid response format.');
      }

      const data = await response.json();
      dispatchCoaching({
        type: 'REQUEST_SUCCEEDED',
        exerciseId: exDefId,
        requestId,
        advice: data.suggestion || "No advice provided. Stick to the program!"
      });
    } catch (error: unknown) {
      if (error instanceof Error && error.name === 'AbortError') {
        // Ignored, request was aborted
        dispatchCoaching({ type: 'REQUEST_CANCELLED', exerciseId: exDefId, requestId });
        return;
      }
      const errorMessage = error instanceof Error ? error.message : String(error);
      console.error('AI Coaching advice service notice:', errorMessage);
      
      // When network fails or server is unreachable, deliver client-side progressive overload advice
      let humanMsg = generateClientCoachingFallback(ex.name, ex.reps || '', history as any);
      if (error instanceof Error) {
        const msg = error.message;
        if (msg.includes("GEMINI_API_KEY") || msg.includes("api key") || msg.includes("API key")) {
          humanMsg = "Coaching engine requires a configured GEMINI_API_KEY environment variable. Please make sure it is added inside the project Settings.";
        } else if (msg.includes("Too many advice requests") || msg.includes("rate-limit") || msg.includes("cooldown")) {
          humanMsg = "Coaching engine cooldown: " + msg;
        } else if (msg && !msg.toLowerCase().includes("fetch") && !msg.includes("Server error") && !msg.includes("invalid response")) {
          humanMsg = msg;
        }
      }

      dispatchCoaching({
        type: 'REQUEST_FALLBACK',
        exerciseId: exDefId,
        requestId,
        advice: humanMsg
      });
    } finally {
      if (abortControllersRef.current.get(exDefId) === controller) {
        abortControllersRef.current.delete(exDefId);
      }
    }
  }, [cancelPendingFocus]);

  // Calculate volume: only done === true sets count as completed training volume, respecting exercise loadMode
  const calculateVolumeLocal = () => {
    return computeSessionVolumeByLoadMode(activeWorkout, sessionSets, exerciseDefinitions);
  };

  // STEP 3: Transactional session completion flow
  // 1. Acquire immediate finishInFlightRef concurrency lock synchronously before any await
  // 2. Validate extreme parameters inside try
  // 3. Harden & sanitize SessionLog contract
  // 4. Persist (await addLog with confirmed local persistence before clearing draft)
  // 5. Trigger haptic feedback ONLY after verified local durability
  // 6. Update cycle progression if core workout
  // 7. Clear active in-flight session and render completion summary
  // 8. Release concurrency lock in exactly one finally block across all exit branches
  const executeFinishSession = async () => {
    if (finishInFlightRef.current || !activeWorkout || isSubmitting || isFinishing) return;
    finishInFlightRef.current = true;
    cancelPendingFocus();
    setIsIncompleteConfirmOpen(false);

    try {
      flushActiveSessionRef.current?.();
      dispatchSessionLifecycle({
        type: 'REQUEST_FINISH',
        workoutId: activeWorkout.id,
        startTime: startTime || Date.now()
      });

      // Safety checks for extreme or illogical inputs to secure tracking data
      const extremeSets: { exName: string; weight: number; reps: number }[] = [];
      Object.entries(sessionSets).forEach(([exDefId, sets]) => {
        const ex = activeWorkout.exercises.find(e => e.exerciseDefinitionId === exDefId);
        const exName = ex ? resolveWorkoutExercise(ex, exerciseDefinitions).name : 'Exercise';
        (sets as SetLog[]).forEach((s: SetLog) => {
          if (s.done === true) {
            const w = parseStrictWeight(s.weight, 0.0001, 5000) || 0;
            const r = parseStrictReps(s.reps, 1, 1000) || 0;
            if (w > 500 || r > 100) {
              extremeSets.push({ exName, weight: w, reps: r });
            }
          }
        });
      });

      if (extremeSets.length > 0) {
        const warningLines = extremeSets.map(e => `• ${e.exName}: ${e.weight}kg × ${e.reps} reps`).join('\n');
        const proceed = await confirm({
          title: 'Illogical Protocol Warning',
          message: `Abnormally high parameters detected:\n${warningLines}\n\nMost training routines don't exceed 500kg or 100 reps per set. Proceed only if these are genuine, intentional values and NOT typos.`,
          isDanger: true
        });
        if (!proceed) {
          dispatchSessionLifecycle({ type: 'VALIDATION_FAILED', reason: 'Abnormally high parameters cancelled' });
          return;
        }
      }

      dispatchSessionLifecycle({ type: 'VALIDATION_PASSED' });
      const elapsedSecs = startTime ? Math.floor((Date.now() - startTime) / 1000) : 0;
      setFinishedDuration(elapsedSecs);
      const calculatedDurationMinutes = Math.floor(elapsedSecs / 60);

      const effectiveStartTime = activeSessionRef.current?.startTime || startTime || Date.now();
      const logId =
        committedLogIdRef.current ||
        activeSessionRef.current?.completionLogId ||
        `${dk()}_${activeWorkout.id}_${effectiveStartTime}`;
      committedLogIdRef.current = logId;
      recordCompletionLogId?.(logId);

      const existingPersistedLog = logs?.[logId];
      const alreadyPersistedLocally = Boolean(existingPersistedLog && existingPersistedLog.complete === true);
      let summarySetsSource: Record<string, SetLog[]> = existingPersistedLog?.sets || sessionSets;

      if (!alreadyPersistedLocally) {
        const rawLog = {
          id: logId,
          workoutId: activeWorkout.id,
          date: dk(),
          sets: sessionSets,
          complete: true,
          durationMinutes: calculatedDurationMinutes
        };

        // Harden log according to GainLog contract
        const sanitizedLog = sanitizeSessionLog(rawLog);
        summarySetsSource = sanitizedLog.sets;

        // Snapshot qualifying PRs against pre-session canonical history BEFORE persistence
        const detectedPRs = calculateSessionPRs({
          workout: activeWorkout,
          sessionSets,
          exerciseDefinitions,
          getWeightPRForExercise,
          getE1RMPRForExercise
        });
        setSessionPRs(detectedPRs);

        // Await persistence: explicit local durability boundary
        const persistResult = await addLog(logId, sanitizedLog);
        if (!persistResult || persistResult.success !== true || persistResult.localPersisted !== true) {
          throw new Error(persistResult?.error || "Failed to persist workout locally.");
        }

        // Haptics fire only after confirmed durable local persistence
        haptics.success();
      }

      if (
        !isValidCalendarDate(appState?.cycleStart) &&
        activeWorkout.isCore === true &&
        typeof activeWorkout.cycleDay === 'number' &&
        Number.isInteger(activeWorkout.cycleDay) &&
        activeWorkout.cycleDay >= 1 &&
        activeWorkout.cycleDay <= CYCLE_LENGTH
      ) {
        const newCycleStart = getAdjustedCycleStart(activeWorkout.cycleDay);
        await updateCycleStart(newCycleStart);
      }

      // Snapshot final summary metrics before clearing active session so completion view stays accurate
      // Sets Done strictly reports programmed sets (completedProgrammedSets / totalProgrammedSets);
      // Total Volume includes all valid completed sets (including additional manual sets).
      const summaryProgrammedStatus = getProgrammedFinishStatus(activeWorkout, summarySetsSource);
      setFinishedSummary({
        completedSets: summaryProgrammedStatus.completedProgrammedSets,
        programmedSets: summaryProgrammedStatus.totalProgrammedSets,
        totalVolume: computeSessionVolumeByLoadMode(activeWorkout, summarySetsSource, exerciseDefinitions),
        wasPartial: summaryProgrammedStatus.hasIncompleteProgrammedSets,
      });

      // Only after durable local persistence and cycle realignment complete do we clear active session and display finish summary
      committedLogIdRef.current = null;
      clearActiveSession();
      dispatchSessionLifecycle({ type: 'COMMIT_SUCCEEDED', logId });
    } catch (err: any) {
      console.error("Failed to persist session log:", err);
      dispatchSessionLifecycle({ type: 'COMMIT_FAILED', error: err?.message || String(err) });
    } finally {
      finishInFlightRef.current = false;
    }
  };

  const programmedFinishStatus = getProgrammedFinishStatus(activeWorkout, sessionSets);

  const handleFinishClick = () => {
    if (finishInFlightRef.current || !activeWorkout || isSubmitting || isFinishing) return;
    cancelPendingFocus();
    const latestFinishStatus = getProgrammedFinishStatus(activeWorkout, sessionSetsRef.current);
    if (latestFinishStatus.hasIncompleteProgrammedSets) {
      setIsIncompleteConfirmOpen(true);
      return;
    }
    executeFinishSession();
  };

  // Logged-row counters include manual sets (distinct from programmed finish readiness above)
  const { completedSets: completedLoggedSets, targetSets: totalLoggedSets } = getSessionSetCounts(
    activeWorkout,
    sessionSets
  );
  const allExercisesDone =
    programmedFinishStatus.totalProgrammedSets > 0 &&
    !programmedFinishStatus.hasIncompleteProgrammedSets;

  useEffect(() => {
    prevAllExercisesDoneRef.current = null;
    setIsFinishAnimating(false);
    setFinishAnimationCount(0);
    if (finishAnimTimeoutRef.current) {
      clearTimeout(finishAnimTimeoutRef.current);
      finishAnimTimeoutRef.current = null;
    }
  }, [activeWorkout?.id]);

  useEffect(() => {
    return () => {
      if (finishAnimTimeoutRef.current) {
        clearTimeout(finishAnimTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!activeWorkout) return;
    const prev = prevAllExercisesDoneRef.current;

    if (prev === null) {
      prevAllExercisesDoneRef.current = allExercisesDone;
      return;
    }

    if (!prev && allExercisesDone) {
      if (!shouldReduceMotion) {
        setFinishAnimationCount((c) => c + 1);
        setIsFinishAnimating(true);
        if (finishAnimTimeoutRef.current) {
          clearTimeout(finishAnimTimeoutRef.current);
        }
        finishAnimTimeoutRef.current = setTimeout(() => {
          setIsFinishAnimating(false);
          finishAnimTimeoutRef.current = null;
        }, 520);
      }
    } else if (prev && !allExercisesDone) {
      setIsFinishAnimating(false);
      if (finishAnimTimeoutRef.current) {
        clearTimeout(finishAnimTimeoutRef.current);
        finishAnimTimeoutRef.current = null;
      }
    }

    prevAllExercisesDoneRef.current = allExercisesDone;
  }, [allExercisesDone, activeWorkout, shouldReduceMotion]);

  const handleExitAttempt = async () => {
    cancelPendingFocus();
    const proceed = await confirm({
      title: 'Abandon Active Session?',
      message: 'Your current training progress is in-flight. Exiting now will suspend or clear this active protocol. Are you sure you want to abort?',
      isDanger: true
    });
    if (proceed) {
      clearActiveSession();
      onExit();
    }
  };

  if (!activeWorkout) return (
    <Stack spacing="xl" className="py-20">
      {persistenceError && (
        <Banner
          variant="warning"
          size="compact"
          badge="DRAFT STORAGE ISSUE"
          title="Active workout storage error"
          description={persistenceError}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => flushActiveSession()}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
            >
              Retry
            </Button>
          }
        />
      )}
      <SectionHeader
        size="section"
        title="Select a Protocol to Begin"
        className="text-center sm:text-center items-center"
      />
      <Grid cols={1} colsSm={2} gap="md">
        {workouts.map((wo, woIdx) => (
          <Card
            key={wo.id ? `wo-${wo.id}-${woIdx}` : `wo-${woIdx}`}
            variant="interactive"
            padding="standard"
            onClick={async () => {
              if (activeSession && activeSession.workoutId !== wo.id) {
                const proceed = await confirm({
                  title: 'Discard Unfinished Session?',
                  message: 'All unsubmitted progress and logged sets in this active session will be lost.',
                  confirmText: 'Discard Session',
                  isDanger: true,
                });
                if (!proceed) return;
                clearActiveSession();
              }
              setSelectedWorkoutId(wo.id);
            }}
            className="text-left cursor-pointer"
          >
            <div className="text-xs font-mono text-zinc-400 mb-1">{wo.badge}</div>
            <div className="font-bold text-white text-base">{wo.name}</div>
          </Card>
        ))}
      </Grid>
    </Stack>
  );

  if (isFinishing) {
    const completionStatusText = persistenceError
      ? 'Workout Logged · Active Draft Clear Pending'
      : finishedSummary?.wasPartial
        ? 'Partial Session · Stats Synchronized'
        : 'Target Achieved · Stats Synchronized';

    return (
      <Stack spacing="lg" className="py-8 sm:py-14 text-center max-w-lg mx-auto">
        <div className="flex flex-col items-center gap-3">
          <div className="w-14 h-14 bg-emerald-500/20 text-emerald-500 rounded-full flex items-center justify-center">
            <CheckCircle2 size={30} />
          </div>
          <h1 className={TYPOGRAPHY.titlePage}>Session Cleared</h1>
        </div>

        {persistenceError && (
          <Banner
            variant="warning"
            size="compact"
            badge="DRAFT CLEAR FAILED"
            title="Completed workout saved, but failed to clear active session draft"
            description={persistenceError}
            className="text-left"
            action={
              <Button
                variant="secondary"
                size="sm"
                onClick={() => flushActiveSession()}
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
              >
                Retry Clear
              </Button>
            }
          />
        )}

        {/* Performance First: Total Volume, Sets Done, and PR achievements */}
        <Grid cols={2} gap="md">
          <StatCard
            label="Total Volume"
            value={finishedSummary ? finishedSummary.totalVolume : calculateVolumeLocal()}
            formatValue={formatCompactWeight}
            unit="kg"
            accent="emerald"
            animateValue
          />
          <StatCard
            label="Sets Done"
            value={`${finishedSummary ? finishedSummary.completedSets : programmedFinishStatus.completedProgrammedSets}/${finishedSummary ? finishedSummary.programmedSets : programmedFinishStatus.totalProgrammedSets}`}
            accent="zinc"
          />

          {sessionPRs.length > 0 && (
            <Card
              variant="featured"
              accent="orange"
              padding="standard"
              className="col-span-2 space-y-3 text-left"
            >
              <div className="flex items-center gap-2">
                <Trophy className="text-orange-500" size={16} />
                <span className={cn(TYPOGRAPHY.caption, "text-orange-400 font-bold")}>New Records Set Today!</span>
              </div>
              <div className="space-y-2">
                {sessionPRs.map((pr, idx) => (
                  <div key={`session-pr-${pr.name}-${idx}`} className={cn("flex justify-between items-center py-1.5 border-b last:border-0 text-xs", BORDER.subtle)}>
                    <div>
                      <div className="font-bold text-white leading-tight">{pr.name}</div>
                      <div className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                        {pr.isNew ? 'Baseline Established' : 'Personal Record Smashed'}
                      </div>
                    </div>
                    <Badge
                      label={`${pr.weight}kg × ${pr.reps}`}
                      color="orange"
                      size="sm"
                      dot={false}
                    />
                  </div>
                ))}
              </div>
            </Card>
          )}
        </Grid>

        {/* Completion Second: Duration & Completion Status */}
        <div
          className={cn(
            "border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-left",
            SURFACE.recessed,
            BORDER.subtle,
            RADIUS.card
          )}
        >
          <div className="flex items-center gap-2">
            <Clock size={14} className="text-zinc-400 shrink-0" aria-hidden="true" />
            <span className={cn(TYPOGRAPHY.metadata, "text-zinc-300 tabular-nums")}>
              Duration: {Math.floor(finishedDuration / 60)} min
            </span>
          </div>
          <span className={cn(TYPOGRAPHY.metadata, persistenceError ? "text-amber-400" : "text-zinc-400")}>
            {completionStatusText}
          </span>
        </div>

        <Button
          variant="primary"
          size="lg"
          fullWidth
          onClick={onExit}
          className="py-4"
        >
          Dismiss Summary
        </Button>
      </Stack>
    );
  }

  return (
    <Stack spacing="xl" className="pb-32">
      {/* Sticky Session Top Bar + Thin Logged-Sets Progress Indicator */}
      <div
        className={cn(
          "sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] z-40 -mx-4 mb-4 sm:mb-6 session-sticky-header",
          SURFACE.canvasHeader
        )}
      >
        <header
          data-testid="session-sticky-header"
          className={cn(
            "py-3 sm:py-4 flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-4 px-4",
            TRANSITION.colors
          )}
          style={{
            borderTop: `1px solid ${WORKOUT_COLORS[activeWorkout.type]}40`
          }}
        >
          <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
            <Button
              variant="ghost"
              size="icon"
              onClick={handleExitAttempt}
              icon={<ChevronLeft size={20} />}
              aria-label="Exit session"
              title="Exit session"
              className="relative after:content-[''] after:absolute after:-inset-0.5 shrink-0"
            />
            <div className="space-y-1 min-w-0">
              <Badge
                label={activeWorkout.badge}
                colorOverride={WORKOUT_COLORS[activeWorkout.type]}
                variant="subtle"
              />
              <h2 className={cn(TYPOGRAPHY.titlePage, "text-2xl sm:text-3xl break-words")}>{activeWorkout.name}</h2>
            </div>
          </div>

          <div
            data-testid="session-header-controls"
            className="flex flex-nowrap items-center justify-between md:justify-end gap-1.5 sm:gap-3 w-full md:w-auto shrink-0"
          >
            <div className={cn("h-11 flex items-center gap-1.5 font-mono px-2 sm:px-2.5 border text-zinc-300 whitespace-nowrap shrink-0", RADIUS.button, SURFACE.default, BORDER.standard)}>
              <Clock size={14} className="text-zinc-400 shrink-0" />
              <SessionClock startTime={startTime} />
            </div>

            <Badge
              label={`${completedLoggedSets}/${totalLoggedSets} LOGGED`}
              color={allExercisesDone ? 'emerald' : 'zinc'}
              variant="subtle"
              dot={false}
              className="h-11 px-2 sm:px-2.5 font-mono text-xs whitespace-nowrap shrink-0"
            />

            <div className="relative inline-flex items-center shrink-0">
              {isFinishAnimating && !shouldReduceMotion && (
                <motion.span
                  key={`finish-ring-${finishAnimationCount}`}
                  aria-hidden="true"
                  initial={{ opacity: 0.75, scale: 0.98 }}
                  animate={{ opacity: 0, scale: 1.08 }}
                  transition={{ duration: 0.52, ease: 'easeOut' }}
                  className={cn(
                    "pointer-events-none absolute inset-0 border border-orange-400/50",
                    RADIUS.button
                  )}
                />
              )}
              <motion.div
                key={finishAnimationCount > 0 && !shouldReduceMotion ? `finish-btn-${finishAnimationCount}` : 'finish-btn-idle'}
                initial={false}
                animate={
                  isFinishAnimating && !shouldReduceMotion
                    ? { scale: [1, 1.025, 1] }
                    : { scale: 1 }
                }
                transition={
                  shouldReduceMotion
                    ? { duration: 0 }
                    : { duration: 0.5, ease: 'easeOut' }
                }
              >
                <Button
                  data-testid="session-finish-button"
                  data-finish-ready={allExercisesDone ? 'true' : 'false'}
                  data-finish-animating={isFinishAnimating && !shouldReduceMotion ? 'true' : 'false'}
                  data-finish-animation-count={String(finishAnimationCount)}
                  variant={allExercisesDone ? 'primary' : 'secondary'}
                  size="md"
                  icon={!isSubmitting && allExercisesDone ? <Check size={15} /> : undefined}
                  loading={isSubmitting}
                  disabled={isSubmitting || isFinishing}
                  onClick={handleFinishClick}
                  aria-label={isSubmitting ? 'Syncing session' : 'Finish Session'}
                  className={cn(
                    CONTROL_HEIGHT.touchTarget,
                    "relative after:content-[''] after:absolute after:-inset-y-1 after:inset-x-0 h-11 px-3 sm:px-4 whitespace-nowrap shrink-0"
                  )}
                >
                  {isSubmitting ? 'Syncing...' : 'Finish'}
                </Button>
              </motion.div>
            </div>
          </div>
        </header>

        <ProgressBar
          value={completedLoggedSets}
          max={Math.max(1, totalLoggedSets)}
          color={allExercisesDone ? 'emerald' : 'orange'}
          size="sm"
          aria-label="Logged set progress"
          className="h-1 rounded-none border-x-0 border-t-0"
          fillClassName="rounded-none"
        />
      </div>

      {/* Session Completion / Validation Failure Banner */}
      {sessionLifecycle.phase === 'error' && (
        <Banner
          variant="destructive"
          badge="SESSION FINISH FAILED"
          title={sessionLifecycle.message || 'Unable to save session. Your sets are still preserved.'}
          onDismiss={() =>
            dispatchSessionLifecycle({
              type: 'START',
              workoutId: activeWorkout.id,
              startTime: startTime || Date.now()
            })
          }
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={handleFinishClick}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
            >
              Retry Finish
            </Button>
          }
        />
      )}

      {persistenceError && (
        <Banner
          variant="warning"
          size="compact"
          badge="DRAFT SAVE ISSUE"
          title="Unable to save active session draft locally"
          description={persistenceError}
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={() => flushActiveSession()}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
            >
              Retry Save
            </Button>
          }
        />
      )}

      {/* Exercises List */}
      <Stack spacing="lg">
        {activeWorkout.exercises.map((ex, exIdx) => {
          const exDefId = ex.exerciseDefinitionId;
          const resolvedEx = resolvedExercises[exDefId] || resolveWorkoutExercise(ex, exerciseDefinitions);
          return (
            <ExerciseCard
              key={`session-ex-${exDefId}-${exIdx}`}
              ex={resolvedEx}
              workoutType={activeWorkout.type}
              ghostData={ghostData[exDefId]}
              advice={coachingMap[exDefId]?.advice}
              isLoadingAdvice={coachingMap[exDefId]?.status === 'loading'}
              sets={sessionSets[exDefId] || []}
              getAiAdvice={getAiAdvice}
              updateSet={updateSet}
              addSet={addSet}
              deleteSet={deleteSet}
              isExpanded={expandedExId === exDefId}
              onToggleExpand={handleToggleExpand}
              isLastExercise={exIdx === activeWorkout.exercises.length - 1}
              registerInput={registerInput}
              onInputEnter={handleInputEnter}
              onInputFocus={cancelPendingFocus}
              onCardCommit={onCardCommit}
            />
          );
        })}

        {activeWorkout.cardio && (
          <Card variant="standard" padding="section" className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2">
                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: WORKOUT_COLORS[activeWorkout.type] }} />
                <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Active Finish Protocol</span>
              </div>
              <h3 className={cn(TYPOGRAPHY.titleSubsection, "text-white")}>{activeWorkout.cardio.name}</h3>
              <p className={cn(TYPOGRAPHY.metadata, "normal-case")}>{activeWorkout.cardio.detail}</p>
            </div>
            <div className={cn("border px-4 py-2.5 flex items-center gap-3 self-stretch sm:self-auto justify-center", SURFACE.subtle, BORDER.standard, RADIUS.card)}>
              <Clock size={16} style={{ color: WORKOUT_COLORS[activeWorkout.type] }} />
              <div className="text-left leading-none">
                <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block mb-1")}>Target Dur</span>
                <span className="text-xs font-bold font-mono tracking-tight">{activeWorkout.cardio.duration}</span>
              </div>
            </div>
          </Card>
        )}
      </Stack>

      {/* Incomplete Programmed Sets Confirmation */}
      <Dialog
        isOpen={isIncompleteConfirmOpen}
        onClose={() => setIsIncompleteConfirmOpen(false)}
        size="sm"
      >
        <DialogHeader
          eyebrow="Incomplete Session"
          title="Finish Workout Early?"
        />
        <DialogBody className="my-4 space-y-3">
          <div className={cn("grid grid-cols-2 gap-3 p-3 border text-center", SURFACE.recessed, BORDER.subtle, RADIUS.card)}>
            <div>
              <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block mb-1")}>Completed</span>
              <span className="text-base font-bold font-mono tabular-nums text-white">
                {programmedFinishStatus.completedProgrammedSets}/{programmedFinishStatus.totalProgrammedSets}
              </span>
            </div>
            <div>
              <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block mb-1")}>Remaining</span>
              <span className="text-base font-bold font-mono tabular-nums text-amber-400">
                {programmedFinishStatus.remainingProgrammedSets}
              </span>
            </div>
          </div>
          <p className={TYPOGRAPHY.bodySecondary}>
            Your completed sets and logged numbers will still be saved to history.
          </p>
        </DialogBody>
        <DialogFooter className="mt-4">
          <Button
            variant="secondary"
            size="md"
            onClick={() => setIsIncompleteConfirmOpen(false)}
            className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
          >
            Return to Session
          </Button>
          <Button
            variant="primary"
            size="md"
            disabled={isSubmitting || isFinishing}
            loading={isSubmitting}
            onClick={executeFinishSession}
            className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
          >
            Finish Anyway
          </Button>
        </DialogFooter>
      </Dialog>
    </Stack>
  );
};
