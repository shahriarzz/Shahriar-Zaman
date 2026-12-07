import React, { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { MovementPatternBalanceResult } from '../../utils/fitnessDerivedSelectors';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import {
  Section,
  Badge,
  Button,
  EmptyState,
  Stack,
  Grid,
  SURFACE,
  BORDER,
  RADIUS,
  TYPOGRAPHY,
  CONTROL_HEIGHT
} from '../ui';

export interface MovementPatternBalanceProps {
  movementPatternBalance?: MovementPatternBalanceResult | null;
  timeRangeLabel: string;
}

export const MovementPatternBalance: React.FC<MovementPatternBalanceProps> = ({
  movementPatternBalance,
  timeRangeLabel
}) => {
  const [showPatternBreakdown, setShowPatternBreakdown] = useState<boolean>(false);

  return (
    <Section
      eyebrow={`Biomechanical Patterns · ${timeRangeLabel}`}
      eyebrowColor="zinc"
      title="Movement Pattern Balance"
      description="Completed sets by assigned pattern (push/pull & horizontal/vertical cover upper-body sets only)."
      padding="section"
    >
      <Stack spacing="md">
        {movementPatternBalance && movementPatternBalance.totalEligibleSets > 0 ? (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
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
                <span className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                  {movementPatternBalance.unclassifiedSets} unclassified
                </span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  haptics.selection();
                  setShowPatternBreakdown((prev) => !prev);
                }}
                aria-expanded={showPatternBreakdown}
                icon={showPatternBreakdown ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                iconPosition="right"
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
              >
                {showPatternBreakdown
                  ? 'Hide Patterns'
                  : `All Patterns (${movementPatternBalance.patterns.length})`}
              </Button>
            </div>

            {(movementPatternBalance.pushPullSummary.available ||
              movementPatternBalance.horizontalVerticalSummary.available) && (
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

            {showPatternBreakdown && (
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
            )}
          </>
        ) : (
          <EmptyState
            size="compact"
            title="No movement pattern logs"
            description="Complete sets in this window to view movement-pattern balance."
          />
        )}
      </Stack>
    </Section>
  );
};
