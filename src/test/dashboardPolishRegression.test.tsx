// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Dashboard } from '../components/Dashboard';
import { Calendar } from '../components/Calendar';
import { ConfirmProvider } from '../context/ConfirmContext';
import * as useDashboardDataModule from '../hooks/useDashboardData';
import { Routine, TrainingProgram } from '../types/fitness';
import { FitnessContext } from '../context/FitnessContext';
import { FitnessDerivedContext } from '../context/FitnessDerivedContext';
import { buildProgramScheduleResolver } from '../utils/programSchedule';
import {
  makeTestAppState,
  makeTestProgram,
  makeTestRoutine,
  makeTestRoutineExercise,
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
  }
}));

const mockRoutines: Routine[] = [
  makeTestRoutine({
    id: 'wo-push',
    name: 'Chest & Triceps Heavy',
    type: 'push',
    badge: 'Push Focus',
    exerciseAssignments: [
      makeTestRoutineExercise({ id: 'a-bench', exerciseDefinitionId: 'bench-press', order: 0, prescribedSets: 4, prescribedReps: '6' })
    ]
  }),
  makeTestRoutine({
    id: 'wo-rest',
    name: 'Programmed Recovery Day',
    type: 'rest',
    badge: 'DAY 8 · REST',
    exerciseAssignments: []
  })
];

const mockProgram: TrainingProgram = makeTestProgram({
  id: 'prog-polish',
  name: 'PPL Polish Program',
  routineIds: ['wo-push', 'wo-rest'],
  schedule: {
    mode: 'rotation',
    anchorDate: '2026-10-30',
    cycleLength: 8,
    progressionMode: 'carry_forward',
    slots: [
      { position: 1, kind: 'routine', routineId: 'wo-push' },
      { position: 2, kind: 'rest', label: 'Rest Day' },
      { position: 3, kind: 'rest', label: 'Rest Day' },
      { position: 4, kind: 'rest', label: 'Recovery Day' },
      { position: 5, kind: 'rest', label: 'Rest Day' },
      { position: 6, kind: 'rest', label: 'Rest Day' },
      { position: 7, kind: 'rest', label: 'Rest Day' },
      { position: 8, kind: 'rest', label: 'Recovery Day' },
    ],
  },
});

function getMockDashboardData(isRest: boolean = false): useDashboardDataModule.DashboardData {
  return {
    heroDateStr: 'Sunday, November 1',
    unitSystem: 'metric',
    activeProgram: mockProgram,
    hasActiveProgram: true,
    todayDayState: isRest
      ? {
          programId: mockProgram.id,
          mode: 'rotation',
          dateStr: '2026-11-01',
          weekday: 0,
          schedulePosition: 8,
          effectivePosition: 8,
          kind: 'rest',
          routineId: null,
          expectedRoutine: undefined,
          label: 'Recovery Day',
          isScheduledRest: true,
          isExpectedTrainingDay: false,
          occurrenceId: null,
          completedMatchingLogs: [],
          allCompletedLogs: [],
        }
      : {
          programId: mockProgram.id,
          mode: 'rotation',
          dateStr: '2026-10-30',
          weekday: 5,
          schedulePosition: 1,
          effectivePosition: 1,
          kind: 'routine',
          routineId: 'wo-push',
          expectedRoutine: mockRoutines[0],
          label: 'Push Day',
          isScheduledRest: false,
          isExpectedTrainingDay: true,
          occurrenceId: `${mockProgram.id}_2026-10-30_pos1`,
          completedMatchingLogs: [],
          allCompletedLogs: [],
        },
    todayRoutine: isRest ? undefined : mockRoutines[0],
    nextScheduledSession: null,
    nextUpcomingSession: null,
    stats: { totalWeight: 125000 },
    trainingStreak: {
      currentStreak: 4,
      longestStreak: 12,
      streakStartDate: '2026-10-26',
      streakEndDate: '2026-10-30'
    },
    trainingFrequency: {
      sessionsPerWeek: 4.2,
      completedSessions: 17,
      previousSessions: 15,
      change: 0.5,
      sessionsChange: 2
    },
    strengthTrend: {
      percentChange: 3.5,
      currentValue: 125,
      previousValue: 120.8,
      comparableExercises: 4,
      confidence: 'high',
      exerciseBreakdown: []
    },
    unfinishedSession: null,
    hasRoutines: true,
    routines: mockRoutines,
    weightSummary: {
      currentWeight: 78.5,
      weightEntries: [['2026-10-28', 78.2], ['2026-10-30', 78.5]],
      recentWeightLogs: [['2026-10-30', 78.5], ['2026-10-28', 78.2]],
      sparklineData: {
        weights: [78.2, 78.5],
        min: 78.2,
        max: 78.5,
        observedMin: 78.2,
        observedMax: 78.5,
        range: 0.3,
        w: 50,
        sorted: [['2026-10-28', 78.2], ['2026-10-30', 78.5]]
      },
      logWeight: vi.fn(),
      deleteWeight: vi.fn()
    },
    recentMilestones: {
      recentVolume: {
        volume: 18500,
        startDateStr: '2026-10-24',
        endDateStr: '2026-10-30',
        dateRangeLabel: 'Last 7 Days (Oct 24 – Oct 30)'
      },
      recentPREvents: [
        {
          id: 'pr-1',
          exerciseDefinitionId: 'bench-press',
          exerciseName: 'Barbell Bench Press',
          date: '2026-10-29',
          monthKey: '2026-10',
          weight: 120,
          reps: 5,
          e1rm: 139.5,
          isWeightPR: true,
          isE1RMPR: true
        },
        {
          id: 'pr-2',
          exerciseDefinitionId: 'incline-db',
          exerciseName: 'Incline Dumbbell Press',
          date: '2026-10-27',
          monthKey: '2026-10',
          weight: 42,
          reps: 8,
          e1rm: 53.2,
          isWeightPR: false,
          isE1RMPR: true
        },
        {
          id: 'pr-3',
          exerciseDefinitionId: 'dips',
          exerciseName: 'Weighted Chest Dips',
          date: '2026-10-25',
          monthKey: '2026-10',
          weight: 25,
          reps: 6,
          e1rm: 30.0,
          isWeightPR: true,
          isE1RMPR: false
        },
        {
          id: 'pr-4',
          exerciseDefinitionId: 'overhead-press',
          exerciseName: 'Standing Military Press',
          date: '2026-10-22',
          monthKey: '2026-10',
          weight: 70,
          reps: 5,
          e1rm: 81.4,
          isWeightPR: true,
          isE1RMPR: true
        }
      ]
    },
    isTodayCompleted: false,
    todayCompletedSummary: null,
    adherence: {
      rate: 0.85,
      percent: 85,
      completedScheduled: 6,
      scheduledCoreWorkouts: 7,
      evaluatedScheduledWorkouts: 7,
      pendingScheduledWorkouts: 0,
      missedPastCoreDays: 1,
      scheduledRestDays: 1,
      bonusCompletedSessions: 0,
      isTodayPending: false
    },
    clearActiveSession: vi.fn(),
    resetToCycleDay1: vi.fn(),
    resetDefaultProgramsAndRoutines: vi.fn()
  };
}

describe('GAINLOG Dashboard & Calendar Polish Regression Suite', () => {
  let container: HTMLDivElement;
  let root: Root;

  const mockRoutineMap = new Map(mockRoutines.map(r => [r.id, r]));
  const mockLogsMap = new Map();
  const mockResolver = buildProgramScheduleResolver({
    program: mockProgram,
    routines: mockRoutineMap,
    logsByDate: mockLogsMap,
    referenceToday: '2026-10-15',
  });

  function renderDashboard(data: useDashboardDataModule.DashboardData) {
    vi.spyOn(useDashboardDataModule, 'useDashboardData').mockReturnValue(data);

    act(() => {
      root.render(
        <FitnessContext.Provider value={{ routines: mockRoutines, appState: makeTestAppState() } as any}>
          <FitnessDerivedContext.Provider
            value={{
              currentDate: new Date('2026-10-15'),
              todayStr: '2026-10-15',
              index: {
                logsByDate: mockLogsMap,
                volumeByDate: {},
                completedSetsByDate: {},
                plannedSetsByDate: {}
              },
              routineMap: mockRoutineMap,
              programScheduleResolver: mockResolver,
              resolveExerciseMeta: () => null
            } as any}
          >
            <ConfirmProvider>
              <Dashboard onStartWorkout={vi.fn()} onNavigateToHistory={vi.fn()} />
            </ConfirmProvider>
          </FitnessDerivedContext.Provider>
        </FitnessContext.Provider>
      );
    });
  }

  function renderCalendar() {
    act(() => {
      root.render(
        <FitnessContext.Provider value={{ routines: mockRoutines, appState: makeTestAppState() } as any}>
          <FitnessDerivedContext.Provider
            value={{
              currentDate: new Date('2026-10-15'),
              todayStr: '2026-10-15',
              index: {
                logsByDate: mockLogsMap,
                volumeByDate: {},
                completedSetsByDate: {},
                plannedSetsByDate: {}
              },
              routineMap: mockRoutineMap,
              programScheduleResolver: mockResolver,
              resolveExerciseMeta: () => null
            } as any}
          >
            <Calendar />
          </FitnessDerivedContext.Provider>
        </FitnessContext.Provider>
      );
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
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

  describe('1. Today\'s Protocol: remove duplicate status', () => {
    it('on a Rest Day: removes RECOVERY DAY badge and redundant DAY 8 · REST badge, keeping DAY 8 / 8', () => {
      renderDashboard(getMockDashboardData(true));

      // Contains cycle indicator
      expect(container.textContent).toContain('DAY 8 / 8');
      // Does NOT contain duplicate recovery / rest badges
      expect(container.textContent).not.toContain('RECOVERY DAY');
      expect(container.textContent).not.toContain('DAY 8 · REST');
      // Subtitle uses concise label without repeating "Rest & Recovery Protocol"
      expect(container.textContent).toContain('Scheduled recovery');
      expect(container.textContent).not.toContain('Rest & Recovery Protocol');
      // Button displays Rest Day
      expect(container.textContent).toContain('Rest Day');
    });

    it('on a Training Day: preserves cycle indicator, TRAINING DAY badge, and program badge', () => {
      renderDashboard(getMockDashboardData(false));

      expect(container.textContent).toContain('DAY 1 / 8');
      expect(container.textContent).toContain('TRAINING DAY');
      expect(container.textContent).toContain('PPL Polish Program');
      expect(container.textContent).toContain('1 Exercise');
      expect(container.textContent).toContain('Start Session');
    });
  });

  describe('2. Recent Achievements: 2x2 PR grid layout', () => {
    it('renders up to 4 PRs in a 2-column mobile/desktop grid with compact wrapping cards without truncation', () => {
      renderDashboard(getMockDashboardData(false));

      // Verified 4 PRs rendered
      expect(container.textContent).toContain('Barbell Bench Press');
      expect(container.textContent).toContain('Incline Dumbbell Press');
      expect(container.textContent).toContain('Weighted Chest Dips');
      expect(container.textContent).toContain('Standing Military Press');

      // Grid classes enforce 2-column layout on mobile as well as desktop
      const prGrid = container.querySelector('.grid.grid-cols-2');
      expect(prGrid).toBeTruthy();

      // Narrow-screen safety: exercise title wraps without truncation
      expect(prGrid?.innerHTML).toContain('min-w-0');
      expect(prGrid?.innerHTML).toContain('break-words');

      // Check card metrics are properly rendered
      expect(container.textContent).toContain('120 kg × 5 reps');
      expect(container.textContent).toContain('139.5');
      expect(container.textContent).toContain('42 kg × 8 reps');
      expect(container.textContent).toContain('53.2');
    });
  });

  describe('3. Body Weight chart: circular point markers with neutral zinc series and orange latest marker', () => {
    it('renders circular HTML marker dots with equal width/height, neutral zinc fill, orange latest dot, and dark border', () => {
      renderDashboard(getMockDashboardData(false));

      const markers = container.querySelectorAll('[data-testid="bodyweight-marker"]');
      expect(markers.length).toBe(2);

      markers.forEach((marker, idx) => {
        const classList = marker.className;
        // Equal width and height (w-2 h-2)
        expect(classList).toContain('w-2');
        expect(classList).toContain('h-2');
        // Fully rounded circle (never oval/egg)
        expect(classList).toContain('rounded-full');
        // Neutral zinc for historical points, brand orange on latest entry
        expect(classList).toContain(idx === markers.length - 1 ? 'bg-orange-500' : 'bg-zinc-400');
        expect(classList).toContain('border-zinc-950');
      });

      // Sparkline SVG should NOT contain stretched circle elements
      const sparklineSvg = container.querySelector('[aria-label*="Body weight trend"] svg');
      expect(sparklineSvg?.querySelectorAll('circle').length).toBe(0);
    });
  });

  describe('4. Calendar: fits available width without horizontal overflow or scrollbar', () => {
    it('does not impose min-w-[344px] or overflow-x-auto on calendar grid', () => {
      renderCalendar();

      // Calendar days grid container does NOT have min-w-[344px]
      const daysGrid = container.querySelector('.grid-cols-7');
      expect(daysGrid).toBeTruthy();
      expect(daysGrid?.className).not.toContain('min-w-[344px]');

      // Calendar days grid parent does NOT have horizontal scrollbar wrapper
      expect(daysGrid?.parentElement?.className).not.toContain('overflow-x-auto');

      // Grid is full width
      expect(daysGrid?.className).toContain('w-full');
    });
  });

  describe('5. Calendar: replaces white selected-day fill with dark selected state', () => {
    it('renders selected day with dark bg-zinc-800 instead of bright bg-white', () => {
      renderCalendar();

      // Click a day to select it (e.g. 2026-10-20)
      const day20 = container.querySelector('[data-testid="calendar-day-2026-10-20"]') as HTMLButtonElement;
      expect(day20).toBeTruthy();

      act(() => {
        day20.click();
      });

      // Verify selected state on the date badge inside
      const dateBadge = day20.querySelector('span.rounded-full');
      expect(dateBadge).toBeTruthy();
      // Should NOT have bg-white or text-black
      expect(dateBadge?.className).not.toContain('bg-white');
      expect(dateBadge?.className).not.toContain('text-black');
      // Should have dark background treatment
      expect(dateBadge?.className).toContain('bg-zinc-800');
      expect(dateBadge?.className).toContain('text-white');
    });
  });
});
