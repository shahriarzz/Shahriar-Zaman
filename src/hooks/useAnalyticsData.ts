import { useMemo } from 'react';
import { format, isSameMonth, subDays } from 'date-fns';
import { useFitness } from '../context/FitnessContext';
import { useFitnessDerivedData } from './useFitnessDerivedData';
import { WorkoutType } from '../types/fitness';
import {
  selectTimeRangeAnalytics,
  selectMonthlyHeatmapSummary,
  selectExercise1RMProgression,
  selectDefault1RMExerciseId,
  selectWeeklyAnalyticsTrends,
  selectMovementPatternBalance,
  selectRepBandPRs,
  selectNonExternalExerciseProgressions
} from '../utils/fitnessDerivedSelectors';
import {
  selectExerciseProgressionComparisons,
  selectLongitudinalBalanceAlerts,
  selectEvidenceProgressFindings,
  selectUnifiedPerformanceInsights
} from '../utils/trainingIntelligence';
import {
  selectMuscleBalanceForRange,
  selectMuscleWorkloadContext
} from '../utils/muscleIntelligence';
import { MUSCLE_CATEGORIES } from '../utils/exerciseResolver';
import { resolveLocalCalendarDate } from '../utils/fitnessCalculations';
import { WORKOUT_COLORS } from '../utils/fitnessHelpers';
import { SEMANTIC_COLORS } from '../styles/tokens';
import { useCalendarGrid } from './useCalendarGrid';

export type TimeRange = '7d' | '30d' | '90d' | 'all';
export type MuscleMetric = 'volume' | 'sets' | 'frequency';

export interface UseAnalyticsDataParams {
  timeRange: TimeRange;
  muscleMetric: MuscleMetric;
  selected1RMExerciseId: string | null;
  currentHeatmapMonth: Date;
}

export function useAnalyticsData({
  timeRange,
  muscleMetric,
  selected1RMExerciseId,
  currentHeatmapMonth
}: UseAnalyticsDataParams) {
  const { appState } = useFitness();
  const {
    index,
    routineMap,
    workoutMap,
    activeProgram,
    programScheduleResolver,
    coreWorkoutByCycleDayMap,
    priorityExercises,
    getCycleDayForDate,
    currentDate
  } = useFitnessDerivedData();

  const unitSystem = appState?.preferences?.unitSystem ?? 'metric';
  const validCurrentDate = useMemo(() => resolveLocalCalendarDate(currentDate), [currentDate]);
  const validTodayStr = useMemo(() => format(validCurrentDate, 'yyyy-MM-dd'), [validCurrentDate]);

  // Canonical external-load default lift selection (Phase A2 & D2)
  const default1RMSelection = useMemo(
    () => selectDefault1RMExerciseId(index, priorityExercises, selected1RMExerciseId ?? undefined),
    [index, priorityExercises, selected1RMExerciseId]
  );

  const active1RMExerciseId =
    default1RMSelection.selectedId ||
    selected1RMExerciseId ||
    priorityExercises.find((ex) => ex.resolvedLoadMode === 'external')?.id ||
    priorityExercises[0]?.id ||
    '';

  const resolved1RMExerciseName =
    default1RMSelection.selectedName ||
    priorityExercises.find((e) => e.id === active1RMExerciseId)?.name ||
    index.exerciseMetaById.get(active1RMExerciseId)?.name ||
    '';

  // 1. Time Range Slice & Aggregated Metrics via selector over canonical index
  const baseAggregated = useMemo(() => {
    return selectTimeRangeAnalytics(
      index,
      workoutMap,
      coreWorkoutByCycleDayMap,
      timeRange,
      appState?.cycleStart,
      undefined,
      validCurrentDate,
      {
        activeProgram,
        scheduleResolver: programScheduleResolver,
        routines: routineMap
      }
    );
  }, [
    index,
    workoutMap,
    routineMap,
    activeProgram,
    programScheduleResolver,
    coreWorkoutByCycleDayMap,
    timeRange,
    appState?.cycleStart,
    validCurrentDate
  ]);

  // Dedicated range-scoped 1RM progression calculation
  const active1RMTrend = useMemo(() => {
    if (!active1RMExerciseId) return [];
    return selectExercise1RMProgression(
      index,
      active1RMExerciseId,
      baseAggregated.currentRange ?? timeRange,
      validCurrentDate
    );
  }, [index, active1RMExerciseId, baseAggregated.currentRange, timeRange, validCurrentDate]);

  const aggregated = useMemo(() => ({
    ...baseAggregated,
    active1RMTrend
  }), [baseAggregated, active1RMTrend]);

  // 2. Heatmap calendar data consuming canonical index
  const heatmapGrid = useCalendarGrid({
    monthDate: currentHeatmapMonth,
    index,
    routineMap,
    weekStartsOn: 1,
    referenceToday: validCurrentDate
  });

  const heatmapSummary = useMemo(() => {
    return selectMonthlyHeatmapSummary(
      index,
      coreWorkoutByCycleDayMap,
      currentHeatmapMonth,
      appState?.cycleStart,
      validCurrentDate,
      {
        activeProgram,
        scheduleResolver: programScheduleResolver,
        routines: routineMap
      }
    );
  }, [
    index,
    coreWorkoutByCycleDayMap,
    currentHeatmapMonth,
    appState?.cycleStart,
    validCurrentDate,
    activeProgram,
    programScheduleResolver,
    routineMap
  ]);

  const heatmapData = useMemo(() => {
    const logVolMap: Record<string, number> = index.volumeByDate || {};
    let maxDayVol = 1;
    heatmapGrid.days.forEach(day => {
      if (isSameMonth(day, heatmapGrid.monthStart)) {
        const dateStr = format(day, 'yyyy-MM-dd');
        const dayVol = logVolMap[dateStr] || 0;
        if (dayVol > maxDayVol) {
          maxDayVol = dayVol;
        }
      }
    });
    return {
      ...heatmapGrid,
      logVolMap,
      maxDayVol,
      summary: heatmapSummary,
    };
  }, [heatmapGrid, index.volumeByDate, heatmapSummary]);

  // 3. Muscle chart data formatted for Recharts
  const muscleChartData = useMemo(() => {
    const weightFactor = unitSystem === 'imperial' ? 2.20462262185 : 1;
    const unitLabel = unitSystem === 'imperial' ? 'lbs' : 'kg';
    return MUSCLE_CATEGORIES.map(cat => {
      let val = 0;
      if (muscleMetric === 'volume') {
        val = aggregated.rangeMuscleVolume[cat] || 0;
      } else if (muscleMetric === 'sets') {
        val = aggregated.rangeMuscleSets[cat] || 0;
      } else {
        val = aggregated.rangeMuscleFrequency[cat]?.size || (typeof aggregated.rangeMuscleFrequency[cat] === 'number' ? aggregated.rangeMuscleFrequency[cat] as number : 0);
      }
      const displayVal = muscleMetric === 'volume' ? val * weightFactor : val;
      return {
        category: cat,
        value: displayVal,
        formattedVal: muscleMetric === 'volume' ? `${(displayVal / 1000).toFixed(1)}k ${unitLabel}` : `${displayVal}`
      };
    });
  }, [muscleMetric, unitSystem, aggregated.rangeMuscleVolume, aggregated.rangeMuscleSets, aggregated.rangeMuscleFrequency]);

  // 4. Workout Distribution Pie Chart Data (Phase B6: separates explicit custom vs unresolved)
  const workoutPieData = useMemo(() => {
    return (Object.entries(aggregated.workoutTypeDistribution) as [string, number][])
      .map(([type, count]) => ({
        name: type === 'unresolved' ? 'UNRESOLVED' : type.toUpperCase(),
        type,
        value: count,
        color: WORKOUT_COLORS[type as WorkoutType] || SEMANTIC_COLORS.zinc
      }))
      .sort((a, b) => b.value - a.value);
  }, [aggregated.workoutTypeDistribution]);

  // 5. Weekly Analytics Trends (Mon-Sun), Period Comparisons & Progression Intelligence (Phases C & D)
  const weeklyTrends = useMemo(() => {
    return selectWeeklyAnalyticsTrends(index, timeRange, validCurrentDate);
  }, [index, timeRange, validCurrentDate]);

  const activeWindowStartDate = useMemo(() => {
    if (baseAggregated.currentRange?.start) return baseAggregated.currentRange.start;
    if (timeRange === '7d') return format(subDays(validCurrentDate, 6), 'yyyy-MM-dd');
    if (timeRange === '30d') return format(subDays(validCurrentDate, 29), 'yyyy-MM-dd');
    if (timeRange === '90d') return format(subDays(validCurrentDate, 89), 'yyyy-MM-dd');
    return baseAggregated.firstLogDate || '1970-01-01';
  }, [baseAggregated.currentRange, baseAggregated.firstLogDate, timeRange, validCurrentDate]);

  const movementPatternBalance = useMemo(() => {
    return selectMovementPatternBalance(index, activeWindowStartDate, validTodayStr);
  }, [index, activeWindowStartDate, validTodayStr]);

  const exerciseProgressions = useMemo(() => {
    if (!baseAggregated.currentRange || !baseAggregated.previousRange) return [];
    return selectExerciseProgressionComparisons(
      index,
      baseAggregated.currentRange,
      baseAggregated.previousRange
    );
  }, [index, baseAggregated.currentRange, baseAggregated.previousRange]);

  const repBandPRs = useMemo(() => selectRepBandPRs(index), [index]);

  const nonExternalProgressions = useMemo(() => {
    return selectNonExternalExerciseProgressions(
      index,
      baseAggregated.currentRange ?? timeRange,
      validCurrentDate
    );
  }, [index, baseAggregated.currentRange, timeRange, validCurrentDate]);

  const muscleBalanceRange = useMemo(() => {
    const label =
      timeRange === '7d'
        ? 'Last 7 Days'
        : timeRange === '30d'
        ? 'Last 30 Days'
        : timeRange === '90d'
        ? 'Last 90 Days'
        : 'All Time';
    return {
      startDate: activeWindowStartDate,
      endDate: validTodayStr,
      label
    };
  }, [timeRange, activeWindowStartDate, validTodayStr]);

  const muscleBalance = useMemo(() => {
    return selectMuscleBalanceForRange(index, muscleBalanceRange.startDate, muscleBalanceRange.endDate);
  }, [index, muscleBalanceRange.startDate, muscleBalanceRange.endDate]);

  const muscleWorkloadContext = useMemo(() => {
    return selectMuscleWorkloadContext(index, validCurrentDate);
  }, [index, validCurrentDate]);

  const muscleRecovery = muscleWorkloadContext.residual14d;

  const longitudinalAlerts = useMemo(() => {
    return selectLongitudinalBalanceAlerts({
      weeklyTrends,
      movementPatternBalance
    });
  }, [weeklyTrends, movementPatternBalance]);

  const evidenceFindings = useMemo(() => {
    return selectEvidenceProgressFindings({
      timeRange,
      periodComparison: baseAggregated.periodComparison ?? null,
      weeklyTrends,
      exerciseProgressions,
      longitudinalAlerts,
      muscleBalance: baseAggregated.periodComparison?.current.muscleBalance
    });
  }, [
    timeRange,
    baseAggregated.periodComparison,
    weeklyTrends,
    exerciseProgressions,
    longitudinalAlerts
  ]);

  // 6. Canonical Evidence-Based Insights List
  const insightsList = useMemo(() => {
    if (aggregated.rangeLogsCount === 0) {
      return ['No completed training logs in this window. Complete a session to generate performance analytics.'];
    }
    if (evidenceFindings.length > 0) {
      return evidenceFindings.map((f) => f.summary);
    }
    return [
      'Completed sessions recorded in this period, but multi-period comparative criteria are not yet met.'
    ];
  }, [aggregated.rangeLogsCount, evidenceFindings]);

  const unifiedInsights = useMemo(() => {
    return selectUnifiedPerformanceInsights({
      evidenceFindings,
      longitudinalAlerts,
      fallbackSentences: insightsList
    });
  }, [evidenceFindings, longitudinalAlerts, insightsList]);

  return {
    index,
    unitSystem,
    activeProgram,
    programScheduleResolver,
    routineMap,
    workoutMap,
    coreWorkoutByCycleDayMap,
    priorityExercises,
    selectable1RMExercises: default1RMSelection.selectableExercises,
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
    muscleBalanceRange,
    muscleBalance,
    muscleRecovery,
    muscleWorkloadContext,
    longitudinalAlerts,
    evidenceFindings,
    insightsList,
    unifiedInsights,
    getCycleDayForDate
  };
}
