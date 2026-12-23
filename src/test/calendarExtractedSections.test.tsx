// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { CalendarDayBreakdown } from '../components/calendar/CalendarDayBreakdown';
import { CalendarDayDetailPanel } from '../components/calendar/CalendarDayDetailPanel';
import { makeTestRoutine, makeTestRoutineExercise, makeTestSessionLog } from './testFixtures';
import type { ResolvedExerciseMeta } from '../utils/exerciseResolver';
import type { ScheduledDayState } from '../utils/programSchedule';

function makeMeta(id: string, name: string, target = 'Chest', trackingMode: ResolvedExerciseMeta['trackingMode'] = 'weight_reps'): ResolvedExerciseMeta {
  return {
    id,
    name,
    target,
    category: 'Chest',
    equipment: 'Barbell',
    equipmentCategories: ['barbell'],
    aliases: [],
    loadMode: 'external',
    resolvedLoadMode: 'external',
    trackingMode,
    laterality: 'bilateral',
    movementPattern: 'horizontal_push',
    resolvedMovementPattern: 'horizontal_push',
    primaryMuscles: ['chest'],
    secondaryMuscles: ['triceps'],
    tags: [],
    instructions: '',
    isUnknown: false,
  };
}

describe('Calendar extracted components (CalendarDayBreakdown & CalendarDayDetailPanel)', () => {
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

  const benchMeta = makeMeta('ex_bench', 'Barbell Bench Press', 'Chest', 'weight_reps');
  const plankMeta = makeMeta('ex_plank', 'Plank Hold', 'Core', 'duration');
  const metaMap = new Map<string, ResolvedExerciseMeta>([
    ['ex_bench', benchMeta],
    ['ex_plank', plankMeta],
  ]);
  const resolveExerciseMeta = (id: string) => metaMap.get(id) ?? makeMeta(id, 'Custom Exercise');

  it('CalendarDayBreakdown: renders completed, duration, and future-dated planned sets accurately', () => {
    const completedLog = makeTestSessionLog({
      id: 'log_1',
      routineId: 'rt_push',
      date: '2026-12-20',
      complete: true,
      durationMinutes: 45,
      exerciseSnapshots: {
        a1: { assignmentId: 'a1', exerciseDefinitionId: 'ex_bench', name: 'Barbell Bench Press', target: 'Chest', trackingMode: 'weight_reps' } as never,
        a2: { assignmentId: 'a2', exerciseDefinitionId: 'ex_plank', name: 'Plank Hold', target: 'Core', trackingMode: 'duration' } as never,
      },
      sets: {
        a1: [
          { id: 's1', weight: '100', reps: '5', done: true },
          { id: 's2', weight: '100', reps: '5', done: false },
        ],
        a2: [
          { id: 's3', weight: '0', reps: '1', durationSeconds: 90, done: true },
        ],
      },
    });

    root = createRoot(container);
    act(() => {
      root!.render(
        <CalendarDayBreakdown
          selectedLog={completedLog}
          selectedLogIsFuture={false}
          isSelectedDateFuture={false}
          isSelectedDateToday={false}
          isSelectedDatePast={true}
          expectedWoForSelected={null}
          selectedDayState={null}
          isSelectedScheduledRest={false}
          assignmentMap={new Map()}
          resolveExerciseMeta={resolveExerciseMeta}
          unitSystem="metric"
          unitLabel="kg"
          distanceUnit="km"
        />
      );
    });

    expect(container.textContent).toContain('Exercise Breakdown');
    expect(container.textContent).toContain('Barbell Bench Press');
    expect(container.textContent).toContain('1 / 2 sets');
    expect(container.textContent).toContain('100kg');
    expect(container.textContent).toContain('Plank Hold');
    expect(container.textContent).toContain('1m 30s');

    // Future-dated log renders planned-only labels
    act(() => {
      root!.render(
        <CalendarDayBreakdown
          selectedLog={completedLog}
          selectedLogIsFuture={true}
          isSelectedDateFuture={true}
          isSelectedDateToday={false}
          isSelectedDatePast={false}
          expectedWoForSelected={null}
          selectedDayState={null}
          isSelectedScheduledRest={false}
          assignmentMap={new Map()}
          resolveExerciseMeta={resolveExerciseMeta}
          unitSystem="metric"
          unitLabel="kg"
          distanceUnit="km"
        />
      );
    });

    expect(container.textContent).toContain('Planned Exercise Breakdown');
    expect(container.textContent).toContain('2 planned');
    expect(container.querySelectorAll('[data-testid="calendar-future-planned-set"]').length).toBe(3);
  });

  it('CalendarDayBreakdown: renders today scheduled workout CTA, rest day, missed day, and off-protocol fallback', () => {
    const onStartWorkout = vi.fn();
    const routine = makeTestRoutine({
      id: 'rt_push',
      name: 'Push Day',
      type: 'push',
      exerciseAssignments: [makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'ex_bench', order: 0, prescribedSets: 3, prescribedReps: '8-10' })],
    });

    root = createRoot(container);
    // Today scheduled workout
    act(() => {
      root!.render(
        <CalendarDayBreakdown
          selectedLog={null}
          selectedLogIsFuture={false}
          isSelectedDateFuture={false}
          isSelectedDateToday={true}
          isSelectedDatePast={false}
          expectedWoForSelected={routine}
          selectedDayState={null}
          isSelectedScheduledRest={false}
          assignmentMap={new Map()}
          resolveExerciseMeta={resolveExerciseMeta}
          unitSystem="metric"
          unitLabel="kg"
          distanceUnit="km"
          onStartWorkout={onStartWorkout}
        />
      );
    });

    expect(container.textContent).toContain("Today's Scheduled Protocol");
    expect(container.textContent).toContain('3 × 8-10');
    const startBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Start Scheduled Session')
    ) as HTMLButtonElement;
    expect(startBtn).toBeTruthy();
    act(() => startBtn.click());
    expect(onStartWorkout).toHaveBeenCalledWith('rt_push');

    // Scheduled Rest Day
    const restState = { label: 'Active Recovery', note: 'Hydrate and stretch.' } as unknown as ScheduledDayState;
    act(() => {
      root!.render(
        <CalendarDayBreakdown
          selectedLog={null}
          selectedLogIsFuture={false}
          isSelectedDateFuture={true}
          isSelectedDateToday={false}
          isSelectedDatePast={false}
          expectedWoForSelected={null}
          selectedDayState={restState}
          isSelectedScheduledRest={true}
          assignmentMap={new Map()}
          resolveExerciseMeta={resolveExerciseMeta}
          unitSystem="metric"
          unitLabel="kg"
          distanceUnit="km"
        />
      );
    });
    expect(container.textContent).toContain('Active Recovery');
    expect(container.textContent).toContain('Hydrate and stretch.');

    // Missed Past Day
    act(() => {
      root!.render(
        <CalendarDayBreakdown
          selectedLog={null}
          selectedLogIsFuture={false}
          isSelectedDateFuture={false}
          isSelectedDateToday={false}
          isSelectedDatePast={true}
          expectedWoForSelected={routine}
          selectedDayState={null}
          isSelectedScheduledRest={false}
          assignmentMap={new Map()}
          resolveExerciseMeta={resolveExerciseMeta}
          unitSystem="metric"
          unitLabel="kg"
          distanceUnit="km"
        />
      );
    });
    expect(container.textContent).toContain('Missed Session Preview');
    expect(container.textContent).toContain('MISSED');

    // Off-protocol day
    act(() => {
      root!.render(
        <CalendarDayBreakdown
          selectedLog={null}
          selectedLogIsFuture={false}
          isSelectedDateFuture={false}
          isSelectedDateToday={false}
          isSelectedDatePast={true}
          expectedWoForSelected={null}
          selectedDayState={null}
          isSelectedScheduledRest={false}
          assignmentMap={new Map()}
          resolveExerciseMeta={resolveExerciseMeta}
          unitSystem="metric"
          unitLabel="kg"
          distanceUnit="km"
        />
      );
    });
    expect(container.textContent).toContain('Off-Protocol Day');
  });

  it('CalendarDayDetailPanel: handles multiple logs on one date, session selection, Day Total, volume display, and history navigation target', () => {
    const onSelectLogId = vi.fn();
    const onNavigateToHistory = vi.fn();
    const onClose = vi.fn();

    const logA = makeTestSessionLog({
      id: 'log_am',
      routineId: 'rt_push',
      date: '2026-12-20',
      complete: true,
      durationMinutes: 40,
      routineSnapshot: { name: 'AM Push', type: 'push' },
      exerciseSnapshots: {
        a1: { assignmentId: 'a1', exerciseDefinitionId: 'ex_bench', name: 'Barbell Bench Press', target: 'Chest', trackingMode: 'weight_reps' } as never,
      },
      sets: { a1: [{ id: 's1', weight: '100', reps: '10', done: true }] },
    });

    const logB = makeTestSessionLog({
      id: 'log_pm',
      routineId: 'rt_push',
      date: '2026-12-20',
      complete: false,
      durationMinutes: 20,
      routineSnapshot: { name: 'PM Accessories', type: 'push' },
      exerciseSnapshots: {
        a1: { assignmentId: 'a1', exerciseDefinitionId: 'ex_bench', name: 'Barbell Bench Press', target: 'Chest', trackingMode: 'weight_reps' } as never,
      },
      sets: { a1: [{ id: 's2', weight: '60', reps: '10', done: false }] },
    });

    root = createRoot(container);
    act(() => {
      root!.render(
        <CalendarDayDetailPanel
          selectedDate={new Date(2026, 11, 20)}
          selectedDateStr="2026-12-20"
          selectedDateLogs={[logA, logB]}
          selectedLog={logA}
          selectedLogIsFuture={false}
          selectedLogIsCompleted={true}
          selectedLogCounts={{ completedSetRows: 1, completedWorkingSets: 1, eligibleSetRows: 1, skippedSetRows: 0 } as never}
          selectedLogVolume={1000}
          isSelectedDateFuture={false}
          isSelectedDateToday={false}
          isSelectedDatePast={true}
          expectedWoForSelected={null}
          selectedDayState={null}
          isSelectedScheduledRest={false}
          effectiveRoutineMap={new Map()}
          exerciseMetaById={metaMap}
          assignmentMap={new Map()}
          resolveExerciseMeta={resolveExerciseMeta}
          dayCompletedCount={1}
          dayIncompleteCount={1}
          dayTotalCompletedVolume={1000}
          dayTotalCompletedSets={1}
          dayTotalCompletedWorkingSets={1}
          unitSystem="metric"
          unitLabel="kg"
          distanceUnit="km"
          shouldReduceMotion={true}
          onClose={onClose}
          onSelectLogId={onSelectLogId}
          onNavigateToHistory={onNavigateToHistory}
        />
      );
    });

    expect(container.textContent).toContain('COMPLETED SESSION');
    expect(container.textContent).toContain('2 SESSIONS LOGGED');
    expect(container.querySelector('[data-testid="calendar-session-picker"]')).toBeTruthy();
    expect(container.querySelector('[data-testid="calendar-day-total"]')).toBeTruthy();
    expect(container.textContent).toContain('1 completed · 1 partial');
    expect(container.textContent).toContain('1k kg');

    // Switch session via picker
    const pickerButtons = Array.from(container.querySelectorAll('[data-testid="calendar-session-picker"] button')) as HTMLButtonElement[];
    expect(pickerButtons).toHaveLength(2);
    expect(pickerButtons[0].getAttribute('aria-pressed')).toBe('true');
    act(() => pickerButtons[1].click());
    expect(onSelectLogId).toHaveBeenCalledWith('log_pm');

    // Navigate to History with exact logId + date
    const navBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('View Full Log In History')
    ) as HTMLButtonElement;
    act(() => navBtn.click());
    expect(onNavigateToHistory).toHaveBeenCalledWith({ date: '2026-12-20', logId: 'log_am' });

    // Close button
    const closeBtn = container.querySelector('button[aria-label="Close Details"]') as HTMLButtonElement;
    act(() => closeBtn.click());
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('CalendarDayDetailPanel: displays partial exclusion notice and future exclusion notice appropriately', () => {
    const partialLog = makeTestSessionLog({
      id: 'log_partial',
      routineId: 'rt_push',
      date: '2026-12-20',
      complete: false,
      durationMinutes: 15,
      sets: { a1: [{ id: 's1', weight: '80', reps: '5', done: true }, { id: 's2', weight: '80', reps: '5', done: false }] },
    });

    root = createRoot(container);
    act(() => {
      root!.render(
        <CalendarDayDetailPanel
          selectedDate={new Date(2026, 11, 20)}
          selectedDateStr="2026-12-20"
          selectedDateLogs={[partialLog]}
          selectedLog={partialLog}
          selectedLogIsFuture={false}
          selectedLogIsCompleted={false}
          selectedLogCounts={{ completedSetRows: 1, completedWorkingSets: 1, eligibleSetRows: 2, skippedSetRows: 0 } as never}
          selectedLogVolume={400}
          isSelectedDateFuture={false}
          isSelectedDateToday={false}
          isSelectedDatePast={true}
          expectedWoForSelected={null}
          selectedDayState={null}
          isSelectedScheduledRest={false}
          effectiveRoutineMap={new Map()}
          exerciseMetaById={metaMap}
          assignmentMap={new Map()}
          resolveExerciseMeta={resolveExerciseMeta}
          dayCompletedCount={0}
          dayIncompleteCount={1}
          dayTotalCompletedVolume={0}
          dayTotalCompletedSets={0}
          dayTotalCompletedWorkingSets={0}
          unitSystem="metric"
          unitLabel="kg"
          distanceUnit="km"
          shouldReduceMotion={true}
          onClose={vi.fn()}
          onSelectLogId={vi.fn()}
        />
      );
    });
    expect(container.textContent).toContain('PARTIAL (1/2 SETS)');
    expect(container.textContent).toContain('Excluded from lifetime analytics');

    // Future-dated session
    act(() => {
      root!.render(
        <CalendarDayDetailPanel
          selectedDate={new Date(2027, 0, 10)}
          selectedDateStr="2027-01-10"
          selectedDateLogs={[partialLog]}
          selectedLog={partialLog}
          selectedLogIsFuture={true}
          selectedLogIsCompleted={false}
          selectedLogCounts={{ completedSetRows: 0, completedWorkingSets: 0, eligibleSetRows: 2, skippedSetRows: 0 } as never}
          selectedLogVolume={0}
          isSelectedDateFuture={true}
          isSelectedDateToday={false}
          isSelectedDatePast={false}
          expectedWoForSelected={null}
          selectedDayState={null}
          isSelectedScheduledRest={false}
          effectiveRoutineMap={new Map()}
          exerciseMetaById={metaMap}
          assignmentMap={new Map()}
          resolveExerciseMeta={resolveExerciseMeta}
          dayCompletedCount={0}
          dayIncompleteCount={0}
          dayTotalCompletedVolume={0}
          dayTotalCompletedSets={0}
          dayTotalCompletedWorkingSets={0}
          unitSystem="metric"
          unitLabel="kg"
          distanceUnit="km"
          shouldReduceMotion={true}
          onClose={vi.fn()}
          onSelectLogId={vi.fn()}
        />
      );
    });
    expect(container.textContent).toContain('FUTURE / EXCLUDED');
    expect(container.querySelector('[data-testid="calendar-future-excluded-notice"]')).toBeTruthy();
  });
});
