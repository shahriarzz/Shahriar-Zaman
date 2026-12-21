import React, { Suspense } from 'react';
import {
  ArrowLeft,
  Calendar as CalendarIcon,
  ChevronRight,
  Dumbbell,
  Search,
  Sparkles,
  TrendingUp,
  Trophy,
  X,
} from 'lucide-react';
import {
  Badge,
  Button,
  DropdownSelect,
  EmptyState,
  Grid,
  Input,
  Section,
  SegmentedControl,
  Stack,
  StatCard,
  BORDER,
  CONTROL_HEIGHT,
  FOCUS,
  INTERACTIVE,
  RADIUS,
  SEMANTIC_PALETTE,
  SURFACE,
  TRANSITION,
  TYPOGRAPHY,
} from '../ui';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';
import {
  convertWeightForDisplay,
  formatCompactTonnage,
  formatDistance,
  formatDurationSeconds,
  formatWeight,
  getWeightUnitLabel,
} from '../../utils/unitConversion';
import { parseStrictWeight } from '../../utils/fitnessCalculations';
import { MUSCLE_CATEGORIES } from '../../utils/exerciseResolver';
import { DistanceUnit, LegacyWorkout, Routine, UnitSystem } from '../../types/fitness';
import { FitnessIndex } from '../../utils/fitnessDerivedSelectors';
import { PREvent } from '../../utils/trainingIntelligence';
import {
  HistoryChartRange,
  HistoryExerciseMetric,
  HistoryExerciseSort,
  HistoryFrequencyFilter,
} from '../../types/tabViewState';
import {
  ExerciseDetailModel,
  HistoryExerciseListModel,
  formatWorkoutTypeLabel,
  selectExerciseDetailModel,
  selectHistoryExerciseListModel,
} from '../../utils/historySelectors';
import type { HistoryProgressionChartProps } from '../HistoryProgressionChart';

interface HistoryExercisesViewProps {
  index: FitnessIndex;
  routineMap: Map<string, Routine | LegacyWorkout>;
  prEvents: PREvent[];
  loading?: boolean;
  todayStr?: string;
  unitSystem?: UnitSystem;
  distanceUnit?: DistanceUnit;
  exerciseSearch: string;
  onExerciseSearchChange: (value: string) => void;
  muscleFilter: string;
  onMuscleFilterChange: (value: string) => void;
  workoutTypeFilter: string;
  onWorkoutTypeFilterChange: (value: string) => void;
  frequencyFilter: HistoryFrequencyFilter;
  onFrequencyFilterChange: (value: HistoryFrequencyFilter) => void;
  exerciseSort: HistoryExerciseSort;
  onExerciseSortChange: (value: HistoryExerciseSort) => void;
  selectedExerciseId: string | null;
  onSelectExercise: (exerciseId: string | null) => void;
  chartRange: HistoryChartRange;
  onChartRangeChange: (range: HistoryChartRange) => void;
  chartMetric: HistoryExerciseMetric | null;
  onChartMetricChange: (metric: HistoryExerciseMetric) => void;
  onClearAllFilters: () => void;
  onOpenSessionInSessions: (logId: string, date: string, exerciseDefinitionId: string) => void;
  ProgressionChart: React.ComponentType<HistoryProgressionChartProps>;
}

const CHART_RANGE_OPTIONS: { value: HistoryChartRange; label: string }[] = [
  { value: '30d', label: '30D' },
  { value: '90d', label: '90D' },
  { value: 'all', label: 'ALL' },
];

const SORT_OPTIONS: { value: HistoryExerciseSort; label: string }[] = [
  { value: 'recent', label: 'Recently Trained' },
  { value: 'frequent', label: 'Most Trained' },
  { value: 'az', label: 'A–Z' },
];

export const HistoryExercisesView: React.FC<HistoryExercisesViewProps> = ({
  index,
  routineMap,
  prEvents,
  loading = false,
  todayStr,
  unitSystem = 'metric' as UnitSystem,
  distanceUnit = 'km' as DistanceUnit,
  exerciseSearch,
  onExerciseSearchChange,
  muscleFilter,
  onMuscleFilterChange,
  workoutTypeFilter,
  onWorkoutTypeFilterChange,
  frequencyFilter,
  onFrequencyFilterChange,
  exerciseSort,
  onExerciseSortChange,
  selectedExerciseId,
  onSelectExercise,
  chartRange,
  onChartRangeChange,
  chartMetric,
  onChartMetricChange,
  onClearAllFilters,
  onOpenSessionInSessions,
  ProgressionChart,
}) => {
  const muscleSelectId = React.useId();
  const workoutTypeSelectId = React.useId();
  const frequencySelectId = React.useId();
  const weightUnitLabel = getWeightUnitLabel(unitSystem);

  const listModel: HistoryExerciseListModel = React.useMemo(
    () =>
      selectHistoryExerciseListModel({
        index,
        routineMap,
        filters: {
          search: exerciseSearch,
          muscle: muscleFilter,
          workoutType: workoutTypeFilter,
          frequency: frequencyFilter,
          sort: exerciseSort,
        },
        todayStr,
        unitSystem,
        distanceUnit,
      }),
    [
      index,
      routineMap,
      exerciseSearch,
      muscleFilter,
      workoutTypeFilter,
      frequencyFilter,
      exerciseSort,
      todayStr,
      unitSystem,
      distanceUnit,
    ]
  );

  const detailModel: ExerciseDetailModel | null = React.useMemo(() => {
    if (!selectedExerciseId) return null;
    return selectExerciseDetailModel({
      index,
      exerciseDefinitionId: selectedExerciseId,
      range: chartRange,
      requestedMetric: chartMetric,
      routineMap,
      prEvents,
      todayStr,
      unitSystem,
    });
  }, [index, selectedExerciseId, chartRange, chartMetric, routineMap, prEvents, todayStr, unitSystem]);

  const hasActiveFilters =
    exerciseSearch.trim() !== '' ||
    muscleFilter !== 'all' ||
    workoutTypeFilter !== 'all' ||
    frequencyFilter !== 'all' ||
    exerciseSort !== 'recent';

  if (selectedExerciseId) {
    if (!detailModel) {
      return (
        <Stack spacing="lg">
          <div>
            <Button
              variant="secondary"
              size="sm"
              icon={<ArrowLeft size={14} />}
              onClick={() => {
                haptics.selection();
                onSelectExercise(null);
              }}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[36px] sm:min-w-0")}
            >
              Back to Exercises
            </Button>
          </div>
          {loading ? (
            <div
              data-testid="history-exercise-detail-loading"
              role="status"
              aria-busy="true"
              className={cn(
                "border p-6 flex flex-col items-center justify-center gap-3 text-center min-h-[140px]",
                SURFACE.recessed,
                BORDER.subtle,
                RADIUS.card
              )}
            >
              <div className="w-5 h-5 border-2 border-zinc-800 border-t-orange-500 rounded-full motion-safe:animate-spin [animation-duration:1s]" />
              <p className={TYPOGRAPHY.bodySecondary}>Loading exercise progression…</p>
            </div>
          ) : (
            <EmptyState
              icon={Dumbbell}
              title="No Completed History Found"
              description="This exercise does not have any completed workout sets recorded yet."
              action={{
                label: 'Return to Exercise Browser',
                onClick: () => onSelectExercise(null),
              }}
            />
          )}
        </Stack>
      );
    }

    const {
      entry,
      classification,
      availableMetrics,
      activeMetric,
      activeMetricConfig,
      chartPoints,
      allTimeHistoryRows,
      weightPR,
      e1RMPR,
      bestRepPerformance,
      bestAddedLoadPerformance,
    } = detailModel;

    const latestDate = allTimeHistoryRows[0]?.date || '—';
    const completedSessionsCount = allTimeHistoryRows.length;

    return (
      <Stack spacing="lg">
        {/* Back button + Exercise metadata header */}
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3">
            <Button
              variant="secondary"
              size="sm"
              icon={<ArrowLeft size={14} />}
              onClick={() => {
                haptics.selection();
                onSelectExercise(null);
              }}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[36px] sm:min-w-0")}
            >
              Back to Exercises
            </Button>
            <div className="flex items-center gap-2">
              {entry.resolvedExercise.archivedAt && (
                <Badge label="Archived" color="zinc" variant="outline" size="sm" dot={false} />
              )}
              <Badge
                label={entry.category}
                color={classification.capability === 'weighted' ? 'indigo' : 'emerald'}
                variant="subtle"
                size="md"
                dot={false}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <h2 className={cn(TYPOGRAPHY.titleSection, "text-white break-words")}>
              {entry.name}
            </h2>
            <div className={cn(TYPOGRAPHY.metadata, "flex flex-wrap items-center gap-x-2.5 gap-y-1 text-zinc-400 tabular-nums")}>
              <span>Target: {entry.resolvedExercise.target || 'General'}</span>
              {entry.resolvedExercise.equipment && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>Equipment: {entry.resolvedExercise.equipment}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span>
                {completedSessionsCount}{' '}
                {completedSessionsCount === 1 ? 'completed session' : 'completed sessions'}
              </span>
              <span aria-hidden="true">·</span>
              <span>Last trained {latestDate}</span>
            </div>
            {classification.capability === 'bodyweight_assisted' && (
              <p className={cn(TYPOGRAPHY.helperText, "text-zinc-400 pt-0.5")}>
                {classification.isAssisted
                  ? 'Assisted movement: tracking rep progression without full-system e1RM or load PRs.'
                  : classification.hasMeaningfulAddedLoad
                  ? 'Bodyweight movement with added load logs: tracking reps and added belt/vest load separately from full bodyweight e1RM.'
                  : 'Bodyweight movement: tracking rep progression cleanly without synthetic kg volume or e1RM.'}
              </p>
            )}
            {classification.capability === 'duration' && (
              <p className={cn(TYPOGRAPHY.helperText, "text-zinc-400 pt-0.5")}>
                Duration-tracked movement: strength tonnage, weight PR, and e1RM metrics are excluded.
              </p>
            )}
            {classification.capability === 'distance' && (
              <p className={cn(TYPOGRAPHY.helperText, "text-zinc-400 pt-0.5")}>
                Distance-tracked movement: strength tonnage, weight PR, and e1RM metrics are excluded.
              </p>
            )}
            {(classification.capability === 'unknown' || classification.isUnknown === true) && (
              <p className={cn(TYPOGRAPHY.helperText, "text-zinc-400 pt-0.5")}>
                Classification unavailable: raw session history is retained without inferred strength metrics or PRs.
              </p>
            )}
          </div>
        </div>

        {/* Canonical Lifetime Records */}
        <Grid cols={1} colsMd={2} gap="md">
          {classification.capability === 'weighted' ? (
            <>
              <StatCard
                label="Weight PR"
                value={weightPR ? Math.round(convertWeightForDisplay(weightPR.weight, unitSystem) * 10) / 10 : null}
                unit={weightUnitLabel}
                accent={weightPR ? 'orange' : 'zinc'}
                icon={Trophy}
                isUnavailable={!weightPR}
                unavailableLabel="No Load Logged"
                sublabel={
                  weightPR
                    ? `× ${weightPR.reps} reps · ${weightPR.date}`
                    : 'Log a weighted completed set'
                }
              />
              <StatCard
                label="Estimated 1RM PR"
                value={e1RMPR ? Math.round(convertWeightForDisplay(e1RMPR.maxEpley, unitSystem) * 10) / 10 : null}
                unit={weightUnitLabel}
                accent={e1RMPR ? 'indigo' : 'zinc'}
                icon={Sparkles}
                isUnavailable={!e1RMPR}
                unavailableLabel="No e1RM Logged"
                sublabel={
                  e1RMPR
                    ? `${e1RMPR.setDetail} · ${e1RMPR.date}`
                    : 'Requires positive weight & reps'
                }
              />
            </>
          ) : classification.capability === 'bodyweight_assisted' ? (
            <>
              <StatCard
                label="Best Recorded Set"
                value={bestRepPerformance ? bestRepPerformance.reps : null}
                unit="reps"
                accent={bestRepPerformance ? 'emerald' : 'zinc'}
                icon={TrendingUp}
                isUnavailable={!bestRepPerformance}
                unavailableLabel="No Reps Logged"
                sublabel={
                  bestRepPerformance
                    ? `Highest completed reps · ${bestRepPerformance.date}`
                    : 'Log completed reps'
                }
              />
              {classification.hasMeaningfulAddedLoad && bestAddedLoadPerformance ? (
                <StatCard
                  label="Peak Added Load"
                  value={`+${Math.round(convertWeightForDisplay(bestAddedLoadPerformance.weight, unitSystem) * 10) / 10}`}
                  unit={weightUnitLabel}
                  accent="indigo"
                  icon={Dumbbell}
                  sublabel={`× ${bestAddedLoadPerformance.reps} reps · ${bestAddedLoadPerformance.date}`}
                />
              ) : (
                <StatCard
                  label="Completed Sessions"
                  value={completedSessionsCount}
                  accent="zinc"
                  icon={CalendarIcon}
                  sublabel={`Last trained · ${latestDate}`}
                />
              )}
            </>
          ) : (
            <>
              <StatCard
                label="Completed Sessions"
                value={completedSessionsCount}
                accent="zinc"
                icon={CalendarIcon}
                sublabel={`Last trained · ${latestDate}`}
              />
              <StatCard
                label="Strength PRs"
                value={null}
                accent="zinc"
                icon={Trophy}
                isUnavailable
                unavailableLabel="Not Applicable"
                sublabel={
                  classification.capability === 'duration'
                    ? 'Excluded for duration exercises'
                    : classification.capability === 'distance'
                    ? 'Excluded for distance exercises'
                    : 'Exercise classification unavailable'
                }
              />
            </>
          )}
        </Grid>

        {/* Progression Chart Section */}
        <Section
          eyebrow="Performance Trend"
          eyebrowColor="indigo"
          title="Progression Chart"
          padding="section"
        >
          {availableMetrics.length > 0 && activeMetric !== null && activeMetricConfig !== null ? (
            <Stack spacing="md">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <SegmentedControl
                  options={availableMetrics.map((m) => ({
                    value: m.value,
                    label: m.shortLabel,
                  }))}
                  value={activeMetric}
                  onChange={(val) => {
                    haptics.selection();
                    onChartMetricChange(val);
                  }}
                  accent="indigo"
                  size="sm"
                  label="Progression metric"
                  className="overflow-x-auto scrollbar-none"
                />

                <SegmentedControl
                  options={CHART_RANGE_OPTIONS}
                  value={chartRange}
                  onChange={(val) => {
                    haptics.selection();
                    onChartRangeChange(val);
                  }}
                  accent="orange"
                  size="sm"
                  label="Progression time range"
                  className="self-start sm:self-auto"
                />
              </div>

              {chartPoints.length > 0 ? (
                <Suspense
                  fallback={
                    <div
                      className={cn(
                        "h-44 sm:h-52 w-full border flex items-center justify-center",
                        SURFACE.recessed,
                        BORDER.subtle,
                        RADIUS.card
                      )}
                      aria-busy="true"
                    >
                      <div className="w-5 h-5 border-2 border-zinc-800 border-t-orange-500 rounded-full motion-safe:animate-spin [animation-duration:1s]" />
                    </div>
                  }
                >
                  <ProgressionChart
                    exerciseName={entry.name}
                    points={chartPoints}
                    metricConfig={activeMetricConfig}
                  />
                </Suspense>
              ) : (
                <div
                  className={cn(
                    "h-36 w-full border flex flex-col items-center justify-center text-center px-4",
                    SURFACE.recessed,
                    BORDER.standard,
                    RADIUS.card
                  )}
                >
                  <p className={cn(TYPOGRAPHY.bodySecondary, "text-zinc-300 font-medium")}>
                    No qualifying {activeMetricConfig.label.toLowerCase()} data points in the selected{' '}
                    {chartRange === 'all' ? 'all-time' : chartRange.toUpperCase()} window.
                  </p>
                  <p className={cn(TYPOGRAPHY.helperText, "mt-1")}>
                    {chartRange !== 'all'
                      ? 'Switch to ALL or another metric to inspect earlier logged sets.'
                      : 'Log completed sets with valid values to plot progression.'}
                  </p>
                </div>
              )}
            </Stack>
          ) : (
            <div
              className={cn(
                "h-32 w-full border flex flex-col items-center justify-center text-center px-4",
                SURFACE.recessed,
                BORDER.standard,
                RADIUS.card
              )}
            >
              <p className={cn(TYPOGRAPHY.bodySecondary, "text-zinc-300 font-medium")}>
                Progression chart unavailable for this exercise type.
              </p>
              <p className={cn(TYPOGRAPHY.helperText, "mt-1")}>
                {classification.capability === 'duration'
                  ? 'Duration-tracked exercises do not generate weight, tonnage, or e1RM charts.'
                  : classification.capability === 'distance'
                  ? 'Distance-tracked exercises do not generate weight, tonnage, or e1RM charts.'
                  : 'Complete exercise classification metadata is required before plotting strength metrics.'}
              </p>
            </div>
          )}
        </Section>

        {/* All-Time History Timeline (unfiltered by chartRange, newest first) */}
        <Section
          eyebrow="All-Time Completed Sessions"
          eyebrowColor="zinc"
          title={`Session History (${allTimeHistoryRows.length})`}
          padding="none"
        >
          <div className="space-y-2.5" data-testid="exercise-all-time-history">
            {allTimeHistoryRows.map((row, idx) => {
              const metricDisplay =
                activeMetricConfig !== null && row.metricValue !== null
                  ? activeMetricConfig.unit === 'reps'
                    ? `${Math.round(row.metricValue)} reps`
                    : `${activeMetric === 'maxAddedLoad' ? '+' : ''}${Math.round(row.metricValue * 10) / 10}${activeMetricConfig.unit}`
                  : `${row.doneSetsCount} sets`;

              return (
                <button
                  key={`${row.logId}_${idx}`}
                  type="button"
                  onClick={() => {
                    haptics.selection();
                    onOpenSessionInSessions(row.logId, row.date, entry.exerciseDefinitionId);
                  }}
                  className={cn(
                    "w-full text-left border p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer",
                    CONTROL_HEIGHT.touchTarget,
                    RADIUS.card,
                    SURFACE.default,
                    BORDER.interactive,
                    INTERACTIVE.hover,
                    TRANSITION.colors,
                    FOCUS.visible,
                    row.hasPR && SEMANTIC_PALETTE.orange.borderSubtle
                  )}
                >
                  <div className="space-y-1.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={cn(TYPOGRAPHY.metadata, "text-zinc-300 font-bold tabular-nums")}>
                        {row.date}
                      </span>
                      <span aria-hidden="true" className="text-zinc-600">·</span>
                      <span className="text-xs font-semibold text-white break-words">
                        {row.workoutName}
                      </span>
                      {row.prBadgeLabel && (
                        <Badge label={row.prBadgeLabel} color="orange" size="sm" dot={false} />
                      )}
                      {row.hasConflictingAssignmentEligibility && (
                        <Badge label="Mixed metadata" color="zinc" size="sm" dot={false} />
                      )}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {(() => {
                        const renderSetChip = (
                          s: typeof row.sets[number],
                          key: string,
                          opts: {
                            isExplicitlyUnknown: boolean;
                            hasLegacyNoMetadata: boolean;
                            trackingMode?: string | null;
                            loadMode?: string | null;
                            isWeighted: boolean;
                          }
                        ) => {
                          const weightNum = parseStrictWeight(s.weight, 0.0001, 5000) ?? 0;
                          const trackingMode = opts.isExplicitlyUnknown
                            ? null
                            : opts.hasLegacyNoMetadata
                            ? (opts.trackingMode ?? entry.resolvedExercise.trackingMode)
                            : opts.trackingMode;
                          const isAssistedRow = opts.isExplicitlyUnknown
                            ? false
                            : opts.hasLegacyNoMetadata
                            ? (opts.loadMode ? opts.loadMode === 'assistance' : classification.isAssisted)
                            : opts.loadMode === 'assistance';
                          const label = opts.isExplicitlyUnknown
                            ? weightNum > 0
                              ? `${formatWeight(weightNum, unitSystem)}×${s.reps || '0'}`
                              : `${s.reps || '0'}r`
                            : trackingMode === 'duration' && typeof s.durationSeconds === 'number'
                            ? formatDurationSeconds(s.durationSeconds)
                            : trackingMode === 'distance' && typeof s.distanceMeters === 'number'
                            ? formatDistance(s.distanceMeters, distanceUnit)
                            : opts.isWeighted
                            ? weightNum > 0
                              ? `${formatWeight(weightNum, unitSystem)}×${s.reps || '0'}`
                              : `${s.reps || '0'}r`
                            : weightNum > 0 && !isAssistedRow
                            ? `+${formatWeight(weightNum, unitSystem)}×${s.reps || '0'}`
                            : `${s.reps || '0'}r`;
                          return (
                            <span
                              key={key}
                              className={cn(
                                "px-2 py-0.5 border text-zinc-300 tabular-nums",
                                SURFACE.recessed,
                                BORDER.standard,
                                RADIUS.badge,
                                TYPOGRAPHY.micro
                              )}
                            >
                              {label}
                            </span>
                          );
                        };

                        if (
                          row.hasConflictingAssignmentEligibility &&
                          row.assignmentSegments &&
                          row.assignmentSegments.length > 0
                        ) {
                          return row.assignmentSegments
                            .filter((seg) => seg.doneSetsCount > 0)
                            .flatMap((seg, segIdx) => {
                              const segUnknown =
                                seg.hasValidMetadata === false || seg.metricSource === 'unknown';
                              return seg.sets.map((s, sIdx) =>
                                renderSetChip(s, `${seg.assignmentId || segIdx}-${s.id || sIdx}`, {
                                  isExplicitlyUnknown: segUnknown,
                                  hasLegacyNoMetadata: false,
                                  trackingMode: seg.trackingMode,
                                  loadMode: seg.loadMode,
                                  isWeighted:
                                    seg.metricEligibility.supportsE1RM &&
                                    seg.metricEligibility.supportsWeightPR,
                                })
                              );
                            });
                        }

                        const isRowExplicitlyUnknown =
                          row.hasValidMetadata === false || row.metricSource === 'unknown';
                        const hasLegacyNoMetadata = row.hasSessionMetadata === false;
                        const isWeightedRow = isRowExplicitlyUnknown
                          ? false
                          : hasLegacyNoMetadata
                          ? (row.isWeightedEligible ?? classification.capability === 'weighted')
                          : Boolean(row.isWeightedEligible);

                        return row.sets.map((s, sIdx) =>
                          renderSetChip(s, s.id || String(sIdx), {
                            isExplicitlyUnknown: isRowExplicitlyUnknown,
                            hasLegacyNoMetadata,
                            trackingMode: row.trackingMode,
                            loadMode: row.loadMode,
                            isWeighted: isWeightedRow,
                          })
                        );
                      })()}
                    </div>
                  </div>

                  <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-zinc-800/60">
                    <div className="text-left sm:text-right tabular-nums">
                      <div className={cn("font-mono text-sm font-bold", row.hasPR ? "text-orange-400" : "text-white")}>
                        {metricDisplay}
                      </div>
                      {!(row.hasValidMetadata === false || row.metricSource === 'unknown') &&
                        (row.hasSessionMetadata === false
                          ? (row.isWeightedEligible ?? classification.capability === 'weighted')
                          : Boolean(row.isWeightedEligible)) &&
                        row.volume > 0 && (
                          <div className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                            Vol: {formatCompactTonnage(row.volume, unitSystem, true)}
                          </div>
                        )}
                    </div>
                    <ChevronRight size={16} aria-hidden="true" className="text-zinc-400 shrink-0" />
                  </div>
                </button>
              );
            })}
          </div>
        </Section>
      </Stack>
    );
  }

  // Exercise Browser View
  return (
    <Stack spacing="lg">
      {/* Search + Filters */}
      <div className={cn("border p-4 sm:p-5 space-y-4", SURFACE.recessed, BORDER.standard, RADIUS.card)}>
        <Input
          type="search"
          placeholder="Search exercises, muscle group or equipment…"
          aria-label="Search completed exercises"
          value={exerciseSearch}
          onChange={(e) => onExerciseSearchChange(e.target.value)}
          leftIcon={<Search size={18} />}
          rightIcon={
            exerciseSearch ? (
              <Button
                variant="ghost"
                size="icon"
                onClick={() => onExerciseSearchChange('')}
                className="relative after:content-[''] after:absolute after:-inset-0.5 text-zinc-400 hover:text-white"
                aria-label="Clear exercise search"
                icon={<X size={14} />}
              />
            ) : undefined
          }
        />

        <Grid cols={1} colsMd={3} gap="sm">
          <div className="flex flex-col gap-1.5">
            <label htmlFor={muscleSelectId} className={TYPOGRAPHY.label}>
              Muscle Group
            </label>
            <DropdownSelect
              id={muscleSelectId}
              ariaLabel="Filter by muscle group"
              value={muscleFilter}
              onChange={(val) => {
                haptics.selection();
                onMuscleFilterChange(val);
              }}
              options={[
                { value: 'all', label: 'All Muscles' },
                ...MUSCLE_CATEGORIES.filter(
                  (cat) => listModel.availableMuscles.includes(cat) || muscleFilter === cat
                ).map((cat) => ({ value: cat, label: cat })),
              ]}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={workoutTypeSelectId} className={TYPOGRAPHY.label}>
              Workout Type
            </label>
            <DropdownSelect
              id={workoutTypeSelectId}
              ariaLabel="Filter by workout type"
              value={workoutTypeFilter}
              onChange={(val) => {
                haptics.selection();
                onWorkoutTypeFilterChange(val);
              }}
              options={[
                { value: 'all', label: 'All Workout Types' },
                ...(workoutTypeFilter !== 'all' &&
                !listModel.availableWorkoutTypes.includes(workoutTypeFilter)
                  ? [...listModel.availableWorkoutTypes, workoutTypeFilter]
                  : listModel.availableWorkoutTypes
                ).map((wt) => {
                  const formatted = formatWorkoutTypeLabel(wt);
                  return {
                    value: wt,
                    label:
                      wt === 'unresolved'
                        ? formatted
                        : `${formatted.charAt(0).toUpperCase()}${formatted.slice(1)}`,
                  };
                }),
              ]}
            />
          </div>

          <div className="flex flex-col gap-1.5">
            <label htmlFor={frequencySelectId} className={TYPOGRAPHY.label}>
              90-Day Frequency
            </label>
            <DropdownSelect
              id={frequencySelectId}
              ariaLabel="Filter by 90-day frequency"
              value={frequencyFilter}
              onChange={(val) => {
                haptics.selection();
                onFrequencyFilterChange(val as HistoryFrequencyFilter);
              }}
              options={[
                { value: 'all', label: 'All Frequencies (90d)' },
                { value: '4plus', label: '4+ sessions' },
                { value: '1to3', label: '1–3 sessions' },
                { value: '0', label: 'No sessions (90d)' },
              ]}
            />
          </div>
        </Grid>

        <div className={cn("flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t", BORDER.subtle)}>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className={cn(TYPOGRAPHY.metadata, "text-zinc-300 tabular-nums")} data-testid="exercise-result-count">
              {listModel.items.length} of {listModel.totalExercisesCount}{' '}
              {listModel.totalExercisesCount === 1 ? 'exercise' : 'exercises'}
            </span>
            {hasActiveFilters && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => {
                  haptics.selection();
                  onClearAllFilters();
                }}
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0 text-orange-400")}
              >
                Clear All Filters
              </Button>
            )}
          </div>

          <SegmentedControl
            options={SORT_OPTIONS}
            value={exerciseSort}
            onChange={(val) => {
              haptics.selection();
              onExerciseSortChange(val);
            }}
            accent="orange"
            size="sm"
            label="Sort exercises"
            className="overflow-x-auto scrollbar-none"
          />
        </div>
      </div>

      {/* Exercise Results */}
      {listModel.totalExercisesCount === 0 ? (
        loading ? (
          <div
            data-testid="history-exercises-loading"
            role="status"
            aria-busy="true"
            className={cn(
              "border p-6 flex flex-col items-center justify-center gap-3 text-center min-h-[140px]",
              SURFACE.recessed,
              BORDER.subtle,
              RADIUS.card
            )}
          >
            <div className="w-5 h-5 border-2 border-zinc-800 border-t-orange-500 rounded-full motion-safe:animate-spin [animation-duration:1s]" />
            <p className={TYPOGRAPHY.bodySecondary}>Loading exercise history…</p>
          </div>
        ) : (
          <EmptyState
            icon={Dumbbell}
            title="No Completed Exercises Yet"
            description="Finish a workout with completed sets to unlock searchable per-exercise progression charts and records."
          />
        )
      ) : listModel.items.length === 0 ? (
        <EmptyState
          icon={Search}
          title="No Matching Exercises"
          description="No exercises match the active search or filters. Clear filters to view all trained movements."
          action={{
            label: 'Clear All Filters',
            onClick: onClearAllFilters,
          }}
        />
      ) : (
        <div className="space-y-2.5" data-testid="history-exercise-list">
          {listModel.items.map((item) => (
            <button
              key={item.exerciseDefinitionId}
              type="button"
              data-history-exercise-item={item.exerciseDefinitionId}
              onClick={() => {
                haptics.selection();
                onSelectExercise(item.exerciseDefinitionId);
              }}
              className={cn(
                "w-full text-left border p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 cursor-pointer",
                CONTROL_HEIGHT.touchTarget,
                RADIUS.card,
                SURFACE.default,
                BORDER.interactive,
                INTERACTIVE.hover,
                TRANSITION.colors,
                FOCUS.visible
              )}
            >
              <div className="space-y-1.5 min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className={cn(TYPOGRAPHY.titleSubsection, "text-white break-words")}>
                    {item.name}
                  </h3>
                  <Badge label={item.category} color="zinc" variant="outline" size="sm" dot={false} />
                  {item.archivedAt && (
                    <Badge label="Archived" color="zinc" variant="outline" size="sm" dot={false} />
                  )}
                </div>

                <div className={cn(TYPOGRAPHY.metadata, "flex flex-wrap items-center gap-x-2.5 gap-y-1 text-zinc-400 tabular-nums")}>
                  <span>{item.target}</span>
                  {item.equipment && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{item.equipment}</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>Last: {item.lastCompletedDisplayDate}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {item.completedSessionCount} {item.completedSessionCount === 1 ? 'session' : 'sessions'}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-zinc-800/60">
                <div className="text-left sm:text-right tabular-nums">
                  <div className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>Latest Completed</div>
                  <div className="font-mono text-sm font-bold text-emerald-400">
                    {item.latestPerformanceLabel}
                  </div>
                </div>
                <ChevronRight size={16} aria-hidden="true" className="text-zinc-400 shrink-0" />
              </div>
            </button>
          ))}
        </div>
      )}
    </Stack>
  );
};
