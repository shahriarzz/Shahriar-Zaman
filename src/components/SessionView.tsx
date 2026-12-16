import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { format, subDays } from 'date-fns';
import { motion, useReducedMotion } from 'motion/react';
import { ChevronLeft, ChevronDown, Plus, Check, CheckCircle2, Trophy, Clock, Zap, Trash2, ArrowLeftRight, Search } from 'lucide-react';
import { useFitness } from '../context/FitnessContext';
import { useActiveSessionContext } from '../context/ActiveSessionContext';
import { useConfirm } from '../context/ConfirmContext';
import {
  Routine,
  RoutineExercise,
  ResolvedRoutineExercise,
  LegacyWorkout,
  SetLog,
  SetType,
  WorkoutType,
  ExerciseDefinition,
  ExerciseSnapshot,
  HistoricalScheduleSnapshot,
  RoutineSnapshot,
  SessionLog,
  UnitSystem,
  DistanceUnit,
} from '../types/fitness';
import { WORKOUT_COLORS, dk, generateId, getAdjustedCycleStart } from '../utils/fitnessHelpers';
import {
  resolveExerciseLoadMode,
  resolveRoutineExercise,
  resolveWorkoutExercise,
  filterExerciseDefinitions,
  formatEquipmentSummary,
  formatMuscleSummary,
  createExerciseDefinitionMap,
} from '../utils/exerciseResolver';
import {
  sanitizeSessionLog,
  calculateSetsVolume,
  calculateE1RM,
  parseStrictWeight,
  parseStrictReps,
  parseStrictRpe,
  parseStrictRir,
  sanitizeWorkoutSetCount,
  isValidCalendarDate,
} from '../utils/fitnessCalculations';
import { buildExerciseSnapshotFromDef } from '../utils/fitnessMigration';
import {
  formatWeight,
  formatCompactTonnage,
  formatStoredWeightStringForInput,
  parseWeightInputToCanonicalString,
  getWeightUnitLabel,
  convertWeightForDisplay,
  roundWeightForDisplay,
  convertDistanceForDisplay,
  convertDistanceInputToMeters,
  formatDurationSeconds,
  formatDistance,
} from '../utils/unitConversion';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import {
  ExerciseSessionHistoryEntry,
  WeightPRRecord,
  E1RMPRRecord,
  isNewPersonalBest,
  selectBestPreviousSet,
  compareExercisePerformanceToPrevious,
  getProgrammedFinishStatus,
} from '../utils/fitnessDerivedSelectors';
import { cn } from '../lib/utils';
import { haptics } from '../utils/haptics';
import { buildApiUrl } from '../utils/apiConfig';
import { generateClientCoachingFallback } from '../utils/aiAdviceFallback';
import {
  initialSessionLifecycleState,
  sessionLifecycleTransition,
} from '../state/session/sessionMachine';
import {
  initialCoachingState,
  coachingTransition,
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
  DialogFooter,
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
  routine?: Routine | LegacyWorkout;
  workout?: Routine | LegacyWorkout;
  sessionSets: Record<string, SetLog[]>;
  exerciseDefinitions: ExerciseDefinition[];
  exerciseSubstitutions?: Record<string, string>;
  getWeightPRForExercise: (exDefId: string) => WeightPRRecord | null;
  getE1RMPRForExercise?: (exDefId: string) => E1RMPRRecord | null;
}

function buildRoutineSnapshotSafe(routine: Routine): RoutineSnapshot {
  return {
    name: routine.name || 'Training Session',
    type: routine.type || 'custom',
    ...(routine.description ? { description: routine.description } : {}),
  };
}

function isRoutineShape(target: Routine | LegacyWorkout | null | undefined): target is Routine {
  return Boolean(target && 'exerciseAssignments' in target && Array.isArray(target.exerciseAssignments));
}

/**
 * Pure evaluator for session qualifying PRs against pre-session canonical history.
 * Must be executed BEFORE persisting the session via addLog() so comparisons
 * evaluate today's performance against historical records rather than against itself.
 */
export function calculateSessionPRs({
  routine,
  workout,
  sessionSets,
  exerciseDefinitions,
  exerciseSubstitutions,
  getWeightPRForExercise,
  getE1RMPRForExercise,
}: CalculateSessionPRsParams): SessionPR[] {
  const target = routine ?? workout;
  if (!target) return [];

  const defsMap = createExerciseDefinitionMap(exerciseDefinitions);
  const aggregatedByDefId = new Map<string, { exName: string; validDoneToday: { w: number; r: number }[] }>();

  const collectAssignment = (assignmentKey: string, performedDefId: string, resolvedEx: ResolvedRoutineExercise) => {
    if (resolveExerciseLoadMode(resolvedEx) !== 'external') return;
    if (resolvedEx.trackingMode && resolvedEx.trackingMode !== 'weight_reps') return;
    const todaySets = sessionSets[assignmentKey] || [];
    const validDoneToday: { w: number; r: number }[] = [];
    todaySets.forEach((s) => {
      if (!s.done || s.setType === 'warmup') return;
      const w = parseStrictWeight(s.weight, 0.0001, 5000);
      const r = parseStrictReps(s.reps, 1, 1000);
      if (w !== null && r !== null) {
        validDoneToday.push({ w, r });
      }
    });
    if (validDoneToday.length === 0) return;

    const existing = aggregatedByDefId.get(performedDefId);
    if (existing) {
      existing.validDoneToday.push(...validDoneToday);
    } else {
      aggregatedByDefId.set(performedDefId, {
        exName: resolvedEx.name || 'Exercise',
        validDoneToday,
      });
    }
  };

  if (isRoutineShape(target)) {
    target.exerciseAssignments.forEach((assignment) => {
      const performedDefId = exerciseSubstitutions?.[assignment.id] || assignment.exerciseDefinitionId;
      const resolvedEx = resolveRoutineExercise(assignment, defsMap, performedDefId);
      collectAssignment(assignment.id, performedDefId, resolvedEx);
    });
  } else if (target && 'exercises' in target && Array.isArray(target.exercises)) {
    target.exercises.forEach((ex) => {
      const performedDefId = exerciseSubstitutions?.[ex.id] || ex.exerciseDefinitionId;
      const resolvedEx = resolveWorkoutExercise(ex, defsMap);
      collectAssignment(ex.exerciseDefinitionId, performedDefId, resolvedEx);
    });
  }

  const prs: SessionPR[] = [];

  aggregatedByDefId.forEach(({ exName, validDoneToday }, exDefId) => {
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
      prs.push({
        exerciseDefinitionId: exDefId,
        name: exName,
        weight: todayMaxWeight,
        reps: String(todayMaxReps),
        isNew: true,
        isWeightPR: true,
        isE1RMPR: true,
      });
      return;
    }

    const isWeightPR = isNewPersonalBest({ weight: todayMaxWeight, reps: todayMaxReps }, prevWeightPR);
    const prevMaxE1 =
      prevE1RMPR?.maxEpley ??
      (prevWeightPR && prevWeightPR.weight > 0 ? calculateE1RM(prevWeightPR.weight, prevWeightPR.reps) : 0);
    const isE1RMPR = prevMaxE1 > 0 ? todayMaxE1RM > prevMaxE1 : todayMaxE1RM > 0;

    if (isWeightPR || isE1RMPR) {
      if (isWeightPR) {
        prs.push({
          exerciseDefinitionId: exDefId,
          name: exName,
          weight: todayMaxWeight,
          reps: String(todayMaxReps),
          isNew: false,
          isWeightPR: true,
          isE1RMPR,
        });
      } else {
        prs.push({
          exerciseDefinitionId: exDefId,
          name: exName,
          weight: bestE1RMWeight,
          reps: String(bestE1RMReps),
          isNew: false,
          isWeightPR: false,
          isE1RMPR: true,
        });
      }
    }
  });

  return prs;
}

export function getSessionSetCounts(
  workout: Routine | LegacyWorkout | null | undefined,
  sessionSets: Record<string, SetLog[]>
): { completedSets: number; targetSets: number } {
  if (!workout) {
    return { completedSets: 0, targetSets: 0 };
  }

  let completedSets = 0;
  let targetSets = 0;

  if (isRoutineShape(workout)) {
    workout.exerciseAssignments.forEach((ex) => {
      const setsForEx = sessionSets[ex.id] || [];
      const exCompleted = setsForEx.filter((s) => s?.done === true).length;
      const prescribedCount =
        Array.isArray(ex.setPrescriptions) && ex.setPrescriptions.length > 0
          ? ex.setPrescriptions.length
          : ex.prescribedSets || 0;
      const exTarget = Math.max(prescribedCount, setsForEx.length);
      completedSets += exCompleted;
      targetSets += exTarget;
    });
  } else if ('exercises' in workout && Array.isArray(workout.exercises)) {
    workout.exercises.forEach((ex) => {
      const setsForEx = sessionSets[ex.exerciseDefinitionId] || [];
      const exCompleted = setsForEx.filter((s) => s?.done === true).length;
      const exTarget = Math.max(ex.sets || 0, setsForEx.length);
      completedSets += exCompleted;
      targetSets += exTarget;
    });
  }

  return { completedSets, targetSets };
}

export function areAllProgrammedSetsDone(
  workout: Routine | LegacyWorkout | null | undefined,
  sessionSets: Record<string, SetLog[]>
): boolean {
  const status = getProgrammedFinishStatus(workout, sessionSets);
  return status.totalProgrammedSets > 0 && !status.hasIncompleteProgrammedSets;
}

export function computeSessionVolumeByLoadMode(
  workout: Routine | LegacyWorkout | null | undefined,
  sessionSets: Record<string, SetLog[]>,
  exerciseDefinitions: ExerciseDefinition[],
  exerciseSubstitutions?: Record<string, string>,
  exerciseSnapshots?: Record<string, ExerciseSnapshot>
): number {
  if (!sessionSets) return 0;
  const defsMap = createExerciseDefinitionMap(exerciseDefinitions);
  let total = 0;

  Object.entries(sessionSets).forEach(([assignmentKey, sets]) => {
    if (!Array.isArray(sets) || sets.length === 0) return;

    let performedDefId = exerciseSubstitutions?.[assignmentKey] || exerciseSnapshots?.[assignmentKey]?.exerciseDefinitionId;
    if (!performedDefId && isRoutineShape(workout)) {
      const foundAssignment = workout.exerciseAssignments.find((a) => a.id === assignmentKey);
      performedDefId = foundAssignment?.exerciseDefinitionId;
    } else if (!performedDefId && workout && 'exercises' in workout && Array.isArray(workout.exercises)) {
      const legacyEx = workout.exercises.find((e) => e.exerciseDefinitionId === assignmentKey || e.id === assignmentKey);
      performedDefId = legacyEx?.exerciseDefinitionId;
    }
    performedDefId = performedDefId || assignmentKey;

    const def = defsMap.get(performedDefId);
    const snapLoadMode = exerciseSnapshots?.[assignmentKey]?.loadMode;
    const loadMode = snapLoadMode ?? resolveExerciseLoadMode(def);
    total += calculateSetsVolume(sets, loadMode);
  });

  return total;
}

export type SetInputField = 'weight' | 'reps';

export interface SetInputFocusTarget {
  assignmentKey: string;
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
          ? `Added`
          : loadMode === 'assistance'
            ? `Assist`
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
  const rawPrescribedCount =
    Array.isArray(ex.setPrescriptions) && ex.setPrescriptions.length > 0
      ? ex.setPrescriptions.length
      : (ex.prescribedSets ?? ex.sets);
  const programmedSetCount =
    typeof rawPrescribedCount === 'number' && Number.isFinite(rawPrescribedCount) && rawPrescribedCount > 0
      ? Math.floor(rawPrescribedCount)
      : 0;
  const prescribedRepsLabel = ex.prescribedReps ?? ex.reps ?? '10–12';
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
  const [expandedSetOptionsIdx, setExpandedSetOptionsIdx] = useState<number | null>(null);
  const [localWeightDrafts, setLocalWeightDrafts] = useState<Record<string, string>>({});
  const [localDistanceDrafts, setLocalDistanceDrafts] = useState<Record<string, string>>({});
  const focusedFieldRef = useRef<string | null>(null);

  // Clear local drafts when unitSystem changes so converted values render accurately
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
      timer = setTimeout(() => setJustCompleted(false), 450);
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

  const handleSetDone = (exKey: string, si: number, currentDone: boolean) => {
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
  };

  const shouldReduceMotion = useReducedMotion();

  const bestPreviousSet = useMemo(
    () => (isExpanded ? selectBestPreviousSet(lastSession) : null),
    [isExpanded, lastSession]
  );
  const perfComparison = useMemo(
    () => (isExpanded ? compareExercisePerformanceToPrevious(setsForEx, lastSession) : null),
    [isExpanded, setsForEx, lastSession]
  );

  const panelId = `exercise-panel-${assignmentKey}`;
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
                const parsedW = parseStrictWeight(s.weight, 0, 5000);
                const parsedR = parseStrictReps(s.reps, 0, 1000);
                const isExtremeWeight = parsedW !== null && parsedW > 500;
                const isExtremeReps = parsedR !== null && parsedR > 100;
                const isExtreme = isExtremeWeight || isExtremeReps;
                const isFinalWorkoutSet = isLastExercise && si === setsForEx.length - 1;
                const prescriptionHint = ex.setPrescriptions?.[si];
                const isOptionsOpen = expandedSetOptionsIdx === si;
                const hasSetMeta =
                  (s.setType && s.setType !== 'working') ||
                  s.rpe !== undefined ||
                  s.rir !== undefined;

                const weightDisplayValue =
                  localWeightDrafts[setKey] !== undefined
                    ? localWeightDrafts[setKey]
                    : formatStoredWeightStringForInput(s.weight, unitSystem);

                const distanceDisplayValue =
                  localDistanceDrafts[setKey] !== undefined
                    ? localDistanceDrafts[setKey]
                    : s.distanceMeters !== undefined && s.distanceMeters > 0
                      ? String(Math.round(convertDistanceForDisplay(s.distanceMeters, distanceUnit) * 100) / 100)
                      : '';

                return (
                  <div
                    key={s.id ? `set-${assignmentKey}-${s.id}-${si}` : `set-${assignmentKey}-${si}`}
                    className={cn(
                      "space-y-1.5 px-0 sm:px-2 py-1 transition-colors duration-500 motion-reduce:transition-none",
                      RADIUS.card,
                      flashingSets.has(si) ? "bg-emerald-500/10" : "bg-transparent"
                    )}
                  >
                    <div className="grid grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_44px_44px] sm:grid-cols-[40px_1fr_1fr_60px_45px] gap-1 sm:gap-3 items-center">
                      <button
                        type="button"
                        onClick={() => setExpandedSetOptionsIdx((prev) => (prev === si ? null : si))}
                        aria-expanded={isOptionsOpen}
                        aria-label={`Set ${si + 1} options`}
                        title="Set type & RPE/RIR"
                        className={cn(
                          TYPOGRAPHY.metadata,
                          CONTROL_HEIGHT.touchTarget,
                          "sm:min-h-[36px] sm:min-w-[40px] flex items-center justify-center rounded-xl text-center tabular-nums cursor-pointer hover:text-orange-400 transition-colors",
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
                              updateSet(assignmentKey, si, 'durationSeconds', undefined);
                              return;
                            }
                            if (/^\d+$/.test(raw)) {
                              const num = Number(raw);
                              if (num >= 0 && num <= 86400) {
                                updateSet(assignmentKey, si, 'durationSeconds', num);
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
                            focusedFieldRef.current = `${setKey}:distance`;
                            onInputFocus?.();
                          }}
                          onBlur={() => {
                            focusedFieldRef.current = null;
                            setLocalDistanceDrafts((prev) => {
                              if (!(setKey in prev)) return prev;
                              const next = { ...prev };
                              delete next[setKey];
                              return next;
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && onInputEnter?.(assignmentKey, si, 'weight')) {
                              e.preventDefault();
                            }
                          }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw.length > 7 || !/^\d*\.?\d*$/.test(raw)) return;
                            setLocalDistanceDrafts((prev) => ({ ...prev, [setKey]: raw }));
                            if (!raw) {
                              updateSet(assignmentKey, si, 'distanceMeters', undefined);
                              return;
                            }
                            if (/^\d+(\.\d+)?$/.test(raw)) {
                              const meters = Math.round(convertDistanceInputToMeters(Number(raw), distanceUnit));
                              if (meters >= 0 && meters <= 500000) {
                                updateSet(assignmentKey, si, 'distanceMeters', meters);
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
                            focusedFieldRef.current = `${setKey}:weight`;
                            onInputFocus?.();
                          }}
                          onBlur={() => {
                            focusedFieldRef.current = null;
                            setLocalWeightDrafts((prev) => {
                              if (!(setKey in prev)) return prev;
                              const next = { ...prev };
                              delete next[setKey];
                              return next;
                            });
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
                            setLocalWeightDrafts((prev) => ({ ...prev, [setKey]: raw }));
                            if (raw === '') {
                              updateSet(assignmentKey, si, 'weight', '');
                              return;
                            }
                            const cleaned = raw.endsWith('.') ? raw.slice(0, -1) : raw;
                            if (cleaned === '') {
                              updateSet(assignmentKey, si, 'weight', '');
                              return;
                            }
                            const canonicalKg = parseWeightInputToCanonicalString(cleaned, unitSystem);
                            updateSet(assignmentKey, si, 'weight', canonicalKg);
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
                            setLocalWeightDrafts((prev) => {
                              if (!(setKey in prev)) return prev;
                              const next = { ...prev };
                              delete next[setKey];
                              return next;
                            });
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' && onInputEnter?.(assignmentKey, si, 'reps')) {
                              e.preventDefault();
                            }
                          }}
                          onChange={(e) => {
                            const raw = e.target.value;
                            if (raw.length > 8 || !/^\d*\.?\d*$/.test(raw)) return;
                            setLocalWeightDrafts((prev) => ({ ...prev, [setKey]: raw }));
                            const cleaned = raw.endsWith('.') ? raw.slice(0, -1) : raw;
                            updateSet(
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
                              updateSet(assignmentKey, si, 'durationSeconds', undefined);
                              return;
                            }
                            if (/^\d+$/.test(raw)) {
                              const num = Number(raw);
                              if (num >= 0 && num <= 86400) {
                                updateSet(assignmentKey, si, 'durationSeconds', num);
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
                          onChange={(e) => updateSet(assignmentKey, si, 'reps', e.target.value)}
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
                          onClick={() => handleSetDone(assignmentKey, si, s.done)}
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
                            deleteSet(assignmentKey, si);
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
                                  updateSet(assignmentKey, si, 'setType', opt.value);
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
                                  updateSet(assignmentKey, si, 'rpe', undefined);
                                  return;
                                }
                                const parsed = parseStrictRpe(Number(raw));
                                if (parsed !== undefined) {
                                  updateSet(assignmentKey, si, 'rpe', parsed);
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
                                  updateSet(assignmentKey, si, 'rir', undefined);
                                  return;
                                }
                                const parsed = parseStrictRir(Number(raw));
                                if (parsed !== undefined) {
                                  updateSet(assignmentKey, si, 'rir', parsed);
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
        </motion.div>
      )}
    </motion.div>
  );
});

export interface SessionViewProps {
  onExit: () => void;
  routineId?: string | null;
  workoutId?: string | null;
  onCardCommit?: (assignmentKey: string) => void;
}

const EMPTY_SESSION_SETS: Record<string, SetLog[]> = {};

export const SessionView: React.FC<SessionViewProps> = ({ onExit, routineId, workoutId, onCardCommit }) => {
  const {
    routines,
    activeProgram,
    exerciseDefinitions,
    logs,
    appState,
    addLog,
    updateProgramSchedule,
    updateCycleStart,
    updateRoutineExercise,
    user,
  } = useFitness();
  const {
    activeSession,
    startActiveSession,
    updateActiveSessionSets,
    substituteExerciseInSession,
    reconcileLoadedDraft,
    clearActiveSession,
    flushActiveSession,
    recordCompletionLogId,
    persistenceError,
  } = useActiveSessionContext();
  const {
    getLatestForExercise,
    getLatestForAssignment,
    getWeightPRForExercise,
    getE1RMPRForExercise,
    getHistoryForExercise,
    programScheduleResolver,
  } = useFitnessDerivedData();
  const { confirm } = useConfirm();

  const unitSystem = appState?.preferences?.unitSystem ?? 'metric';
  const distanceUnit = appState?.preferences?.distanceUnit ?? (unitSystem === 'imperial' ? 'mi' : 'km');
  const unitLabel = getWeightUnitLabel(unitSystem);

  const [selectedRoutineId, setSelectedRoutineId] = useState<string | null>(null);
  const [activeRoutine, setActiveRoutine] = useState<Routine | null>(null);
  const [isUsingArchivedSnapshot, setIsUsingArchivedSnapshot] = useState(false);

  const targetRoutineId = routineId ?? workoutId ?? selectedRoutineId ?? activeSession?.routineId ?? null;

  const sessionSets =
    activeSession && activeSession.routineId === targetRoutineId && activeSession.sessionSets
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
  const [swapAssignmentKey, setSwapAssignmentKey] = useState<string | null>(null);
  const [swapSearchQuery, setSwapSearchQuery] = useState('');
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
  const inputRegistryRef = useRef<Map<string, HTMLInputElement>>(new Map());
  const pendingFocusRef = useRef<(SetInputFocusTarget & { token: number }) | null>(null);
  const focusTokenRef = useRef<number>(0);

  const defsMap = useMemo(() => createExerciseDefinitionMap(exerciseDefinitions), [exerciseDefinitions]);

  // Ensure any pre-existing v1 draft is reconciled cleanly against canonical routines
  useEffect(() => {
    if (Array.isArray(routines) && routines.length > 0 && defsMap.size > 0) {
      reconcileLoadedDraft?.(routines, defsMap, activeProgram?.id);
    }
  }, [reconcileLoadedDraft, routines, defsMap, activeProgram?.id]);

  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;

  const startActiveSessionRef = useRef(startActiveSession);
  startActiveSessionRef.current = startActiveSession;

  const getLatestForAssignmentRef = useRef(getLatestForAssignment);
  getLatestForAssignmentRef.current = getLatestForAssignment;

  const getLatestForExerciseRef = useRef(getLatestForExercise);
  getLatestForExerciseRef.current = getLatestForExercise;

  const programScheduleResolverRef = useRef(programScheduleResolver);
  programScheduleResolverRef.current = programScheduleResolver;

  const activeProgramRef = useRef(activeProgram);
  activeProgramRef.current = activeProgram;

  const activeRoutineRef = useRef(activeRoutine);
  activeRoutineRef.current = activeRoutine;

  const sessionSetsRef = useRef(sessionSets);
  sessionSetsRef.current = sessionSets;

  const expandedExIdRef = useRef(expandedExId);
  expandedExIdRef.current = expandedExId;

  const initializedRoutineIdRef = useRef<string | null>(null);
  const isInitializedRef = useRef<boolean>(false);
  const autoExpandedRoutineIdRef = useRef<string | null>(null);
  const finishInFlightRef = useRef<boolean>(false);
  const committedLogIdRef = useRef<string | null>(null);

  const cancelPendingFocus = useCallback(() => {
    focusTokenRef.current += 1;
    pendingFocusRef.current = null;
  }, []);

  const registerInput = useCallback(
    (assignmentKey: string, setKey: string, field: SetInputField, el: HTMLInputElement | null) => {
      const key = `${assignmentKey}:${setKey}:${field}`;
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
    const key = `${target.assignmentKey}:${target.setKey}:${target.field}`;

    if (expandedExIdRef.current === target.assignmentKey) {
      const el = inputRegistryRef.current.get(key);
      if (el && el.isConnected && !el.disabled) {
        pendingFocusRef.current = null;
        el.focus();
        return;
      }
    }

    pendingFocusRef.current = { token, ...target };
    if (expandedExIdRef.current !== target.assignmentKey) {
      setExpandedExId(target.assignmentKey);
    }
  }, []);

  useEffect(() => {
    const pending = pendingFocusRef.current;
    if (!pending) return;

    if (pending.token !== focusTokenRef.current) {
      pendingFocusRef.current = null;
      return;
    }

    if (expandedExId !== pending.assignmentKey) return;

    const currentSets = sessionSets[pending.assignmentKey] || [];
    const targetStillExists = currentSets.some((s, idx) => (s.id || String(idx)) === pending.setKey);
    if (!targetStillExists) {
      pendingFocusRef.current = null;
      return;
    }

    const key = `${pending.assignmentKey}:${pending.setKey}:${pending.field}`;
    const el = inputRegistryRef.current.get(key);
    if (el && el.isConnected && !el.disabled) {
      pendingFocusRef.current = null;
      el.focus();
    }
  }, [expandedExId, sessionSets]);

  // Resolve active routine: prefer frozen routineSnapshotAtStart during an in-flight session
  // so concurrent Manage edits/reorders/archival never mutate the running workout.
  useEffect(() => {
    if (!targetRoutineId) {
      setActiveRoutine(null);
      setIsUsingArchivedSnapshot(false);
      return;
    }
    const draft = activeSessionRef.current;
    const found = (routines || []).find((r) => r.id === targetRoutineId);
    if (draft && draft.routineId === targetRoutineId && draft.routineSnapshotAtStart) {
      setActiveRoutine(draft.routineSnapshotAtStart);
      setIsUsingArchivedSnapshot(!found || found.status === 'archived');
      return;
    }
    if (found) {
      setActiveRoutine(found);
      setIsUsingArchivedSnapshot(found.status === 'archived');
      return;
    }
    if (draft && draft.routineId === targetRoutineId && draft.routineSnapshot) {
      const snapshotKeys = Object.keys(draft.sessionSets || {});
      const assignments: RoutineExercise[] = snapshotKeys.map((key, idx) => {
        const snap = draft.exerciseSnapshots?.[key];
        const setsList = draft.sessionSets[key] || [];
        return {
          id: key,
          exerciseDefinitionId: snap?.plannedExerciseDefinitionId || snap?.exerciseDefinitionId || key,
          order: idx,
          prescribedSets: Math.max(1, setsList.length || 3),
          prescribedReps: '10–12',
        };
      });
      setActiveRoutine({
        id: targetRoutineId,
        name: draft.routineSnapshot.name,
        type: draft.routineSnapshot.type,
        description: draft.routineSnapshot.description || '',
        status: 'archived',
        exerciseAssignments: assignments,
        createdAt: draft.startTime,
        updatedAt: draft.startTime,
      });
      setIsUsingArchivedSnapshot(true);
      return;
    }

    setActiveRoutine(null);
    setIsUsingArchivedSnapshot(false);
  }, [targetRoutineId, routines, activeSession?.routineId, activeSession?.routineSnapshotAtStart]);

  useEffect(() => {
    cancelPendingFocus();
  }, [activeRoutine?.id, cancelPendingFocus]);

  useEffect(() => {
    return () => {
      cancelPendingFocus();
      // eslint-disable-next-line react-hooks/exhaustive-deps
      abortControllersRef.current.forEach((controller) => controller.abort());
    };
  }, [cancelPendingFocus]);

  const flushActiveSessionRef = useRef(flushActiveSession);
  flushActiveSessionRef.current = flushActiveSession;
  useEffect(() => {
    return () => {
      if (activeSessionRef.current) {
        flushActiveSessionRef.current?.({ onlyIfPending: true });
      }
    };
  }, []);

  // Auto-expand first incomplete exercise assignment once per routine load
  useEffect(() => {
    if (!activeRoutine) {
      autoExpandedRoutineIdRef.current = null;
      return;
    }
    if (autoExpandedRoutineIdRef.current === activeRoutine.id) return;
    if (activeRoutine.exerciseAssignments.length === 0) {
      autoExpandedRoutineIdRef.current = activeRoutine.id;
      return;
    }

    const hasSessionSetsInitialized = activeRoutine.exerciseAssignments.some(
      (ex) => (sessionSets[ex.id] || []).length > 0
    );
    if (!hasSessionSetsInitialized) return;

    autoExpandedRoutineIdRef.current = activeRoutine.id;
    const firstIncomplete = activeRoutine.exerciseAssignments.find((ex) => {
      const setsForEx = sessionSets[ex.id] || [];
      const targetCount = ex.setPrescriptions?.length || ex.prescribedSets || 0;
      return !(
        setsForEx.length >= targetCount &&
        setsForEx.length > 0 &&
        setsForEx.every((s) => s?.done === true)
      );
    });
    setExpandedExId(firstIncomplete?.id || activeRoutine.exerciseAssignments[0]?.id || null);
  }, [activeRoutine, sessionSets]);

  // Session Initialization (runs once per targetRoutineId)
  useEffect(() => {
    if (!targetRoutineId) return;

    const currentActiveSession = activeSessionRef.current;

    if (isInitializedRef.current && initializedRoutineIdRef.current === targetRoutineId) {
      return;
    }

    // Restoring existing in-flight draft (works even if routine was deleted/archived)
    if (currentActiveSession && currentActiveSession.routineId === targetRoutineId) {
      initializedRoutineIdRef.current = targetRoutineId;
      isInitializedRef.current = true;
      setStartTime(currentActiveSession.startTime);
      setFinishedDuration(Math.floor((Date.now() - currentActiveSession.startTime) / 1000));
      dispatchSessionLifecycle({
        type: 'RESTORE_DRAFT',
        workoutId: targetRoutineId,
        startTime: currentActiveSession.startTime,
      });
      return;
    }

    const r = (routines || []).find((item) => item.id === targetRoutineId);
    if (!r) return;

    initializedRoutineIdRef.current = targetRoutineId;
    isInitializedRef.current = true;
    const sessionStart = Date.now();
    setStartTime(sessionStart);
    setFinishedDuration(0);
    setFinishedSummary(null);
    dispatchSessionLifecycle({
      type: 'START',
      workoutId: r.id,
      startTime: sessionStart,
    });
    setSessionPRs([]);

    const initialSets: Record<string, SetLog[]> = {};
    const initialExerciseSnapshots: Record<string, ExerciseSnapshot> = {};

    (r.exerciseAssignments || []).forEach((assignment) => {
      const latestForAssignment = getLatestForAssignmentRef.current?.(assignment.id);
      const latestForDef = getLatestForExerciseRef.current(assignment.exerciseDefinitionId);
      const lastExSets = (latestForAssignment ?? latestForDef)?.sets || null;
      const prescriptions = assignment.setPrescriptions;
      const safeSetCount =
        Array.isArray(prescriptions) && prescriptions.length > 0
          ? prescriptions.length
          : sanitizeWorkoutSetCount(assignment.prescribedSets, 3);

      initialSets[assignment.id] = Array.from({ length: safeSetCount }, (_, idx) => {
        const prevSet = lastExSets?.[idx];
        const presc = prescriptions?.[idx];
        const weightVal =
          presc?.targetWeightKg !== undefined
            ? String(presc.targetWeightKg)
            : prevSet?.weight || '';
        const repsVal =
          presc?.targetReps !== undefined
            ? (/^\d+$/.test(String(presc.targetReps).trim()) ? String(presc.targetReps).trim() : '')
            : prevSet?.reps || '';
        return {
          id: generateId(),
          weight: weightVal,
          reps: repsVal,
          done: false,
          ...(presc?.type && presc.type !== 'working' ? { setType: presc.type } : {}),
          ...(presc?.targetDurationSeconds !== undefined
            ? { durationSeconds: presc.targetDurationSeconds }
            : prevSet?.durationSeconds !== undefined
              ? { durationSeconds: prevSet.durationSeconds }
              : {}),
          ...(presc?.targetDistanceMeters !== undefined
            ? { distanceMeters: presc.targetDistanceMeters }
            : prevSet?.distanceMeters !== undefined
              ? { distanceMeters: prevSet.distanceMeters }
              : {}),
        };
      });

      initialExerciseSnapshots[assignment.id] = buildExerciseSnapshotFromDef(
        assignment.id,
        assignment.exerciseDefinitionId,
        defsMap.get(assignment.exerciseDefinitionId)
      );
    });

    const todayScheduleState = programScheduleResolverRef.current?.getDayState?.(new Date()) ?? null;
    const currentActiveProg = activeProgramRef.current;
    const scheduleOccurrenceId = todayScheduleState?.occurrenceId ?? null;
    const scheduleSnapshot: HistoricalScheduleSnapshot | null =
      currentActiveProg && todayScheduleState
        ? {
            programId: currentActiveProg.id,
            programName: currentActiveProg.name,
            mode: currentActiveProg.schedule.mode,
            schedulePosition: todayScheduleState.schedulePosition,
            weekday: todayScheduleState.weekday,
            kind: todayScheduleState.kind,
            expectedRoutineId: todayScheduleState.routineId,
            ...(todayScheduleState.expectedRoutine?.name
              ? { expectedRoutineName: todayScheduleState.expectedRoutine.name }
              : {}),
            wasScheduledRoutineMatch: Boolean(
              todayScheduleState.isExpectedTrainingDay && todayScheduleState.routineId === r.id
            ),
          }
        : null;

    startActiveSessionRef.current({
      routineId: r.id,
      programId: currentActiveProg?.id ?? null,
      sessionSets: initialSets,
      routineSnapshot: buildRoutineSnapshotSafe(r),
      routineSnapshotAtStart: r,
      ...(scheduleOccurrenceId ? { scheduleOccurrenceId } : {}),
      ...(scheduleSnapshot ? { scheduleSnapshot } : {}),
      exerciseSnapshots: initialExerciseSnapshots,
      startTime: sessionStart,
    });
  }, [targetRoutineId, routines, defsMap, activeProgram?.id]);

  // Compute deterministic superset badges ("Superset A", "Superset B", ...) in assignment order
  const supersetLabelsByAssignment = useMemo(() => {
    const map = new Map<string, string>();
    if (!activeRoutine) return map;
    const groupLetters = new Map<string, string>();
    let letterIdx = 0;
    const groupCounts = new Map<string, number>();

    activeRoutine.exerciseAssignments.forEach((a) => {
      if (a.supersetGroupId) {
        groupCounts.set(a.supersetGroupId, (groupCounts.get(a.supersetGroupId) || 0) + 1);
      }
    });

    activeRoutine.exerciseAssignments.forEach((a) => {
      if (!a.supersetGroupId || (groupCounts.get(a.supersetGroupId) || 0) < 2) return;
      let letter = groupLetters.get(a.supersetGroupId);
      if (!letter) {
        letter = String.fromCharCode(65 + (letterIdx % 26));
        letterIdx += 1;
        groupLetters.set(a.supersetGroupId, letter);
      }
      map.set(a.id, `Superset ${letter}`);
    });
    return map;
  }, [activeRoutine]);

  // Ghost data & All-Time Weight PR keyed by assignment.id, resolved via performed exerciseDefinitionId
  const ghostData = useMemo<Record<string, GhostDataEntry>>(() => {
    const data: Record<string, GhostDataEntry> = {};
    if (!activeRoutine) return data;

    activeRoutine.exerciseAssignments.forEach((assignment) => {
      const performedDefId =
        activeSession?.exerciseSubstitutions?.[assignment.id] || assignment.exerciseDefinitionId;
      const isSwapped = performedDefId !== assignment.exerciseDefinitionId;
      const lastSession = isSwapped
        ? getLatestForExercise(performedDefId)
        : (getLatestForAssignment?.(assignment.id) ?? getLatestForExercise(performedDefId));
      data[assignment.id] = {
        lastSession,
        allTimePR: getWeightPRForExercise(performedDefId),
      };
    });
    return data;
  }, [activeRoutine, activeSession?.exerciseSubstitutions, getLatestForAssignment, getLatestForExercise, getWeightPRForExercise]);

  // Memoize resolved routine assignments keyed by assignment.id
  const resolvedExercises = useMemo<Record<string, ResolvedRoutineExercise>>(() => {
    const map: Record<string, ResolvedRoutineExercise> = {};
    if (!activeRoutine) return map;
    activeRoutine.exerciseAssignments.forEach((assignment) => {
      const performedDefId = activeSession?.exerciseSubstitutions?.[assignment.id];
      const resolved = resolveRoutineExercise(assignment, defsMap, performedDefId);
      const draftSnap = activeSession?.exerciseSnapshots?.[assignment.id];
      if (resolved.isUnknown && draftSnap && draftSnap.name !== 'Unknown Exercise') {
        map[assignment.id] = {
          ...resolved,
          name: draftSnap.name,
          target: draftSnap.target || resolved.target,
          primaryMuscles: draftSnap.primaryMuscles?.length ? draftSnap.primaryMuscles : resolved.primaryMuscles,
          secondaryMuscles: draftSnap.secondaryMuscles?.length ? draftSnap.secondaryMuscles : resolved.secondaryMuscles,
          equipment: draftSnap.equipment?.length ? draftSnap.equipment : resolved.equipment,
          loadMode: draftSnap.loadMode ?? resolved.loadMode,
          trackingMode: draftSnap.trackingMode ?? resolved.trackingMode,
        };
      } else {
        map[assignment.id] = resolved;
      }
    });
    return map;
  }, [activeRoutine, activeSession?.exerciseSubstitutions, activeSession?.exerciseSnapshots, defsMap]);

  const updateActiveSessionSetsRef = useRef(updateActiveSessionSets);
  updateActiveSessionSetsRef.current = updateActiveSessionSets;

  const updateSet = useCallback(
    (assignmentKey: string, setIndex: number, field: keyof SetLog, value: string | number | boolean | undefined) => {
      if (typeof value === 'string') {
        if (value.length > 10) return;
        if (field === 'reps') {
          if (!/^\d*$/.test(value)) return;
        }
        if (field === 'weight') {
          if (!/^\d*\.?\d*$/.test(value)) return;
        }
      }

      cancelPendingFocus();
      const shouldFlushImmediately = field === 'done' || field === 'setType';

      const currentSnapshot = sessionSetsRef.current;
      const currentExSets = currentSnapshot[assignmentKey] || [];
      if (setIndex < 0 || setIndex >= currentExSets.length) return;

      updateActiveSessionSetsRef.current((prev) => {
        const currentSets = prev[assignmentKey] || [];
        if (setIndex < 0 || setIndex >= currentSets.length) return prev;
        const updatedExSets = currentSets.map((s, i) => {
          if (i !== setIndex) return s;
          const nextSet = { ...s };
          if (value === undefined) {
            delete (nextSet as Record<string, unknown>)[field];
          } else {
            (nextSet as Record<string, unknown>)[field] = value;
          }
          return nextSet;
        });
        return { ...prev, [assignmentKey]: updatedExSets };
      }, shouldFlushImmediately);
    },
    [cancelPendingFocus]
  );

  const handleInputEnter = useCallback(
    (assignmentKey: string, setIndex: number, field: SetInputField): boolean => {
      const routine = activeRoutineRef.current;
      const setsForEx = sessionSetsRef.current[assignmentKey] || [];
      if (setIndex < 0 || setIndex >= setsForEx.length) return false;

      if (field === 'weight') {
        const targetSet = setsForEx[setIndex];
        requestFocus({
          assignmentKey,
          setKey: targetSet.id || String(setIndex),
          field: 'reps',
        });
        return true;
      }

      if (setIndex + 1 < setsForEx.length) {
        const nextSet = setsForEx[setIndex + 1];
        requestFocus({
          assignmentKey,
          setKey: nextSet.id || String(setIndex + 1),
          field: 'reps',
        });
        return true;
      }

      if (!routine || routine.exerciseAssignments.length === 0) {
        cancelPendingFocus();
        return false;
      }

      const currentExIdx = routine.exerciseAssignments.findIndex((e) => e.id === assignmentKey);
      if (currentExIdx < 0) {
        cancelPendingFocus();
        return false;
      }

      for (let idx = currentExIdx + 1; idx < routine.exerciseAssignments.length; idx++) {
        const nextEx = routine.exerciseAssignments[idx];
        const nextSets = sessionSetsRef.current[nextEx.id] || [];
        if (nextSets.length > 0) {
          requestFocus({
            assignmentKey: nextEx.id,
            setKey: nextSets[0].id || '0',
            field: 'reps',
          });
          return true;
        }
      }

      cancelPendingFocus();
      return false;
    },
    [cancelPendingFocus, requestFocus]
  );

  const addSet = useCallback(
    (assignmentKey: string) => {
      cancelPendingFocus();
      updateActiveSessionSetsRef.current((prev) => {
        const currentSets = prev[assignmentKey] || [];
        return {
          ...prev,
          [assignmentKey]: [...currentSets, { id: generateId(), weight: '', reps: '', done: false }],
        };
      }, true);
    },
    [cancelPendingFocus]
  );

  const deleteSet = useCallback(
    async (assignmentKey: string, setIndex: number) => {
      cancelPendingFocus();
      const sets = sessionSetsRef.current[assignmentKey] || [];
      if (sets.length <= 1) return;

      const setToDelete = sets[setIndex];
      if (setToDelete?.done) {
        const proceed = await confirm({
          title: 'Delete Completed Set',
          message: `Are you sure you want to delete Set ${setIndex + 1}? This set is marked as completed and will be lost.`,
          isDanger: true,
        });
        if (!proceed) return;
      }

      updateActiveSessionSetsRef.current((prev) => {
        const currentSets = prev[assignmentKey] || [];
        if (setIndex < 0 || setIndex >= currentSets.length) return prev;
        return {
          ...prev,
          [assignmentKey]: currentSets.filter((_, i) => i !== setIndex),
        };
      }, true);
    },
    [cancelPendingFocus, confirm]
  );

  const handleToggleExpand = useCallback(
    (assignmentKey: string) => {
      cancelPendingFocus();
      setExpandedExId((prev) => (prev === assignmentKey ? null : assignmentKey));
    },
    [cancelPendingFocus]
  );

  const userRef = useRef(user);
  userRef.current = user;

  const getHistoryForExerciseRef = useRef(getHistoryForExercise);
  getHistoryForExerciseRef.current = getHistoryForExercise;

  const getAiAdvice = useCallback(
    async (ex: ExerciseCardInput) => {
      cancelPendingFocus();
      const assignmentKey = ex.routineExerciseId || ex.id;
      const performedDefId = ex.exerciseDefinitionId || ex.id;

      if (abortControllersRef.current.has(assignmentKey)) {
        abortControllersRef.current.get(assignmentKey)?.abort();
      }

      const requestId = `advice_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const controller = new AbortController();
      abortControllersRef.current.set(assignmentKey, controller);

      dispatchCoaching({ type: 'REQUEST_STARTED', exerciseId: assignmentKey, requestId });
      let history: any[] = [];
      try {
        history = getHistoryForExerciseRef.current(performedDefId).slice(0, 3);

        let idToken = '';
        const currentUser = userRef.current;
        if (currentUser && typeof currentUser.getIdToken === 'function') {
          try {
            idToken = await currentUser.getIdToken();
          } catch (tokenErr) {
            console.warn('Could not retrieve Firebase ID token:', tokenErr);
          }
        }

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (idToken) {
          headers['Authorization'] = `Bearer ${idToken}`;
        }

        const targetApiUrl = buildApiUrl('/api/fitness/advice');
        const repsLabel = ex.prescribedReps || ('reps' in ex ? ex.reps : undefined) || '';
        if (!targetApiUrl) {
          const clientAdvice = generateClientCoachingFallback(ex.name, repsLabel, history as any);
          dispatchCoaching({ type: 'REQUEST_FALLBACK', exerciseId: assignmentKey, requestId, advice: clientAdvice });
          return;
        }

        const response = await fetch(targetApiUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            exercise: ex,
            history,
          }),
          signal: controller.signal,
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
          exerciseId: assignmentKey,
          requestId,
          advice: data.suggestion || 'No advice provided. Stick to the program!',
        });
      } catch (error: unknown) {
        if (error instanceof Error && error.name === 'AbortError') {
          dispatchCoaching({ type: 'REQUEST_CANCELLED', exerciseId: assignmentKey, requestId });
          return;
        }
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error('AI Coaching advice service notice:', errorMessage);

        let humanMsg = generateClientCoachingFallback(ex.name, ex.prescribedReps || ('reps' in ex ? ex.reps : undefined) || '', history as any);
        if (error instanceof Error) {
          const msg = error.message;
          if (msg.includes('GEMINI_API_KEY') || msg.includes('api key') || msg.includes('API key')) {
            humanMsg =
              'Coaching engine requires a configured GEMINI_API_KEY environment variable. Please make sure it is added inside the project Settings.';
          } else if (msg.includes('Too many advice requests') || msg.includes('rate-limit') || msg.includes('cooldown')) {
            humanMsg = 'Coaching engine cooldown: ' + msg;
          } else if (msg && !msg.toLowerCase().includes('fetch') && !msg.includes('Server error') && !msg.includes('invalid response')) {
            humanMsg = msg;
          }
        }

        dispatchCoaching({
          type: 'REQUEST_FALLBACK',
          exerciseId: assignmentKey,
          requestId,
          advice: humanMsg,
        });
      } finally {
        if (abortControllersRef.current.get(assignmentKey) === controller) {
          abortControllersRef.current.delete(assignmentKey);
        }
      }
    },
    [cancelPendingFocus]
  );

  const calculateVolumeLocal = () => {
    return computeSessionVolumeByLoadMode(
      activeRoutine,
      sessionSets,
      exerciseDefinitions,
      activeSession?.exerciseSubstitutions,
      activeSession?.exerciseSnapshots
    );
  };

  // Swap modal resolution
  const swapAssignment = useMemo(() => {
    if (!swapAssignmentKey || !activeRoutine) return null;
    return activeRoutine.exerciseAssignments.find((a) => a.id === swapAssignmentKey) ?? null;
  }, [swapAssignmentKey, activeRoutine]);

  const currentSwapPerformedDefId = swapAssignment
    ? (activeSession?.exerciseSubstitutions?.[swapAssignment.id] ?? swapAssignment.exerciseDefinitionId)
    : null;

  const swapAlternativeDefs = useMemo(() => {
    if (!swapAssignment?.alternativeExerciseDefinitionIds?.length) return [];
    return swapAssignment.alternativeExerciseDefinitionIds
      .map((id) => defsMap.get(id))
      .filter((d): d is ExerciseDefinition => Boolean(d && !d.archivedAt && d.id !== currentSwapPerformedDefId));
  }, [swapAssignment, defsMap, currentSwapPerformedDefId]);

  const swapLibraryCandidates = useMemo(() => {
    if (!swapAssignment) return [];
    const altSet = new Set(swapAssignment.alternativeExerciseDefinitionIds || []);
    return filterExerciseDefinitions(exerciseDefinitions, {
      archiveFilter: 'active',
      query: swapSearchQuery,
    }).filter((d) => d.id !== currentSwapPerformedDefId && !altSet.has(d.id));
  }, [exerciseDefinitions, swapSearchQuery, swapAssignment, currentSwapPerformedDefId]);

  const handleSessionOnlySwap = (chosenDef: ExerciseDefinition) => {
    if (!swapAssignment) return;
    substituteExerciseInSession?.(
      swapAssignment.id,
      chosenDef,
      swapAssignment.exerciseDefinitionId
    );
    haptics.selection();
    setSwapAssignmentKey(null);
    setSwapSearchQuery('');
  };

  const handlePermanentRoutineSwap = async (chosenDef: ExerciseDefinition) => {
    if (!swapAssignment || !activeRoutine) return;
    await updateRoutineExercise(activeRoutine.id, swapAssignment.id, {
      exerciseDefinitionId: chosenDef.id,
    });
    // Also clear any session substitution override and update frozen session snapshot
    substituteExerciseInSession?.(swapAssignment.id, chosenDef, chosenDef.id, true);
    haptics.success();
    setSwapAssignmentKey(null);
    setSwapSearchQuery('');
  };

  const executeFinishSession = async () => {
    if (finishInFlightRef.current || !activeRoutine || isSubmitting || isFinishing) return;
    finishInFlightRef.current = true;
    cancelPendingFocus();
    setIsIncompleteConfirmOpen(false);

    try {
      flushActiveSessionRef.current?.();
      dispatchSessionLifecycle({
        type: 'REQUEST_FINISH',
        workoutId: activeRoutine.id,
        startTime: startTime || Date.now(),
      });

      const substitutions = activeSessionRef.current?.exerciseSubstitutions;
      const extremeSets: { exName: string; weight: number; reps: number }[] = [];
      Object.entries(sessionSets).forEach(([assignmentKey, sets]) => {
        const assignment = activeRoutine.exerciseAssignments.find((e) => e.id === assignmentKey);
        const performedDefId = substitutions?.[assignmentKey] ?? assignment?.exerciseDefinitionId;
        const resolvedName = assignment
          ? resolveRoutineExercise(assignment, defsMap, performedDefId).name
          : activeSessionRef.current?.exerciseSnapshots?.[assignmentKey]?.name || 'Exercise';
        (sets as SetLog[]).forEach((s: SetLog) => {
          if (s.done === true) {
            const w = parseStrictWeight(s.weight, 0.0001, 5000) || 0;
            const r = parseStrictReps(s.reps, 1, 1000) || 0;
            if (w > 500 || r > 100) {
              extremeSets.push({ exName: resolvedName, weight: w, reps: r });
            }
          }
        });
      });

      if (extremeSets.length > 0) {
        const warningLines = extremeSets
          .map((e) => `• ${e.exName}: ${formatWeight(e.weight, unitSystem)}${unitLabel} × ${e.reps} reps`)
          .join('\n');
        const proceed = await confirm({
          title: 'Illogical Protocol Warning',
          message: `Abnormally high parameters detected:\n${warningLines}\n\nMost training routines don't exceed ${unitSystem === 'imperial' ? '1100lbs' : '500kg'} or 100 reps per set. Proceed only if these are genuine, intentional values and NOT typos.`,
          isDanger: true,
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
        `${dk()}_${activeRoutine.id}_${effectiveStartTime}`;
      committedLogIdRef.current = logId;
      recordCompletionLogId?.(logId);

      const existingPersistedLog = logs?.[logId];
      const alreadyPersistedLocally = Boolean(existingPersistedLog && existingPersistedLog.complete === true);
      let summarySetsSource: Record<string, SetLog[]> = existingPersistedLog?.sets || sessionSets;

      if (!alreadyPersistedLocally) {
        const finalExerciseSnapshots: Record<string, ExerciseSnapshot> = {};
        activeRoutine.exerciseAssignments.forEach((assignment) => {
          const existingSnap = activeSessionRef.current?.exerciseSnapshots?.[assignment.id];
          const subDefId = substitutions?.[assignment.id];
          const performedDefId = subDefId || existingSnap?.exerciseDefinitionId || assignment.exerciseDefinitionId;
          const def = defsMap.get(performedDefId);
          if (def) {
            finalExerciseSnapshots[assignment.id] = buildExerciseSnapshotFromDef(
              assignment.id,
              performedDefId,
              def,
              subDefId && subDefId !== assignment.exerciseDefinitionId
                ? { plannedExerciseDefinitionId: assignment.exerciseDefinitionId, isSubstitution: true }
                : undefined
            );
          } else if (existingSnap) {
            finalExerciseSnapshots[assignment.id] = existingSnap;
          } else {
            finalExerciseSnapshots[assignment.id] = buildExerciseSnapshotFromDef(
              assignment.id,
              performedDefId,
              undefined
            );
          }
        });

        // Also preserve snapshots for any extra keys present in sessionSets
        Object.keys(sessionSets).forEach((k) => {
          if (!finalExerciseSnapshots[k]) {
            const existingSnap = activeSessionRef.current?.exerciseSnapshots?.[k];
            if (existingSnap) {
              finalExerciseSnapshots[k] = existingSnap;
            } else {
              finalExerciseSnapshots[k] = buildExerciseSnapshotFromDef(k, k, defsMap.get(k));
            }
          }
        });

        const effectiveProgramId = activeSessionRef.current?.programId ?? activeProgram?.id ?? undefined;
        const activeScheduleOccurrenceId = activeSessionRef.current?.scheduleOccurrenceId;
        const activeScheduleSnapshot = activeSessionRef.current?.scheduleSnapshot;
        const rawLog: SessionLog = {
          id: logId,
          routineId: activeRoutine.id,
          ...(effectiveProgramId ? { programId: effectiveProgramId } : {}),
          ...(activeScheduleOccurrenceId !== undefined ? { scheduleOccurrenceId: activeScheduleOccurrenceId } : {}),
          ...(activeScheduleSnapshot !== undefined ? { scheduleSnapshot: activeScheduleSnapshot } : {}),
          date: dk(),
          sets: sessionSets,
          complete: true,
          durationMinutes: calculatedDurationMinutes,
          routineSnapshot: activeSessionRef.current?.routineSnapshot ?? buildRoutineSnapshotSafe(activeRoutine),
          exerciseSnapshots: finalExerciseSnapshots,
        };

        const sanitizedLog = sanitizeSessionLog(rawLog);
        summarySetsSource = sanitizedLog.sets;

        // Snapshot qualifying PRs against pre-session canonical history BEFORE persistence
        const detectedPRs = calculateSessionPRs({
          routine: activeRoutine,
          sessionSets,
          exerciseDefinitions,
          exerciseSubstitutions: substitutions,
          getWeightPRForExercise,
          getE1RMPRForExercise,
        });
        setSessionPRs(detectedPRs);

        const persistResult = await addLog(logId, sanitizedLog);
        if (!persistResult || persistResult.success !== true || persistResult.localPersisted !== true) {
          throw new Error(persistResult?.error || 'Failed to persist workout locally.');
        }

        haptics.success();
      }

      // Initialize rotation schedule anchorDate if uninitialized on the active rotation program
      if (activeProgram && activeProgram.schedule.mode === 'rotation') {
        const matchingSlot = activeProgram.schedule.slots.find((s) => s.routineId === activeRoutine.id);
        if (matchingSlot) {
          if (!isValidCalendarDate(activeProgram.schedule.anchorDate)) {
            const derivedAnchor = format(subDays(new Date(), matchingSlot.position - 1), 'yyyy-MM-dd');
            await updateProgramSchedule(activeProgram.id, {
              ...activeProgram.schedule,
              anchorDate: derivedAnchor,
            });
          }
          if (!isValidCalendarDate(appState?.cycleStart)) {
            const legacyStart = getAdjustedCycleStart(matchingSlot.position);
            await updateCycleStart(legacyStart);
          }
        }
      }

      const summaryProgrammedStatus = getProgrammedFinishStatus(activeRoutine, summarySetsSource);
      setFinishedSummary({
        completedSets: summaryProgrammedStatus.completedProgrammedSets,
        programmedSets: summaryProgrammedStatus.totalProgrammedSets,
        totalVolume: computeSessionVolumeByLoadMode(
          activeRoutine,
          summarySetsSource,
          exerciseDefinitions,
          substitutions,
          activeSessionRef.current?.exerciseSnapshots
        ),
        wasPartial: summaryProgrammedStatus.hasIncompleteProgrammedSets,
      });

      committedLogIdRef.current = null;
      clearActiveSession();
      dispatchSessionLifecycle({ type: 'COMMIT_SUCCEEDED', logId });
    } catch (err: any) {
      console.error('Failed to persist session log:', err);
      dispatchSessionLifecycle({ type: 'COMMIT_FAILED', error: err?.message || String(err) });
    } finally {
      finishInFlightRef.current = false;
    }
  };

  const programmedFinishStatus = getProgrammedFinishStatus(activeRoutine, sessionSets);

  const handleFinishClick = () => {
    if (finishInFlightRef.current || !activeRoutine || isSubmitting || isFinishing) return;
    cancelPendingFocus();
    const latestFinishStatus = getProgrammedFinishStatus(activeRoutine, sessionSetsRef.current);
    if (latestFinishStatus.hasIncompleteProgrammedSets) {
      setIsIncompleteConfirmOpen(true);
      return;
    }
    executeFinishSession();
  };

  const { completedSets: completedLoggedSets, targetSets: totalLoggedSets } = getSessionSetCounts(
    activeRoutine,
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
  }, [activeRoutine?.id]);

  useEffect(() => {
    return () => {
      if (finishAnimTimeoutRef.current) {
        clearTimeout(finishAnimTimeoutRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!activeRoutine) return;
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
  }, [allExercisesDone, activeRoutine, shouldReduceMotion]);

  const handleExitAttempt = async () => {
    cancelPendingFocus();
    const proceed = await confirm({
      title: 'Abandon Active Session?',
      message: 'Your current training progress is in-flight. Exiting now will suspend or clear this active protocol. Are you sure you want to abort?',
      isDanger: true,
    });
    if (proceed) {
      clearActiveSession();
      onExit();
    }
  };

  if (!activeRoutine) {
    const selectableRoutines = (routines || []).filter((r) => r.status !== 'archived' && r.type !== 'rest');
    return (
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
          title="Select a Routine to Begin"
          className="text-center sm:text-center items-center"
        />
        <Grid cols={1} colsSm={2} gap="md">
          {selectableRoutines.map((r, rIdx) => (
            <Card
              key={r.id ? `r-${r.id}-${rIdx}` : `r-${rIdx}`}
              variant="interactive"
              padding="standard"
              onClick={async () => {
                if (activeSession && activeSession.routineId !== r.id) {
                  const proceed = await confirm({
                    title: 'Discard Unfinished Session?',
                    message: 'All unsubmitted progress and logged sets in this active session will be lost.',
                    confirmText: 'Discard Session',
                    isDanger: true,
                  });
                  if (!proceed) return;
                  clearActiveSession();
                }
                setSelectedRoutineId(r.id);
              }}
              className="text-left cursor-pointer"
            >
              <div className="text-xs font-mono text-zinc-400 uppercase mb-1">
                {r.type} · {r.exerciseAssignments.length} exercises
              </div>
              <div className="font-bold text-white text-base">{r.name}</div>
            </Card>
          ))}
        </Grid>
      </Stack>
    );
  }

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

        <Grid cols={2} gap="md">
          <StatCard
            label="Total Volume"
            value={finishedSummary ? finishedSummary.totalVolume : calculateVolumeLocal()}
            formatValue={(val) => formatCompactTonnage(val, unitSystem)}
            unit={unitLabel}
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
                      label={`${formatWeight(pr.weight, unitSystem)}${unitLabel} × ${pr.reps}`}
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
            borderTop: `1px solid ${WORKOUT_COLORS[activeRoutine.type]}40`,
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
                label={activeRoutine.type.toUpperCase()}
                colorOverride={WORKOUT_COLORS[activeRoutine.type]}
                variant="subtle"
              />
              <h2 className={cn(TYPOGRAPHY.titlePage, "text-2xl sm:text-3xl break-words")}>{activeRoutine.name}</h2>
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

      {isUsingArchivedSnapshot && (
        <Banner
          variant="warning"
          size="compact"
          badge="ARCHIVED ROUTINE"
          title="Continuing from saved session snapshot"
          description="This routine was archived or edited since you started; completing this session saves all historical details safely."
        />
      )}

      {sessionLifecycle.phase === 'error' && (
        <Banner
          variant="destructive"
          badge="SESSION FINISH FAILED"
          title={sessionLifecycle.message || 'Unable to save session. Your sets are still preserved.'}
          onDismiss={() =>
            dispatchSessionLifecycle({
              type: 'START',
              workoutId: activeRoutine.id,
              startTime: startTime || Date.now(),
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

      {/* Exercise Assignments List */}
      <Stack spacing="lg">
        {activeRoutine.exerciseAssignments.map((assignment, exIdx) => {
          const assignmentKey = assignment.id;
          const resolvedEx =
            resolvedExercises[assignmentKey] ||
            resolveRoutineExercise(assignment, defsMap, activeSession?.exerciseSubstitutions?.[assignmentKey]);
          const substitutedDefId = activeSession?.exerciseSubstitutions?.[assignmentKey];
          const isSubstituted = Boolean(substitutedDefId && substitutedDefId !== assignment.exerciseDefinitionId);
          const plannedDefName = isSubstituted ? defsMap.get(assignment.exerciseDefinitionId)?.name : undefined;

          return (
            <ExerciseCard
              key={`session-ex-${assignmentKey}-${exIdx}`}
              ex={resolvedEx}
              workoutType={activeRoutine.type}
              unitSystem={unitSystem}
              distanceUnit={distanceUnit}
              supersetLabel={supersetLabelsByAssignment.get(assignmentKey) ?? null}
              isSubstitution={isSubstituted}
              plannedExerciseName={plannedDefName}
              ghostData={ghostData[assignmentKey]}
              advice={coachingMap[assignmentKey]?.advice}
              isLoadingAdvice={coachingMap[assignmentKey]?.status === 'loading'}
              sets={sessionSets[assignmentKey] || []}
              getAiAdvice={getAiAdvice}
              updateSet={updateSet}
              addSet={addSet}
              deleteSet={deleteSet}
              isExpanded={expandedExId === assignmentKey}
              onToggleExpand={handleToggleExpand}
              onOpenSwap={!isUsingArchivedSnapshot ? (k) => {
                setSwapAssignmentKey(k);
                setSwapSearchQuery('');
              } : undefined}
              isLastExercise={exIdx === activeRoutine.exerciseAssignments.length - 1}
              registerInput={registerInput}
              onInputEnter={handleInputEnter}
              onInputFocus={cancelPendingFocus}
              onCardCommit={onCardCommit}
            />
          );
        })}
      </Stack>

      {/* Swap Exercise Dialog (Session-Only vs Replace in Routine) */}
      <Dialog
        isOpen={Boolean(swapAssignment)}
        onClose={() => {
          setSwapAssignmentKey(null);
          setSwapSearchQuery('');
        }}
        size="md"
      >
        <DialogHeader
          eyebrow="Exercise Substitution"
          title={swapAssignment ? `Swap ${defsMap.get(currentSwapPerformedDefId || '')?.name || 'Exercise'}` : 'Swap Exercise'}
        />
        <DialogBody className="my-4 space-y-4">
          {swapAssignment &&
            activeSession?.exerciseSubstitutions?.[swapAssignment.id] &&
            activeSession.exerciseSubstitutions[swapAssignment.id] !== swapAssignment.exerciseDefinitionId && (
              <div className={cn("p-3 border flex items-center justify-between gap-2", SURFACE.recessed, BORDER.subtle, RADIUS.card)}>
                <div className="min-w-0">
                  <div className={cn(TYPOGRAPHY.caption, "text-zinc-400")}>Originally planned</div>
                  <div className="text-sm font-bold text-white truncate">
                    {defsMap.get(swapAssignment.exerciseDefinitionId)?.name || 'Original Exercise'}
                  </div>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    const plannedDef = defsMap.get(swapAssignment.exerciseDefinitionId);
                    if (plannedDef) handleSessionOnlySwap(plannedDef);
                  }}
                >
                  Revert to Planned
                </Button>
              </div>
            )}

          {swapAlternativeDefs.length > 0 && (
            <div className="space-y-2">
              <div className={cn(TYPOGRAPHY.eyebrow, "text-orange-400")}>Configured Alternatives</div>
              <div className="space-y-1.5">
                {swapAlternativeDefs.map((def) => (
                  <div
                    key={`alt-${def.id}`}
                    className={cn("p-2.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-2", SURFACE.recessed, BORDER.standard, RADIUS.button)}
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white break-words">{def.name}</div>
                      <div className={cn(TYPOGRAPHY.caption, "text-zinc-400")}>
                        {formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, def.target)}
                        {def.equipment?.length ? ` · ${formatEquipmentSummary(def.equipment, def.customEquipment)}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button variant="primary" size="sm" onClick={() => handleSessionOnlySwap(def)}>
                        This Session
                      </Button>
                      <Button variant="outline" size="sm" onClick={() => void handlePermanentRoutineSwap(def)}>
                        Update Routine
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <div className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>All Active Exercises</div>
            <Input
              size="sm"
              value={swapSearchQuery}
              onChange={(e) => setSwapSearchQuery(e.target.value)}
              placeholder="Search exercises by name, muscle, or equipment..."
              leftIcon={<Search size={13} className="text-zinc-500" />}
              aria-label="Search exercises to swap"
            />
            <div className="max-h-60 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
              {swapLibraryCandidates.length === 0 ? (
                <p className={cn(TYPOGRAPHY.bodySecondary, "text-center py-4 text-zinc-400")}>
                  No matching active exercises found.
                </p>
              ) : (
                swapLibraryCandidates.map((def) => (
                  <div
                    key={`lib-swap-${def.id}`}
                    className={cn("p-2.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-2", SURFACE.subtle, BORDER.subtle, RADIUS.button)}
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white break-words">{def.name}</div>
                      <div className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                        {formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, def.target)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button variant="secondary" size="sm" onClick={() => handleSessionOnlySwap(def)}>
                        This Session
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => void handlePermanentRoutineSwap(def)}>
                        Update Routine
                      </Button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </DialogBody>
        <DialogFooter className="mt-4">
          <Button
            variant="outline"
            size="md"
            onClick={() => {
              setSwapAssignmentKey(null);
              setSwapSearchQuery('');
            }}
          >
            Close
          </Button>
        </DialogFooter>
      </Dialog>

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
