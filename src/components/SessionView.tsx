import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { format, subDays } from 'date-fns';
import { useReducedMotion } from 'motion/react';
import { useFitness } from '../context/FitnessContext';
import { useActiveSessionContext } from '../context/ActiveSessionContext';
import { useConfirm } from '../context/ConfirmContext';
import {
  Routine,
  RoutineExercise,
  ResolvedRoutineExercise,
  SetLog,
  ExerciseDefinition,
  ExerciseSnapshot,
  HistoricalScheduleSnapshot,
  RoutineSnapshot,
  SessionLog,
} from '../types/fitness';
import { dk, generateId, getAdjustedCycleStart } from '../utils/fitnessHelpers';
import {
  resolveRoutineExercise,
  filterExerciseDefinitions,
  createExerciseDefinitionMap,
} from '../utils/exerciseResolver';
import {
  sanitizeSessionLog,
  parseStrictWeight,
  parseStrictReps,
  sanitizeWorkoutSetCount,
  isValidCalendarDate,
} from '../utils/fitnessCalculations';
import {
  SessionPR,
  calculateSessionPRs,
  getSessionSetCounts,
  computeSessionVolumeByLoadMode,
} from '../utils/sessionSelectors';
import { buildExerciseSnapshotFromDef } from '../utils/fitnessMigration';
import { formatWeight, getWeightUnitLabel } from '../utils/unitConversion';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { getProgrammedFinishStatus } from '../utils/fitnessDerivedSelectors';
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

export {
  ExerciseCard,
  type ExerciseCardInput,
  type ExerciseCardProps,
  type GhostDataEntry,
  type SetInputField,
  type SetInputFocusTarget,
};

function buildRoutineSnapshotSafe(routine: Routine): RoutineSnapshot {
  return {
    name: routine.name || 'Training Session',
    type: routine.type || 'custom',
    ...(routine.description ? { description: routine.description } : {}),
  };
}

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
