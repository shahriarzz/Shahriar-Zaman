import React from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { format, isSameMonth } from 'date-fns';
import { Workout } from '../../types/fitness';
import type { useAnalyticsData } from '../../hooks/useAnalyticsData';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import {
  Section,
  Button,
  Stack,
  SURFACE,
  BORDER,
  RADIUS,
  GAP,
  TYPOGRAPHY,
  TRANSITION
} from '../ui';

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

export interface MonthlyIntensityHeatmapSectionProps {
  heatmapData: ReturnType<typeof useAnalyticsData>['heatmapData'];
  coreWorkoutByCycleDayMap: Map<number, Workout>;
  getCycleDayForDate: (date: Date) => number;
  onPrevMonth: () => void;
  onNextMonth: () => void;
}

export const MonthlyIntensityHeatmapSection: React.FC<MonthlyIntensityHeatmapSectionProps> = ({
  heatmapData,
  coreWorkoutByCycleDayMap,
  getCycleDayForDate,
  onPrevMonth,
  onNextMonth
}) => {
  const monthlySummary = heatmapData.summary ?? {
    activeDaysCount: 0,
    missedPastCoreDays: 0,
    completedScheduled: 0,
    evaluatedScheduledWorkouts: 0,
    adherencePct: 0,
  };

  return (
    <>
      <div id="analytics-section-consistency" data-analytics-section="consistency" className={cn("pt-2 border-t", BORDER.subtle)}>
        <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>01 · Training Activity & Consistency</p>
      </div>
      <Section
        eyebrow="Daily Training Volume"
        eyebrowColor="zinc"
        title="Monthly Intensity Heatmap"
        description="Daily completed external-load tonnage by date (kg). Relative to the month's peak day."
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
                onPrevMonth();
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
                onNextMonth();
              }}
              icon={<ChevronRight size={16} />}
              aria-label="Next Month"
              className="relative after:content-[''] after:absolute after:-inset-1"
            />
          </div>
        }
      >
        <Stack spacing="lg">
          <div
            role="region"
            aria-label={`Monthly volume intensity heatmap for ${format(heatmapData.monthStart, 'MMMM yyyy')}, ${monthlySummary.activeDaysCount} active days`}
          >
            <Stack spacing="xs">
              <div className={cn("grid grid-cols-7 text-center uppercase", GAP.xs, TYPOGRAPHY.label, "text-zinc-400")}>
                <span>Mon</span>
                <span>Tue</span>
                <span>Wed</span>
                <span>Thu</span>
                <span>Fri</span>
                <span>Sat</span>
                <span>Sun</span>
              </div>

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
    </>
  );
};
