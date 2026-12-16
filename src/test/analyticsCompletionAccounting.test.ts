// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { FitnessContext } from '../context/FitnessContext';
import { FitnessDerivedProvider } from '../context/FitnessDerivedContext';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { ExerciseDefinition, SessionLog } from '../types/fitness';
import { INITIAL_ROUTINES, createInitialProgram } from '../types/initialData';
import {
  createMockFitnessContext,
  makeTestAppState,
  makeTestExercise,
  makeTestSessionLog,
} from './testFixtures';

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

describe('Analytics Completion Accounting (Phase A4)', () => {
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

  it('computes completionRate strictly from completedSetsByDate / eligibleSetRowsByDate excluding incomplete and future sessions', () => {
    const todayDate = new Date();
    const fmt = (d: Date) => {
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${y}-${m}-${day}`;
    };
    const daysAgo = (n: number) => {
      const d = new Date(todayDate);
      d.setDate(d.getDate() - n);
      return fmt(d);
    };
    const daysAhead = (n: number) => {
      const d = new Date(todayDate);
      d.setDate(d.getDate() + n);
      return fmt(d);
    };

    const defs: ExerciseDefinition[] = [
      makeTestExercise({ id: 'bench', name: 'Barbell Bench Press', target: 'Chest', primaryMuscles: ['chest'], equipment: ['barbell'], loadMode: 'external' }),
    ];
    const activeProgram = createInitialProgram(daysAgo(10));

    // In [today - 27, today]:
    // Completed sessions: 12 set rows total, 9 done => exact rate 9/12 = 75%
    // Incomplete session: 8 rows (0 done) => MUST NOT enter numerator or denominator!
    // Future session (+5 days): 5 rows (5 done) => MUST NOT enter numerator or denominator!
    const logs: Record<string, SessionLog> = {
      'c-1': makeTestSessionLog({
        id: 'c-1',
        routineId: 'push-a',
        date: daysAgo(5),
        complete: true,
        durationMinutes: 45,
        sets: {
          bench: [
            { id: '1', weight: '100', reps: '5', done: true },
            { id: '2', weight: '100', reps: '5', done: true },
            { id: '3', weight: '100', reps: '5', done: true },
            { id: '4', weight: '100', reps: '5', done: false },
            { id: '5', weight: '100', reps: '5', done: true },
            { id: '6', weight: '100', reps: '5', done: false },
          ],
        },
      }),
      'c-2': makeTestSessionLog({
        id: 'c-2',
        routineId: 'push-b',
        date: daysAgo(2),
        complete: true,
        durationMinutes: 45,
        sets: {
          bench: [
            { id: '7', weight: '100', reps: '5', done: true },
            { id: '8', weight: '100', reps: '5', done: true },
            { id: '9', weight: '100', reps: '5', done: true },
            { id: '10', weight: '100', reps: '5', done: true },
            { id: '11', weight: '100', reps: '5', done: true },
            { id: '12', weight: '100', reps: '5', done: false },
          ],
        },
      }),
      'inc-1': makeTestSessionLog({
        id: 'inc-1',
        routineId: 'pull-a',
        date: daysAgo(1),
        complete: false,
        durationMinutes: 10,
        sets: {
          bench: Array.from({ length: 8 }, (_, idx) => ({
            id: `inc-${idx}`,
            weight: '80',
            reps: '8',
            done: false,
          })),
        },
      }),
      'fut-1': makeTestSessionLog({
        id: 'fut-1',
        routineId: 'push-a',
        date: daysAhead(5),
        complete: true,
        durationMinutes: 40,
        sets: {
          bench: Array.from({ length: 5 }, (_, idx) => ({
            id: `fut-${idx}`,
            weight: '120',
            reps: '5',
            done: true,
          })),
        },
      }),
    };

    const mockContext = createMockFitnessContext({
      logs,
      routines: INITIAL_ROUTINES,
      programs: [activeProgram],
      activeProgram,
      exerciseDefinitions: defs,
      appState: makeTestAppState({ cycleStart: daysAgo(10), weightLog: {} }),
    });

    let capturedData: ReturnType<typeof useFitnessDerivedData> | null = null;
    function Harness() {
      capturedData = useFitnessDerivedData();
      return null;
    }

    act(() => {
      root.render(
        React.createElement(
          FitnessContext.Provider,
          { value: mockContext },
          React.createElement(
            FitnessDerivedProvider,
            null,
            React.createElement(Harness, null)
          )
        )
      );
    });

    expect(capturedData).not.toBeNull();
    const completion = capturedData!.performanceScore.components.completion;
    expect(completion.available).toBe(true);
    expect(completion.sampleCount).toBe(12); // excludes 8 incomplete & 5 future
    expect(completion.score).toBe(75); // 9 / 12 = 75%
  });
});
