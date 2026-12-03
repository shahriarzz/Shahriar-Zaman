// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HistoryView } from '../components/HistoryView';
import { Calendar } from '../components/Calendar';
import { ConfirmProvider } from '../context/ConfirmContext';
import { FitnessContext, FitnessContextType } from '../context/FitnessContext';
import { FitnessDerivedProvider } from '../context/FitnessDerivedContext';
import { INITIAL_WORKOUTS, INITIAL_EXERCISE_DEFINITIONS } from '../types/initialData';
import { SessionLog } from '../types/fitness';
import { HistoryTabState } from '../types/tabViewState';
import { parseDeepLinkUrl } from '../utils/deepLinking';

vi.mock('../utils/haptics', () => ({
  haptics: {
    light: vi.fn(),
    medium: vi.fn(),
    selection: vi.fn(),
    selectionChanged: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    destructive: vi.fn(),
    vibrate: vi.fn(),
  },
}));

vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) => (
      <div data-testid="recharts-responsive-mock" style={{ width: 320, height: 240 }}>
        {React.cloneElement(children, { width: 320, height: 240 } as any)}
      </div>
    ),
  };
});

function createMockFitnessContext(overrides: Partial<FitnessContextType> = {}): FitnessContextType {
  return {
    user: null,
    loading: false,
    syncStatus: 'idle',
    syncError: null,
    login: vi.fn(),
    logout: vi.fn(),
    retrySync: vi.fn(),
    accountResetStatus: 'idle',
    accountResetError: null,
    retryAccountReset: vi.fn().mockResolvedValue({ success: true }),
    exerciseDefinitions: INITIAL_EXERCISE_DEFINITIONS,
    workouts: INITIAL_WORKOUTS,
    logs: {},
    appState: { cycleStart: '2026-10-01' },
    databaseLifecycleState: { phase: 'ready' },
    retryStorageCommit: vi.fn().mockReturnValue({ success: true }),
    addExerciseDefinition: vi.fn(),
    updateExerciseDefinition: vi.fn(),
    deleteExerciseDefinition: vi.fn(),
    setWorkouts: vi.fn(),
    assignExerciseToWorkout: vi.fn(),
    removeExerciseFromWorkout: vi.fn(),
    updateWorkoutExerciseProgramming: vi.fn(),
    deleteWorkout: vi.fn(),
    addLog: vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false }),
    deleteLog: vi.fn(),
    resetLogs: vi.fn(),
    updateCycleStart: vi.fn().mockResolvedValue(undefined),
    commitFitnessSnapshot: vi.fn(),
    activeSession: null,
    startActiveSession: vi.fn(),
    updateActiveSessionSets: vi.fn(),
    clearActiveSession: vi.fn(),
    logBodyWeight: vi.fn(),
    deleteBodyWeight: vi.fn(),
    pushAutoBackup: vi.fn().mockResolvedValue({ success: true }),
    getAutoBackups: vi.fn().mockReturnValue([]),
    clearAutoBackups: vi.fn().mockResolvedValue({ success: true }),
    restoreAutoBackup: vi.fn().mockResolvedValue({ success: true, message: '', restoreStatus: 'restored_locally' }),
    createManualBackup: vi.fn().mockResolvedValue({ success: true, message: '' }),
    exportBackup: vi.fn().mockReturnValue('{}'),
    importBackup: vi.fn().mockResolvedValue({ success: true, message: '', restoreStatus: 'restored_locally' }),
    retryPendingCloudSync: vi.fn().mockResolvedValue({ success: true, message: '', restoreStatus: 'fully_synced' }),
    isBackupsLoading: false,
    hasPendingCloudSync: false,
    pendingCloudSyncError: null,
    ...overrides,
  };
}

describe('History Tab Redesign & Exercise Progression — UI & Cross-Tab Regression', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 9, 15, 10, 0, 0));
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const sampleLogs: Record<string, SessionLog> = {
    'log-1': {
      id: 'log-1',
      workoutId: 'push-a',
      date: '2026-10-05',
      complete: true,
      durationMinutes: 45,
      sets: {
        e1: [{ id: 's1', weight: '90', reps: '5', done: true }],
        e4: [
          { id: 's2', weight: '40', reps: '10', done: false },
          { id: 's3', weight: '40', reps: '10', done: false },
        ],
      },
    },
    'log-2': {
      id: 'log-2',
      workoutId: 'pull-a',
      date: '2026-10-08',
      complete: true,
      durationMinutes: 50,
      sets: {
        e37: [{ id: 's4', weight: '', reps: '12', done: true }],
      },
    },
    'log-3-partial': {
      id: 'log-3-partial',
      workoutId: 'push-a',
      date: '2026-10-12',
      complete: false,
      durationMinutes: 20,
      sets: {
        e1: [
          { id: 's5', weight: '100', reps: '5', done: true },
          { id: 's6', weight: '100', reps: '5', done: false },
        ],
      },
    },
    'log-4': {
      id: 'log-4',
      workoutId: 'push-a',
      date: '2026-10-14',
      complete: true,
      durationMinutes: 55,
      sets: {
        e1: [{ id: 's7', weight: '105', reps: '5', done: true }],
      },
    },
  };

  function renderHistory(props: Partial<React.ComponentProps<typeof HistoryView>> = {}, ctxOverrides: Partial<FitnessContextType> = {}) {
    const ctx = createMockFitnessContext({
      logs: sampleLogs,
      ...ctxOverrides,
    });
    act(() => {
      root.render(
        <FitnessContext.Provider value={ctx}>
          <FitnessDerivedProvider>
            <ConfirmProvider>
              <HistoryView {...props} />
            </ConfirmProvider>
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    });
    return ctx;
  }

  it('defaults to Sessions view, collapses session archive to 2 newest entries, expands with View All, and shows all matches when searching', () => {
    renderHistory();

    // Lifetime summary renders canonical totals
    const summary = container.querySelector('[data-testid="history-lifetime-summary"]');
    expect(summary).toBeTruthy();
    expect(summary?.textContent).toContain('Completed Sessions');
    expect(summary?.textContent).toContain('3');
    expect(summary?.textContent).toContain('2026-10-14');

    // Only top 2 newest sessions displayed initially (log-4 and log-3-partial)
    expect(container.querySelectorAll('[data-history-log-id]')).toHaveLength(2);
    expect(container.querySelector('[data-history-log-id="log-4"]')).toBeTruthy();
    const partialCard = container.querySelector('[data-history-log-id="log-3-partial"]')!;
    expect(partialCard).toBeTruthy();
    expect(partialCard.textContent).toContain('PARTIAL');
    expect(partialCard.textContent).toContain('Vol (Partial)');

    // Expand all 4 sessions
    const viewAllBtn = container.querySelector('[data-testid="history-view-all-sessions"]') as HTMLButtonElement;
    expect(viewAllBtn).toBeTruthy();
    expect(viewAllBtn.textContent).toContain('View All (4)');
    act(() => {
      viewAllBtn.click();
    });
    expect(container.querySelectorAll('[data-history-log-id]')).toHaveLength(4);

    // Search shows matching older records automatically even when collapsed
    const showRecentBtn = container.querySelector('[data-testid="history-view-all-sessions"]') as HTMLButtonElement;
    act(() => {
      showRecentBtn.click();
    });
    expect(container.querySelectorAll('[data-history-log-id]')).toHaveLength(2);

    const searchInput = container.querySelector('input[aria-label="Search workout sessions"]') as HTMLInputElement;
    expect(searchInput).toBeTruthy();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(searchInput, '2026-10-08');
      searchInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(container.querySelectorAll('[data-history-log-id]')).toHaveLength(1);
    expect(container.querySelector('[data-history-log-id="log-2"]')).toBeTruthy();
  });

  it('shows session-only set details including zero-completed-set exercises and Unfinished sets without mounting lifetime charts inside Sessions', () => {
    renderHistory({ initialTarget: { date: '2026-10-05', logId: 'log-1' } });

    const log1Card = container.querySelector('[data-history-log-id="log-1"]')!;
    expect(log1Card).toBeTruthy();

    // e4 has 0/2 completed sets and must STILL be visible
    const e4Block = log1Card.querySelector('[data-history-ex-key="2026-10-05_e4"]')!;
    expect(e4Block).toBeTruthy();
    expect(e4Block.textContent).toContain('0/2 sets completed');

    const e4Btn = e4Block.querySelector('button') as HTMLButtonElement;
    act(() => {
      e4Btn.click();
    });
    expect(e4Block.textContent).toContain('Unfinished');
    expect(e4Block.textContent).toContain('40kg × 10 reps');

    // No lifetime progression chart or all-time timeline inside Sessions
    expect(container.querySelector('[data-testid="exercise-all-time-history"]')).toBeNull();
    expect(container.querySelector('.recharts-line-curve')).toBeNull();
  });

  it('preserves independent Sessions and Exercises search, filters, sorting, and navigates seamlessly from Exercise Detail timeline back to exact Sessions record', async () => {
    const savedStates: HistoryTabState[] = [];
    renderHistory({
      onSaveState: (state) => savedStates.push(state),
    });

    // Type a Sessions search query
    const sessionSearch = container.querySelector('input[aria-label="Search workout sessions"]') as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(sessionSearch, 'Bench');
      sessionSearch.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Switch to Exercises view
    const exercisesTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exercisesTab.click();
    });

    const exSearch = container.querySelector('input[aria-label="Search completed exercises"]') as HTMLInputElement;
    expect(exSearch).toBeTruthy();
    expect(exSearch.value).toBe('');

    // Filter by Muscle Group = Back and sort A-Z
    const muscleSelect = container.querySelector('select[aria-label="Filter by muscle group"]') as HTMLSelectElement;
    act(() => {
      muscleSelect.value = 'Back';
      muscleSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    const azSortBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'A–Z'
    ) as HTMLButtonElement;
    act(() => {
      azSortBtn.click();
    });

    const latestSaved = savedStates[savedStates.length - 1];
    expect(latestSaved.activeView).toBe('exercises');
    expect(latestSaved.search).toBe('Bench');
    expect(latestSaved.muscleFilter).toBe('Back');
    expect(latestSaved.exerciseSort).toBe('az');

    // Open bodyweight Pull-Up detail -> cleanly displays Best Recorded Set without fake PR or kg e1RM
    const pullupRow = container.querySelector('[data-history-exercise-item="e37"]') as HTMLButtonElement;
    expect(pullupRow).toBeTruthy();
    await act(async () => {
      pullupRow.click();
      await import('../components/HistoryProgressionChart');
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Best Recorded Set');
    expect(container.textContent).not.toContain('Weight PR');
    expect(container.textContent).not.toContain('Estimated 1RM PR');

    // Back button preserves active filters & sort
    const backBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Back to Exercises')
    ) as HTMLButtonElement;
    act(() => {
      backBtn.click();
    });
    expect((container.querySelector('select[aria-label="Filter by muscle group"]') as HTMLSelectElement).value).toBe('Back');

    // Clear filters, open Bench Press (e1), click older 2026-10-05 timeline row -> jumps straight to Sessions with log-1 & e1 expanded!
    const clearBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clear All Filters')
    ) as HTMLButtonElement;
    act(() => {
      clearBtn.click();
    });

    const benchRow = container.querySelector('[data-history-exercise-item="e1"]') as HTMLButtonElement;
    await act(async () => {
      benchRow.click();
      await import('../components/HistoryProgressionChart');
      await Promise.resolve();
    });

    const timeline = container.querySelector('[data-testid="exercise-all-time-history"]')!;
    const oldSessionRow = Array.from(timeline.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('2026-10-05')
    ) as HTMLButtonElement;
    expect(oldSessionRow).toBeTruthy();

    act(() => {
      oldSessionRow.click();
    });

    // Now in Sessions with search cleared, log-1 visible (even though older than top 2!), and e1 expanded
    const jumpedCard = container.querySelector('[data-history-log-id="log-1"]');
    expect(jumpedCard).toBeTruthy();
    const jumpedExBtn = jumpedCard!.querySelector('[data-history-ex-key="2026-10-05_e1"] button');
    expect(jumpedExBtn?.getAttribute('aria-expanded')).toBe('true');
  });

  it('opens Exercises detail directly for exercise-only initialTarget and parses ?view= deep links cleanly', async () => {
    renderHistory({ initialTarget: { exerciseDefinitionId: 'e1' } });
    await act(async () => {
      await import('../components/HistoryProgressionChart');
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Back to Exercises');
    expect(container.textContent).toContain('Progression Chart');

    expect(parseDeepLinkUrl('https://gainlog.app/history?view=exercises&exerciseDefinitionId=e1')).toEqual({
      tab: 'history',
      target: {
        view: 'exercises',
        exerciseDefinitionId: 'e1',
      },
    });
    expect(parseDeepLinkUrl('com.gainlog.app://history?view=sessions&date=2026-10-08')).toEqual({
      tab: 'history',
      target: {
        view: 'sessions',
        date: '2026-10-08',
      },
    });
  });

  it('Calendar View Full Log In History emits both date and exact logId', () => {
    const onNavigateToHistory = vi.fn();
    const ctx = createMockFitnessContext({
      logs: {
        'cal-log-1': {
          id: 'cal-log-1',
          workoutId: 'push-a',
          date: '2026-10-14',
          complete: true,
          durationMinutes: 45,
          sets: { e1: [{ id: 's1', weight: '100', reps: '5', done: true }] },
        },
      },
    });

    act(() => {
      root.render(
        <FitnessContext.Provider value={ctx}>
          <FitnessDerivedProvider>
            <Calendar onNavigateToHistory={onNavigateToHistory} />
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    });

    const dayBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.getAttribute('aria-label')?.includes('October 14, 2026')
    ) as HTMLButtonElement;
    expect(dayBtn).toBeTruthy();
    act(() => {
      dayBtn.click();
    });

    const jumpBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('View Full Log In History')
    ) as HTMLButtonElement;
    expect(jumpBtn).toBeTruthy();
    act(() => {
      jumpBtn.click();
    });

    expect(onNavigateToHistory).toHaveBeenCalledWith({
      date: '2026-10-14',
      logId: 'cal-log-1',
    });
  });

  it('retains initialTarget across delayed cold-start loading and expands/scrolls once matching log arrives', async () => {
    const onClearInitialDate = vi.fn();
    const scrollToSpy = vi.fn();
    Object.defineProperty(window, 'scrollTo', { value: scrollToSpy, writable: true });
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      cb(0);
      return 1;
    });

    const target = { date: '2026-10-05', logId: 'log-1', exerciseDefinitionId: 'e1' };

    // Initial mount while loading / empty logs
    renderHistory(
      { initialTarget: target, onClearInitialDate },
      { logs: {}, loading: true }
    );
    expect(onClearInitialDate).not.toHaveBeenCalled();

    // Still waiting when logs arrive without the target yet
    renderHistory(
      { initialTarget: target, onClearInitialDate },
      { logs: { 'log-4': sampleLogs['log-4'] }, loading: false }
    );
    expect(onClearInitialDate).not.toHaveBeenCalled();
    expect(container.querySelector('[data-history-log-id="log-4"] button[aria-expanded="true"]')).toBeNull();

    // Delayed data arrives with log-1 -> target resolves, expands exact session + exercise, scrolls, and clears
    renderHistory(
      { initialTarget: target, onClearInitialDate },
      { logs: sampleLogs, loading: false }
    );
    expect(onClearInitialDate).toHaveBeenCalledTimes(1);

    const log1Card = container.querySelector('[data-history-log-id="log-1"]')!;
    expect(log1Card).toBeTruthy();
    const sessionToggle = log1Card.querySelector('button[aria-expanded]')!;
    expect(sessionToggle.getAttribute('aria-expanded')).toBe('true');
    const exBtn = log1Card.querySelector('[data-history-ex-key="2026-10-05_e1"] button')!;
    expect(exBtn.getAttribute('aria-expanded')).toBe('true');
    expect(scrollToSpy).toHaveBeenCalled();
  });

  it('enforces strict logId identity across multiple same-date sessions and refuses arbitrary date fallback', async () => {
    const sameDateLogs: Record<string, SessionLog> = {
      'log-am': {
        id: 'log-am',
        workoutId: 'push-a',
        date: '2026-10-10',
        complete: true,
        durationMinutes: 40,
        sets: { e1: [{ id: 's-am', weight: '95', reps: '5', done: true }] },
      },
      'log-pm': {
        id: 'log-pm',
        workoutId: 'push-a',
        date: '2026-10-10',
        complete: true,
        durationMinutes: 45,
        sets: { e1: [{ id: 's-pm', weight: '105', reps: '5', done: true }] },
      },
    };

    // 1. Specific missing logId must NOT fall back to log-am/log-pm on 2026-10-10
    const onClearMissing = vi.fn();
    renderHistory(
      { initialTarget: { date: '2026-10-10', logId: 'nonexistent-log' }, onClearInitialDate: onClearMissing },
      { logs: sameDateLogs }
    );
    expect(onClearMissing).not.toHaveBeenCalled();
    expect(container.querySelectorAll('button[aria-expanded="true"]')).toHaveLength(0);

    // 2. Date-only target on ambiguous multi-session date filters to date without picking an arbitrary session
    renderHistory(
      { initialTarget: { date: '2026-10-10' } },
      { logs: sameDateLogs }
    );
    expect(container.querySelectorAll('[data-history-log-id]')).toHaveLength(2);
    expect(container.querySelectorAll('button[aria-expanded="true"]')).toHaveLength(0);

    // 3. Exercise Detail timeline jump from same-date morning session opens log-am strictly (not log-pm!)
    renderHistory({}, { logs: sameDateLogs });
    const exercisesTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exercisesTab.click();
    });

    const e1Row = container.querySelector('[data-history-exercise-item="e1"]') as HTMLButtonElement;
    await act(async () => {
      e1Row.click();
      await import('../components/HistoryProgressionChart');
      await Promise.resolve();
    });

    const timeline = container.querySelector('[data-testid="exercise-all-time-history"]')!;
    const rows = Array.from(timeline.querySelectorAll('button'));
    expect(rows).toHaveLength(2);
    // Rows are newest-first -> log-pm (105kg) then log-am (95kg)
    const amRow = rows.find((b) => b.textContent?.includes('95kg'))!;
    expect(amRow).toBeTruthy();

    act(() => {
      amRow.click();
    });

    const amCard = container.querySelector('[data-history-log-id="log-am"]')!;
    const pmCard = container.querySelector('[data-history-log-id="log-pm"]')!;
    expect(amCard.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded')).toBe('true');
    expect(amCard.querySelector('[data-history-ex-key="2026-10-10_e1"] button')?.getAttribute('aria-expanded')).toBe('true');
    expect(pmCard.querySelector('button[aria-expanded]')?.getAttribute('aria-expanded')).toBe('false');
  });

  it('derives Exercise Detail Last trained date & session count strictly from eligible non-future rows', async () => {
    const logsWithFutureAndIncomplete: Record<string, SessionLog> = {
      'old-ok': {
        id: 'old-ok',
        workoutId: 'push-a',
        date: '2026-10-08',
        complete: true,
        durationMinutes: 45,
        sets: { e1: [{ id: 's1', weight: '90', reps: '5', done: true }] },
      },
      'partial-later': {
        id: 'partial-later',
        workoutId: 'push-a',
        date: '2026-10-12',
        complete: false,
        durationMinutes: 20,
        sets: { e1: [{ id: 's2', weight: '100', reps: '5', done: true }] },
      },
      'future-completed': {
        id: 'future-completed',
        workoutId: 'push-a',
        date: '2026-10-28',
        complete: true,
        durationMinutes: 45,
        sets: { e1: [{ id: 's3', weight: '200', reps: '5', done: true }] },
      },
    };

    renderHistory({ initialTarget: { exerciseDefinitionId: 'e1' } }, { logs: logsWithFutureAndIncomplete });
    await act(async () => {
      await import('../components/HistoryProgressionChart');
      await Promise.resolve();
    });

    expect(container.textContent).toContain('1 completed session');
    expect(container.textContent).toContain('Last trained 2026-10-08');
    expect(container.textContent).not.toContain('2026-10-28');
    expect(container.textContent).not.toContain('2026-10-12');
  });

  it('recovers stale selectedExerciseId cleanly, ensures incoming targets override stale saved state without clobbering, and Clear All Filters resets all filter & sort controls', async () => {
    // 1. Stale selectedExerciseId in savedState recovers to Exercise Browser
    renderHistory({
      savedState: {
        search: '',
        expandedDate: null,
        selectedExKey: null,
        activeMonthTab: null,
        activeView: 'exercises',
        exerciseSearch: '',
        showMonthlyReports: false,
        showAllSessions: false,
        selectedExerciseId: 'deleted-nonexistent-ex',
        chartRange: '90d',
        chartMetric: null,
        muscleFilter: 'all',
        workoutTypeFilter: 'all',
        frequencyFilter: 'all',
        exerciseSort: 'recent',
      },
    });
    expect(container.querySelector('[data-testid="history-exercise-list"]')).toBeTruthy();
    expect(container.textContent).not.toContain('No Completed History Found');

    // 2. Incoming target overrides stale savedState & onSaveState never emits stale saved values over it
    const savedStates: HistoryTabState[] = [];
    renderHistory({
      savedState: {
        search: 'stale-search',
        expandedDate: 'log-4',
        selectedExKey: null,
        activeMonthTab: null,
        activeView: 'exercises',
        exerciseSearch: 'stale-ex-search',
        showMonthlyReports: false,
        showAllSessions: false,
        selectedExerciseId: 'e37',
        chartRange: '30d',
        chartMetric: 'totalReps',
        muscleFilter: 'Back',
        workoutTypeFilter: 'pull',
        frequencyFilter: '1to3',
        exerciseSort: 'az',
      },
      initialTarget: { date: '2026-10-05', logId: 'log-1', exerciseDefinitionId: 'e1' },
      onSaveState: (state) => savedStates.push(state),
    });

    // Never emitted stale pre-target state with activeView='exercises' & search='stale-search'
    expect(savedStates.some((s) => s.activeView === 'exercises' && s.search === 'stale-search')).toBe(false);
    expect(savedStates.length).toBeGreaterThan(0);
    const finalSaved = savedStates[savedStates.length - 1];
    expect(finalSaved.activeView).toBe('sessions');
    expect(finalSaved.expandedDate).toBe('log-1');
    expect(finalSaved.selectedExKey).toBe('log-1_e1');

    // 3. Clear All Filters resets search, muscle, workoutType, frequency, and sort
    const exercisesTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exercisesTab.click();
    });

    const freqSelect = container.querySelector('select[aria-label="Filter by 90-day frequency"]') as HTMLSelectElement;
    const typeSelect = container.querySelector('select[aria-label="Filter by workout type"]') as HTMLSelectElement;
    act(() => {
      freqSelect.value = '4plus';
      freqSelect.dispatchEvent(new Event('change', { bubbles: true }));
      typeSelect.value = 'pull';
      typeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(container.textContent).toContain('No Matching Exercises');

    const clearAllBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clear All Filters')
    ) as HTMLButtonElement;
    act(() => {
      clearAllBtn.click();
    });
    expect((container.querySelector('select[aria-label="Filter by muscle group"]') as HTMLSelectElement).value).toBe('all');
    expect((container.querySelector('select[aria-label="Filter by workout type"]') as HTMLSelectElement).value).toBe('all');
    expect((container.querySelector('select[aria-label="Filter by 90-day frequency"]') as HTMLSelectElement).value).toBe('all');
    expect((container.querySelector('input[aria-label="Search completed exercises"]') as HTMLInputElement).value).toBe('');
    expect(savedStates[savedStates.length - 1].exerciseSort).toBe('recent');
  });
});
