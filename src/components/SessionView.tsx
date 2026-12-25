import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { useReducedMotion } from 'motion/react';
import { useFitness } from '../context/FitnessContext';
import { useActiveSessionContext } from '../context/ActiveSessionContext';
import { useConfirm } from '../context/ConfirmContext';
import {
  Routine,
  ResolvedRoutineExercise,
  SetLog,
  ExerciseDefinition,
} from '../types/fitness';
import { generateId } from '../utils/fitnessHelpers';
import {
  resolveRoutineExercise,
  createExerciseDefinitionMap,
} from '../utils/exerciseResolver';
import {
  getSessionSetCounts,
  computeSessionVolumeByLoadMode,
} from '../utils/sessionSelectors';
import { getWeightUnitLabel } from '../utils/unitConversion';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { cn, resolveReducedMotion } from '../lib/utils';
import { haptics } from '../utils/haptics';
import {
  initialSessionLifecycleState,
  sessionLifecycleTransition,
} from '../state/session/sessionMachine';
import {
  initialCoachingState,
  coachingTransition,
} from '../state/session/coachingMachine';
import { Banner, Button, Stack } from './ui';
import { CONTROL_HEIGHT } from '../styles/tokens';
import { SessionHeaderBar } from './session/SessionHeaderBar';
import { SessionRoutinePicker } from './session/SessionRoutinePicker';
import { SessionSummaryScreen } from './session/SessionSummaryScreen';
import { SwapExerciseDialog, IncompleteSessionDialog } from './session/SessionDialogs';
import {
  ExerciseCard,
  ExerciseCardInput,
  ExerciseCardProps,
  GhostDataEntry,
} from './session/SessionExerciseCard';
import { SetInputField, SetInputFocusTarget } from './session/SessionSetRow';
import {
  applySetFieldUpdate,
  buildInitialSessionPayload,
  computeSupersetLabelsByAssignment,
  findFirstIncompleteAssignmentId,
  resolveActiveRoutineView,
  resolveNextFocusTarget,
  resolveSwapDialogOptions,
} from './session/sessionOrchestration';
import { useSessionFocusManager } from './session/useSessionFocusManager';
import { useSessionCoaching } from './session/useSessionCoaching';
import { useSessionCompletion } from './session/useSessionCompletion';

export {
  ExerciseCard,
  type ExerciseCardInput,
  type ExerciseCardProps,
  type GhostDataEntry,
  type SetInputField,
  type SetInputFocusTarget,
};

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
  const [swapAssignmentKey, setSwapAssignmentKey] = useState<string | null>(null);
  const [swapSearchQuery, setSwapSearchQuery] = useState('');
  const [sessionLifecycle, dispatchSessionLifecycle] = React.useReducer(
    sessionLifecycleTransition,
    initialSessionLifecycleState
  );
  const isSubmitting = sessionLifecycle.phase === 'validating' || sessionLifecycle.phase === 'committing';
  const isFinishing = sessionLifecycle.phase === 'completed';
  const [expandedExId, setExpandedExId] = useState<string | null>(null);
  const shouldReduceMotion = resolveReducedMotion(useReducedMotion());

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

  const initializedRoutineIdRef = useRef<string | null>(null);
  const isInitializedRef = useRef<boolean>(false);
  const autoExpandedRoutineIdRef = useRef<string | null>(null);

  const flushActiveSessionRef = useRef(flushActiveSession);
  flushActiveSessionRef.current = flushActiveSession;

  const { cancelPendingFocus, registerInput, requestFocus } = useSessionFocusManager({
    expandedExId,
    setExpandedExId,
    sessionSets,
    activeRoutineId: activeRoutine?.id,
  });

  const [coachingMap, dispatchCoaching] = React.useReducer(
    coachingTransition,
    initialCoachingState
  );

  const { getAiAdvice } = useSessionCoaching({
    user,
    getHistoryForExercise,
    cancelPendingFocus,
    dispatchCoaching,
  });

  const {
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
  } = useSessionCompletion({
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
  });

  // Resolve active routine: prefer frozen routineSnapshotAtStart during an in-flight session
  // so concurrent Manage edits/reorders/archival never mutate the running workout.
  useEffect(() => {
    const resolved = resolveActiveRoutineView({
      targetRoutineId,
      routines,
      activeSession: activeSessionRef.current,
    });
    setActiveRoutine(resolved.activeRoutine);
    setIsUsingArchivedSnapshot(resolved.isUsingArchivedSnapshot);
  }, [targetRoutineId, routines, activeSession?.routineId, activeSession?.routineSnapshotAtStart]);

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
    setExpandedExId(findFirstIncompleteAssignmentId(activeRoutine, sessionSets));
  }, [activeRoutine, sessionSets]);

  // Session Initialization (runs once per targetRoutineId)
  useEffect(() => {
    if (!targetRoutineId) return;

    const currentActiveSession = activeSessionRef.current;

    if (isInitializedRef.current && initializedRoutineIdRef.current === targetRoutineId) {
      return;
    }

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

    const payload = buildInitialSessionPayload({
      routine: r,
      defsMap,
      activeProgram: activeProgramRef.current,
      getLatestForAssignment: getLatestForAssignmentRef.current,
      getLatestForExercise: getLatestForExerciseRef.current,
      todayScheduleState: programScheduleResolverRef.current?.getDayState?.(new Date()) ?? null,
      sessionStart,
    });
    startActiveSessionRef.current(payload);
  }, [targetRoutineId, routines, defsMap, activeProgram?.id, setFinishedDuration, setFinishedSummary, setSessionPRs]);

  // Compute deterministic superset badges ("Superset A", "Superset B", ...) in assignment order
  const supersetLabelsByAssignment = useMemo(
    () => computeSupersetLabelsByAssignment(activeRoutine),
    [activeRoutine]
  );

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

      updateActiveSessionSetsRef.current(
        (prev) => applySetFieldUpdate(prev, assignmentKey, setIndex, field, value),
        shouldFlushImmediately
      );
    },
    [cancelPendingFocus]
  );

  const handleInputEnter = useCallback(
    (assignmentKey: string, setIndex: number, field: SetInputField): boolean => {
      const nextTarget = resolveNextFocusTarget({
        routine: activeRoutineRef.current,
        sessionSets: sessionSetsRef.current,
        assignmentKey,
        setIndex,
        field,
      });
      if (nextTarget) {
        requestFocus(nextTarget);
        return true;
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

  // Swap modal resolution
  const swapAssignment = useMemo(() => {
    if (!swapAssignmentKey || !activeRoutine) return null;
    return activeRoutine.exerciseAssignments.find((a) => a.id === swapAssignmentKey) ?? null;
  }, [swapAssignmentKey, activeRoutine]);

  const {
    currentPerformedDefId: currentSwapPerformedDefId,
    alternativeDefs: swapAlternativeDefs,
    libraryCandidates: swapLibraryCandidates,
  } = useMemo(
    () =>
      resolveSwapDialogOptions({
        swapAssignment,
        activeSession,
        defsMap,
        exerciseDefinitions,
        swapSearchQuery,
      }),
    [swapAssignment, activeSession, defsMap, exerciseDefinitions, swapSearchQuery]
  );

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
    substituteExerciseInSession?.(swapAssignment.id, chosenDef, chosenDef.id, true);
    haptics.success();
    setSwapAssignmentKey(null);
    setSwapSearchQuery('');
  };

  const { completedSets: completedLoggedSets, targetSets: totalLoggedSets } = getSessionSetCounts(
    activeRoutine,
    sessionSets
  );

  if (!activeRoutine) {
    return (
      <SessionRoutinePicker
        routines={routines || []}
        activeSession={activeSession}
        persistenceError={persistenceError}
        onRetryFlush={() => flushActiveSession()}
        onSelectRoutine={async (r) => {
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
      />
    );
  }

  if (isFinishing) {
    const summaryVolume = finishedSummary
      ? finishedSummary.totalVolume
      : computeSessionVolumeByLoadMode(
          activeRoutine,
          sessionSets,
          exerciseDefinitions,
          activeSession?.exerciseSubstitutions,
          activeSession?.exerciseSnapshots
        );

    return (
      <SessionSummaryScreen
        persistenceError={persistenceError}
        totalVolume={summaryVolume}
        completedSets={finishedSummary ? finishedSummary.completedSets : programmedFinishStatus.completedProgrammedSets}
        programmedSets={finishedSummary ? finishedSummary.programmedSets : programmedFinishStatus.totalProgrammedSets}
        wasPartial={Boolean(finishedSummary?.wasPartial)}
        unitSystem={unitSystem}
        unitLabel={unitLabel}
        sessionPRs={sessionPRs}
        finishedDuration={finishedDuration}
        onRetryFlush={() => flushActiveSession()}
        onExit={onExit}
      />
    );
  }

  return (
    <Stack spacing="xl" className="pb-32">
      <SessionHeaderBar
        routine={activeRoutine}
        startTime={startTime}
        completedLoggedSets={completedLoggedSets}
        totalLoggedSets={totalLoggedSets}
        allExercisesDone={allExercisesDone}
        isFinishAnimating={isFinishAnimating}
        finishAnimationCount={finishAnimationCount}
        isSubmitting={isSubmitting}
        isFinishing={isFinishing}
        onExitAttempt={handleExitAttempt}
        onFinishClick={handleFinishClick}
      />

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

      <SwapExerciseDialog
        swapAssignment={swapAssignment}
        currentPerformedDef={currentSwapPerformedDefId ? defsMap.get(currentSwapPerformedDefId) : undefined}
        plannedDef={swapAssignment ? defsMap.get(swapAssignment.exerciseDefinitionId) : undefined}
        hasSessionSubstitution={Boolean(
          swapAssignment &&
            activeSession?.exerciseSubstitutions?.[swapAssignment.id] &&
            activeSession.exerciseSubstitutions[swapAssignment.id] !== swapAssignment.exerciseDefinitionId
        )}
        alternativeDefs={swapAlternativeDefs}
        libraryCandidates={swapLibraryCandidates}
        searchQuery={swapSearchQuery}
        onSearchChange={setSwapSearchQuery}
        onClose={() => {
          setSwapAssignmentKey(null);
          setSwapSearchQuery('');
        }}
        onSessionOnlySwap={handleSessionOnlySwap}
        onPermanentRoutineSwap={handlePermanentRoutineSwap}
      />

      <IncompleteSessionDialog
        isOpen={isIncompleteConfirmOpen}
        completedProgrammedSets={programmedFinishStatus.completedProgrammedSets}
        totalProgrammedSets={programmedFinishStatus.totalProgrammedSets}
        remainingProgrammedSets={programmedFinishStatus.remainingProgrammedSets}
        isSubmitting={isSubmitting}
        isFinishing={isFinishing}
        onClose={() => setIsIncompleteConfirmOpen(false)}
        onConfirmFinish={executeFinishSession}
      />
    </Stack>
  );
};
