import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ACTIVE_SESSION_DRAFT_VERSION,
  ActiveSessionDraft,
  ExerciseDefinition,
  ExerciseSnapshot,
  HistoricalScheduleSnapshot,
  Routine,
  RoutineSnapshot,
  SetLog,
} from '../types/fitness';
import { safeGetItem, safeRemoveItem, safeSetItem } from '../lib/safeStorage';
import { sanitizeRoutine, sanitizeSetLog } from '../utils/fitnessCalculations';
import { buildExerciseSnapshotFromDef, migrateActiveSessionDraft } from '../utils/fitnessMigration';

export type { ActiveSessionDraft };
export type ActiveSession = ActiveSessionDraft;

export interface ActiveSessionPersistenceResult {
  success: boolean;
  error?: string;
}

export interface StartActiveSessionInput {
  routineId: string;
  programId?: string | null;
  sessionSets: Record<string, SetLog[]>;
  routineSnapshot: RoutineSnapshot;
  routineSnapshotAtStart?: Routine;
  scheduleOccurrenceId?: string | null;
  scheduleSnapshot?: HistoricalScheduleSnapshot | null;
  exerciseSnapshots: Record<string, ExerciseSnapshot>;
  exerciseSubstitutions?: Record<string, string>;
  startTime?: number;
}

export interface ActiveSessionMeta {
  routineId: string;
  programId?: string | null;
  startTime: number;
  routineSnapshot?: RoutineSnapshot;
  routineSnapshotAtStart?: Routine;
}

function normalizeDraftBasic(raw: unknown): {
  draft: ActiveSessionDraft | null;
  needsResolution: boolean;
} {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { draft: null, needsResolution: false };
  }
  const obj = raw as Record<string, unknown>;
  const rawRoutineId = obj.routineId ?? obj.workoutId;
  if (typeof rawRoutineId !== 'string' && typeof rawRoutineId !== 'number') {
    return { draft: null, needsResolution: false };
  }
  const routineId = String(rawRoutineId).trim();
  if (!routineId) {
    return { draft: null, needsResolution: false };
  }

  if (!obj.sessionSets || typeof obj.sessionSets !== 'object' || Array.isArray(obj.sessionSets)) {
    return { draft: null, needsResolution: false };
  }

  const normalizedSets: Record<string, SetLog[]> = {};
  for (const [key, sets] of Object.entries(obj.sessionSets as Record<string, unknown>)) {
    if (Array.isArray(sets)) {
      normalizedSets[key] = sets.map((item, idx) => sanitizeSetLog(item, `set_${key}_${idx}`));
    }
  }

  const startTime =
    typeof obj.startTime === 'number' && Number.isFinite(obj.startTime) && obj.startTime > 0
      ? obj.startTime
      : Date.now();

  const completionLogId =
    typeof obj.completionLogId === 'string' && obj.completionLogId.trim()
      ? obj.completionLogId.trim()
      : undefined;

  const rawRoutineSnap = obj.routineSnapshot as Record<string, unknown> | undefined;
  const routineSnapshot: RoutineSnapshot =
    rawRoutineSnap && typeof rawRoutineSnap === 'object' && typeof rawRoutineSnap.name === 'string' && rawRoutineSnap.name.trim()
      ? {
          name: rawRoutineSnap.name.trim(),
          type: (rawRoutineSnap.type as RoutineSnapshot['type']) || 'custom',
          ...(typeof rawRoutineSnap.badge === 'string' && rawRoutineSnap.badge ? { badge: rawRoutineSnap.badge } : {}),
          ...(typeof rawRoutineSnap.description === 'string' && rawRoutineSnap.description.trim()
            ? { description: rawRoutineSnap.description.trim() }
            : {}),
        }
      : {
          name: 'In-Progress Session',
          type: 'custom',
        };

  const routineSnapshotAtStart =
    obj.routineSnapshotAtStart && typeof obj.routineSnapshotAtStart === 'object' && !Array.isArray(obj.routineSnapshotAtStart)
      ? sanitizeRoutine(obj.routineSnapshotAtStart, routineId)
      : undefined;

  const scheduleOccurrenceId =
    typeof obj.scheduleOccurrenceId === 'string' && obj.scheduleOccurrenceId.trim()
      ? obj.scheduleOccurrenceId.trim()
      : obj.scheduleOccurrenceId === null
        ? null
        : undefined;

  const scheduleSnapshot =
    obj.scheduleSnapshot && typeof obj.scheduleSnapshot === 'object' && !Array.isArray(obj.scheduleSnapshot)
      ? (obj.scheduleSnapshot as HistoricalScheduleSnapshot)
      : obj.scheduleSnapshot === null
        ? null
        : undefined;

  const exerciseSnapshots: Record<string, ExerciseSnapshot> =
    obj.exerciseSnapshots && typeof obj.exerciseSnapshots === 'object' && !Array.isArray(obj.exerciseSnapshots)
      ? (obj.exerciseSnapshots as Record<string, ExerciseSnapshot>)
      : {};

  const exerciseSubstitutions: Record<string, string> | undefined =
    obj.exerciseSubstitutions && typeof obj.exerciseSubstitutions === 'object' && !Array.isArray(obj.exerciseSubstitutions)
      ? Object.entries(obj.exerciseSubstitutions as Record<string, unknown>).reduce<Record<string, string>>(
          (acc, [k, v]) => {
            if (typeof v === 'string' && v.trim()) acc[k] = v.trim();
            return acc;
          },
          {}
        )
      : undefined;

  const draftVersion = typeof obj.draftSchemaVersion === 'number' ? obj.draftSchemaVersion : 1;
  const programId =
    typeof obj.programId === 'string' || obj.programId === null ? (obj.programId as string | null) : undefined;
  const migrationWarning =
    typeof obj.migrationWarning === 'string' && obj.migrationWarning.trim() ? obj.migrationWarning.trim() : undefined;

  const draft: ActiveSessionDraft = {
    draftSchemaVersion: ACTIVE_SESSION_DRAFT_VERSION,
    routineId,
    ...(programId !== undefined ? { programId } : {}),
    startTime,
    sessionSets: normalizedSets,
    ...(exerciseSubstitutions && Object.keys(exerciseSubstitutions).length > 0 ? { exerciseSubstitutions } : {}),
    routineSnapshot,
    ...(routineSnapshotAtStart ? { routineSnapshotAtStart } : {}),
    ...(scheduleOccurrenceId !== undefined ? { scheduleOccurrenceId } : {}),
    ...(scheduleSnapshot !== undefined ? { scheduleSnapshot } : {}),
    exerciseSnapshots,
    ...(completionLogId ? { completionLogId } : {}),
    ...(migrationWarning ? { migrationWarning } : {}),
  };

  return {
    draft,
    needsResolution: draftVersion < ACTIVE_SESSION_DRAFT_VERSION || Object.keys(exerciseSnapshots).length === 0,
  };
}

export function normalizeActiveSession(raw: unknown): ActiveSessionDraft | null {
  return normalizeDraftBasic(raw).draft;
}

function loadInitialActiveSessionState(): {
  session: ActiveSessionDraft | null;
  rawForMigration: unknown;
  needsResolution: boolean;
  initialError: string | null;
  unreadableInitialStorage: boolean;
} {
  const readRes = safeGetItem('gl_active_session');
  if (!readRes.ok) {
    return {
      session: null,
      rawForMigration: null,
      needsResolution: false,
      initialError: readRes.error.message || 'Unable to read active session draft from local storage.',
      unreadableInitialStorage: true,
    };
  }
  if (readRes.value === null || readRes.value.trim() === '') {
    return {
      session: null,
      rawForMigration: null,
      needsResolution: false,
      initialError: null,
      unreadableInitialStorage: false,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readRes.value);
  } catch (err: any) {
    return {
      session: null,
      rawForMigration: null,
      needsResolution: false,
      initialError: `Saved active session draft is corrupted and could not be restored (${err?.message || 'invalid JSON'}).`,
      unreadableInitialStorage: true,
    };
  }

  const { draft, needsResolution } = normalizeDraftBasic(parsed);
  if (!draft) {
    return {
      session: null,
      rawForMigration: null,
      needsResolution: false,
      initialError: 'Saved active session draft has an invalid structure and could not be restored.',
      unreadableInitialStorage: true,
    };
  }

  return {
    session: draft,
    rawForMigration: parsed,
    needsResolution,
    initialError: null,
    unreadableInitialStorage: false,
  };
}

export function useActiveSession() {
  const initialLoadRef = useRef<ReturnType<typeof loadInitialActiveSessionState> | null>(null);
  if (initialLoadRef.current === null) {
    initialLoadRef.current = loadInitialActiveSessionState();
  }

  const [activeSession, setActiveSession] = useState<ActiveSessionDraft | null>(
    () => initialLoadRef.current!.session
  );
  const [persistenceError, setPersistenceError] = useState<string | null>(
    () => initialLoadRef.current!.initialError
  );

  const isMountedRef = useRef(true);
  const latestSessionRef = useRef<ActiveSessionDraft | null>(activeSession);
  latestSessionRef.current = activeSession;
  const persistenceErrorRef = useRef<string | null>(persistenceError);
  persistenceErrorRef.current = persistenceError;
  const sessionRevisionRef = useRef<number>(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasPendingWriteRef = useRef<boolean>(false);
  const hasPendingClearRef = useRef<boolean>(false);
  const hasUnreadableInitialStorageRef = useRef<boolean>(initialLoadRef.current.unreadableInitialStorage);
  const hasReconciledLegacyDraftRef = useRef<boolean>(!initialLoadRef.current.needsResolution);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const reportPersistenceError = useCallback((err: string | null) => {
    persistenceErrorRef.current = err;
    if (isMountedRef.current) {
      setPersistenceError(err);
    }
  }, []);

  const flushActiveSession = useCallback((options?: { onlyIfPending?: boolean }): ActiveSessionPersistenceResult => {
    const isDirty =
      hasPendingWriteRef.current ||
      hasPendingClearRef.current ||
      debounceTimerRef.current !== null;

    if (options?.onlyIfPending && !isDirty) {
      return { success: true };
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const currentSession = latestSessionRef.current;
    if (currentSession) {
      const writeRes = safeSetItem('gl_active_session', JSON.stringify(currentSession));
      if (writeRes.ok) {
        hasPendingWriteRef.current = false;
        hasPendingClearRef.current = false;
        hasUnreadableInitialStorageRef.current = false;
        reportPersistenceError(null);
        return { success: true };
      }
      hasPendingWriteRef.current = true;
      console.warn('Failed to flush gl_active_session to localStorage', writeRes.error.message);
      reportPersistenceError(writeRes.error.message);
      return { success: false, error: writeRes.error.message };
    }

    if (!hasPendingClearRef.current && hasUnreadableInitialStorageRef.current) {
      return {
        success: false,
        error: persistenceErrorRef.current || 'Saved active session draft could not be read.',
      };
    }

    const removeRes = safeRemoveItem('gl_active_session');
    if (removeRes.ok) {
      hasPendingWriteRef.current = false;
      hasPendingClearRef.current = false;
      hasUnreadableInitialStorageRef.current = false;
      reportPersistenceError(null);
      return { success: true };
    }

    hasPendingClearRef.current = true;
    console.warn('Failed to remove gl_active_session from localStorage', removeRes.error.message);
    reportPersistenceError(removeRes.error.message);
    return { success: false, error: removeRes.error.message };
  }, [reportPersistenceError]);

  const scheduleDebouncedSave = useCallback((expectedRevision: number) => {
    hasPendingWriteRef.current = true;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      if (sessionRevisionRef.current !== expectedRevision) return;
      const currentSession = latestSessionRef.current;
      if (currentSession) {
        const writeRes = safeSetItem('gl_active_session', JSON.stringify(currentSession));
        if (writeRes.ok) {
          hasPendingWriteRef.current = false;
          hasPendingClearRef.current = false;
          hasUnreadableInitialStorageRef.current = false;
          reportPersistenceError(null);
        } else {
          hasPendingWriteRef.current = true;
          console.warn('Failed to save debounced gl_active_session', writeRes.error.message);
          reportPersistenceError(writeRes.error.message);
        }
      } else if (hasPendingClearRef.current || !hasUnreadableInitialStorageRef.current) {
        const removeRes = safeRemoveItem('gl_active_session');
        if (removeRes.ok) {
          hasPendingWriteRef.current = false;
          hasPendingClearRef.current = false;
          hasUnreadableInitialStorageRef.current = false;
          reportPersistenceError(null);
        } else {
          hasPendingClearRef.current = true;
          reportPersistenceError(removeRes.error.message);
        }
      }
    }, 250);
  }, [reportPersistenceError]);

  useEffect(() => {
    const handleLifecycleFlush = () => {
      flushActiveSession({ onlyIfPending: true });
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        handleLifecycleFlush();
      }
    };

    window.addEventListener('beforeunload', handleLifecycleFlush);
    window.addEventListener('pagehide', handleLifecycleFlush);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('beforeunload', handleLifecycleFlush);
      window.removeEventListener('pagehide', handleLifecycleFlush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (hasPendingWriteRef.current || hasPendingClearRef.current || debounceTimerRef.current !== null) {
        flushActiveSession();
      }
    };
  }, [flushActiveSession]);

  /**
   * Resolves a legacy v1 active-session draft (definition-ID keyed sets) into assignment-ID
   * keyed v2 draft once canonical routines and exercise definitions have loaded.
   */
  const reconcileLoadedDraft = useCallback((
    routines: readonly Routine[],
    defsMap: Map<string, ExerciseDefinition>,
    activeProgramId?: string | null
  ): void => {
    if (hasReconciledLegacyDraftRef.current) return;
    const rawDraft = initialLoadRef.current?.rawForMigration;
    if (!rawDraft || !latestSessionRef.current) {
      hasReconciledLegacyDraftRef.current = true;
      return;
    }

    const migrated = migrateActiveSessionDraft(rawDraft, routines, defsMap, activeProgramId);
    hasReconciledLegacyDraftRef.current = true;
    if (!migrated) return;

    latestSessionRef.current = migrated;
    setActiveSession(migrated);
    const writeRes = safeSetItem('gl_active_session', JSON.stringify(migrated));
    if (writeRes.ok) {
      hasPendingWriteRef.current = false;
      reportPersistenceError(null);
    } else {
      hasPendingWriteRef.current = true;
      reportPersistenceError(writeRes.error.message);
    }
  }, [reportPersistenceError]);

  const startActiveSession = useCallback((input: StartActiveSessionInput): ActiveSessionPersistenceResult => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    sessionRevisionRef.current += 1;
    hasReconciledLegacyDraftRef.current = true;

    const session: ActiveSessionDraft = {
      draftSchemaVersion: ACTIVE_SESSION_DRAFT_VERSION,
      routineId: input.routineId,
      ...(input.programId !== undefined ? { programId: input.programId } : {}),
      startTime: input.startTime ?? Date.now(),
      sessionSets: input.sessionSets,
      ...(input.exerciseSubstitutions && Object.keys(input.exerciseSubstitutions).length > 0
        ? { exerciseSubstitutions: input.exerciseSubstitutions }
        : {}),
      routineSnapshot: input.routineSnapshot,
      ...(input.routineSnapshotAtStart ? { routineSnapshotAtStart: input.routineSnapshotAtStart } : {}),
      ...(input.scheduleOccurrenceId !== undefined ? { scheduleOccurrenceId: input.scheduleOccurrenceId } : {}),
      ...(input.scheduleSnapshot !== undefined ? { scheduleSnapshot: input.scheduleSnapshot } : {}),
      exerciseSnapshots: input.exerciseSnapshots,
    };
    latestSessionRef.current = session;
    setActiveSession(session);
    hasPendingClearRef.current = false;
    const writeRes = safeSetItem('gl_active_session', JSON.stringify(session));
    if (writeRes.ok) {
      hasPendingWriteRef.current = false;
      hasUnreadableInitialStorageRef.current = false;
      reportPersistenceError(null);
      return { success: true };
    }
    hasPendingWriteRef.current = true;
    console.warn('Failed to synchronously initialize gl_active_session', writeRes.error.message);
    reportPersistenceError(writeRes.error.message);
    return { success: false, error: writeRes.error.message };
  }, [reportPersistenceError]);

  const updateActiveSessionSets = useCallback((
    updater: Record<string, SetLog[]> | ((prev: Record<string, SetLog[]>) => Record<string, SetLog[]>),
    flushImmediately = false
  ) => {
    const current = latestSessionRef.current;
    if (!current) return;

    sessionRevisionRef.current += 1;
    const currentRevision = sessionRevisionRef.current;
    const nextSets = typeof updater === 'function' ? updater(current.sessionSets) : updater;
    const nextSession: ActiveSessionDraft = {
      ...current,
      sessionSets: nextSets,
    };

    latestSessionRef.current = nextSession;
    setActiveSession(nextSession);

    if (flushImmediately) {
      flushActiveSession();
    } else {
      scheduleDebouncedSave(currentRevision);
    }
  }, [scheduleDebouncedSave, flushActiveSession]);

  /**
   * Performs a session-only substitution for a single assignment without modifying
   * the underlying Routine template or any historical SessionLogs.
   */
  const substituteExerciseInSession = useCallback((
    routineExerciseId: string,
    performedExercise: ExerciseDefinition,
    plannedExerciseDefinitionId: string,
    isPermanentSwap: boolean = false
  ): ActiveSessionPersistenceResult => {
    const current = latestSessionRef.current;
    if (!current) return { success: false, error: 'No active session in progress.' };

    sessionRevisionRef.current += 1;
    const nextSubstitutions: Record<string, string> = {
      ...(current.exerciseSubstitutions || {}),
    };
    const isActualSwap = performedExercise.id !== plannedExerciseDefinitionId;
    if (isActualSwap) {
      nextSubstitutions[routineExerciseId] = performedExercise.id;
    } else {
      delete nextSubstitutions[routineExerciseId];
    }

    const nextSnapshot = buildExerciseSnapshotFromDef(
      routineExerciseId,
      performedExercise.id,
      performedExercise,
      isActualSwap
        ? {
            plannedExerciseDefinitionId,
            isSubstitution: true,
          }
        : undefined
    );

    const nextRoutineSnapshotAtStart =
      isPermanentSwap && current.routineSnapshotAtStart
        ? {
            ...current.routineSnapshotAtStart,
            exerciseAssignments: current.routineSnapshotAtStart.exerciseAssignments.map((a) =>
              a.id === routineExerciseId
                ? { ...a, exerciseDefinitionId: performedExercise.id }
                : a
            ),
          }
        : current.routineSnapshotAtStart;

    const nextSession: ActiveSessionDraft = {
      ...current,
      ...(nextRoutineSnapshotAtStart ? { routineSnapshotAtStart: nextRoutineSnapshotAtStart } : {}),
      ...(Object.keys(nextSubstitutions).length > 0
        ? { exerciseSubstitutions: nextSubstitutions }
        : { exerciseSubstitutions: undefined }),
      exerciseSnapshots: {
        ...current.exerciseSnapshots,
        [routineExerciseId]: nextSnapshot,
      },
    };
    if (!nextSession.exerciseSubstitutions) {
      delete nextSession.exerciseSubstitutions;
    }

    latestSessionRef.current = nextSession;
    setActiveSession(nextSession);
    return flushActiveSession();
  }, [flushActiveSession]);

  const recordCompletionLogId = useCallback((logId: string): ActiveSessionPersistenceResult => {
    const current = latestSessionRef.current;
    if (!current) return { success: true };
    if (current.completionLogId === logId && !hasPendingWriteRef.current) {
      return { success: true };
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    sessionRevisionRef.current += 1;
    const nextSession: ActiveSessionDraft = {
      ...current,
      completionLogId: logId,
    };
    latestSessionRef.current = nextSession;
    setActiveSession(nextSession);
    const writeRes = safeSetItem('gl_active_session', JSON.stringify(nextSession));
    if (writeRes.ok) {
      hasPendingWriteRef.current = false;
      hasPendingClearRef.current = false;
      hasUnreadableInitialStorageRef.current = false;
      reportPersistenceError(null);
      return { success: true };
    }
    hasPendingWriteRef.current = true;
    console.warn('Failed to persist completionLogId to gl_active_session', writeRes.error.message);
    reportPersistenceError(writeRes.error.message);
    return { success: false, error: writeRes.error.message };
  }, [reportPersistenceError]);

  const clearActiveSession = useCallback((): ActiveSessionPersistenceResult => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    sessionRevisionRef.current += 1;
    hasReconciledLegacyDraftRef.current = true;
    latestSessionRef.current = null;
    setActiveSession(null);
    hasPendingWriteRef.current = false;
    hasUnreadableInitialStorageRef.current = false;
    const removeRes = safeRemoveItem('gl_active_session');
    if (removeRes.ok) {
      hasPendingClearRef.current = false;
      reportPersistenceError(null);
      return { success: true };
    }
    hasPendingClearRef.current = true;
    reportPersistenceError(removeRes.error.message);
    return { success: false, error: removeRes.error.message };
  }, [reportPersistenceError]);

  const activeSessionMeta = useMemo<ActiveSessionMeta | null>(() => {
    if (!activeSession) return null;
    return {
      routineId: activeSession.routineId,
      ...(activeSession.programId !== undefined ? { programId: activeSession.programId } : {}),
      startTime: activeSession.startTime,
      ...(activeSession.routineSnapshot ? { routineSnapshot: activeSession.routineSnapshot } : {}),
      ...(activeSession.routineSnapshotAtStart
        ? { routineSnapshotAtStart: activeSession.routineSnapshotAtStart }
        : {}),
    };
  }, [
    activeSession?.routineId,
    activeSession?.programId,
    activeSession?.startTime,
    activeSession?.routineSnapshot,
    activeSession?.routineSnapshotAtStart,
  ]);

  return useMemo(() => ({
    activeSession,
    activeSessionMeta,
    startActiveSession,
    updateActiveSessionSets,
    substituteExerciseInSession,
    reconcileLoadedDraft,
    clearActiveSession,
    flushActiveSession,
    recordCompletionLogId,
    persistenceError,
  }), [
    activeSession,
    activeSessionMeta,
    startActiveSession,
    updateActiveSessionSets,
    substituteExerciseInSession,
    reconcileLoadedDraft,
    clearActiveSession,
    flushActiveSession,
    recordCompletionLogId,
    persistenceError,
  ]);
}
