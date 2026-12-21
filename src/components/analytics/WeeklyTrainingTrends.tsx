import React, { useMemo, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell
} from 'recharts';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { UnitSystem } from '../../types/fitness';
import {
  PeriodComparisonSummary,
  WeeklyAnalyticsTrendsResult
} from '../../utils/fitnessDerivedSelectors';
import { convertWeightForDisplay, getWeightUnitLabel } from '../../utils/unitConversion';
import { WeeklyTrendMetric } from '../../types/tabViewState';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import {
  Section,
  SegmentedControl,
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
  CONTROL_HEIGHT
} from '../ui';

const CATEGORY_STACK_COLORS = [
  CHART_THEME.emerald,
  CHART_THEME.indigo,
  CHART_THEME.orange,
  CHART_THEME.amber,
  CHART_THEME.zinc
] as const;

export interface WeeklyTrainingTrendsProps {
  unitSystem?: UnitSystem;
  weeklyTrends?: WeeklyAnalyticsTrendsResult | null;
  weeklyTrendMetric: WeeklyTrendMetric;
  onChangeWeeklyTrendMetric: (metric: WeeklyTrendMetric) => void;
  periodComparison?: PeriodComparisonSummary | null;
}

export const WeeklyTrainingTrends: React.FC<WeeklyTrainingTrendsProps> = ({
  unitSystem = 'metric' as UnitSystem,
  weeklyTrends,
  weeklyTrendMetric,
  onChangeWeeklyTrendMetric,
  periodComparison
}) => {
  const [showPeriodComparison, setShowPeriodComparison] = useState<boolean>(false);
  const unitLabel = getWeightUnitLabel(unitSystem);

  const weeklyWeeks = weeklyTrends?.weeks ?? [];

  const { topCategoryKeys, weeklyCategorySeriesKeys } = useMemo(() => {
    if (weeklyWeeks.length === 0) {
      return { topCategoryKeys: [] as string[], weeklyCategorySeriesKeys: [] as string[] };
    }
    const totals = new Map<string, number>();
    weeklyWeeks.forEach((week) => {
      const volMap = week.volumeByCategory;
      if (volMap && Object.keys(volMap).length > 0) {
        Object.entries(volMap).forEach(([cat, vol]) => {
          if (typeof vol === 'number' && vol > 0) {
            totals.set(cat, (totals.get(cat) || 0) + vol);
          }
        });
      } else {
        (week.categoryDistributionGroups || []).forEach((grp) => {
          if (grp.volume > 0 && grp.label !== 'Other') {
            totals.set(grp.label, (totals.get(grp.label) || 0) + grp.volume);
          }
        });
      }
    });
    const ordered = Array.from(totals.entries())
      .filter(([, v]) => v > 0)
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([name]) => name);

    const topFour = ordered.slice(0, 4);
    const hasOther = ordered.length > 4;
    return {
      topCategoryKeys: topFour,
      weeklyCategorySeriesKeys: hasOther ? [...topFour, 'Other'] : topFour
    };
  }, [weeklyWeeks]);

  const weeklyChartRows = useMemo(() => {
    const topSet = new Set(topCategoryKeys);
    const includesOther = weeklyCategorySeriesKeys.includes('Other');

    return weeklyWeeks.map((week) => {
      const displayWeekVol = convertWeightForDisplay(week.volume, unitSystem);
      const row: Record<string, any> = {
        ...week,
        displayVolume: displayWeekVol,
        chartValue:
          weeklyTrendMetric === 'sets'
            ? week.completedSets
            : weeklyTrendMetric === 'sessions'
            ? week.completedSessions
            : displayWeekVol
      };

      const volMap = week.volumeByCategory;
      const breakdownEntries: Array<{ label: string; volume: number }> = [];

      if (volMap && Object.keys(volMap).length > 0) {
        topCategoryKeys.forEach((key) => {
          const val = convertWeightForDisplay(Number((volMap as Record<string, number>)[key] || 0), unitSystem);
          row[`cat_${key}`] = Math.round(val * 100) / 100;
        });

        let otherSum = 0;
        Object.entries(volMap).forEach(([cat, rawVol]) => {
          const vol = convertWeightForDisplay(Number(rawVol || 0), unitSystem);
          if (vol > 0) {
            breakdownEntries.push({ label: cat, volume: Math.round(vol * 100) / 100 });
            if (!topSet.has(cat)) {
              otherSum += vol;
            }
          }
        });

        if (includesOther) {
          row.cat_Other = Math.round(otherSum * 100) / 100;
        }
        breakdownEntries.sort((a, b) => b.volume - a.volume || a.label.localeCompare(b.label));
      } else {
        let otherSum = 0;
        (week.categoryDistributionGroups || []).forEach((grp) => {
          const displayGrpVol = convertWeightForDisplay(grp.volume, unitSystem);
          if (displayGrpVol > 0) {
            breakdownEntries.push({ label: grp.label, volume: displayGrpVol });
            if (topSet.has(grp.label)) {
              row[`cat_${grp.label}`] = displayGrpVol;
            } else {
              otherSum += displayGrpVol;
            }
          }
        });
        topCategoryKeys.forEach((key) => {
          if (row[`cat_${key}`] === undefined) row[`cat_${key}`] = 0;
        });
        if (includesOther) {
          row.cat_Other = Math.round(otherSum * 100) / 100;
        }
      }

      row.categoryBreakdown = breakdownEntries;
      return row;
    });
  }, [weeklyWeeks, weeklyTrendMetric, topCategoryKeys, weeklyCategorySeriesKeys, unitSystem]);

  return (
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
            { value: 'category', label: 'By Muscle Vol.' },
            { value: 'sets', label: 'Sets' },
            { value: 'sessions', label: 'Sessions' }
          ]}
          value={weeklyTrendMetric}
          onChange={(m) => {
            haptics.selection();
            onChangeWeeklyTrendMetric(m);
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
                  tickFormatter={(v) => {
                    const num = Number(v) || 0;
                    if (weeklyTrendMetric === 'volume' || weeklyTrendMetric === 'category') {
                      if (num === 0) return '0';
                      if (num < 1000) return `${Math.round(num)}${unitLabel}`;
                      return `${(num / 1000).toFixed(1).replace(/\.0$/, '')}k`;
                    }
                    return `${Math.round(num)}`;
                  }}
                />
                <Tooltip
                  cursor={CHART_TOOLTIP_CURSOR}
                  isAnimationActive={false}
                  animationDuration={0}
                  content={({ active, payload }) => {
                    if (active && payload && payload.length) {
                      const d = payload[0].payload;
                      const breakdown = (d.categoryBreakdown && d.categoryBreakdown.length > 0)
                        ? d.categoryBreakdown
                        : (d.categoryDistributionGroups || []);
                      const totalVolDisplay = d.displayVolume ?? convertWeightForDisplay(d.volume, unitSystem);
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
                              {breakdown.map((grp: any) => (
                                <p key={grp.label} className={cn(TYPOGRAPHY.caption, "tabular-nums text-zinc-200")}>
                                  {grp.label}: {Math.round(grp.volume).toLocaleString()} {unitLabel}
                                </p>
                              ))}
                              <p className={cn(TYPOGRAPHY.caption, "text-emerald-400 font-bold tabular-nums")}>
                                Total: {Math.round(totalVolDisplay).toLocaleString()} {unitLabel}
                              </p>
                            </div>
                          ) : (
                            <>
                              <p className="text-emerald-400 font-bold text-sm tabular-nums">
                                {weeklyTrendMetric === 'volume'
                                  ? `${Math.round(totalVolDisplay).toLocaleString()} ${unitLabel}`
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

        {/* Secondary Period Comparison Breakdown behind progressive disclosure */}
        {periodComparison ? (
          <div className={cn("p-3 border space-y-2", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>
                  Equal-Period Comparison ({periodComparison.currentRange.start} → {periodComparison.currentRange.end} vs {periodComparison.previousRange.start} → {periodComparison.previousRange.end})
                </span>
                {!showPeriodComparison && (
                  <p className={cn(TYPOGRAPHY.helperText, "tabular-nums mt-0.5")}>
                    {Math.round(convertWeightForDisplay(periodComparison.current.volume, unitSystem)).toLocaleString()} {unitLabel} ({periodComparison.volume.label}) ·{' '}
                    {periodComparison.current.completedSets} sets · {periodComparison.current.completedSessions} sessions
                  </p>
                )}
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  haptics.selection();
                  setShowPeriodComparison((prev) => !prev);
                }}
                aria-expanded={showPeriodComparison}
                icon={showPeriodComparison ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                iconPosition="right"
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
              >
                {showPeriodComparison ? 'Hide Comparison' : 'Period Breakdown'}
              </Button>
            </div>
            {showPeriodComparison && (
              <Grid cols={2} colsLg={4} gap="xs">
                <div className={cn("p-2.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                  <span className={cn(TYPOGRAPHY.label, "block")}>External Tonnage</span>
                  <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                    {Math.round(convertWeightForDisplay(periodComparison.current.volume, unitSystem)).toLocaleString()} {unitLabel}
                  </span>
                  <span className={cn(TYPOGRAPHY.helperText)}>
                    Prior: {Math.round(convertWeightForDisplay(periodComparison.previous.volume, unitSystem)).toLocaleString()} {unitLabel} ({periodComparison.volume.label})
                  </span>
                </div>
                <div className={cn("p-2.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                  <span className={cn(TYPOGRAPHY.label, "block")}>Completed Sets (incl. warm-ups)</span>
                  <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                    {periodComparison.current.completedSets}
                  </span>
                  <span className={cn(TYPOGRAPHY.helperText)}>
                    Prior: {periodComparison.previous.completedSets} ({periodComparison.completedSets.label})
                  </span>
                </div>
                <div className={cn("p-2.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                  <span className={cn(TYPOGRAPHY.label, "block")}>Sessions / Active Days</span>
                  <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                    {periodComparison.current.completedSessions} / {periodComparison.current.activeDays}d
                  </span>
                  <span className={cn(TYPOGRAPHY.helperText)}>
                    Prior: {periodComparison.previous.completedSessions} / {periodComparison.previous.activeDays}d
                  </span>
                </div>
                <div className={cn("p-2.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                  <span className={cn(TYPOGRAPHY.label, "block")}>Attributed WSE</span>
                  <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                    {periodComparison.current.muscleBalance.totalAttributedWSE}
                  </span>
                  <span className={cn(TYPOGRAPHY.helperText)}>
                    Prior: {periodComparison.previous.muscleBalance.totalAttributedWSE} ({periodComparison.muscleWSE.label})
                  </span>
                </div>
              </Grid>
            )}
          </div>
        ) : (
          <p className={cn(TYPOGRAPHY.helperText)}>
            ALL time range shows cumulative history and has no preceding equal-length comparison window.
          </p>
        )}
      </Stack>
    </Section>
  );
};
