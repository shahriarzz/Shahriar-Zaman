import React, { useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip
} from 'recharts';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { MuscleMetric } from '../../hooks/useAnalyticsData';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import {
  Section,
  SegmentedControl,
  EmptyState,
  Button,
  Stack,
  ChartTooltip,
  SURFACE,
  BORDER,
  RADIUS,
  GAP,
  TYPOGRAPHY,
  CHART_THEME,
  CHART_GRID_PROPS,
  CHART_AXIS_PROPS
} from '../ui';

export interface MuscleGroupTargetingSectionProps {
  timeRangeLabel: string;
  muscleMetric: MuscleMetric;
  onChangeMuscleMetric: (metric: MuscleMetric) => void;
  muscleChartData: Array<{ category: string; value: number; formattedVal: string }>;
  mostFrequentExercises: Array<{ name: string; count: number; volume: number }>;
}

export const MuscleGroupTargetingSection: React.FC<MuscleGroupTargetingSectionProps> = ({
  timeRangeLabel,
  muscleMetric,
  onChangeMuscleMetric,
  muscleChartData,
  mostFrequentExercises
}) => {
  const [showAllExercises, setShowAllExercises] = useState<boolean>(false);
  const visibleExercises = showAllExercises
    ? mostFrequentExercises
    : mostFrequentExercises.slice(0, 3);

  return (
    <>
      <div className={cn("pt-2 border-t", BORDER.subtle)}>
        <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>02 · Training Distribution & Anatomical Load</p>
      </div>
      <Section
        eyebrow={`Primary Muscle Group · ${timeRangeLabel}`}
        eyebrowColor="zinc"
        title="Muscle Group Targeting"
        description="Primary exercise totals across completed sets (Volume: external tonnage; Sets & Freq: all load modes)."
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
              onChangeMuscleMetric(m);
            }}
            accent="emerald"
            size="sm"
          />
        }
      >
        <Stack spacing="lg">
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
              {mostFrequentExercises.length > 3 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowAllExercises((prev) => !prev)}
                  aria-expanded={showAllExercises}
                  icon={showAllExercises ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  iconPosition="right"
                >
                  {showAllExercises ? 'Show Top 3' : `View All (${mostFrequentExercises.length})`}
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
    </>
  );
};
