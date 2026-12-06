import React, { useId, useState } from 'react';
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import { TrendingUp, Trophy, ChevronDown, ChevronUp } from 'lucide-react';
import { ExerciseProgressionComparisonItem } from '../../utils/trainingIntelligence';
import { formatCompactWeight } from '../../utils/fitnessHelpers';
import { TimeRange } from '../../hooks/useAnalyticsData';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import {
  Section,
  StatCard,
  AchievementCard,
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
  SEMANTIC_PALETTE
} from '../ui';

export interface E1RMTrendPoint {
  date: string;
  displayDate: string;
  epley1RM: number;
  setDetail: string;
}

export interface Estimated1RMProgressionSectionProps {
  timeRange: TimeRange;
  liftSelectorOptions: Array<{ id: string; name: string }>;
  active1RMExerciseId: string | null;
  active1RMExerciseName: string;
  onSelect1RMExercise: (id: string) => void;
  active1RMTrend: E1RMTrendPoint[];
  exerciseProgressions?: ExerciseProgressionComparisonItem[];
  avgDuration: number;
  biggestWeek: { weekStr: string; volume: number };
}

export const Estimated1RMProgressionSection: React.FC<Estimated1RMProgressionSectionProps> = ({
  timeRange,
  liftSelectorOptions,
  active1RMExerciseId,
  active1RMExerciseName,
  onSelect1RMExercise,
  active1RMTrend,
  exerciseProgressions = [],
  avgDuration,
  biggestWeek
}) => {
  const [showPriorComparisons, setShowPriorComparisons] = useState<boolean>(false);
  const rawE1rmGradientId = useId();
  const e1rmGradientId = `e1rmAreaFill-${rawE1rmGradientId.replace(/[^a-zA-Z0-9_-]/g, '')}`;

  return (
    <div id="analytics-section-strength" data-analytics-section="strength">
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
          {active1RMTrend.length > 0 ? (
            <div
              className="h-64 sm:h-72 w-full"
              role="img"
              aria-label={`Estimated 1RM progression chart for ${active1RMExerciseName} across ${active1RMTrend.length} sessions`}
            >
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={active1RMTrend} margin={{ top: 12, right: 16, left: -4, bottom: 8 }}>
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
                              Est. 1RM (e1RM): {data.epley1RM} kg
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
                >
                  {showPriorComparisons ? 'Hide Comparisons' : `Show Comparisons (${exerciseProgressions.length})`}
                </Button>
              </div>
              {showPriorComparisons && (
                <Grid cols={1} colsMd={2} gap="xs">
                  {exerciseProgressions.slice(0, 6).map((item) => (
                    <div
                      key={item.exerciseDefinitionId}
                      className={cn("flex items-center justify-between px-3 py-2 border gap-2", SURFACE.default, BORDER.subtle, RADIUS.badge)}
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-zinc-200 truncate">{item.exerciseName}</p>
                        <p className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                          e1RM: {item.previousBestE1RM}kg → {item.currentBestE1RM}kg ({item.previousSamples}+{item.currentSamples} sessions)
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
              )}
            </div>
          )}

          {/* Summary metrics beneath chart */}
          <Grid cols={2} gap="md">
            <StatCard
              label="Average Session Length"
              value={avgDuration}
              unit="min"
              isUnavailable={avgDuration <= 0}
              accent="zinc"
              sublabel={avgDuration > 0 ? 'Measured duration' : 'No duration recorded'}
            />

            <AchievementCard
              title="Biggest Week Ever"
              value={biggestWeek.volume > 0 ? `${formatCompactWeight(biggestWeek.volume)} kg` : '0 kg'}
              subtitle={biggestWeek.weekStr}
              icon={<Trophy size={18} />}
            />
          </Grid>
        </Stack>
      </Section>
    </div>
  );
};
