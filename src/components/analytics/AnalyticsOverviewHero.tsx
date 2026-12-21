import React, { useMemo } from 'react';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { TrainingProgram, UnitSystem } from '../../types/fitness';
import { AdherenceInsight, PerformanceScoreInsight, StreakInsight } from '../../utils/trainingIntelligence';
import { PeriodMetricComparison } from '../../utils/fitnessDerivedSelectors';
import { formatCompactWeight } from '../../utils/fitnessHelpers';
import { convertWeightForDisplay, getWeightUnitLabel } from '../../utils/unitConversion';
import { AnalyticsFocusSection } from '../../types/tabViewState';
import { TimeRange } from '../../hooks/useAnalyticsData';
import { cn } from '../../lib/utils';
import {
  Grid,
  StatCard,
  Badge,
  SURFACE,
  BORDER,
  RADIUS,
  TYPOGRAPHY
} from '../ui';

export interface AnalyticsOverviewHeroProps {
  timeRange: TimeRange;
  unitSystem?: UnitSystem;
  activeProgram?: TrainingProgram | null;
  trainingStreak: StreakInsight;
  adherenceInsight: AdherenceInsight;
  performanceScore: PerformanceScoreInsight;
  rangeVolume: number;
  volumePeriodChangePct: number | null;
  volumeComparison?: PeriodMetricComparison | null;
  onFocusSection: (section: AnalyticsFocusSection) => void;
}

export const AnalyticsOverviewHero: React.FC<AnalyticsOverviewHeroProps> = ({
  timeRange,
  unitSystem = 'metric' as UnitSystem,
  activeProgram,
  trainingStreak,
  adherenceInsight,
  performanceScore,
  rangeVolume,
  volumePeriodChangePct,
  volumeComparison,
  onFocusSection
}) => {
  const unitLabel = getWeightUnitLabel(unitSystem);
  const programPeriodDescription = !activeProgram
    ? 'No active training program selected.'
    : activeProgram.schedule.mode === 'rotation'
    ? `Active ${activeProgram.schedule.cycleLength}-day rotation schedule through today.`
    : 'Active weekly training schedule through today.';
  const scoreComponents = useMemo(() => {
    const c = performanceScore?.components;
    if (!c) return [];
    const defs: Array<{ key: keyof typeof c; label: string }> = [
      { key: 'adherence', label: 'Adherence' },
      { key: 'completion', label: 'Set Completion' },
      { key: 'strengthProgression', label: 'Strength Progression' },
      { key: 'volumeConsistency', label: 'Volume Consistency' },
      { key: 'performanceVsPrevious', label: 'Previous Session' }
    ];
    return defs
      .filter(({ key }) => Boolean(c[key]))
      .map(({ key, label }) => ({ key, label, ...c[key] }));
  }, [performanceScore]);

  const scoreEvidenceLabel =
    performanceScore?.score !== null && performanceScore?.confidence
      ? ` · Evidence: ${performanceScore.confidence === 'high' ? 'High' : performanceScore.confidence === 'medium' ? 'Medium' : 'Low'}`
      : '';

  return (
    <Grid cols={2} colsLg={4} gap="md">
      {/* 1. Scheduled Training Streak */}
      {(() => {
        const streakUnavailable = !activeProgram || Boolean(trainingStreak.isUnavailable);
        return (
          <StatCard
            label="Scheduled Training Streak"
            value={streakUnavailable ? '—' : trainingStreak.currentStreak}
            unit={streakUnavailable ? undefined : (trainingStreak.currentStreak === 1 ? 'session' : 'sessions')}
            isUnavailable={streakUnavailable}
            unavailableLabel="No active program"
            accent="zinc"
            sublabel={
              streakUnavailable
                ? 'Select an active program to track streak'
                : 'Lifetime protocol streak · Respects recovery days'
            }
            trend={
              streakUnavailable ? undefined : (
                <span className={cn(TYPOGRAPHY.label, "text-zinc-400 font-bold tabular-nums")}>
                  Best: {trainingStreak.longestStreak} {trainingStreak.longestStreak === 1 ? 'session' : 'sessions'}
                </span>
              )
            }
            detailAction={{
              label: 'Jump to Training Cadence',
              actionText: 'View Training Cadence',
              onClick: () => onFocusSection('frequency')
            }}
            info={{
              title: 'Scheduled Training Streak',
              measures: 'Consecutive scheduled training workouts completed in sequence.',
              calculation: 'Increments by 1 for each expected workout completed on its scheduled day.',
              period: programPeriodDescription,
              excludes: "Scheduled rest days, unassigned days, bonus workouts, and today's uncompleted workout do not break or inflate the streak.",
              limitations: 'Skipping a past scheduled training day resets the current streak to 0.'
            }}
          />
        );
      })()}

      {/* 2. Adherence Rate */}
      <StatCard
        label="Adherence Rate"
        value={adherenceInsight.evaluatedScheduledWorkouts === 0 ? '—' : adherenceInsight.percent}
        unit={adherenceInsight.evaluatedScheduledWorkouts === 0 ? undefined : '%'}
        isUnavailable={adherenceInsight.evaluatedScheduledWorkouts === 0}
        unavailableLabel={!activeProgram ? 'No active program' : 'Building baseline'}
        accent={
          adherenceInsight.evaluatedScheduledWorkouts === 0
            ? 'zinc'
            : adherenceInsight.percent >= 80
            ? 'emerald'
            : adherenceInsight.percent >= 50
            ? 'amber'
            : 'red'
        }
        sublabel={
          !activeProgram
            ? 'No active training program selected'
            : adherenceInsight.evaluatedScheduledWorkouts === 0
            ? 'Complete 1 scheduled workout'
            : adherenceInsight.pendingScheduledWorkouts > 0
            ? `Rolling 28D · ${adherenceInsight.completedScheduled}/${adherenceInsight.evaluatedScheduledWorkouts} evaluated · ${adherenceInsight.pendingScheduledWorkouts} pending`
            : `Rolling 28D · ${adherenceInsight.completedScheduled}/${adherenceInsight.evaluatedScheduledWorkouts} evaluated`
        }
        detailAction={{
          label: 'Jump to Activity and Consistency',
          actionText: 'View Activity & Consistency',
          onClick: () => onFocusSection('consistency')
        }}
        info={{
          title: 'Adherence Rate',
          measures: 'Percentage of due scheduled workouts completed.',
          calculation: 'Completed scheduled workouts divided by evaluated scheduled workout days (completed + missed past workout days).',
          period: activeProgram ? `Rolling 28-day window within ${activeProgram.name}.` : 'No active training program selected.',
          excludes: "Scheduled rest days, unassigned days, bonus workouts, and today's uncompleted workout.",
          limitations: 'Requires an active program and at least 1 evaluated scheduled workout before a percentage is shown.'
        }}
      />

      {/* 3. Window Volume with Validated Period-over-Period Trend */}
      <StatCard
        label="Window Volume"
        value={convertWeightForDisplay(rangeVolume, unitSystem)}
        formatValue={formatCompactWeight}
        unit={unitLabel}
        accent={
          volumePeriodChangePct !== null
            ? volumePeriodChangePct > 0
              ? 'emerald'
              : volumePeriodChangePct < 0
              ? 'red'
              : 'zinc'
            : 'zinc'
        }
        sublabel={`${timeRange.toUpperCase()} external-load tonnage`}
        trend={
          volumeComparison ? (
            volumeComparison.status === 'valid' && volumeComparison.changePct !== null ? (
              <span
                className={cn(
                  "font-bold flex items-center gap-0.5 tabular-nums",
                  volumeComparison.changePct > 0
                    ? "text-emerald-400"
                    : volumeComparison.changePct < 0
                    ? "text-red-400"
                    : "text-zinc-400"
                )}
              >
                {volumeComparison.changePct > 0 ? (
                  <TrendingUp size={12} />
                ) : volumeComparison.changePct < 0 ? (
                  <TrendingDown size={12} />
                ) : null}
                {volumeComparison.label}
              </span>
            ) : (
              <span className={cn(TYPOGRAPHY.label, "text-zinc-400 tabular-nums")}>
                {volumeComparison.label}
              </span>
            )
          ) : volumePeriodChangePct !== null ? (
            <span
              className={cn(
                "font-bold flex items-center gap-0.5 tabular-nums",
                volumePeriodChangePct > 0
                  ? "text-emerald-400"
                  : volumePeriodChangePct < 0
                  ? "text-red-400"
                  : "text-zinc-400"
              )}
            >
              {volumePeriodChangePct > 0 ? (
                <TrendingUp size={12} />
              ) : volumePeriodChangePct < 0 ? (
                <TrendingDown size={12} />
              ) : null}
              {volumePeriodChangePct > 0 ? `+${volumePeriodChangePct}%` : `${volumePeriodChangePct}%`}
            </span>
          ) : undefined
        }
        detailAction={{
          label: 'Jump to Weekly Training Trends',
          actionText: 'View Weekly Trends',
          onClick: () => onFocusSection('weekly-trends')
        }}
        info={{
          title: 'Window Volume',
          measures: 'Sum of weight × reps across completed external-load sets in the selected range.',
          calculation: 'Accumulates completed external-load tonnage and compares against the immediately preceding equal-length period when applicable.',
          period: `${timeRange.toUpperCase()} active filter window.`,
          excludes: 'Incomplete sessions, future-dated logs, and bodyweight or assisted exercises without external tonnage.',
          limitations: 'ALL time range shows cumulative external tonnage and has no preceding equal-length comparison window.'
        }}
      />

      {/* 4. Performance Score — neutral/indigo styling across all available scores */}
      <StatCard
        label="Performance Score"
        value={performanceScore.score}
        sublabel={
          performanceScore.score !== null
            ? `${performanceScore.status} · Multi-window${scoreEvidenceLabel}`
            : typeof performanceScore.availableComponentsCount === 'number'
            ? `${performanceScore.availableComponentsCount}/4 core components ready`
            : 'Building baseline'
        }
        isUnavailable={performanceScore.score === null}
        unavailableLabel="Building baseline"
        accent={performanceScore.score === null ? 'zinc' : 'indigo'}
        detailAction={{
          label: 'Jump to Performance Insights',
          actionText: 'View Performance Insights',
          onClick: () => onFocusSection('insights')
        }}
        info={{
          title: 'Performance Score',
          measures: 'Composite index combining adherence, set completion, strength progression, and weekly volume regularity.',
          calculation: 'Weighted composite of 4 required core components: Adherence (30%), Set Completion (15%), Strength Progression (35%), and Volume Consistency (20%). Previous Session comparison (0% weight) is diagnostic only.',
          period: performanceScore.evaluationWindow
            ? `Adherence/Completion/Strength: ${performanceScore.evaluationWindow.currentRange.start} to ${performanceScore.evaluationWindow.currentRange.end} (vs ${performanceScore.evaluationWindow.previousRange.start} to ${performanceScore.evaluationWindow.previousRange.end}). Volume Consistency: ${performanceScore.components?.volumeConsistency?.windowDescription || 'latest 4 fully elapsed Mon–Sun weeks'}.`
            : 'Rolling 28-day window vs prior 28-day window (Volume Consistency uses latest 4 fully elapsed Mon–Sun weeks).',
          excludes: 'Incomplete sessions, future-dated logs, current partial week, and completed weeks with no external tonnage in weekly volume regularity.',
          limitations: 'Custom internal training index based on your logged data — not an absolute strength or health grade.',
          details: scoreComponents.length > 0 ? (
            <div className="space-y-2.5">
              <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                Component Breakdown ({performanceScore.availableComponentsCount ?? 0}/4 core ready · {Math.round((performanceScore.availableWeightSum || 0) * 100)}% weight)
              </p>
              {performanceScore.score === null && performanceScore.unavailableReason && (
                <p className={cn(TYPOGRAPHY.bodySecondary, "text-zinc-300")}>
                  {performanceScore.unavailableReason}
                </p>
              )}
              <div className="space-y-2">
                {scoreComponents.map((comp) => {
                  const isDiagnostic = comp.baseWeight === 0 && comp.weight === 0;
                  return (
                    <div
                      key={comp.key}
                      className={cn("p-2.5 border space-y-1", SURFACE.recessed, BORDER.subtle, RADIUS.badge)}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className={cn(TYPOGRAPHY.label, "text-zinc-200")}>{comp.label}</span>
                        <Badge
                          label={comp.available && comp.score !== null ? `${comp.score}/100` : 'Insufficient'}
                          color={comp.available ? (isDiagnostic ? 'zinc' : 'indigo') : 'zinc'}
                          size="sm"
                          dot={false}
                        />
                      </div>
                      <p className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                        {isDiagnostic
                          ? `Diagnostic only (0% composite weight) · Samples: ${comp.sampleCount}/${comp.minimumSampleCount}`
                          : `Weight: ${Math.round((comp.baseWeight ?? comp.weight) * 100)}% · Samples: ${comp.sampleCount}/${comp.minimumSampleCount}`}
                      </p>
                      <p className={cn(TYPOGRAPHY.helperText)}>
                        {comp.windowDescription}
                        {comp.availabilityReason ? ` · ${comp.availabilityReason}` : ''}
                      </p>
                    </div>
                  );
                })}
              </div>
              <p className={cn(TYPOGRAPHY.helperText)}>
                Evidence tiers: High requires all 4 core components ready with ≥6 evaluated scheduled workouts, ≥20 eligible sets, ≥4 comparable strength exercises, and 4 eligible Mon–Sun weeks; Medium means all 4 core components met minimums but with fewer samples; Low means fewer than 4 core components are ready.
              </p>
              <p className={cn(TYPOGRAPHY.helperText)}>
                Custom internal training index based on your logged data — not an absolute strength or health grade.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <p className={cn(TYPOGRAPHY.helperText)}>
                Evidence tiers: High requires all 4 core components ready with ≥6 evaluated scheduled workouts, ≥20 eligible sets, ≥4 comparable strength exercises, and 4 eligible Mon–Sun weeks; Medium means all 4 core components met minimums with smaller sample counts; Low means fewer than 4 core components are ready.
              </p>
              <p className={cn(TYPOGRAPHY.helperText)}>
                Custom internal training index based on your logged data — not an absolute strength or health grade.
              </p>
            </div>
          )
        }}
      />
    </Grid>
  );
};
