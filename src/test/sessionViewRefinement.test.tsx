// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SessionView } from '../components/SessionView';
import { FitnessContext, FitnessContextType } from '../context/FitnessContext';
import { FitnessDerivedProvider } from '../context/FitnessDerivedContext';
import { ActiveSessionProvider } from '../context/ActiveSessionContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { Routine, ExerciseDefinition, SetLog } from '../types/fitness';
import {
  buildFitnessIndex,
  selectBestPreviousSet,
  compareExercisePerformanceToPrevious,
  getProgrammedFinishStatus,
  selectLatestForExercise,
  selectHistoryForExercise,
  selectExerciseWeightPR,
  ExerciseSessionHistoryEntry,
} from '../utils/fitnessDerivedSelectors';
import { calculateE1RM, calculateSetsVolume } from '../utils/fitnessCalculations';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import {
  createMockFitnessContext,
  makeTestExercise,
  makeTestProgram,
  makeTestRoutine,
  makeTestRoutineExercise,
  makeTestSessionLog,
} from './testFixtures';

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
  makeTestExercise({
    id: 'ex-bench',
    name: 'Bench Press',
    target: 'Chest',
    primaryMuscles: ['chest'],
    equipment: ['barbell'],
    tags: ['push', 'compound'],
  }),
  makeTestExercise({
    id: 'ex-row',
    name: 'Barbell Row',
    target: 'Back',
    primaryMuscles: ['upper_back'],
    equipment: ['barbell'],
    tags: ['pull', 'compound'],
  }),
];

const testRoutine: Routine = makeTestRoutine({
  id: 'w-test',
  name: 'Upper Test',
  badge: 'UPPER',
  type: 'push',
  exerciseAssignments: [
    makeTestRoutineExercise({
      id: 'a-bench',
      exerciseDefinitionId: 'ex-bench',
      order: 0,
      prescribedSets: 2,
      prescribedReps: '8',
      restSeconds: 120,
      note: 'Tuck elbows slightly and control eccentric',
    }),
    makeTestRoutineExercise({
      id: 'a-row',
      exerciseDefinitionId: 'ex-row',
      order: 1,
      prescribedSets: 2,
      prescribedReps: '10',
      restSeconds: 90,
      note: 'Pull to lower sternum without jerking',
    }),
  ],
});

const testProgram = makeTestProgram({
  id: 'prog-test',
  routineIds: [testRoutine.id],
  schedule: {
    mode: 'rotation',
    cycleLength: 1,
    anchorDate: '2026-10-01',
    progressionMode: 'carry_forward',
    slots: [{ position: 1, kind: 'routine', routineId: testRoutine.id }],
  },
});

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

function makeSessionMockFitness(overrides: Partial<FitnessContextType> = {}): FitnessContextType {
  return createMockFitnessContext({
    exerciseDefinitions: testDefs,
    routines: [testRoutine],
    programs: [testProgram],
    activeProgram: testProgram,
    ...overrides,
  });
}

function dispatchKeyDown(el: HTMLElement, key: string): boolean {
  return el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
}

function setInputValue(el: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('SessionView Refinement — Canonical e1RM Comparison & Programmed Completion Selectors', () => {
  it('selectBestPreviousSet uses canonical calculateE1RM() and ignores incomplete/invalid sets', () => {
    expect(selectBestPreviousSet(null)).toBeNull();
    expect(
      selectBestPreviousSet(
        makeHistoryEntry([
          { id: '1', weight: '80', reps: '10', done: false },
          { id: '2', weight: '100', reps: '0', done: true },
          { id: '3', weight: '0', reps: '15', done: true },
          { id: '4', weight: 'abc', reps: '8', done: true },
        ], 'l1')
      )
    ).toBeNull();

    // 95 x 8 (e1RM 120.3) outperforms 100 x 6 (e1RM 120.0)
    expect(
      selectBestPreviousSet(
        makeHistoryEntry([
          { id: '1', weight: '100', reps: '6', done: true },
          { id: '2', weight: '95', reps: '8', done: true },
          { id: '3', weight: '140', reps: '5', done: false },
        ], 'l2', '2026-10-11')
      )
    ).toEqual({
      weight: 95,
      reps: 8,
      e1rm: calculateE1RM(95, 8),
    });
  });

  it('compareExercisePerformanceToPrevious handles higher-weight/lower-reps, lower-weight/higher-reps/higher-e1RM, equal e1RM, invalid sets, and missing history', () => {
    const history = makeHistoryEntry([
      { id: '1', weight: '100', reps: '6', done: true }, // e1RM = 120.0
    ], 'prev');

    // Missing previous-session data -> null
    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '100', reps: '8', done: true }],
        null
      )
    ).toBeNull();

    // Incomplete or invalid sets today -> null
    expect(
      compareExercisePerformanceToPrevious(
        [
          { id: 't1', weight: '110', reps: '10', done: false },
          { id: 't2', weight: '0', reps: '12', done: true },
          { id: 't3', weight: '-20', reps: '5', done: true },
        ],
        history
      )
    ).toBeNull();

    // Higher weight with lower reps AND higher e1RM (110 x 5 = 128.3 > 120.0) -> exceeding
    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '110', reps: '5', done: true }],
        history
      )
    ).toBe('exceeding');

    // Higher weight with lower reps AND lower e1RM (105 x 1 = 105.0 < 120.0) -> below
    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '105', reps: '1', done: true }],
        history
      )
    ).toBe('below');

    // Lower weight with higher reps AND higher e1RM (95 x 8 = 120.3 > 120.0) -> exceeding
    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '95', reps: '8', done: true }],
        history
      )
    ).toBe('exceeding');

    // Equal e1RM (120 x 1 = 120.0 === 100 x 6 = 120.0) -> matching
    expect(
      compareExercisePerformanceToPrevious(
        [{ id: 't1', weight: '120', reps: '1', done: true }],
        history
      )
    ).toBe('matching');
  });

  it('getProgrammedFinishStatus evaluates strictly programmed sets and ignores extra manual sets', () => {
    const partial = getProgrammedFinishStatus(testRoutine, {
      'a-bench': [
        { id: 'b1', weight: '80', reps: '8', done: true },
        { id: 'b2', weight: '80', reps: '8', done: false },
      ],
      'a-row': [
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

    // All programmed sets complete + 1 extra incomplete manual set -> NOT incomplete
    const completeWithManualExtra = getProgrammedFinishStatus(testRoutine, {
      'a-bench': [
        { id: 'b1', weight: '80', reps: '8', done: true },
        { id: 'b2', weight: '80', reps: '8', done: true },
        { id: 'b3-extra', weight: '', reps: '', done: false },
      ],
      'a-row': [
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

    // Deleting a programmed row below ex.prescribedSets leaves remaining > 0
    const fewerRowsThanProgrammed = getProgrammedFinishStatus(testRoutine, {
      'a-bench': [{ id: 'b1', weight: '80', reps: '8', done: true }],
      'a-row': [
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

  it('tracks latestLoggedSessionByExercise for zero-completed-set and mixed sessions without inflating frequency, volume, sets, PRs, or muscle analytics', () => {
    const defsMap = createExerciseDefinitionMap(testDefs);
    const baselineLogs = [
      makeTestSessionLog({
        id: 'log-1-older',
        routineId: 'w-test',
        date: '2026-10-01',
        complete: true,
        durationMinutes: 45,
        sets: {
          'ex-bench': [
            { id: 'b1', weight: '100', reps: '6', done: true }, // 600kg, e1RM 120
            { id: 'b2', weight: '80', reps: '8', done: false }, // incomplete row in mixed session
          ],
          'ex-row': [
            { id: 'r1', weight: '70', reps: '10', done: true }, // 700kg
          ],
        },
      }),
    ];

    const baselineIndex = buildFitnessIndex(baselineLogs, defsMap, '2026-10-20');

    // Newer completed workout has ex-row completed, but ex-bench logged ONLY incomplete sets (even with higher weight 200x5)
    // Plus an incomplete workout (complete: false) and a future-dated workout that must NOT enter latestLoggedSessionByExercise
    const expandedLogs = [
      ...baselineLogs,
      makeTestSessionLog({
        id: 'log-2-newer-zero-done-bench',
        routineId: 'w-test',
        date: '2026-10-12',
        complete: true,
        durationMinutes: 40,
        sets: {
          'ex-bench': [
            { id: 'b-inc-1', weight: '200', reps: '5', done: false },
            { id: 'b-inc-2', weight: '180', reps: '5', done: false },
          ],
          'ex-row': [
            { id: 'r2', weight: '75', reps: '10', done: true },
          ],
        },
      }),
      makeTestSessionLog({
        id: 'log-3-incomplete-session',
        routineId: 'w-test',
        date: '2026-10-15',
        complete: false,
        durationMinutes: 0,
        sets: {
          'ex-bench': [{ id: 'b-draft', weight: '220', reps: '5', done: true }],
        },
      }),
      makeTestSessionLog({
        id: 'log-4-future-session',
        routineId: 'w-test',
        date: '2026-10-25',
        complete: true,
        durationMinutes: 30,
        sets: {
          'ex-bench': [{ id: 'b-future', weight: '250', reps: '5', done: true }],
        },
      }),
    ];

    const index = buildFitnessIndex(expandedLogs, defsMap, '2026-10-20');

    // Mixed older session preserved both completed-only `sets` and all `loggedSets` in order
    const benchHistory = selectHistoryForExercise(index, 'ex-bench');
    expect(benchHistory).toHaveLength(1);
    expect(benchHistory[0].logId).toBe('log-1-older');
    expect(benchHistory[0].sets).toHaveLength(1);
    expect(benchHistory[0].loggedSets).toHaveLength(2);
    expect(benchHistory[0].loggedSets?.map((s) => s.id)).toEqual(['b1', 'b2']);

    // Latest logged session for ex-bench MUST be log-2-newer-zero-done-bench (NOT log-1-older, log-3, or log-4)
    const latestBench = selectLatestForExercise(index, 'ex-bench');
    expect(latestBench).not.toBeNull();
    expect(latestBench?.logId).toBe('log-2-newer-zero-done-bench');
    expect(latestBench?.date).toBe('2026-10-12');
    expect(latestBench?.sets).toEqual([]);
    expect(latestBench?.loggedSets?.map((s) => s.id)).toEqual(['b-inc-1', 'b-inc-2']);
    expect(latestBench?.doneSetsCount).toBe(0);
    expect(latestBench?.volume).toBe(0);
    expect(latestBench?.maxW).toBe(0);
    expect(latestBench?.maxE1RM).toBe(0);
    expect(selectBestPreviousSet(latestBench)).toBeNull();

    // Independent all-time Weight PR remains from log-1-older (never replaced by 200x5 incomplete or future/incomplete sessions)
    expect(selectExerciseWeightPR(index, 'ex-bench')?.weight).toBe(100);
    expect(index.e1RMPRsMap.get('ex-bench')?.maxEpley).toBeCloseTo(calculateE1RM(100, 6), 5);

    // Zero-completed-set bench entry in log-2 MUST NOT inflate frequency, volume, completed sets, PRs, or chest muscle analytics
    expect(index.frequencyByExercise.find((e) => e.exerciseDefinitionId === 'ex-bench')?.count).toBe(1);
    expect(index.volumeByExercise.get('ex-bench')).toBe(baselineIndex.volumeByExercise.get('ex-bench'));
    expect(index.volumeByMuscle.Chest).toBe(baselineIndex.volumeByMuscle.Chest);
    expect(index.setsByMuscle.Chest).toBe(baselineIndex.setsByMuscle.Chest);
    expect(index.frequencyByMuscle.Chest).toBe(baselineIndex.frequencyByMuscle.Chest);
    expect(index.muscleStimulusByDate['2026-10-12']?.chest || 0).toBe(0);
    // All completed sets on 2026-10-12 belong solely to Back ('ex-row': 1 done set), not Bench
    expect(index.completedSetsByDate['2026-10-12']).toBe(1);
    expect(index.lifetimeStats.totalSets).toBe(baselineIndex.lifetimeStats.totalSets + 1);
    expect(index.lifetimeStats.totalVolume).toBe(baselineIndex.lifetimeStats.totalVolume + 750);
  });
});

describe('SessionView Refinement — Done Focus Retention, Enter Navigation, Intelligence & Finish Safety', () => {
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
    onCardCommit?: (assignmentKey: string) => void
  ) {
    const mockCtx = makeSessionMockFitness(fitnessOverrides);
    act(() => {
      root.render(
        <FitnessContext.Provider value={mockCtx}>
          <FitnessDerivedProvider>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView routineId="w-test" onExit={onExit} onCardCommit={onCardCommit} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    });
    return mockCtx;
  }

  it('retains Weight->Reps and Reps->next Reps keyboard navigation, preserves native Done IME on final set, and keeps focus on Done button without auto-expanding', async () => {
    renderSession();

    const benchPanel = () => container.querySelector('#exercise-panel-a-bench')!;
    const rowPanel = () => container.querySelector('#exercise-panel-a-row');

    expect(benchPanel()).not.toBeNull();
    expect(rowPanel()).toBeNull();

    // 1. Clicking Done keeps focus on the Done button, does NOT move focus to Weight, and does NOT auto-expand next exercise
    const benchDone1 = benchPanel().querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      benchDone1.focus();
      benchDone1.click();
    });
    expect(document.activeElement).toBe(benchDone1);
    expect(benchPanel()).not.toBeNull();
    expect(rowPanel()).toBeNull();

    // Completing final programmed set on Ex 1 also keeps focus on Done and does NOT expand Ex 2
    const benchDone2 = benchPanel().querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      benchDone2.focus();
      benchDone2.click();
    });
    expect(document.activeElement).toBe(benchDone2);
    expect(rowPanel()).toBeNull();

    // Toggling Done back to incomplete leaves focus on that Done button
    const benchUndo2 = benchPanel().querySelectorAll('button[aria-label="Mark set incomplete"]')[1] as HTMLButtonElement;
    act(() => {
      benchUndo2.focus();
      benchUndo2.click();
    });
    expect(document.activeElement).toBe(benchUndo2);

    // 2. Weight Enter -> focuses same set Reps (prevents default), does NOT mark Done
    const w1 = benchPanel().querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
    const r1 = benchPanel().querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
    let weightEnterNotPrevented = true;
    act(() => {
      w1.focus();
      weightEnterNotPrevented = dispatchKeyDown(w1, 'Enter');
    });
    expect(weightEnterNotPrevented).toBe(false);
    expect(document.activeElement).toBe(r1);
    expect(benchPanel().querySelectorAll('button[aria-label="Mark set incomplete"]').length).toBe(1);

    // 3. Reps Enter on Set 1 -> focuses Set 2 Reps (prevents default)
    const r2 = benchPanel().querySelector('input[aria-label="Set 2 reps"]') as HTMLInputElement;
    let repsEnterNotPrevented = true;
    act(() => {
      repsEnterNotPrevented = dispatchKeyDown(r1, 'Enter');
    });
    expect(repsEnterNotPrevented).toBe(false);
    expect(document.activeElement).toBe(r2);

    // 4. Reps Enter on last set of Ex 1 -> expands Ex 2 (collapsing Ex 1) & focuses Ex 2 Set 1 Reps
    let crossExNotPrevented = true;
    await act(async () => {
      crossExNotPrevented = dispatchKeyDown(r2, 'Enter');
    });
    expect(crossExNotPrevented).toBe(false);
    expect(container.querySelector('button[aria-controls="exercise-panel-a-bench"]')?.getAttribute('aria-expanded')).toBe('false');
    expect(rowPanel()).not.toBeNull();
    const rowR1 = rowPanel()!.querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
    expect(document.activeElement).toBe(rowR1);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(container.querySelector('#exercise-panel-a-bench')).toBeNull();

    // 5. Final workout Reps field: Enter does NOT preventDefault (native IME Done preserved) and does NOT jump to Finish/Exit
    const rowR2 = rowPanel()!.querySelector('input[aria-label="Set 2 reps"]') as HTMLInputElement;
    expect(rowR2.getAttribute('enterkeyhint')).toBe('done');
    let finalEnterNotPrevented = false;
    act(() => {
      rowR2.focus();
      finalEnterNotPrevented = dispatchKeyDown(rowR2, 'Enter');
    });
    expect(finalEnterNotPrevented).toBe(true);
    const finishBtn = container.querySelector('[data-testid="session-finish-button"]');
    const exitBtn = container.querySelector('button[aria-label="Exit session"]');
    expect(document.activeElement).toBe(rowR2);
    expect(document.activeElement).not.toBe(finishBtn);
    expect(document.activeElement).not.toBe(exitBtn);
  });

  it('keeps Weight decimal and Reps numeric inputModes, avoids sticky GPU promotion, and honors manual collapse without reopening', async () => {
    renderSession();

    const stickyHeader = container.querySelector('.session-sticky-header') as HTMLElement;
    expect(stickyHeader.className).not.toContain('transform-gpu');
    expect(stickyHeader.className).not.toContain('will-change-transform');

    const benchPanel = container.querySelector('#exercise-panel-a-bench')!;
    const w1 = benchPanel.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
    const r1 = benchPanel.querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
    expect(w1.getAttribute('inputmode')).toBe('decimal');
    expect(r1.getAttribute('inputmode')).toBe('numeric');

    // Collapsed card (a-row) shows subordinate note and zero Coach Tip buttons
    expect(container.textContent).toContain('Pull to lower sternum without jerking');
    expect(container.querySelectorAll('button[aria-label="Get Coach tip"]').length).toBe(1);

    // Manual collapse stays collapsed (auto-expand only runs once per workout load)
    const benchHeaderBtn = container.querySelector('button[aria-controls="exercise-panel-a-bench"]') as HTMLButtonElement;
    await act(async () => {
      benchHeaderBtn.click();
    });
    expect(benchHeaderBtn.getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 260));
    });
    expect(container.querySelector('#exercise-panel-a-bench')).toBeNull();
    expect(container.querySelectorAll('button[aria-label="Get Coach tip"]').length).toBe(0);
  });

  it('distinguishes missing prior session from prior session with no completed sets, renders Weight PR & e1RM comparison labels, and isolates Coach Tip commits', async () => {
    const commitCounts: Record<string, number> = {};
    const onCardCommit = (assignmentKey: string) => {
      commitCounts[assignmentKey] = (commitCounts[assignmentKey] || 0) + 1;
    };

    const priorLogs = {
      '2026-10-08_w-test_older': makeTestSessionLog({
        id: '2026-10-08_w-test_older',
        routineId: 'w-test',
        date: '2026-10-08',
        complete: true,
        durationMinutes: 40,
        sets: {
          // Row had a valid PR/performance in an older session, superseded on 2026-10-10 by an incomplete-only entry
          'ex-row': [{ id: 'r-old', weight: '90', reps: '8', done: true }],
        },
      }),
      '2026-10-10_w-test_newer': makeTestSessionLog({
        id: '2026-10-10_w-test_newer',
        routineId: 'w-test',
        date: '2026-10-10',
        complete: true,
        durationMinutes: 45,
        sets: {
          // Mixed session: completed + incomplete sets in original order
          'ex-bench': [
            { id: 'p1', weight: '100', reps: '6', done: true }, // e1RM 120.0, Weight PR 100
            { id: 'p2', weight: '140', reps: '5', done: false }, // incomplete heavier row ignored for Previous best & comparison
            { id: 'p3', weight: '80', reps: '8', done: true },
          ],
          // Newer completed workout logged ONLY incomplete sets for Barbell Row -> must supersede 2026-10-08 without falling back
          'ex-row': [
            { id: 'r1', weight: '60', reps: '10', done: false },
          ],
        },
      }),
    };

    renderSession({ logs: priorLogs }, vi.fn(), onCardCommit);

    const benchPanel = container.querySelector('#exercise-panel-a-bench')!;
    expect(benchPanel.textContent).toContain('Previous best: 100kg × 6');
    expect(benchPanel.textContent).not.toContain('Previous best: 140kg');
    expect(benchPanel.textContent).toContain('Weight PR: 100kg × 6');
    expect(benchPanel.querySelector('[data-testid="perf-comparison-a-bench"]')).toBeNull();

    // Expand historical breakdown: shows ALL 3 logged rows (completed + incomplete) in original order
    const togglePrevBtn = benchPanel.querySelector('button[aria-controls="exercise-prev-sets-a-bench"]') as HTMLButtonElement;
    expect(togglePrevBtn.textContent).toContain('3 sets');
    act(() => {
      togglePrevBtn.click();
    });
    const benchPrevBreakdown = container.querySelector('#exercise-prev-sets-a-bench')!.textContent || '';
    expect(benchPrevBreakdown).toContain('Set 1: 100kg × 6');
    expect(benchPrevBreakdown).toContain('Set 2: 140kg × 5 (incomplete)');
    expect(benchPrevBreakdown).toContain('Set 3: 80kg × 8');

    // Log 95kg x 8 (lower weight than 100kg, higher e1RM 120.3 > 120.0) -> Stronger vs last (incomplete 140x5 ignored)
    const w1 = benchPanel.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
    const r1 = benchPanel.querySelector('input[aria-label="Set 1 reps"]') as HTMLInputElement;
    act(() => {
      setInputValue(w1, '95');
      setInputValue(r1, '8');
    });
    act(() => {
      (benchPanel.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement).click();
    });
    expect(benchPanel.querySelector('[data-testid="perf-comparison-a-bench"]')!.textContent).toBe('Stronger vs last');

    // Coach Tip inside Bench Press must not re-render collapsed Barbell Row
    const rowCommitsBefore = commitCounts['a-row'] || 0;
    const coachBtn = benchPanel.querySelector('button[aria-label="Get Coach tip"]') as HTMLButtonElement;
    await act(async () => {
      coachBtn.click();
      await Promise.resolve();
    });
    expect(commitCounts['a-row'] || 0).toBe(rowCommitsBefore);

    // Expand Barbell Row: newer session exists with zero completed sets -> supersedes 2026-10-08,
    // shows "Prior session logged · No completed sets", NO stale comparison, keeps older Weight PR (90kg x 8), keeps breakdown expandable!
    act(() => {
      (container.querySelector('button[aria-controls="exercise-panel-a-row"]') as HTMLButtonElement).click();
    });
    const rowPanel = container.querySelector('#exercise-panel-a-row')!;
    expect(rowPanel.textContent).not.toContain('No prior session');
    expect(rowPanel.textContent).not.toContain('Previous best: 90kg');
    expect(rowPanel.textContent).toContain('Prior session logged · No completed sets');
    expect(rowPanel.textContent).toContain('Weight PR: 90kg × 8');
    expect(rowPanel.querySelector('[data-testid="perf-comparison-a-row"]')).toBeNull();
    const rowTogglePrev = rowPanel.querySelector('button[aria-controls="exercise-prev-sets-a-row"]') as HTMLButtonElement;
    expect(rowTogglePrev).not.toBeNull();
    act(() => {
      rowTogglePrev.click();
    });
    expect(container.querySelector('#exercise-prev-sets-a-row')!.textContent).toContain('Set 1: 60kg × 10 (incomplete)');
  });

  it('keeps exercise-card programmed completion at 2/2 Done with extra incomplete set, updates LOGGED progress across add/complete/delete, and shows summary Total Volume', async () => {
    const mockAddLog = vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false });
    renderSession({ addLog: mockAddLog });

    // Direct calculation checks on the exact completed-set fixtures
    expect(
      calculateSetsVolume([
        { id: 'b1', weight: '100', reps: '8', done: true },
        { id: 'b2', weight: '100', reps: '8', done: true },
        { id: 'r1', weight: '60', reps: '10', done: true },
        { id: 'r2', weight: '60', reps: '10', done: true },
      ])
    ).toBe(2800);
    expect(
      calculateSetsVolume([
        { id: 'b1', weight: '100', reps: '8', done: true },
        { id: 'b2', weight: '100', reps: '8', done: true },
        { id: 'b3', weight: '50', reps: '10', done: true },
        { id: 'r1', weight: '60', reps: '10', done: true },
        { id: 'r2', weight: '60', reps: '10', done: true },
      ])
    ).toBe(3300);

    // Complete all 4 programmed sets (Bench: 100x8 + 100x8 = 1600, Row: 60x10 + 60x10 = 1200 => 2800kg)
    const benchPanel = () => container.querySelector('#exercise-panel-a-bench')!;
    const benchW = benchPanel().querySelectorAll('input[aria-label$="weight"]') as NodeListOf<HTMLInputElement>;
    const benchR = benchPanel().querySelectorAll('input[aria-label$="reps"]') as NodeListOf<HTMLInputElement>;
    act(() => {
      setInputValue(benchW[0], '100');
      setInputValue(benchR[0], '8');
      setInputValue(benchW[1], '100');
      setInputValue(benchR[1], '8');
    });
    act(() => {
      (benchPanel().querySelectorAll('button[aria-label="Mark set complete"]')[0] as HTMLButtonElement).click();
    });
    act(() => {
      (benchPanel().querySelectorAll('button[aria-label="Mark set complete"]')[0] as HTMLButtonElement).click();
    });

    // Add 1 extra manual INCOMPLETE set on Bench Press -> Bench card MUST still read 2/2 Done & completed styling while header is 2/5 LOGGED
    const addBenchSet = Array.from(benchPanel().querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add Additional Set')
    )!;
    act(() => {
      addBenchSet.click();
    });
    const benchCardHeaderBtn = container.querySelector('button[aria-controls="exercise-panel-a-bench"]')!;
    expect(benchCardHeaderBtn.textContent).toContain('2/2 Done');
    expect(benchCardHeaderBtn.querySelector('svg.text-emerald-500')).not.toBeNull();
    expect(container.textContent).toContain('2/5 LOGGED');
    const progressBar = () => container.querySelector('[role="progressbar"][aria-label="Logged set progress"]')!;
    expect(progressBar().getAttribute('aria-valuenow')).toBe('2');
    expect(progressBar().getAttribute('aria-valuemax')).toBe('5');

    // Manually expand Row and complete its 2 programmed sets
    act(() => {
      (container.querySelector('button[aria-controls="exercise-panel-a-row"]') as HTMLButtonElement).click();
    });
    const rowPanel = () => container.querySelector('#exercise-panel-a-row')!;
    const rowW = rowPanel().querySelectorAll('input[aria-label$="weight"]') as NodeListOf<HTMLInputElement>;
    const rowR = rowPanel().querySelectorAll('input[aria-label$="reps"]') as NodeListOf<HTMLInputElement>;
    act(() => {
      setInputValue(rowW[0], '60');
      setInputValue(rowR[0], '10');
      setInputValue(rowW[1], '60');
      setInputValue(rowR[1], '10');
    });
    act(() => {
      (rowPanel().querySelectorAll('button[aria-label="Mark set complete"]')[0] as HTMLButtonElement).click();
    });
    act(() => {
      (rowPanel().querySelectorAll('button[aria-label="Mark set complete"]')[0] as HTMLButtonElement).click();
    });

    // All programmed sets complete + 1 extra incomplete set -> logged bar 4/5 LOGGED, Finish is READY, Bench stays 2/2 Done
    const finishBtn = () => container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
    expect(container.textContent).toContain('4/5 LOGGED');
    expect(container.querySelector('button[aria-controls="exercise-panel-a-bench"]')!.textContent).toContain('2/2 Done');
    expect(finishBtn().getAttribute('data-finish-ready')).toBe('true');

    // Complete extra manual set (50kg x 10 = +500kg => 3300kg), verify 5/5 LOGGED, delete a temporary manual 4th set to verify delete progress update
    act(() => {
      (container.querySelector('button[aria-controls="exercise-panel-a-bench"]') as HTMLButtonElement).click();
    });
    const extraW = benchPanel().querySelector('input[aria-label="Set 3 weight"]') as HTMLInputElement;
    const extraR = benchPanel().querySelector('input[aria-label="Set 3 reps"]') as HTMLInputElement;
    act(() => {
      setInputValue(extraW, '50');
      setInputValue(extraR, '10');
    });
    act(() => {
      (benchPanel().querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain('5/5 LOGGED');
    expect(progressBar().getAttribute('aria-valuenow')).toBe('5');
    expect(progressBar().getAttribute('aria-valuemax')).toBe('5');

    // Add & delete a 4th incomplete manual row -> LOGGED updates 5/6 -> 5/5 cleanly
    act(() => {
      Array.from(benchPanel().querySelectorAll('button')).find((b) => b.textContent?.includes('Add Additional Set'))!.click();
    });
    expect(container.textContent).toContain('5/6 LOGGED');
    const delBtns = benchPanel().querySelectorAll('button[aria-label="Delete this set"]');
    await act(async () => {
      (delBtns[3] as HTMLButtonElement).click();
    });
    expect(container.textContent).toContain('5/5 LOGGED');
    expect(progressBar().getAttribute('aria-valuenow')).toBe('5');
    expect(progressBar().getAttribute('aria-valuemax')).toBe('5');
    expect(finishBtn().getAttribute('data-finish-ready')).toBe('true');

    await act(async () => {
      finishBtn().click();
      finishBtn().click(); // double-submit guard
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(mockAddLog).toHaveBeenCalledTimes(1);

    // Summary reports programmed 4/4 Sets Done (NOT 5/5), Target Achieved, Performance before Duration, and displays 3.3k Total Volume
    const text = container.textContent || '';
    expect(text).toContain('Session Cleared');
    expect(text).toContain('4/4');
    expect(text).toContain('Target Achieved');
    expect(text).not.toContain('5/5');
    expect(text.indexOf('Total Volume')).toBeLessThan(text.indexOf('Duration:'));

    await vi.waitFor(
      () => {
        expect(container.textContent).toContain('3.3k');
      },
      { timeout: 2000 }
    );
  });

  it('requires early-finish confirmation when fewer rows than programmed exist and routes Retry Finish through confirmation guard when programmed state changes', async () => {
    const failingAddLog = vi.fn().mockRejectedValueOnce(new Error('Storage failed')).mockResolvedValue({
      success: true,
      localPersisted: true,
      cloudPersisted: false,
      cloudAttempted: false,
    });
    renderSession({ addLog: failingAddLog });

    // Complete 1 set on Bench Press and delete row 2 so Bench has 1 row (< programmed 2)
    const benchPanel = () => container.querySelector('#exercise-panel-a-bench')!;
    act(() => {
      (benchPanel().querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement).click();
    });
    const delBtns = benchPanel().querySelectorAll('button[aria-label="Delete this set"]');
    await act(async () => {
      (delBtns[1] as HTMLButtonElement).click();
    });
    expect(benchPanel().querySelectorAll('input[placeholder="kg"]').length).toBe(1);

    // Expand Row and complete both Row sets -> 3/4 programmed sets done (missing 1 programmed row on Bench)
    act(() => {
      (container.querySelector('button[aria-controls="exercise-panel-a-row"]') as HTMLButtonElement).click();
    });
    const rowPanel = () => container.querySelector('#exercise-panel-a-row')!;
    act(() => {
      (rowPanel().querySelectorAll('button[aria-label="Mark set complete"]')[0] as HTMLButtonElement).click();
    });
    act(() => {
      (rowPanel().querySelectorAll('button[aria-label="Mark set complete"]')[0] as HTMLButtonElement).click();
    });

    const finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
    expect(finishBtn.getAttribute('data-finish-ready')).toBe('false');

    // Click Finish -> opens dialog with 3/4 completed & 1 remaining -> click Finish Anyway -> fails addLog
    act(() => {
      finishBtn.click();
    });
    const dialog1 = document.body.querySelector('[role="dialog"]');
    expect(dialog1).not.toBeNull();
    expect(dialog1!.textContent).toContain('3/4');
    await act(async () => {
      Array.from(dialog1!.querySelectorAll('button')).find((b) => b.textContent?.includes('Finish Anyway'))!.click();
      await new Promise((r) => setTimeout(r, 260));
    });

    expect(failingAddLog).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('SESSION FINISH FAILED');
    expect(localStorage.getItem('gl_active_session')).not.toBeNull();

    // Retry Finish while still incomplete MUST NOT bypass confirmation
    const retryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry Finish')
    )!;
    act(() => {
      retryBtn.click();
    });
    const dialog2 = document.body.querySelector('[role="dialog"]');
    expect(dialog2).not.toBeNull();
    expect(failingAddLog).toHaveBeenCalledTimes(1);

    // Return, restore the missing programmed row & complete it -> Retry Finish now proceeds directly without dialog!
    await act(async () => {
      Array.from(dialog2!.querySelectorAll('button')).find((b) => b.textContent?.includes('Return to Session'))!.click();
      await new Promise((r) => setTimeout(r, 260));
    });
    act(() => {
      (container.querySelector('button[aria-controls="exercise-panel-a-bench"]') as HTMLButtonElement).click();
    });
    const addBenchSet = Array.from(benchPanel().querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Add Additional Set')
    )!;
    act(() => {
      addBenchSet.click();
    });
    act(() => {
      (benchPanel().querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement).click();
    });

    await act(async () => {
      const retryAfterComplete = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Retry Finish')
      )!;
      retryAfterComplete.click();
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(failingAddLog).toHaveBeenCalledTimes(2);
    expect(container.textContent).toContain('Session Cleared');
    expect(container.textContent).toContain('4/4');
    expect(container.textContent).toContain('Target Achieved');
  });

  it('disables StatCard reveal and completion transitions under prefers-reduced-motion', async () => {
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
      act(() => {
        root.render(
          <MotionConfig reducedMotion="always">
            <FitnessContext.Provider value={makeSessionMockFitness()}>
              <FitnessDerivedProvider>
                <ActiveSessionProvider>
                  <ConfirmProvider>
                    <SessionView
                      routineId={testRoutine.id}
                      onExit={vi.fn()}
                    />
                  </ConfirmProvider>
                </ActiveSessionProvider>
              </FitnessDerivedProvider>
            </FitnessContext.Provider>
          </MotionConfig>
        );
      });
      const finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      act(() => {
        finishBtn.click();
      });
      await act(async () => {
        Array.from(document.body.querySelectorAll('button'))
          .find((b) => b.textContent?.includes('Finish Anyway'))!
          .click();
      });
      expect(container.textContent).toContain('Session Cleared');
      expect(container.querySelectorAll('.animate-stat-reveal').length).toBe(0);
      expect(container.querySelectorAll('[data-countup-animating="true"]').length).toBe(0);
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });

  it('produces accurate summary Sets Done, status, and Total Volume for extra incomplete set, one incomplete programmed set, and complete->fail->uncheck Retry Finish', async () => {
    // Subcase A: All programmed complete (100x8, 100x8, 60x10, 60x10 = 2.8k) + 1 extra INCOMPLETE manual set (50x10, done: false)
    const setsA: SetLog[] = [
      { id: 'b1', weight: '100', reps: '8', done: true },
      { id: 'b2', weight: '100', reps: '8', done: true },
      { id: 'b3', weight: '50', reps: '10', done: false },
      { id: 'r1', weight: '60', reps: '10', done: true },
      { id: 'r2', weight: '60', reps: '10', done: true },
    ];
    // Incomplete manual set contributes 0 volume -> exact volume is 2800kg
    expect(calculateSetsVolume(setsA)).toBe(2800);

    const addLogA = vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false });
    localStorage.setItem(
      'gl_active_session',
      JSON.stringify({
        draftSchemaVersion: 2,
        routineId: 'w-test',
        startTime: Date.now() - 60000,
        routineSnapshot: { name: 'Upper Test', type: 'push' },
        sessionSets: {
          'a-bench': setsA.slice(0, 3),
          'a-row': setsA.slice(3, 5),
        },
      })
    );
    renderSession({ addLog: addLogA });
    const finishBtnA = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
    expect(finishBtnA.getAttribute('data-finish-ready')).toBe('true');
    await act(async () => {
      finishBtnA.click();
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
    expect(addLogA).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('4/4');
    expect(container.textContent).toContain('Target Achieved');
    await vi.waitFor(
      () => {
        expect(container.textContent).toContain('2.8k');
      },
      { timeout: 2000 }
    );

    // Subcase B: One programmed set incomplete (3/4, 2.2k) -> early-finish dialog -> Finish Anyway -> Partial Session
    act(() => {
      root.unmount();
    });
    localStorage.clear();
    root = createRoot(container);
    const addLogB = vi.fn().mockResolvedValue({ success: true, localPersisted: true, cloudPersisted: false, cloudAttempted: false });
    localStorage.setItem(
      'gl_active_session',
      JSON.stringify({
        draftSchemaVersion: 2,
        routineId: 'w-test',
        startTime: Date.now() - 60000,
        routineSnapshot: { name: 'Upper Test', type: 'push' },
        sessionSets: {
          'a-bench': [
            { id: 'b1', weight: '100', reps: '8', done: true },
            { id: 'b2', weight: '100', reps: '8', done: true },
          ],
          'a-row': [
            { id: 'r1', weight: '60', reps: '10', done: true },
            { id: 'r2', weight: '60', reps: '10', done: false },
          ],
        },
      })
    );
    renderSession({ addLog: addLogB });
    const finishBtnB = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
    expect(finishBtnB.getAttribute('data-finish-ready')).toBe('false');
    act(() => {
      finishBtnB.click();
    });
    const dialogB = document.body.querySelector('[role="dialog"]');
    expect(dialogB).not.toBeNull();
    expect(dialogB!.textContent).toContain('3/4');
    await act(async () => {
      Array.from(dialogB!.querySelectorAll('button')).find((b) => b.textContent?.includes('Finish Anyway'))!.click();
      await new Promise((r) => setTimeout(r, 260));
    });
    expect(container.textContent).toContain('3/4');
    expect(container.textContent).toContain('Partial Session');
    await vi.waitFor(
      () => {
        expect(container.textContent).toContain('2.2k');
      },
      { timeout: 2000 }
    );

    // Subcase C: Initially complete -> Finish fails -> user unchecks a programmed set -> Retry Finish triggers confirmation
    act(() => {
      root.unmount();
    });
    localStorage.clear();
    root = createRoot(container);
    const addLogC = vi.fn().mockRejectedValueOnce(new Error('Disk full')).mockResolvedValue({
      success: true,
      localPersisted: true,
      cloudPersisted: false,
      cloudAttempted: false,
    });
    localStorage.setItem(
      'gl_active_session',
      JSON.stringify({
        draftSchemaVersion: 2,
        routineId: 'w-test',
        startTime: Date.now() - 60000,
        routineSnapshot: { name: 'Upper Test', type: 'push' },
        sessionSets: {
          'a-bench': [
            { id: 'b1', weight: '100', reps: '8', done: true },
            { id: 'b2', weight: '100', reps: '8', done: true },
          ],
          'a-row': [
            { id: 'r1', weight: '60', reps: '10', done: true },
            { id: 'r2', weight: '60', reps: '10', done: true },
          ],
        },
      })
    );
    renderSession({ addLog: addLogC });
    await act(async () => {
      (container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement).click();
    });
    expect(addLogC).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('SESSION FINISH FAILED');

    // Uncheck a set on Bench Press -> now 3/4 -> Retry Finish MUST ask for confirmation
    act(() => {
      (container.querySelector('#exercise-panel-a-bench button[aria-label="Mark set incomplete"]') as HTMLButtonElement).click();
    });
    act(() => {
      Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Retry Finish'))!.click();
    });
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull();
    expect(addLogC).toHaveBeenCalledTimes(1);
  });

  it('moves focus to header and marks exiting accordion panel inert/aria-hidden while preserving unsaved values across rapid toggles', async () => {
    renderSession();

    const benchToggle = container.querySelector('button[aria-controls="exercise-panel-a-bench"]') as HTMLButtonElement;
    const benchPanel = container.querySelector('#exercise-panel-a-bench') as HTMLElement;
    const w1 = benchPanel.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;

    act(() => {
      setInputValue(w1, '87.5');
      w1.focus();
    });
    expect(document.activeElement).toBe(w1);

    // Collapse programmatically while focus is inside the panel
    act(() => {
      benchToggle.click();
    });
    expect(benchToggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(benchToggle);

    const exitingPanel = container.querySelector('#exercise-panel-a-bench') as HTMLElement | null;
    if (exitingPanel) {
      expect(exitingPanel.hasAttribute('inert')).toBe(true);
      expect(exitingPanel.getAttribute('aria-hidden')).toBe('true');
      expect(exitingPanel.className).toContain('pointer-events-none');
    }

    // Rapid toggle back open without waiting for 160ms exit -> panel becomes active again & unsaved value persists
    act(() => {
      benchToggle.click();
    });
    const reopenedPanel = container.querySelector('#exercise-panel-a-bench') as HTMLElement;
    expect(reopenedPanel).not.toBeNull();
    expect(reopenedPanel.hasAttribute('inert')).toBe(false);
    expect(reopenedPanel.hasAttribute('aria-hidden')).toBe(false);
    const reopenedWeight = reopenedPanel.querySelector('input[aria-label="Set 1 weight"]') as HTMLInputElement;
    expect(reopenedWeight.value).toBe('87.5');

    // Full collapse unmounts cleanly after exit animation
    act(() => {
      benchToggle.click();
    });
    await act(async () => {
      await new Promise((r) => setTimeout(r, 260));
    });
    expect(container.querySelector('#exercise-panel-a-bench')).toBeNull();
  });
});
