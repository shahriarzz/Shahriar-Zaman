// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SessionView } from '../components/SessionView';
import { FitnessContext, FitnessContextType } from '../context/FitnessContext';
import { FitnessDerivedProvider } from '../context/FitnessDerivedContext';
import { ActiveSessionProvider } from '../context/ActiveSessionContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { Workout, ExerciseDefinition, SetLog } from '../types/fitness';
import {
  selectBestPreviousSet,
  compareExercisePerformanceToPrevious,
  getProgrammedFinishStatus,
  ExerciseSessionHistoryEntry,
} from '../utils/fitnessDerivedSelectors';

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

const testDefs: ExerciseDefinition[] = [
  {
    id: 'ex-bench',
    name: 'Bench Press',
    target: 'Chest',
    tags: ['push', 'compound'],
  },
  {
    id: 'ex-row',
    name: 'Barbell Row',
    target: 'Back',
    tags: ['pull', 'compound'],
  },
];

const testWorkout: Workout = {
  id: 'w-test',
  name: 'Upper Test',
  badge: 'UPPER',
  type: 'push',
  isCore: true,
  cycleDay: 1,
  exercises: [
    {
      exerciseDefinitionId: 'ex-bench',
      sets: 2,
      reps: '8',
      rest: '120s',
      note: 'Tuck elbows slightly and control eccentric',
    },
    {
      exerciseDefinitionId: 'ex-row',
      sets: 2,
      reps: '10',
      rest: '90s',
      note: 'Pull to lower sternum without jerking',
    },
  ],
};

function makeHistoryEntry(sets: SetLog[], logId = 'hist-1', date = '2026-10-10'): ExerciseSessionHistoryEntry {
  return {
    logId,
    date,
    sets,
    maxW: 0,
    maxE1RM: 0,
    volume: 0,
    doneSetsCount: sets.filter((s) => s.done).length,
    category: 'Chest',
    exerciseName: 'Bench Press',
  };
}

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
    exerciseDefinitions: testDefs,
    workouts: [testWorkout],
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
    dismissPendingCloudSync: vi.fn(),
    ...overrides,
  } as unknown as FitnessContextType;
}

function dispatchKeyDown(el: HTMLElement, key: string) {
  el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

function setInputValue(el: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('SessionView Refinement — Pure Selectors', () => {
  it('selectBestPreviousSet returns heaviest completed set tie-broken by reps and ignores incomplete sets', () => {
    expect(selectBestPreviousSet(null)).toBeNull();
    expect(
      selectBestPreviousSet(
        makeHistoryEntry([
          { id: '1', weight: '80', reps: '10', done: false },
          { id: '2', weight: '100', reps: '0', done: true },
        ], 'l1')
      )
    ).toBeNull();

    expect(
      selectBestPreviousSet(
        makeHistoryEntry([
          { id: '1', weight: '80', reps: '8', done: true },
          { id: '2', weight: '80', reps: '10', done: true },
          { id: '3', weight: '120', reps: '5', done: false },
        ], 'l2', '2026-10-11')
      )
    ).toEqual({ weight: 80, reps: 10 });

    // Supports valid bodyweight (0 kg) completed sets
    expect(
      selectBestPreviousSet(
        makeHistoryEntry([
          { id: '1', weight: '0', reps: '12', done: true },
          { id: '2', weight: '0', reps: '15', done: true },
        ], 'l3', '2026-10-12')
      )
    ).toEqual({ weight: 0, reps: 15 });
  });

  it('compareExercisePerformanceToPrevious evaluates completed sets today against previous best', () => {
    const history = makeHistoryEntry([
      { id: '1', weight: '100', reps: '6', done: true },
      { id: '2', weight: '100', reps: '8', done: true },
    ], 'prev');

    // Prefilled/incomplete sets today return null
    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '110', reps: '10', done: false }],
        history
      )
    ).toBeNull();

    // Missing history returns null
    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '100', reps: '8', done: true }],
        null
      )
    ).toBeNull();

    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '95', reps: '10', done: true }],
        history
      )
    ).toBe('below');

    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '100', reps: '8', done: true }],
        history
      )
    ).toBe('matching');

    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '100', reps: '9', done: true }],
        history
      )
    ).toBe('exceeding');
  });

  it('getProgrammedFinishStatus evaluates strictly programmed sets and ignores extra manual sets', () => {
    const partial = getProgrammedFinishStatus(testWorkout, {
      'ex-bench': [
        { id: 'b1', weight: '80', reps: '8', done: true },
        { id: 'b2', weight: '80', reps: '8', done: false },
      ],
      'ex-row': [
        { id: 'r1', weight: '60', reps: '10', done: false },
        { id: 'r2', weight: '60', reps: '10', done: false },
      ],
    });
    expect(partial).toEqual({
      totalProgrammedSets: 4,
      completedProgrammedSets: 1,
      remainingProgrammedSets: 3,
      hasIncompleteProgrammedSets: true,
    });

    // Programmed sets complete + extra manual incomplete set -> NOT incomplete
    const completeWithManualExtra = getProgrammedFinishStatus(testWorkout, {
      'ex-bench': [
        { id: 'b1', weight: '80', reps: '8', done: true },
        { id: 'b2', weight: '80', reps: '8', done: true },
        { id: 'b3-extra', weight: '', reps: '', done: false },
      ],
      'ex-row': [
        { id: 'r1', weight: '60', reps: '10', done: true },
        { id: 'r2', weight: '60', reps: '10', done: true },
      ],
    });
    expect(completeWithManualExtra).toEqual({
      totalProgrammedSets: 4,
      completedProgrammedSets: 4,
      remainingProgrammedSets: 0,
      hasIncompleteProgrammedSets: false,
    });

    // Deleting a programmed row below ex.sets leaves remaining > 0
    const fewerRowsThanProgrammed = getProgrammedFinishStatus(testWorkout, {
      'ex-bench': [{ id: 'b1', weight: '80', reps: '8', done: true }],
      'ex-row': [
        { id: 'r1', weight: '60', reps: '10', done: true },
        { id: 'r2', weight: '60', reps: '10', done: true },
      ],
    });
    expect(fewerRowsThanProgrammed).toEqual({
      totalProgrammedSets: 4,
      completedProgrammedSets: 3,
      remainingProgrammedSets: 1,
      hasIncompleteProgrammedSets: true,
    });
  });
});

describe('SessionView Refinement — Keyboard Navigation, Intelligence, Progress & Finish Safety', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function renderSession(
    fitnessOverrides: Partial<FitnessContextType> = {},
    onExit = vi.fn(),
    onCardCommit?: (exDefId: string) => void
  ) {
    const mockCtx = createMockFitnessContext(fitnessOverrides);
    act(() => {
      root.render(
        <FitnessContext.Provider value={mockCtx}>
          <FitnessDerivedProvider>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView workoutId="w-test" onExit={onExit} onCardCommit={onCardCommit} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    });
    return mockCtx;
  }

  it('implements exact Weight->Reps, Reps->next Reps, Done->next incomplete Weight, cross-exercise expand, and final-set boundaries', () => {
    renderSession();

    const benchPanel = () => container.querySelector('#exercise-panel-ex-bench')!;
    const rowPanel = () => container.querySelector('#exercise-panel-ex-row');

    expect(benchPanel()).not.toBeNull();
    expect(rowPanel()).toBeNull();

    // 1. Weight Enter -> focuses same set Reps, does NOT mark Done
    const w1 = benchPanel().querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
    const r1 = benchPanel().querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
    act(() => {
      w1.focus();
      dispatchKeyDown(w1, 'Enter');
    });
    expect(document.activeElement).toBe(r1);
    const doneButtonsBench = benchPanel().querySelectorAll('button[aria-label="Mark set complete"]');
    expect(doneButtonsBench.length).toBe(2);

    // 2. Reps Enter on Set 1 -> focuses Set 2 Reps (NOT Set 2 Weight)
    const r2 = benchPanel().querySelector('input[aria-label="Set 2 reps"]') as HTMLInputElement;
    act(() => {
      dispatchKeyDown(r1, 'Enter');
    });
    expect(document.activeElement).toBe(r2);

    // 3. Reps Enter on last set of Exercise 1 -> expands Exercise 2 (collapsing Ex 1) & focuses Set 1 Reps
    act(() => {
      dispatchKeyDown(r2, 'Enter');
    });
    expect(container.querySelector('#exercise-panel-ex-bench')).toBeNull();
    expect(rowPanel()).not.toBeNull();
    const rowR1 = rowPanel()!.querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
    expect(document.activeElement).toBe(rowR1);

    // Collapse Ex 2 and expand Ex 1 to test Done -> Weight advance
    const benchHeaderBtn = Array.from(container.querySelectorAll('button[aria-controls="exercise-panel-ex-bench"]'))[0] as HTMLButtonElement;
    act(() => {
      benchHeaderBtn.click();
    });
    expect(benchPanel()).not.toBeNull();

    // 4. Mark Set 1 Done -> focuses Set 2 Weight
    const benchDone1 = benchPanel().querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
    const benchW2 = benchPanel().querySelector('input[aria-label="Set 2 weight"]') as HTMLInputElement;
    act(() => {
      benchDone1.click();
    });
    expect(document.activeElement).toBe(benchW2);

    // 5. Mark Set 2 Done -> auto-expands Exercise 2 & focuses Exercise 2 Set 1 Weight
    const benchDone2 = benchPanel().querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      benchDone2.click();
    });
    expect(rowPanel()).not.toBeNull();
    const rowW1 = rowPanel()!.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
    expect(document.activeElement).toBe(rowW1);

    // 6. Unchecking Done on Exercise 2 does NOT move focus away
    const rowDone1 = rowPanel()!.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      rowDone1.click();
    });
    const rowW2 = rowPanel()!.querySelector('input[aria-label="Set 2 weight"]') as HTMLInputElement;
    expect(document.activeElement).toBe(rowW2);

    const rowUndo1 = rowPanel()!.querySelector('button[aria-label="Mark set incomplete"]') as HTMLButtonElement;
    act(() => {
      rowW2.focus();
      rowUndo1.click();
    });
    expect(document.activeElement).toBe(rowW2);

    // Complete Set 1 again, then complete final Set 2 -> at final set when all done, does NOT jump to Finish/Exit
    const rowDone1Again = rowPanel()!.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      rowDone1Again.click();
    });
    const rowDone2 = rowPanel()!.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      rowDone2.focus();
      rowDone2.click();
    });
    const finishBtn = container.querySelector('[data-testid="session-finish-button"]');
    const exitBtn = container.querySelector('button[aria-label="Exit session"]');
    expect(document.activeElement).not.toBe(finishBtn);
    expect(document.activeElement).not.toBe(exitBtn);

    // Final set Enter on Reps also does not move focus to Finish/Exit
    const rowR2 = rowPanel()!.querySelector('input[aria-label="Set 2 reps"]') as HTMLInputElement;
    act(() => {
      rowR2.focus();
      dispatchKeyDown(rowR2, 'Enter');
    });
    expect(document.activeElement).toBe(rowR2);
  });

  it('keeps Weight decimal and Reps numeric inputModes, supports manual collapse without re-opening, and updates add/delete safely', () => {
    renderSession();

    const benchPanel = container.querySelector('#exercise-panel-ex-bench')!;
    const w1 = benchPanel.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
    const r1 = benchPanel.querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
    expect(w1.getAttribute('inputmode')).toBe('decimal');
    expect(r1.getAttribute('inputmode')).toBe('numeric');

    // Collapsed card (ex-row) shows subordinate note and zero Coach Tip buttons
    expect(container.textContent).toContain('Pull to lower sternum without jerking');
    expect(container.querySelectorAll('button[aria-label="Get Coach tip"]').length).toBe(1);

    // Manual collapse stays collapsed (auto-expand only runs once per workout load)
    const benchHeaderBtn = container.querySelector('button[aria-controls="exercise-panel-ex-bench"]') as HTMLButtonElement;
    act(() => {
      benchHeaderBtn.click();
    });
    expect(container.querySelector('#exercise-panel-ex-bench')).toBeNull();
    expect(container.querySelectorAll('button[aria-label="Get Coach tip"]').length).toBe(0);

    // Re-expand, add a set, then delete it cleanly
    act(() => {
      benchHeaderBtn.click();
    });
    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add Additional Set')
    )!;
    act(() => {
      addBtn.click();
    });
    expect(container.querySelector('#exercise-panel-ex-bench')!.querySelectorAll('input[placeholder="kg"]').length).toBe(3);

    const deleteButtons = container.querySelector('#exercise-panel-ex-bench')!.querySelectorAll('button[aria-label="Delete this set"]');
    act(() => {
      (deleteButtons[2] as HTMLButtonElement).click();
    });
    expect(container.querySelector('#exercise-panel-ex-bench')!.querySelectorAll('input[placeholder="kg"]').length).toBe(2);
  });

  it('renders Previous-Performance intelligence bar with expandable set list, baseline fallback, and Coach Tip isolation', async () => {
    const commitCounts: Record<string, number> = {};
    const onCardCommit = (exDefId: string) => {
      commitCounts[exDefId] = (commitCounts[exDefId] || 0) + 1;
    };

    const priorLog = {
      id: '2026-10-10_w-test_1',
      workoutId: 'w-test',
      date: '2026-10-10',
      complete: true,
      durationMinutes: 45,
      sets: {
        'ex-bench': [
          { id: 'p1', weight: '80', reps: '8', done: true },
          { id: 'p2', weight: '90', reps: '6', done: true },
        ],
      },
    };

    renderSession({ logs: { [priorLog.id]: priorLog } }, vi.fn(), onCardCommit);

    // Bench Press has history -> displays Last & PR & toggleable breakdown
    const benchPanel = container.querySelector('#exercise-panel-ex-bench')!;
    expect(benchPanel.textContent).toContain('Last: 90kg × 6');
    expect(benchPanel.textContent).toContain('PR: 90kg × 6');
    expect(benchPanel.querySelector('[data-testid="perf-comparison-ex-bench"]')).toBeNull();

    // Expand historical set breakdown
    const togglePrevBtn = benchPanel.querySelector('button[aria-controls="exercise-prev-sets-ex-bench"]') as HTMLButtonElement;
    expect(togglePrevBtn.getAttribute('aria-expanded')).toBe('false');
    act(() => {
      togglePrevBtn.click();
    });
    expect(togglePrevBtn.getAttribute('aria-expanded')).toBe('true');
    expect(container.querySelector('#exercise-prev-sets-ex-bench')!.textContent).toContain('Set 1: 80kg × 8');
    expect(container.querySelector('#exercise-prev-sets-ex-bench')!.textContent).toContain('Set 2: 90kg × 6');

    // Type exceeding weight and complete Set 1 -> comparison badge updates to Exceeding
    const w1 = benchPanel.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
    const r1 = benchPanel.querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
    act(() => {
      setInputValue(w1, '95');
      setInputValue(r1, '6');
    });
    const done1 = benchPanel.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      done1.click();
    });
    expect(benchPanel.querySelector('[data-testid="perf-comparison-ex-bench"]')!.textContent).toBe('Exceeding');

    // Trigger Coach Tip inside Bench Press -> ex-row must NOT re-commit
    const rowCommitsBefore = commitCounts['ex-row'] || 0;
    const coachBtn = benchPanel.querySelector('button[aria-label="Get Coach tip"]') as HTMLButtonElement;
    await act(async () => {
      coachBtn.click();
      await Promise.resolve();
    });
    expect(commitCounts['ex-row'] || 0).toBe(rowCommitsBefore);

    // Switch to Barbell Row (no history) -> shows baseline state without fake zeroes
    const rowHeaderBtn = container.querySelector('button[aria-controls="exercise-panel-ex-row"]') as HTMLButtonElement;
    act(() => {
      rowHeaderBtn.click();
    });
    const rowPanel = container.querySelector('#exercise-panel-ex-row')!;
    expect(rowPanel.textContent).toContain('No prior session · Baseline set');
  });

  it('updates thin sticky ProgressBar immediately on complete/add/delete without percentage text', () => {
    renderSession();

    const getBar = () => container.querySelector('[role="progressbar"][aria-label="Session progress"]')!;
    expect(getBar().getAttribute('aria-valuenow')).toBe('0');
    expect(getBar().getAttribute('aria-valuemax')).toBe('4');

    // Sticky header itself does not contain redundant % string
    const stickyWrapper = container.querySelector('.session-sticky-header')!;
    expect(stickyWrapper.textContent).not.toContain('%');

    // Complete 1 set -> 1/4
    const done1 = container.querySelector('#exercise-panel-ex-bench button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      done1.click();
    });
    expect(getBar().getAttribute('aria-valuenow')).toBe('1');
    expect(getBar().getAttribute('aria-valuemax')).toBe('4');

    // Add 1 manual set -> 1/5
    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add Additional Set')
    )!;
    act(() => {
      addBtn.click();
    });
    expect(getBar().getAttribute('aria-valuemax')).toBe('5');

    // Delete manual set -> 1/4
    const delBtns = container.querySelectorAll('#exercise-panel-ex-bench button[aria-label="Delete this set"]');
    act(() => {
      (delBtns[delBtns.length - 1] as HTMLButtonElement).click();
    });
    expect(getBar().getAttribute('aria-valuemax')).toBe('4');
  });

  it('handles incomplete Finish confirmation, Return to Session preservation, direct finish when programmed sets done, persistence failure, and double-submit guard', async () => {
    const mockAddLog = vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false });
    renderSession({ addLog: mockAddLog });

    // Type a set weight on Bench Press (remaining sets incomplete: 0 completed, 4 remaining)
    const w1 = container.querySelector('#exercise-panel-ex-bench input[aria-label="Set 1 weight"]') as HTMLInputElement;
    const r1 = container.querySelector('#exercise-panel-ex-bench input[aria-label="Set 1 reps"]') as HTMLInputElement;
    act(() => {
      setInputValue(w1, '85');
      setInputValue(r1, '8');
    });

    const finishBtn = () => container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
    act(() => {
      finishBtn().click();
    });

    // Incomplete confirmation dialog appears with accurate counts
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain('0/4');
    expect(dialog!.textContent).toContain('4');

    // Return to Session preserves typed weight/reps and active draft
    const returnBtn = Array.from(dialog!.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Return to Session')
    )!;
    await act(async () => {
      returnBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(mockAddLog).not.toHaveBeenCalled();
    expect((container.querySelector('#exercise-panel-ex-bench input[aria-label="Set 1 weight"]') as HTMLInputElement).value).toBe('85');
    expect(localStorage.getItem('gl_active_session')).not.toBeNull();

    // Complete 3 of 4 programmed sets (1 incomplete remaining) -> dialog still opens
    const benchDoneBtns = () => container.querySelectorAll('#exercise-panel-ex-bench button[aria-label="Mark set complete"]');
    act(() => {
      (benchDoneBtns()[0] as HTMLButtonElement).click();
    });
    act(() => {
      (benchDoneBtns()[0] as HTMLButtonElement).click();
    });
    // Row auto-expands; complete Row Set 1 only
    const rowDone1 = container.querySelector('#exercise-panel-ex-row button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      rowDone1.click();
    });

    act(() => {
      finishBtn().click();
    });
    const dialogSingle = document.body.querySelector('[role="dialog"]');
    expect(dialogSingle).not.toBeNull();
    expect(dialogSingle!.textContent).toContain('3/4');

    // Return, complete 4th programmed set, AND add an extra incomplete manual set -> Finish finishes DIRECTLY (no dialog)
    await act(async () => {
      Array.from(dialogSingle!.querySelectorAll('button')).find((b) => b.textContent?.includes('Return to Session'))!.click();
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    const rowDone2 = container.querySelector('#exercise-panel-ex-row button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      rowDone2.click();
    });
    const addBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add Additional Set')
    )!;
    act(() => {
      addBtn.click();
    });

    await act(async () => {
      finishBtn().click();
      finishBtn().click();
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(mockAddLog).toHaveBeenCalledTimes(1);

    // Completion summary: Performance first (Total Volume, Sets Done, PR card without redundant "{N} PR(s)" banner), Duration second
    const text = container.textContent || '';
    expect(text).toContain('Session Cleared');
    expect(text).toContain('Total Volume');
    expect(text).toContain('Sets Done');
    expect(text).toContain('Duration:');
    expect(text).not.toContain('PR(s)');
    expect(text.indexOf('Total Volume')).toBeLessThan(text.indexOf('Duration:'));
  });

  it('preserves active draft and shows error banner on failed persistence, and disables count-up under reduced motion', async () => {
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: query.includes('prefers-reduced-motion'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as any;

    try {
      const failingAddLog = vi.fn().mockRejectedValue(new Error('Disk write error'));
      renderSession({ addLog: failingAddLog });

      const finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      act(() => {
        finishBtn.click();
      });
      const finishAnywayBtn = Array.from(document.body.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Finish Anyway')
      )!;
      await act(async () => {
        finishAnywayBtn.click();
      });

      expect(container.textContent).toContain('SESSION FINISH FAILED');
      expect(localStorage.getItem('gl_active_session')).not.toBeNull();
      expect(container.querySelectorAll('[data-countup-animating="true"]').length).toBe(0);
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('cancels stale pending focus when user manually switches fields or collapses cards and never re-expands collapsed cards', () => {
    renderSession();

    const benchPanel = container.querySelector('#exercise-panel-ex-bench')!;
    const w1 = benchPanel.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
    const r2 = benchPanel.querySelector('input[aria-label="Set 2 reps"]') as HTMLInputElement;

    // Trigger cross-exercise pending focus via Reps Enter on last set, then immediately focus w1 manually or collapse card
    act(() => {
      w1.focus();
      setInputValue(w1, '82.5');
    });
    expect(document.activeElement).toBe(w1);

    // Manually collapse bench card and verify auto-expand does not reopen it while editing/switching
    const benchHeader = container.querySelector('button[aria-controls="exercise-panel-ex-bench"]') as HTMLButtonElement;
    act(() => {
      benchHeader.click();
    });
    expect(container.querySelector('#exercise-panel-ex-bench')).toBeNull();

    // Re-open bench, jump via r2 Enter to row, then manually collapse row -> stays collapsed cleanly
    act(() => {
      benchHeader.click();
    });
    const benchR2 = container.querySelector('#exercise-panel-ex-bench input[aria-label="Set 2 reps"]') as HTMLInputElement;
    expect(benchR2).not.toBeNull();
    act(() => {
      benchR2.focus();
      dispatchKeyDown(benchR2, 'Enter');
    });
    const rowHeader = container.querySelector('button[aria-controls="exercise-panel-ex-row"]') as HTMLButtonElement;
    expect(container.querySelector('#exercise-panel-ex-row')).not.toBeNull();
    act(() => {
      rowHeader.click();
    });
    expect(container.querySelector('#exercise-panel-ex-row')).toBeNull();
    void r2;
  });
});
