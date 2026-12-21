import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRoot, Root } from 'react-dom/client';
import { act } from 'react';
import { Calendar } from '../components/Calendar';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { buildFitnessIndex } from '../utils/fitnessDerivedSelectors';
import { Routine, SessionLog } from '../types/fitness';
import { makeTestExercise, makeTestSessionLog } from './testFixtures';

const mockFitnessState: {
  routines: Routine[];
  appState: { preferences: { unitSystem: 'metric'; distanceUnit: 'km' } };
} = {
  routines: [],
  appState: { preferences: { unitSystem: 'metric', distanceUnit: 'km' } },
};

let mockDerivedState: Record<string, unknown> = {};

vi.mock('../context/FitnessContext', () => ({
  useFitness: () => mockFitnessState,
}));

vi.mock('../hooks/useFitnessDerivedData', () => ({
  useFitnessDerivedData: () => mockDerivedState,
}));

function makeRoutine(id: string, name: string, type: Routine['type'] = 'push'): Routine {
  return {
    id,
    name,
    type,
    status: 'active',
    exerciseAssignments: [],
    createdAt: 1000,
    updatedAt: 1000,
  };
}

function setupCalendar(logs: SessionLog[], routines: Routine[], todayStr = '2026-06-15') {
  const bench = makeTestExercise({
    id: 'bench',
    name: 'Barbell Bench Press',
    loadMode: 'external',
    trackingMode: 'weight_reps',
    equipment: ['barbell'],
    target: 'Chest',
  });
  const defsMap = createExerciseDefinitionMap([bench]);
  const index = buildFitnessIndex(logs, defsMap, todayStr);
  const routineMap = new Map(routines.map((r) => [r.id, r]));

  mockFitnessState.routines = routines;
  mockDerivedState = {
    index,
    routineMap,
    programScheduleResolver: null,
    resolveExerciseMeta: (id: string) => index.exerciseMetaById.get(id),
    currentDate: new Date(`${todayStr}T12:00:00`),
  };
}

describe('Calendar Per-Session Accounting Regression', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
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

  async function renderAndClickDay(dayNumber: number) {
    await act(async () => {
      root.render(<Calendar />);
    });
    const dayButtons = Array.from(container.querySelectorAll('button')).filter(
      (b) => b.textContent?.trim().startsWith(String(dayNumber)) && b.getAttribute('aria-label')?.includes(String(dayNumber))
    );
    const target = dayButtons[0];
    expect(target).toBeDefined();
    await act(async () => {
      target.click();
    });
  }

  it('(a) shows actual completed/logged sets and partial status for a single incomplete mixed session', async () => {
    const push = makeRoutine('push', 'Push Day');
    const partialLog = makeTestSessionLog({
      id: 'partial-1',
      routineId: 'push',
      date: '2026-06-10',
      complete: false,
      durationMinutes: 22,
      routineSnapshot: { name: 'Push Day', type: 'push' },
      sets: {
        bench: [
          { id: 's1', weight: '100', reps: '5', setType: 'working', done: true },
          { id: 's2', weight: '100', reps: '5', setType: 'working', done: false },
          { id: 's3', weight: '100', reps: '5', setType: 'working', done: false },
        ],
      },
    });
    setupCalendar([partialLog], [push]);
    await renderAndClickDay(10);

    const text = container.textContent || '';
    expect(text).toContain('PARTIAL (1/3 SETS)');
    expect(text).toContain('Excluded from lifetime analytics');
    expect(container.querySelector('[data-testid="calendar-day-total"]')).toBeNull();
    const summary = container.querySelector('[data-testid="calendar-session-summary"]')?.textContent || '';
    expect(summary).toContain('500');
    expect(summary).toContain('22');
    expect(summary).toContain('1/3');
  });

  it('(b) keeps two completed sessions on the same date independent and labels combined totals as Day Total', async () => {
    const morning = makeRoutine('am', 'AM Bench', 'push');
    const evening = makeRoutine('pm', 'PM Volume', 'upper');
    const logAM = makeTestSessionLog({
      id: 'log-am',
      routineId: 'am',
      date: '2026-06-11',
      complete: true,
      durationMinutes: 35,
      routineSnapshot: { name: 'AM Bench', type: 'push' },
      sets: {
        bench: [
          { id: 's1', weight: '100', reps: '5', setType: 'working', done: true },
        ],
      },
    });
    const logPM = makeTestSessionLog({
      id: 'log-pm',
      routineId: 'pm',
      date: '2026-06-11',
      complete: true,
      durationMinutes: 55,
      routineSnapshot: { name: 'PM Volume', type: 'upper' },
      sets: {
        bench: [
          { id: 's2', weight: '80', reps: '10', setType: 'working', done: true },
          { id: 's3', weight: '80', reps: '10', setType: 'working', done: true },
        ],
      },
    });
    setupCalendar([logAM, logPM], [morning, evening]);
    await renderAndClickDay(11);

    const picker = container.querySelector('[data-testid="calendar-session-picker"]');
    expect(picker).not.toBeNull();
    const buttons = Array.from(picker!.querySelectorAll('button'));
    expect(buttons).toHaveLength(2);

    // Click AM Bench (500 kg, 1/1 sets, 35 min)
    await act(async () => {
      buttons.find((b) => b.textContent?.includes('AM Bench'))!.click();
    });
    const summaryAM = container.querySelector('[data-testid="calendar-session-summary"]')?.textContent || '';
    expect(summaryAM).toContain('500');
    expect(summaryAM).toContain('35');
    expect(summaryAM).toContain('1/1');

    // Click PM Volume (1.6k kg, 2/2 sets, 55 min)
    await act(async () => {
      buttons.find((b) => b.textContent?.includes('PM Volume'))!.click();
    });
    const summaryPM = container.querySelector('[data-testid="calendar-session-summary"]')?.textContent || '';
    expect(summaryPM).toContain('1.6k');
    expect(summaryPM).toContain('55');
    expect(summaryPM).toContain('2/2');

    // Day Total shows combined completed totals (2.1k kg, 3 completed sets)
    const dayTotal = container.querySelector('[data-testid="calendar-day-total"]')?.textContent || '';
    expect(dayTotal).toContain('Day Total');
    expect(dayTotal).toContain('2 completed');
    expect(dayTotal).toContain('2.1k');
    expect(dayTotal).toContain('3 (3 working)');
  });

  it('(c) separates completed and partial sessions on the same date without polluting Day Total', async () => {
    const push = makeRoutine('push', 'Main Session', 'push');
    const extra = makeRoutine('extra', 'Draft Session', 'custom');
    const completedLog = makeTestSessionLog({
      id: 'log-done',
      routineId: 'push',
      date: '2026-06-12',
      complete: true,
      durationMinutes: 45,
      routineSnapshot: { name: 'Main Session', type: 'push' },
      sets: {
        bench: [
          { id: 's1', weight: '100', reps: '10', setType: 'working', done: true },
        ],
      },
    });
    const partialLog = makeTestSessionLog({
      id: 'log-partial',
      routineId: 'extra',
      date: '2026-06-12',
      complete: false,
      durationMinutes: 15,
      routineSnapshot: { name: 'Draft Session', type: 'custom' },
      sets: {
        bench: [
          { id: 's2', weight: '60', reps: '10', setType: 'working', done: true },
          { id: 's3', weight: '60', reps: '10', setType: 'working', done: false },
        ],
      },
    });
    setupCalendar([completedLog, partialLog], [push, extra]);
    await renderAndClickDay(12);

    const picker = container.querySelector('[data-testid="calendar-session-picker"]')!;
    const buttons = Array.from(picker.querySelectorAll('button'));
    expect(buttons).toHaveLength(2);

    // Select partial session
    await act(async () => {
      buttons.find((b) => b.textContent?.includes('Draft Session'))!.click();
    });
    expect(container.textContent).toContain('PARTIAL (1/2 SETS)');
    const partialSummary = container.querySelector('[data-testid="calendar-session-summary"]')?.textContent || '';
    expect(partialSummary).toContain('600');
    expect(partialSummary).toContain('1/2');

    // Day Total includes ONLY the completed session (1k kg, 1 set)
    const dayTotal = container.querySelector('[data-testid="calendar-day-total"]')?.textContent || '';
    expect(dayTotal).toContain('1 completed · 1 partial');
    expect(dayTotal).toContain('1k');
    expect(dayTotal).toContain('1 (1 working)');
  });

  it('(d) renders a future-dated log with complete: true as FUTURE / EXCLUDED with no volume or executed-set summary', async () => {
    const push = makeRoutine('push', 'Future Push', 'push');
    const futureComplete = makeTestSessionLog({
      id: 'future-complete',
      routineId: 'push',
      date: '2026-06-20',
      complete: true,
      durationMinutes: 60,
      routineSnapshot: { name: 'Future Push', type: 'push' },
      sets: {
        bench: [
          { id: 's1', weight: '100', reps: '5', setType: 'working', done: true },
        ],
      },
    });
    setupCalendar([futureComplete], [push]);
    await renderAndClickDay(20);

    const text = container.textContent || '';
    expect(text).toContain('FUTURE / EXCLUDED');
    expect(text).toContain('Planned Exercise Breakdown');
    expect(text).toContain('1 planned');
    expect(text).not.toContain('COMPLETED SESSION');
    expect(text).not.toContain('PARTIAL');
    expect(text).not.toMatch(/1\s*\/\s*1\s*sets/i);
    expect(text).not.toContain('Session Volume');
    expect(text).not.toContain('Recorded Vol.');
    const breakdown = container.querySelector('[data-testid="calendar-exercise-breakdown"]')!;
    expect(breakdown.textContent).not.toMatch(/1\s*\/\s*1\s*sets/i);
    expect(breakdown.innerHTML).not.toContain('emerald');
    const plannedSet = container.querySelector('[data-testid="calendar-future-planned-set"]')!;
    expect(plannedSet.className).not.toContain('line-through');
    expect(plannedSet.className).not.toContain('border-zinc-700');
    expect(plannedSet.className).toContain('text-zinc-300');
    expect(container.querySelector('[data-testid="calendar-future-excluded-notice"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="calendar-session-summary"]')).toBeNull();
    expect(container.querySelector('[data-testid="calendar-day-total"]')).toBeNull();
  });

  it('(e) renders a future-dated incomplete log with completed set rows as FUTURE / EXCLUDED', async () => {
    const push = makeRoutine('push', 'Future Draft', 'push');
    const futureDraft = makeTestSessionLog({
      id: 'future-draft',
      routineId: 'push',
      date: '2026-06-21',
      complete: false,
      durationMinutes: 25,
      routineSnapshot: { name: 'Future Draft', type: 'push' },
      sets: {
        bench: [
          { id: 's1', weight: '80', reps: '8', setType: 'working', done: true },
          { id: 's2', weight: '80', reps: '8', setType: 'working', done: false },
        ],
      },
    });
    setupCalendar([futureDraft], [push]);
    await renderAndClickDay(21);

    const text = container.textContent || '';
    expect(text).toContain('FUTURE / EXCLUDED');
    expect(text).not.toContain('COMPLETED SESSION');
    expect(text).not.toContain('PARTIAL');
    expect(container.querySelector('[data-testid="calendar-future-excluded-notice"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="calendar-session-summary"]')).toBeNull();
    expect(container.querySelector('[data-testid="calendar-day-total"]')).toBeNull();
  });

  it('(f) labels all multiple logs on a future date as FUTURE / EXCLUDED without Day Total or volume', async () => {
    const am = makeRoutine('am', 'Future AM', 'push');
    const pm = makeRoutine('pm', 'Future PM', 'upper');
    const log1 = makeTestSessionLog({
      id: 'future-am',
      routineId: 'am',
      date: '2026-06-22',
      complete: true,
      durationMinutes: 40,
      routineSnapshot: { name: 'Future AM', type: 'push' },
      sets: {
        bench: [{ id: 's1', weight: '100', reps: '5', setType: 'working', done: true }],
      },
    });
    const log2 = makeTestSessionLog({
      id: 'future-pm',
      routineId: 'pm',
      date: '2026-06-22',
      complete: false,
      durationMinutes: 30,
      routineSnapshot: { name: 'Future PM', type: 'upper' },
      sets: {
        bench: [{ id: 's2', weight: '80', reps: '10', setType: 'working', done: true }],
      },
    });
    setupCalendar([log1, log2], [am, pm]);
    await renderAndClickDay(22);

    const pickerText = container.querySelector('[data-testid="calendar-session-picker"]')?.textContent || '';
    expect(pickerText).toContain('Future-dated · excluded');
    expect(pickerText).toContain('FUTURE / EXCLUDED');
    expect(pickerText).not.toContain('COMPLETE');
    expect(pickerText).not.toContain('PARTIAL');
    expect(pickerText).not.toContain('500');
    expect(pickerText).not.toContain('800');
    expect(container.querySelector('[data-testid="calendar-future-excluded-notice"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="calendar-session-summary"]')).toBeNull();
    expect(container.querySelector('[data-testid="calendar-day-total"]')).toBeNull();
  });
});
