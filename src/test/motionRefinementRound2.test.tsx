// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Estimated1RMProgressionSection } from '../components/analytics/Estimated1RMProgressionSection';
import { HistoryProgressionChart } from '../components/HistoryProgressionChart';
import { SessionSummaryScreen } from '../components/session/SessionSummaryScreen';
import { ExerciseChartPoint, HistoryMetricConfig } from '../utils/historySelectors';

let mockReducedMotion: boolean | null = false;
vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return {
    ...actual,
    useReducedMotion: () => mockReducedMotion,
  };
});

interface RecordedCall {
  props: Record<string, any>;
}

const areaCalls: RecordedCall[] = [];
const lineCalls: RecordedCall[] = [];
const tooltipCalls: RecordedCall[] = [];
let areaMountCount = 0;
let lineMountCount = 0;

vi.mock('recharts', async () => {
  const ReactActual = await import('react');
  return {
    ResponsiveContainer: ({ children }: { children: React.ReactNode }) =>
      ReactActual.createElement('div', { 'data-mock': 'responsive-container' }, children),
    AreaChart: ({ children }: { children: React.ReactNode }) =>
      ReactActual.createElement('div', { 'data-mock': 'area-chart' }, children),
    LineChart: ({ children }: { children: React.ReactNode }) =>
      ReactActual.createElement('div', { 'data-mock': 'line-chart' }, children),
    CartesianGrid: () => null,
    XAxis: () => null,
    YAxis: () => null,
    Tooltip: (props: Record<string, any>) => {
      tooltipCalls.push({ props });
      return null;
    },
    Area: (props: Record<string, any>) => {
      ReactActual.useEffect(() => {
        areaMountCount += 1;
      }, []);
      areaCalls.push({ props });
      return ReactActual.createElement('div', {
        'data-mock': 'area-series',
        'data-anim': String(props.isAnimationActive),
        'data-duration': String(props.animationDuration),
        'data-easing': String(props.animationEasing),
      });
    },
    Line: (props: Record<string, any>) => {
      ReactActual.useEffect(() => {
        lineMountCount += 1;
      }, []);
      lineCalls.push({ props });
      return ReactActual.createElement('div', {
        'data-mock': 'line-series',
        'data-anim': String(props.isAnimationActive),
        'data-duration': String(props.animationDuration),
        'data-easing': String(props.animationEasing),
      });
    },
  };
});

describe('Motion Refinement Round 2 — Selective Chart & Summary Count-Up Contracts', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    areaCalls.length = 0;
    lineCalls.length = 0;
    tooltipCalls.length = 0;
    areaMountCount = 0;
    lineMountCount = 0;
    mockReducedMotion = false;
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
  });

  describe('Estimated1RMProgressionSection', () => {
    const sampleTrend = [
      { date: '2026-10-01', displayDate: 'Oct 1', epley1RM: 100, setDetail: '80kg × 8' },
      { date: '2026-10-15', displayDate: 'Oct 15', epley1RM: 105, setDetail: '85kg × 7' },
    ];
    const sampleComparisons = [
      {
        exerciseDefinitionId: 'bench',
        exerciseName: 'Bench Press',
        currentBestE1RM: 105,
        previousBestE1RM: 100,
        percentChange: 5,
        status: 'improving' as const,
        currentRange: { start: '2026-09-01', end: '2026-10-15' },
        previousRange: { start: '2026-07-15', end: '2026-08-31' },
        currentSamples: 4,
        previousSamples: 4,
      },
    ];

    it('animates primary Area series with 360ms ease-out, keeps Tooltip instantaneous, and ignores unrelated UI toggles', () => {
      act(() => {
        root.render(
          <Estimated1RMProgressionSection
            timeRange="90d"
            unitSystem="metric"
            liftSelectorOptions={[{ id: 'bench', name: 'Bench Press' }]}
            active1RMExerciseId="bench"
            active1RMExerciseName="Bench Press"
            onSelect1RMExercise={vi.fn()}
            active1RMTrend={sampleTrend}
            exerciseProgressions={sampleComparisons}
          />
        );
      });

      expect(areaCalls).toHaveLength(1);
      expect(areaCalls[0].props.isAnimationActive).toBe('auto');
      expect(areaCalls[0].props.animationDuration).toBe(360);
      expect(areaCalls[0].props.animationEasing).toBe('ease-out');

      expect(tooltipCalls).toHaveLength(1);
      expect(tooltipCalls[0].props.isAnimationActive).toBe(false);
      expect(tooltipCalls[0].props.animationDuration).toBe(0);

      // Toggling Prior Equal Window Comparisons must NOT rerender E1RMAreaChart
      const toggleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
        /show comparisons/i.test(b.textContent || '')
      );
      expect(toggleBtn).toBeTruthy();
      act(() => {
        toggleBtn!.click();
      });
      expect(areaCalls).toHaveLength(1);

      // Changing timeRange or unitSystem DOES rerender with updated series
      act(() => {
        root.render(
          <Estimated1RMProgressionSection
            timeRange="30d"
            unitSystem="imperial"
            liftSelectorOptions={[{ id: 'bench', name: 'Bench Press' }]}
            active1RMExerciseId="bench"
            active1RMExerciseName="Bench Press"
            onSelect1RMExercise={vi.fn()}
            active1RMTrend={sampleTrend}
            exerciseProgressions={sampleComparisons}
          />
        );
      });
      expect(areaCalls).toHaveLength(2);
      expect(areaCalls[1].props.isAnimationActive).toBe('auto');
    });

    it('disables Area animation under reduced motion', () => {
      mockReducedMotion = true;
      act(() => {
        root.render(
          <Estimated1RMProgressionSection
            timeRange="90d"
            unitSystem="metric"
            liftSelectorOptions={[{ id: 'bench', name: 'Bench Press' }]}
            active1RMExerciseId="bench"
            active1RMExerciseName="Bench Press"
            onSelect1RMExercise={vi.fn()}
            active1RMTrend={sampleTrend}
          />
        );
      });

      expect(areaCalls).toHaveLength(1);
      expect(areaCalls[0].props.isAnimationActive).toBe(false);
    });

    it('updates Area series key when an interior data point changes with identical first, last, and count', () => {
      const trendA = [
        { date: '2026-10-01', displayDate: 'Oct 1', epley1RM: 100, setDetail: '80kg × 8' },
        { date: '2026-10-08', displayDate: 'Oct 8', epley1RM: 102, setDetail: '82kg × 8' },
        { date: '2026-10-15', displayDate: 'Oct 15', epley1RM: 105, setDetail: '85kg × 7' },
      ];
      const trendB = [
        { date: '2026-10-01', displayDate: 'Oct 1', epley1RM: 100, setDetail: '80kg × 8' },
        { date: '2026-10-08', displayDate: 'Oct 8', epley1RM: 108, setDetail: '88kg × 8' },
        { date: '2026-10-15', displayDate: 'Oct 15', epley1RM: 105, setDetail: '85kg × 7' },
      ];

      act(() => {
        root.render(
          <Estimated1RMProgressionSection
            timeRange="90d"
            unitSystem="metric"
            liftSelectorOptions={[{ id: 'bench', name: 'Bench Press' }]}
            active1RMExerciseId="bench"
            active1RMExerciseName="Bench Press"
            onSelect1RMExercise={vi.fn()}
            active1RMTrend={trendA}
          />
        );
      });
      expect(areaMountCount).toBe(1);

      act(() => {
        root.render(
          <Estimated1RMProgressionSection
            timeRange="90d"
            unitSystem="metric"
            liftSelectorOptions={[{ id: 'bench', name: 'Bench Press' }]}
            active1RMExerciseId="bench"
            active1RMExerciseName="Bench Press"
            onSelect1RMExercise={vi.fn()}
            active1RMTrend={trendB}
          />
        );
      });
      expect(areaMountCount).toBe(2);
    });
  });

  describe('HistoryProgressionChart', () => {
    const samplePoints: ExerciseChartPoint[] = [
      {
        pointKey: '2026-10-01_1',
        logId: 'log-1',
        date: '2026-10-01',
        displayDate: 'Oct 1',
        value: 100,
        unit: 'kg',
        metricLabel: 'Estimated 1RM',
        setDetail: '100kg × 1',
        workoutName: 'Push A',
        workoutType: 'Push',
      },
      {
        pointKey: '2026-10-08_1',
        logId: 'log-2',
        date: '2026-10-08',
        displayDate: 'Oct 8',
        value: 102.5,
        unit: 'kg',
        metricLabel: 'Estimated 1RM',
        setDetail: '102.5kg × 1',
        workoutName: 'Push A',
        workoutType: 'Push',
      },
    ];
    const e1rmMetric: HistoryMetricConfig = {
      value: 'e1rm',
      label: 'Estimated 1RM',
      shortLabel: 'e1RM',
      unit: 'kg',
    };
    const maxWeightMetric: HistoryMetricConfig = {
      value: 'maxWeight',
      label: 'Max Weight',
      shortLabel: 'Max Weight',
      unit: 'kg',
    };

    it('animates Line series with 360ms ease-out, keeps Tooltip instantaneous, and memoizes unrelated parent rerenders', () => {
      const Wrapper: React.FC<{ tick: number; metric: HistoryMetricConfig }> = ({ tick, metric }) => (
        <div data-tick={tick}>
          <HistoryProgressionChart exerciseName="Bench Press" points={samplePoints} metricConfig={metric} />
        </div>
      );

      act(() => {
        root.render(<Wrapper tick={0} metric={e1rmMetric} />);
      });
      expect(lineCalls).toHaveLength(1);
      expect(lineCalls[0].props.isAnimationActive).toBe('auto');
      expect(lineCalls[0].props.animationDuration).toBe(360);
      expect(lineCalls[0].props.animationEasing).toBe('ease-out');
      expect(tooltipCalls[0].props.isAnimationActive).toBe(false);
      expect(tooltipCalls[0].props.animationDuration).toBe(0);

      // Unrelated parent state change does NOT rerender memoized HistoryProgressionChart
      act(() => {
        root.render(<Wrapper tick={1} metric={e1rmMetric} />);
      });
      expect(lineCalls).toHaveLength(1);

      // Changing metric (even with the same 'kg' unit) triggers chart update
      act(() => {
        root.render(<Wrapper tick={2} metric={maxWeightMetric} />);
      });
      expect(lineCalls).toHaveLength(2);
      expect(lineCalls[1].props.isAnimationActive).toBe('auto');
    });

    it('disables Line animation under reduced motion', () => {
      mockReducedMotion = true;
      act(() => {
        root.render(
          <HistoryProgressionChart exerciseName="Bench Press" points={samplePoints} metricConfig={e1rmMetric} />
        );
      });
      expect(lineCalls).toHaveLength(1);
      expect(lineCalls[0].props.isAnimationActive).toBe(false);
    });

    it('updates Line series key when an interior point changes with identical first, last, and count', () => {
      const pointsA: ExerciseChartPoint[] = [
        samplePoints[0],
        { ...samplePoints[0], pointKey: '2026-10-04_1', logId: 'log-mid', date: '2026-10-04', displayDate: 'Oct 4', value: 101 },
        samplePoints[1],
      ];
      const pointsB: ExerciseChartPoint[] = [
        samplePoints[0],
        { ...samplePoints[0], pointKey: '2026-10-04_1', logId: 'log-mid', date: '2026-10-04', displayDate: 'Oct 4', value: 107.5 },
        samplePoints[1],
      ];

      act(() => {
        root.render(<HistoryProgressionChart exerciseName="Bench Press" points={pointsA} metricConfig={e1rmMetric} />);
      });
      expect(lineMountCount).toBe(1);

      act(() => {
        root.render(<HistoryProgressionChart exerciseName="Bench Press" points={pointsB} metricConfig={e1rmMetric} />);
      });
      expect(lineMountCount).toBe(2);
    });
  });

  describe('SessionSummaryScreen', () => {
    it('animates Total Volume count-up on each mount while keeping Sets Done static', () => {
      vi.useFakeTimers();
      act(() => {
        root.render(
          <SessionSummaryScreen
            persistenceError={null}
            totalVolume={4250}
            completedSets={12}
            programmedSets={12}
            wasPartial={false}
            unitSystem="metric"
            unitLabel="kg"
            sessionPRs={[]}
            finishedDuration={2700}
            onRetryFlush={vi.fn()}
            onExit={vi.fn()}
          />
        );
      });

      const countUps = container.querySelectorAll('[data-stat-countup="true"]');
      expect(countUps).toHaveLength(1);
      expect(container.querySelector('.sr-only')?.textContent).toBe('4.3k');

      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(countUps[0].textContent).toBe('4.3k');

      // Re-mount for a newly completed workout -> animates fresh again
      act(() => {
        root.render(<div />);
      });
      act(() => {
        root.render(
          <SessionSummaryScreen
            persistenceError={null}
            totalVolume={5000}
            completedSets={14}
            programmedSets={14}
            wasPartial={false}
            unitSystem="metric"
            unitLabel="kg"
            sessionPRs={[]}
            finishedDuration={3000}
            onRetryFlush={vi.fn()}
            onExit={vi.fn()}
          />
        );
      });
      const nextCountUps = container.querySelectorAll('[data-stat-countup="true"]');
      expect(nextCountUps).toHaveLength(1);
      expect(container.querySelector('.sr-only')?.textContent).toBe('5k');
    });
  });
});
