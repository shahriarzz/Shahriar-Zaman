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
  Bar,
  PieChart,
  Pie,
  Cell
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
import { MuscleBalanceRecovery } from './MuscleBalanceRecovery';
import { DeferredViewSection } from './DeferredViewSection';
import {
  AnalyticsTabState,
  AnalyticsFocusSection,
  WeeklyTrendMetric,
  WeeklySetTargetRange
} from '../types/tabViewState';
import { formatCompactWeight } from '../utils/fitnessHelpers';
import {
  MUSCLE_CATEGORIES,
  MuscleCategory,
  EXERCISE_LOAD_MODE_LABELS
} from '../utils/exerciseResolver';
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
  Input,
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

const CATEGORY_STACK_COLORS = [
  CHART_THEME.emerald,
  CHART_THEME.indigo,
  CHART_THEME.orange,
  CHART_THEME.amber,
  CHART_THEME.zinc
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
  const [weeklySetTargets, setWeeklySetTargets] = useState<Partial<Record<MuscleCategory, WeeklySetTargetRange>>>(
    savedState?.weeklySetTargets ?? {}
  );
  const [showScoreBreakdown, setShowScoreBreakdown] = useState<boolean>(false);
  const [showTargetEditor, setShowTargetEditor] = useState<boolean>(false);
  const [editingTargetCategory, setEditingTargetCategory] = useState<MuscleCategory>('Chest');
  const [targetMinDraft, setTargetMinDraft] = useState<string>('');
  const [targetMaxDraft, setTargetMaxDraft] = useState<string>('');
  const [targetDraftError, setTargetDraftError] = useState<string | null>(null);
  const [showAllRecords, setShowAllRecords] = useState<boolean>(false);
  const [showAllRepBandPRs, setShowAllRepBandPRs] = useState<boolean>(false);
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
      weeklyTrendMetric,
      weeklySetTargets
    });
  }, [timeRange, muscleMetric, selected1RMExerciseId, currentHeatmapMonth, weeklyTrendMetric, weeklySetTargets, onSaveState]);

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
    targetEvaluations,
    exerciseProgressions,
    repBandPRs,
    nonExternalProgressions,
    longitudinalAlerts,
    evidenceFindings,
    insightsList,
    getCycleDayForDate,
    index
  } = useAnalyticsData({
    timeRange,
    muscleMetric,
    selected1RMExerciseId,
    currentHeatmapMonth,
    weeklySetTargets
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

  // Weekly trend chart series (Phase C2–C5, C12)
  const weeklyWeeks = weeklyTrends?.weeks ?? [];
  const weeklyCategorySeriesKeys = useMemo(() => {
    if (weeklyWeeks.length === 0) return [];
    const totals = new Map<string, number>();
    weeklyWeeks.forEach((week) => {
      (week.categoryDistributionGroups || []).forEach((grp) => {
        totals.set(grp.label, (totals.get(grp.label) || 0) + grp.volume);
      });
    });
    const ordered = Array.from(totals.entries())
      .filter(([, v]) => v > 0)
      .sort((a, b) => {
        if (a[0] === 'Other') return 1;
        if (b[0] === 'Other') return -1;
        return b[1] - a[1];
      })
      .map(([name]) => name);
    return ordered.slice(0, 5);
  }, [weeklyWeeks]);

  const weeklyChartRows = useMemo(() => {
    return weeklyWeeks.map((week) => {
      const row: Record<string, any> = {
        ...week,
        chartValue:
          weeklyTrendMetric === 'sets'
            ? week.completedSets
            : weeklyTrendMetric === 'sessions'
            ? week.completedSessions
            : week.volume
      };
      weeklyCategorySeriesKeys.forEach((key) => {
        const match = (week.categoryDistributionGroups || []).find((g) => g.label === key);
        row[`cat_${key}`] = match ? match.volume : 0;
      });
      return row;
    });
  }, [weeklyWeeks, weeklyTrendMetric, weeklyCategorySeriesKeys]);

  const latestComparableWeek = useMemo(() => {
    const complete = weeklyWeeks.filter((w) => w.status === 'complete');
    return complete.length > 0 ? complete[complete.length - 1] : weeklyWeeks[weeklyWeeks.length - 1] ?? null;
  }, [weeklyWeeks]);

  const configuredTargetCount = useMemo(() => {
    return Object.values(weeklySetTargets).filter(Boolean).length;
  }, [weeklySetTargets]);

  const latestTargetEvaluations = useMemo(() => {
    if (!targetEvaluations || targetEvaluations.length === 0 || !latestComparableWeek) return [];
    return targetEvaluations.filter(
      (ev) => ev.weekStartDate === latestComparableWeek.weekStartDate && ev.target !== null
    );
  }, [targetEvaluations, latestComparableWeek]);

  const handleOpenTargetCategory = (cat: MuscleCategory) => {
    setEditingTargetCategory(cat);
    const existing = weeklySetTargets[cat];
    setTargetMinDraft(existing ? String(existing.min) : '');
    setTargetMaxDraft(existing ? String(existing.max) : '');
    setTargetDraftError(null);
  };

  const handleSaveTargetDraft = () => {
    const minVal = Number(targetMinDraft.trim());
    const maxVal = Number(targetMaxDraft.trim());
    if (
      targetMinDraft.trim() === '' ||
      targetMaxDraft.trim() === '' ||
      !Number.isInteger(minVal) ||
      !Number.isInteger(maxVal) ||
      minVal < 0 ||
      maxVal < minVal ||
      maxVal > 100
    ) {
      setTargetDraftError('Enter whole integers 0–100 with min <= max.');
      return;
    }
    setTargetDraftError(null);
    setWeeklySetTargets((prev) => ({
      ...prev,
      [editingTargetCategory]: { min: minVal, max: maxVal }
    }));
  };

  const handleClearTarget = (cat: MuscleCategory) => {
    setTargetDraftError(null);
    setTargetMinDraft('');
    setTargetMaxDraft('');
    setWeeklySetTargets((prev) => {
      const next = { ...prev };
      delete next[cat];
      return next;
    });
  };

  const volumeComp = aggregated.volumeComparison;
  const unresolvedWorkoutCount = aggregated.workoutTypeDistribution?.unresolved || 0;
  const scoreComponents = useMemo(() => {
    const c = performanceScore?.components;
    if (!c) return [];
    const defs: Array<{ key: keyof typeof c; label: string }> = [
      { key: 'adherence', label: 'Adherence' },
      { key: 'completion', label: 'Set Completion' },
      { key: 'strengthProgression', label: 'Strength Progression' },
      { key: 'performanceVsPrevious', label: 'vs. Previous Best' },
      { key: 'volumeConsistency', label: 'Volume Consistency' }
    ];
    return defs
      .filter(({ key }) => Boolean(c[key]))
      .map(({ key, label }) => ({ key, label, ...c[key] }));
  }, [performanceScore]);
  const scoreConfidenceLabel =
    performanceScore?.score !== null && performanceScore?.confidence
      ? ` · ${performanceScore.confidence} confidence`
      : '';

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
      <Stack spacing="sm">
        <Grid cols={2} colsLg={4} gap="md">
          {/* 1. Scheduled Training Streak */}
          <StatCard
            label="Scheduled Training Streak"
            value={trainingStreak.currentStreak}
            unit={trainingStreak.currentStreak === 1 ? 'day' : 'days'}
            accent="zinc"
            sublabel="Lifetime protocol streak · Respects recovery days"
            trend={<span className={cn(TYPOGRAPHY.label, "text-zinc-400 font-bold tabular-nums")}>Best: {trainingStreak.longestStreak}d</span>}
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
          />

          {/* 4. Performance Score */}
          <StatCard
            label="Performance Score"
            value={performanceScore.score}
            sublabel={
              performanceScore.score !== null
                ? `${performanceScore.status} · Rolling 28D${scoreConfidenceLabel}`
                : typeof performanceScore.availableComponentsCount === 'number'
                ? `${performanceScore.availableComponentsCount}/5 components ready`
                : 'Building baseline'
            }
            isUnavailable={performanceScore.score === null}
            unavailableLabel="Building baseline"
            accent={
              performanceScore.score === null
                ? 'zinc'
                : performanceScore.status === 'Excellent' || performanceScore.status === 'Strong'
                ? 'emerald'
                : performanceScore.status === 'Good'
                ? 'amber'
                : 'red'
            }
          />
        </Grid>

        {scoreComponents.length > 0 && (
          <div className={cn("flex flex-col border", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
            <div className="flex items-center justify-between px-3 py-2 gap-2">
              <div className={cn(TYPOGRAPHY.label, "text-zinc-400 flex flex-wrap items-center gap-2")}>
                <span>Performance Score Provenance · Rolling 28D</span>
                {typeof performanceScore.availableComponentsCount === 'number' && (
                  <span className="tabular-nums text-zinc-300">
                    ({performanceScore.availableComponentsCount}/5 components · {Math.round((performanceScore.availableWeightSum || 0) * 100)}% base weight)
                  </span>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowScoreBreakdown((prev) => !prev)}
                icon={showScoreBreakdown ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                iconPosition="right"
              >
                {showScoreBreakdown ? 'Hide Score Details' : 'Score Details'}
              </Button>
            </div>
            {showScoreBreakdown && (
              <div className={cn("px-3 pb-3 pt-2 border-t space-y-2", BORDER.subtle)}>
                {performanceScore.score === null && performanceScore.unavailableReason && (
                  <p className={cn(TYPOGRAPHY.bodySecondary, "text-zinc-300")}>
                    {performanceScore.unavailableReason}
                  </p>
                )}
                <Grid cols={1} colsMd={2} colsLg={3} gap="xs">
                  {scoreComponents.map((comp) => (
                    <div
                      key={comp.key}
                      className={cn("p-2.5 border space-y-1", SURFACE.default, BORDER.subtle, RADIUS.badge)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={cn(TYPOGRAPHY.label, "text-zinc-200")}>{comp.label}</span>
                        <Badge
                          label={comp.available && comp.score !== null ? `${comp.score}/100` : 'Insufficient'}
                          color={comp.available ? 'emerald' : 'zinc'}
                          size="sm"
                          dot={false}
                        />
                      </div>
                      <p className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                        Weight: {Math.round((comp.baseWeight ?? comp.weight) * 100)}%
                        {comp.available ? ` (eff. ${Math.round(comp.weight * 100)}%)` : ''} · Samples:{' '}
                        {comp.sampleCount}/{comp.minimumSampleCount}
                      </p>
                      <p className={cn(TYPOGRAPHY.helperText)}>
                        {comp.windowDescription}
                        {comp.availabilityReason ? ` · ${comp.availabilityReason}` : ''}
                      </p>
                    </div>
                  ))}
                </Grid>
              </div>
            )}
          </div>
        )}
      </Stack>

      {/* 3. SECTION 2: PRIMARY ANALYTICAL FOCUS — STRENGTH PROGRESSION (1RM TREND) */}
      <div id="analytics-section-strength" data-analytics-section="strength">
        <DeferredViewSection minHeight={420}>
        <Section
          eyebrow="Strength & Long-Term Progress"
          eyebrowColor="indigo"
          title="Estimated 1RM Progression"
          description="Range-filtered Epley estimates for external-load movements only (excludes bodyweight and assisted lifts)."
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
        <Section
          eyebrow="Monday–Sunday Calendar Weeks"
          eyebrowColor="emerald"
          title="Weekly Training Trends"
          description="Weekly totals across the active window. Partial or in-progress boundary weeks are dimmed and excluded from week-over-week % deltas."
          padding="section"
          action={
            <SegmentedControl<WeeklyTrendMetric>
              options={[
                { value: 'volume', label: 'Volume' },
                { value: 'category', label: 'By Muscle' },
                { value: 'sets', label: 'Sets' },
                { value: 'sessions', label: 'Sessions' }
              ]}
              value={weeklyTrendMetric}
              onChange={(m) => {
                haptics.selection();
                setWeeklyTrendMetric(m);
              }}
              accent="emerald"
              size="sm"
            />
          }
        >
          <Stack spacing="lg">
            {weeklyChartRows.length > 0 ? (
              <div
                className="h-64 w-full"
                role="img"
                aria-label={`Weekly training trends bar chart by ${weeklyTrendMetric} across ${weeklyChartRows.length} calendar weeks`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={weeklyChartRows} margin={{ top: 10, right: 16, left: -4, bottom: 6 }}>
                    <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
                    <XAxis dataKey="label" {...CHART_AXIS_PROPS} interval="preserveStartEnd" minTickGap={20} />
                    <YAxis
                      {...CHART_AXIS_PROPS}
                      width={48}
                      tickFormatter={(v) =>
                        weeklyTrendMetric === 'volume' || weeklyTrendMetric === 'category'
                          ? `${Math.round(v / 1000)}k`
                          : `${Math.round(v)}`
                      }
                    />
                    <Tooltip
                      isAnimationActive={false}
                      animationDuration={0}
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const d = payload[0].payload;
                          return (
                            <ChartTooltip>
                              <p className="text-zinc-300 font-bold">
                                {d.weekStartDate} – {d.weekEndDate}
                              </p>
                              <p className={cn(TYPOGRAPHY.caption, d.status === 'complete' ? 'text-emerald-400' : 'text-amber-400')}>
                                {d.status === 'complete' ? 'Complete Mon–Sun week' : 'Partial / In-progress week'}
                              </p>
                              {weeklyTrendMetric === 'category' ? (
                                <div className="space-y-0.5 pt-1">
                                  {(d.categoryDistributionGroups || []).map((grp: any) => (
                                    <p key={grp.label} className={cn(TYPOGRAPHY.caption, "tabular-nums text-zinc-200")}>
                                      {grp.label}: {Math.round(grp.volume).toLocaleString()} kg
                                    </p>
                                  ))}
                                  <p className={cn(TYPOGRAPHY.caption, "text-emerald-400 font-bold tabular-nums")}>
                                    Total: {Math.round(d.volume).toLocaleString()} kg
                                  </p>
                                </div>
                              ) : (
                                <>
                                  <p className="text-emerald-400 font-bold text-sm tabular-nums">
                                    {weeklyTrendMetric === 'volume'
                                      ? `${Math.round(d.volume).toLocaleString()} kg`
                                      : weeklyTrendMetric === 'sets'
                                      ? `${d.completedSets} completed sets`
                                      : `${d.completedSessions} completed sessions`}
                                  </p>
                                  {d.status === 'complete' && d.volumeWoWPct !== null && weeklyTrendMetric === 'volume' && (
                                    <p className={cn(TYPOGRAPHY.caption, "tabular-nums")}>
                                      WoW vs prior complete week: {d.volumeWoWPct > 0 ? `+${d.volumeWoWPct}%` : `${d.volumeWoWPct}%`}
                                    </p>
                                  )}
                                </>
                              )}
                            </ChartTooltip>
                          );
                        }
                        return null;
                      }}
                    />
                    {weeklyTrendMetric === 'category' && weeklyCategorySeriesKeys.length > 0 ? (
                      weeklyCategorySeriesKeys.map((key, idx) => (
                        <Bar
                          key={key}
                          isAnimationActive={false}
                          dataKey={`cat_${key}`}
                          stackId="primaryCats"
                          fill={CATEGORY_STACK_COLORS[idx % CATEGORY_STACK_COLORS.length]}
                          name={key}
                        />
                      ))
                    ) : (
                      <Bar isAnimationActive={false} dataKey="chartValue" radius={[6, 6, 0, 0]}>
                        {weeklyChartRows.map((row) => (
                          <Cell
                            key={row.weekStartDate}
                            fill={CHART_THEME.emerald}
                            fillOpacity={row.status === 'complete' ? 1 : 0.35}
                          />
                        ))}
                      </Bar>
                    )}
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <EmptyState
                size="compact"
                title="No weekly trend data"
                description="Complete sessions to chart Monday–Sunday weekly training volume and workload."
              />
            )}

            {weeklyTrendMetric === 'category' && weeklyCategorySeriesKeys.length > 0 && (
              <div className={cn("flex flex-wrap items-center pt-1", GAP.xs)}>
                <span className={cn(TYPOGRAPHY.helperText)}>Primary muscle tonnage:</span>
                {weeklyCategorySeriesKeys.map((key, idx) => (
                  <Badge
                    key={key}
                    label={key}
                    colorOverride={CATEGORY_STACK_COLORS[idx % CATEGORY_STACK_COLORS.length]}
                    variant="subtle"
                    size="sm"
                  />
                ))}
              </div>
            )}

            {/* Equal-period comparison strip */}
            {aggregated.periodComparison ? (
              <div className={cn("p-3 border space-y-2", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                    Equal-Period Comparison ({aggregated.periodComparison.currentRange.start} → {aggregated.periodComparison.currentRange.end} vs {aggregated.periodComparison.previousRange.start} → {aggregated.periodComparison.previousRange.end})
                  </span>
                </div>
                <Grid cols={2} colsLg={4} gap="xs">
                  <div className={cn("p-2.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                    <span className={cn(TYPOGRAPHY.label, "block")}>External Tonnage</span>
                    <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                      {Math.round(aggregated.periodComparison.current.volume).toLocaleString()} kg
                    </span>
                    <span className={cn(TYPOGRAPHY.helperText)}>
                      Prior: {Math.round(aggregated.periodComparison.previous.volume).toLocaleString()} kg ({aggregated.periodComparison.volume.label})
                    </span>
                  </div>
                  <div className={cn("p-2.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                    <span className={cn(TYPOGRAPHY.label, "block")}>Completed Sets</span>
                    <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                      {aggregated.periodComparison.current.completedSets}
                    </span>
                    <span className={cn(TYPOGRAPHY.helperText)}>
                      Prior: {aggregated.periodComparison.previous.completedSets} ({aggregated.periodComparison.completedSets.label})
                    </span>
                  </div>
                  <div className={cn("p-2.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                    <span className={cn(TYPOGRAPHY.label, "block")}>Sessions / Active Days</span>
                    <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                      {aggregated.periodComparison.current.completedSessions} / {aggregated.periodComparison.current.activeDays}d
                    </span>
                    <span className={cn(TYPOGRAPHY.helperText)}>
                      Prior: {aggregated.periodComparison.previous.completedSessions} / {aggregated.periodComparison.previous.activeDays}d
                    </span>
                  </div>
                  <div className={cn("p-2.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                    <span className={cn(TYPOGRAPHY.label, "block")}>Attributed WSE</span>
                    <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                      {aggregated.periodComparison.current.muscleBalance.totalAttributedWSE}
                    </span>
                    <span className={cn(TYPOGRAPHY.helperText)}>
                      Prior: {aggregated.periodComparison.previous.muscleBalance.totalAttributedWSE} ({aggregated.periodComparison.muscleWSE.label})
                    </span>
                  </div>
                </Grid>
              </div>
            ) : (
              <p className={cn(TYPOGRAPHY.helperText)}>
                ALL time range shows cumulative history and has no preceding equal-length comparison window.
              </p>
            )}
          </Stack>
        </Section>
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

            {/* Optional User-Defined Weekly Primary-Set Targets (Phase D4) */}
            <div className={cn("p-3 border space-y-3", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>
                    Weekly Primary-Set Reference Targets
                  </span>
                  <span className={cn(TYPOGRAPHY.helperText)}>
                    Optional user-entered weekly min/max sets per primary category (evaluated against complete weeks).
                  </span>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    if (!showTargetEditor) handleOpenTargetCategory(editingTargetCategory);
                    setShowTargetEditor((prev) => !prev);
                  }}
                  icon={showTargetEditor ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  iconPosition="right"
                >
                  {showTargetEditor ? 'Close Targets' : `Set Targets${configuredTargetCount > 0 ? ` (${configuredTargetCount})` : ''}`}
                </Button>
              </div>

              {latestTargetEvaluations.length > 0 && (
                <Grid cols={1} colsSm={2} colsLg={3} gap="xs">
                  {latestTargetEvaluations.map((ev) => (
                    <div
                      key={`${ev.category}-${ev.weekStartDate}`}
                      className={cn("flex items-center justify-between px-2.5 py-2 border gap-2", SURFACE.default, BORDER.subtle, RADIUS.badge)}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-zinc-200">{ev.category}</p>
                        <p className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                          {ev.sets} sets (target {ev.target?.min}–{ev.target?.max})
                        </p>
                      </div>
                      <Badge
                        label={
                          ev.status === 'within'
                            ? 'Within'
                            : ev.status === 'below'
                            ? 'Below'
                            : ev.status === 'above'
                            ? 'Above'
                            : 'In Progress'
                        }
                        color={
                          ev.status === 'within'
                            ? 'emerald'
                            : ev.status === 'below'
                            ? 'amber'
                            : ev.status === 'above'
                            ? 'orange'
                            : 'zinc'
                        }
                        size="sm"
                        dot={false}
                      />
                    </div>
                  ))}
                </Grid>
              )}

              {showTargetEditor && (
                <div className={cn("pt-2 border-t space-y-3", BORDER.subtle)}>
                  <div className={cn("flex flex-wrap", GAP.xs)}>
                    {MUSCLE_CATEGORIES.filter((c) => c !== 'Uncategorized').map((cat) => (
                      <Button
                        key={cat}
                        size="sm"
                        variant={editingTargetCategory === cat ? 'primary' : 'secondary'}
                        onClick={() => handleOpenTargetCategory(cat)}
                      >
                        {cat}
                      </Button>
                    ))}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto_auto] gap-2 items-end">
                    <Input
                      type="number"
                      label={`${editingTargetCategory} Min Sets`}
                      placeholder="e.g. 8"
                      value={targetMinDraft}
                      onChange={(e) => setTargetMinDraft(e.target.value)}
                    />
                    <Input
                      type="number"
                      label={`${editingTargetCategory} Max Sets`}
                      placeholder="e.g. 16"
                      value={targetMaxDraft}
                      onChange={(e) => setTargetMaxDraft(e.target.value)}
                    />
                    <Button variant="primary" size="md" onClick={handleSaveTargetDraft}>
                      Save
                    </Button>
                    {weeklySetTargets[editingTargetCategory] && (
                      <Button variant="secondary" size="md" onClick={() => handleClearTarget(editingTargetCategory)}>
                        Clear
                      </Button>
                    )}
                  </div>
                  {targetDraftError && (
                    <p className={TYPOGRAPHY.errorText}>{targetDraftError}</p>
                  )}
                </div>
              )}
            </div>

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

      {/* 5A. MOVEMENT PATTERN BALANCE & WEEKLY WSE BREAKDOWN (Phase C6, C7, D3) */}
      <DeferredViewSection minHeight={300}>
        <Section
          eyebrow={`Biomechanical Patterns · ${muscleBalanceDateRange.label}`}
          eyebrowColor="zinc"
          title="Movement Pattern Balance"
          description="Distribution of completed sets across assigned movement patterns. Upper-body push/pull and horizontal/vertical splits omit lower-body, core, and rotation patterns."
          padding="section"
        >
          <Stack spacing="md">
            {movementPatternBalance && movementPatternBalance.totalEligibleSets > 0 ? (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Badge
                    label={`Pattern coverage: ${movementPatternBalance.coveragePercent ?? 0}% (${movementPatternBalance.classifiedSets}/${movementPatternBalance.totalEligibleSets} sets)`}
                    color={
                      movementPatternBalance.coveragePercent !== null && movementPatternBalance.coveragePercent >= 50
                        ? 'emerald'
                        : 'amber'
                    }
                    size="sm"
                    dot={false}
                  />
                  {latestComparableWeek && (
                    <span className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                      Latest week ({latestComparableWeek.label}): {latestComparableWeek.completedSets} raw sets vs {latestComparableWeek.totalWSE} attributed WSE ({latestComparableWeek.attributionCoverage.coveragePercent ?? 0}% WSE coverage)
                    </span>
                  )}
                </div>

                <Grid cols={2} colsMd={3} colsLg={4} gap="xs">
                  {movementPatternBalance.patterns.map((item) => (
                    <div
                      key={item.pattern}
                      className={cn("p-2.5 border flex items-center justify-between gap-2", SURFACE.recessed, BORDER.subtle, RADIUS.badge)}
                    >
                      <span className="text-xs font-medium text-zinc-200 truncate">{item.label}</span>
                      <span className={cn(TYPOGRAPHY.listValue)}>
                        {item.sets}
                        {item.shareOfClassifiedPct !== null ? ` (${item.shareOfClassifiedPct}%)` : ''}
                      </span>
                    </div>
                  ))}
                </Grid>

                {(movementPatternBalance.pushPullSummary.available || movementPatternBalance.horizontalVerticalSummary.available) && (
                  <Grid cols={1} colsSm={2} gap="xs">
                    {movementPatternBalance.pushPullSummary.available && (
                      <div className={cn("p-3 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                        <span className={cn(TYPOGRAPHY.label, "block")}>Upper-Body Push vs Pull</span>
                        <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                          Push {movementPatternBalance.pushPullSummary.pushSets} sets · Pull {movementPatternBalance.pushPullSummary.pullSets} sets
                        </span>
                        <span className={cn(TYPOGRAPHY.helperText)}>{movementPatternBalance.pushPullSummary.note}</span>
                      </div>
                    )}
                    {movementPatternBalance.horizontalVerticalSummary.available && (
                      <div className={cn("p-3 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                        <span className={cn(TYPOGRAPHY.label, "block")}>Upper-Body Horizontal vs Vertical</span>
                        <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                          Horizontal {movementPatternBalance.horizontalVerticalSummary.horizontalSets} sets · Vertical {movementPatternBalance.horizontalVerticalSummary.verticalSets} sets
                        </span>
                        <span className={cn(TYPOGRAPHY.helperText)}>{movementPatternBalance.horizontalVerticalSummary.note}</span>
                      </div>
                    )}
                  </Grid>
                )}
              </>
            ) : (
              <EmptyState
                size="compact"
                title="No movement pattern logs"
                description="Complete sets in this window to view movement-pattern balance and WSE comparisons."
              />
            )}
          </Stack>
        </Section>
      </DeferredViewSection>

      {/* 5B. SECTION 4B: MUSCLE BALANCE & RECOVERY ANALYTICS */}
      <DeferredViewSection minHeight={360}>
        <Section
          eyebrow={`Anatomical Balance · ${muscleBalanceDateRange.label} vs 14D Decay`}
          eyebrowColor="zinc"
          title="Muscle Balance & Recovery"
          padding="section"
        >
          <MuscleBalanceRecovery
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

          {/* Rep-Range Personal Bests (1-5, 6-10, 11-15, 16-20) (Phase D1) */}
          {repBandList.length > 0 && (
            <Stack spacing="sm" className={cn("pt-4 border-t", BORDER.subtle)}>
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

          {/* Bodyweight, Added-Load & Assistance Progression (Phase D2) */}
          {nonExternalList.length > 0 && (
            <Stack spacing="sm" className={cn("pt-4 border-t", BORDER.subtle)}>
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
                        {prog.totalSessions} {prog.totalSessions === 1 ? 'session' : 'sessions'} · {prog.totalCompletedSets} completed sets · Best: {prog.bestReps} reps
                        {prog.loadMode === 'added_load' && prog.bestAddedWeightKg !== null ? ` · +${prog.bestAddedWeightKg}kg added` : ''}
                        {prog.loadMode === 'assistance' && prog.lowestAssistanceKg !== null ? ` · ${prog.lowestAssistanceKg}kg min assist` : ''}
                      </p>
                    </div>
                    <span className={cn(TYPOGRAPHY.label, "text-emerald-400 shrink-0 tabular-nums")}>
                      {prog.summaryMetricLabel}
                    </span>
                  </div>
                ))}
              </Grid>
            </Stack>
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
      <Grid cols={1} colsLg={3} gap="lg">
        {/* Performance Insights as evidence-backed flat rows */}
        <Section
          eyebrow="Evidence-Backed Findings"
          eyebrowColor="zinc"
          title="Performance Insights"
          padding="section"
          className="lg:col-span-2"
        >
          <Stack spacing="sm">
            {evidenceFindings && evidenceFindings.length > 0 ? (
              <ul className={cn("border divide-y", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
                {evidenceFindings.map((finding) => (
                  <li
                    key={finding.id}
                    className={cn("flex flex-col p-3 space-y-1", BORDER.subtle)}
                  >
                    <div className="flex items-start gap-2">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 shrink-0" aria-hidden="true" />
                      <p className={cn(TYPOGRAPHY.body, "text-zinc-200 text-xs")}>
                        {finding.summary}
                      </p>
                    </div>
                    <p className={cn(TYPOGRAPHY.helperText, "pl-4 tabular-nums")}>
                      {finding.previousValue} → {finding.currentValue} ({finding.changeText}) · {finding.sampleCount} samples · {finding.confidence} confidence
                      {finding.coveragePercent !== null ? ` · ${finding.coveragePercent}% attribution coverage` : ''}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <ul className={cn("border divide-y", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
                {insightsList.map((sentence, idx) => (
                  <li
                    key={`insight-${idx}`}
                    className={cn("flex items-start p-3", GAP.sm)}
                  >
                    <span className="w-2 h-2 rounded-full bg-emerald-500 mt-1.5 shrink-0" aria-hidden="true" />
                    <p className={cn(TYPOGRAPHY.body, "text-zinc-300 text-xs")}>
                      {sentence}
                    </p>
                  </li>
                ))}
              </ul>
            )}

            {longitudinalAlerts && longitudinalAlerts.length > 0 && (
              <div className="space-y-1.5 pt-1">
                {longitudinalAlerts.map((alert) => (
                  <div
                    key={alert.id}
                    className={cn("p-2.5 border flex items-start justify-between gap-2", SURFACE.default, BORDER.subtle, RADIUS.badge)}
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-zinc-200">{alert.title}</p>
                      <p className={cn(TYPOGRAPHY.helperText)}>{alert.summary}</p>
                    </div>
                    <Badge
                      label={alert.severity === 'attention' ? 'Review' : 'Pattern'}
                      color={alert.severity === 'attention' ? 'amber' : 'zinc'}
                      size="sm"
                      dot={false}
                    />
                  </div>
                ))}
              </div>
            )}
          </Stack>
        </Section>

        {/* Session Type Distribution Pie Chart (Phase B6) */}
        <DeferredViewSection minHeight={260}>
          <Section
            eyebrow="Split Breakdown"
            eyebrowColor="zinc"
            title="Session Type Distribution"
            padding="section"
            className="flex flex-col justify-between"
          >
            {workoutPieData.length > 0 ? (
              <div
                className="h-48 w-full relative my-auto"
                role="img"
                aria-label={`Session type distribution pie chart across ${workoutPieData.length} workout types`}
              >
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      isAnimationActive={false}
                      data={workoutPieData}
                      cx="50%"
                      cy="50%"
                      innerRadius={45}
                      outerRadius={70}
                      paddingAngle={4}
                      dataKey="value"
                    >
                      {workoutPieData.map((entry, idx) => (
                        <Cell
                          key={`cell-${entry.type || idx}`}
                          fill={entry.color}
                          stroke={CHART_THEME.background}
                          strokeWidth={2}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      isAnimationActive={false}
                      animationDuration={0}
                      content={({ active, payload }) => {
                        if (active && payload && payload.length) {
                          const d = payload[0].payload;
                          return (
                            <ChartTooltip>
                              <span style={{ color: d.color }}>{d.name}: </span>
                              <strong className="text-white">{d.value} {d.value === 1 ? 'session' : 'sessions'}</strong>
                            </ChartTooltip>
                          );
                        }
                        return null;
                      }}
                    />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="h-48 flex items-center justify-center">
                <EmptyState size="compact" title="No session data in range" className="w-full" />
              </div>
            )}

            {/* Compact Session Type Legend (Top 5) */}
            <div className="space-y-2 pt-3 border-t border-zinc-800/50">
              <div className={cn("flex flex-wrap", GAP.sm)}>
                {workoutPieData.slice(0, 5).map((p, idx) => (
                  <Badge
                    key={`badge-${p.type || idx}`}
                    label={`${p.name} (${p.value})`}
                    colorOverride={p.color}
                    variant="subtle"
                    size="sm"
                  />
                ))}
              </div>
              {unresolvedWorkoutCount > 0 && (
                <p className={cn(TYPOGRAPHY.helperText)}>
                  Unresolved sessions reference deleted or unmapped routine IDs and remain distinct from explicit Custom routines.
                </p>
              )}
            </div>
          </Section>
        </DeferredViewSection>
      </Grid>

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
            />
            <StatCard
              label="Average Training Gap"
              value={aggregated.totalLogsCount < 2 ? '—' : aggregated.avgGapDays}
              unit={aggregated.totalLogsCount < 2 ? undefined : 'days'}
              isUnavailable={aggregated.totalLogsCount < 2}
              unavailableLabel="Need 2+ sessions"
              accent="zinc"
              sublabel={aggregated.totalLogsCount < 2 ? 'Need 2+ sessions' : 'Lifetime spacing between sessions'}
            />
            <StatCard
              label="Active Days in Window"
              value={aggregated.activeDaysCount}
              unit="days"
              accent="zinc"
              sublabel={`Selected range (${timeRange.toUpperCase()})`}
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
