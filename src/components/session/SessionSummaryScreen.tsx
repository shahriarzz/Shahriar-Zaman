import React from 'react';
import { CheckCircle2, Clock, Trophy } from 'lucide-react';
import { UnitSystem } from '../../types/fitness';
import { SessionPR } from '../../utils/sessionSelectors';
import { formatCompactTonnage, formatWeight } from '../../utils/unitConversion';
import { cn } from '../../lib/utils';
import { Badge, Banner, Button, Card, Grid, Stack, StatCard } from '../ui';
import { BORDER, CONTROL_HEIGHT, RADIUS, SURFACE, TYPOGRAPHY } from '../../styles/tokens';

export interface SessionSummaryScreenProps {
  persistenceError: string | null;
  totalVolume: number;
  completedSets: number;
  programmedSets: number;
  wasPartial: boolean;
  unitSystem: UnitSystem;
  unitLabel: string;
  sessionPRs: SessionPR[];
  finishedDuration: number;
  onRetryFlush: () => void;
  onExit: () => void;
}

export const SessionSummaryScreen: React.FC<SessionSummaryScreenProps> = ({
  persistenceError,
  totalVolume,
  completedSets,
  programmedSets,
  wasPartial,
  unitSystem,
  unitLabel,
  sessionPRs,
  finishedDuration,
  onRetryFlush,
  onExit,
}) => {
  const completionStatusText = persistenceError
    ? 'Workout Logged · Active Draft Clear Pending'
    : wasPartial
      ? 'Partial Session · Stats Synchronized'
      : 'Target Achieved · Stats Synchronized';

  return (
    <Stack spacing="lg" className="py-8 sm:py-14 text-center max-w-lg mx-auto">
      <div className="flex flex-col items-center gap-3">
        <div className="w-14 h-14 bg-emerald-500/20 text-emerald-500 rounded-full flex items-center justify-center">
          <CheckCircle2 size={30} />
        </div>
        <h1 className={TYPOGRAPHY.titlePage}>Session Cleared</h1>
      </div>

      {persistenceError && (
        <Banner
          variant="warning"
          size="compact"
          badge="DRAFT CLEAR FAILED"
          title="Completed workout saved, but failed to clear active session draft"
          description={persistenceError}
          className="text-left"
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={onRetryFlush}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
            >
              Retry Clear
            </Button>
          }
        />
      )}

      <Grid cols={2} gap="md">
        <StatCard
          label="Total Volume"
          value={totalVolume}
          formatValue={(val) => formatCompactTonnage(val, unitSystem)}
          unit={unitLabel}
          accent="emerald"
          animateValue
        />
        <StatCard
          label="Sets Done"
          value={`${completedSets}/${programmedSets}`}
          accent="zinc"
        />

        {sessionPRs.length > 0 && (
          <Card
            variant="featured"
            accent="orange"
            padding="standard"
            className="col-span-2 space-y-3 text-left"
          >
            <div className="flex items-center gap-2">
              <Trophy className="text-orange-500" size={16} />
              <span className={cn(TYPOGRAPHY.caption, "text-orange-400 font-bold")}>New Records Set Today!</span>
            </div>
            <div className="space-y-2">
              {sessionPRs.map((pr, idx) => (
                <div key={`session-pr-${pr.name}-${idx}`} className={cn("flex justify-between items-center py-1.5 border-b last:border-0 text-xs", BORDER.subtle)}>
                  <div>
                    <div className="font-bold text-white leading-tight">{pr.name}</div>
                    <div className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                      {pr.isNew ? 'Baseline Established' : 'Personal Record Smashed'}
                    </div>
                  </div>
                  <Badge
                    label={`${formatWeight(pr.weight, unitSystem)}${unitLabel} × ${pr.reps}`}
                    color="orange"
                    size="sm"
                    dot={false}
                  />
                </div>
              ))}
            </div>
          </Card>
        )}
      </Grid>

      <div
        className={cn(
          "border px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-left",
          SURFACE.recessed,
          BORDER.subtle,
          RADIUS.card
        )}
      >
        <div className="flex items-center gap-2">
          <Clock size={14} className="text-zinc-400 shrink-0" aria-hidden="true" />
          <span className={cn(TYPOGRAPHY.metadata, "text-zinc-300 tabular-nums")}>
            Duration: {Math.floor(finishedDuration / 60)} min
          </span>
        </div>
        <span className={cn(TYPOGRAPHY.metadata, persistenceError ? "text-amber-400" : "text-zinc-400")}>
          {completionStatusText}
        </span>
      </div>

      <Button
        variant="primary"
        size="lg"
        fullWidth
        onClick={onExit}
        className="py-4"
      >
        Dismiss Summary
      </Button>
    </Stack>
  );
};
