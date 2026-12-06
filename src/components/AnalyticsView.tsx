import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { useReducedMotion } from 'motion/react';
import { addMonths, subMonths, subDays, format } from 'date-fns';
import { AnalyticsOverviewHero } from './analytics/AnalyticsOverviewHero';
import { Estimated1RMProgressionSection } from './analytics/Estimated1RMProgressionSection';
import { MonthlyIntensityHeatmapSection } from './analytics/MonthlyIntensityHeatmapSection';
import { WeeklyTrainingTrends } from './analytics/WeeklyTrainingTrends';
import { MuscleGroupTargetingSection } from './analytics/MuscleGroupTargetingSection';
import { MovementPatternBalance } from './analytics/MovementPatternBalance';
import { MuscleStimulusSummary } from './analytics/MuscleStimulusSummary';
import { RecordsAndLifetimeSection } from './analytics/RecordsAndLifetimeSection';
import { PerformanceInsights } from './analytics/PerformanceInsights';
import { TrainingCadenceSection } from './analytics/TrainingCadenceSection';
import { DeferredViewSection } from './DeferredViewSection';
import {
  AnalyticsTabState,
  AnalyticsFocusSection,
  WeeklyTrendMetric
} from '../types/tabViewState';
import { selectUnifiedPerformanceInsights } from '../utils/trainingIntelligence';
import { useAnalyticsData, TimeRange, MuscleMetric } from '../hooks/useAnalyticsData';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { haptics } from '../utils/haptics';
import {
  Section,
  SectionHeader,
  SegmentedControl,
  Stack
} from './ui';

export interface AnalyticsViewProps {
  savedState?: AnalyticsTabState;
  onSaveState?: (state: AnalyticsTabState) => void;
  focusSection?: AnalyticsFocusSection | null;
  onClearFocusSection?: () => void;
}

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  savedState,
  onSaveState,
  focusSection,
  onClearFocusSection
}) => {
  const [timeRange, setTimeRange] = useState<TimeRange>(savedState?.timeRange ?? '30d');
  const [muscleMetric, setMuscleMetric] = useState<MuscleMetric>(savedState?.muscleMetric ?? 'volume');
  const [selected1RMExerciseId, setSelected1RMExerciseId] = useState<string | null>(savedState?.selected1RMExerciseId ?? null);
  const [currentHeatmapMonth, setCurrentHeatmapMonth] = useState<Date>(savedState?.currentHeatmapMonth ?? new Date());
  const [weeklyTrendMetric, setWeeklyTrendMetric] = useState<WeeklyTrendMetric>(savedState?.weeklyTrendMetric ?? 'volume');
  const shouldReduceMotion = useReducedMotion();

  useEffect(() => {
    onSaveState?.({
      timeRange,
      muscleMetric,
      selected1RMExerciseId,
      currentHeatmapMonth,
      weeklyTrendMetric
    });
  }, [timeRange, muscleMetric, selected1RMExerciseId, currentHeatmapMonth, weeklyTrendMetric, onSaveState]);

  const scrollToAnalyticsSection = useCallback(
    (section: AnalyticsFocusSection) => {
      if (typeof window === 'undefined') return;
      const targetEl = document.querySelector(`[data-analytics-section="${section}"]`) as HTMLElement | null;
      if (targetEl && typeof targetEl.getBoundingClientRect === 'function') {
        const rect = targetEl.getBoundingClientRect();
        const y = Math.max(0, Math.round(rect.top + window.scrollY - 76));
        window.scrollTo({ top: y, behavior: shouldReduceMotion ? 'auto' : 'smooth' });
      }
    },
    [shouldReduceMotion]
  );

  useEffect(() => {
    if (!focusSection || typeof window === 'undefined') return;
    const rafId = requestAnimationFrame(() => {
      scrollToAnalyticsSection(focusSection);
      onClearFocusSection?.();
    });
    return () => cancelAnimationFrame(rafId);
  }, [focusSection, onClearFocusSection, scrollToAnalyticsSection]);

  const {
    trainingStreak,
    adherenceInsight,
    performanceScore,
    currentDate,
    todayStr
  } = useFitnessDerivedData();

  const {
    coreWorkoutByCycleDayMap,
    priorityExercises,
    selectable1RMExercises,
    active1RMExerciseId,
    resolved1RMExerciseName,
    aggregated,
    heatmapData,
    muscleChartData,
    workoutPieData,
    weeklyTrends,
    movementPatternBalance,
    exerciseProgressions,
    repBandPRs,
    nonExternalProgressions,
    longitudinalAlerts,
    evidenceFindings,
    insightsList,
    unifiedInsights,
    getCycleDayForDate,
    index
  } = useAnalyticsData({
    timeRange,
    muscleMetric,
    selected1RMExerciseId,
    currentHeatmapMonth
  });

  const liftSelectorOptions = useMemo(() => {
    if (selectable1RMExercises && selectable1RMExercises.length > 0) {
      return selectable1RMExercises;
    }
    return priorityExercises
      .filter((ex) => (ex.resolvedLoadMode ?? index.exerciseMetaById.get(ex.id)?.resolvedLoadMode ?? 'external') === 'external')
      .map((ex) => ({ id: ex.id, name: ex.name }));
  }, [selectable1RMExercises, priorityExercises, index.exerciseMetaById]);

  const active1RMExerciseName =
    resolved1RMExerciseName ||
    liftSelectorOptions.find((ex) => ex.id === active1RMExerciseId)?.name ||
    'Selected Exercise';

  const muscleBalanceDateRange = useMemo(() => {
    const today = currentDate;
    if (timeRange === '7d') {
      return { startDate: format(subDays(today, 6), 'yyyy-MM-dd'), endDate: todayStr, label: 'Last 7 Days' };
    }
    if (timeRange === '30d') {
      return { startDate: format(subDays(today, 29), 'yyyy-MM-dd'), endDate: todayStr, label: 'Last 30 Days' };
    }
    if (timeRange === '90d') {
      return { startDate: format(subDays(today, 89), 'yyyy-MM-dd'), endDate: todayStr, label: 'Last 90 Days' };
    }
    return {
      startDate: aggregated.firstLogDate || '1970-01-01',
      endDate: todayStr,
      label: 'All Time'
    };
  }, [timeRange, aggregated.firstLogDate, currentDate, todayStr]);

  const unresolvedWorkoutCount = aggregated.workoutTypeDistribution?.unresolved || 0;
  const resolvedUnifiedInsights = useMemo(() => {
    if (unifiedInsights && unifiedInsights.length > 0) return unifiedInsights;
    return selectUnifiedPerformanceInsights({
      evidenceFindings: evidenceFindings ?? [],
      longitudinalAlerts: longitudinalAlerts ?? [],
      fallbackSentences: insightsList ?? []
    });
  }, [unifiedInsights, evidenceFindings, longitudinalAlerts, insightsList]);

  return (
    <Stack spacing="2xl" className="pt-4 pb-16">
      <SectionHeader
        eyebrow="Performance Intelligence"
        eyebrowColor="emerald"
        title="Analytics"
        size="page"
        action={
          <SegmentedControl<TimeRange>
            options={[
              { value: '7d', label: '7D' },
              { value: '30d', label: '30D' },
              { value: '90d', label: '90D' },
              { value: 'all', label: 'ALL' }
            ]}
            value={timeRange}
            onChange={(r) => {
              haptics.selection();
              setTimeRange(r);
            }}
            accent="emerald"
            size="md"
          />
        }
      />

      <AnalyticsOverviewHero
        timeRange={timeRange}
        trainingStreak={trainingStreak}
        adherenceInsight={adherenceInsight}
        performanceScore={performanceScore}
        rangeVolume={aggregated.rangeVolume}
        volumePeriodChangePct={aggregated.volumePeriodChangePct}
        volumeComparison={aggregated.volumeComparison}
        onFocusSection={scrollToAnalyticsSection}
      />

      <DeferredViewSection minHeight={420}>
        <Estimated1RMProgressionSection
          timeRange={timeRange}
          liftSelectorOptions={liftSelectorOptions}
          active1RMExerciseId={active1RMExerciseId}
          active1RMExerciseName={active1RMExerciseName}
          onSelect1RMExercise={setSelected1RMExerciseId}
          active1RMTrend={aggregated.active1RMTrend}
          exerciseProgressions={exerciseProgressions}
          avgDuration={aggregated.avgDuration}
          biggestWeek={aggregated.biggestWeek}
        />
      </DeferredViewSection>

      <MonthlyIntensityHeatmapSection
        heatmapData={heatmapData}
        coreWorkoutByCycleDayMap={coreWorkoutByCycleDayMap}
        getCycleDayForDate={getCycleDayForDate}
        onPrevMonth={() => setCurrentHeatmapMonth(subMonths(currentHeatmapMonth, 1))}
        onNextMonth={() => setCurrentHeatmapMonth(addMonths(currentHeatmapMonth, 1))}
      />

      <div id="analytics-section-weekly-trends" data-analytics-section="weekly-trends">
        <DeferredViewSection minHeight={360}>
          <WeeklyTrainingTrends
            weeklyTrends={weeklyTrends}
            weeklyTrendMetric={weeklyTrendMetric}
            onChangeWeeklyTrendMetric={setWeeklyTrendMetric}
            periodComparison={aggregated.periodComparison}
          />
        </DeferredViewSection>
      </div>

      <DeferredViewSection minHeight={480}>
        <MuscleGroupTargetingSection
          timeRangeLabel={muscleBalanceDateRange.label}
          muscleMetric={muscleMetric}
          onChangeMuscleMetric={setMuscleMetric}
          muscleChartData={muscleChartData}
          mostFrequentExercises={aggregated.mostFrequentExercises}
        />
      </DeferredViewSection>

      <DeferredViewSection minHeight={300}>
        <MovementPatternBalance
          movementPatternBalance={movementPatternBalance}
          timeRangeLabel={muscleBalanceDateRange.label}
        />
      </DeferredViewSection>

      <DeferredViewSection minHeight={360}>
        <Section
          eyebrow={`Anatomical Load · ${muscleBalanceDateRange.label} vs 14D Residual`}
          eyebrowColor="zinc"
          title="Muscle Stimulus & Workload"
          padding="section"
        >
          <MuscleStimulusSummary
            startDate={muscleBalanceDateRange.startDate}
            endDate={muscleBalanceDateRange.endDate}
            timeRangeLabel={muscleBalanceDateRange.label}
            referenceDate={currentDate}
          />
        </Section>
      </DeferredViewSection>

      <RecordsAndLifetimeSection
        recordsList={aggregated.recordsList}
        e1RMPRsMap={index?.e1RMPRsMap}
        repBandPRs={repBandPRs}
        nonExternalProgressions={nonExternalProgressions}
        totalLogsCount={aggregated.totalLogsCount}
        lifetimeHours={aggregated.lifetimeHours}
        lifetimeSets={aggregated.lifetimeSets}
        lifetimeVolume={aggregated.lifetimeVolume}
        firstLogDate={aggregated.firstLogDate}
      />

      <div id="analytics-section-insights" data-analytics-section="insights">
        <DeferredViewSection minHeight={280}>
          <PerformanceInsights
            unifiedInsights={resolvedUnifiedInsights}
            workoutPieData={workoutPieData}
            unresolvedWorkoutCount={unresolvedWorkoutCount}
          />
        </DeferredViewSection>
      </div>

      <TrainingCadenceSection
        timeRange={timeRange}
        firstLogDate={aggregated.firstLogDate}
        daysSinceLast={aggregated.daysSinceLast}
        totalLogsCount={aggregated.totalLogsCount}
        avgGapDays={aggregated.avgGapDays}
        activeDaysCount={aggregated.activeDaysCount}
        rangeLogsCount={aggregated.rangeLogsCount}
        windowCadence={aggregated.windowCadence}
      />
    </Stack>
  );
};
