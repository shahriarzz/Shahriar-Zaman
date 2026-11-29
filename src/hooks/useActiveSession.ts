import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { SetLog } from '../types/fitness';
import { safeGetItem, safeRemoveItem, safeSetItem } from '../lib/safeStorage';
import { parseStrictBoolean } from '../utils/fitnessCalculations';

export interface ActiveSession {
  workoutId: string;
  startTime: number;
  sessionSets: Record<string, SetLog[]>;
  completionLogId?: string;
}

export interface ActiveSessionPersistenceResult {
  success: boolean;
  error?: string;
}

export type RawActiveSession = {
  workoutId?: unknown;
  startTime?: unknown;
  sessionSets?: Record<string, unknown>;
  completionLogId?: unknown;
};

interface RawSetItem {
  id?: unknown;
  weight?: unknown;
  reps?: unknown;
  done?: unknown;
  completed?: unknown;
}

/**
 * Normalizes an ActiveSession at the persistence/migration boundary.
 * Guarantees deterministic set IDs, valid timestamps, and consistent types.
 */
export function normalizeActiveSession(raw: unknown): ActiveSession | null {
  if (!raw || typeof raw !== 'object') return null;
  const session = raw as RawActiveSession;

  if (typeof session.workoutId !== 'string' && typeof session.workoutId !== 'number') {
    return null;
  }
  const workoutId = String(session.workoutId).trim();
  if (!workoutId) return null;

  if (!session.sessionSets || typeof session.sessionSets !== 'object' || Array.isArray(session.sessionSets)) {
    return null;
  }

  const normalizedSets: Record<string, SetLog[]> = {};
  
  for (const [exId, sets] of Object.entries(session.sessionSets)) {
    if (Array.isArray(sets)) {
      normalizedSets[exId] = sets.map((item: unknown, idx: number): SetLog => {
        if (!item || typeof item !== 'object') {
          return {
            id: `set_${exId}_${idx}`,
            weight: '',
            reps: '',
            done: false
          };
        }
        const s = item as RawSetItem;
        const id = typeof s.id === 'string' && s.id.trim() ? s.id : `set_${exId}_${idx}`;
        const weight = typeof s.weight === 'number' || typeof s.weight === 'string' ? String(s.weight) : '';
        const reps = typeof s.reps === 'number' || typeof s.reps === 'string' ? String(s.reps) : '';
        const done = parseStrictBoolean(s.done ?? s.completed);

        return { id, weight, reps, done };
      });
    }
  }

  const startTime = typeof session.startTime === 'number' && Number.isFinite(session.startTime) && session.startTime > 0
    ? session.startTime
    : Date.now();

  const completionLogId =
    typeof session.completionLogId === 'string' && session.completionLogId.trim()
      ? session.completionLogId.trim()
      : undefined;

  return completionLogId
    ? {
        workoutId,
        startTime,
        sessionSets: normalizedSets,
        completionLogId
      }
    : {
        workoutId,
        startTime,
        sessionSets: normalizedSets
      };
}

function loadInitialActiveSessionState(): {
  session: ActiveSession | null;
  initialError: string | null;
  unreadableInitialStorage: boolean;
} {
  const readRes = safeGetItem('gl_active_session');
  if (!readRes.ok) {
    return {
      session: null,
      initialError: readRes.error.message || 'Unable to read active session draft from local storage.',
      unreadableInitialStorage: true
    };
  }
  if (readRes.value === null || readRes.value.trim() === '') {
    return {
      session: null,
      initialError: null,
      unreadableInitialStorage: false
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readRes.value);
  } catch (err: any) {
    return {
      session: null,
      initialError: `Saved active session draft is corrupted and could not be restored (${err?.message || 'invalid JSON'}).`,
      unreadableInitialStorage: true
    };
  }

  const normalized = normalizeActiveSession(parsed);
  if (!normalized) {
    return {
      session: null,
      initialError: 'Saved active session draft has an invalid structure and could not be restored.',
      unreadableInitialStorage: true
    };
  }

  return {
    session: normalized,
    initialError: null,
    unreadableInitialStorage: false
  };
}

export interface ActiveSessionMeta {
  workoutId: string;
  startTime: number;
}

export function useActiveSession() {
  const initialLoadRef = useRef<ReturnType<typeof loadInitialActiveSessionState> | null>(null);
  if (initialLoadRef.current === null) {
    initialLoadRef.current = loadInitialActiveSessionState();
  }

  const [activeSession, setActiveSession] = useState<ActiveSession | null>(
    () => initialLoadRef.current!.session
  );
  const [persistenceError, setPersistenceError] = useState<string | null>(
    () => initialLoadRef.current!.initialError
  );

  const isMountedRef = useRef(true);
  const latestSessionRef = useRef<ActiveSession | null>(activeSession);
  latestSessionRef.current = activeSession;
  const persistenceErrorRef = useRef<string | null>(persistenceError);
  persistenceErrorRef.current = persistenceError;
  const sessionRevisionRef = useRef<number>(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hasPendingWriteRef = useRef<boolean>(false);
  const hasPendingClearRef = useRef<boolean>(false);
  const hasUnreadableInitialStorageRef = useRef<boolean>(
    initialLoadRef.current.unreadableInitialStorage
  );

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
      console.warn("Failed to flush gl_active_session to localStorage", writeRes.error.message);
      reportPersistenceError(writeRes.error.message);
      return { success: false, error: writeRes.error.message };
    }

    // Never overwrite or remove unreadable/corrupt storage unless user explicitly cleared/discarded it.
    if (!hasPendingClearRef.current && hasUnreadableInitialStorageRef.current) {
      return {
        success: false,
        error: persistenceErrorRef.current || 'Saved active session draft could not be read.'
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
    console.warn("Failed to remove gl_active_session from localStorage", removeRes.error.message);
    reportPersistenceError(removeRes.error.message);
    return { success: false, error: removeRes.error.message };
  }, [reportPersistenceError]);

  /**
   * Coalesces high-frequency weight/reps typing updates with a 250ms debounce to avoid
   * synchronous JSON serialization + localStorage writes on every keystroke.
   *
   * Durability boundary:
   * - Synchronous flushes run immediately on session start, discrete set done/add/delete
   *   actions (`flushImmediately = true`), `finishSession()`, `SessionView` unmount,
   *   `ActiveSessionProvider` unmount, `visibilitychange` (`hidden`), `pagehide`, and
   *   `beforeunload`.
   * - Remaining limitation: if the browser tab or Android WebView process is killed
   *   abruptly (`SIGKILL`, Android Force Stop, or sudden power loss) without firing
   *   lifecycle events within 250ms of the last unflushed keystroke, those keystrokes
   *   within that <=250ms window are not guaranteed to be persisted.
   */
  const scheduleDebouncedSave = useCallback((expectedRevision: number) => {
    hasPendingWriteRef.current = true;
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }
    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      // Stale revision protection: ignore if session has advanced or cleared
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
          console.warn("Failed to save debounced gl_active_session", writeRes.error.message);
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

  // Flush synchronously on pagehide, beforeunload, visibilitychange (hidden), and provider unmount
  // (best-effort lifecycle signals; abrupt SIGKILL / force-stop / power loss cannot fire these handlers).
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

  const startActiveSession = useCallback((
    workoutId: string, 
    sets: Record<string, SetLog[]>, 
    startTime = Date.now()
  ): ActiveSessionPersistenceResult => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    sessionRevisionRef.current += 1;
    const session: ActiveSession = { workoutId, startTime, sessionSets: sets };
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
    console.warn("Failed to synchronously initialize gl_active_session", writeRes.error.message);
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
    const nextSession: ActiveSession = {
      ...current,
      sessionSets: nextSets
    };

    latestSessionRef.current = nextSession;
    setActiveSession(nextSession);

    if (flushImmediately) {
      flushActiveSession();
    } else {
      scheduleDebouncedSave(currentRevision);
    }
  }, [scheduleDebouncedSave, flushActiveSession]);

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
    const nextSession: ActiveSession = {
      ...current,
      completionLogId: logId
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
    console.warn("Failed to persist completionLogId to gl_active_session", writeRes.error.message);
    reportPersistenceError(writeRes.error.message);
    return { success: false, error: writeRes.error.message };
  }, [reportPersistenceError]);

  const clearActiveSession = useCallback((): ActiveSessionPersistenceResult => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    sessionRevisionRef.current += 1;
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
      workoutId: activeSession.workoutId,
      startTime: activeSession.startTime
    };
  }, [activeSession?.workoutId, activeSession?.startTime]);

  return useMemo(() => ({
    activeSession,
    activeSessionMeta,
    startActiveSession,
    updateActiveSessionSets,
    clearActiveSession,
    flushActiveSession,
    recordCompletionLogId,
    persistenceError
  }), [
    activeSession,
    activeSessionMeta,
    startActiveSession,
    updateActiveSessionSets,
    clearActiveSession,
    flushActiveSession,
    recordCompletionLogId,
    persistenceError
  ]);
}


