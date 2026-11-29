import React, { useState, useEffect, useRef, useCallback } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { ChevronLeft, Plus, Check, CheckCircle2, Trophy, Clock, Zap, Trash2 } from 'lucide-react';
import { useFitness } from '../context/FitnessContext';
import { useActiveSessionContext } from '../context/ActiveSessionContext';
import { useConfirm } from '../context/ConfirmContext';
import { Workout, Exercise, SetLog, WorkoutType, ExerciseDefinition } from '../types/fitness';
import { WORKOUT_COLORS, dk, generateId, getAdjustedCycleStart, resolveWorkoutExercise, formatCompactWeight } from '../utils/fitnessHelpers';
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
import { ExerciseSessionHistoryEntry, WeightPRRecord, E1RMPRRecord, isNewPersonalBest } from '../utils/fitnessDerivedSelectors';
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
  if (!workout || !Array.isArray(workout.exercises) || workout.exercises.length === 0) {
    return false;
  }
  const programmedExercises = workout.exercises.filter((ex) => (ex.sets || 0) > 0);
  if (programmedExercises.length === 0) return false;

  return programmedExercises.every((ex) => {
    const setsForEx = sessionSets[ex.exerciseDefinitionId] || [];
    return (
      setsForEx.length >= ex.sets &&
      setsForEx.every((s) => s?.done === true)
    );
  });
}
import {
  Card,
  Badge,
  Button,
  Input,
  Banner,
  Stack,
  Grid,
  StatCard,
  SectionHeader
} from './ui';
import { TYPOGRAPHY, SURFACE, BORDER, RADIUS, TRANSITION, MOTION_CONFIG, DURATION, CONTROL_HEIGHT, FOCUS } from '../styles/tokens';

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
  onCardCommit,
}) => {
  const exDefId = ex.exerciseDefinitionId || ex.id;
  useEffect(() => {
    if (!onCardCommit) return;
    onCardCommit(exDefId);
  }, [onCardCommit, exDefId, ex, workoutType, ghostData, advice, isLoadingAdvice, sets, isExpanded]);
  const { lastSession, allTimePR } = ghostData || { lastSession: null, allTimePR: null };
  const setsForEx = sets;
  const minProgrammedSets = ex.sets || 0;
  const isDone =
    setsForEx.length >= minProgrammedSets &&
    setsForEx.length > 0 &&
    setsForEx.every((s) => s?.done === true);

  const prevIsDoneRef = useRef(false);
  const [justCompleted, setJustCompleted] = useState(false);
  const [flashingSets, setFlashingSets] = useState<Set<number>>(new Set());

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

  const doneCount = setsForEx.filter((s) => s?.done === true).length;
  const totalSets = Math.max(minProgrammedSets, setsForEx.length);
  const shouldReduceMotion = useReducedMotion();

  const panelId = `exercise-panel-${exDefId}`;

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
      {/* Header */}
      <div className="p-4 sm:p-6 flex items-start justify-between gap-2">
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
          <div className="space-y-1 min-w-0">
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

        <div className="flex items-center shrink-0">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => getAiAdvice(ex)}
            disabled={isLoadingAdvice}
            aria-label="Get Coach tip"
            className="relative after:content-[''] after:absolute after:-inset-0.5 text-zinc-500 hover:text-zinc-300"
            icon={
              <Zap 
                size={18} 
                className={isLoadingAdvice ? 'opacity-50' : ''} 
                style={{ color: isLoadingAdvice ? WORKOUT_COLORS[workoutType] : undefined }}
              />
            }
          />
        </div>
      </div>

      <AnimatePresence initial={false}>
        {isExpanded && (
          <motion.div
            id={panelId}
            initial={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.initial}
            animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
            exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
            transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
            className="overflow-hidden"
          >
            {/* AI Advice Box */}
            {advice && (
              <div className="mx-4 sm:mx-6 mb-4">
                <Banner
                  variant="achievement"
                  size="compact"
                  badge="COACH TIP"
                  title={advice}
                />
              </div>
            )}

            {/* Ghost Data Grid */}
            <Grid cols={2} gap="none" className={cn(SURFACE.recessed, BORDER.subtle, "border-y")}>
              <div className={cn("p-3 sm:p-4 border-r space-y-1 min-w-0", BORDER.subtle)}>
                <span className={cn(TYPOGRAPHY.caption, "text-zinc-400 uppercase tracking-widest block")}>Last Session</span>
                {lastSession ? (
                  <div className={cn(TYPOGRAPHY.metadata, "text-zinc-300 tabular-nums")}>
                    {lastSession.sets.slice(0, 3).map((s: SetLog, idx: number) => (
                      <div key={s.id || `ghost-set-${idx}`}>Set {idx + 1}: {s.weight}kg × {s.reps}</div>
                    ))}
                  </div>
                ) : (
                  <div className={cn(TYPOGRAPHY.metadata, "text-zinc-400 italic")}>No history data</div>
                )}
              </div>
              <div className="p-3 sm:p-4 space-y-1 min-w-0">
                <span className={cn(TYPOGRAPHY.caption, "text-zinc-400 uppercase tracking-widest block")}>All-Time PR</span>
                {allTimePR ? (
                  <div className={cn(TYPOGRAPHY.metadata, "flex items-center gap-1 text-orange-400 tabular-nums")}>
                    <Trophy size={10} className="text-orange-400 shrink-0" /> {allTimePR.weight}kg × {allTimePR.reps}
                  </div>
                ) : (
                  <div className={cn(TYPOGRAPHY.metadata, "text-zinc-400 italic")}>No PR recorded</div>
                )}
              </div>
            </Grid>

            {/* Sets Table */}
            <div className="px-2.5 py-3 sm:p-6 sm:pt-4 space-y-3">
              <div className={cn("grid grid-cols-[18px_minmax(0,1fr)_minmax(0,1fr)_44px_44px] sm:grid-cols-[40px_1fr_1fr_60px_45px] gap-1 sm:gap-3 uppercase text-zinc-400 px-0 sm:px-2 text-center", TYPOGRAPHY.eyebrow)}>
                <span>Set</span>
                <span>KG</span>
                <span>Reps</span>
                <span>Done</span>
                <span className="text-zinc-400">Del</span>
              </div>

              <div className="space-y-3 sm:space-y-4">
                {setsForEx.map((s: SetLog, si: number) => {
                  const parsedW = parseStrictWeight(s.weight, 0, 5000);
                  const parsedR = parseStrictReps(s.reps, 0, 1000);
                  const isExtremeWeight = parsedW !== null && parsedW > 500;
                  const isExtremeReps = parsedR !== null && parsedR > 100;
                  const isExtreme = isExtremeWeight || isExtremeReps;

                  return (
                    <div
                      key={s.id ? `set-${ex.id}-${s.id}-${si}` : `set-${ex.id}-${si}`}
                      className={cn(
                        // Deliberate 500ms set-completion celebration flash (differs from canonical 200ms TRANSITION.colors to provide clear visual acknowledgement)
                        "space-y-1.5 px-0 sm:px-2 py-1.5 transition-colors duration-500 motion-reduce:transition-none",
                        RADIUS.card,
                        flashingSets.has(si) ? "bg-emerald-500/10" : "bg-transparent"
                      )}
                    >
                      <div className="grid grid-cols-[18px_minmax(0,1fr)_minmax(0,1fr)_44px_44px] sm:grid-cols-[40px_1fr_1fr_60px_45px] gap-1 sm:gap-3 items-center">
                        <span className={cn(TYPOGRAPHY.metadata, "text-zinc-400 text-center tabular-nums")}>{si + 1}</span>
                        {/* specialized table/matrix input for active workout set weight */}
                        <Input
                          type="number"
                          variant="standard"
                          size="lg"
                          placeholder="kg"
                          value={s.weight}
                          inputMode="decimal"
                          onChange={(e) => updateSet(ex.id, si, 'weight', e.target.value)}
                          aria-label={`Set ${si + 1} weight`}
                          className={cn(
                            "text-center font-mono tabular-nums px-0.5 sm:px-3",
                            isExtremeWeight && "border-amber-500/80 text-amber-400 focus:border-amber-400"
                          )}
                        />
                        {/* specialized table/matrix input for active workout set reps */}
                        <Input
                          type="number"
                          variant="standard"
                          size="lg"
                          placeholder="reps"
                          value={s.reps}
                          inputMode="numeric"
                          onChange={(e) => updateSet(ex.id, si, 'reps', e.target.value)}
                          aria-label={`Set ${si + 1} reps`}
                          className={cn(
                            "text-center font-mono tabular-nums px-0.5 sm:px-3",
                            isExtremeReps && "border-amber-500/80 text-amber-400 focus:border-amber-400"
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
                              s.done ? "bg-emerald-500 border-emerald-400 text-black hover:bg-emerald-400" : cn(SURFACE.recessed, BORDER.standard, "text-zinc-600 hover:text-zinc-400")
                            )}
                            icon={<CheckCircle2 size={24} />}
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
                              "relative after:content-[''] after:absolute after:-inset-y-1 after:-left-0.5 after:-right-1 border border-transparent bg-transparent text-zinc-500 hover:text-red-400 hover:border-red-500/35 hover:bg-red-500/10 disabled:opacity-15",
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

            {/* Coach Note (Subordinate Reference) */}
            {ex.note && (
              <div className={cn("px-4 sm:px-6 pb-4 sm:pb-6 pt-2 border-t", BORDER.subtle)}>
                <div className={cn("p-3 sm:p-4 leading-relaxed border border-l-2 border-l-zinc-700", SURFACE.recessed, BORDER.subtle, RADIUS.card, TYPOGRAPHY.bodySecondary, "text-zinc-400")}>
                  <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block mb-1.5")}>Coach&apos;s Field Notes</span>
                  {ex.note}
                </div>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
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
  } | null>(null);
  const [sessionPRs, setSessionPRs] = useState<SessionPR[]>([]);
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

  const initializedWorkoutIdRef = useRef<string | null>(null);
  const isInitializedRef = useRef<boolean>(false);
  const finishInFlightRef = useRef<boolean>(false);
  const committedLogIdRef = useRef<string | null>(null);

  // Synchronize activeWorkout when targetWorkoutId or workouts list changes
  useEffect(() => {
    if (!targetWorkoutId) {
      setActiveWorkout(null);
      return;
    }
    const resolvedWorkout = workouts.find(w => w.id === targetWorkoutId) || null;
    setActiveWorkout(resolvedWorkout);
  }, [targetWorkoutId, workouts]);

  // Clean up AbortControllers on unmount
  useEffect(() => {
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      abortControllersRef.current.forEach(controller => controller.abort());
    };
  }, []);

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

  // Auto-expand first incomplete exercise on load
  useEffect(() => {
    if (!activeWorkout || expandedExId) return;
    const firstIncomplete = activeWorkout.exercises.find((ex) => {
      const setsForEx = sessionSets[ex.exerciseDefinitionId] || [];
      return !(
        setsForEx.length >= (ex.sets || 0) &&
        setsForEx.length > 0 &&
        setsForEx.every((s) => s?.done === true)
      );
    });
    setExpandedExId(firstIncomplete?.exerciseDefinitionId || activeWorkout.exercises[0]?.exerciseDefinitionId || null);
  }, [activeWorkout?.id, sessionSets, expandedExId]);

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

  // Resilient set mutation directly updating canonical active session sets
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

    let shouldExpandNextId: string | null = null;

    const isMarkingDone = field === 'done' && value === true;
    const shouldFlushImmediately = field === 'done';
    updateActiveSessionSetsRef.current(prev => {
      const currentSets = prev[exId] || [];
      if (setIndex < 0 || setIndex >= currentSets.length) return prev;
      const updatedExSets = currentSets.map((s, i) => i === setIndex ? { ...s, [field]: value } : s);
      const nextSets = { ...prev, [exId]: updatedExSets };

      if (isMarkingDone && activeWorkoutRef.current) {
        const ex = activeWorkoutRef.current.exercises.find(e => e.exerciseDefinitionId === exId);
        if (ex) {
          const isNowDone =
            updatedExSets.length >= (ex.sets || 0) &&
            updatedExSets.length > 0 &&
            updatedExSets.every((s) => s?.done === true);
          if (isNowDone) {
            const nextIncomplete = activeWorkoutRef.current.exercises.find((e) => {
              const eSets = nextSets[e.exerciseDefinitionId] || [];
              return !(
                eSets.length >= (e.sets || 0) &&
                eSets.length > 0 &&
                eSets.every((s) => s?.done === true)
              );
            });
            if (nextIncomplete) {
              shouldExpandNextId = nextIncomplete.exerciseDefinitionId;
            }
          }
        }
      }

      return nextSets;
    }, shouldFlushImmediately);

    if (shouldExpandNextId) {
      setExpandedExId(shouldExpandNextId);
    }
  }, []);

  const addSet = useCallback((exId: string) => {
    updateActiveSessionSetsRef.current(prev => {
      const currentSets = prev[exId] || [];
      return {
        ...prev,
        [exId]: [...currentSets, { id: generateId(), weight: '', reps: '', done: false }]
      };
    }, true);
  }, []);

  const deleteSet = useCallback(async (exId: string, setIndex: number) => {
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
  }, [confirm]);

  const handleToggleExpand = useCallback((exDefId: string) => {
    setExpandedExId(prev => prev === exDefId ? null : exDefId);
  }, []);

  const userRef = useRef(user);
  userRef.current = user;

  const getHistoryForExerciseRef = useRef(getHistoryForExercise);
  getHistoryForExerciseRef.current = getHistoryForExercise;

  const getAiAdvice = useCallback(async (ex: Exercise) => {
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
  }, []);

  // Calculate volume: only done === true sets count as completed training volume
  const calculateVolumeLocal = () => {
    return calculateSetsVolume(Object.values(sessionSets).flat() as SetLog[]);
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
  const finishSession = async () => {
    if (finishInFlightRef.current || !activeWorkout || isSubmitting || isFinishing) return;
    finishInFlightRef.current = true;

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
      const summaryCounts = getSessionSetCounts(activeWorkout, summarySetsSource);
      const flatSummarySets = (Object.values(summarySetsSource || {}) as SetLog[][]).flat();
      setFinishedSummary({
        completedSets: summaryCounts.completedSets,
        programmedSets: summaryCounts.targetSets,
        totalVolume: calculateSetsVolume(flatSummarySets),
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

  const { completedSets: completedLiveSets, targetSets: programmedLiveSets } = getSessionSetCounts(
    activeWorkout,
    sessionSets
  );
  const allExercisesDone = areAllProgrammedSetsDone(activeWorkout, sessionSets);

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
            padding="md"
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
    return (
      <Stack spacing="xl" className="py-20 text-center max-w-lg mx-auto">
        <div className="w-20 h-20 bg-emerald-500/20 text-emerald-500 rounded-full flex items-center justify-center mx-auto">
          <CheckCircle2 size={40} />
        </div>
        <div className="space-y-2">
          <h1 className={TYPOGRAPHY.titlePage}>Session Cleared</h1>
          <p className={TYPOGRAPHY.metadata}>
            {persistenceError
              ? 'Workout Logged · Active Draft Clear Pending'
              : 'Target Achieved · Stats Synchronized'}
          </p>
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
            label="Duration"
            value={Math.floor(finishedDuration / 60)}
            unit="min"
            accent="zinc"
          />
          <StatCard
            label="Sets Done"
            value={`${finishedSummary ? finishedSummary.completedSets : completedLiveSets}/${finishedSummary ? finishedSummary.programmedSets : programmedLiveSets}`}
            accent="zinc"
          />
          <div className="col-span-2">
            <StatCard
              label="Total Volume"
              value={finishedSummary ? finishedSummary.totalVolume : calculateVolumeLocal()}
              formatValue={formatCompactWeight}
              unit="kg"
              accent="emerald"
              animateValue
            />
          </div>

          {/* Minimal PR acknowledgement in Session Summary */}
          {sessionPRs.length > 0 && (
            <div className="col-span-2 flex items-center justify-center gap-1.5 py-1">
              <Trophy size={14} className="text-orange-500 shrink-0" />
              <span className={cn(TYPOGRAPHY.caption, "text-orange-400 font-bold tracking-wider")}>
                {sessionPRs.length} {sessionPRs.length === 1 ? 'PR' : 'PRs'}
              </span>
            </div>
          )}

          {/* Today's Personal Records Summary */}
          {sessionPRs.length > 0 && (
            <Card
              variant="standard"
              accent="orange"
              padding="md"
              className="col-span-2 space-y-3 text-left border-orange-500/30 bg-orange-500/5"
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
      {/* Session Top Bar */}
      <header
        data-testid="session-sticky-header"
        className={cn(
          "sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] z-40 transform-gpu will-change-transform py-3.5 sm:py-5 flex flex-col md:flex-row md:items-center justify-between gap-3 sm:gap-4 border-b -mx-4 px-4 mb-4 sm:mb-6 session-sticky-header",
          TRANSITION.colors,
          BORDER.subtle,
          SURFACE.canvasHeader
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
            label={`${completedLiveSets}/${programmedLiveSets} SETS`}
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
                onClick={finishSession}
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
              onClick={finishSession}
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
    </Stack>
  );
};

