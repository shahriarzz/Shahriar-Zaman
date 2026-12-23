// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { useSessionCompletion } from '../components/session/useSessionCompletion';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import type { ActiveSessionDraft, ExerciseDefinition, Routine, SessionLog, SetLog, TrainingProgram } from '../types/fitness';
import {
  makeTestExercise,
  makeTestRoutine,
  makeTestRoutineExercise,
  makeTestAppState,
} from './testFixtures';

describe('useSessionCompletion lifecycle guarantees', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  const benchDef: ExerciseDefinition = makeTestExercise({
    id: 'ex_bench',
    name: 'Bench Press',
    target: 'Chest',
    primaryMuscles: ['chest'],
    equipment: ['barbell'],
    loadMode: 'external',
    trackingMode: 'weight_reps',
  });

  const routine: Routine = makeTestRoutine({
    id: 'rt_push',
    name: 'Push A',
    badge: 'PUSH A',
    type: 'push',
    exerciseAssignments: [
      makeTestRoutineExercise({
        id: 'assign_bench',
        exerciseDefinitionId: 'ex_bench',
        order: 0,
        prescribedSets: 1,
        prescribedReps: '5',
      }),
    ],
  });

  const program: TrainingProgram = {
    id: 'prog_1',
    name: 'Main Program',
    status: 'active',
    routineIds: ['rt_push'],
    schedule: {
      mode: 'rotation',
      anchorDate: '',
      cycleLength: 1,
      slots: [{ position: 1, kind: 'routine', routineId: 'rt_push' }],
    },
    createdAt: 1000,
    updatedAt: 1000,
  };

  const completedSets: Record<string, SetLog[]> = {
    assign_bench: [{ id: 's1', weight: '100', reps: '5', done: true }],
  };

  const makeDraft = (overrides: Partial<ActiveSessionDraft> = {}): ActiveSessionDraft => ({
    draftSchemaVersion: 2,
    routineId: routine.id,
    programId: program.id,
    startTime: 1700000000000,
    sessionSets: completedSets,
    routineSnapshot: { name: routine.name, type: routine.type, badge: routine.badge },
    exerciseSnapshots: {},
    ...overrides,
  });

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container.remove();
    vi.restoreAllMocks();
  });

  interface FlatMountOverrides {
    activeRoutine?: Routine | null;
    activeProgram?: TrainingProgram | null | undefined;
    activeSessionRef?: { current: ActiveSessionDraft | null };
    sessionSets?: Record<string, SetLog[]>;
    sessionSetsRef?: { current: Record<string, SetLog[]> };
    logs?: Record<string, SessionLog> | undefined;
    flushActiveSessionRef?: { current: ((opts?: { onlyIfPending?: boolean }) => void) | undefined };
    dispatchSessionLifecycle?: ReturnType<typeof vi.fn>;
    addLog?: ReturnType<typeof vi.fn>;
    updateProgramSchedule?: ReturnType<typeof vi.fn>;
    updateCycleStart?: ReturnType<typeof vi.fn>;
    clearActiveSession?: ReturnType<typeof vi.fn>;
    recordCompletionLogId?: ReturnType<typeof vi.fn>;
    cancelPendingFocus?: ReturnType<typeof vi.fn>;
    confirm?: ReturnType<typeof vi.fn>;
    onExit?: ReturnType<typeof vi.fn>;
  }

  function mountHook(overrides: FlatMountOverrides = {}) {
    let api!: ReturnType<typeof useSessionCompletion>;
    const defsMap = createExerciseDefinitionMap([benchDef]);
    const activeSessionRef = overrides.activeSessionRef ?? { current: makeDraft() };
    const sessionSetsRef = overrides.sessionSetsRef ?? { current: completedSets };
    const flushFn = vi.fn();
    const flushActiveSessionRef = overrides.flushActiveSessionRef ?? { current: flushFn };

    const defaults: Parameters<typeof useSessionCompletion>[0] = {
      context: {
        activeRoutine: overrides.activeRoutine ?? routine,
        activeProgram: overrides.activeProgram ?? program,
        activeSessionRef,
        sessionSets: overrides.sessionSets ?? completedSets,
        sessionSetsRef,
        defsMap,
        exerciseDefinitions: [benchDef],
        logs: overrides.logs ?? {},
        appState: makeTestAppState({ cycleStart: '' }),
        unitSystem: 'metric',
        unitLabel: 'kg',
        startTime: 1700000000000,
        isSubmitting: false,
        isFinishing: false,
        shouldReduceMotion: true,
      },
      persistence: {
        flushActiveSessionRef,
        getWeightPRForExercise: () => null,
        getE1RMPRForExercise: () => null,
        addLog: (overrides.addLog ?? vi.fn(async () => ({ success: true, localPersisted: true }))) as Parameters<typeof useSessionCompletion>[0]['persistence']['addLog'],
        updateProgramSchedule: (overrides.updateProgramSchedule ?? vi.fn(async () => {})) as Parameters<typeof useSessionCompletion>[0]['persistence']['updateProgramSchedule'],
        updateCycleStart: (overrides.updateCycleStart ?? vi.fn(async () => {})) as Parameters<typeof useSessionCompletion>[0]['persistence']['updateCycleStart'],
        clearActiveSession: (overrides.clearActiveSession ?? vi.fn(() => ({ success: true }))) as Parameters<typeof useSessionCompletion>[0]['persistence']['clearActiveSession'],
        recordCompletionLogId: (overrides.recordCompletionLogId ?? vi.fn()) as Parameters<typeof useSessionCompletion>[0]['persistence']['recordCompletionLogId'],
      },
      callbacks: {
        dispatchSessionLifecycle: (overrides.dispatchSessionLifecycle ?? vi.fn()) as Parameters<typeof useSessionCompletion>[0]['callbacks']['dispatchSessionLifecycle'],
        cancelPendingFocus: (overrides.cancelPendingFocus ?? vi.fn()) as Parameters<typeof useSessionCompletion>[0]['callbacks']['cancelPendingFocus'],
        confirm: (overrides.confirm ?? vi.fn(async () => true)) as Parameters<typeof useSessionCompletion>[0]['callbacks']['confirm'],
        onExit: (overrides.onExit ?? vi.fn()) as Parameters<typeof useSessionCompletion>[0]['callbacks']['onExit'],
      },
    };

    function Harness() {
      api = useSessionCompletion(defaults);
      return null;
    }

    root = createRoot(container);
    act(() => {
      root!.render(<Harness />);
    });

    return {
      getApi: () => api,
      defaults,
      flushFn,
    };
  }

  it('prevents double-tap and concurrent execution of executeFinishSession', async () => {
    let resolveAddLog!: (v: { success: boolean; localPersisted: boolean }) => void;
    const addLog = vi.fn(
      () => new Promise<{ success: boolean; localPersisted: boolean }>((r) => { resolveAddLog = r; })
    );

    const { getApi } = mountHook({ addLog });

    let p1!: Promise<void>;
    let p2!: Promise<void>;
    act(() => {
      p1 = getApi().executeFinishSession();
      p2 = getApi().executeFinishSession();
    });

    expect(addLog).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveAddLog({ success: true, localPersisted: true });
      await Promise.all([p1, p2]);
    });

    expect(addLog).toHaveBeenCalledTimes(1);
  });

  it('enforces exact lifecycle order: flush -> REQUEST_FINISH -> VALIDATION_PASSED -> recordCompletionLogId -> addLog -> schedule/cycle -> clearActiveSession -> COMMIT_SUCCEEDED', async () => {
    const order: string[] = [];
    const flushFn = vi.fn(() => { order.push('flushActiveSession'); });
    const dispatchSessionLifecycle = vi.fn((e: { type: string }) => { order.push(`dispatch:${e.type}`); });
    const recordCompletionLogId = vi.fn(() => { order.push('recordCompletionLogId'); });
    const addLog = vi.fn(async () => {
      order.push('addLog');
      return { success: true, localPersisted: true };
    });
    const updateProgramSchedule = vi.fn(async () => { order.push('updateProgramSchedule'); });
    const updateCycleStart = vi.fn(async () => { order.push('updateCycleStart'); });
    const clearActiveSession = vi.fn(() => {
      order.push('clearActiveSession');
      return { success: true };
    });

    const { getApi } = mountHook({
      flushActiveSessionRef: { current: flushFn },
      dispatchSessionLifecycle,
      recordCompletionLogId,
      addLog,
      updateProgramSchedule,
      updateCycleStart,
      clearActiveSession,
    });

    await act(async () => {
      await getApi().executeFinishSession();
    });

    expect(order).toEqual([
      'flushActiveSession',
      'dispatch:REQUEST_FINISH',
      'dispatch:VALIDATION_PASSED',
      'recordCompletionLogId',
      'addLog',
      'updateProgramSchedule',
      'updateCycleStart',
      'clearActiveSession',
      'dispatch:COMMIT_SUCCEEDED',
    ]);
  });

  it('preserves draft and dispatches COMMIT_FAILED when addLog fails', async () => {
    const dispatchSessionLifecycle = vi.fn();
    const clearActiveSession = vi.fn(() => ({ success: true }));
    const addLog = vi.fn(async () => ({ success: false, localPersisted: false, error: 'Disk full' }));

    const { getApi } = mountHook({
      dispatchSessionLifecycle,
      clearActiveSession,
      addLog,
    });

    await act(async () => {
      await getApi().executeFinishSession();
    });

    expect(clearActiveSession).not.toHaveBeenCalled();
    expect(dispatchSessionLifecycle).toHaveBeenCalledWith({
      type: 'COMMIT_FAILED',
      error: 'Disk full',
    });
    expect(getApi().finishedSummary).toBeNull();
  });

  it('reads latest sets from sessionSetsRef instead of stale closure sessionSets', async () => {
    const staleSets: Record<string, SetLog[]> = {
      assign_bench: [{ id: 's1', weight: '60', reps: '5', done: true }],
    };
    const latestSets: Record<string, SetLog[]> = {
      assign_bench: [{ id: 's1', weight: '120', reps: '5', done: true }],
    };
    const addLog = vi.fn(async (_id: string, _log: SessionLog) => ({
      success: true,
      localPersisted: true,
    }));

    const { getApi } = mountHook({
      sessionSets: staleSets,
      sessionSetsRef: { current: latestSets },
      addLog,
    });

    await act(async () => {
      await getApi().executeFinishSession();
    });

    expect(addLog).toHaveBeenCalledTimes(1);
    const savedLog = addLog.mock.calls[0][1];
    expect(savedLog.sets.assign_bench[0].weight).toBe('120');
    expect(getApi().finishedSummary?.totalVolume).toBe(600);
  });

  it('aborts cleanly on interrupted extreme-set confirmation without persisting or clearing draft', async () => {
    const extremeSets: Record<string, SetLog[]> = {
      assign_bench: [{ id: 's1', weight: '700', reps: '5', done: true }],
    };
    const addLog = vi.fn(async () => ({ success: true, localPersisted: true }));
    const clearActiveSession = vi.fn(() => ({ success: true }));
    const dispatchSessionLifecycle = vi.fn();
    const confirm = vi.fn(async () => false);

    const { getApi } = mountHook({
      sessionSets: extremeSets,
      sessionSetsRef: { current: extremeSets },
      addLog,
      clearActiveSession,
      dispatchSessionLifecycle,
      confirm,
    });

    await act(async () => {
      await getApi().executeFinishSession();
    });

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(addLog).not.toHaveBeenCalled();
    expect(clearActiveSession).not.toHaveBeenCalled();
    expect(dispatchSessionLifecycle).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'VALIDATION_FAILED' })
    );
  });

  it('pins completionLogId when clearActiveSession fails so retry does not duplicate addLog', async () => {
    const clearActiveSession = vi
      .fn()
      .mockReturnValueOnce({ success: false, error: 'Storage locked' })
      .mockReturnValueOnce({ success: true });
    const recordCompletionLogId = vi.fn();
    const addLog = vi.fn(async () => ({ success: true, localPersisted: true }));

    const { getApi } = mountHook({
      clearActiveSession,
      recordCompletionLogId,
      addLog,
    });

    await act(async () => {
      await getApi().executeFinishSession();
    });
    const firstLogId = recordCompletionLogId.mock.calls[0][0];

    await act(async () => {
      await getApi().executeFinishSession();
    });
    const secondLogId = recordCompletionLogId.mock.calls[1][0];

    expect(secondLogId).toBe(firstLogId);
    expect(clearActiveSession).toHaveBeenCalledTimes(2);
  });

  it('skips post-unmount state dispatches while allowing in-flight addLog persistence to finish', async () => {
    let resolveAddLog!: (v: { success: boolean; localPersisted: boolean }) => void;
    const addLog = vi.fn(
      () => new Promise<{ success: boolean; localPersisted: boolean }>((r) => { resolveAddLog = r; })
    );
    const dispatchSessionLifecycle = vi.fn();
    const clearActiveSession = vi.fn(() => ({ success: true }));

    const { getApi } = mountHook({
      addLog,
      dispatchSessionLifecycle,
      clearActiveSession,
    });

    let finishPromise!: Promise<void>;
    act(() => {
      finishPromise = getApi().executeFinishSession();
    });

    act(() => {
      root!.unmount();
      root = null;
    });

    await act(async () => {
      resolveAddLog({ success: true, localPersisted: true });
      await finishPromise;
    });

    expect(addLog).toHaveBeenCalledTimes(1);
    expect(clearActiveSession).toHaveBeenCalledTimes(1);
    expect(dispatchSessionLifecycle).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'COMMIT_SUCCEEDED' })
    );
  });
});
