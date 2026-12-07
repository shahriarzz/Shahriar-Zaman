import React, { useState } from 'react';
import { ResponsiveContainer, PieChart, Pie, Cell, Tooltip } from 'recharts';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { UnifiedPerformanceInsight } from '../../utils/trainingIntelligence';
import { WORKOUT_COLORS } from '../../utils/fitnessHelpers';
import { WorkoutType } from '../../types/fitness';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import {
  Section,
  Badge,
  Button,
  EmptyState,
  Stack,
  Grid,
  ChartTooltip,
  SURFACE,
  BORDER,
  RADIUS,
  GAP,
  TYPOGRAPHY,
  CHART_THEME,
  SEMANTIC_PALETTE,
  CONTROL_HEIGHT
} from '../ui';

export interface WorkoutPieSlice {
  name: string;
  type: string;
  value: number;
  color: string;
}

export interface PerformanceInsightsProps {
  unifiedInsights: UnifiedPerformanceInsight[];
  workoutPieData: WorkoutPieSlice[];
  unresolvedWorkoutCount: number;
}

export const PerformanceInsights: React.FC<PerformanceInsightsProps> = ({
  unifiedInsights,
  workoutPieData,
  unresolvedWorkoutCount
}) => {
  const [showAllInsights, setShowAllInsights] = useState<boolean>(false);
  const visibleInsights = showAllInsights ? unifiedInsights : unifiedInsights.slice(0, 3);

  return (
    <Grid cols={1} colsLg={3} gap="lg">
      {/* Performance Insights as one unified deduplicated, priority-sorted list */}
      <Section
        eyebrow="Evidence-Backed Findings"
        eyebrowColor="zinc"
        title="Performance Insights"
        padding="section"
        className="lg:col-span-2"
        action={
          unifiedInsights.length > 3 ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                haptics.selection();
                setShowAllInsights((prev) => !prev);
              }}
              aria-expanded={showAllInsights}
              icon={showAllInsights ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              iconPosition="right"
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
            >
              {showAllInsights ? 'Show Top 3' : `View All (${unifiedInsights.length})`}
            </Button>
          ) : undefined
        }
      >
        <Stack spacing="sm">
          <ul className={cn("border divide-y", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
            {visibleInsights.map((item) => (
              <li
                key={item.id}
                className={cn("flex items-start justify-between p-3 gap-3", BORDER.subtle)}
              >
                <div className="min-w-0 space-y-1 flex-1">
                  <div className="flex items-start gap-2">
                    <span
                      className={cn(
                        "w-2 h-2 rounded-full mt-1.5 shrink-0",
                        (item.badgeColor && SEMANTIC_PALETTE[item.badgeColor]?.bg) || SEMANTIC_PALETTE.zinc.bg
                      )}
                      aria-hidden="true"
                    />
                    <div className="min-w-0">
                      {item.title && (
                        <p className="text-xs font-bold text-zinc-200">{item.title}</p>
                      )}
                      <p className={cn(TYPOGRAPHY.body, "text-zinc-200 text-xs")}>
                        {item.summary}
                      </p>
                    </div>
                  </div>
                  {item.metaLine && (
                    <p className={cn(TYPOGRAPHY.helperText, "pl-4 tabular-nums")}>
                      {item.metaLine}
                    </p>
                  )}
                </div>
                {item.badgeLabel && (
                  <Badge
                    label={item.badgeLabel}
                    color={item.badgeColor}
                    size="sm"
                    dot={false}
                    className="shrink-0"
                  />
                )}
              </li>
            ))}
          </ul>
        </Stack>
      </Section>

      {/* Session Type Distribution Pie Chart */}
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

        {/* Full Session Type Legend matching all plotted categories */}
        <div className="space-y-2 pt-3 border-t border-zinc-800/50">
          <div className={cn("flex flex-wrap", GAP.sm)}>
            {workoutPieData.map((p, idx) => {
              const isKnownWorkoutType = p.type in WORKOUT_COLORS;
              return (
                <Badge
                  key={`badge-${p.type || idx}`}
                  label={`${p.name} (${p.value})`}
                  color={isKnownWorkoutType ? (p.type as WorkoutType) : 'zinc'}
                  variant="subtle"
                  size="sm"
                />
              );
            })}
          </div>
          {unresolvedWorkoutCount > 0 && (
            <p className={cn(TYPOGRAPHY.helperText)}>
              Unresolved sessions reference deleted or unmapped routine IDs and remain distinct from explicit Custom routines.
            </p>
          )}
        </div>
      </Section>
    </Grid>
  );
};
