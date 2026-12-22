import React from 'react';
import { formatDateStr } from '../../utils/dashboardSelectors';
import { formatCompactTonnage, formatWeight } from '../../utils/unitConversion';
import { haptics } from '../../utils/haptics';
import { useDashboardData, DashboardPREvent } from '../../hooks/useDashboardData';
import { HistoryNavigationTarget } from '../../types/tabViewState';
import {
  Section,
  Badge,
  EmptyState,
  Grid,
  SURFACE,
  BORDER,
  RADIUS,
  TYPOGRAPHY,
  TRANSITION,
  FOCUS,
} from '../ui';
import { cn } from '../../lib/utils';

type DashboardData = ReturnType<typeof useDashboardData>;

interface DashboardVolumeAndMilestonesProps {
  recentMilestones: DashboardData['recentMilestones'];
  unitSystem: DashboardData['unitSystem'];
  unitLabel: string;
  onNavigateToHistory: (target?: string | HistoryNavigationTarget) => void;
}

export const DashboardVolumeAndMilestones: React.FC<DashboardVolumeAndMilestonesProps> = ({
  recentMilestones,
  unitSystem,
  unitLabel,
  onNavigateToHistory,
}) => (
  <>
    {/* 4. Training Volume (Rolling 7-Day Load) */}
    <Section
      eyebrow="7-Day Load"
      eyebrowColor="zinc"
      title="Training Volume"
      padding="section"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
        <div className="flex items-baseline gap-1.5">
          <span className={cn(TYPOGRAPHY.statValue, "text-white tabular-nums")}>
            {formatCompactTonnage(recentMilestones.recentVolume.volume, unitSystem)}
          </span>
          <span className={TYPOGRAPHY.unit}>{unitLabel}</span>
        </div>
        <span className={cn(TYPOGRAPHY.caption, "text-zinc-400 font-mono tabular-nums")}>
          {recentMilestones.recentVolume.dateRangeLabel}
        </span>
      </div>
    </Section>

    {/* 5. Recent Achievements (Personal Records Only) */}
    <Section
      eyebrow="Milestones"
      eyebrowColor="zinc"
      title="Recent Achievements"
      action={
        <span className={cn(TYPOGRAPHY.caption, "font-mono text-zinc-400 tabular-nums")}>
          {recentMilestones.recentPREvents.length > 0 ? `Latest ${recentMilestones.recentPREvents.length}` : 'All-time verified'}
        </span>
      }
      padding="section"
    >
      {recentMilestones.recentPREvents.length === 0 ? (
        <EmptyState
          size="compact"
          title="No Recent Personal Records"
          description="Personal records appear automatically as you log qualifying lifts."
        />
      ) : (
        <Grid cols={2} gap="sm">
          {recentMilestones.recentPREvents.map((pr: DashboardPREvent) => (
            <button
              key={pr.id}
              type="button"
              onClick={() => {
                haptics.selection();
                onNavigateToHistory({
                  date: pr.date,
                  logId: pr.logId,
                  exerciseDefinitionId: pr.exerciseDefinitionId
                });
              }}
              aria-label={`Inspect ${pr.exerciseName} PR from ${formatDateStr(pr.date)} in History`}
              className={cn(
                "flex flex-col justify-between p-3 sm:p-3.5 border gap-2 min-w-0 w-full text-left cursor-pointer hover:border-zinc-700 hover:bg-zinc-900/80",
                RADIUS.card,
                SURFACE.recessed,
                BORDER.subtle,
                TRANSITION.colors,
                FOCUS.visible
              )}
            >
              <div className="space-y-1 min-w-0 w-full">
                <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-1 sm:gap-2 min-w-0">
                  <span className={cn(TYPOGRAPHY.titleSubsection, "text-xs sm:text-sm text-white break-words flex-1 min-w-0 leading-snug")}>
                    {pr.exerciseName}
                  </span>
                  <span className={cn(TYPOGRAPHY.caption, "font-mono shrink-0 whitespace-nowrap tabular-nums")}>
                    {formatDateStr(pr.date)}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                  {pr.isWeightPR && (
                    <Badge label="WEIGHT PR" color="orange" variant="subtle" />
                  )}
                  {pr.isE1RMPR && (
                    <Badge label="E1RM PR" color="emerald" variant="subtle" />
                  )}
                </div>
              </div>

              <div className={cn("flex flex-wrap items-center justify-between gap-x-2 gap-y-1 pt-2 border-t text-xs font-mono min-w-0 w-full tabular-nums", BORDER.subtle)}>
                <span className="text-zinc-300 break-words sm:whitespace-nowrap">{formatWeight(pr.weight, unitSystem)} {unitLabel} × {pr.reps} reps</span>
                <span className="text-zinc-400 break-words sm:whitespace-nowrap">e1RM: <strong className="text-white font-bold tabular-nums">{formatWeight(pr.e1rm, unitSystem)}</strong> {unitLabel}</span>
              </div>
            </button>
          ))}
        </Grid>
      )}
    </Section>
  </>
);
