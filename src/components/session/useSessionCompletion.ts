import { Dispatch, MutableRefObject, useEffect, useRef, useState } from 'react';
import { format, subDays } from 'date-fns';
import {
  ActiveSessionDraft,
  AppState,
  ExerciseDefinition,
  ProgramSchedule,
  Routine,
  SessionLog,
  SetLog,
  TrainingProgram,
  UnitSystem,
} from '../../types/fitness';
import { dk, getAdjustedCycleStart } from '../../utils/fitnessHelpers';
import { isValidCalendarDate, sanitizeSessionLog } from '../../utils/fitnessCalculations';
import { SessionPR, calculateSessionPRs } from '../../utils/sessionSelectors';
import { formatWeight } from '../../utils/unitConversion';
import { getProgrammedFinishStatus } from '../../utils/fitnessDerivedSelectors';
import { haptics } from '../../utils/haptics';
import type { ActiveSessionPersistenceResult } from '../../hooks/useActiveSession';
import {
  SessionLifecycleEvent,
} from '../../state/session/sessionMachine';
import {
  SessionFinishSummaryData,
  buildFinalExerciseSnapshots,
  buildRoutineSnapshotSafe,
  buildSessionFinishSummary,
  detectExtremeCompletedSets,
} from './sessionOrchestration';

interface ConfirmOptions {
  title: string;
  message: string;
  confirmText?: string;
  isDanger?: boolean;
}

export interface UseSessionCompletionContext {
  activeRoutine: Routine | null;
  activeProgram: TrainingProgram | null | undefined;
  activeSessionRef: MutableRefObject<ActiveSessionDraft | null>;
  sessionSets: Record<string, SetLog[]>;
  sessionSetsRef: MutableRefObject<Record<string, SetLog[]>>;
  defsMap: Map<string, ExerciseDefinition>;
  exerciseDefinitions: ExerciseDefinition[];
  logs: Record<string, SessionLog> | undefined;
  appState: AppState | null | undefined;
  unitSystem: UnitSystem;
  unitLabel: string;
  startTime: number | null;
  isSubmitting: boolean;
  isFinishing: boolean;
  shouldReduceMotion: boolean | null;
}

export interface UseSessionCompletionPersistence {
  flushActiveSessionRef: MutableRefObject<((opts?: { onlyIfPending?: boolean }) => void) | undefined>;
  getWeightPRForExercise: (id: string) => ReturnType<Parameters<typeof calculateSessionPRs>[0]['getWeightPRForExercise']>;
  getE1RMPRForExercise: (id: string) => ReturnType<Parameters<typeof calculateSessionPRs>[0]['getE1RMPRForExercise']>;
  addLog: (id: string, log: SessionLog) => Promise<{ success?: boolean; localPersisted?: boolean; error?: string }>;
  updateProgramSchedule: (programId: string, schedule: ProgramSchedule) => Promise<void>;
  updateCycleStart: (start: string) => Promise<void>;
  clearActiveSession: () => void | ActiveSessionPersistenceResult;
  recordCompletionLogId?: (logId: string) => void;
}

export interface UseSessionCompletionCallbacks {
  dispatchSessionLifecycle: Dispatch<SessionLifecycleEvent>;
  cancelPendingFocus: () => void;
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  onExit: () => void;
}

export interface UseSessionCompletionOptions {
  context: UseSessionCompletionContext;
  persistence: UseSessionCompletionPersistence;
  callbacks: UseSessionCompletionCallbacks;
}

export function useSessionCompletion({
  context: {
    activeRoutine,
    activeProgram,
    activeSessionRef,
    sessionSets,
    sessionSetsRef,
    defsMap,
    exerciseDefinitions,
    logs,
    appState,
    unitSystem,
    unitLabel,
    startTime,
    isSubmitting,
    isFinishing,
    shouldReduceMotion,
  },
  persistence: {
    flushActiveSessionRef,
    getWeightPRForExercise,
    getE1RMPRForExercise,
    addLog,
    updateProgramSchedule,
    updateCycleStart,
    clearActiveSession,
    recordCompletionLogId,
  },
  callbacks: {
    dispatchSessionLifecycle,
    cancelPendingFocus,
    confirm,
    onExit,
  },
}: UseSessionCompletionOptions) {
  const [finishedDuration, setFinishedDuration] = useState(0);
  const [finishedSummary, setFinishedSummary] = useState<SessionFinishSummaryData | null>(null);
  const [sessionPRs, setSessionPRs] = useState<SessionPR[]>([]);
  const [isIncompleteConfirmOpen, setIsIncompleteConfirmOpen] = useState(false);
  const [finishAnimationCount, setFinishAnimationCount] = useState(0);
  const [isFinishAnimating, setIsFinishAnimating] = useState(false);

  const isMountedRef = useRef(true);
  const prevAllExercisesDoneRef = useRef<boolean | null>(null);
  const finishAnimTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishInFlightRef = useRef<boolean>(false);
  const committedLogIdRef = useRef<string | null>(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const executeFinishSession = async () => {
    if (finishInFlightRef.current || !activeRoutine || isSubmitting || isFinishing) return;
    finishInFlightRef.current = true;
    cancelPendingFocus();
    setIsIncompleteConfirmOpen(false);

    try {
      flushActiveSessionRef.current?.();
      const latestSets = sessionSetsRef.current;
      dispatchSessionLifecycle({
        type: 'REQUEST_FINISH',
        workoutId: activeRoutine.id,
        startTime: startTime || Date.now(),
      });

      const substitutions = activeSessionRef.current?.exerciseSubstitutions;
      const extremeSets = detectExtremeCompletedSets({
        routine: activeRoutine,
        sessionSets: latestSets,
        defsMap,
        substitutions,
        existingSnapshots: activeSessionRef.current?.exerciseSnapshots,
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
          if (isMountedRef.current) {
            dispatchSessionLifecycle({ type: 'VALIDATION_FAILED', reason: 'Abnormally high parameters cancelled' });
          }
          return;
        }
      }

      if (isMountedRef.current) {
        dispatchSessionLifecycle({ type: 'VALIDATION_PASSED' });
      }
      const elapsedSecs = startTime ? Math.floor((Date.now() - startTime) / 1000) : 0;
      if (isMountedRef.current) {
        setFinishedDuration(elapsedSecs);
      }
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
      let summarySetsSource: Record<string, SetLog[]> = existingPersistedLog?.sets || latestSets;
      let summarySnapshots = existingPersistedLog?.exerciseSnapshots ?? activeSessionRef.current?.exerciseSnapshots;

      if (!alreadyPersistedLocally) {
        const finalExerciseSnapshots = buildFinalExerciseSnapshots({
          routine: activeRoutine,
          sessionSets: latestSets,
          defsMap,
          substitutions,
          existingSnapshots: activeSessionRef.current?.exerciseSnapshots,
        });
        summarySnapshots = finalExerciseSnapshots;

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
          sets: latestSets,
          complete: true,
          durationMinutes: calculatedDurationMinutes,
          routineSnapshot: activeSessionRef.current?.routineSnapshot ?? buildRoutineSnapshotSafe(activeRoutine),
          exerciseSnapshots: finalExerciseSnapshots,
        };

        const sanitizedLog = sanitizeSessionLog(rawLog);
        summarySetsSource = sanitizedLog.sets;

        const detectedPRs = calculateSessionPRs({
          routine: activeRoutine,
          sessionSets: latestSets,
          exerciseDefinitions,
          exerciseSubstitutions: substitutions,
          getWeightPRForExercise,
          getE1RMPRForExercise,
        });
        if (isMountedRef.current) {
          setSessionPRs(detectedPRs);
        }

        const persistResult = await addLog(logId, sanitizedLog);
        if (!persistResult || persistResult.success !== true || persistResult.localPersisted !== true) {
          throw new Error(persistResult?.error || 'Failed to persist workout locally.');
        }

        haptics.success();
      }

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

      if (isMountedRef.current) {
        setFinishedSummary(
          buildSessionFinishSummary({
            routine: activeRoutine,
            summarySetsSource,
            exerciseDefinitions,
            substitutions,
            exerciseSnapshots: summarySnapshots,
          })
        );
      }

      const clearResult = clearActiveSession();
      if (!clearResult || clearResult.success !== false) {
        committedLogIdRef.current = null;
      }
      if (isMountedRef.current) {
        dispatchSessionLifecycle({ type: 'COMMIT_SUCCEEDED', logId });
      }
    } catch (err: unknown) {
      console.error('Failed to persist session log:', err);
      const errMsg = err instanceof Error ? err.message : String(err);
      if (isMountedRef.current) {
        dispatchSessionLifecycle({ type: 'COMMIT_FAILED', error: errMsg });
      }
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

  return {
    finishedDuration,
    setFinishedDuration,
    finishedSummary,
    setFinishedSummary,
    sessionPRs,
    setSessionPRs,
    isIncompleteConfirmOpen,
    setIsIncompleteConfirmOpen,
    finishAnimationCount,
    isFinishAnimating,
    programmedFinishStatus,
    allExercisesDone,
    executeFinishSession,
    handleFinishClick,
    handleExitAttempt,
  };
}
