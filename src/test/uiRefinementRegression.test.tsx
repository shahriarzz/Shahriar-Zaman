// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { describe, it, expect, vi, beforeEach, afterEach, afterAll } from 'vitest';
import fs from 'fs';
import path from 'path';
import { Dumbbell } from 'lucide-react';
import { StatCard } from '../components/ui/StatCard';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { ProgressBar } from '../components/ui/ProgressBar';
import { ToggleChip } from '../components/ui/ToggleChip';
import { Dashboard } from '../components/Dashboard';
import { AnalyticsView } from '../components/AnalyticsView';
import { HistoryView } from '../components/HistoryView';
import { Calendar } from '../components/Calendar';
import { MuscleBalanceRecovery } from '../components/MuscleBalanceRecovery';
import { Layout } from '../components/Layout';
import { ExerciseEditor } from '../components/manage/ExerciseEditor';
import { PrivacyPolicyModal } from '../components/manage/PrivacyPolicyModal';
import { SessionView } from '../components/SessionView';
import { getSessionSetCounts } from '../utils/sessionSelectors';
import { getProgrammedFinishStatus } from '../utils/fitnessDerivedSelectors';
import { ActiveSessionProvider } from '../context/ActiveSessionContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { FitnessContext } from '../context/FitnessContext';
import { FitnessDerivedContext } from '../context/FitnessDerivedContext';
import * as useDashboardDataModule from '../hooks/useDashboardData';
import * as useAnalyticsDataModule from '../hooks/useAnalyticsData';
import * as useFitnessDerivedDataModule from '../hooks/useFitnessDerivedData';
import {
  CHART_THEME,
  CHART_GRID_PROPS,
  CHART_AXIS_PROPS,
  SEMANTIC_COLORS,
  SEMANTIC_PALETTE,
  DURATION,
  SPACING,
  GAP,
  STACK_SPACING,
  TYPOGRAPHY,
} from '../styles/tokens';
import { WORKOUT_COLORS } from '../utils/fitnessHelpers';
import { buildFitnessIndex } from '../utils/fitnessDerivedSelectors';
import { selectMuscleBalanceForRange, selectMuscleWorkloadContext } from '../utils/muscleIntelligence';
import { WeeklyTrainingTrends } from '../components/analytics/WeeklyTrainingTrends';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { INITIAL_ROUTINES, INITIAL_EXERCISE_DEFINITIONS, createInitialProgram } from '../types/initialData';
import { Routine } from '../types/fitness';
import { buildProgramScheduleResolver } from '../utils/programSchedule';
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


let mockReducedMotion = false;
vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return {
    ...actual,
    useReducedMotion: () => mockReducedMotion,
  };
});

// Deterministic ResponsiveContainer mock so Recharts SVG children render in JSDOM
// Respects optional global mock width so narrow/wide responsive tests work cleanly.
let mockChartWidth = 320;
vi.mock('recharts', async () => {
  const actual = await vi.importActual<typeof import('recharts')>('recharts');
  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: React.ReactElement }) => (
      <div data-testid="recharts-responsive-mock" style={{ width: mockChartWidth, height: 240 }}>
        {React.cloneElement(children, { width: mockChartWidth, height: 240 } as any)}
      </div>
    ),
  };
});

function createAnalyticsFixture(overrides: {
  active1RMTrend?: Array<{ date: string; displayDate: string; epley1RM: number; setDetail: string }>;
  muscleChartData?: Array<{ category: string; value: number; formattedVal: string }>;
  workoutPieData?: Array<{ name: string; value: number; color: string; type: string }>;
  heatmapDays?: Date[];
  logVolMap?: Record<string, number>;
  maxDayVol?: number;
  monthStart?: Date;
  heatmapSummary?: {
    activeDaysCount: number;
    missedPastCoreDays: number;
    completedScheduled: number;
    evaluatedScheduledWorkouts: number;
    adherencePct: number;
  };
} = {}) {
  const idx = buildFitnessIndex({});
  const workloadContext = selectMuscleWorkloadContext(idx, '2026-10-26');
  return {
    activeProgram: createInitialProgram('2026-10-01'),
    coreWorkoutByCycleDayMap: new Map(),
    priorityExercises: [{ id: 'ex-bench', name: 'Barbell Bench Press', target: 'Chest' }],
    selectable1RMExercises: [{ id: 'ex-bench', name: 'Barbell Bench Press', target: 'Chest', latestDate: '2026-10-26', pointsCount: 24, isPriority: true }],
    active1RMExerciseId: 'ex-bench',
    aggregated: {
      totalLogsCount: 10,
      rangeLogsCount: 5,
      rangeVolume: 12000,
      priorVolume: 10000,
      volumePeriodChangePct: 20,
      activeDaysCount: 5,
      avgDuration: 45,
      biggestWeek: { weekStr: 'W42', volume: 8000 },
      recordsList: [],
      mostFrequentExercises: [],
      firstLogDate: '2026-09-01',
      lastLogDate: '2026-10-25',
      daysSinceLast: 1,
      avgGapDays: 2.0,
      lifetimeVolume: 50000,
      lifetimeSets: 180,
      lifetimeHours: 14,
      missedPastCoreDays: 0,
      adherencePct: 85,
      active1RMTrend: overrides.active1RMTrend ?? [
        { date: '2026-10-10', displayDate: 'Oct 10', epley1RM: 110, setDetail: '95kg × 5' },
        { date: '2026-10-18', displayDate: 'Oct 18', epley1RM: 115, setDetail: '100kg × 5' },
        { date: '2026-10-25', displayDate: 'Oct 25', epley1RM: 120, setDetail: '105kg × 5' },
      ],
    },
    heatmapData: {
      days: overrides.heatmapDays ?? [],
      logVolMap: overrides.logVolMap ?? {},
      dayDetailMap: {},
      maxDayVol: overrides.maxDayVol ?? 0,
      monthStart: overrides.monthStart ?? new Date('2026-10-01T12:00:00Z'),
      summary: overrides.heatmapSummary ?? {
        activeDaysCount: 5,
        missedPastCoreDays: 0,
        completedScheduled: 5,
        evaluatedScheduledWorkouts: 5,
        adherencePct: 100,
      },
    },
    muscleChartData: overrides.muscleChartData ?? [],
    workoutPieData: overrides.workoutPieData ?? [],
    muscleBalanceRange: { startDate: '2026-09-27', endDate: '2026-10-26', label: 'Last 30 Days' },
    muscleBalance: selectMuscleBalanceForRange(idx, '2026-09-27', '2026-10-26'),
    muscleRecovery: workloadContext.residual14d,
    muscleWorkloadContext: workloadContext,
    insightsList: ['Consistent progression.'],
    unifiedInsights: [{ id: 'fixture-insight-1', priority: 1, summary: 'Consistent progression.', badgeColor: 'zinc' }],
    getCycleDayForDate: () => 1,
    index: idx,
  } as any;
}

describe('Targeted UI Refinement Regression Suite', () => {
  const rootDir = process.cwd();
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.clearAllMocks();
    mockChartWidth = 320;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    // Allow Recharts/Redux Toolkit's 100ms createRafWithFallbackTimer to settle while jsdom cancelAnimationFrame is still defined.
    await new Promise((resolve) => setTimeout(resolve, 120));
  });

  describe('1. Shared Primitive Defaults, Spacing, Typography & Semantic States', () => {
    it('defaults StatCard accent to neutral zinc rather than emerald', () => {
      const html = renderToString(
        <StatCard
          label="Neutral Stat"
          value={42}
          icon={Dumbbell}
          disableAnimation
        />
      );
      expect(html).toContain(SEMANTIC_COLORS.zinc);
      expect(html).not.toContain(SEMANTIC_COLORS.emerald);
    });

    it('does not retain generic emerald workout tone in Badge', () => {
      const badgeSrc = fs.readFileSync(path.join(rootDir, 'src/components/ui/Badge.tsx'), 'utf8');
      expect(badgeSrc).not.toContain("workout: { color: 'emerald'");
      expect(badgeSrc).not.toContain("'workout'");

      const html = renderToString(
        <Badge label="PUSH" colorOverride={WORKOUT_COLORS.push} variant="subtle" />
      );
      expect(html).toContain(WORKOUT_COLORS.push);
    });

    it('enforces 4px-aligned spacing tokens, shared chart defaults, and removes unused emeraldLight', () => {
      expect(SPACING.compact).toBe('py-2 px-3');
      expect(GAP.xs).toBe('gap-2');
      expect(GAP.sm).toBe('gap-3');
      expect(STACK_SPACING.xs).toBe('space-y-2');
      expect(STACK_SPACING.sm).toBe('space-y-3');

      expect((CHART_THEME as Record<string, unknown>).emeraldLight).toBeUndefined();
      expect(CHART_GRID_PROPS.stroke).toBe(CHART_THEME.grid);
      expect(CHART_GRID_PROPS.strokeDasharray).toBe('3 3');
      expect(CHART_AXIS_PROPS.stroke).toBe(CHART_THEME.axisText);
      expect(CHART_AXIS_PROPS.fontSize).toBe(10);
      expect(CHART_AXIS_PROPS.tickLine).toBe(false);
      expect(CHART_AXIS_PROPS.axisLine).toBe(false);
    });

    it('uses readable 12px normal-case bodySecondary typography for EmptyState default and hero descriptions', () => {
      act(() => {
        root.render(
          <>
            <EmptyState
              size="default"
              title="No Data"
              description="Default empty description should be comfortable to read."
            />
            <EmptyState
              size="hero"
              title="Hero Empty"
              description="Hero empty description should also use bodySecondary."
            />
          </>
        );
      });

      const paragraphs = Array.from(container.querySelectorAll('p')).filter((p) =>
        p.textContent?.includes('description')
      );
      expect(paragraphs).toHaveLength(2);
      paragraphs.forEach((p) => {
        expect(p.className).toContain('text-xs');
        expect(p.className).not.toContain('uppercase');
        expect(p.className).not.toContain('text-[10px]');
      });
      expect(TYPOGRAPHY.bodySecondary).toContain('text-xs');
    });

    it('keeps Layout mobile active nav label CSS opacity transition with reduced-motion guard and zero Framer Motion layout/scale animation', () => {
      const layoutSrc = fs.readFileSync(path.join(rootDir, 'src/components/Layout.tsx'), 'utf8');
      expect(layoutSrc).toContain('TRANSITION.opacity');
      expect(layoutSrc).toContain('DURATION.fast / 1000');
      expect(layoutSrc).not.toContain('layoutId=');
      expect(layoutSrc).not.toContain('width: 0');
      expect(layoutSrc).not.toContain('<motion.span');
    });
  });

  describe('2. ProgressBar & ToggleChip UI Primitives', () => {
    it('renders ProgressBar with accessible progressbar role, 0-100 visual clamping, and semantic or custom colors', () => {
      act(() => {
        root.render(
          <>
            <ProgressBar value={150} max={100} aria-label="Over max progress" color="emerald" />
            <ProgressBar value={-25} max={100} aria-label="Under min progress" color="orange" />
            <ProgressBar value={2} max={100} minVisiblePercent={5} aria-label="Sliver progress" colorOverride={WORKOUT_COLORS.pull} />
          </>
        );
      });

      const bars = Array.from(container.querySelectorAll('[role="progressbar"]')) as HTMLElement[];
      expect(bars).toHaveLength(3);

      // Over max clamped to 100
      expect(bars[0].getAttribute('aria-valuemin')).toBe('0');
      expect(bars[0].getAttribute('aria-valuemax')).toBe('100');
      expect(bars[0].getAttribute('aria-valuenow')).toBe('100');
      expect((bars[0].firstElementChild as HTMLElement)?.style.width).toBe('100%');

      // Under min clamped to 0 (no inner fill bar)
      expect(bars[1].getAttribute('aria-valuenow')).toBe('0');
      expect(bars[1].firstElementChild).toBeNull();

      // Custom workout color + minVisiblePercent
      expect(bars[2].getAttribute('aria-valuenow')).toBe('2');
      const fill2 = bars[2].firstElementChild as HTMLElement;
      expect(fill2.style.width).toBe('5%');
      expect(fill2.style.backgroundColor).toBeTruthy();
    });

    it('renders MuscleBalanceRecovery progress meters using canonical ProgressBar primitive', () => {
      const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);
      const idx = buildFitnessIndex(
        [
          makeTestSessionLog({
            id: 'l1',
            routineId: 'push-a',
            date: '2026-10-15',
            complete: true,
            durationMinutes: 40,
            sets: { e1: [{ id: 's1', weight: '100', reps: '5', done: true }] },
          }),
        ],
        defsMap,
        '2026-10-16'
      );

      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        index: idx,
        currentDate: new Date('2026-10-16T12:00:00Z'),
      } as any);

      act(() => {
        root.render(
          <MuscleBalanceRecovery
            startDate="2026-10-01"
            endDate="2026-10-16"
            timeRangeLabel="Oct 1 – Oct 16"
            referenceDate="2026-10-16"
          />
        );
      });

      const bars = container.querySelectorAll('[role="progressbar"]');
      expect(bars.length).toBeGreaterThan(0);
    });

    it('renders ToggleChip with aria-pressed, keyboard operability, 44px mobile touch target, and orange/amber variants', () => {
      const onToggleA = vi.fn();
      const onToggleB = vi.fn();
      act(() => {
        root.render(
          <>
            <ToggleChip selected={true} color="orange" onClick={onToggleA}>
              ★ Priority Item
            </ToggleChip>
            <ToggleChip selected={false} color="amber" onClick={onToggleB}>
              + Mark Daily
            </ToggleChip>
          </>
        );
      });

      const chips = Array.from(container.querySelectorAll('button')) as HTMLButtonElement[];
      expect(chips).toHaveLength(2);
      expect(chips[0].getAttribute('type')).toBe('button');
      expect(chips[0].getAttribute('aria-pressed')).toBe('true');
      expect(chips[0].className).toContain('bg-orange-500/15');
      expect(chips[0].className).toContain('min-h-[44px]');
      expect(chips[0].className).toContain('focus-visible:ring-2');

      expect(chips[1].getAttribute('aria-pressed')).toBe('false');
      expect(chips[1].className).toContain('border-zinc-800');

      act(() => {
        chips[0].click();
        chips[1].click();
      });
      expect(onToggleA).toHaveBeenCalledTimes(1);
      expect(onToggleB).toHaveBeenCalledTimes(1);
    });
  });

  describe('3. Calendar Selection & Today Semantics & Important State Badges', () => {
    const calRoutines: Routine[] = [
      makeTestRoutine({ id: 'wo-push', name: 'Push Protocol', badge: 'PUSH', type: 'push', exerciseAssignments: [] }),
    ];
    const calRoutineMap = new Map(calRoutines.map((w) => [w.id, w]));
    const calCoreMap = new Map([[1, calRoutines[0]]]);
    const calProgram = makeTestProgram({
      id: 'prog-cal-today',
      routineIds: ['wo-push'],
      schedule: {
        mode: 'rotation',
        anchorDate: '2026-10-15',
        cycleLength: 1,
        slots: [{ position: 1, kind: 'routine', routineId: 'wo-push' }],
        progressionMode: 'carry_forward',
      },
    });
    const calLogsMap = new Map<string, any[]>([
      ['2026-10-15', [makeTestSessionLog({ id: 'log-today', routineId: 'wo-push', routineSnapshot: { name: 'Push Protocol', type: 'push' }, date: '2026-10-15', complete: true, sets: { 'ex-1': [{ id: 's1', weight: '100', reps: '5', done: true }] }, durationMinutes: 45 })]],
    ]);

    it('uses brand orange/neutral styling for selected & today dates, emerald for completed state, and size="md" on TODAY', () => {
      const calResolver = buildProgramScheduleResolver({
        program: calProgram,
        routines: calRoutineMap,
        logsByDate: calLogsMap,
        referenceToday: new Date('2026-10-15T12:00:00Z'),
      });
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        currentDate: new Date('2026-10-15T12:00:00Z'),
        todayStr: '2026-10-15',
        index: {
          logsByDate: calLogsMap,
          volumeByDate: { '2026-10-15': 500 },
          completedSetsByDate: { '2026-10-15': 1 },
          plannedSetsByDate: { '2026-10-15': 1 },
        } as any,
        activeProgram: calProgram,
        programScheduleResolver: calResolver,
        routineMap: calRoutineMap,
        coreWorkoutByCycleDayMap: calCoreMap,
        getCycleDayForDate: () => 1,
        resolveExerciseMeta: () => ({ name: 'Bench Press', target: 'Chest' }),
      } as any);

      act(() => {
        root.render(
          <FitnessContext.Provider value={createMockFitnessContext({ routines: calRoutines, activeProgram: calProgram, programs: [calProgram] })}>
            <Calendar />
          </FitnessContext.Provider>
        );
      });

      const todayBtn = container.querySelector('[data-testid="calendar-day-2026-10-15"]') as HTMLButtonElement;
      expect(todayBtn).toBeTruthy();
      expect(todayBtn.className).not.toContain('border-emerald');
      expect(todayBtn.className).toContain('border-zinc-500');

      const todayNumBadge = todayBtn.querySelector('span.rounded-full') as HTMLElement;
      expect(todayNumBadge.className).toContain('text-orange-400');

      act(() => {
        todayBtn.click();
      });

      expect(todayBtn.className).toContain('border-orange-500/70');
      expect(todayBtn.className).toContain('ring-orange-500/40');

      const badges = Array.from(container.querySelectorAll('div')).filter((el) =>
        el.textContent === 'TODAY' || el.textContent === 'COMPLETED SESSION'
      );
      const todayTag = badges.find((el) => el.textContent === 'TODAY' && el.style.color);
      const completedTag = badges.find((el) => el.textContent === 'COMPLETED SESSION' && el.style.color);
      expect(todayTag?.style.color).not.toContain('16, 185, 129');
      expect(todayTag?.className).toContain('text-[10px]'); // size="md"
      expect(completedTag?.style.color).toContain('16, 185, 129');
      expect(completedTag?.className).toContain('text-[10px]'); // size="md"
    });
  });

  describe('4. Complete Chart System Coverage (Analytics, History, Dashboard)', () => {
    it('renders Analytics Estimated 1RM AreaChart with flat indigo fill, orange activeDot, shared cursor, accessible label, dense points, and empty state', () => {
      const mockFitness = createMockFitnessContext();
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        trainingStreak: { currentStreak: 3, longestStreak: 5 },
        adherenceInsight: { percent: 85, completedScheduled: 6, evaluatedScheduledWorkouts: 7, pendingScheduledWorkouts: 0 },
        performanceScore: { score: 88, status: 'Custom Index' },
        currentDate: new Date('2026-10-26T12:00:00Z'),
        todayStr: '2026-10-26',
        index: buildFitnessIndex({}),
      } as any);

      const dense1RM = Array.from({ length: 24 }, (_, idx) => ({
        date: `2026-10-${String(idx + 1).padStart(2, '0')}`,
        displayDate: `Oct ${idx + 1}`,
        epley1RM: 100 + idx,
        setDetail: `${85 + idx}kg × 5`,
      }));

      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(
        createAnalyticsFixture({ active1RMTrend: dense1RM })
      );

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });

      const gradients = Array.from(container.querySelectorAll('linearGradient'));
      expect(gradients).toHaveLength(0);

      const areaPaths = Array.from(container.querySelectorAll('.recharts-area-curve'));
      expect(areaPaths[0]?.getAttribute('stroke')).toBe(CHART_THEME.indigo);
      const areaFills = Array.from(container.querySelectorAll('.recharts-area-area'));
      expect(areaFills[0]?.getAttribute('fill')).toBe(CHART_THEME.indigo);
      expect(areaFills[0]?.getAttribute('fill-opacity')).toBe('0.08');

      const e1rmSrc = fs.readFileSync(path.join(rootDir, 'src/components/analytics/Estimated1RMProgressionSection.tsx'), 'utf8');
      expect(e1rmSrc).toContain('CHART_TOOLTIP_CURSOR');
      expect(e1rmSrc).toContain('fill: CHART_THEME.orange');

      const e1rmChartWrapper = container.querySelector('[role="img"][aria-label*="Estimated 1RM progression chart"]');
      expect(e1rmChartWrapper?.getAttribute('aria-label')).toContain('Barbell Bench Press');
      expect(e1rmChartWrapper?.getAttribute('aria-label')).toContain('24 sessions');

      // Empty E1RM state
      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(
        createAnalyticsFixture({ active1RMTrend: [] })
      );
      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });
      expect(container.textContent).toContain('No lift progression data');
    });

    it('renders Muscle distribution horizontal bars with emerald fill, long-name handling at narrow width, and empty state', () => {
      const mockFitness = createMockFitnessContext();
      mockChartWidth = 280; // narrow mobile container width
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        trainingStreak: { currentStreak: 2, longestStreak: 4 },
        adherenceInsight: { percent: 90, completedScheduled: 9, evaluatedScheduledWorkouts: 10, pendingScheduledWorkouts: 0 },
        performanceScore: { score: 84, status: 'Custom Index' },
        currentDate: new Date('2026-10-26T12:00:00Z'),
        todayStr: '2026-10-26',
        index: buildFitnessIndex({}),
      } as any);

      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(
        createAnalyticsFixture({
          muscleChartData: [
            { category: 'Posterior Deltoids & Traps', value: 4200, formattedVal: '4,200 kg' },
            { category: 'Chest', value: 3800, formattedVal: '3,800 kg' },
            { category: 'Quadriceps & Vastus', value: 3100, formattedVal: '3,100 kg' },
          ],
        })
      );

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });

      const barWrapper = container.querySelector('[role="img"][aria-label*="Muscle group targeting bar chart"]');
      expect(barWrapper).toBeTruthy();

      const rects = Array.from(container.querySelectorAll('.recharts-bar-rectangle path'));
      expect(rects.length).toBe(3);
      rects.forEach((rect) => {
        expect(rect.getAttribute('fill')).toBe(CHART_THEME.emerald);
      });

      // Long category name truncated gracefully on Y-axis so bars still have room at narrow widths
      const tickTexts = Array.from(container.querySelectorAll('.recharts-cartesian-axis-tick-value'))
        .map((n) => n.textContent || '');
      expect(tickTexts.some((t) => t.endsWith('…'))).toBe(true);

      // Empty muscle chart state
      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(
        createAnalyticsFixture({ muscleChartData: [] })
      );
      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });
      expect(container.textContent).toContain('No muscle targeting data');

      // All-zero muscle chart state (real selector output when window has zero volume)
      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(
        createAnalyticsFixture({
          muscleChartData: [
            { category: 'Chest', value: 0, formattedVal: '0 kg' },
            { category: 'Legs', value: 0, formattedVal: '0 kg' },
          ],
        })
      );
      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });
      expect(container.textContent).toContain('No muscle targeting data');
    });

    it('renders Session type distribution pie with WORKOUT_COLORS mapping, accessible label, and empty state', () => {
      const mockFitness = createMockFitnessContext();
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        trainingStreak: { currentStreak: 2, longestStreak: 4 },
        adherenceInsight: { percent: 90, completedScheduled: 9, evaluatedScheduledWorkouts: 10, pendingScheduledWorkouts: 0 },
        performanceScore: {
          score: 84,
          status: 'Custom Index',
          confidence: 'medium',
          availableComponentsCount: 4,
          availableWeightSum: 1,
          unavailableReason: null,
          primaryFactors: ['Consistent set completion rate'],
          components: {
            adherence: {
              score: 90,
              weight: 0.30,
              baseWeight: 0.30,
              available: true,
              sampleCount: 10,
              minimumSampleCount: 4,
              availabilityReason: 'Evaluated 10 scheduled workouts.',
              windowType: 'current_window',
              windowDescription: 'Rolling 28D scheduled protocol workouts'
            },
            completion: {
              score: 95,
              weight: 0.15,
              baseWeight: 0.15,
              available: true,
              sampleCount: 25,
              minimumSampleCount: 10,
              availabilityReason: '25 eligible sets completed.',
              windowType: 'current_window',
              windowDescription: 'Eligible set rows in Rolling 28D'
            },
            strengthProgression: {
              score: 80,
              weight: 0.35,
              baseWeight: 0.35,
              available: true,
              sampleCount: 4,
              minimumSampleCount: 3,
              availabilityReason: '4 comparable lifts.',
              windowType: 'previous_window',
              windowDescription: 'Rolling 28D vs prior 28D'
            },
            performanceVsPrevious: {
              score: 85,
              weight: 0,
              baseWeight: 0,
              available: true,
              sampleCount: 4,
              minimumSampleCount: 3,
              availabilityReason: 'Diagnostic only: compared 4 weighted pairs.',
              windowType: 'current_window',
              windowDescription: 'Latest session vs prior session'
            },
            volumeConsistency: {
              score: 80,
              weight: 0.20,
              baseWeight: 0.20,
              available: true,
              sampleCount: 3,
              minimumSampleCount: 3,
              availabilityReason: '3 elapsed Mon-Sun weeks.',
              windowType: 'current_window',
              windowDescription: 'Elapsed Mon-Sun calendar weeks'
            }
          },
        },
        currentDate: new Date('2026-10-26T12:00:00Z'),
        todayStr: '2026-10-26',
        index: buildFitnessIndex({}),
      } as any);

      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(
        createAnalyticsFixture({
          workoutPieData: [
            { name: 'Push', value: 4, color: WORKOUT_COLORS.push, type: 'push' },
            { name: 'Pull', value: 3, color: WORKOUT_COLORS.pull, type: 'pull' },
            { name: 'Lower', value: 2, color: WORKOUT_COLORS.lower, type: 'lower' },
          ],
        })
      );

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });

      const pieWrapper = container.querySelector('[role="img"][aria-label*="Session type distribution pie chart"]');
      expect(pieWrapper).toBeTruthy();

      // Verify Performance Score provenance now lives inside the StatCard Info Dialog (not an inline strip)
      expect(container.textContent).not.toContain('Performance Score Provenance');
      const explainScoreBtn = container.querySelector('button[aria-label="Explain Performance Score"]') as HTMLButtonElement | null;
      expect(explainScoreBtn).toBeTruthy();
      act(() => {
        explainScoreBtn!.click();
      });
      const scoreDialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null;
      expect(scoreDialog).toBeTruthy();
      expect(scoreDialog!.textContent).toContain('Component Breakdown');
      expect(scoreDialog!.textContent).toContain('Samples: 10/4');
      expect(scoreDialog!.textContent).toContain('Diagnostic only (0% composite weight)');
      expect(scoreDialog!.textContent).toContain('Custom internal training index based on your logged data');
      const closeDialogBtn = Array.from(scoreDialog!.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Close') as HTMLButtonElement;
      act(() => {
        closeDialogBtn.click();
      });

      const sectors = Array.from(container.querySelectorAll('.recharts-pie-sector path'));
      expect(sectors).toHaveLength(3);
      const sectorFills = sectors.map((s) => s.getAttribute('fill'));
      expect(sectorFills).toContain(WORKOUT_COLORS.push);
      expect(sectorFills).toContain(WORKOUT_COLORS.pull);
      expect(sectorFills).toContain(WORKOUT_COLORS.lower);

      // Empty pie state
      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(
        createAnalyticsFixture({ workoutPieData: [] })
      );
      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });
      expect(container.textContent).toContain('No session data in range');
    });

    it('renders Monthly Intensity Heatmap across all 5 emerald intensity tiers with accessible region label', () => {
      const mockFitness = createMockFitnessContext();
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        trainingStreak: { currentStreak: 4, longestStreak: 6 },
        adherenceInsight: { percent: 90, completedScheduled: 9, evaluatedScheduledWorkouts: 10, pendingScheduledWorkouts: 0 },
        performanceScore: { score: 88, status: 'Custom Index' },
        currentDate: new Date('2026-10-26T12:00:00Z'),
        todayStr: '2026-10-26',
        index: buildFitnessIndex({}),
      } as any);

      const days = [1, 2, 3, 4, 5].map((d) => new Date(`2026-10-0${d}T12:00:00Z`));
      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(
        createAnalyticsFixture({
          heatmapDays: days,
          logVolMap: {
            '2026-10-01': 0,     // level 0
            '2026-10-02': 1000,  // level 1 (0.1)
            '2026-10-03': 3000,  // level 2 (0.3)
            '2026-10-04': 6000,  // level 3 (0.6)
            '2026-10-05': 10000, // level 4 (1.0)
          },
          maxDayVol: 10000,
        })
      );

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });

      const heatmapRegion = container.querySelector('[role="region"][aria-label*="Monthly volume intensity heatmap"]');
      expect(heatmapRegion).toBeTruthy();
      expect(heatmapRegion?.innerHTML).toContain('bg-zinc-900/60');
      expect(heatmapRegion?.innerHTML).toContain('bg-emerald-500/20');
      expect(heatmapRegion?.innerHTML).toContain('bg-emerald-500/45');
      expect(heatmapRegion?.innerHTML).toContain('bg-emerald-500/75');
      expect(heatmapRegion?.innerHTML).toContain('bg-emerald-500 ');
    });

    it('renders HistoryView progression LineChart via lazy HistoryProgressionChart with shared ChartTooltip, indigo trend, 10px axes, and accessible label', async () => {
      const historySrc = fs.readFileSync(path.join(rootDir, 'src/components/HistoryView.tsx'), 'utf8');
      expect(historySrc).not.toContain("from 'recharts'");
      expect(historySrc).toContain('HistoryProgressionChart');

      const chartSrc = fs.readFileSync(path.join(rootDir, 'src/components/HistoryProgressionChart.tsx'), 'utf8');
      expect(chartSrc).toContain('<ChartTooltip>');
      expect(chartSrc).not.toContain('contentStyle={{');
      expect(chartSrc).toContain('CHART_GRID_PROPS');
      expect(chartSrc).toContain('CHART_AXIS_PROPS');
      expect(chartSrc).not.toContain('fontSize={9}');
      expect(chartSrc).toContain('interval="preserveStartEnd"');
      expect(chartSrc).toContain('CHART_THEME.indigo');

      const mockFitness = createMockFitnessContext({
        logs: {
          l1: makeTestSessionLog({
            id: 'l1',
            routineId: 'push-a',
            date: '2026-10-10',
            complete: true,
            durationMinutes: 40,
            sets: { 'bench-press': [{ id: 's1', weight: '100', reps: '5', done: true }] },
          }),
          l2: makeTestSessionLog({
            id: 'l2',
            routineId: 'push-a',
            date: '2026-10-18',
            complete: true,
            durationMinutes: 45,
            sets: { 'bench-press': [{ id: 's2', weight: '105', reps: '5', done: true }] },
          }),
        },
      });
      const idx = buildFitnessIndex(mockFitness.logs, new Map([
        ['bench-press', {
          id: 'bench-press',
          name: 'Barbell Bench Press',
          target: 'Chest',
          primaryMuscles: ['chest'],
          secondaryMuscles: ['triceps'],
          equipment: ['barbell'],
          loadMode: 'external',
          trackingMode: 'weight_reps',
        }],
      ]));

      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        sortedLogs: Object.values(mockFitness.logs).sort((a, b) => b.date.localeCompare(a.date)),
        routineMap: new Map(INITIAL_ROUTINES.map((w): [string, Routine] => [w.id, w])),
        workoutMap: new Map(INITIAL_ROUTINES.map((w): [string, Routine] => [w.id, w])),
        index: idx,
        prEvents: [],
        getStrengthTrendForRange: () => ({
          percentChange: 5,
          comparableExercises: 1,
          confidence: 'medium',
          currentValue: 120,
          previousValue: 114,
          exerciseBreakdown: [],
        }),
        getVolumeForRange: () => 1025,
      } as any);

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <HistoryView />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      // Progression chart is not mounted in default Sessions view
      expect(container.querySelector('.recharts-line-curve')).toBeNull();

      // Switch to Exercises tab in History
      const exercisesTabBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Exercises'
      );
      expect(exercisesTabBtn).toBeTruthy();
      act(() => {
        exercisesTabBtn!.click();
      });

      // Progression chart is still not mounted until an exercise is selected
      expect(container.querySelector('.recharts-line-curve')).toBeNull();

      const exRowBtn = container.querySelector('[data-history-exercise-item]') as HTMLButtonElement;
      expect(exRowBtn).toBeTruthy();
      await act(async () => {
        exRowBtn.click();
        await import('../components/HistoryProgressionChart');
        await Promise.resolve();
      });

      const lineCurve = container.querySelector('.recharts-line-curve');
      expect(lineCurve?.getAttribute('stroke')).toBe(CHART_THEME.indigo);

      const lineChartWrapper = container.querySelector('[role="img"][aria-label*="progression line chart"]');
      expect(lineChartWrapper).toBeTruthy();
    });

    it('renders Dashboard Body Weight sparkline as neutral zinc with orange latest marker, thinned dense markers, and size="md" active badge', () => {
      const denseSorted: [string, number][] = Array.from({ length: 12 }, (_, idx) => [
        `2026-10-${String(idx + 1).padStart(2, '0')}`,
        78 + idx * 0.2,
      ]);

      vi.spyOn(useDashboardDataModule, 'useDashboardData').mockReturnValue({
        heroDateStr: 'Monday, October 12',
        unitSystem: 'metric',
        activeProgram: makeTestProgram(),
        hasActiveProgram: true,
        todayDayState: null,
        todayRoutine: INITIAL_ROUTINES[0],
        nextScheduledSession: null,
        nextUpcomingSession: null,
        stats: { totalWeight: 10000 },
        trainingStreak: { currentStreak: 2, longestStreak: 4, streakStartDate: '2026-10-10', streakEndDate: '2026-10-12' },
        trainingFrequency: { sessionsPerWeek: 3.5, completedSessions: 10, previousSessions: 9, change: 0.5, sessionsChange: 1 },
        strengthTrend: { percentChange: null, currentValue: 0, previousValue: 0, comparableExercises: 0, confidence: 'low', exerciseBreakdown: [] },
        unfinishedSession: null,
        hasRoutines: true,
        routines: INITIAL_ROUTINES,
        resetDefaultProgramsAndRoutines: vi.fn(),
        weightSummary: {
          currentWeight: denseSorted[denseSorted.length - 1][1],
          weightEntries: denseSorted,
          recentWeightLogs: [...denseSorted].reverse(),
          sparklineData: {
            sorted: denseSorted,
            weights: denseSorted.map((d) => d[1]),
            min: 77.5,
            max: 81.0,
            observedMin: denseSorted[0][1],
            observedMax: denseSorted[denseSorted.length - 1][1],
            range: 3.5,
            w: 100 / (denseSorted.length - 1),
          },
          logWeight: vi.fn(),
          deleteWeight: vi.fn(),
        },
        recentMilestones: {
          recentVolume: { volume: 5000, startDateStr: '2026-10-06', endDateStr: '2026-10-12', dateRangeLabel: 'Oct 6 – Oct 12' },
          recentPREvents: [],
        },
        isTodayCompleted: false,
        todayCompletedSummary: null,
        adherence: {
          rate: 1,
          percent: 100,
          completedScheduled: 4,
          scheduledCoreWorkouts: 4,
          evaluatedScheduledWorkouts: 4,
          pendingScheduledWorkouts: 0,
          missedPastCoreDays: 0,
          scheduledRestDays: 1,
          bonusCompletedSessions: 0,
          isTodayPending: true,
        },
        clearActiveSession: vi.fn(),
        resetToCycleDay1: vi.fn(),
      });

      act(() => {
        root.render(
          <FitnessContext.Provider value={createMockFitnessContext({ routines: INITIAL_ROUTINES })}>
            <FitnessDerivedContext.Provider
              value={{
                currentDate: new Date('2026-10-12T12:00:00Z'),
                todayStr: '2026-10-12',
                index: { logsByDate: new Map(), volumeByDate: {}, completedSetsByDate: {}, plannedSetsByDate: {} },
                routineMap: new Map(),
                programScheduleResolver: null,
                activeProgram: null,
                coreWorkoutByCycleDayMap: new Map(),
                getCycleDayForDate: () => 1,
                resolveExerciseMeta: () => null,
              } as any}
            >
              <ConfirmProvider>
                <Dashboard onStartWorkout={vi.fn()} onNavigateToHistory={vi.fn()} />
              </ConfirmProvider>
            </FitnessDerivedContext.Provider>
          </FitnessContext.Provider>
        );
      });

      // Verify TRAINING DAY state badge uses size="md" (10px)
      const trainingBadge = Array.from(container.querySelectorAll('div')).find((el) =>
        el.textContent === 'TRAINING DAY' && el.style.color
      );
      expect(trainingBadge?.className).toContain('text-[10px]');

      const markers = Array.from(container.querySelectorAll('[data-testid="bodyweight-marker"]')) as HTMLElement[];
      expect(markers.length).toBeLessThanOrEqual(6);
      expect(parseFloat(markers[0].style.left)).toBeCloseTo(0, 5);
      expect(parseFloat(markers[markers.length - 1].style.left)).toBeCloseTo(100, 5);

      // Earlier markers neutral zinc; only latest marker orange
      expect(markers[0].className).toContain('bg-zinc-400');
      expect(markers[markers.length - 1].className).toContain('bg-orange-500');
      expect(markers[markers.length - 1].getAttribute('data-latest')).toBe('true');

      const polyline = container.querySelector('[aria-label*="Body weight trend"] polyline');
      expect(polyline?.getAttribute('stroke')).toBe(SEMANTIC_COLORS.zinc);
      expect(polyline?.getAttribute('points')?.trim().split(/\s+/).length).toBe(12);
    });
  });

  describe('5. SessionView Feedback & Public Assets Cleanliness', () => {
    it('keeps SessionView completed-set emerald fill/border and amber warning inputs without decorative glow shadows', () => {
      const sessionFiles = [
        path.join(rootDir, 'src/components/SessionView.tsx'),
        ...fs.readdirSync(path.join(rootDir, 'src/components/session'))
          .filter((f) => f.endsWith('.tsx'))
          .map((f) => path.join(rootDir, 'src/components/session', f)),
      ];
      const sessionSrc = sessionFiles.map((p) => fs.readFileSync(p, 'utf8')).join('\n');
      expect(sessionSrc).not.toContain('SHADOW.emeraldGlow');
      expect(sessionSrc).not.toContain('SHADOW.amberWarning');
      expect(sessionSrc).toContain('bg-emerald-500 border-emerald-400 text-black');
      expect(sessionSrc).toContain('border-amber-500/80 text-amber-400');
      expect(DURATION.slow).toBe(220);
    });

    it('ensures internal Paste brief does not remain in public/assets', () => {
      const pastePath = path.join(rootDir, 'public/assets/aistudio/Paste_November_16__2026_-_3_11PM_9d51c0de');
      expect(fs.existsSync(pastePath)).toBe(false);
    });
  });

  describe('6. Post-Audit UI Clarity, Hierarchy & Accessibility Regressions', () => {
    it('renders AnalyticsView Adherence Rate and Average Training Gap unavailable states cleanly when baseline data is missing', () => {
      const mockFitness = createMockFitnessContext();
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        activeProgram: createInitialProgram('2026-10-01'),
        trainingStreak: { currentStreak: 0, longestStreak: 0 },
        adherenceInsight: { percent: 100, completedScheduled: 0, evaluatedScheduledWorkouts: 0, pendingScheduledWorkouts: 1 },
        performanceScore: { score: null, status: 'Unavailable' },
        currentDate: new Date('2026-10-26T12:00:00Z'),
        todayStr: '2026-10-26',
        index: buildFitnessIndex({}),
      } as any);

      const baseFixture = createAnalyticsFixture({
        heatmapDays: [new Date('2026-10-01T12:00:00Z')],
        logVolMap: { '2026-10-01': 1200 },
        maxDayVol: 1200,
      });
      baseFixture.aggregated.totalLogsCount = 1;
      baseFixture.aggregated.avgGapDays = 0;

      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(baseFixture);

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });

      expect(container.textContent).toContain('Complete 1 scheduled workout');
      expect(container.textContent).toContain('Need 2+ sessions');
      expect(container.textContent).toContain('01 · Training Activity & Consistency');
      expect(container.textContent).toContain('Daily Training Volume');
      expect(container.textContent).toContain('Daily completed external-load tonnage by date (kg).');

      // Training Cadence now lives under 04 · Training Patterns & Insights (after section 03)
      const chapter4El = Array.from(container.querySelectorAll('p, h2, h3')).find(
        (el) => el.textContent?.trim() === '04 · Training Patterns & Insights'
      );
      const trainingCadenceHeading = Array.from(container.querySelectorAll('h2, h3')).find(
        (el) => el.textContent?.trim() === 'Training Cadence'
      );
      expect(chapter4El).toBeTruthy();
      expect(trainingCadenceHeading).toBeTruthy();
      expect(
        Boolean(chapter4El!.compareDocumentPosition(trainingCadenceHeading!) & Node.DOCUMENT_POSITION_FOLLOWING)
      ).toBe(true);

      const heatmapCell = container.querySelector('[role="region"][aria-label*="Monthly volume intensity heatmap"] [aria-label*="2026-10-01"]');
      expect(heatmapCell).toBeTruthy();
    });

    it('derives AnalyticsView Monthly Intensity Heatmap summary & aria-label from displayed month rather than global timeRange', () => {
      const mockFitness = createMockFitnessContext();
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        trainingStreak: { currentStreak: 2, longestStreak: 4 },
        adherenceInsight: { percent: 80, completedScheduled: 4, evaluatedScheduledWorkouts: 5, pendingScheduledWorkouts: 0 },
        performanceScore: { score: 85, status: 'Custom Index' },
        currentDate: new Date('2026-10-26T12:00:00Z'),
        todayStr: '2026-10-26',
        index: buildFitnessIndex({}),
      } as any);

      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockImplementation(({ currentHeatmapMonth }) => {
        const monthKey = currentHeatmapMonth.getMonth(); // Oct = 9, Nov = 10, Sep = 8
        const isNovFuture = monthKey === 10;
        const summary = isNovFuture
          ? { activeDaysCount: 0, missedPastCoreDays: 0, completedScheduled: 0, evaluatedScheduledWorkouts: 0, adherencePct: 0 }
          : monthKey === 8
          ? { activeDaysCount: 9, missedPastCoreDays: 1, completedScheduled: 9, evaluatedScheduledWorkouts: 10, adherencePct: 90 }
          : { activeDaysCount: 4, missedPastCoreDays: 2, completedScheduled: 4, evaluatedScheduledWorkouts: 6, adherencePct: 67 };

        const fixture = createAnalyticsFixture({
          monthStart: new Date(currentHeatmapMonth.getFullYear(), currentHeatmapMonth.getMonth(), 1),
          heatmapSummary: summary,
        });
        // Set conflicting global aggregated stats to ensure footer ignores global timeRange
        fixture.aggregated.activeDaysCount = 99;
        fixture.aggregated.missedPastCoreDays = 88;
        fixture.aggregated.adherencePct = 11;
        return fixture;
      });

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView savedState={{ timeRange: '30d', muscleMetric: 'volume', selected1RMExerciseId: null, currentHeatmapMonth: new Date('2026-10-15T12:00:00Z') }} />
          </FitnessContext.Provider>
        );
      });

      const heatmapSection = Array.from(container.querySelectorAll('h2, h3'))
        .find((h) => h.textContent?.trim() === 'Monthly Intensity Heatmap')
        ?.closest('.rounded-2xl') as HTMLElement;
      expect(heatmapSection).toBeTruthy();
      expect(heatmapSection.textContent).toContain('4 Active Days · 2 Skipped · 67% Adherence');
      expect(heatmapSection.textContent).not.toContain('99 Active Days');
      expect(
        heatmapSection.querySelector('[role="region"]')?.getAttribute('aria-label')
      ).toContain('4 active days');

      // Switch global timeRange to ALL -> monthly heatmap footer stays locked to October counts
      const allBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'ALL')!;
      act(() => {
        allBtn.click();
      });
      expect(heatmapSection.textContent).toContain('4 Active Days · 2 Skipped · 67% Adherence');

      // Navigate to September (previous month) -> reflects September summary
      const prevBtn = container.querySelector('button[aria-label="Previous Month"]') as HTMLButtonElement;
      act(() => {
        prevBtn.click();
      });
      expect(heatmapSection.textContent).toContain('9 Active Days · 1 Skipped · 90% Adherence');

      // Navigate forward twice to November (future month) -> shows unavailable — Adherence
      const nextBtn = container.querySelector('button[aria-label="Next Month"]') as HTMLButtonElement;
      act(() => {
        nextBtn.click();
      });
      act(() => {
        nextBtn.click();
      });
      expect(heatmapSection.textContent).toContain('0 Active Days · 0 Skipped · — Adherence');
    });

    it('orders Monthly Training Analytics & compact latest-month preview before Training Sessions, supports report expand/select/close & saved tab state, hides panel when empty, distinguishes empty vs search-empty states, and binds verification checkbox label', async () => {
      // 1. Empty state: no monthly summaries -> must NOT render an empty analytics panel
      const mockFitnessEmpty = createMockFitnessContext({ logs: {} });
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        sortedLogs: [],
        routineMap: new Map(INITIAL_ROUTINES.map((w): [string, Routine] => [w.id, w])),
        workoutMap: new Map(INITIAL_ROUTINES.map((w): [string, Routine] => [w.id, w])),
        index: buildFitnessIndex({}),
        prEvents: [],
        getStrengthTrendForRange: () => ({ percentChange: null, comparableExercises: 0, confidence: 'low', currentValue: 0, previousValue: 0, exerciseBreakdown: [] }),
        getVolumeForRange: () => 0,
      } as any);

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitnessEmpty}>
            <ConfirmProvider>
              <HistoryView />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });
      expect(container.textContent).toContain('No Workouts Logged Yet');
      expect(container.textContent).not.toContain('Monthly Training Analytics');
      expect(container.querySelector('[data-testid="latest-month-preview"]')).toBeNull();

      // 2. Populated multi-month logs (Sep 2026 & Oct 2026, passed unsorted by date)
      const multiMonthLogs = [
        makeTestSessionLog({
          id: 'l-sep',
          routineId: 'push-a',
          routineSnapshot: { name: 'Push Day A', type: 'push' },
          date: '2026-09-12',
          complete: true,
          durationMinutes: 45,
          sets: { e1: [{ id: 's-sep', weight: '80', reps: '5', done: true }] },
        }),
        makeTestSessionLog({
          id: 'l-oct-1',
          routineId: 'push-a',
          routineSnapshot: { name: 'Push Day A', type: 'push' },
          date: '2026-10-10',
          complete: true,
          durationMinutes: 40,
          sets: { e1: [{ id: 's-oct-1', weight: '100', reps: '5', done: true }] },
        }),
        makeTestSessionLog({
          id: 'l-oct-2',
          routineId: 'pull-a',
          routineSnapshot: { name: 'Pull Day A', type: 'pull' },
          date: '2026-10-14',
          complete: true,
          durationMinutes: 50,
          sets: { e7: [{ id: 's-oct-2', weight: '90', reps: '10', done: true }] },
        }),
      ];
      const mockFitnessWithLogs = createMockFitnessContext({
        logs: Object.fromEntries(multiMonthLogs.map((l) => [l.id, l])),
      });
      const idx = buildFitnessIndex(mockFitnessWithLogs.logs);
      const prEventsFixture = [
        { id: 'pr-1', exerciseDefinitionId: 'e1', exerciseName: 'Incline DB Press', date: '2026-10-10', monthKey: '2026-10', weight: 100, reps: 5, e1rm: 116.7, isWeightPR: true, isE1RMPR: true },
        { id: 'pr-2', exerciseDefinitionId: 'e7', exerciseName: 'Lat Pulldown', date: '2026-10-14', monthKey: '2026-10', weight: 90, reps: 10, e1rm: 120, isWeightPR: true, isE1RMPR: true },
        { id: 'pr-sep', exerciseDefinitionId: 'e1', exerciseName: 'Incline DB Press', date: '2026-09-12', monthKey: '2026-09', weight: 80, reps: 5, e1rm: 93.3, isWeightPR: true, isE1RMPR: true },
      ];
      const onSaveState = vi.fn();

      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        sortedLogs: multiMonthLogs,
        routineMap: new Map(INITIAL_ROUTINES.map((w): [string, Routine] => [w.id, w])),
        workoutMap: new Map(INITIAL_ROUTINES.map((w): [string, Routine] => [w.id, w])),
        index: idx,
        prEvents: prEventsFixture,
        getStrengthTrendForRange: () => ({ percentChange: 12.5, comparableExercises: 1, confidence: 'low', currentValue: 116.7, previousValue: 93.3, exerciseBreakdown: [] }),
        getVolumeForRange: (start: string) => (start.startsWith('2026-10') ? 1400 : 400),
      } as any);

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitnessWithLogs}>
            <ConfirmProvider>
              <HistoryView onSaveState={onSaveState} />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const html = container.innerHTML;
      expect(html.indexOf('Monthly Training Analytics')).toBeLessThan(html.indexOf('Training Sessions'));
      expect(html.indexOf('data-testid="latest-month-preview"')).toBeLessThan(html.indexOf('Training Sessions'));

      const preview = container.querySelector('[data-testid="latest-month-preview"]') as HTMLElement;
      expect(preview).toBeTruthy();
      expect(preview.textContent).toContain('October 2026');
      expect(preview.textContent).toContain('2');
      expect(preview.textContent).toContain('1.4k');
      expect(preview.textContent).toContain('kg');

      const reportsToggle = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Monthly Reports')
      ) as HTMLButtonElement;
      expect(reportsToggle).toBeTruthy();
      expect(reportsToggle.getAttribute('aria-expanded')).toBe('false');

      // Open Monthly Reports, select September, verify details, Close Report
      act(() => {
        reportsToggle.click();
      });
      expect(reportsToggle.getAttribute('aria-expanded')).toBe('true');

      const sepCard = Array.from(container.querySelectorAll('[aria-pressed]')).find((el) =>
        el.textContent?.includes('2026-09')
      ) as HTMLElement;
      expect(sepCard).toBeTruthy();
      act(() => {
        sepCard.click();
      });
      expect(sepCard.getAttribute('aria-pressed')).toBe('true');
      expect(container.textContent).toContain('Window Volume');
      expect(container.textContent).toContain('400');

      const closeReportBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.trim() === 'Close Report'
      ) as HTMLButtonElement;
      expect(closeReportBtn).toBeTruthy();
      await act(async () => {
        closeReportBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 350));
      });
      expect(sepCard.getAttribute('aria-pressed')).toBe('false');
      expect(container.textContent).not.toContain('Window Volume');

      // Restore savedState with preselected month tab -> remounts cleanly like switching back to History tab
      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitnessWithLogs}>
            <ConfirmProvider>
              <HistoryView
                key="restored-history-tab"
                savedState={{ search: '', expandedDate: null, selectedExKey: null, activeMonthTab: '2026-10' }}
                onSaveState={onSaveState}
              />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });
      expect(container.textContent).toContain('Hide Monthly Reports');
      expect(container.textContent).toContain('Window Volume');

      // Open editor and check verification checkbox htmlFor -> id binding
      const editBtn = container.querySelector('button[aria-label="Edit session logs"]') as HTMLButtonElement;
      act(() => {
        editBtn.click();
      });
      const verifyInput = container.querySelector('input[type="checkbox"]') as HTMLInputElement;
      const verifyLabel = verifyInput?.closest('label');
      expect(verifyInput?.id).toBeTruthy();
      expect(verifyLabel?.getAttribute('for')).toBe(verifyInput?.id);

      // Filter search placeholder uses accessible phrasing and distinguishes empty search state & Clear Filters action
      const searchInput = container.querySelector('input[type="search"]') as HTMLInputElement;
      expect(searchInput.getAttribute('placeholder')).toBe('Search date, routine or exercise…');
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      act(() => {
        nativeSetter?.call(searchInput, 'zzzznonexistent');
        searchInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(container.textContent).toContain('No Matching Sessions');
      const clearBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Clear Filters')
      ) as HTMLButtonElement;
      expect(clearBtn).toBeTruthy();
      act(() => {
        clearBtn.click();
      });
      expect(container.textContent).not.toContain('No Matching Sessions');
    });

    it('renders complete non-color status glyphs across past/today/future cells and separates Status vs Routines legends', () => {
      const calWorkouts: Routine[] = [
        makeTestRoutine({ id: 'wo-push', name: 'Push A', badge: 'PUSH A', type: 'push' }),
        makeTestRoutine({ id: 'wo-rest', name: 'Rest Day', badge: 'REST', type: 'rest' }),
      ];
      const calWorkoutMap = new Map<string, Routine>(calWorkouts.map((w): [string, Routine] => [w.id, w]));
      const calCoreMap = new Map<number, Routine>([
        [1, calWorkouts[0]],
        [2, calWorkouts[1]],
      ]);
      const calLogsMap = new Map<string, any[]>([
        ['2026-10-10', [makeTestSessionLog({ id: 'l1', routineId: 'wo-push', routineSnapshot: { name: 'Push A', type: 'push' }, date: '2026-10-10', complete: true, durationMinutes: 40 })]],
        ['2026-10-11', [makeTestSessionLog({ id: 'l2', routineId: 'wo-push', routineSnapshot: { name: 'Push A', type: 'push' }, date: '2026-10-11', complete: false, durationMinutes: 15 })]],
      ]);
      const calProgram = makeTestProgram({
        id: 'prog-cal',
        routineIds: ['wo-push', 'wo-rest'],
        schedule: {
          mode: 'rotation',
          anchorDate: '2026-10-01',
          cycleLength: 2,
          slots: [
            { position: 1, kind: 'routine', routineId: 'wo-push' },
            { position: 2, kind: 'recovery', routineId: 'wo-rest', label: 'Rest Day' },
          ],
          progressionMode: 'strict_calendar',
        },
      });
      const baseResolver = buildProgramScheduleResolver({
        program: calProgram,
        routines: calWorkoutMap,
        logsByDate: calLogsMap,
        referenceToday: new Date('2026-10-15T12:00:00Z'),
      });
      const resolver = {
        ...baseResolver,
        getDayState: (dateOrStr: Date | string) => {
          const dateStr = typeof dateOrStr === 'string' ? dateOrStr : `${dateOrStr.getFullYear()}-${String(dateOrStr.getMonth() + 1).padStart(2, '0')}-${String(dateOrStr.getDate()).padStart(2, '0')}`;
          const dayNum = Number(dateStr.split('-')[2]);
          if (dayNum === 13 || dayNum === 16) {
            return {
              dateStr,
              kind: 'recovery' as const,
              isScheduledRest: true,
              isScheduledTraining: false,
              isCompleted: false,
              isSkipped: false,
              isPartial: false,
              isPending: false,
              expectedRoutine: calWorkouts[1],
              slot: { position: 2, kind: 'recovery' as const, routineId: 'wo-rest', label: 'Rest Day' },
            };
          }
          if (dayNum === 18) {
            return {
              dateStr,
              kind: 'unassigned' as const,
              isScheduledRest: false,
              isScheduledTraining: false,
              isCompleted: false,
              isSkipped: false,
              isPartial: false,
              isPending: false,
              expectedRoutine: undefined,
            };
          }
          return {
            dateStr,
            kind: 'routine' as const,
            isScheduledRest: false,
            isScheduledTraining: true,
            isCompleted: false,
            isSkipped: dayNum < 15 && dayNum !== 10 && dayNum !== 11,
            isPartial: dayNum === 11,
            isPending: dayNum >= 15,
            expectedRoutine: calWorkouts[0],
            slot: { position: 1, kind: 'routine' as const, routineId: 'wo-push' },
          };
        },
      };

      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        currentDate: new Date('2026-10-15T12:00:00Z'),
        todayStr: '2026-10-15',
        index: {
          logsByDate: calLogsMap,
          volumeByDate: {},
          completedSetsByDate: {},
          plannedSetsByDate: {},
        } as any,
        activeProgram: calProgram,
        programScheduleResolver: resolver,
        routineMap: calWorkoutMap,
        workoutMap: calWorkoutMap,
        coreWorkoutByCycleDayMap: calCoreMap,
        getCycleDayForDate: (d: Date) => {
          const dayNum = d.getDate();
          if (dayNum === 13 || dayNum === 16) return 2;
          if (dayNum === 18) return 99;
          return 1;
        },
        resolveExerciseMeta: () => ({ name: 'Bench Press', target: 'Chest' }),
      } as any);

      act(() => {
        root.render(
          <FitnessContext.Provider value={createMockFitnessContext({ routines: calWorkouts, activeProgram: calProgram, programs: [calProgram] })}>
            <Calendar />
          </FitnessContext.Provider>
        );
      });

      const completedDay = container.querySelector('[data-testid="calendar-day-2026-10-10"]');
      const partialDay = container.querySelector('[data-testid="calendar-day-2026-10-11"]');
      const missedDay = container.querySelector('[data-testid="calendar-day-2026-10-12"]');
      const pastRestDay = container.querySelector('[data-testid="calendar-day-2026-10-13"]');
      const todayScheduledDay = container.querySelector('[data-testid="calendar-day-2026-10-15"]');
      const futureRestDay = container.querySelector('[data-testid="calendar-day-2026-10-16"]');
      const futureScheduledDay = container.querySelector('[data-testid="calendar-day-2026-10-17"]');
      const offProtocolDay = container.querySelector('[data-testid="calendar-day-2026-10-18"]');

      expect(completedDay?.textContent).toContain('✓');
      expect(partialDay?.textContent).toContain('◐');
      expect(missedDay?.textContent).toContain('!');
      expect(pastRestDay?.textContent).toContain('—');
      expect(todayScheduledDay?.textContent).toContain('·');
      expect(todayScheduledDay?.textContent).not.toContain('!');
      expect(futureRestDay?.textContent).toContain('—');
      expect(futureRestDay?.textContent).not.toContain('·');
      expect(futureScheduledDay?.textContent).toContain('·');
      expect(offProtocolDay?.querySelector('span[aria-hidden="true"]')?.textContent?.trim() || '').not.toMatch(/[✓◐!·—]/);

      const text = container.textContent || '';
      const statusIdx = text.indexOf('Status:');
      const routinesIdx = text.indexOf('Routines:');
      expect(statusIdx).toBeGreaterThan(-1);
      expect(routinesIdx).toBeGreaterThan(statusIdx);

      const statusLegendText = text.slice(statusIdx, routinesIdx);
      const routinesLegendText = text.slice(routinesIdx);

      expect(statusLegendText).toContain('✓ Completed');
      expect(statusLegendText).toContain('◐ Incomplete');
      expect(statusLegendText).toContain('! Missed');
      expect(statusLegendText).toContain('· Scheduled');
      expect(statusLegendText).toContain('— Rest');

      expect(routinesLegendText).not.toContain('Missed');
      expect(routinesLegendText).not.toContain('Incomplete');
    });

    it('shows scope banners, Unsaved Changes badge, inline validation, and single bottom Cancel/Save Changes actions in ExerciseEditor', () => {
      const def = makeTestExercise({
        id: 'bench-press',
        name: 'Barbell Bench Press',
        target: 'Chest',
      });
      const assignment = makeTestRoutineExercise({
        id: 'assign-bench',
        exerciseDefinitionId: 'bench-press',
        prescribedSets: 3,
        prescribedReps: '8',
      });
      const routine = makeTestRoutine({
        id: 'push-a',
        name: 'Push Protocol Alpha',
        badge: 'PUSH A',
        type: 'push',
        exerciseAssignments: [assignment],
      });

      act(() => {
        root.render(
          <ConfirmProvider>
            <ExerciseEditor
              definition={def}
              assignment={assignment}
              routine={routine}
              allDefinitions={[def]}
              routines={[routine]}
              onSaveDefinition={vi.fn()}
              onSaveAssignment={vi.fn()}
              onCancel={vi.fn()}
            />
          </ConfirmProvider>
        );
      });

      expect(container.textContent).toContain('Routine-Specific Prescription · Push Protocol Alpha');
      expect(container.textContent).not.toContain('Unsaved Changes');

      // Single Cancel and single primary Save Changes action (no duplicate top actions or "Save Exercise")
      const cancelButtonsProg = Array.from(container.querySelectorAll('button')).filter(
        (b) => b.textContent?.trim() === 'Cancel'
      );
      const saveButtonsProg = Array.from(container.querySelectorAll('button')).filter(
        (b) => b.textContent?.trim() === 'Save Changes'
      );
      expect(cancelButtonsProg).toHaveLength(1);
      expect(saveButtonsProg).toHaveLength(1);
      expect(container.textContent).not.toContain('Save Exercise');

      // Render in Global Library mode (no routine) with fresh mount key so name input is editable and inline validation triggers cleanly
      act(() => {
        root.render(
          <ConfirmProvider>
            <ExerciseEditor
              key="global-mode"
              definition={def}
              assignment={null}
              routine={null}
              allDefinitions={[def]}
              routines={[routine]}
              onSaveDefinition={vi.fn()}
              onCancel={vi.fn()}
            />
          </ConfirmProvider>
        );
      });
      expect(container.textContent).toContain('Global Exercise Definition');
      expect(
        Array.from(container.querySelectorAll('button')).filter((b) => b.textContent?.trim() === 'Save Changes')
      ).toHaveLength(1);

      const nameInput = container.querySelector('input[required]') as HTMLInputElement;
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      act(() => {
        nativeSetter?.call(nameInput, '');
        nameInput.dispatchEvent(new Event('input', { bubbles: true }));
      });
      expect(container.textContent).toContain('Unsaved Changes');
      expect(container.querySelector('[role="alert"]')?.textContent).toContain('Exercise name is required.');
    });

    it('restores focus to status trigger when closing Layout cloud popover via Escape and preserves Finish text in SessionView', () => {
      const mockFitness = createMockFitnessContext();
      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <Layout activeTab="dashboard" onTabChange={() => {}}>
              <div>Content</div>
            </Layout>
          </FitnessContext.Provider>
        );
      });

      const statusBtn = container.querySelector('button.group\\/sync') as HTMLButtonElement;
      act(() => {
        statusBtn.focus();
        statusBtn.click();
      });
      expect(container.querySelector('#cloud-status-popover')).toBeTruthy();

      const otherEl = document.createElement('button');
      container.appendChild(otherEl);
      act(() => {
        otherEl.focus();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(statusBtn.getAttribute('aria-expanded')).toBe('false');
      expect(statusBtn.hasAttribute('aria-controls')).toBe(false);
      expect(document.activeElement).toBe(statusBtn);

      const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        index: buildFitnessIndex([], defsMap),
        getLatestForExercise: () => null,
        getWeightPRForExercise: () => null,
        getE1RMPRForExercise: () => null,
        getHistoryForExercise: () => [],
      } as any);

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <ConfirmProvider>
              <SessionView routineId={INITIAL_ROUTINES[0].id} onExit={vi.fn()} />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const finishBtn = container.querySelector('button[aria-label="Finish Session"]') as HTMLButtonElement;
      expect(finishBtn).toBeTruthy();
      expect(finishBtn.textContent).toContain('Finish');
    });

    it('renders PrivacyPolicyModal explanatory paragraphs with legible bodySecondary scale rather than micro/caption uppercase', () => {
      act(() => {
        root.render(<PrivacyPolicyModal isOpen={true} onClose={vi.fn()} />);
      });

      const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
      expect(dialog).toBeTruthy();

      const expectedParagraphSnippets = [
        'GAINLOG is architected as an offline-first fitness protocol tracker.',
        'GAINLOG collects only the fitness and account data necessary',
        'When you request AI Coaching for an exercise,',
        'Cloud synchronization is powered by Google Firebase Firestore.',
        'You retain complete ownership over your data at all times:',
      ];

      const paragraphs = Array.from(dialog.querySelectorAll('p'));
      expectedParagraphSnippets.forEach((snippet) => {
        const match = paragraphs.find((p) => p.textContent?.includes(snippet));
        expect(match, `Missing paragraph containing "${snippet}"`).toBeTruthy();
        expect(match!.className).toContain('text-xs');
        expect(match!.className).not.toContain('text-[9px]');
        expect(match!.className).not.toContain('text-[10px]');
        expect(match!.className).not.toContain('uppercase');
      });
    });

    it('verifies SessionView Finish readiness states, manual extra sets, shorter-than-programmed set validation, one-time animation lifecycle, reduced-motion compliance, and completion persistence', async () => {
      vi.useFakeTimers();
      mockReducedMotion = false;
      window.localStorage.clear();

      const customWorkout: Routine = makeTestRoutine({
        id: 'wo-finish-test',
        name: 'Push Short Protocol',
        badge: 'DAY 1 · PUSH',
        type: 'push',
        exerciseAssignments: [
          makeTestRoutineExercise({ id: 'e1', exerciseDefinitionId: 'e1', prescribedSets: 2, prescribedReps: '8', note: '' }),
        ],
      });

      // Pure helper invariant checks: missing/shorter-than-programmed AND uncompleted manual extra sets must NOT count as complete
      const isAllProgrammedComplete = (w: Routine, sets: Record<string, any[]>) => {
        const st = getProgrammedFinishStatus(w, sets);
        return st.totalProgrammedSets > 0 && !st.hasIncompleteProgrammedSets;
      };
      expect(isAllProgrammedComplete(customWorkout, {})).toBe(false);
      expect(getSessionSetCounts(customWorkout, {})).toEqual({ completedSets: 0, targetSets: 2 });
      expect(
        isAllProgrammedComplete(customWorkout, {
          e1: [{ id: 'only-one', weight: '100', reps: '8', done: true }],
        })
      ).toBe(false);
      expect(
        getSessionSetCounts(customWorkout, {
          e1: [{ id: 'only-one', weight: '100', reps: '8', done: true }],
        })
      ).toEqual({ completedSets: 1, targetSets: 2 });
      expect(
        isAllProgrammedComplete(customWorkout, {
          e1: [
            { id: 's1', weight: '100', reps: '8', done: true },
            { id: 's2', weight: '100', reps: '8', done: false },
          ],
        })
      ).toBe(false);
      expect(
        isAllProgrammedComplete(customWorkout, {
          e1: [
            { id: 's1', weight: '100', reps: '8', done: true },
            { id: 's2', weight: '100', reps: '8', done: true },
          ],
        })
      ).toBe(true);
      expect(
        getSessionSetCounts(customWorkout, {
          e1: [
            { id: 's1', weight: '100', reps: '8', done: true },
            { id: 's2', weight: '100', reps: '8', done: true },
            { id: 's3', weight: '100', reps: '8', done: false },
          ],
        })
      ).toEqual({ completedSets: 2, targetSets: 3 });
      expect(
        isAllProgrammedComplete(customWorkout, {
          e1: [
            { id: 's1', weight: '100', reps: '8', done: true },
            { id: 's2', weight: '100', reps: '8', done: true },
            { id: 's3', weight: '100', reps: '8', done: false },
          ],
        })
      ).toBe(true);
      expect(
        isAllProgrammedComplete(customWorkout, {
          e1: [
            { id: 's1', weight: '100', reps: '8', done: true },
            { id: 's2', weight: '100', reps: '8', done: true },
            { id: 's3', weight: '100', reps: '8', done: true },
          ],
        })
      ).toBe(true);
      expect(
        isAllProgrammedComplete(
          makeTestRoutine({
            ...customWorkout,
            exerciseAssignments: [makeTestRoutineExercise({ id: 'e1', exerciseDefinitionId: 'e1', prescribedSets: 0, prescribedReps: '8' })],
          }),
          {}
        )
      ).toBe(false);

      const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        index: buildFitnessIndex([], defsMap),
        getLatestForExercise: () => null,
        getLatestForAssignment: () => null,
        getWeightPRForExercise: () => null,
        getE1RMPRForExercise: () => null,
        getHistoryForExercise: () => [],
      } as any);

      const addLog = vi.fn().mockResolvedValue({ success: true, localPersisted: true });
      const baseFitness = createMockFitnessContext({
        routines: [customWorkout],
        addLog,
      });

      const renderSession = (fitnessOverride = baseFitness) => {
        act(() => {
          root.render(
            <FitnessContext.Provider value={fitnessOverride}>
              <ActiveSessionProvider>
                <ConfirmProvider>
                  <SessionView routineId="wo-finish-test" onExit={vi.fn()} />
                </ConfirmProvider>
              </ActiveSessionProvider>
            </FitnessContext.Provider>
          );
        });
      };

      renderSession();

      // 1. Initially incomplete: restrained secondary styling, stays enabled, >=44px height, no glow ring
      let finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn).toBeTruthy();
      expect(finishBtn.disabled).toBe(false);
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('false');
      expect(finishBtn.getAttribute('data-finish-animating')).toBe('false');
      expect(finishBtn.getAttribute('data-finish-animation-count')).toBe('0');
      expect(finishBtn.className).not.toContain('bg-orange-500');
      expect(finishBtn.className).not.toContain('ring-1');
      expect(finishBtn.className).toContain('min-h-[44px]');
      expect(finishBtn.className).toContain('h-11');

      // 2. Complete first set only -> still incomplete
      let markDoneBtns = Array.from(
        container.querySelectorAll('button[aria-label="Mark set complete"]')
      ) as HTMLButtonElement[];
      expect(markDoneBtns).toHaveLength(2);
      const weightInputs = Array.from(container.querySelectorAll('input[aria-label$="weight"]')) as HTMLInputElement[];
      const repInputs = Array.from(container.querySelectorAll('input[aria-label$="reps"]')) as HTMLInputElement[];
      const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      act(() => {
        nativeSetter?.call(weightInputs[0], '100');
        weightInputs[0].dispatchEvent(new Event('input', { bubbles: true }));
        nativeSetter?.call(repInputs[0], '5');
        repInputs[0].dispatchEvent(new Event('input', { bubbles: true }));
        nativeSetter?.call(weightInputs[1], '100');
        weightInputs[1].dispatchEvent(new Event('input', { bubbles: true }));
        nativeSetter?.call(repInputs[1], '5');
        repInputs[1].dispatchEvent(new Event('input', { bubbles: true }));
      });
      act(() => {
        markDoneBtns[0].click();
      });
      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('false');
      expect(finishBtn.getAttribute('data-finish-animation-count')).toBe('0');

      // 3. Complete final programmed set -> promotes to primary orange + Check icon & triggers ONE animation
      markDoneBtns = Array.from(
        container.querySelectorAll('button[aria-label="Mark set complete"]')
      ) as HTMLButtonElement[];
      expect(markDoneBtns).toHaveLength(1);
      act(() => {
        markDoneBtns[0].click();
      });

      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('true');
      expect(finishBtn.getAttribute('data-finish-animating')).toBe('true');
      expect(finishBtn.getAttribute('data-finish-animation-count')).toBe('1');
      expect(finishBtn.className).toContain('bg-orange-500');
      expect(finishBtn.querySelector('svg')).toBeTruthy();

      // Advance past 520ms animation timeout -> stops animating, stays ready
      act(() => {
        vi.advanceTimersByTime(600);
      });
      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('true');
      expect(finishBtn.getAttribute('data-finish-animating')).toBe('false');
      expect(finishBtn.getAttribute('data-finish-animation-count')).toBe('1');

      // 4. Unrelated rerender while still complete -> does NOT restart animation
      renderSession({ ...baseFitness });
      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.getAttribute('data-finish-animating')).toBe('false');
      expect(finishBtn.getAttribute('data-finish-animation-count')).toBe('1');

      // 5. Unchecking a set clears ready state; re-completing triggers ONE new animation
      const uncheckBtns = Array.from(
        container.querySelectorAll('button[aria-label="Mark set incomplete"]')
      ) as HTMLButtonElement[];
      expect(uncheckBtns).toHaveLength(2);
      act(() => {
        uncheckBtns[1].click();
      });
      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('false');
      expect(finishBtn.className).not.toContain('bg-orange-500');

      const recheckBtn = container.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
      act(() => {
        recheckBtn.click();
      });
      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('true');
      expect(finishBtn.getAttribute('data-finish-animating')).toBe('true');
      expect(finishBtn.getAttribute('data-finish-animation-count')).toBe('2');

      act(() => {
        vi.advanceTimersByTime(600);
      });

      // 5b. Adding a manual set updates sticky header logged-set denominator (2/3 LOGGED) while ExerciseCard (2/2 Done) and Finish stay ready (all programmed sets done)
      const addExtraSetBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Add Additional Set')
      ) as HTMLButtonElement;
      expect(addExtraSetBtn).toBeTruthy();
      act(() => {
        addExtraSetBtn.click();
      });

      expect(container.textContent).toContain('2/3 LOGGED');
      expect(container.textContent).toContain('2/2 Done');
      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.disabled).toBe(false);
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('true');
      expect(finishBtn.className).toContain('bg-orange-500');
      expect(addLog).not.toHaveBeenCalled();

      // Completing the manually added 3rd set updates logged counter to 3/3 LOGGED while card & Finish remain ready
      const thirdSetDoneBtn = container.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
      expect(thirdSetDoneBtn).toBeTruthy();
      act(() => {
        thirdSetDoneBtn.click();
      });

      expect(container.textContent).toContain('3/3 LOGGED');
      expect(container.textContent).toContain('2/2 Done');
      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('true');
      expect(finishBtn.getAttribute('data-finish-animation-count')).toBe('2');
      expect(finishBtn.className).toContain('bg-orange-500');
      expect(addLog).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(600);
      });

      // 5c. Deleting sets below ex.sets (from 3 -> 2 -> uncheck 1 -> delete down to 1 done row when ex.sets === 2) keeps Finish incomplete
      const allUncheckBtns = Array.from(
        container.querySelectorAll('button[aria-label="Mark set incomplete"]')
      ) as HTMLButtonElement[];
      act(() => {
        allUncheckBtns[2].click();
      });
      let deleteBtns = Array.from(
        container.querySelectorAll('button[aria-label="Delete this set"]')
      ) as HTMLButtonElement[];
      await act(async () => {
        deleteBtns[2].click();
      });
      const remainingUncheckBtns = Array.from(
        container.querySelectorAll('button[aria-label="Mark set incomplete"]')
      ) as HTMLButtonElement[];
      act(() => {
        remainingUncheckBtns[1].click();
      });
      deleteBtns = Array.from(
        container.querySelectorAll('button[aria-label="Delete this set"]')
      ) as HTMLButtonElement[];
      await act(async () => {
        deleteBtns[1].click();
      });
      expect(container.textContent).toContain('1/2 LOGGED');
      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('false');
      expect(finishBtn.disabled).toBe(false);
      expect(addLog).not.toHaveBeenCalled();

      // 6. Reduced motion skips animation while preserving static ready styling
      mockReducedMotion = true;
      window.localStorage.clear();
      act(() => {
        root.unmount();
        root = createRoot(container);
      });
      renderSession();
      const rmMarks = Array.from(
        container.querySelectorAll('button[aria-label="Mark set complete"]')
      ) as HTMLButtonElement[];
      act(() => {
        rmMarks[0].click();
      });
      act(() => {
        (container.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement).click();
      });
      finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
      expect(finishBtn.getAttribute('data-finish-ready')).toBe('true');
      expect(finishBtn.getAttribute('data-finish-animating')).toBe('false');
      expect(finishBtn.getAttribute('data-finish-animation-count')).toBe('0');
      expect(finishBtn.className).toContain('bg-orange-500');

      // 7. Finishing persists via addLog & displays summary cleanly
      vi.useRealTimers();
      await act(async () => {
        finishBtn.click();
      });
      expect(addLog).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain('Session Cleared');

      mockReducedMotion = false;
      window.localStorage.clear();
    });

    it('enforces Analytics progressive disclosure, removes weekly targets, renders nonExternalProgressions fields accurately, and ensures accessible Badge text contrast', () => {
      const mockFitness = createMockFitnessContext();
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        trainingStreak: { currentStreak: 3, longestStreak: 5 },
        adherenceInsight: { percent: 90, completedScheduled: 9, evaluatedScheduledWorkouts: 10, pendingScheduledWorkouts: 0 },
        performanceScore: { score: 85, status: 'Custom Index', confidence: 'medium', availableComponentsCount: 4, availableWeightSum: 1 },
        currentDate: new Date('2026-10-26T12:00:00Z'),
        todayStr: '2026-10-26',
        index: buildFitnessIndex({}),
      } as any);

      const fixture = createAnalyticsFixture();
      fixture.aggregated.periodComparison = {
        currentRange: { start: '2026-09-27', end: '2026-10-26' },
        previousRange: { start: '2026-08-28', end: '2026-09-26' },
        current: { volume: 12000, completedSets: 45, completedSessions: 8, activeDays: 8, muscleBalance: { totalAttributedWSE: 52.5 } },
        previous: { volume: 10000, completedSets: 40, completedSessions: 7, activeDays: 7, muscleBalance: { totalAttributedWSE: 46 } },
        volume: { label: '+20%' },
        completedSets: { label: '+12.5%' },
        muscleWSE: { label: '+14.1%' },
      };
      fixture.repBandPRs = [
        {
          exerciseDefinitionId: 'e1',
          exerciseName: 'Bench Press',
          category: 'Chest',
          bands: { '1-5': { weight: 100, reps: 5 }, '6-10': { weight: 85, reps: 8 } },
          latestDate: '2026-10-25',
        },
      ];
      fixture.nonExternalProgressions = [
        {
          exerciseDefinitionId: 'dip_added',
          exerciseName: 'Weighted Dips',
          loadMode: 'added_load',
          category: 'Chest',
          points: [{ date: '2026-10-10' }, { date: '2026-10-20' }],
          latestDetail: '+20kg × 8',
          progressDeltaLabel: '+5kg added at 8 reps',
          improved: true,
        },
      ];
      fixture.unifiedInsights = [
        { id: 'i1', priority: 1, summary: 'Insight One', badgeColor: 'emerald', badgeLabel: '+5%' },
        { id: 'i2', priority: 2, summary: 'Insight Two', badgeColor: 'zinc' },
        { id: 'i3', priority: 3, summary: 'Insight Three', badgeColor: 'amber', badgeLabel: 'Review' },
        { id: 'i4', priority: 4, summary: 'Insight Four', badgeColor: 'zinc', badgeLabel: 'Pattern' },
      ];

      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(fixture);

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });

      // Weekly primary-set target editor removed
      expect(container.textContent).not.toContain('Weekly Primary-Set Reference Targets');
      expect(container.textContent).not.toContain('Set Targets');

      // Epley formula disclosed under Estimated 1RM Progression
      expect(container.textContent).toContain('Epley formula: weight × (1 + reps / 30), capped at 30 reps');

      // Period Breakdown collapsed by default; expands on click
      expect(container.textContent).not.toContain('External Tonnage');
      const periodBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Period Breakdown')
      ) as HTMLButtonElement;
      expect(periodBtn).toBeTruthy();
      act(() => {
        periodBtn.click();
      });
      expect(container.textContent).toContain('External Tonnage');

      // Secondary Records & Bodyweight Progressions collapsed by default; expands on click & renders accurate fields
      expect(container.textContent).not.toContain('Weighted Dips');
      const secondaryBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Show Details (2)')
      ) as HTMLButtonElement;
      expect(secondaryBtn).toBeTruthy();
      act(() => {
        secondaryBtn.click();
      });
      expect(container.textContent).toContain('Weighted Dips');
      expect(container.textContent).toContain('2 sessions · Latest: +20kg × 8');
      expect(container.textContent).toContain('+5kg added at 8 reps');

      // Performance Insights capped at Top 3 with View All (4) toggle
      expect(container.textContent).toContain('Insight One');
      expect(container.textContent).toContain('Insight Three');
      expect(container.textContent).not.toContain('Insight Four');
      const viewAllInsightsBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('View All (4)')
      ) as HTMLButtonElement;
      expect(viewAllInsightsBtn).toBeTruthy();
      act(() => {
        viewAllInsightsBtn.click();
      });
      expect(container.textContent).toContain('Insight Four');

      // Dark colorOverride (#71717a / #e879f9) on subtle Badge automatically gets readable lightened text color
      const unresolvedBadgeHtml = renderToString(
        <Badge label="UNRESOLVED (2)" colorOverride="#71717a" variant="subtle" size="sm" />
      );
      expect(unresolvedBadgeHtml).not.toMatch(/(?:^|[;"'])color:#71717a\b/);
      expect(unresolvedBadgeHtml).toMatch(/;color:#(?!71717a)[0-9a-f]{6}\b/);
    });

    it('uses neutral/indigo accents for Performance Score across score tiers, wires all 4 Analytics hero KPI detailActions, collapses Prior Comparisons, and shows unclassified movement-pattern count', () => {
      const mockFitness = createMockFitnessContext();
      const scrollSpy = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});

      const renderScore = (score: number | null) => {
        vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
          trainingStreak: { currentStreak: 4, longestStreak: 6 },
          adherenceInsight: { percent: 88, completedScheduled: 8, evaluatedScheduledWorkouts: 9, pendingScheduledWorkouts: 0 },
          performanceScore: {
            score,
            status: score === null ? 'Unavailable' : 'Custom Index',
            confidence: 'medium',
            availableComponentsCount: score === null ? 2 : 4,
            availableWeightSum: score === null ? 0.45 : 1,
            evaluationWindow: {
              currentRange: { start: '2026-09-29', end: '2026-10-26' },
              previousRange: { start: '2026-09-01', end: '2026-09-28' },
            },
            components: {
              adherence: { available: true, score: 88, baseWeight: 0.3, weight: 0.3, sampleCount: 9, minimumSampleCount: 4, windowType: 'current_window', windowDescription: 'Rolling 28D' },
              completion: { available: true, score: 95, baseWeight: 0.15, weight: 0.15, sampleCount: 20, minimumSampleCount: 10, windowType: 'current_window', windowDescription: 'Rolling 28D' },
              strengthProgression: { available: true, score: 75, baseWeight: 0.35, weight: 0.35, sampleCount: 4, minimumSampleCount: 3, windowType: 'previous_window', windowDescription: 'vs Prior 28D' },
              volumeConsistency: {
                available: true,
                score: 80,
                baseWeight: 0.2,
                weight: 0.2,
                sampleCount: 4,
                minimumSampleCount: 3,
                windowType: 'calendar_weeks',
                dateRange: { start: '2026-09-28', end: '2026-10-25' },
                windowDescription: '4 elapsed Mon–Sun weeks (2026-09-28 to 2026-10-25)',
              },
            },
          },
          currentDate: new Date('2026-10-26T12:00:00Z'),
          todayStr: '2026-10-26',
          index: buildFitnessIndex({}),
        } as any);

        const fixture = createAnalyticsFixture();
        fixture.exerciseProgressions = [
          {
            exerciseDefinitionId: 'ex-bench',
            exerciseName: 'Barbell Bench Press',
            previousBestE1RM: 110,
            currentBestE1RM: 116.7,
            previousSamples: 2,
            currentSamples: 3,
            percentChange: 6.1,
            status: 'improving',
          },
        ];
        fixture.movementPatternBalance = {
          totalEligibleSets: 10,
          classifiedSets: 7,
          unclassifiedSets: 3,
          coveragePercent: 70,
          pushPullSummary: { pushSets: 4, pullSets: 3, available: true, note: 'Upper-body classified sets only.' },
          horizontalVerticalSummary: { horizontalSets: 5, verticalSets: 2, available: true, note: 'Upper-body classified sets only.' },
          patterns: [{ pattern: 'horizontal_push', label: 'Horizontal Push', sets: 4, shareOfClassifiedPct: 57 }],
        };
        vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(fixture);

        act(() => {
          root.render(
            <FitnessContext.Provider value={mockFitness}>
              <AnalyticsView />
            </FitnessContext.Provider>
          );
        });
      };

      // Score < 60, 60-79, >= 80 never apply emerald/amber/red threshold colors; neutral/indigo is used cleanly
      const heroSrc = fs.readFileSync(path.join(rootDir, 'src/components/analytics/AnalyticsOverviewHero.tsx'), 'utf8');
      expect(heroSrc).not.toMatch(/performanceScore\.score\s*>=\s*80/);
      expect(heroSrc).not.toMatch(/performanceScore\.score\s*>=\s*60/);
      expect(heroSrc).toContain("performanceScore.score === null ? 'zinc' : 'indigo'");

      for (const s of [45, 70, 92]) {
        renderScore(s);
        const perfLabel = Array.from(container.querySelectorAll('span')).find(
          (el) => el.textContent?.trim() === 'Performance Score'
        )!;
        const perfCard = perfLabel.closest('[class*="rounded"]') as HTMLElement;
        expect(perfCard.className).not.toContain('border-emerald-500');
        expect(perfCard.className).not.toContain('border-amber-500');
        expect(perfCard.className).not.toContain('border-red-500');
        expect(perfCard.textContent).toContain('Custom Index');
      }

      // Score null -> zinc unavailable state
      renderScore(null);
      const unavailableLabel = Array.from(container.querySelectorAll('span')).find(
        (el) => el.textContent?.trim() === 'Performance Score'
      )!;
      const unavailableCard = unavailableLabel.closest('[class*="rounded"]') as HTMLElement;
      expect(unavailableCard.textContent).toContain('—');

      // Re-render available score for interactive checks
      renderScore(84);

      // Performance Score info dialog stays separate, renders indigo component badges, and shows Volume Consistency Mon-Sun range
      const explainPerfBtn = container.querySelector('button[aria-label="Explain Performance Score"]') as HTMLButtonElement;
      expect(explainPerfBtn).toBeTruthy();
      act(() => {
        explainPerfBtn.click();
      });
      expect(document.body.textContent).toContain('4 elapsed Mon–Sun weeks (2026-09-28 to 2026-10-25)');
      expect(document.body.textContent).toContain('View Performance Insights');
      expect(document.body.innerHTML).toContain(SEMANTIC_PALETTE.indigo.textLight);
      expect(document.body.innerHTML).toMatch(/rgba\(99,\s*102,\s*241|#6366f122/i);
      const closeBtn = Array.from(document.body.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Close') as HTMLButtonElement;
      act(() => {
        closeBtn.click();
      });

      // All 4 hero KPI detailAction buttons scroll to their target Analytics sections
      const kpiTargets: Array<{ cardLabel: string; hintText: string; selector: string }> = [
        { cardLabel: 'Scheduled Training Streak', hintText: 'Jump to Training Cadence', selector: '[data-analytics-section="frequency"]' },
        { cardLabel: 'Adherence Rate', hintText: 'Jump to Activity and Consistency', selector: '[data-analytics-section="consistency"]' },
        { cardLabel: 'Window Volume', hintText: 'Jump to Weekly Training Trends', selector: '[data-analytics-section="weekly-trends"]' },
        { cardLabel: 'Performance Score', hintText: 'Jump to Performance Insights', selector: '[data-analytics-section="insights"]' },
      ];
      kpiTargets.forEach(({ cardLabel, hintText, selector }) => {
        const targetEl = container.querySelector(selector) as HTMLElement;
        expect(targetEl).toBeTruthy();
        vi.spyOn(targetEl, 'getBoundingClientRect').mockReturnValue({ top: 640 } as DOMRect);
        const cardLabelEl = Array.from(container.querySelectorAll('span')).find(
          (el) => el.textContent?.trim() === cardLabel
        )!;
        const cardEl = cardLabelEl.closest('[class*="rounded"]') as HTMLElement;
        expect(cardEl.textContent).toContain(hintText);
        const btn = cardEl.querySelector('button[aria-labelledby]') as HTMLButtonElement;
        expect(btn).toBeTruthy();
        act(() => {
          btn.click();
        });
      });
      expect(scrollSpy).toHaveBeenCalledTimes(4);

      // Prior Equal Window Comparisons collapsed by default; expands on click
      expect(container.textContent).toContain('Prior Equal Window Comparisons (30D)');
      expect(container.textContent).not.toContain('e1RM: 110 kg → 116.7 kg');
      const showCompBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        b.textContent?.includes('Show Comparisons (1)')
      ) as HTMLButtonElement;
      expect(showCompBtn).toBeTruthy();
      act(() => {
        showCompBtn.click();
      });
      expect(container.textContent).toContain('e1RM: 110 kg → 116.7 kg');

      // MovementPatternBalance shows explicit unclassified count beside coverage badge even while collapsed
      expect(container.textContent).toContain('Pattern coverage: 70% (7/10 sets)');
      expect(container.textContent).toContain('3 unclassified');
    });

    it('enforces chapter order 01->04 with Estimated 1RM in Chapter 03, Performance Score Multi-window evidence labels, all-category legend, badgeColor dots, View All record toggles, and presentational MuscleStimulusSummary', () => {
      const mockFitness = createMockFitnessContext();
      vi.spyOn(useFitnessDerivedDataModule, 'useFitnessDerivedData').mockReturnValue({
        trainingStreak: { currentStreak: 4, longestStreak: 6 },
        adherenceInsight: { percent: 88, completedScheduled: 8, evaluatedScheduledWorkouts: 9, pendingScheduledWorkouts: 0 },
        performanceScore: {
          score: 84,
          status: 'Custom Index',
          confidence: 'medium',
          availableComponentsCount: 4,
          availableWeightSum: 1,
          evaluationWindow: {
            currentRange: { start: '2026-09-29', end: '2026-10-26' },
            previousRange: { start: '2026-09-01', end: '2026-09-28' },
          },
          components: {
            adherence: { available: true, score: 88, baseWeight: 0.3, weight: 0.3, sampleCount: 9, minimumSampleCount: 4, windowType: 'current_window', windowDescription: 'Rolling 28D' },
            completion: { available: true, score: 95, baseWeight: 0.15, weight: 0.15, sampleCount: 20, minimumSampleCount: 10, windowType: 'current_window', windowDescription: 'Rolling 28D' },
            strengthProgression: { available: true, score: 75, baseWeight: 0.35, weight: 0.35, sampleCount: 4, minimumSampleCount: 3, windowType: 'previous_window', windowDescription: 'vs Prior 28D' },
            volumeConsistency: {
              available: true,
              score: 80,
              baseWeight: 0.2,
              weight: 0.2,
              sampleCount: 4,
              minimumSampleCount: 3,
              windowType: 'calendar_weeks',
              dateRange: { start: '2026-09-28', end: '2026-10-25' },
              windowDescription: '4 elapsed Mon–Sun weeks (2026-09-28 to 2026-10-25)',
            },
          },
        },
        currentDate: new Date('2026-10-26T12:00:00Z'),
        todayStr: '2026-10-26',
        index: buildFitnessIndex({}),
      } as any);

      const fixture = createAnalyticsFixture({
        workoutPieData: [
          { name: 'PUSH', value: 4, color: WORKOUT_COLORS.push, type: 'push' },
          { name: 'PULL', value: 3, color: WORKOUT_COLORS.pull, type: 'pull' },
          { name: 'LOWER', value: 2, color: WORKOUT_COLORS.lower, type: 'lower' },
          { name: 'HYBRID', value: 2, color: WORKOUT_COLORS.hybrid, type: 'hybrid' },
          { name: 'CUSTOM', value: 1, color: WORKOUT_COLORS.custom, type: 'custom' },
          { name: 'UNRESOLVED', value: 1, color: SEMANTIC_COLORS.zinc, type: 'unresolved' },
        ],
      });
      fixture.aggregated.workoutTypeDistribution = { push: 4, pull: 3, lower: 2, hybrid: 2, custom: 1, unresolved: 1 };
      fixture.aggregated.mostFrequentExercises = [
        { name: 'Weighted Bench Press', count: 5, volume: 4200 },
        { name: 'Pull-Ups', count: 4, volume: 0 },
      ];
      fixture.exerciseProgressions = Array.from({ length: 8 }, (_, idx) => ({
        exerciseDefinitionId: `ex-comp-${idx + 1}`,
        exerciseName: `Weighted Lift ${idx + 1}`,
        previousBestE1RM: 100 + idx,
        currentBestE1RM: 105 + idx,
        previousSamples: 2,
        currentSamples: 2,
        percentChange: 5,
        status: 'improving',
      }));
      fixture.nonExternalProgressions = Array.from({ length: 8 }, (_, idx) => ({
        exerciseDefinitionId: `ex-bw-${idx + 1}`,
        exerciseName: `Bodyweight Move ${idx + 1}`,
        loadMode: 'bodyweight',
        points: [{ date: '2026-10-01', bestValue: 10, reps: 10, detail: '10 reps' }, { date: '2026-10-20', bestValue: 12, reps: 12, detail: '12 reps' }],
        latestDetail: '12 reps',
        progressDeltaLabel: '+2 reps',
        improved: true,
      }));
      fixture.unifiedInsights = [
        { id: 'u1', priority: 1, summary: 'Amber warning insight', badgeColor: 'amber', badgeLabel: 'Warn' },
        { id: 'u2', priority: 2, summary: 'Red alert insight', badgeColor: 'red', badgeLabel: 'Alert' },
        { id: 'u3', priority: 3, summary: 'Neutral observation', badgeColor: 'zinc', badgeLabel: 'Note' },
      ];

      vi.spyOn(useAnalyticsDataModule, 'useAnalyticsData').mockReturnValue(fixture);

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <AnalyticsView />
          </FitnessContext.Provider>
        );
      });

      // 1. Strict chapter ordering 01 -> 02 -> 03 -> Estimated 1RM Progression -> Personal Bests -> 04
      const orderTargets = [
        '01 · Training Activity & Consistency',
        '02 · Training Distribution & Anatomical Load',
        '03 · Records & Long-Term Progress',
        'Estimated 1RM Progression',
        'Personal Bests',
        '04 · Training Patterns & Insights',
      ];
      const orderEls = orderTargets.map((label) =>
        Array.from(container.querySelectorAll('p, h2, h3')).find((el) => el.textContent?.trim() === label)
      );
      orderEls.forEach((el, idx) => {
        expect(el, `Missing section "${orderTargets[idx]}"`).toBeTruthy();
        if (idx > 0) {
          expect(
            Boolean(orderEls[idx - 1]!.compareDocumentPosition(el!) & Node.DOCUMENT_POSITION_FOLLOWING),
            `Expected "${orderTargets[idx]}" after "${orderTargets[idx - 1]}"`
          ).toBe(true);
        }
      });

      // 2. Performance Score card sublabel uses Multi-window + Evidence tier (no Rolling 28D or confidence on card)
      const perfCard = Array.from(container.querySelectorAll('span'))
        .find((el) => el.textContent?.trim() === 'Performance Score')!
        .closest('[class*="rounded"]') as HTMLElement;
      expect(perfCard.textContent).toContain('Custom Index · Multi-window');
      expect(perfCard.textContent).toContain('Evidence: Medium');
      expect(perfCard.textContent).not.toContain('Rolling 28D');
      expect(perfCard.textContent).not.toContain('confidence');

      const explainPerfBtn = perfCard.querySelector('button[aria-label="Explain Performance Score"]') as HTMLButtonElement;
      act(() => {
        explainPerfBtn.click();
      });
      const perfDialog = document.body.querySelector('[role="dialog"]') as HTMLElement;
      expect(perfDialog.textContent).toContain('Evidence tiers:');
      expect(perfDialog.textContent).toContain('completed weeks with no external tonnage');
      act(() => {
        (Array.from(perfDialog.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'Close') as HTMLButtonElement).click();
      });

      // 3. Lifetime Summary has info buttons on all 4 StatCards
      ['Total Workouts', 'Hours Trained', 'Total Sets', 'Total Volume'].forEach((label) => {
        expect(container.querySelector(`button[aria-label="Explain ${label}"]`), `Missing info button for ${label}`).toBeTruthy();
      });

      // 4. Most Frequent Exercises does not display misleading 0.0k kg external tonnage
      const freqHeader = Array.from(container.querySelectorAll('span')).find((s) => s.textContent?.trim() === 'Most Frequent Exercises');
      const freqCard = freqHeader!.closest('.space-y-3') as HTMLElement;
      expect(freqCard.textContent).toContain('Pull-Ups');
      expect(freqCard.textContent).toContain('4 sessions logged');
      expect(freqCard.textContent).not.toContain('0.0k kg');

      // 5. Performance Insights dots match badgeColor & Session Type Distribution legend shows all 6 categories
      const insightItems = Array.from(container.querySelectorAll('ul li'));
      expect(insightItems[0].querySelector('span.rounded-full')?.className).toContain(SEMANTIC_PALETTE.amber.bg);
      expect(insightItems[1].querySelector('span.rounded-full')?.className).toContain(SEMANTIC_PALETTE.red.bg);
      expect(insightItems[2].querySelector('span.rounded-full')?.className).toContain(SEMANTIC_PALETTE.zinc.bg);
      expect(container.textContent).toContain('CUSTOM (1)');
      expect(container.textContent).toContain('UNRESOLVED (1)');

      // 6. Prior Equal Window Comparisons & nonExternalProgressions collapse to Top 6 and expand with View All (8)
      act(() => {
        (Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Show Comparisons (8)')) as HTMLButtonElement).click();
      });
      expect(container.textContent).toContain('Weighted Lift 6');
      expect(container.textContent).not.toContain('Weighted Lift 7');
      const e1rmViewAllBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.trim() === 'View All (8)') as HTMLButtonElement;
      act(() => {
        e1rmViewAllBtn.click();
      });
      expect(container.textContent).toContain('Weighted Lift 8');

      act(() => {
        (Array.from(container.querySelectorAll('button')).find((b) => b.textContent?.includes('Show Details (8)')) as HTMLButtonElement).click();
      });
      expect(container.textContent).toContain('Bodyweight Move 6');
      expect(container.textContent).not.toContain('Bodyweight Move 7');
      const bwSection = Array.from(container.querySelectorAll('span')).find((s) =>
        s.textContent?.includes('Bodyweight, Added-Load & Assistance Progression')
      )!.parentElement!;
      const bwViewAllBtn = bwSection.querySelector('button') as HTMLButtonElement;
      act(() => {
        bwViewAllBtn.click();
      });
      expect(container.textContent).toContain('Bodyweight Move 8');

      // 7. MuscleStimulusSummary stays purely presentational (no selector/context hooks)
      const mSummarySrc = fs.readFileSync(path.join(rootDir, 'src/components/analytics/MuscleStimulusSummary.tsx'), 'utf8');
      expect(mSummarySrc).not.toContain('useFitnessDerivedData');
      expect(mSummarySrc).not.toContain('selectMuscle');
    });

    it('WeeklyTrainingTrends preserves lossless category tonnage for small weekly categories, uses By Muscle Vol., and avoids 0k sub-1000 tick formatting', () => {
      let currentMetric: 'volume' | 'category' | 'sets' | 'sessions' = 'category';
      const weeklyTrendsFixture = {
        timeRange: '30d' as const,
        rangeStart: '2026-10-05',
        rangeEnd: '2026-10-18',
        completeWeeksCount: 2,
        partialWeeksCount: 0,
        weeks: [
          {
            weekStartDate: '2026-10-05',
            weekEndDate: '2026-10-11',
            label: 'Oct 05',
            status: 'complete' as const,
            volume: 2000,
            completedSets: 12,
            completedSessions: 2,
            activeDays: 2,
            volumeByCategory: {
              Chest: 1000,
              Back: 500,
              Quads: 300,
              Shoulders: 200,
              Biceps: 0,
              Triceps: 0,
              Hamstrings: 0,
              Glutes: 0,
              Calves: 0,
              Core: 0,
              Forearms: 0,
              Uncategorized: 0,
            } as any,
            setsByCategory: {} as any,
            categoryDistributionGroups: [],
            wseByMuscle: {} as any,
            totalWSE: 10,
            attributionCoverage: { curatedSets: 12, userStructuredSets: 0, inferredSets: 0, unclassifiedSets: 0, totalEligibleSets: 12, coveragePercent: 100 },
            volumeWoWPct: null,
            volumeWoWDelta: null,
            setsWoWDelta: null,
            sessionsWoWDelta: null,
          },
          {
            weekStartDate: '2026-10-12',
            weekEndDate: '2026-10-18',
            label: 'Oct 12',
            status: 'complete' as const,
            volume: 700,
            completedSets: 6,
            completedSessions: 1,
            activeDays: 1,
            volumeByCategory: {
              Chest: 0,
              Back: 0,
              Quads: 0,
              Shoulders: 0,
              Biceps: 450,
              Triceps: 250,
              Hamstrings: 0,
              Glutes: 0,
              Calves: 0,
              Core: 0,
              Forearms: 0,
              Uncategorized: 0,
            } as any,
            setsByCategory: {} as any,
            categoryDistributionGroups: [],
            wseByMuscle: {} as any,
            totalWSE: 6,
            attributionCoverage: { curatedSets: 6, userStructuredSets: 0, inferredSets: 0, unclassifiedSets: 0, totalEligibleSets: 6, coveragePercent: 100 },
            volumeWoWPct: -65,
            volumeWoWDelta: -1300,
            setsWoWDelta: -6,
            sessionsWoWDelta: -1,
          },
        ],
      };

      act(() => {
        root.render(
          <WeeklyTrainingTrends
            weeklyTrends={weeklyTrendsFixture}
            weeklyTrendMetric={currentMetric}
            onChangeWeeklyTrendMetric={(m) => { currentMetric = m; }}
            periodComparison={null}
          />
        );
      });

      expect(container.textContent).toContain('By Muscle Vol.');
      expect(container.textContent).toContain('Other');
      // Sub-1000kg Y-axis ticks should format as kg/0 rather than 0k
      const yAxisTicks = Array.from(container.querySelectorAll('.recharts-yAxis .recharts-cartesian-axis-tick-value')).map(
        (n) => n.textContent || ''
      );
      expect(yAxisTicks.some((t) => t === '0k')).toBe(false);
      // Week 2 (700kg across Biceps+Triceps, both outside global top 4) still renders stacked bar geometry
      expect(container.querySelectorAll('.recharts-bar-rectangle path').length).toBeGreaterThan(0);
    });
  });
});
