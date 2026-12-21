import React, { useState } from 'react';
import { Award, ChevronDown, ChevronUp, Sparkles, Trophy } from 'lucide-react';
import { UnitSystem } from '../../types/fitness';
import { NonExternalExerciseProgressionSummary, ExerciseRepBandPRSummary } from '../../utils/fitnessDerivedSelectors';
import { EXERCISE_LOAD_MODE_LABELS } from '../../utils/exerciseResolver';
import { formatCompactWeight } from '../../utils/fitnessHelpers';
import {
  convertWeightForDisplay,
  formatCompactTonnage,
  formatWeight,
  getWeightUnitLabel,
} from '../../utils/unitConversion';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import {
  Section,
  Card,
  StatCard,
  AchievementCard,
  Badge,
  Button,
  EmptyState,
  Stack,
  Grid,
  SURFACE,
  BORDER,
  RADIUS,
  GAP,
  STACK_SPACING,
  TYPOGRAPHY,
  TRANSITION,
  CONTROL_HEIGHT
} from '../ui';

export interface PersonalBestRecordItem {
  exerciseDefinitionId: string;
  exerciseName: string;
  weight: number;
  reps: number;
  date: string;
}

export interface RecordsAndLifetimeSectionProps {
  unitSystem?: UnitSystem;
  recordsList: PersonalBestRecordItem[];
  e1RMPRsMap?: Map<string, { maxEpley: number }>;
  repBandPRs?: ExerciseRepBandPRSummary[];
  nonExternalProgressions?: NonExternalExerciseProgressionSummary[];
  totalLogsCount: number;
  lifetimeHours: number;
  lifetimeSets: number;
  lifetimeVolume: number;
  biggestWeek?: { weekStr: string; volume: number };
  firstLogDate: string | null;
}

export const RecordsAndLifetimeSection: React.FC<RecordsAndLifetimeSectionProps> = ({
  unitSystem = 'metric' as UnitSystem,
  recordsList,
  e1RMPRsMap,
  repBandPRs = [],
  nonExternalProgressions = [],
  totalLogsCount,
  lifetimeHours,
  lifetimeSets,
  lifetimeVolume,
  biggestWeek = { weekStr: 'N/A', volume: 0 },
  firstLogDate
}) => {
  const [showAllRecords, setShowAllRecords] = useState<boolean>(false);
  const [showAllRepBandPRs, setShowAllRepBandPRs] = useState<boolean>(false);
  const [showAllNonExternalProgressions, setShowAllNonExternalProgressions] = useState<boolean>(false);
  const [showSecondaryRecords, setShowSecondaryRecords] = useState<boolean>(false);
  const unitLabel = getWeightUnitLabel(unitSystem);

  const visibleRecords = showAllRecords ? recordsList : recordsList.slice(0, 3);
  const visibleRepBandPRs = showAllRepBandPRs ? repBandPRs : repBandPRs.slice(0, 4);
  const visibleNonExternalProgressions = showAllNonExternalProgressions
    ? nonExternalProgressions
    : nonExternalProgressions.slice(0, 6);

  return (
    <>
      <Section
        eyebrow="Strength Records"
        eyebrowColor="orange"
        title="Personal Bests"
        padding="section"
        action={
          recordsList.length > 3 ? (
            <Button
              variant="secondary"
              size="sm"
              onClick={() => {
                haptics.selection();
                setShowAllRecords((prev) => !prev);
              }}
              aria-expanded={showAllRecords}
              icon={showAllRecords ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              iconPosition="right"
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
            >
              {showAllRecords ? 'Show Top 3' : `View All Records (${recordsList.length})`}
            </Button>
          ) : undefined
        }
      >
        <Stack spacing="lg">
          {recordsList.length > 0 ? (
            <Grid cols={1} colsMd={2} colsLg={3} gap="sm">
              {visibleRecords.map((rec, idx) => {
                const canonicalE1RM = e1RMPRsMap?.get(rec.exerciseDefinitionId)?.maxEpley;
                return (
                  <Card
                    key={rec.exerciseName ? `rec-${rec.exerciseName}-${idx}` : `rec-${idx}`}
                    variant="standard"
                    padding="standard"
                    className="flex items-center justify-between group"
                  >
                    <div className={cn("min-w-0 pr-2", STACK_SPACING.xs)}>
                      <p className={cn("text-xs font-bold text-white group-hover:text-orange-400 break-words", TRANSITION.colors)}>
                        {rec.exerciseName}
                      </p>
                      <p className={cn(TYPOGRAPHY.label, "tabular-nums")}>
                        Logged: {rec.date}
                      </p>
                    </div>
                    <div className="text-right shrink-0 tabular-nums">
                      <div className="text-sm font-black font-mono text-orange-400">
                        {formatWeight(rec.weight, unitSystem)} × {rec.reps}
                      </div>
                      <div className={cn(TYPOGRAPHY.label)}>
                        {canonicalE1RM !== undefined && canonicalE1RM > 0
                          ? `Est. 1RM ~${formatWeight(canonicalE1RM, unitSystem)}`
                          : 'Est. 1RM —'}
                      </div>
                    </div>
                  </Card>
                );
              })}
            </Grid>
          ) : (
            <EmptyState
              icon={Award}
              title="No strength records logged"
              description="Record completed external-load sets during workouts to automatically track your all-time heaviest lifts."
            />
          )}

          {(repBandPRs.length > 0 || nonExternalProgressions.length > 0) && (
            <div className={cn("pt-4 border-t space-y-3", BORDER.subtle)}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>
                    Secondary Records & Bodyweight Progressions
                  </span>
                  {!showSecondaryRecords && (
                    <p className={cn(TYPOGRAPHY.helperText, "tabular-nums mt-0.5")}>
                      {repBandPRs.length} rep-range exercises · {nonExternalProgressions.length} bodyweight / added-load / assisted movements
                    </p>
                  )}
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    haptics.selection();
                    setShowSecondaryRecords((prev) => !prev);
                  }}
                  aria-expanded={showSecondaryRecords}
                  icon={showSecondaryRecords ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                  iconPosition="right"
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                >
                  {showSecondaryRecords
                    ? 'Hide Secondary Records'
                    : `Show Details (${repBandPRs.length + nonExternalProgressions.length})`}
                </Button>
              </div>

              {showSecondaryRecords && (
                <Stack spacing="md">
                  {repBandPRs.length > 0 && (
                    <Stack spacing="sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                          Rep-Range Records (1–5, 6–10, 11–15, 16–20)
                        </span>
                        {repBandPRs.length > 4 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => setShowAllRepBandPRs((prev) => !prev)}
                            aria-expanded={showAllRepBandPRs}
                            icon={showAllRepBandPRs ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            iconPosition="right"
                            className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                          >
                            {showAllRepBandPRs ? 'Show Top 4' : `View All (${repBandPRs.length})`}
                          </Button>
                        )}
                      </div>
                      <Grid cols={1} colsMd={2} gap="xs">
                        {visibleRepBandPRs.map((item) => (
                          <div
                            key={item.exerciseDefinitionId}
                            className={cn("p-3 border space-y-2", SURFACE.recessed, BORDER.subtle, RADIUS.badge)}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <p className="text-xs font-bold text-white truncate">{item.exerciseName}</p>
                              <span className={cn(TYPOGRAPHY.helperText)}>{item.category}</span>
                            </div>
                            <div className="grid grid-cols-4 gap-1.5 text-center">
                              {(['1-5', '6-10', '11-15', '16-20'] as const).map((band) => {
                                const rec = item.bands[band];
                                return (
                                  <div key={band} className={cn("p-1.5 border", SURFACE.default, BORDER.subtle, RADIUS.badge)}>
                                    <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>{band}r</span>
                                    <span className="font-mono text-xs font-bold text-zinc-200 tabular-nums">
                                      {rec ? `${Math.round(convertWeightForDisplay(rec.weight, unitSystem) * 10) / 10}×${rec.reps}` : '—'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </Grid>
                    </Stack>
                  )}

                  {nonExternalProgressions.length > 0 && (
                    <Stack spacing="sm">
                      <div className="flex items-center justify-between gap-2">
                        <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                          Bodyweight, Added-Load & Assistance Progression
                        </span>
                        {nonExternalProgressions.length > 6 && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              haptics.selection();
                              setShowAllNonExternalProgressions((prev) => !prev);
                            }}
                            aria-expanded={showAllNonExternalProgressions}
                            icon={showAllNonExternalProgressions ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            iconPosition="right"
                            className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                          >
                            {showAllNonExternalProgressions ? 'Show Top 6' : `View All (${nonExternalProgressions.length})`}
                          </Button>
                        )}
                      </div>
                      <Grid cols={1} colsMd={2} gap="xs">
                        {visibleNonExternalProgressions.map((prog) => (
                          <div
                            key={prog.exerciseDefinitionId}
                            className={cn("p-3 border flex items-center justify-between gap-2", SURFACE.recessed, BORDER.subtle, RADIUS.badge)}
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <p className="text-xs font-bold text-white truncate">{prog.exerciseName}</p>
                                <Badge
                                  label={EXERCISE_LOAD_MODE_LABELS[prog.loadMode]}
                                  color="zinc"
                                  size="sm"
                                  dot={false}
                                />
                              </div>
                              <p className={cn(TYPOGRAPHY.helperText, "tabular-nums")}>
                                {prog.points.length} {prog.points.length === 1 ? 'session' : 'sessions'} · Latest: {prog.latestDetail}
                              </p>
                            </div>
                            {prog.progressDeltaLabel ? (
                              <Badge
                                label={prog.progressDeltaLabel}
                                color={prog.improved === true ? 'emerald' : prog.improved === false ? 'red' : 'zinc'}
                                size="sm"
                                dot={false}
                                className="shrink-0"
                              />
                            ) : (
                              <span className={cn(TYPOGRAPHY.helperText, "shrink-0 tabular-nums")}>
                                Baseline
                              </span>
                            )}
                          </div>
                        ))}
                      </Grid>
                    </Stack>
                  )}
                </Stack>
              )}
            </div>
          )}
        </Stack>
      </Section>

      <Section
        eyebrow="Cumulative Milestones"
        eyebrowColor="zinc"
        title="Lifetime Summary"
        padding="section"
      >
        <Stack spacing="lg">
          <Grid cols={2} colsLg={4} gap="md">
            <StatCard
              label="Total Workouts"
              value={totalLogsCount}
              accent="zinc"
              sublabel="Completed runs"
              info={{
                title: 'Total Workouts',
                measures: 'Total completed workout sessions recorded across your training history.',
                calculation: 'Count of completed non-future session logs across all dates.',
                period: 'All-time completed log history.',
                excludes: 'Incomplete sessions and future-dated logs.'
              }}
            />
            <StatCard
              label="Hours Trained"
              value={lifetimeHours}
              unit="hrs"
              accent="zinc"
              sublabel={lifetimeHours > 0 ? "Measured duration" : "Logged sessions"}
              info={{
                title: 'Hours Trained',
                measures: 'Cumulative recorded training duration in hours across completed sessions.',
                calculation: 'Sum of logged session durations in minutes divided by 60.',
                period: 'All-time completed log history.',
                excludes: 'Incomplete sessions, future-dated logs, and sessions without a recorded duration.'
              }}
            />
            <StatCard
              label="Total Sets"
              value={lifetimeSets}
              formatValue={(val) => Math.round(val).toLocaleString()}
              accent="zinc"
              sublabel="Completed rows (incl. warm-ups)"
              info={{
                title: 'Total Sets',
                measures: 'Cumulative number of completed set rows (including warm-ups) executed across all workouts.',
                calculation: 'Total set rows marked completed inside completed sessions across all load modes, including warm-up sets.',
                period: 'All-time completed log history.',
                excludes: 'Unfinished sets, incomplete sessions, and future-dated logs. Working-set-only counts exclude warm-ups.'
              }}
            />
            <StatCard
              label="Total Volume"
              value={convertWeightForDisplay(lifetimeVolume, unitSystem)}
              formatValue={formatCompactWeight}
              unit={unitLabel}
              accent="zinc"
              sublabel="Cumulative external-load tonnage"
              info={{
                title: 'Total Volume',
                measures: 'Cumulative external-load tonnage lifted across all completed workouts.',
                calculation: 'Sum of weight × reps across all completed external-load sets.',
                period: 'All-time completed log history.',
                excludes: 'Incomplete sessions, future-dated logs, and bodyweight or assisted exercises without external tonnage.'
              }}
            />
          </Grid>

          <AchievementCard
            title="Biggest Week Ever"
            value={biggestWeek.volume > 0 ? formatCompactTonnage(biggestWeek.volume, unitSystem, true) : `0 ${unitLabel}`}
            subtitle={biggestWeek.weekStr}
            icon={<Trophy size={18} />}
          />

          {firstLogDate && (
            <div className={cn("pt-4 border-t flex items-center tabular-nums", GAP.sm, BORDER.subtle, TYPOGRAPHY.label, "text-zinc-400")}>
              <Sparkles size={14} className="text-zinc-400 shrink-0" />
              <span>
                Training active since <strong className="text-white">{firstLogDate}</strong>
              </span>
            </div>
          )}
        </Stack>
      </Section>
    </>
  );
};
