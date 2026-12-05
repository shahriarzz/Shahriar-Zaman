import React, { useState, useMemo, useId, useEffect } from 'react';
import { useReducedMotion } from 'motion/react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  BarChart,
  Bar
} from 'recharts';
import {
  Trophy,
  TrendingUp,
  TrendingDown,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Sparkles,
  Award
} from 'lucide-react';
import {
  format,
  addMonths,
  subMonths,
  subDays,
  isSameMonth
} from 'date-fns';
import { MuscleStimulusSummary } from './analytics/MuscleStimulusSummary';
import { WeeklyTrainingTrends } from './analytics/WeeklyTrainingTrends';
import { MovementPatternBalance } from './analytics/MovementPatternBalance';
import { PerformanceInsights } from './analytics/PerformanceInsights';
import { DeferredViewSection } from './DeferredViewSection';
import {
  AnalyticsTabState,
  AnalyticsFocusSection,
  WeeklyTrendMetric
} from '../types/tabViewState';
import { formatCompactWeight } from '../utils/fitnessHelpers';
import { EXERCISE_LOAD_MODE_LABELS } from '../utils/exerciseResolver';
import { selectUnifiedPerformanceInsights } from '../utils/trainingIntelligence';
import { useAnalyticsData, TimeRange, MuscleMetric } from '../hooks/useAnalyticsData';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { cn } from '../lib/utils';
import { haptics } from '../utils/haptics';
import {
  Section,
  SectionHeader,
  StatCard,
  AchievementCard,
  EmptyState,
  SegmentedControl,
  Badge,
  Card,
  Button,
  Stack,
  Grid,
  ChartTooltip,
  BORDER,
  SURFACE,
  RADIUS,
  GAP,
  STACK_SPACING,
  TYPOGRAPHY,
  CHART_THEME,
  CHART_GRID_PROPS,
  CHART_AXIS_PROPS,
  SEMANTIC_PALETTE,
  TRANSITION
} from './ui';

// Unified heatmap intensity scale used for both matrix cells and legend
const HEATMAP_INTENSITY_STEPS = [
  { level: 0, bg: SURFACE.default, border: BORDER.subtle, text: 'text-zinc-400', maxRatio: 0 },
  { level: 1, bg: 'bg-emerald-500/20', border: 'border-emerald-500/30', text: 'text-emerald-400', maxRatio: 0.25 },
  { level: 2, bg: 'bg-emerald-500/45', border: 'border-emerald-500/50', text: 'text-emerald-300', maxRatio: 0.50 },
  { level: 3, bg: 'bg-emerald-500/75', border: 'border-emerald-500/70', text: 'text-black font-bold', maxRatio: 0.75 },
  { level: 4, bg: 'bg-emerald-500', border: 'border-emerald-400', text: 'text-black font-bold', maxRatio: 1.0 }
] as const;

function getHeatmapIntensity(vol: number, maxVol: number) {
  if (vol <= 0 || maxVol <= 0) return HEATMAP_INTENSITY_STEPS[0];
  const ratio = vol / maxVol;
  if (ratio < 0.25) return HEATMAP_INTENSITY_STEPS[1];
  if (ratio < 0.50) return HEATMAP_INTENSITY_STEPS[2];
  if (ratio < 0.75) return HEATMAP_INTENSITY_STEPS[3];
  return HEATMAP_INTENSITY_STEPS[4];
}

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
  const [showAllRecords, setShowAllRecords] = useState<boolean>(false);
  const [showAllRepBandPRs, setShowAllRepBandPRs] = useState<boolean>(false);
  const [showSecondaryRecords, setShowSecondaryRecords] = useState<boolean>(false);
  const [showAllExercises, setShowAllExercises] = useState<boolean>(false);
  const rawE1rmGradientId = useId();
  const e1rmGradientId = `e1rmAreaFill-${rawE1rmGradientId.replace(/[^a-zA-Z0-9_-]/g, '')}`;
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

  useEffect(() => {
    if (!focusSection || typeof window === 'undefined') return;
    const rafId = requestAnimationFrame(() => {
      const targetEl = document.querySelector(`[data-analytics-section="${focusSection}"]`) as HTMLElement | null;
      if (targetEl && typeof targetEl.getBoundingClientRect === 'function') {
        const rect = targetEl.getBoundingClientRect();
        const y = Math.max(0, Math.round(rect.top + window.scrollY - 76));
        window.scrollTo({ top: y, behavior: shouldReduceMotion ? 'auto' : 'smooth' });
      }
      onClearFocusSection?.();
    });
    return () => cancelAnimationFrame(rafId);
  }, [focusSection, onClearFocusSection, shouldReduceMotion]);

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

  const monthlySummary = heatmapData.summary ?? {
    activeDaysCount: 0,
    missedPastCoreDays: 0,
    completedScheduled: 0,
    evaluatedScheduledWorkouts: 0,
    adherencePct: 0,
  };

  // Visible records slice
  const visibleRecords = showAllRecords ? aggregated.recordsList : aggregated.recordsList.slice(0, 3);
  const repBandList = repBandPRs ?? [];
  const visibleRepBandPRs = showAllRepBandPRs ? repBandList : repBandList.slice(0, 4);
  const nonExternalList = nonExternalProgressions ?? [];

  // Visible frequent exercises slice
  const visibleExercises = showAllExercises
    ? aggregated.mostFrequentExercises
    : aggregated.mostFrequentExercises.slice(0, 3);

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
      return {
        startDate: format(subDays(today, 6), 'yyyy-MM-dd'),
        endDate: todayStr,
        label: 'Last 7 Days'
      };
    }
    if (timeRange === '30d') {
      return {
        startDate: format(subDays(today, 29), 'yyyy-MM-dd'),
        endDate: todayStr,
        label: 'Last 30 Days'
      };
    }
    if (timeRange === '90d') {
      return {
        startDate: format(subDays(today, 89), 'yyyy-MM-dd'),
        endDate: todayStr,
        label: 'Last 90 Days'
      };
    }
    return {
      startDate: aggregated.firstLogDate || '1970-01-01',
      endDate: todayStr,
      label: 'All Time'
    };
  }, [timeRange, aggregated.firstLogDate, currentDate, todayStr]);

  const volumeComp = aggregated.volumeComparison;
  const unresolvedWorkoutCount = aggregated.workoutTypeDistribution?.unresolved || 0;
  const scoreComponents = useMemo(() => {
    const c = performanceScore?.components;
    if (!c) return [];
    const defs: Array<{ key: keyof typeof c; label: string }> = [
      { key: 'adherence', label: 'Adherence' },
      { key: 'completion', label: 'Set Completion' },
      { key: 'strengthProgression', label: 'Strength Progression' },
      { key: 'volumeConsistency', label: 'Volume Consistency' },
      { key: 'performanceVsPrevious', label: 'Previous Session' }
    ];
    return defs
      .filter(({ key }) => Boolean(c[key]))
      .map(({ key, label }) => ({ key, label, ...c[key] }));
  }, [performanceScore]);
  const scoreConfidenceLabel =
    performanceScore?.score !== null && performanceScore?.confidence
      ? ` · ${performanceScore.confidence} confidence`
      : '';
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
      {/* 1. HEADER & TIME TOGGLE */}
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

      {/* 2. SECTION 1: OVERVIEW HERO STATS */}
      <Grid cols={2} colsLg={4} gap="md">
        {/* 1. Scheduled Training Streak */}
        <StatCard
          label="Scheduled Training Streak"
          value={trainingStreak.currentStreak}
          unit={trainingStreak.currentStreak === 1 ? 'day' : 'days'}
          accent="zinc"
          sublabel="Lifetime protocol streak · Respects recovery days"
          trend={<span className={cn(TYPOGRAPHY.label, "text-zinc-400 font-bold tabular-nums")}>Best: {trainingStreak.longestStreak}d</span>}
          info={{
            title: 'Scheduled Training Streak',
            measures: 'Consecutive scheduled core cycle workouts completed in sequence.',
            calculation: 'Increments by 1 for each expected core workout completed on its scheduled day.',
            period: 'Active 8-day cycle history through today.',
            excludes: "Scheduled rest days, bonus workouts, and today's uncompleted workout do not break or inflate the streak.",
            limitations: 'Skipping a past scheduled training day resets the current streak to 0.'
          }}
        />

        {/* 2. Adherence Rate */}
        <StatCard
          label="Adherence Rate"
          value={adherenceInsight.evaluatedScheduledWorkouts === 0 ? '—' : adherenceInsight.percent}
          unit={adherenceInsight.evaluatedScheduledWorkouts === 0 ? undefined : '%'}
          isUnavailable={adherenceInsight.evaluatedScheduledWorkouts === 0}
          unavailableLabel="Building baseline"
          accent={
            adherenceInsight.evaluatedScheduledWorkouts === 0
              ? 'zinc'
              : adherenceInsight.percent >= 80
              ? 'emerald'
              : adherenceInsight.percent >= 50
              ? 'amber'
              : 'red'
          }
          sublabel={
            adherenceInsight.evaluatedScheduledWorkouts === 0
              ? 'Complete 1 scheduled workout'
              : adherenceInsight.pendingScheduledWorkouts > 0
              ? `Rolling 28D · ${adherenceInsight.completedScheduled}/${adherenceInsight.evaluatedScheduledWorkouts} evaluated · ${adherenceInsight.pendingScheduledWorkouts} pending`
              : `Rolling 28D · ${adherenceInsight.completedScheduled}/${adherenceInsight.evaluatedScheduledWorkouts} evaluated`
          }
          info={{
            title: 'Adherence Rate',
            measures: 'Percentage of due scheduled core workouts completed.',
            calculation: 'Completed scheduled workouts divided by evaluated scheduled core days (completed + missed past core days).',
            period: 'Rolling 28-day window within your active 8-day cycle.',
            excludes: "Scheduled rest days, bonus workouts, and today's uncompleted workout.",
            limitations: 'Requires at least 1 evaluated scheduled workout before a percentage is shown.'
          }}
        />

        {/* 3. Window Volume with Validated Period-over-Period Trend */}
        <StatCard
          label="Window Volume"
          value={aggregated.rangeVolume}
          formatValue={formatCompactWeight}
          unit="kg"
          accent={
            aggregated.volumePeriodChangePct !== null
              ? aggregated.volumePeriodChangePct > 0
                ? 'emerald'
                : aggregated.volumePeriodChangePct < 0
                ? 'red'
                : 'zinc'
              : 'zinc'
          }
          sublabel={`${timeRange.toUpperCase()} external-load tonnage`}
          trend={
            volumeComp ? (
              volumeComp.status === 'valid' && volumeComp.changePct !== null ? (
                <span
                  className={cn(
                    "font-bold flex items-center gap-0.5 tabular-nums",
                    volumeComp.changePct > 0
                      ? "text-emerald-400"
                      : volumeComp.changePct < 0
                      ? "text-red-400"
                      : "text-zinc-400"
                  )}
                >
                  {volumeComp.changePct > 0 ? (
                    <TrendingUp size={12} />
                  ) : volumeComp.changePct < 0 ? (
                    <TrendingDown size={12} />
                  ) : null}
                  {volumeComp.label}
                </span>
              ) : (
                <span className={cn(TYPOGRAPHY.label, "text-zinc-400 tabular-nums")}>
                  {volumeComp.label}
                </span>
              )
            ) : aggregated.volumePeriodChangePct !== null ? (
              <span
                className={cn(
                  "font-bold flex items-center gap-0.5 tabular-nums",
                  aggregated.volumePeriodChangePct > 0
                    ? "text-emerald-400"
                    : (aggregated.volumePeriodChangePct < 0 ? "text-red-400" : "text-zinc-400")
                )}
              >
                {aggregated.volumePeriodChangePct > 0 ? (
                  <TrendingUp size={12} />
                ) : aggregated.volumePeriodChangePct < 0 ? (
                  <TrendingDown size={12} />
                ) : null}
                {aggregated.volumePeriodChangePct > 0 ? `+${aggregated.volumePeriodChangePct}%` : `${aggregated.volumePeriodChangePct}%`}
              </span>
            ) : undefined
          }
          info={{
            title: 'Window Volume',
            measures: 'Sum of weight × reps across completed external-load sets in the selected range.',
            calculation: 'Accumulates completed external-load tonnage and compares against the immediately preceding equal-length period when applicable.',
            period: `${timeRange.toUpperCase()} active filter window.`,
            excludes: 'Incomplete sessions, future-dated logs, and bodyweight or assisted exercises without external tonnage.',
            limitations: 'ALL time range shows cumulative external tonnage and has no preceding equal-length comparison window.'
          }}
        />

        {/* 4. Performance Score */}
        <StatCard
          label="Performance Score"
          value={performanceScore.score}
          sublabel={
            performanceScore.score !== null
              ? `${performanceScore.status} · Rolling 28D${scoreConfidenceLabel}`
              : typeof performanceScore.availableComponentsCount === 'number'
              ? `${performanceScore.availableComponentsCount}/4 core components ready`
              : 'Building baseline'
          }
          isUnavailable={performanceScore.score === null}
          unavailableLabel="Building baseline"
          accent={
            performanceScore.score === null
              ? 'zinc'
              : performanceScore.score >= 80
              ? 'emerald'
              : performanceScore.score >= 60
              ? 'amber'
              : 'red'
          }
          info={{
            title: 'Performance Score',
            measures: 'Composite index combining adherence, set completion, strength progression, and weekly volume regularity.',
            calculation: 'Weighted composite of 4 required core components: Adherence (30%), Set Completion (15%), Strength Progression (35%), and Volume Consistency (20%). Previous Session comparison (0% weight) is diagnostic only.',
            period: performanceScore.evaluationWindow
              ? `${performanceScore.evaluationWindow.currentRange.start} to ${performanceScore.evaluationWindow.currentRange.end} vs ${performanceScore.evaluationWindow.previousRange.start} to ${performanceScore.evaluationWindow.previousRange.end}`
              : 'Rolling 28-day window vs prior 28-day window.',
            excludes: 'Incomplete sessions, future-dated logs, and bodyweight-only weeks in external-tonnage regularity.',
            limitations: 'Custom internal training index based on your logged data — not an absolute strength or health grade.',
            details: scoreComponents.length > 0 ? (
              <div className="space-y-2.5">
                <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                  Component Breakdown ({performanceScore.availableComponentsCount ?? 0}/4 core ready · {Math.round((performanceScore.availableWeightSum || 0) * 100)}% weight)
                </p>
                {performanceScore.score === null && performanceScore.unavailableReason && (
                  <p className={cn(TYPOGRAPHY.bodySecondary, "text-zinc-300")}>
                    {performanceScore.unavailableReason}
                  </p>
                )}
                <div className="space-y-2">
                  {scoreComponents.map((comp) => {
                    const isDiagnostic = comp.baseWeight === 0 && comp.weight === 0;
                    return (
                      <div
                        key={comp.key}
                        className={cn("p-2.5 border space-y-1", SURFACE.recessed, BORDER.subtle, RADIUS.badge)}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={cn(TYPOGRAPHY.label, "text-zinc-200")}>{comp.label}</span>
                          <Badge
                            label={comp.available && comp.score !== null ? `${comp.score}/100` : 'Insufficient'}
                            color={comp.available ? (isDiagnostic ? 'zinc' : 'emerald') : 'zinc'}
                            size="sm"
                            dot={false}
                          />
                        </div>
                        <p className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                          {isDiagnostic
                            ? `Diagnostic only (0% composite weight) · Samples: ${comp.sampleCount}/${comp.minimumSampleCount}`
                            : `Weight: ${Math.round((comp.baseWeight ?? comp.weight) * 100)}% · Samples: ${comp.sampleCount}/${comp.minimumSampleCount}`}
                        </p>
                        <p className={cn(TYPOGRAPHY.helperText)}>
                          {comp.windowDescription}
                          {comp.availabilityReason ? ` · ${comp.availabilityReason}` : ''}
                        </p>
                      </div>
                    );
                  })}
                </div>
                <p className={cn(TYPOGRAPHY.helperText)}>
                  Custom internal training index based on your logged data — not an absolute strength or health grade.
                </p>
              </div>
            ) : (
              <p className={cn(TYPOGRAPHY.helperText)}>
                Custom internal training index based on your logged data — not an absolute strength or health grade.
              </p>
            )
          }}
        />
      </Grid>

      {/* 3. SECTION 2: PRIMARY ANALYTICAL FOCUS — STRENGTH PROGRESSION (1RM TREND) */}
      <div id="analytics-section-strength" data-analytics-section="strength">
        <DeferredViewSection minHeight={420}>
        <Section
          eyebrow="Strength & Long-Term Progress"
          eyebrowColor="indigo"
          title="Estimated 1RM Progression"
          description="Epley formula: weight × (1 + reps / 30), capped at 30 reps · External-load sets only (excludes bodyweight and assisted lifts)."
          padding="section"
          action={
            liftSelectorOptions.length > 0 ? (
              <div className={cn("flex items-center w-full sm:w-auto sm:max-w-xl lg:max-w-2xl overflow-x-auto sm:overflow-visible pb-1 sm:pb-0 scrollbar-none", GAP.sm)}>
                <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 shrink-0")}>Lift:</span>
                <div className={cn("flex sm:flex-wrap", GAP.xs)}>
                  {liftSelectorOptions.map((ex, idx) => (
                    <Button
                      key={ex.id ? `p-ex-${ex.id}-${idx}` : `p-ex-${idx}`}
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        haptics.selection();
                        setSelected1RMExerciseId(ex.id);
                      }}
                      className={cn(
                        "whitespace-nowrap shrink-0",
                        active1RMExerciseId === ex.id && cn(SEMANTIC_PALETTE.indigo.compound, "text-indigo-300 hover:bg-indigo-500/20")
                      )}
                    >
                      {ex.name}
                    </Button>
                  ))}
                </div>
              </div>
            ) : undefined
          }
        >
          <Stack spacing="lg">
            {aggregated.active1RMTrend.length > 0 ? (
              <div
                className="h-64 sm:h-72 w-full"
                role="img"
                aria-label={`Estimated 1RM progression chart for ${active1RMExerciseName} across ${aggregated.active1RMTrend.length} sessions`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={aggregated.active1RMTrend} margin={{ top: 12, right: 16, left: -4, bottom: 8 }}>
                    <defs>
                      <linearGradient id={e1rmGradientId} x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor={CHART_THEME.indigo} stopOpacity={0.22} />
                        <stop offset="100%" stopColor={CHART_THEME.indigo} stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
                    <XAxis
                      dataKey="displayDate"
                      {...CHART_AXIS_PROPS}
                      dy={6}
                      interval="preserveStartEnd"
                      minTickGap={24}
                    />
                    <YAxis
                      {...CHART_AXIS_PROPS}
                      width={48}
                      tickFormatter={(v) => `${Math.round(v)}kg`}
                      domain={['dataMin - 5', 'dataMax + 5']}
                    />
                    <Tooltip
                      isAnimationActive={false}
                      animationDuration={0}
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const data = payload[0].payload;
                          return (
                            <ChartTooltip>
                              <p className="text-zinc-400 font-bold">{data.date}</p>
                              <p className="text-indigo-400 font-black text-sm tabular-nums">
                                Est. 1RM: {data.epley1RM} kg
                              </p>
                              <p className={cn(TYPOGRAPHY.caption)}>Best Set: {data.setDetail}</p>
                            </ChartTooltip>
                          );
                        }
                        return null;
                      }}
                    />
                    <Area
                      isAnimationActive={false}
                      type="monotone"
                      dataKey="epley1RM"
                      stroke={CHART_THEME.indigo}
                      strokeWidth={2.5}
                      fill={`url(#${e1rmGradientId})`}
                      fillOpacity={1}
                      dot={{ fill: CHART_THEME.indigo, r: 4, stroke: CHART_THEME.background, strokeWidth: 2 }}
                      activeDot={{ r: 6, fill: CHART_THEME.indigo, stroke: CHART_THEME.text, strokeWidth: 2 }}
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                icon={TrendingUp}
                title="No lift progression data"
                description="No completed sets recorded for this movement in the selected range."
              />
            )}

            {/* Exercise-level E1RM comparison against equal prior window */}
            {exerciseProgressions && exerciseProgressions.length > 0 && (
              <div className={cn("p-3 border space-y-2", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                    Prior Equal Window Comparisons ({timeRange.toUpperCase()})
                  </span>
                  <span className={cn(TYPOGRAPHY.helperText)}>
                    ±2% maintaining band · min 1 session in both windows
                  </span>
                </div>
                <Grid cols={1} colsMd={2} gap="xs">
                  {exerciseProgressions.slice(0, 4).map((item) => (
                    <div
                      key={item.exerciseDefinitionId}
                      className={cn("flex items-center justify-between px-3 py-2 border gap-2", SURFACE.default, BORDER.subtle, RADIUS.badge)}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-zinc-200 truncate">{item.exerciseName}</p>
                        <p className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                          {item.previousBestE1RM}kg → {item.currentBestE1RM}kg ({item.previousSamples}+{item.currentSamples} sessions)
                        </p>
                      </div>
                      <Badge
                        label={`${item.percentChange > 0 ? `+${item.percentChange}%` : `${item.percentChange}%`} · ${item.status}`}
                        color={item.status === 'improving' ? 'emerald' : item.status === 'declining' ? 'red' : 'zinc'}
                        size="sm"
                        dot={false}
                      />
                    </div>
                  ))}
                </Grid>
              </div>
            )}

            {/* Summary metrics beneath chart */}
            <Grid cols={2} gap="md">
              <StatCard
                label="Average Session Length"
                value={aggregated.avgDuration}
                unit="min"
                isUnavailable={aggregated.avgDuration <= 0}
                accent="zinc"
                sublabel={aggregated.avgDuration > 0 ? 'Measured duration' : 'No duration recorded'}
              />

              <AchievementCard
                title="Biggest Week Ever"
                value={aggregated.biggestWeek.volume > 0 ? `${formatCompactWeight(aggregated.biggestWeek.volume)} kg` : '0 kg'}
                subtitle={aggregated.biggestWeek.weekStr}
                icon={<Trophy size={18} />}
              />
            </Grid>
          </Stack>
        </Section>
      </DeferredViewSection>
      </div>

      {/* 4. SECTION 3: TRAINING ACTIVITY & CONSISTENCY */}
      <div id="analytics-section-consistency" data-analytics-section="consistency" className={cn("pt-2 border-t", BORDER.subtle)}>
        <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>01 · Training Activity & Consistency</p>
      </div>
      <Section
        eyebrow="Daily Training Volume"
        eyebrowColor="zinc"
        title="Monthly Intensity Heatmap"
        description="Daily completed external-load tonnage by date (kg). Intensity is relative to the highest completed-volume day in this month."
        padding="section"
        action={
          <div className={cn("flex items-center", GAP.sm)}>
            <span className={cn(TYPOGRAPHY.label, "text-zinc-300 mr-1 sm:mr-2 tabular-nums")}>
              {format(heatmapData.monthStart, 'MMMM yyyy')}
            </span>
            <Button
              variant="secondary"
              size="icon"
              onClick={() => {
                haptics.selection();
                setCurrentHeatmapMonth(subMonths(currentHeatmapMonth, 1));
              }}
              icon={<ChevronLeft size={16} />}
              aria-label="Previous Month"
              className="relative after:content-[''] after:absolute after:-inset-1"
            />
            <Button
              variant="secondary"
              size="icon"
              onClick={() => {
                haptics.selection();
                setCurrentHeatmapMonth(addMonths(currentHeatmapMonth, 1));
              }}
              icon={<ChevronRight size={16} />}
              aria-label="Next Month"
              className="relative after:content-[''] after:absolute after:-inset-1"
            />
          </div>
        }
      >
        <Stack spacing="lg">
          {/* Heatmap Grid */}
          <div
            role="region"
            aria-label={`Monthly volume intensity heatmap for ${format(heatmapData.monthStart, 'MMMM yyyy')}, ${monthlySummary.activeDaysCount} active days`}
          >
          <Stack spacing="xs">
            {/* Weekday headers */}
            <div className={cn("grid grid-cols-7 text-center uppercase", GAP.xs, TYPOGRAPHY.label, "text-zinc-400")}>
              <span>Mon</span>
              <span>Tue</span>
              <span>Wed</span>
              <span>Thu</span>
              <span>Fri</span>
              <span>Sat</span>
              <span>Sun</span>
            </div>

            {/* Days grid */}
            <div className={cn("grid grid-cols-7", GAP.xs)}>
              {heatmapData.days.map((day, dayIdx) => {
                const dateStr = format(day, 'yyyy-MM-dd');
                const isCurrentMonth = isSameMonth(day, heatmapData.monthStart);
                const vol = heatmapData.logVolMap[dateStr] || 0;
                const detail = heatmapData.dayDetailMap[dateStr];
                const intensity = getHeatmapIntensity(vol, heatmapData.maxDayVol);

                const cycleDay = getCycleDayForDate(day);
                const expectedWo = coreWorkoutByCycleDayMap.get(cycleDay);

                const completedNames = detail?.completedWorkoutNames ?? detail?.workoutNames ?? [];
                const incompleteNames = detail?.incompleteWorkoutNames ?? [];
                const futureNames = detail?.futureWorkoutNames ?? [];

                const tooltipParts: string[] = [];
                if (completedNames.length > 0) {
                  tooltipParts.push(
                    `${completedNames.join(', ')} (${vol.toLocaleString()} kg, ${detail?.doneSets || 0} sets)`
                  );
                }
                if (incompleteNames.length > 0) {
                  tooltipParts.push(`Incomplete logged (excluded): ${incompleteNames.join(', ')}`);
                }
                if (futureNames.length > 0) {
                  tooltipParts.push(`Future-dated log (excluded): ${futureNames.join(', ')}`);
                }

                let tooltipText = `${dateStr}`;
                if (tooltipParts.length > 0) {
                  tooltipText = `${dateStr} • ${tooltipParts.join(' · ')}`;
                } else if (expectedWo?.type === 'rest') {
                  tooltipText = `${dateStr} • Scheduled Rest (${expectedWo.name})`;
                } else if (expectedWo) {
                  tooltipText = `${dateStr} • Scheduled: ${expectedWo.name} (No log recorded)`;
                } else {
                  tooltipText = `${dateStr} • Rest`;
                }

                if (!isCurrentMonth) {
                  return (
                    <div
                      key={`day-${dateStr}-${dayIdx}`}
                      aria-hidden="true"
                      className={cn(
                        "aspect-square border bg-zinc-950/40 border-zinc-900/50",
                        RADIUS.badge
                      )}
                    />
                  );
                }

                return (
                  <div
                    key={`day-${dateStr}-${dayIdx}`}
                    title={tooltipText}
                    aria-label={tooltipText}
                    className={cn(
                      "aspect-square border flex flex-col items-center justify-center p-1 relative group cursor-default",
                      TRANSITION.colors,
                      RADIUS.badge,
                      intensity.bg,
                      intensity.border,
                      intensity.text
                    )}
                  >
                    <span className={cn(TYPOGRAPHY.label, "text-current leading-none tabular-nums")}>{format(day, 'd')}</span>
                    {vol > 0 && (
                      <span className={cn(TYPOGRAPHY.micro, "text-current leading-none mt-1 tabular-nums")}>
                        {(vol / 1000).toFixed(1)}k
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </Stack>
          </div>

          {/* Legend + Summary derived directly from single intensity scale */}
          <div className={cn("flex flex-col sm:flex-row items-center justify-between pt-3 border-t", GAP.md, BORDER.subtle)}>
            <div className={cn("flex items-center", GAP.sm)}>
              <span className={cn(TYPOGRAPHY.label, "text-zinc-400")}>Less</span>
              <div className={cn("flex", GAP.xs)}>
                {HEATMAP_INTENSITY_STEPS.map((step) => (
                  <span
                    key={`step-${step.level}`}
                    className={cn("w-3.5 h-3.5 border", RADIUS.badge, step.bg, step.border)}
                  />
                ))}
              </div>
              <span className={cn(TYPOGRAPHY.label, "text-zinc-400")}>More</span>
            </div>

            <div className={cn(TYPOGRAPHY.label, "text-zinc-400 flex flex-wrap items-center justify-center tabular-nums", GAP.sm)}>
              <span className="text-emerald-400 font-bold">{monthlySummary.activeDaysCount}</span> Active Days ·{' '}
              <span className="text-zinc-400">{monthlySummary.missedPastCoreDays} Skipped</span> ·{' '}
              <span className="text-zinc-300">
                {monthlySummary.evaluatedScheduledWorkouts > 0
                  ? `${monthlySummary.adherencePct}% Adherence`
                  : '— Adherence'}
              </span>
            </div>
          </div>
        </Stack>
      </Section>

      {/* Weekly Trends & Period Comparison inside Chapter 1 */}
      <DeferredViewSection minHeight={360}>
        <WeeklyTrainingTrends
          weeklyTrends={weeklyTrends}
          weeklyTrendMetric={weeklyTrendMetric}
          onChangeWeeklyTrendMetric={setWeeklyTrendMetric}
          periodComparison={aggregated.periodComparison}
        />
      </DeferredViewSection>

      {/* 5. SECTION 4: TRAINING DISTRIBUTION (MUSCLES, MOST FREQUENT EXERCISES) */}
      <div className={cn("pt-2 border-t", BORDER.subtle)}>
        <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>02 · Training Distribution & Anatomical Load</p>
      </div>
      <DeferredViewSection minHeight={480}>
        <Section
          eyebrow={`Primary Muscle Group · ${muscleBalanceDateRange.label}`}
          eyebrowColor="zinc"
          title="Muscle Group Targeting"
          description="Primary exercise category totals across completed sets (distinct from 15-muscle weighted WSE below). External-load tonnage only for Volume; Sets & Freq include all load modes."
          padding="section"
          action={
            <SegmentedControl<MuscleMetric>
              options={[
                { value: 'volume', label: 'Volume' },
                { value: 'sets', label: 'Sets' },
                { value: 'frequency', label: 'Freq' }
              ]}
              value={muscleMetric}
              onChange={(m) => {
                haptics.selection();
                setMuscleMetric(m);
              }}
              accent="emerald"
              size="sm"
            />
          }
        >
          <Stack spacing="lg">
            {/* Horizontal Bar Chart without redundant Cell layers */}
            {muscleChartData.length > 0 ? (
              <div
                className="h-72 w-full"
                role="img"
                aria-label={`Muscle group targeting bar chart by ${muscleMetric} across ${muscleChartData.length} muscle groups`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart layout="vertical" data={muscleChartData} margin={{ top: 8, right: 20, left: 0, bottom: 8 }}>
                    <CartesianGrid {...CHART_GRID_PROPS} horizontal={false} />
                    <XAxis type="number" {...CHART_AXIS_PROPS} />
                    <YAxis
                      dataKey="category"
                      type="category"
                      interval={0}
                      {...CHART_AXIS_PROPS}
                      width={88}
                      tickFormatter={(val: string) => (val && val.length > 13 ? `${val.slice(0, 12)}…` : val)}
                    />
                    <Tooltip
                      isAnimationActive={false}
                      animationDuration={0}
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const d = payload[0].payload;
                          return (
                            <ChartTooltip>
                              <span className="text-zinc-400 uppercase">{d.category}: </span>
                              <strong className="text-emerald-400 font-bold">{d.formattedVal}</strong>
                            </ChartTooltip>
                          );
                        }
                        return null;
                      }}
                    />
                    <Bar isAnimationActive={false} dataKey="value" fill={CHART_THEME.emerald} radius={[0, 8, 8, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                size="compact"
                title="No muscle targeting data"
                description="Complete sets in this range to view muscle load distribution."
              />
            )}

            {/* Most Frequent Exercises inside one unified compact Card */}
            <Stack spacing="sm" className={cn("pt-4 border-t", BORDER.subtle)}>
              <div className="flex items-center justify-between gap-2">
                <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                  Most Frequent Exercises
                </span>
                {aggregated.mostFrequentExercises.length > 3 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setShowAllExercises(!showAllExercises)}
                    icon={showAllExercises ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    iconPosition="right"
                  >
                    {showAllExercises ? 'Show Top 3' : `View All (${aggregated.mostFrequentExercises.length})`}
                  </Button>
                )}
              </div>

              <div className={cn("p-4 border", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
                {visibleExercises.length > 0 ? (
                  <div className={cn("divide-y", BORDER.subtle)}>
                    {visibleExercises.map((ex, idx) => (
                      <div
                        key={`freq-ex-${ex.name}-${idx}`}
                        className={cn(
                          "flex items-center justify-between py-2.5 first:pt-0 last:pb-0",
                          GAP.sm
                        )}
                      >
                        <div className={cn("flex items-center min-w-0", GAP.sm)}>
                          <span className={cn(
                            "w-6 h-6 flex items-center justify-center font-mono font-bold text-xs shrink-0 border tabular-nums",
                            RADIUS.badge,
                            idx === 0
                              ? "bg-emerald-500/20 text-emerald-400 border-emerald-500/40"
                              : cn(SURFACE.elevated, BORDER.standard, "text-zinc-400")
                          )}>
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-white break-words">{ex.name}</p>
                            <p className={cn(TYPOGRAPHY.label, "text-zinc-400 tabular-nums")}>
                              {ex.count} {ex.count === 1 ? 'session' : 'sessions'} logged
                            </p>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <span className="font-mono font-bold text-xs text-zinc-300 tabular-nums">
                            {(ex.volume / 1000).toFixed(1)}k kg
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <p className={cn(TYPOGRAPHY.body, "text-zinc-400 text-center py-2")}>
                    No exercise logs recorded in this period.
                  </p>
                )}
              </div>
            </Stack>
          </Stack>
        </Section>
      </DeferredViewSection>

      {/* 5A. MOVEMENT PATTERN BALANCE */}
      <DeferredViewSection minHeight={300}>
        <MovementPatternBalance
          movementPatternBalance={movementPatternBalance}
          timeRangeLabel={muscleBalanceDateRange.label}
        />
      </DeferredViewSection>

      {/* 5B. SECTION 4B: MUSCLE STIMULUS & WORKLOAD ANALYTICS */}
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

      {/* 6. SECTION 5: PERSONAL BESTS / RECORDS (COMPACT ACCORDION & TOP 3) */}
      <div className={cn("pt-2 border-t", BORDER.subtle)}>
        <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>03 · Records & Long-Term Progress</p>
      </div>
      <Section
        eyebrow="Strength Records"
        eyebrowColor="orange"
        title="Personal Bests"
        padding="section"
        action={
          aggregated.recordsList.length > 3 ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                haptics.selection();
                setShowAllRecords(!showAllRecords);
              }}
              icon={showAllRecords ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              iconPosition="right"
            >
              {showAllRecords ? 'Show Top 3' : `View All Records (${aggregated.recordsList.length})`}
            </Button>
          ) : undefined
        }
      >
        <Stack spacing="lg">
          {aggregated.recordsList.length > 0 ? (
            <Grid cols={1} colsMd={2} colsLg={3} gap="sm">
              {visibleRecords.map((rec, idx) => {
                const canonicalE1RM = index?.e1RMPRsMap?.get(rec.exerciseDefinitionId)?.maxEpley;
                return (
                  <Card
                    key={rec.exerciseName ? `rec-${rec.exerciseName}-${idx}` : `rec-${idx}`}
                    variant="standard"
                    padding="standard"
                    className="flex items-center justify-between group"
                  >
                    <div className={cn("min-w-0 pr-2", STACK_SPACING.xs)}>
                      <p className={cn("text-xs font-bold text-white group-hover:text-orange-400 break-words", TRANSITION.colors)}>
                        {rec.exerciseName}
                      </p>
                      <p className={cn(TYPOGRAPHY.label, "tabular-nums")}>
                        Logged: {rec.date}
                      </p>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-sm font-black font-mono text-orange-400">
                        {rec.weight}kg × {rec.reps}
                      </div>
                      <div className={cn(TYPOGRAPHY.label)}>
                        {canonicalE1RM !== undefined && canonicalE1RM > 0
                          ? `Est. 1RM ~${canonicalE1RM}kg`
                          : 'Est. 1RM —'}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </Grid>
          ) : (
            <EmptyState
              icon={Award}
              title="No strength records logged"
              description="Record completed external-load sets during workouts to automatically track your all-time heaviest lifts."
            />
          )}

          {/* Secondary Records: Rep-Range Bests & Non-External Progressions collapsed by default */}
          {(repBandList.length > 0 || nonExternalList.length > 0) && (
            <div className={cn("pt-4 border-t space-y-3", BORDER.subtle)}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>
                    Secondary Records & Bodyweight Progressions
                  </span>
                  {!showSecondaryRecords && (
                    <p className={cn(TYPOGRAPHY.helperText, "tabular-nums mt-0.5")}>
                      {repBandList.length} rep-range exercises · {nonExternalList.length} bodyweight / added-load / assisted movements
                    </p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    haptics.selection();
                    setShowSecondaryRecords((prev) => !prev);
                  }}
                  aria-expanded={showSecondaryRecords}
                  icon={showSecondaryRecords ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  iconPosition="right"
                >
                  {showSecondaryRecords
                    ? 'Hide Secondary Records'
                    : `Show Details (${repBandList.length + nonExternalList.length})`}
                </Button>
              </div>

              {showSecondaryRecords && (
                <Stack spacing="md">
                  {repBandList.length > 0 && (
                    <Stack spacing="sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                          Rep-Range Records (1–5, 6–10, 11–15, 16–20)
                        </span>
                        {repBandList.length > 4 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setShowAllRepBandPRs((prev) => !prev)}
                            icon={showAllRepBandPRs ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            iconPosition="right"
                          >
                            {showAllRepBandPRs ? 'Show Top 4' : `View All (${repBandList.length})`}
                          </Button>
                        )}
                      </div>
                      <Grid cols={1} colsMd={2} gap="xs">
                        {visibleRepBandPRs.map((item) => (
                          <div
                            key={item.exerciseDefinitionId}
                            className={cn("p-3 border space-y-2", SURFACE.recessed, BORDER.subtle, RADIUS.badge)}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-white truncate">{item.exerciseName}</p>
                              <span className={cn(TYPOGRAPHY.helperText)}>{item.category}</span>
                            </div>
                            <div className="grid grid-cols-4 gap-1.5 text-center">
                              {(['1-5', '6-10', '11-15', '16-20'] as const).map((band) => {
                                const rec = item.bands[band];
                                return (
                                  <div key={band} className={cn("p-1.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                                    <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>{band}r</span>
                                    <span className="font-mono text-xs font-bold text-zinc-200 tabular-nums">
                                      {rec ? `${rec.weight}×${rec.reps}` : '—'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </Grid>
                    </Stack>
                  )}

                  {nonExternalList.length > 0 && (
                    <Stack spacing="sm">
                      <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                        Bodyweight, Added-Load & Assistance Progression
                      </span>
                      <Grid cols={1} colsMd={2} gap="xs">
                        {nonExternalList.slice(0, 6).map((prog) => (
                          <div
                            key={prog.exerciseDefinitionId}
                            className={cn("p-3 border flex items-center justify-between gap-2", SURFACE.recessed, BORDER.subtle, RADIUS.badge)}
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-xs font-bold text-white truncate">{prog.exerciseName}</p>
                                <Badge
                                  label={EXERCISE_LOAD_MODE_LABELS[prog.loadMode]}
                                  color="zinc"
                                  size="sm"
                                  dot={false}
                                />
                              </div>
                              <p className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                                {prog.points.length} {prog.points.length === 1 ? 'session' : 'sessions'} · Latest: {prog.latestDetail}
                              </p>
                            </div>
                            {prog.progressDeltaLabel ? (
                              <Badge
                                label={prog.progressDeltaLabel}
                                color={prog.improved === true ? 'emerald' : prog.improved === false ? 'red' : 'zinc'}
                                size="sm"
                                dot={false}
                                className="shrink-0"
                              />
                            ) : (
                              <span className={cn(TYPOGRAPHY.helperText, "shrink-0 tabular-nums")}>
                                Baseline
                              </span>
                            )}
                          </div>
                        ))}
                      </Grid>
                    </Stack>
                  )}
                </Stack>
              )}
            </div>
          )}
        </Stack>
      </Section>

      {/* 7. SECTION 6: LIFETIME SUMMARY */}
      <Section
        eyebrow="Cumulative Milestones"
        eyebrowColor="zinc"
        title="Lifetime Summary"
        padding="section"
      >
        <Stack spacing="lg">
          <Grid cols={2} colsLg={4} gap="md">
            <StatCard
              label="Total Workouts"
              value={aggregated.totalLogsCount}
              accent="zinc"
              sublabel="Completed runs"
            />
            <StatCard
              label="Hours Trained"
              value={aggregated.lifetimeHours}
              unit="hrs"
              accent="zinc"
              sublabel={aggregated.lifetimeHours > 0 ? "Measured duration" : "Logged sessions"}
            />
            <StatCard
              label="Total Sets"
              value={aggregated.lifetimeSets}
              formatValue={(val) => Math.round(val).toLocaleString()}
              accent="zinc"
              sublabel="Executed sets"
            />
            <StatCard
              label="Total Volume"
              value={aggregated.lifetimeVolume}
              formatValue={formatCompactWeight}
              unit="kg"
              accent="zinc"
              sublabel="Cumulative external-load tonnage"
            />
          </Grid>

          {aggregated.firstLogDate && (
            <div className={cn("pt-4 border-t flex items-center tabular-nums", GAP.sm, BORDER.subtle, TYPOGRAPHY.label, "text-zinc-400")}>
              <Sparkles size={14} className="text-zinc-400 shrink-0" />
              <span>
                Training active since <strong className="text-white">{aggregated.firstLogDate}</strong>
              </span>
            </div>
          )}
        </Stack>
      </Section>

      {/* 8. SECTION 7: INSIGHTS & SESSION TYPE DISTRIBUTION */}
      <div className={cn("pt-2 border-t", BORDER.subtle)}>
        <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>04 · Training Patterns & Insights</p>
      </div>
      <DeferredViewSection minHeight={280}>
        <PerformanceInsights
          unifiedInsights={resolvedUnifiedInsights}
          workoutPieData={workoutPieData}
          unresolvedWorkoutCount={unresolvedWorkoutCount}
        />
      </DeferredViewSection>

      {/* 9. SECTION 8: TRAINING GAP & ACTIVITY */}
      <div id="analytics-section-frequency" data-analytics-section="frequency">
        <Section
          eyebrow="Spacing & Cadence"
          eyebrowColor="zinc"
          title="Training Cadence"
          padding="section"
        >
        <Stack spacing="md">
          <Grid cols={2} gap="md">
            <StatCard
              label="Last Session"
              value={
                !aggregated.firstLogDate
                  ? '—'
                  : aggregated.daysSinceLast === 0
                  ? 'Today'
                  : aggregated.daysSinceLast
              }
              unit={
                !aggregated.firstLogDate || aggregated.daysSinceLast === 0
                  ? undefined
                  : 'd ago'
              }
              isUnavailable={!aggregated.firstLogDate}
              accent="zinc"
              sublabel={!aggregated.firstLogDate ? 'No sessions recorded' : 'Lifetime · Last recorded workout'}
              info={{
                title: 'Last Session',
                measures: 'Calendar days elapsed since your most recent completed workout.',
                calculation: 'Difference in calendar days between today and the latest completed non-future session.',
                period: 'Lifetime completed log history.',
                excludes: 'Incomplete sessions and future-dated logs.'
              }}
            />
            <StatCard
              label="Average Training Gap"
              value={aggregated.totalLogsCount < 2 ? '—' : aggregated.avgGapDays}
              unit={aggregated.totalLogsCount < 2 ? undefined : 'days'}
              isUnavailable={aggregated.totalLogsCount < 2}
              unavailableLabel="Need 2+ sessions"
              accent="zinc"
              sublabel={aggregated.totalLogsCount < 2 ? 'Need 2+ sessions' : 'Lifetime spacing between sessions'}
              info={{
                title: 'Average Training Gap',
                measures: 'Mean number of calendar days between consecutive completed workouts.',
                calculation: 'Total calendar days spanning your first and latest completed sessions divided by (completed sessions - 1).',
                period: 'Lifetime completed log history.',
                excludes: 'Incomplete sessions and future-dated logs.',
                limitations: 'Requires at least 2 completed sessions.'
              }}
            />
            <StatCard
              label="Active Days in Window"
              value={aggregated.activeDaysCount}
              unit="days"
              accent="zinc"
              sublabel={`Selected range (${timeRange.toUpperCase()})`}
              info={{
                title: 'Active Days in Window',
                measures: 'Distinct calendar days with at least one completed workout in the active filter range.',
                calculation: 'Unique valid dates across completed sessions within the selected range.',
                period: `${timeRange.toUpperCase()} active filter window.`,
                excludes: 'Rest days, incomplete sessions, and future-dated logs.'
              }}
            />
            <StatCard
              label="Sessions in Window"
              value={!aggregated.firstLogDate ? '—' : aggregated.rangeLogsCount}
              unit={!aggregated.firstLogDate ? undefined : (aggregated.rangeLogsCount === 1 ? 'session' : 'sessions')}
              accent="zinc"
              isUnavailable={!aggregated.firstLogDate}
              unavailableLabel="No sessions recorded"
              sublabel={
                !aggregated.firstLogDate
                  ? 'No sessions recorded'
                  : aggregated.rangeLogsCount === 0
                  ? `No sessions in ${timeRange.toUpperCase()} window`
                  : `Selected range (${timeRange.toUpperCase()})`
              }
              info={{
                title: 'Sessions in Window',
                measures: 'Total completed workouts logged inside the selected date window.',
                calculation: 'Count of completed non-future sessions within the active filter window.',
                period: `${timeRange.toUpperCase()} active filter window.`,
                excludes: 'Incomplete sessions and future-dated logs.'
              }}
            />
          </Grid>

          {aggregated.windowCadence && (
            <div className={cn("p-3 border grid grid-cols-1 sm:grid-cols-3 gap-2", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
              <div>
                <span className={cn(TYPOGRAPHY.label, "block")}>Window Pace ({timeRange.toUpperCase()})</span>
                <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                  {aggregated.windowCadence.completedSessionsPerWeek} sessions/wk
                </span>
              </div>
              <div>
                <span className={cn(TYPOGRAPHY.label, "block")}>Active Days / Wk</span>
                <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                  {aggregated.windowCadence.activeDaysPerWeek} days/wk
                </span>
              </div>
              <div>
                <span className={cn(TYPOGRAPHY.label, "block")}>Window Avg Gap</span>
                <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                  {aggregated.windowCadence.avgGapDaysInWindow !== null
                    ? `${aggregated.windowCadence.avgGapDaysInWindow} days`
                    : 'Need 2+ active days in window'}
                </span>
              </div>
            </div>
          )}
        </Stack>
      </Section>
      </div>
    </Stack>
  );
};
