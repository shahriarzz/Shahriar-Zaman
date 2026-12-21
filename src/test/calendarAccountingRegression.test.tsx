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
});
