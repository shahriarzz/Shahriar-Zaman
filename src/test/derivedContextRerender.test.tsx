// @vitest-environment jsdom
import React, { Profiler, act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FitnessContext, FitnessContextType } from '../context/FitnessContext';
import { FitnessDerivedProvider, useWeightSummary } from '../context/FitnessDerivedContext';
import { ActiveSessionProvider, useActiveSessionContext } from '../context/ActiveSessionContext';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { useDashboardData } from '../hooks/useDashboardData';
import { INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { makeTestAppState, makeTestRoutine, makeTestRoutineExercise, makeTestSessionLog } from './testFixtures';
import { SessionLog } from '../types/fitness';

interface ProfilerRecord {
  id: string;
  phase: string;
  actualDuration: number;
}

const ActiveSessionTrigger = React.memo(function ActiveSessionTrigger({
  onBind,
}: {
  onBind: (api: ReturnType<typeof useActiveSessionContext>) => void;
}) {
  const api = useActiveSessionContext();
  React.useEffect(() => {
    onBind(api);
  });
  return null;
});

function createMockFitnessContext(overrides: Partial<FitnessContextType> = {}): FitnessContextType {
  const routine = makeTestRoutine({
    id: 'rt_1',
    name: 'Push A',
    type: 'push',
    exerciseAssignments: [
      makeTestRoutineExercise({
        id: 'assign_1',
        exerciseDefinitionId: 'bench-press',
        prescribedSets: 3,
        prescribedReps: '8-10',
      }),
    ],
  });
  const baseLog = makeTestSessionLog({
    id: 'log_1',
    routineId: 'rt_1',
    date: '2026-12-20',
    complete: true,
    durationMinutes: 45,
    sets: {
      assign_1: [{ id: 's1', weight: '80', reps: '8', done: true }],
    },
  });

  return {
    user: null,
    loading: false,
    syncStatus: 'idle',
    syncError: null,
    authError: null,
    login: vi.fn(),
    logout: vi.fn(),
    retrySync: vi.fn(),
    accountResetStatus: 'idle',
    accountResetError: null,
    retryAccountReset: vi.fn(),
    exerciseDefinitions: INITIAL_EXERCISE_DEFINITIONS,
    programs: [],
    routines: [routine],
    activeProgram: null,
    logs: { [baseLog.id]: baseLog },
    appState: makeTestAppState({ weightLog: { '2026-12-20': 78.5 } }),
    migrationWarnings: [],
    dismissMigrationWarnings: vi.fn(),
    databaseLifecycleState: 'ready',
    retryStorageCommit: vi.fn(),
    addExerciseDefinition: vi.fn(),
    updateExerciseDefinition: vi.fn(),
    archiveExerciseDefinition: vi.fn(),
    unarchiveExerciseDefinition: vi.fn(),
    permanentlyDeleteUnusedExerciseDefinition: vi.fn(),
    createProgram: vi.fn(),
    updateProgram: vi.fn(),
    duplicateProgram: vi.fn(),
    archiveProgram: vi.fn(),
    restoreProgram: vi.fn(),
    setActiveProgram: vi.fn(),
    updateProgramSchedule: vi.fn(),
    createRoutine: vi.fn(),
    setRoutines: vi.fn(),
    updateRoutine: vi.fn(),
    duplicateRoutine: vi.fn(),
    archiveRoutine: vi.fn(),
    restoreRoutine: vi.fn(),
    reorderRoutines: vi.fn(),
    assignExerciseToRoutine: vi.fn(),
    removeExerciseFromRoutine: vi.fn(),
    reorderRoutineExercises: vi.fn(),
    updateRoutineExercise: vi.fn(),
    groupRoutineExercisesSuperset: vi.fn(),
    ungroupRoutineExerciseSuperset: vi.fn(),
    updateUserPreferences: vi.fn(),
    resetDefaultProgramsAndRoutines: vi.fn(),
    logBodyWeight: vi.fn(),
    deleteBodyWeight: vi.fn(),
    addLog: vi.fn(),
    deleteLog: vi.fn(),
    autoBackups: [],
    createManualBackup: vi.fn(),
    restoreBackup: vi.fn(),
    deleteBackup: vi.fn(),
    importBackupPreview: vi.fn(),
    applyImportedBackup: vi.fn(),
    ...overrides,
  } as unknown as FitnessContextType;
}

describe('DerivedContext Rerender Isolation Profiler', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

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
  });

  it('measures render counts and durations across bodyweight, active set, completed session, and routine metadata updates', () => {
    const records: ProfilerRecord[] = [];
    const onRender: React.ProfilerOnRenderCallback = (id, phase, actualDuration) => {
      records.push({ id, phase, actualDuration });
    };

    const counts = { derived: 0, dashboard: 0, weightOnly: 0 };
    const CountingDerivedConsumer = React.memo(function CountingDerivedConsumer() {
      counts.derived += 1;
      const { sessionCount, totalVolume } = useFitnessDerivedData();
      return <div data-testid="derived-consumer">{sessionCount}:{totalVolume}</div>;
    });
    const CountingWeightOnlyConsumer = React.memo(function CountingWeightOnlyConsumer() {
      counts.weightOnly += 1;
      const weightSummary = useWeightSummary();
      return <div data-testid="weight-only-consumer">{weightSummary.currentWeight}</div>;
    });
    const CountingDashboardConsumer = React.memo(function CountingDashboardConsumer() {
      counts.dashboard += 1;
      const { weightSummary, stats } = useDashboardData();
      return (
        <div data-testid="dashboard-consumer">
          {weightSummary.currentWeight}:{stats.totalWeight}
        </div>
      );
    });

    const baseCtx = createMockFitnessContext();
    let setCtxExternal: ((next: FitnessContextType) => void) | null = null;
    let sessionApi: ReturnType<typeof useActiveSessionContext> | null = null;

    const Host: React.FC = () => {
      const [ctx, setCtx] = React.useState<FitnessContextType>(baseCtx);
      setCtxExternal = setCtx;
      return (
        <FitnessContext.Provider value={ctx}>
          <ActiveSessionProvider>
            <ActiveSessionTrigger onBind={(api) => { sessionApi = api; }} />
            <FitnessDerivedProvider>
              <Profiler id="derived-only" onRender={onRender}>
                <CountingDerivedConsumer />
              </Profiler>
              <Profiler id="weight-only" onRender={onRender}>
                <CountingWeightOnlyConsumer />
              </Profiler>
              <Profiler id="dashboard-weight" onRender={onRender}>
                <CountingDashboardConsumer />
              </Profiler>
            </FitnessDerivedProvider>
          </ActiveSessionProvider>
        </FitnessContext.Provider>
      );
    };

    const summarize = (
      label: string,
      startIdx: number,
      prevD: number,
      prevW: number,
      prevWO: number
    ) => {
      const slice = records.slice(startIdx);
      const dMs = slice.filter((r) => r.id === 'derived-only').reduce((a, b) => a + b.actualDuration, 0);
      const wMs = slice.filter((r) => r.id === 'dashboard-weight').reduce((a, b) => a + b.actualDuration, 0);
      const woMs = slice.filter((r) => r.id === 'weight-only').reduce((a, b) => a + b.actualDuration, 0);
      const derivedCount = counts.derived - prevD;
      const dashCount = counts.dashboard - prevW;
      const weightOnlyCount = counts.weightOnly - prevWO;
      console.log(
        `[PROFILER] ${label}: derived-only renders=${derivedCount} (${dMs.toFixed(2)}ms), weight-only renders=${weightOnlyCount} (${woMs.toFixed(2)}ms), dashboard-weight renders=${dashCount} (${wMs.toFixed(2)}ms)`
      );
      return { derivedCount, dashCount, weightOnlyCount, dMs, wMs, woMs };
    };

    root = createRoot(container);
    act(() => {
      root!.render(<Host />);
    });
    summarize('mount', 0, 0, 0, 0);

    // 1. Bodyweight-only update
    let mark = records.length;
    let prevD = counts.derived;
    let prevW = counts.dashboard;
    let prevWO = counts.weightOnly;
    const bwCtx = {
      ...baseCtx,
      appState: {
        ...baseCtx.appState,
        weightLog: { ...baseCtx.appState.weightLog, '2026-12-21': 78.9 },
      },
    };
    act(() => {
      setCtxExternal?.(bwCtx);
    });
    const bwStats = summarize('bodyweight-only', mark, prevD, prevW, prevWO);

    // 2. Single set update during active session
    act(() => {
      sessionApi?.startActiveSession({
        routineId: baseCtx.routines[0].id,
        routineSnapshot: { name: baseCtx.routines[0].name, type: baseCtx.routines[0].type },
        routineSnapshotAtStart: baseCtx.routines[0],
        sessionSets: { assign_1: [{ id: 's1', weight: '80', reps: '8', done: false }] },
        exerciseSnapshots: {},
      });
    });
    mark = records.length;
    prevD = counts.derived;
    prevW = counts.dashboard;
    prevWO = counts.weightOnly;
    act(() => {
      sessionApi?.updateActiveSessionSets((prev) => {
        const firstKey = Object.keys(prev)[0];
        if (!firstKey) return prev;
        return {
          ...prev,
          [firstKey]: prev[firstKey].map((s, idx) => (idx === 0 ? { ...s, weight: '82.5' } : s)),
        };
      });
    });
    const setStats = summarize('single-set-update', mark, prevD, prevW, prevWO);

    // 3. New completed session
    mark = records.length;
    prevD = counts.derived;
    prevW = counts.dashboard;
    prevWO = counts.weightOnly;
    const newLog: SessionLog = makeTestSessionLog({
      id: 'log_2',
      routineId: 'rt_1',
      date: '2026-12-21',
      complete: true,
      durationMinutes: 50,
      sets: {
        assign_1: [{ id: 's2', weight: '85', reps: '8', done: true }],
      },
    });
    act(() => {
      setCtxExternal?.({ ...bwCtx, logs: { ...bwCtx.logs, [newLog.id]: newLog } });
    });
    const sessionStats = summarize('new-completed-session', mark, prevD, prevW, prevWO);

    // 4. Routine metadata update
    mark = records.length;
    prevD = counts.derived;
    prevW = counts.dashboard;
    prevWO = counts.weightOnly;
    act(() => {
      setCtxExternal?.({
        ...bwCtx,
        logs: { ...bwCtx.logs, [newLog.id]: newLog },
        routines: [{ ...bwCtx.routines[0], name: 'Push A Updated' }],
      });
    });
    const routineStats = summarize('routine-metadata-update', mark, prevD, prevW, prevWO);

    // Derived-only stays isolated from bodyweight & active set updates
    expect(bwStats.derivedCount).toBe(0);
    expect(setStats.derivedCount).toBe(0);
    expect(sessionStats.derivedCount).toBeGreaterThanOrEqual(1);
    expect(routineStats.derivedCount).toBeGreaterThanOrEqual(1);

    // Weight-only consumer updates on bodyweight, NEVER on active sets / session logs / routine metadata
    expect(bwStats.weightOnlyCount).toBeGreaterThanOrEqual(1);
    expect(setStats.weightOnlyCount).toBe(0);
    expect(sessionStats.weightOnlyCount).toBe(0);
    expect(routineStats.weightOnlyCount).toBe(0);

    // Full dashboard consumer updates on bodyweight
    expect(bwStats.dashCount).toBeGreaterThanOrEqual(1);
  });
});
