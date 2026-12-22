import React from 'react';
import { format } from 'date-fns';
import {
  Clock,
  Dumbbell,
  TrendingUp,
  ArrowRight,
  X,
  CheckCircle2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { WORKOUT_COLORS } from '../../utils/fitnessHelpers';
import {
  countSessionSetRows,
  isCompletedSession,
  SetRowCounts,
} from '../../utils/fitnessCalculations';
import { selectSessionExternalVolume } from '../../utils/fitnessDerivedSelectors';
import { formatCompactTonnage } from '../../utils/unitConversion';
import {
  DistanceUnit,
  Routine,
  RoutineExercise,
  SessionLog,
  UnitSystem,
} from '../../types/fitness';
import { ResolvedExerciseMeta } from '../../utils/exerciseResolver';
import { ScheduledDayState } from '../../utils/programSchedule';
import { HistoryNavigationTarget } from '../../types/tabViewState';
import { haptics } from '../../utils/haptics';
import { cn } from '../../lib/utils';
import { CalendarDayBreakdown } from './CalendarDayBreakdown';
import {
  SectionHeader,
  StatCard,
  EmptyState,
  Badge,
  Card,
  Button,
  Grid,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  SEMANTIC_COLORS,
  DURATION,
  MOTION_CONFIG,
  TRANSITION,
  CONTROL_HEIGHT,
  FOCUS,
} from '../ui';

interface CalendarDayDetailPanelProps {
  selectedDate: Date | null;
  selectedDateStr: string | null;
  selectedDateLogs: SessionLog[];
  selectedLog: SessionLog | null;
  selectedLogIsFuture: boolean;
  selectedLogIsCompleted: boolean;
  selectedLogCounts: SetRowCounts;
  selectedLogVolume: number;
  isSelectedDateFuture: boolean;
  isSelectedDateToday: boolean;
  isSelectedDatePast: boolean;
  expectedWoForSelected: Routine | null;
  selectedDayState: ScheduledDayState | null;
  isSelectedScheduledRest: boolean;
  effectiveRoutineMap: Map<string, Routine>;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  assignmentMap: Map<string, RoutineExercise>;
  resolveExerciseMeta: (id: string) => ResolvedExerciseMeta;
  dayCompletedCount: number;
  dayIncompleteCount: number;
  dayTotalCompletedVolume: number;
  dayTotalCompletedSets: number;
  dayTotalCompletedWorkingSets: number;
  unitSystem: UnitSystem;
  unitLabel: string;
  distanceUnit: DistanceUnit;
  shouldReduceMotion: boolean | null;
  onClose: () => void;
  onSelectLogId: (logId: string) => void;
  onNavigateToHistory?: (target?: string | HistoryNavigationTarget) => void;
  onStartWorkout?: (workoutId: string) => void;
}

export const CalendarDayDetailPanel: React.FC<CalendarDayDetailPanelProps> = ({
  selectedDate,
  selectedDateStr,
  selectedDateLogs,
  selectedLog,
  selectedLogIsFuture,
  selectedLogIsCompleted,
  selectedLogCounts,
  selectedLogVolume,
  isSelectedDateFuture,
  isSelectedDateToday,
  isSelectedDatePast,
  expectedWoForSelected,
  selectedDayState,
  isSelectedScheduledRest,
  effectiveRoutineMap,
  exerciseMetaById,
  assignmentMap,
  resolveExerciseMeta,
  dayCompletedCount,
  dayIncompleteCount,
  dayTotalCompletedVolume,
  dayTotalCompletedSets,
  dayTotalCompletedWorkingSets,
  unitSystem,
  unitLabel,
  distanceUnit,
  shouldReduceMotion,
  onClose,
  onSelectLogId,
  onNavigateToHistory,
  onStartWorkout,
}) => (
  <AnimatePresence>
    {selectedDate ? (
      <motion.div
        key={selectedDateStr || 'detail'}
        initial={shouldReduceMotion ? false : MOTION_CONFIG.calendarPanel.initial}
        animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.calendarPanel.animate}
        exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.calendarPanel.exit}
        transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.calendarPanel.transition}
        className="w-full lg:w-96 flex flex-col"
      >
        <Card variant="standard" surface="subtle" padding="none" className="overflow-hidden h-full flex flex-col">
          {/* Header */}
          <div className={cn("p-5 border-b", BORDER.standard, SURFACE.subtle)}>
            <div className="flex justify-between items-start mb-2">
              <SectionHeader
                eyebrow="Day Overview"
                eyebrowColor="zinc"
                title={format(selectedDate, 'EEEE')}
                description={format(selectedDate, 'MMMM do, yyyy')}
              />
              <Button
                variant="ghost"
                size="icon"
                icon={<X size={14} />}
                onClick={() => {
                  haptics.selection();
                  onClose();
                }}
                aria-label="Close Details"
                title="Close Details"
              />
            </div>

            {/* Status Badges in Header */}
            <div className="pt-2 flex flex-wrap gap-2 items-center">
              {selectedLog ? (
                <>
                  <Badge
                    label={
                      selectedLogIsFuture
                        ? 'FUTURE / EXCLUDED'
                        : selectedLogIsCompleted
                          ? 'COMPLETED SESSION'
                          : `PARTIAL (${selectedLogCounts.completedSetRows}/${selectedLogCounts.eligibleSetRows || selectedLogCounts.completedSetRows} SETS)`
                    }
                    color={selectedLogIsFuture ? 'zinc' : selectedLogIsCompleted ? 'emerald' : 'amber'}
                    variant="subtle"
                    size="md"
                  />
                  {selectedDateLogs.length > 1 && (
                    <Badge
                      label={`${selectedDateLogs.length} SESSIONS LOGGED`}
                      color="zinc"
                      variant="subtle"
                      size="md"
                    />
                  )}
                  {isSelectedDateToday && (
                    <Badge label="TODAY" color="orange" variant="subtle" size="md" />
                  )}
                </>
              ) : (isSelectedDateFuture || isSelectedDateToday) && isSelectedScheduledRest ? (
                <Badge
                  label="SCHEDULED REST"
                  colorOverride={WORKOUT_COLORS.rest}
                  variant="subtle"
                />
              ) : (isSelectedDateFuture || isSelectedDateToday) && expectedWoForSelected ? (
                <Badge
                  label={
                    isSelectedDateToday
                      ? `TODAY: ${expectedWoForSelected.name}`
                      : `UPCOMING: ${expectedWoForSelected.name}`
                  }
                  colorOverride={WORKOUT_COLORS[expectedWoForSelected.type] || SEMANTIC_COLORS.zinc}
                  variant="subtle"
                />
              ) : isSelectedDatePast && isSelectedScheduledRest ? (
                <Badge
                  label="SCHEDULED REST"
                  colorOverride={WORKOUT_COLORS.rest}
                  variant="subtle"
                />
              ) : isSelectedDatePast && expectedWoForSelected ? (
                <Badge
                  label={`MISSED: ${expectedWoForSelected.name}`}
                  color="red"
                  variant="subtle"
                />
              ) : (
                <Badge label="OFF-PROTOCOL" color="zinc" variant="subtle" />
              )}
            </div>
          </div>

          {/* Scrollable Content Area: PRIMARY Exercise List, SECONDARY Stats below */}
          <div className="flex-1 p-5 overflow-y-auto space-y-5">
            {/* Multi-session picker when more than one session exists on this date */}
            {selectedDateLogs.length > 1 && (
              <div className="space-y-2" data-testid="calendar-session-picker">
                <span className={cn(TYPOGRAPHY.label, "block")}>
                  Sessions on this date ({selectedDateLogs.length})
                </span>
                <div className="space-y-1.5">
                  {selectedDateLogs.map((logItem, idx) => {
                    const rId = logItem.routineId || (logItem as { workoutId?: string }).workoutId || '';
                    const wo = rId ? effectiveRoutineMap.get(rId) : undefined;
                    const snapName = logItem.routineSnapshot?.name?.trim();
                    const hasRealSnap = Boolean(snapName) && snapName !== 'Archived / Removed Routine';
                    const itemName = hasRealSnap ? snapName! : (wo?.name || `Session ${idx + 1}`);
                    const itemIsFuture = isSelectedDateFuture;
                    const itemCompleted = !itemIsFuture && isCompletedSession(logItem);
                    const itemCounts = countSessionSetRows(logItem);
                    const itemVol = itemIsFuture
                      ? 0
                      : selectSessionExternalVolume(logItem, exerciseMetaById);
                    const isActive = selectedLog?.id === logItem.id;
                    return (
                      <button
                        key={logItem.id || `sess-${idx}`}
                        type="button"
                        onClick={() => {
                          haptics.selection();
                          onSelectLogId(logItem.id);
                        }}
                        aria-pressed={isActive}
                        className={cn(
                          "w-full text-left border px-3 py-2 flex items-center justify-between gap-2 cursor-pointer",
                          RADIUS.button,
                          TRANSITION.colors,
                          FOCUS.visible,
                          isActive
                            ? cn(SURFACE.default, BORDER.strong, "text-white")
                            : cn(SURFACE.recessed, BORDER.subtle, "text-zinc-300 hover:text-white")
                        )}
                      >
                        <div className="min-w-0">
                          <span className="text-xs font-semibold block truncate">{itemName}</span>
                          <span className={cn(TYPOGRAPHY.caption, "tabular-nums block")}>
                            {itemIsFuture
                              ? 'Future-dated · excluded'
                              : itemCompleted
                                ? `${itemCounts.completedSetRows} sets (${itemCounts.completedWorkingSets} working)`
                                : `${itemCounts.completedSetRows}/${itemCounts.eligibleSetRows || itemCounts.completedSetRows} sets · Partial`}
                            {!itemIsFuture && itemVol > 0 ? ` · ${formatCompactTonnage(itemVol, unitSystem)} ${unitLabel}` : ''}
                          </span>
                        </div>
                        <Badge
                          label={itemIsFuture ? 'FUTURE / EXCLUDED' : itemCompleted ? 'COMPLETE' : 'PARTIAL'}
                          color={itemIsFuture ? 'zinc' : itemCompleted ? 'emerald' : 'amber'}
                          variant="subtle"
                          size="sm"
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <CalendarDayBreakdown
              selectedLog={selectedLog}
              selectedLogIsFuture={selectedLogIsFuture}
              isSelectedDateFuture={isSelectedDateFuture}
              isSelectedDateToday={isSelectedDateToday}
              isSelectedDatePast={isSelectedDatePast}
              expectedWoForSelected={expectedWoForSelected}
              selectedDayState={selectedDayState}
              isSelectedScheduledRest={isSelectedScheduledRest}
              assignmentMap={assignmentMap}
              resolveExerciseMeta={resolveExerciseMeta}
              unitSystem={unitSystem}
              unitLabel={unitLabel}
              distanceUnit={distanceUnit}
              onStartWorkout={onStartWorkout}
            />

            {/* 5. SECONDARY SECTION: Per-Session Stats (strictly from the selected SessionLog) */}
            {selectedLog && (
              <div className={cn("space-y-3 pt-3 border-t", BORDER.standard)}>
                <div className="flex items-center justify-between gap-2">
                  <span className={cn(TYPOGRAPHY.label, "block")}>
                    {selectedLogIsFuture
                      ? 'Future-Dated Log'
                      : selectedLogIsCompleted
                        ? 'Session Summary'
                        : 'Partial Session Summary'}
                  </span>
                  {selectedLogIsFuture ? (
                    <span className={cn(TYPOGRAPHY.caption, "text-zinc-400")}>
                      Excluded from completed totals &amp; analytics
                    </span>
                  ) : !selectedLogIsCompleted ? (
                    <span className={cn(TYPOGRAPHY.caption, "text-amber-400")}>
                      Excluded from lifetime analytics
                    </span>
                  ) : null}
                </div>
                {selectedLogIsFuture ? (
                  <div
                    className={cn("p-3 border", SURFACE.recessed, BORDER.subtle, RADIUS.button)}
                    data-testid="calendar-future-excluded-notice"
                  >
                    <p className={cn(TYPOGRAPHY.helperText, "text-zinc-300")}>
                      Future-dated sessions are excluded from completed Day Totals, volume, executed-set summaries, and lifetime analytics.
                    </p>
                  </div>
                ) : (
                  <>
                    <Grid cols={1} colsSm={3} gap="sm" data-testid="calendar-session-summary">
                      <StatCard
                        label={selectedLogIsCompleted ? 'Session Volume' : 'Recorded Vol.'}
                        value={selectedLogVolume}
                        formatValue={(v) => formatCompactTonnage(v, unitSystem)}
                        unit={unitLabel}
                        accent={selectedLogIsCompleted ? 'zinc' : 'amber'}
                        icon={TrendingUp}
                        size="standard"
                        sublabel="External working sets"
                      />
                      <StatCard
                        label="Duration"
                        value={selectedLog.durationMinutes ?? 0}
                        unit="min"
                        accent="zinc"
                        icon={Clock}
                        size="standard"
                      />
                      <StatCard
                        label="Sets Done"
                        value={`${selectedLogCounts.completedSetRows}/${selectedLogCounts.eligibleSetRows || selectedLogCounts.completedSetRows}`}
                        accent="zinc"
                        icon={CheckCircle2}
                        size="standard"
                        sublabel={`Incl. warm-ups · ${selectedLogCounts.completedWorkingSets} working`}
                      />
                    </Grid>

                    {/* Combined Day Total — shown separately only when multiple sessions exist on this date */}
                    {selectedDateLogs.length > 1 && (
                      <div
                        className={cn("p-3 border space-y-2", SURFACE.recessed, BORDER.subtle, RADIUS.button)}
                        data-testid="calendar-day-total"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-300")}>Day Total</span>
                          <span className={cn(TYPOGRAPHY.caption, "tabular-nums text-zinc-400")}>
                            {dayCompletedCount} completed
                            {dayIncompleteCount > 0 ? ` · ${dayIncompleteCount} partial` : ''}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs tabular-nums">
                          <div>
                            <span className={cn(TYPOGRAPHY.caption, "block")}>Completed Volume</span>
                            <span className="font-mono font-bold text-white">
                              {formatCompactTonnage(dayTotalCompletedVolume, unitSystem)} {unitLabel}
                            </span>
                          </div>
                          <div>
                            <span className={cn(TYPOGRAPHY.caption, "block")}>Completed Sets</span>
                            <span className="font-mono font-bold text-white">
                              {dayTotalCompletedSets} ({dayTotalCompletedWorkingSets} working)
                            </span>
                          </div>
                        </div>
                        <p className={cn(TYPOGRAPHY.helperText)}>
                          Includes completed sessions only; warm-ups are included in Completed Sets.
                        </p>
                      </div>
                    )}
                  </>
                )}

                {/* View Full Log Button inside detail panel */}
                {onNavigateToHistory && (
                  <Button
                    variant="outline"
                    size="md"
                    fullWidth
                    rightIcon={<ArrowRight size={14} className="text-zinc-400" />}
                    onClick={() => {
                      haptics.selection();
                      onNavigateToHistory(
                        selectedLog
                          ? { date: selectedDateStr || selectedLog.date, logId: selectedLog.id }
                          : (selectedDateStr || undefined)
                      );
                    }}
                    className={cn("mt-2", CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
                  >
                    View Full Log In History
                  </Button>
                )}
              </div>
            )}
          </div>
        </Card>
      </motion.div>
    ) : (
      <motion.div
        key="placeholder"
        initial={shouldReduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={shouldReduceMotion ? undefined : { opacity: 0 }}
        transition={shouldReduceMotion ? { duration: 0 } : { duration: DURATION.standard / 1000 }}
        className="hidden lg:flex flex-col w-96"
      >
        <Card variant="standard" padding="section" className="h-full flex items-center justify-center min-h-[380px]">
          <EmptyState
            icon={Dumbbell}
            title="Session Details"
            description="Select any date on the calendar to view workout breakdown and performance logs"
            size="hero"
          />
        </Card>
      </motion.div>
    )}
  </AnimatePresence>
);
