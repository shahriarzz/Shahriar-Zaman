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

  function getFilterTrigger(ariaLabel: string): HTMLButtonElement {
    const trigger = container.querySelector(`button[aria-label="${ariaLabel}"]`) as HTMLButtonElement | null;
    expect(trigger).toBeTruthy();
    return trigger!;
  }

  function selectDropdownOption(ariaLabel: string, optionLabel: string) {
    const trigger = getFilterTrigger(ariaLabel);
    expect(trigger.getAttribute('aria-haspopup')).toBe('listbox');
    act(() => {
      trigger.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const listboxId = trigger.getAttribute('aria-controls');
    expect(listboxId).toBeTruthy();
    const listbox = document.getElementById(listboxId!);
    expect(listbox).toBeTruthy();
    expect(document.activeElement).toBe(listbox);
    const options = Array.from(listbox!.querySelectorAll('[role="option"]')) as HTMLElement[];
    options.forEach((opt) => {
      expect(opt.tagName).not.toBe('BUTTON');
    });
    const match = options.find((opt) => opt.textContent?.trim() === optionLabel);
    expect(match).toBeTruthy();
    act(() => {
      match!.click();
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toContain(optionLabel);
    expect(document.activeElement).toBe(trigger);
  }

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

    // Exercise rows show short formatted Last: date (MMM dd) rather than raw ISO YYYY-MM-DD
    const initialBenchRow = container.querySelector('[data-history-exercise-item="e1"]')!;
    expect(initialBenchRow.textContent).toContain('Last: Oct 14');
    expect(initialBenchRow.textContent).not.toContain('Last: 2026-10-14');

    // Filter by Muscle Group = Back via custom DropdownSelect and sort A-Z
    selectDropdownOption('Filter by muscle group', 'Back');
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
    expect(getFilterTrigger('Filter by muscle group').textContent).toContain('Back');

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

  it('supports focused listbox aria-activedescendant keyboard navigation, Tab close without focus trap, outside click, and focus restoration on DropdownSelect filters', () => {
    renderHistory();

    const exercisesTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exercisesTab.click();
    });

    const trigger = getFilterTrigger('Filter by 90-day frequency');
    act(() => {
      trigger.focus();
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    const listboxId = trigger.getAttribute('aria-controls')!;
    const listbox = document.getElementById(listboxId)!;
    expect(listbox.getAttribute('role')).toBe('listbox');
    expect(listbox.getAttribute('tabindex')).toBe('0');
    expect(document.activeElement).toBe(listbox);

    const options = Array.from(listbox.querySelectorAll('[role="option"]')) as HTMLElement[];
    expect(options).toHaveLength(4);
    options.forEach((opt) => {
      expect(opt.tagName).toBe('DIV');
      expect(opt.getAttribute('tabindex')).toBeNull();
    });
    expect(listbox.getAttribute('aria-activedescendant')).toBe(options[0].id);
    expect(options[0].getAttribute('aria-selected')).toBe('true');

    // Escape from focused listbox closes menu without changing selection and restores focus to trigger
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toContain('All Frequencies (90d)');
    expect(document.activeElement).toBe(trigger);

    // Re-open with ArrowDown, navigate with ArrowDown / End / Home / ArrowUp while focus stays on listbox and aria-activedescendant updates
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    });
    const reopenedListbox = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    const reopenedOptions = Array.from(reopenedListbox.querySelectorAll('[role="option"]')) as HTMLElement[];
    expect(document.activeElement).toBe(reopenedListbox);
    expect(reopenedListbox.getAttribute('aria-activedescendant')).toBe(reopenedOptions[0].id);

    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
    });
    expect(document.activeElement).toBe(reopenedListbox);
    expect(reopenedListbox.getAttribute('aria-activedescendant')).toBe(reopenedOptions[3].id);

    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    });
    expect(document.activeElement).toBe(reopenedListbox);
    expect(reopenedListbox.getAttribute('aria-activedescendant')).toBe(reopenedOptions[2].id);

    // Enter selects highlighted option ("1–3 sessions") and restores focus to trigger
    act(() => {
      document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(trigger.textContent).toContain('1–3 sessions');
    expect(document.activeElement).toBe(trigger);

    // Tab closes an open listbox without calling preventDefault or trapping focus back on trigger
    act(() => {
      trigger.click();
    });
    const tabListbox = document.getElementById(trigger.getAttribute('aria-controls')!)!;
    expect(document.activeElement).toBe(tabListbox);
    const tabEvent = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    act(() => {
      document.activeElement!.dispatchEvent(tabEvent);
    });
    expect(tabEvent.defaultPrevented).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).not.toBe(trigger);

    // Outside click dismisses an open dropdown cleanly
    const muscleTrigger = getFilterTrigger('Filter by muscle group');
    act(() => {
      muscleTrigger.click();
    });
    expect(muscleTrigger.getAttribute('aria-expanded')).toBe('true');
    act(() => {
      document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
      document.body.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(muscleTrigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('clamps DropdownSelect menu height cleanly to available short-viewport space above and below without forcing a 120px minimum', () => {
    const origInnerHeight = window.innerHeight;
    renderHistory();

    const exercisesTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exercisesTab.click();
    });

    const trigger = getFilterTrigger('Filter by muscle group');
    const rectSpy = vi.spyOn(trigger, 'getBoundingClientRect');

    try {
      // Case 1: Near bottom of a short 160px viewport where neither side reaches 120px; upward has more room (100 - 12 = 88px vs 160 - 144 - 12 = 4px)
      Object.defineProperty(window, 'innerHeight', { value: 160, configurable: true, writable: true });
      rectSpy.mockReturnValue({
        top: 100,
        bottom: 144,
        left: 16,
        right: 300,
        width: 284,
        height: 44,
        x: 16,
        y: 100,
        toJSON: () => ({}),
      } as DOMRect);

      act(() => {
        trigger.click();
      });
      const upwardListbox = document.getElementById(trigger.getAttribute('aria-controls')!)!;
      expect(upwardListbox.className).toContain('bottom-full');
      expect(upwardListbox.className).toContain('overflow-y-auto');
      const upwardMaxHeight = parseFloat(upwardListbox.style.maxHeight);
      expect(upwardMaxHeight).toBe(88);
      expect(upwardMaxHeight).toBeLessThan(120);

      act(() => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });

      // Case 2: Near top of a short 160px viewport where downward has more room (160 - 64 - 12 = 84px vs 20 - 12 = 8px)
      rectSpy.mockReturnValue({
        top: 20,
        bottom: 64,
        left: 16,
        right: 300,
        width: 284,
        height: 44,
        x: 16,
        y: 20,
        toJSON: () => ({}),
      } as DOMRect);

      act(() => {
        trigger.click();
      });
      const downwardListbox = document.getElementById(trigger.getAttribute('aria-controls')!)!;
      expect(downwardListbox.className).toContain('top-full');
      expect(downwardListbox.className).toContain('overflow-y-auto');
      const downwardMaxHeight = parseFloat(downwardListbox.style.maxHeight);
      expect(downwardMaxHeight).toBe(84);
      expect(downwardMaxHeight).toBeLessThan(120);

      act(() => {
        document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });

      // Case 3: Trigger near bottom of a taller 400px viewport opens upward capped cleanly at 240px
      Object.defineProperty(window, 'innerHeight', { value: 400, configurable: true, writable: true });
      rectSpy.mockReturnValue({
        top: 320,
        bottom: 364,
        left: 16,
        right: 300,
        width: 284,
        height: 44,
        x: 16,
        y: 320,
        toJSON: () => ({}),
      } as DOMRect);

      act(() => {
        trigger.click();
      });
      const cappedUpwardListbox = document.getElementById(trigger.getAttribute('aria-controls')!)!;
      expect(cappedUpwardListbox.className).toContain('bottom-full');
      expect(parseFloat(cappedUpwardListbox.style.maxHeight)).toBe(240);
    } finally {
      Object.defineProperty(window, 'innerHeight', { value: origInnerHeight, configurable: true, writable: true });
      rectSpy.mockRestore();
    }
  });

  it('sorts rendered Exercises DOM rows cleanly across Recently Trained, Most Trained, and A–Z clicks', () => {
    const sortExerciseDefs = [
      { id: 'ex-alpha', name: 'Alpha Lift', target: 'Chest' },
      { id: 'ex-bravo', name: 'Bravo Lift', target: 'Back' },
      { id: 'ex-charlie', name: 'Charlie Lift', target: 'Legs' },
    ];
    const sortLogs: Record<string, SessionLog> = {};
    for (let i = 0; i < 20; i++) {
      const day = String((i % 20) + 1).padStart(2, '0');
      sortLogs[`alpha-${i}`] = {
        id: `alpha-${i}`,
        workoutId: 'push-a',
        date: i === 19 ? '2026-09-01' : `2026-07-${day}`,
        complete: true,
        durationMinutes: 30,
        sets: { 'ex-alpha': [{ id: `sa-${i}`, weight: '60', reps: '8', done: true }] },
      };
    }
    for (let i = 0; i < 3; i++) {
      sortLogs[`bravo-${i}`] = {
        id: `bravo-${i}`,
        workoutId: 'pull-a',
        date: i === 2 ? '2026-10-14' : `2026-10-0${i + 1}`,
        complete: true,
        durationMinutes: 30,
        sets: { 'ex-bravo': [{ id: `sb-${i}`, weight: '70', reps: '8', done: true }] },
      };
    }
    for (let i = 0; i < 8; i++) {
      const day = String(i + 1).padStart(2, '0');
      sortLogs[`charlie-${i}`] = {
        id: `charlie-${i}`,
        workoutId: 'push-a',
        date: i === 7 ? '2026-10-05' : `2026-09-${day}`,
        complete: true,
        durationMinutes: 30,
        sets: { 'ex-charlie': [{ id: `sc-${i}`, weight: '80', reps: '8', done: true }] },
      };
    }

    const savedStates: HistoryTabState[] = [];
    renderHistory(
      { onSaveState: (s) => savedStates.push(s) },
      { exerciseDefinitions: sortExerciseDefs, logs: sortLogs }
    );

    const exercisesTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exercisesTab.click();
    });

    const getRenderedIds = () =>
      Array.from(container.querySelectorAll('[data-history-exercise-item]')).map((el) =>
        el.getAttribute('data-history-exercise-item')
      );
    const getSortBtn = (label: string) =>
      Array.from(container.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === label
      ) as HTMLButtonElement;

    // Initial state: Recently Trained active -> Bravo (Oct 14), Charlie (Oct 05), Alpha (Sep 01)
    expect(getSortBtn('Recently Trained').getAttribute('aria-pressed')).toBe('true');
    expect(getRenderedIds()).toEqual(['ex-bravo', 'ex-charlie', 'ex-alpha']);
    expect(savedStates[savedStates.length - 1].exerciseSort).toBe('recent');

    // Click Most Trained -> Alpha (20), Charlie (8), Bravo (3)
    act(() => {
      getSortBtn('Most Trained').click();
    });
    expect(getSortBtn('Most Trained').getAttribute('aria-pressed')).toBe('true');
    expect(getRenderedIds()).toEqual(['ex-alpha', 'ex-charlie', 'ex-bravo']);
    expect(savedStates[savedStates.length - 1].exerciseSort).toBe('frequent');

    // Click A–Z -> Alpha, Bravo, Charlie
    act(() => {
      getSortBtn('A–Z').click();
    });
    expect(getSortBtn('A–Z').getAttribute('aria-pressed')).toBe('true');
    expect(getRenderedIds()).toEqual(['ex-alpha', 'ex-bravo', 'ex-charlie']);
    expect(savedStates[savedStates.length - 1].exerciseSort).toBe('az');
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

    // Still loading while partial logs arrive without the target yet
    renderHistory(
      { initialTarget: target, onClearInitialDate },
      { logs: { 'log-4': sampleLogs['log-4'] }, loading: true }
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

  it('enforces strict logId identity across multiple same-date sessions and settles missing logId cleanly without locking state', async () => {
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

    // 1. Specific missing logId with date consumes target cleanly, shows that date's sessions without expanding either, and leaves subsequent saves unblocked
    const onClearMissing = vi.fn();
    const savedAfterMissing: HistoryTabState[] = [];
    renderHistory(
      {
        initialTarget: { date: '2026-10-10', logId: 'nonexistent-log' },
        onClearInitialDate: onClearMissing,
        onSaveState: (s) => savedAfterMissing.push(s),
      },
      { logs: sameDateLogs, loading: false }
    );
    expect(onClearMissing).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('[data-history-log-id]')).toHaveLength(2);
    expect(container.querySelectorAll('button[aria-expanded="true"]')).toHaveLength(0);
    const exTabAfterMissing = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exTabAfterMissing.click();
    });
    expect(savedAfterMissing[savedAfterMissing.length - 1].activeView).toBe('exercises');

    // 1b. Missing logId without date stays pending while loading: true, settles cleanly on loading: false, and does not block subsequent saves
    const onClearNoDateMissing = vi.fn();
    const savedAfterNoDateMissing: HistoryTabState[] = [];
    renderHistory(
      {
        initialTarget: { logId: 'nonexistent-no-date' },
        onClearInitialDate: onClearNoDateMissing,
        onSaveState: (s) => savedAfterNoDateMissing.push(s),
      },
      { logs: {}, loading: true }
    );
    expect(onClearNoDateMissing).not.toHaveBeenCalled();

    renderHistory(
      {
        initialTarget: { logId: 'nonexistent-no-date' },
        onClearInitialDate: onClearNoDateMissing,
        onSaveState: (s) => savedAfterNoDateMissing.push(s),
      },
      { logs: sameDateLogs, loading: false }
    );
    expect(onClearNoDateMissing).toHaveBeenCalledTimes(1);
    expect(container.querySelectorAll('[data-history-log-id]')).toHaveLength(2);
    expect(container.querySelectorAll('button[aria-expanded="true"]')).toHaveLength(0);
    const switchToEx = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      switchToEx.click();
    });
    expect(savedAfterNoDateMissing[savedAfterNoDateMissing.length - 1].activeView).toBe('exercises');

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

    // 3. Combined AND filters, Unresolved workoutType filter, and Clear All Filters resetting all filter & sort controls
    const extraLogs: Record<string, SessionLog> = {
      ...sampleLogs,
      'log-unresolved': {
        id: 'log-unresolved',
        workoutId: 'deleted-routine-xyz',
        date: '2026-10-11',
        complete: true,
        durationMinutes: 35,
        sets: {
          e4: [{ id: 'su-1', weight: '60', reps: '10', done: true }],
        },
      },
    };
    const combinedSavedStates: HistoryTabState[] = [];
    renderHistory(
      { onSaveState: (s) => combinedSavedStates.push(s) },
      { logs: extraLogs }
    );

    const exercisesTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exercisesTab.click();
    });

    // Unresolved/deleted workout option appears cleanly and isolates e4
    selectDropdownOption('Filter by workout type', 'Unresolved / Custom');
    expect(Array.from(container.querySelectorAll('[data-history-exercise-item]')).map((el) => el.getAttribute('data-history-exercise-item'))).toEqual(['e4']);

    // Combined AND filters producing zero matches triggers No Matching Exercises + Clear All Filters
    selectDropdownOption('Filter by 90-day frequency', '4+ sessions');
    selectDropdownOption('Filter by workout type', 'Pull');
    expect(container.textContent).toContain('No Matching Exercises');

    const clearAllBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clear All Filters')
    ) as HTMLButtonElement;
    act(() => {
      clearAllBtn.click();
    });
    expect(getFilterTrigger('Filter by muscle group').textContent).toContain('All Muscles');
    expect(getFilterTrigger('Filter by workout type').textContent).toContain('All Workout Types');
    expect(getFilterTrigger('Filter by 90-day frequency').textContent).toContain('All Frequencies (90d)');
    expect((container.querySelector('input[aria-label="Search completed exercises"]') as HTMLInputElement).value).toBe('');
    expect(combinedSavedStates[combinedSavedStates.length - 1].exerciseSort).toBe('recent');
  });

  it('suppresses false empty states while loading is true and reveals existing records immediately when already present', () => {
    // 1. Sessions loading + empty logs -> shows loading indicator, not "No Workouts Logged Yet"
    renderHistory({}, { logs: {}, loading: true });
    expect(container.querySelector('[data-testid="history-sessions-loading"]')).toBeTruthy();
    expect(container.textContent).not.toContain('No Workouts Logged Yet');

    // Switch to Exercises while still loading + empty -> shows exercises loading indicator, not "No Completed Exercises Yet"
    const exercisesTab = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exercisesTab.click();
    });
    expect(container.querySelector('[data-testid="history-exercises-loading"]')).toBeTruthy();
    expect(container.textContent).not.toContain('No Completed Exercises Yet');

    // Exercise detail while still loading + empty -> shows detail loading indicator, not "No Completed History Found"
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    renderHistory(
      {
        savedState: {
          search: '',
          expandedDate: null,
          selectedExKey: null,
          activeMonthTab: null,
          activeView: 'exercises',
          exerciseSearch: '',
          showMonthlyReports: false,
          showAllSessions: false,
          selectedExerciseId: 'e1',
          chartRange: '90d',
          chartMetric: null,
          muscleFilter: 'all',
          workoutTypeFilter: 'all',
          frequencyFilter: 'all',
          exerciseSort: 'recent',
        },
      },
      { logs: {}, loading: true }
    );
    expect(container.querySelector('[data-testid="history-exercise-detail-loading"]')).toBeTruthy();
    expect(container.textContent).not.toContain('No Completed History Found');

    // Settling loading: false with empty logs recovers stale detail to Exercise Browser empty state, and switching to Sessions shows "No Workouts Logged Yet"
    renderHistory({}, { logs: {}, loading: false });
    expect(container.textContent).toContain('No Completed Exercises Yet');

    const sessionsTabSettled = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Sessions'
    ) as HTMLButtonElement;
    act(() => {
      sessionsTabSettled.click();
    });
    expect(container.textContent).toContain('No Workouts Logged Yet');

    // Non-empty logs while loading: true render immediately without blocking cached entries
    renderHistory({}, { logs: sampleLogs, loading: true });
    expect(container.querySelector('[data-testid="history-sessions-loading"]')).toBeNull();
    expect(container.querySelectorAll('[data-history-log-id]')).toHaveLength(2);
    const exercisesTabCached = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Exercises'
    ) as HTMLButtonElement;
    act(() => {
      exercisesTabCached.click();
    });
    expect(container.querySelector('[data-testid="history-exercises-loading"]')).toBeNull();
    expect(container.querySelectorAll('[data-history-exercise-item]').length).toBeGreaterThan(0);
  });
});
