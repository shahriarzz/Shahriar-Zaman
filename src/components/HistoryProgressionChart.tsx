import React, { useMemo } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { ChartTooltip, CHART_THEME, CHART_GRID_PROPS, CHART_AXIS_PROPS, CHART_TOOLTIP_CURSOR, TYPOGRAPHY } from './ui';
import { ExerciseChartPoint, HistoryMetricConfig } from '../utils/historySelectors';
import { cn } from '../lib/utils';

export interface HistoryProgressionChartProps {
  exerciseName: string;
  points: ExerciseChartPoint[];
  metricConfig: HistoryMetricConfig;
}

function formatMetricValue(value: number, unit: 'kg' | 'lbs' | 'reps'): string {
  const rounded = unit === 'reps' ? Math.round(value) : Math.round(value * 10) / 10;
  return unit === 'reps' ? `${rounded} reps` : `${rounded}${unit}`;
}

export const HistoryProgressionChart: React.FC<HistoryProgressionChartProps> = ({
  exerciseName,
  points,
  metricConfig,
}) => {
  const displayDateByKey = useMemo(() => {
    const map = new Map<string, string>();
    points.forEach((pt) => {
      map.set(pt.pointKey, pt.displayDate);
    });
    return map;
  }, [points]);

  return (
    <div
      className="h-44 sm:h-52 w-full pt-1"
      role="img"
      aria-label={`${metricConfig.label} progression line chart for ${exerciseName} across ${points.length} sessions`}
    >
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 8, right: 12, left: -4, bottom: 4 }}>
          <CartesianGrid {...CHART_GRID_PROPS} vertical={false} />
          <XAxis
            dataKey="pointKey"
            {...CHART_AXIS_PROPS}
            interval="preserveStartEnd"
            minTickGap={24}
            tickFormatter={(val) => displayDateByKey.get(String(val)) ?? String(val)}
          />
          <YAxis
            {...CHART_AXIS_PROPS}
            width={46}
            tickFormatter={(val) =>
              metricConfig.unit === 'reps'
                ? `${Math.round(Number(val))}r`
                : `${Math.round(Number(val) * 10) / 10}${metricConfig.unit}`
            }
          />
          <Tooltip
            cursor={CHART_TOOLTIP_CURSOR}
            isAnimationActive={false}
            animationDuration={0}
            content={({ active, payload }) => {
              if (active && payload && payload.length) {
                const point = payload[0].payload as ExerciseChartPoint;
                return (
                  <ChartTooltip>
                    <p className="text-zinc-400 font-bold tabular-nums">{point.date}</p>
                    <p className="text-indigo-400 font-bold tabular-nums">
                      {metricConfig.shortLabel}: {formatMetricValue(point.value, point.unit)}
                    </p>
                    {point.setDetail && (
                      <p className={cn(TYPOGRAPHY.caption, "text-zinc-300 normal-case")}>
                        {point.setDetail}
                      </p>
                    )}
                    {point.workoutName && (
                      <p className={cn(TYPOGRAPHY.micro, "text-zinc-400 normal-case")}>
                        {point.workoutName}
                      </p>
                    )}
                  </ChartTooltip>
                );
              }
              return null;
            }}
          />
          <Line
            isAnimationActive={false}
            type="monotone"
            dataKey="value"
            stroke={CHART_THEME.indigo}
            strokeWidth={2}
            dot={{ r: 3, fill: CHART_THEME.indigo, strokeWidth: 0 }}
            activeDot={{ r: 5, fill: CHART_THEME.orange, stroke: CHART_THEME.text, strokeWidth: 1.5 }}
          />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
};
