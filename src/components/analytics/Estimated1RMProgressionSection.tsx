import React, { useMemo, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import { TrendingUp, ChevronDown, ChevronUp } from 'lucide-react';
import { UnitSystem } from '../../types/fitness';
import { ExerciseProgressionComparisonItem } from '../../utils/trainingIntelligence';
import { convertWeightForDisplay, formatWeight, getWeightUnitLabel } from '../../utils/unitConversion';
import { TimeRange } from '../../hooks/useAnalyticsData';
import { haptics } from '../../utils/haptics';
import { cn, prefersReducedMotion } from '../../lib/utils';
import {
  Section,
  EmptyState,
  Badge,
  Button,
  Stack,
  Grid,
  ChartTooltip,
  SURFACE,
  BORDER,
  RADIUS,
  GAP,
  TYPOGRAPHY,
  CHART_THEME,
  CHART_GRID_PROPS,
  CHART_AXIS_PROPS,
  CHART_TOOLTIP_CURSOR,
  SEMANTIC_PALETTE,
  CONTROL_HEIGHT
} from '../ui';

const E1RM_CHART_MARGIN = { top: 12, right: 16, left: -4, bottom: 8 };
const E1RM_Y_DOMAIN: [string, string] = ['dataMin - 5', 'dataMax + 5'];
const E1RM_AREA_DOT = { fill: CHART_THEME.indigo, r: 4, stroke: CHART_THEME.background, strokeWidth: 2 };
const E1RM_AREA_ACTIVE_DOT = { r: 6, fill: CHART_THEME.orange, stroke: CHART_THEME.text, strokeWidth: 2 };
const CHART_ANIMATION_DURATION_MS = 360;

export interface E1RMTrendPoint {
  date: string;
  displayDate: string;
  epley1RM: number;
  setDetail: string;
}

interface E1RMChartDatum extends E1RMTrendPoint {
  displayE1RM: number;
}

interface E1RMAreaChartProps {
  chartTrend: E1RMChartDatum[];
  active1RMExerciseName: string;
  unitLabel: string;
  seriesKey: string;
  shouldReduceMotion: boolean;
}

const E1RMAreaChart: React.FC<E1RMAreaChartProps> = React.memo(({
  chartTrend,
  active1RMExerciseName,
  unitLabel,
  seriesKey,
  shouldReduceMotion,
}) => (
  <div
    className="h-64 sm:h-72 w-full"
    role="img"
    aria-label={`Estimated 1RM progression chart for ${active1RMExerciseName} across ${chartTrend.length} sessions`}
  >
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={chartTrend} margin={E1RM_CHART_MARGIN}>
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
          tickFormatter={(v) => `${Math.round(v)}${unitLabel}`}
          domain={E1RM_Y_DOMAIN}
        />
        <Tooltip
          cursor={CHART_TOOLTIP_CURSOR}
          isAnimationActive={false}
          animationDuration={0}
          content={({ active, payload }) => {
            if (active && payload && payload.length) {
              const data = payload[0].payload;
              return (
                <ChartTooltip>
                  <p className="text-zinc-400 font-bold">{data.date}</p>
                  <p className="text-indigo-400 font-black text-sm tabular-nums">
                    Est. 1RM (e1RM): {data.displayE1RM} {unitLabel}
                  </p>
                  <p className={cn(TYPOGRAPHY.caption)}>Best Set: {data.setDetail}</p>
                </ChartTooltip>
              );
            }
            return null;
          }}
        />
        <Area
          key={seriesKey}
          isAnimationActive={shouldReduceMotion ? false : 'auto'}
          animationDuration={CHART_ANIMATION_DURATION_MS}
          animationEasing="ease-out"
          type="monotone"
          dataKey="displayE1RM"
          stroke={CHART_THEME.indigo}
          strokeWidth={2.5}
          fill={CHART_THEME.indigo}
          fillOpacity={0.08}
          dot={E1RM_AREA_DOT}
          activeDot={E1RM_AREA_ACTIVE_DOT}
        />
      </AreaChart>
    </ResponsiveContainer>
  </div>
));

E1RMAreaChart.displayName = 'E1RMAreaChart';

export interface Estimated1RMProgressionSectionProps {
  timeRange: TimeRange;
  unitSystem?: UnitSystem;
  liftSelectorOptions: Array<{ id: string; name: string }>;
  active1RMExerciseId: string | null;
  active1RMExerciseName: string;
  onSelect1RMExercise: (id: string) => void;
  active1RMTrend: E1RMTrendPoint[];
  exerciseProgressions?: ExerciseProgressionComparisonItem[];
}

export const Estimated1RMProgressionSection: React.FC<Estimated1RMProgressionSectionProps> = ({
  timeRange,
  unitSystem = 'metric' as UnitSystem,
  liftSelectorOptions,
  active1RMExerciseId,
  active1RMExerciseName,
  onSelect1RMExercise,
  active1RMTrend,
  exerciseProgressions = []
}) => {
  const [showPriorComparisons, setShowPriorComparisons] = useState<boolean>(false);
  const [showAllPriorComparisons, setShowAllPriorComparisons] = useState<boolean>(false);
  const motionReduced = useReducedMotion();
  const shouldReduceMotion = motionReduced ?? prefersReducedMotion();
  const unitLabel = getWeightUnitLabel(unitSystem);

  const chartTrend = useMemo(
    () =>
      active1RMTrend.map((pt) => ({
        ...pt,
        displayE1RM: Math.round(convertWeightForDisplay(pt.epley1RM, unitSystem) * 10) / 10
      })),
    [active1RMTrend, unitSystem]
  );

  const seriesKey = useMemo(() => {
    const first = chartTrend[0];
    const last = chartTrend[chartTrend.length - 1];
    return `${timeRange}|${active1RMExerciseId ?? ''}|${unitSystem}|${chartTrend.length}|${first?.date ?? ''}:${first?.displayE1RM ?? ''}|${last?.date ?? ''}:${last?.displayE1RM ?? ''}`;
  }, [timeRange, active1RMExerciseId, unitSystem, chartTrend]);

  const visibleComparisons = showAllPriorComparisons
    ? exerciseProgressions
    : exerciseProgressions.slice(0, 6);

  return (
    <Section
      eyebrow="Strength & Long-Term Progress"
      eyebrowColor="indigo"
      title="Estimated 1RM Progression"
      description="Set-based estimate (Epley formula: weight × (1 + reps / 30), capped at 30 reps), not a tested max · External-load sets only · Exercise-specific e1RM values are not directly comparable across lifts."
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
                    onSelect1RMExercise(ex.id);
                  }}
                  className={cn(
                    CONTROL_HEIGHT.touchTarget,
                    "sm:min-h-[32px] sm:min-w-0 whitespace-nowrap shrink-0",
                    active1RMExerciseId === ex.id && SEMANTIC_PALETTE.indigo.compound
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
        {chartTrend.length > 0 ? (
          <E1RMAreaChart
            chartTrend={chartTrend}
            active1RMExerciseName={active1RMExerciseName}
            unitLabel={unitLabel}
            seriesKey={seriesKey}
            shouldReduceMotion={shouldReduceMotion}
          />
        ) : (
          <EmptyState
            icon={TrendingUp}
            title="No lift progression data"
            description="No completed sets recorded for this movement in the selected range."
          />
        )}

        {/* Exercise-level e1RM comparison against equal prior window (collapsed by default) */}
        {exerciseProgressions.length > 0 && (
          <div className={cn("p-3 border space-y-2", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>
                  Prior Equal Window Comparisons ({timeRange.toUpperCase()})
                </span>
                {!showPriorComparisons && (
                  <p className={cn(TYPOGRAPHY.helperText, "tabular-nums mt-0.5")}>
                    {exerciseProgressions.length} {exerciseProgressions.length === 1 ? 'exercise' : 'exercises'} with matched prior-window e1RM · ±2% maintaining band
                  </p>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  haptics.selection();
                  setShowPriorComparisons((prev) => !prev);
                }}
                aria-expanded={showPriorComparisons}
                icon={showPriorComparisons ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                iconPosition="right"
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
              >
                {showPriorComparisons ? 'Hide Comparisons' : `Show Comparisons (${exerciseProgressions.length})`}
              </Button>
            </div>
            {showPriorComparisons && (
              <Stack spacing="xs">
                <Grid cols={1} colsMd={2} gap="xs">
                  {visibleComparisons.map((item) => (
                    <div
                      key={item.exerciseDefinitionId}
                      className={cn("flex items-center justify-between px-3 py-2 border gap-2", SURFACE.default, BORDER.subtle, RADIUS.badge)}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-zinc-200 truncate">{item.exerciseName}</p>
                        <p className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                          e1RM: {formatWeight(item.previousBestE1RM, unitSystem, { includeUnit: true })} → {formatWeight(item.currentBestE1RM, unitSystem, { includeUnit: true })} ({item.previousSamples}+{item.currentSamples} sessions)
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
                {exerciseProgressions.length > 6 && (
                  <div className="flex justify-center pt-1">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        haptics.selection();
                        setShowAllPriorComparisons((prev) => !prev);
                      }}
                      aria-expanded={showAllPriorComparisons}
                      icon={showAllPriorComparisons ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                      iconPosition="right"
                      className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                    >
                      {showAllPriorComparisons ? 'Show Top 6' : `View All (${exerciseProgressions.length})`}
                    </Button>
                  </div>
                )}
              </Stack>
            )}
          </div>
        )}
      </Stack>
    </Section>
  );
};
