import React, { createContext, useContext, useMemo, useState, useCallback, useRef } from 'react';
import {
  useActiveSession,
  ActiveSessionDraft,
  ActiveSessionMeta,
  ActiveSessionPersistenceResult,
  StartActiveSessionInput,
} from '../hooks/useActiveSession';
import { ExerciseDefinition, Routine, SetLog } from '../types/fitness';

export interface ActiveSessionMetaContextType {
  activeSession: ActiveSessionMeta | null;
  activeSessionMeta: ActiveSessionMeta | null;
  startActiveSession: (input: StartActiveSessionInput) => void | ActiveSessionPersistenceResult;
  reconcileLoadedDraft: (routines: readonly Routine[], defsMap: Map<string, ExerciseDefinition>, activeProgramId?: string | null) => void;
  clearActiveSession: () => void | ActiveSessionPersistenceResult;
  flushActiveSession: (options?: { onlyIfPending?: boolean }) => void | ActiveSessionPersistenceResult;
  persistenceError?: string | null;
}

export interface ActiveSessionContextType {
  activeSession: ActiveSessionDraft | null;
  activeSessionMeta: ActiveSessionMeta | null;
  startActiveSession: (input: StartActiveSessionInput) => void | ActiveSessionPersistenceResult;
  updateActiveSessionSets: (
    updater: Record<string, SetLog[]> | ((prev: Record<string, SetLog[]>) => Record<string, SetLog[]>),
    flushImmediately?: boolean
  ) => void;
  substituteExerciseInSession: (
    routineExerciseId: string,
    performedExercise: ExerciseDefinition,
    plannedExerciseDefinitionId: string,
    isPermanentSwap?: boolean
  ) => ActiveSessionPersistenceResult | void;
  reconcileLoadedDraft: (routines: readonly Routine[], defsMap: Map<string, ExerciseDefinition>, activeProgramId?: string | null) => void;
  clearActiveSession: () => void | ActiveSessionPersistenceResult;
  flushActiveSession: (options?: { onlyIfPending?: boolean }) => void | ActiveSessionPersistenceResult;
  recordCompletionLogId?: (logId: string) => void | ActiveSessionPersistenceResult;
  persistenceError?: string | null;
}

const ActiveSessionMetaContext = createContext<ActiveSessionMetaContextType | undefined>(undefined);
const ActiveSessionContext = createContext<ActiveSessionContextType | undefined>(undefined);

let fallbackFitnessContextRef: React.Context<any> | null = null;
export function registerFitnessContextForFallback(ctx: React.Context<any>) {
  fallbackFitnessContextRef = ctx;
}

export const ActiveSessionProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const sessionManager = useActiveSession();

  const metaValue = useMemo<ActiveSessionMetaContextType>(() => ({
    activeSession: sessionManager.activeSessionMeta,
    activeSessionMeta: sessionManager.activeSessionMeta,
    startActiveSession: sessionManager.startActiveSession,
    reconcileLoadedDraft: sessionManager.reconcileLoadedDraft,
    clearActiveSession: sessionManager.clearActiveSession,
    flushActiveSession: sessionManager.flushActiveSession,
    persistenceError: sessionManager.persistenceError,
  }), [
    sessionManager.activeSessionMeta,
    sessionManager.startActiveSession,
    sessionManager.reconcileLoadedDraft,
    sessionManager.clearActiveSession,
    sessionManager.flushActiveSession,
    sessionManager.persistenceError,
  ]);

  const combinedValue = useMemo<ActiveSessionContextType>(() => ({
    activeSession: sessionManager.activeSession,
    activeSessionMeta: sessionManager.activeSessionMeta,
    startActiveSession: sessionManager.startActiveSession,
    updateActiveSessionSets: sessionManager.updateActiveSessionSets,
    substituteExerciseInSession: sessionManager.substituteExerciseInSession,
    reconcileLoadedDraft: sessionManager.reconcileLoadedDraft,
    clearActiveSession: sessionManager.clearActiveSession,
    flushActiveSession: sessionManager.flushActiveSession,
    recordCompletionLogId: sessionManager.recordCompletionLogId,
    persistenceError: sessionManager.persistenceError,
  }), [
    sessionManager.activeSession,
    sessionManager.activeSessionMeta,
    sessionManager.startActiveSession,
    sessionManager.updateActiveSessionSets,
    sessionManager.substituteExerciseInSession,
    sessionManager.reconcileLoadedDraft,
    sessionManager.clearActiveSession,
    sessionManager.flushActiveSession,
    sessionManager.recordCompletionLogId,
    sessionManager.persistenceError,
  ]);

  return (
    <ActiveSessionMetaContext.Provider value={metaValue}>
      <ActiveSessionContext.Provider value={combinedValue}>
        {children}
      </ActiveSessionContext.Provider>
    </ActiveSessionMetaContext.Provider>
  );
};

const DummyFallbackContext = createContext<any>(null);

export const useActiveSessionMeta = (): ActiveSessionMetaContextType => {
  const meta = useContext(ActiveSessionMetaContext);
  const fitness = useContext(fallbackFitnessContextRef ?? DummyFallbackContext);
  if (meta) return meta;

  if (fallbackFitnessContextRef && fitness && (fitness.activeSession !== undefined || fitness.startActiveSession !== undefined)) {
    const metaObj: ActiveSessionMeta | null = fitness.activeSession
      ? {
          routineId: fitness.activeSession.routineId,
          ...(fitness.activeSession.programId !== undefined ? { programId: fitness.activeSession.programId } : {}),
          startTime: fitness.activeSession.startTime,
        }
      : null;
    return {
      activeSession: metaObj,
      activeSessionMeta: metaObj,
      startActiveSession: fitness.startActiveSession ?? (() => {}),
      reconcileLoadedDraft: () => {},
      clearActiveSession: fitness.clearActiveSession ?? (() => {}),
      flushActiveSession: () => {},
      persistenceError: null,
    };
  }

  return {
    activeSession: null,
    activeSessionMeta: null,
    startActiveSession: () => {},
    reconcileLoadedDraft: () => {},
    clearActiveSession: () => {},
    flushActiveSession: () => {},
    persistenceError: null,
  };
};

export const useActiveSessionContext = (): ActiveSessionContextType => {
  const context = useContext(ActiveSessionContext);
  const rawFallbackFitness = useContext(fallbackFitnessContextRef ?? DummyFallbackContext);
  const fallbackFitness = fallbackFitnessContextRef ? rawFallbackFitness : null;
  const [localFallbackSession, setLocalFallbackSession] = useState<ActiveSessionDraft | null>(
    () => fallbackFitness?.activeSession ?? null
  );
  const localFallbackSessionRef = useRef(localFallbackSession);
  localFallbackSessionRef.current = localFallbackSession;

  const fallbackStartActiveSession = useCallback((input: StartActiveSessionInput) => {
    fallbackFitness?.startActiveSession?.(input);
    setLocalFallbackSession({
      draftSchemaVersion: 2,
      routineId: input.routineId,
      programId: input.programId,
      sessionSets: input.sessionSets,
      routineSnapshot: input.routineSnapshot,
      exerciseSnapshots: input.exerciseSnapshots,
      exerciseSubstitutions: input.exerciseSubstitutions,
      startTime: input.startTime || Date.now(),
    });
  }, [fallbackFitness]);

  const fallbackUpdateActiveSessionSets = useCallback(
    (updater: Record<string, SetLog[]> | ((prev: Record<string, SetLog[]>) => Record<string, SetLog[]>)) => {
      const prevSets = localFallbackSessionRef.current?.sessionSets || fallbackFitness?.activeSession?.sessionSets || {};
      const nextSets = typeof updater === 'function' ? updater(prevSets) : updater;
      fallbackFitness?.updateActiveSessionSets?.(nextSets);
      setLocalFallbackSession((prev) =>
        prev
          ? { ...prev, sessionSets: nextSets }
          : {
              draftSchemaVersion: 2,
              routineId: '',
              startTime: Date.now(),
              sessionSets: nextSets,
              routineSnapshot: { name: 'Session', type: 'custom' },
              exerciseSnapshots: {},
            }
      );
    },
    [fallbackFitness]
  );

  const fallbackClearActiveSession = useCallback(() => {
    fallbackFitness?.clearActiveSession?.();
    setLocalFallbackSession(null);
  }, [fallbackFitness]);

  if (context) return context;

  if (fallbackFitness) {
    const currentSession = localFallbackSession ?? fallbackFitness.activeSession ?? null;
    const metaObj: ActiveSessionMeta | null = currentSession
      ? {
          routineId: currentSession.routineId,
          ...(currentSession.programId !== undefined ? { programId: currentSession.programId } : {}),
          startTime: currentSession.startTime,
        }
      : null;

    return {
      activeSession: currentSession,
      activeSessionMeta: metaObj,
      startActiveSession: fallbackStartActiveSession,
      updateActiveSessionSets: fallbackUpdateActiveSessionSets,
      substituteExerciseInSession: () => ({ success: true }),
      reconcileLoadedDraft: () => {},
      clearActiveSession: fallbackClearActiveSession,
      flushActiveSession: () => {},
    };
  }

  return {
    activeSession: null,
    activeSessionMeta: null,
    startActiveSession: () => {},
    updateActiveSessionSets: () => {},
    substituteExerciseInSession: () => {},
    reconcileLoadedDraft: () => {},
    clearActiveSession: () => {},
    flushActiveSession: () => {},
  };
};
