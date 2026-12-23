// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { DashboardRoutineLibrarySection } from '../components/dashboard/DashboardRoutineLibrarySection';
import { DashboardVolumeAndMilestones } from '../components/dashboard/DashboardVolumeAndMilestones';
import { HistoryMonthlyReportsSection, HistoryMonthlyReportsSectionProps } from '../components/history/HistoryMonthlyReportsSection';
import { HistorySessionsSection, HistorySessionsSectionProps } from '../components/history/HistorySessionsSection';
import { makeTestRoutine, makeTestRoutineExercise, makeTestSessionLog } from './testFixtures';
import type { MonthlySummary } from '../utils/historySelectors';
import type { LifetimeStats } from '../utils/fitnessDerivedSelectors';

describe('Extracted Dashboard & History section components', () => {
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

  it('DashboardRoutineLibrarySection: opens dropdown, invokes onStartWorkout for training routine, disables rest, and closes on Escape with focus restore', () => {
    const onStartWorkout = vi.fn();
    const push = makeTestRoutine({
      id: 'rt_push',
      name: 'Push Day',
      type: 'push',
      exerciseAssignments: [makeTestRoutineExercise({ id: 'a1', exerciseDefinitionId: 'e1', order: 0 })],
    });
    const rest = makeTestRoutine({
      id: 'rt_rest',
      name: 'Recovery Day',
      type: 'rest',
      exerciseAssignments: [],
    });

    root = createRoot(container);
    act(() => {
      root!.render(<DashboardRoutineLibrarySection routines={[push, rest]} onStartWorkout={onStartWorkout} />);
    });

    const trigger = container.querySelector('button[aria-controls="routine-library-dropdown"]') as HTMLButtonElement;
    expect(trigger).toBeTruthy();

    act(() => trigger.click());
    expect(trigger.getAttribute('aria-expanded')).toBe('true');

    const rows = Array.from(container.querySelectorAll('#routine-library-dropdown [role="button"]')) as HTMLElement[];
    const restRow = rows.find((b) => b.textContent?.includes('Recovery Day'));
    expect(restRow?.getAttribute('aria-disabled')).toBe('true');

    // Escape closes dropdown and restores focus
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
    expect(document.activeElement).toBe(trigger);

    // Reopen and click training routine
    act(() => trigger.click());
    const pushRow = Array.from(container.querySelectorAll('#routine-library-dropdown [role="button"]')).find((b) =>
      b.textContent?.includes('Push Day')
    ) as HTMLElement;
    act(() => pushRow.click());
    expect(onStartWorkout).toHaveBeenCalledWith('rt_push');
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('DashboardVolumeAndMilestones: renders empty PR state and navigates with full target payload on populated PR click', () => {
    const onNavigateToHistory = vi.fn();
    const baseMilestones = {
      recentVolume: { volume: 12000, dateRangeLabel: 'Dec 15 – Dec 21' },
      recentPREvents: [],
    };

    root = createRoot(container);
    act(() => {
      root!.render(
        <DashboardVolumeAndMilestones
          recentMilestones={baseMilestones}
          unitSystem="metric"
          unitLabel="kg"
          onNavigateToHistory={onNavigateToHistory}
        />
      );
    });
    expect(container.textContent).toContain('No Recent Personal Records');

    act(() => {
      root!.render(
        <DashboardVolumeAndMilestones
          recentMilestones={{
            ...baseMilestones,
            recentPREvents: [
              {
                id: 'pr_1',
                logId: 'log_9',
                exerciseDefinitionId: 'ex_bench',
                exerciseName: 'Bench Press',
                date: '2026-12-20',
                weight: 100,
                reps: 5,
                e1rm: 116.7,
                isWeightPR: true,
                isE1RMPR: true,
              },
            ],
          }}
          unitSystem="metric"
          unitLabel="kg"
          onNavigateToHistory={onNavigateToHistory}
        />
      );
    });

    const prBtn = container.querySelector('button[aria-label*="Bench Press PR"]') as HTMLButtonElement;
    expect(prBtn).toBeTruthy();
    act(() => prBtn.click());
    expect(onNavigateToHistory).toHaveBeenCalledWith({
      date: '2026-12-20',
      logId: 'log_9',
      exerciseDefinitionId: 'ex_bench',
    });
  });

  it('HistoryMonthlyReportsSection: renders collapsed preview and toggles report expansion cleanly', () => {
    const onToggleShowMonthlyReports = vi.fn();
    const onSelectMonthTab = vi.fn();
    const summary: MonthlySummary = {
      monthKey: '2026-12',
      label: 'December 2026',
      completedSessions: 4,
      totalVolume: 8000,
      totalSets: 48,
      avgDurationMinutes: 45,
      prCount: 2,
      volumeChangePercent: null,
      dominantType: 'push',
      workoutsBreakdown: [],
      topPRs: [],
      currentRange: { start: '2026-12-01', end: '2026-12-31' },
      comparisonRange: { start: '2026-11-01', end: '2026-11-30' },
      averageSessionsPerWeek: 1,
      uniqueDays: 4,
    } as unknown as MonthlySummary;

    root = createRoot(container);
    act(() => {
      root!.render(
        <HistoryMonthlyReportsSection
          monthlySummaries={[summary]}
          latestMonthlySummary={summary}
          activeMonthTab="2026-12"
          showMonthlyReports={false}
          unitSystem="metric"
          unitLabel="kg"
          shouldReduceMotion={true}
          getStrengthTrendForRange={() => ({
            status: 'unavailable',
            percentChange: null,
            direction: 'flat',
            exercisesCompared: 0,
            improvedCount: 0,
            regressedCount: 0,
            maintainedCount: 0,
            breakdown: [],
            summaryLabel: 'Insufficient baseline',
            isUnavailable: true,
          }) as unknown as ReturnType<HistoryMonthlyReportsSectionProps['getStrengthTrendForRange']>}
          onToggleShowMonthlyReports={onToggleShowMonthlyReports}
          onSelectMonthTab={onSelectMonthTab}
        />
      );
    });

    const toggleBtn = container.querySelector('button[aria-expanded="false"]') as HTMLButtonElement;
    expect(toggleBtn.textContent).toContain('Monthly Reports (1)');
    act(() => toggleBtn.click());
    expect(onToggleShowMonthlyReports).toHaveBeenCalledTimes(1);
  });

  it('HistorySessionsSection: suppresses empty state while loading and differentiates data-empty vs search-empty', () => {
    const emptyStats: LifetimeStats = {
      totalSessions: 0,
      totalVolume: 0,
      totalSets: 0,
      totalReps: 0,
      totalDurationMinutes: 0,
      averageDurationMinutes: 0,
      averageVolumePerSession: 0,
      activeDaysCount: 0,
      longestStreakDays: 0,
      firstSessionDate: null,
      lastSessionDate: null,
    } as unknown as LifetimeStats;

    const baseProps: HistorySessionsSectionProps = {
      list: {
        sortedLogs: [],
        filteredSessions: [],
        visibleSessions: [],
        isSearchingSessions: false,
        search: '',
        showAllSessions: false,
        loading: true,
        lifetimeStats: emptyStats,
        routineMap: new Map(),
        exerciseMetaById: new Map(),
        exerciseIndex: new Map(),
        partitionedPRs: {
          byLogId: new Map(),
          unambiguousLegacyByDate: new Map(),
          eligibleCompletedDatesCount: new Map(),
        },
      },
      navigation: {
        expandedDate: null,
        selectedExKey: null,
        onToggleShowAllSessions: vi.fn(),
        onClearFilter: vi.fn(),
        onToggleExpandSession: vi.fn(),
        onStartEditSession: vi.fn(),
        onDeleteSession: vi.fn(),
        onSelectExKey: vi.fn(),
        onOpenExerciseFromSession: vi.fn(),
      },
      editState: {
        editingLogId: null,
        editSessionState: null,
        editWeightInputs: {},
        editDurationInputs: {},
        editDistanceInputs: {},
        editVerified: false,
        editVerifyCheckboxId: 'verify-test',
        editSaveError: null,
        isSavingEdit: false,
      },
      editActions: {
        onEditDurationChange: vi.fn(),
        onEditFieldChange: vi.fn(),
        onEditAddSet: vi.fn(),
        onEditRemoveSet: vi.fn(),
        onEditVerificationChange: vi.fn(),
        onSaveEdit: vi.fn(),
        onDiscardEdit: vi.fn(),
      },
      preferences: {
        unitSystem: 'metric',
        distanceUnit: 'km',
        unitLabel: 'kg',
        shouldReduceMotion: true,
      },
    };

    root = createRoot(container);
    act(() => {
      root!.render(<HistorySessionsSection {...baseProps} />);
    });
    expect(container.textContent).not.toContain('No Workouts Logged Yet');
    expect(container.textContent).toContain('Loading training history');

    act(() => {
      root!.render(
        <HistorySessionsSection
          {...baseProps}
          list={{ ...baseProps.list, loading: false }}
        />
      );
    });
    expect(container.textContent).toContain('No Workouts Logged Yet');

    const onClearFilter = vi.fn();
    const existingLog = makeTestSessionLog({ id: 'log_1', routineId: 'rt_1', date: '2026-12-20', complete: true, sets: {} });
    act(() => {
      root!.render(
        <HistorySessionsSection
          {...baseProps}
          list={{
            ...baseProps.list,
            sortedLogs: [existingLog],
            filteredSessions: [],
            loading: false,
            isSearchingSessions: true,
            search: 'zzznomatch',
          }}
          navigation={{
            ...baseProps.navigation,
            onClearFilter,
          }}
        />
      );
    });
    expect(container.textContent).toContain('No Matching Sessions');
    const clearBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Clear Filters')
    ) as HTMLButtonElement;
    act(() => clearBtn.click());
    expect(onClearFilter).toHaveBeenCalledTimes(1);
  });
});
