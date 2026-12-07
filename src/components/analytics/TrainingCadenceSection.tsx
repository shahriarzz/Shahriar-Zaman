import React from 'react';
import { WindowCadenceSummary } from '../../utils/fitnessDerivedSelectors';
import { TimeRange } from '../../hooks/useAnalyticsData';
import { cn } from '../../lib/utils';
import {
  Section,
  StatCard,
  Stack,
  Grid,
  SURFACE,
  BORDER,
  RADIUS,
  TYPOGRAPHY
} from '../ui';

export interface TrainingCadenceSectionProps {
  timeRange: TimeRange;
  firstLogDate: string | null;
  daysSinceLast: number;
  totalLogsCount: number;
  avgGapDays: number;
  activeDaysCount: number;
  rangeLogsCount: number;
  avgDuration?: number;
  windowCadence?: WindowCadenceSummary;
}

export const TrainingCadenceSection: React.FC<TrainingCadenceSectionProps> = ({
  timeRange,
  firstLogDate,
  daysSinceLast,
  totalLogsCount,
  avgGapDays,
  activeDaysCount,
  rangeLogsCount,
  avgDuration = 0,
  windowCadence
}) => {
  return (
    <div id="analytics-section-frequency" data-analytics-section="frequency">
      <Section
        eyebrow="Spacing & Cadence"
        eyebrowColor="zinc"
        title="Training Cadence"
        padding="section"
      >
        <Stack spacing="md">
          <Grid cols={2} gap="md">
            <StatCard
              label="Last Session"
              value={
                !firstLogDate
                  ? '—'
                  : daysSinceLast === 0
                  ? 'Today'
                  : daysSinceLast
              }
              unit={
                !firstLogDate || daysSinceLast === 0
                  ? undefined
                  : 'd ago'
              }
              isUnavailable={!firstLogDate}
              accent="zinc"
              sublabel={!firstLogDate ? 'No sessions recorded' : 'Lifetime · Last recorded workout'}
              info={{
                title: 'Last Session',
                measures: 'Calendar days elapsed since your most recent completed workout.',
                calculation: 'Difference in calendar days between today and the latest completed non-future session.',
                period: 'Lifetime completed log history.',
                excludes: 'Incomplete sessions and future-dated logs.'
              }}
            />
            <StatCard
              label="Average Training Gap"
              value={totalLogsCount < 2 ? '—' : avgGapDays}
              unit={totalLogsCount < 2 ? undefined : 'days'}
              isUnavailable={totalLogsCount < 2}
              unavailableLabel="Need 2+ sessions"
              accent="zinc"
              sublabel={totalLogsCount < 2 ? 'Need 2+ sessions' : 'Lifetime spacing between sessions'}
              info={{
                title: 'Average Training Gap',
                measures: 'Mean number of calendar days between consecutive completed workouts.',
                calculation: 'Total calendar days spanning your first and latest completed sessions divided by (completed sessions - 1).',
                period: 'Lifetime completed log history.',
                excludes: 'Incomplete sessions and future-dated logs.',
                limitations: 'Requires at least 2 completed sessions.'
              }}
            />
            <StatCard
              label="Active Days in Window"
              value={activeDaysCount}
              unit="days"
              accent="zinc"
              sublabel={`Selected range (${timeRange.toUpperCase()})`}
              info={{
                title: 'Active Days in Window',
                measures: 'Distinct calendar days with at least one completed workout in the active filter range.',
                calculation: 'Unique valid dates across completed sessions within the selected range.',
                period: `${timeRange.toUpperCase()} active filter window.`,
                excludes: 'Rest days, incomplete sessions, and future-dated logs.'
              }}
            />
            <StatCard
              label="Sessions in Window"
              value={!firstLogDate ? '—' : rangeLogsCount}
              unit={!firstLogDate ? undefined : (rangeLogsCount === 1 ? 'session' : 'sessions')}
              accent="zinc"
              isUnavailable={!firstLogDate}
              unavailableLabel="No sessions recorded"
              sublabel={
                !firstLogDate
                  ? 'No sessions recorded'
                  : rangeLogsCount === 0
                  ? `No sessions in ${timeRange.toUpperCase()} window`
                  : `Selected range (${timeRange.toUpperCase()})`
              }
              info={{
                title: 'Sessions in Window',
                measures: 'Total completed workouts logged inside the selected date window.',
                calculation: 'Count of completed non-future sessions within the active filter window.',
                period: `${timeRange.toUpperCase()} active filter window.`,
                excludes: 'Incomplete sessions and future-dated logs.'
              }}
            />
          </Grid>

          <StatCard
            label="Average Session Length"
            value={avgDuration}
            unit="min"
            isUnavailable={avgDuration <= 0}
            accent="zinc"
            sublabel={
              avgDuration > 0
                ? `Selected range (${timeRange.toUpperCase()}) · Measured duration`
                : `No duration recorded (${timeRange.toUpperCase()})`
            }
            info={{
              title: 'Average Session Length',
              measures: 'Mean duration of completed sessions with a measured duration in the selected range.',
              calculation: 'Sum of measured session durations divided by completed sessions with positive duration within the active window.',
              period: `${timeRange.toUpperCase()} active filter window.`,
              excludes: 'Incomplete sessions, future-dated logs, and sessions with no recorded duration.'
            }}
          />

          {windowCadence && (
            <div className={cn("p-3 border grid grid-cols-1 sm:grid-cols-3 gap-2", SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
              <div>
                <span className={cn(TYPOGRAPHY.label, "block")}>Window Pace ({timeRange.toUpperCase()})</span>
                <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                  {windowCadence.completedSessionsPerWeek} sessions/wk
                </span>
              </div>
              <div>
                <span className={cn(TYPOGRAPHY.label, "block")}>Active Days / Wk</span>
                <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                  {windowCadence.activeDaysPerWeek} days/wk
                </span>
              </div>
              <div>
                <span className={cn(TYPOGRAPHY.label, "block")}>Window Avg Gap</span>
                <span className={cn(TYPOGRAPHY.listValue, "block mt-0.5")}>
                  {windowCadence.avgGapDaysInWindow !== null
                    ? `${windowCadence.avgGapDaysInWindow} days`
                    : 'Need 2+ active days in window'}
                </span>
              </div>
            </div>
          )}
        </Stack>
      </Section>
    </div>
  );
};
