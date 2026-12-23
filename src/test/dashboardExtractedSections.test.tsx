// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { DashboardBodyWeightSection } from '../components/dashboard/DashboardBodyWeightSection';
import { DashboardTodayProtocolSection } from '../components/dashboard/DashboardTodayProtocolSection';
import { ConfirmProvider } from '../context/ConfirmContext';
import { makeTestProgram, makeTestRoutine, makeTestRoutineExercise } from './testFixtures';
import type { ScheduledDayState } from '../utils/programSchedule';

function setInputValue(input: HTMLInputElement, value: string) {
  const nativeSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  nativeSetter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('Dashboard extracted components (DashboardBodyWeightSection & DashboardTodayProtocolSection)', () => {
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
    vi.restoreAllMocks();
  });

  describe('DashboardBodyWeightSection', () => {
    it('renders empty weight history, validates invalid input, and submits valid weight', async () => {
      const logWeight = vi.fn().mockResolvedValue(undefined);
      const deleteWeight = vi.fn().mockResolvedValue(undefined);

      root = createRoot(container);
      act(() => {
        root!.render(
          <ConfirmProvider>
            <DashboardBodyWeightSection
              weightSummary={{
                weightEntries: [],
                recentWeightLogs: [],
                sparklineData: null,
                currentWeight: '--',
                latestWeightDate: null,
                logWeight,
                deleteWeight,
              }}
              unitSystem="metric"
              unitLabel="kg"
            />
          </ConfirmProvider>
        );
      });

      expect(container.textContent).toContain('No Weight Records');
      expect(container.querySelector('[data-testid="bodyweight-freshness"]')?.textContent).toContain('No measurements yet');

      const input = container.querySelector('#quick-body-weight-input') as HTMLInputElement;
      const logBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Log') as HTMLButtonElement;

      // Invalid input shows error and does not call logWeight
      act(() => {
        setInputValue(input, 'abc');
      });
      await act(async () => {
        logBtn.click();
      });
      expect(logWeight).not.toHaveBeenCalled();
      expect(container.querySelector('#body-weight-error')).toBeTruthy();

      // Valid input calls logWeight with canonical kg value and clears input
      act(() => {
        setInputValue(input, '78.4');
      });
      await act(async () => {
        logBtn.click();
      });
      expect(logWeight).toHaveBeenCalledWith(78.4);
      expect(input.value).toBe('');
      expect(container.querySelector('#body-weight-error')).toBeNull();
    });

    it('requests confirmation before deleting a weight entry and respects cancel vs confirm', async () => {
      const logWeight = vi.fn().mockResolvedValue(undefined);
      const deleteWeight = vi.fn().mockResolvedValue(undefined);

      root = createRoot(container);
      act(() => {
        root!.render(
          <ConfirmProvider>
            <DashboardBodyWeightSection
              weightSummary={{
                weightEntries: [['2026-12-20', 78.2]],
                recentWeightLogs: [['2026-12-20', 78.2]],
                sparklineData: null,
                currentWeight: 78.2,
                latestWeightDate: '2026-12-20',
                logWeight,
                deleteWeight,
              }}
              unitSystem="metric"
              unitLabel="kg"
            />
          </ConfirmProvider>
        );
      });

      // Single-point marker renders
      expect(container.querySelectorAll('[data-testid="bodyweight-marker"]')).toHaveLength(1);

      const deleteBtn = container.querySelector('button[aria-label*="Delete weight entry"]') as HTMLButtonElement;
      expect(deleteBtn).toBeTruthy();

      // Open confirm dialog and cancel
      await act(async () => {
        deleteBtn.click();
      });
      const cancelBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'ABORT'
      ) as HTMLButtonElement;
      expect(cancelBtn).toBeTruthy();
      await act(async () => {
        cancelBtn.click();
      });
      expect(deleteWeight).not.toHaveBeenCalled();

      // Open confirm dialog and confirm deletion
      await act(async () => {
        deleteBtn.click();
      });
      const confirmBtn = Array.from(document.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Delete Entry'
      ) as HTMLButtonElement;
      expect(confirmBtn).toBeTruthy();
      await act(async () => {
        confirmBtn.click();
      });
      expect(deleteWeight).toHaveBeenCalledWith('2026-12-20');
    });
  });

  describe('DashboardTodayProtocolSection', () => {
    const pushRoutine = makeTestRoutine({
      id: 'rt_push',
      name: 'Push A',
      type: 'push',
      exerciseAssignments: [makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'e1', order: 0 })],
    });
    const pullRoutine = makeTestRoutine({
      id: 'rt_pull',
      name: 'Pull A',
      type: 'pull',
      exerciseAssignments: [makeTestRoutineExercise({ id: 'a2', exerciseDefinitionId: 'e2', order: 0 })],
    });
    const program = makeTestProgram({
      id: 'prog_1',
      name: 'PPL Cycle',
      routineIds: ['rt_push', 'rt_pull'],
      schedule: {
        mode: 'rotation',
        anchorDate: '2026-12-01',
        cycleLength: 2,
        progressionMode: 'strict_calendar',
        slots: [
          { position: 1, kind: 'routine', routineId: 'rt_push' },
          { position: 2, kind: 'routine', routineId: 'rt_pull' },
        ],
      },
    });

    const baseCallbacks = () => ({
      onStartWorkout: vi.fn(),
      onNavigateToHistory: vi.fn(),
      onNavigateToManage: vi.fn(),
      onPrewarmSession: vi.fn(),
      resetToCycleDay1: vi.fn(),
      resetDefaultProgramsAndRoutines: vi.fn(),
    });

    it('renders upcoming workout with previous summary and invokes onStartWorkout', () => {
      const cb = baseCallbacks();
      const dayState = {
        kind: 'routine',
        isScheduledRest: false,
        schedulePosition: 1,
        weekday: 1,
      } as unknown as ScheduledDayState;

      root = createRoot(container);
      act(() => {
        root!.render(
          <DashboardTodayProtocolSection
            hasRoutines={true}
            hasActiveProgram={true}
            activeProgram={program}
            todayDayState={dayState}
            todayRoutine={pushRoutine}
            nextUpcomingSession={null}
            isTodayCompleted={false}
            todayCompletedSummary={null}
            previousProtocolSummary={{ date: '2026-12-12', setsCount: 12, totalVolume: 4500, durationMinutes: 50 }}
            unitSystem="metric"
            unitLabel="kg"
            {...cb}
          />
        );
      });

      expect(container.textContent).toContain('DAY 1 / 2');
      expect(container.textContent).toContain('TRAINING DAY');
      expect(container.querySelector('[data-testid="previous-protocol-summary"]')?.textContent).toContain('12 sets');
      const startBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Start Session'
      ) as HTMLButtonElement;
      act(() => startBtn.click());
      expect(cb.onStartWorkout).toHaveBeenCalledWith('rt_push');
    });

    it('renders completed protocol state and routes Review Session with exact logId', () => {
      const cb = baseCallbacks();
      const dayState = {
        kind: 'routine',
        isScheduledRest: false,
        schedulePosition: 1,
        weekday: 1,
      } as unknown as ScheduledDayState;

      root = createRoot(container);
      act(() => {
        root!.render(
          <DashboardTodayProtocolSection
            hasRoutines={true}
            hasActiveProgram={true}
            activeProgram={program}
            todayDayState={dayState}
            todayRoutine={pushRoutine}
            nextUpcomingSession={{ routine: pullRoutine, schedulePosition: 2, weekday: 2, date: '2026-12-23' } as never}
            isTodayCompleted={true}
            todayCompletedSummary={{ logId: 'log_today', date: '2026-12-22', setsCount: 14, totalVolume: 5200, durationMinutes: 55 }}
            previousProtocolSummary={null}
            unitSystem="metric"
            unitLabel="kg"
            {...cb}
          />
        );
      });

      expect(container.textContent).toContain('COMPLETED TODAY');
      expect(container.textContent).toContain('Next Scheduled: Day 2 · Pull A');
      const reviewBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Review Session'
      ) as HTMLButtonElement;
      act(() => reviewBtn.click());
      expect(cb.onNavigateToHistory).toHaveBeenCalledWith({ date: '2026-12-22', logId: 'log_today' });
    });

    it('renders rest day with disabled action button and handles empty library / unassigned day callbacks', () => {
      const cb = baseCallbacks();
      const restState = {
        kind: 'rest',
        isScheduledRest: true,
        schedulePosition: 2,
        weekday: 2,
        label: 'Full Recovery',
        note: 'Easy walk',
      } as unknown as ScheduledDayState;

      root = createRoot(container);
      act(() => {
        root!.render(
          <DashboardTodayProtocolSection
            hasRoutines={true}
            hasActiveProgram={true}
            activeProgram={program}
            todayDayState={restState}
            todayRoutine={null}
            nextUpcomingSession={{ routine: pushRoutine, schedulePosition: 1, weekday: 3, date: '2026-12-24' } as never}
            isTodayCompleted={false}
            todayCompletedSummary={null}
            previousProtocolSummary={null}
            unitSystem="metric"
            unitLabel="kg"
            {...cb}
          />
        );
      });

      expect(container.textContent).toContain('Full Recovery');
      expect(container.textContent).toContain('Easy walk');
      const restBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Rest Day'
      ) as HTMLButtonElement;
      expect(restBtn.disabled).toBe(true);

      // Empty routines library callback
      act(() => {
        root!.render(
          <DashboardTodayProtocolSection
            hasRoutines={false}
            hasActiveProgram={false}
            activeProgram={null}
            todayDayState={null}
            todayRoutine={null}
            nextUpcomingSession={null}
            isTodayCompleted={false}
            todayCompletedSummary={null}
            previousProtocolSummary={null}
            unitSystem="metric"
            unitLabel="kg"
            {...cb}
          />
        );
      });
      const reloadBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Reload Engine'
      ) as HTMLButtonElement;
      act(() => reloadBtn.click());
      expect(cb.resetDefaultProgramsAndRoutines).toHaveBeenCalledTimes(1);
    });
  });
});
