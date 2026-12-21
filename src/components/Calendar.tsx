import React, { useState, useMemo } from 'react';
import { format, isSameMonth, isSameDay, addMonths, subMonths, isAfter, startOfDay } from 'date-fns';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Dumbbell,
  TrendingUp,
  ArrowRight,
  X,
  CheckCircle2,
  AlertCircle,
  Calendar as CalendarIcon
} from 'lucide-react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { useFitness } from '../context/FitnessContext';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { WORKOUT_COLORS } from '../utils/fitnessHelpers';
import {
  countSessionSetRows,
  isCompletedSession,
  parseStrictWeight,
} from '../utils/fitnessCalculations';
import { selectSessionExternalVolume } from '../utils/fitnessDerivedSelectors';
import { resolveCalendarDayStatus } from '../utils/calendarHelpers';
import {
  formatCompactTonnage,
  formatDistance,
  formatDurationSeconds,
  formatWeight,
  getWeightUnitLabel,
} from '../utils/unitConversion';
import { RoutineExercise, SetLog } from '../types/fitness';
import { HistoryNavigationTarget } from '../types/tabViewState';
import { haptics } from '../utils/haptics';
import { useCalendarGrid } from '../hooks/useCalendarGrid';
import { cn } from '../lib/utils';
import {
  SectionHeader,
  StatCard,
  EmptyState,
  Badge,
  Card,
  Button,
  Stack,
  Grid,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  INTERACTIVE,
  SEMANTIC_COLORS,
  DURATION,
  MOTION_CONFIG,
  TRANSITION,
  CONTROL_HEIGHT,
  FOCUS
} from './ui';

interface CalendarProps {
  onNavigateToHistory?: (target?: string | HistoryNavigationTarget) => void;
  onStartWorkout?: (workoutId: string) => void;
}

export const Calendar: React.FC<CalendarProps> = ({ onNavigateToHistory, onStartWorkout }) => {
  const { routines, appState } = useFitness();
  const {
    index,
    routineMap,
    programScheduleResolver,
    resolveExerciseMeta,
    currentDate
  } = useFitnessDerivedData();
  const effectiveRoutineMap = routineMap ?? new Map();
  const activeResolver = programScheduleResolver;
  const unitSystem = appState?.preferences?.unitSystem ?? 'metric';
  const unitLabel = getWeightUnitLabel(unitSystem);
  const distanceUnit = appState?.preferences?.distanceUnit ?? (unitSystem === 'imperial' ? 'mi' : 'km');
  const todayDate = currentDate || new Date();
  const [currentMonth, setCurrentMonth] = useState<Date>(() => todayDate);
  const [selectedDate, setSelectedDate] = useState<Date | null>(null);
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null);
  const shouldReduceMotion = useReducedMotion();

  // 1. Shared Calendar Grid hook for month dates and log mapping consuming canonical FitnessIndex
  const {
    monthStart,
    days,
    logsByDateMap,
    dayDetailMap
  } = useCalendarGrid({
    monthDate: currentMonth,
    index,
    routineMap: effectiveRoutineMap,
    weekStartsOn: 0
  });

  const assignmentMap = useMemo(() => {
    const map = new Map<string, RoutineExercise>();
    (routines || []).forEach(r => {
      (r.exerciseAssignments || []).forEach(ex => {
        map.set(ex.id, ex);
        if (ex.exerciseDefinitionId && !map.has(ex.exerciseDefinitionId)) {
          map.set(ex.exerciseDefinitionId, ex);
        }
      });
    });
    return map;
  }, [routines]);

  // Forward navigation cap: disable navigating beyond the current calendar month
  const isCurrentOrFutureMonth = useMemo(() => {
    return isSameMonth(currentMonth, todayDate) || isAfter(currentMonth, todayDate);
  }, [currentMonth, todayDate]);

  const isSameMonthAsToday = isSameMonth(currentMonth, todayDate);

  // 3. Compute status for each day in calendar cell
  const getDayStatus = (date: Date, dateStr: string) => {
    const log = logsByDateMap.get(dateStr);
    const dayDetail = dayDetailMap[dateStr];
    const dayState = activeResolver?.getDayState(dateStr) ?? null;
    const wo = log ? effectiveRoutineMap.get(log.routineId || (log as { workoutId?: string }).workoutId || '') : undefined;

    return resolveCalendarDayStatus({
      date,
      dateStr,
      today: todayDate,
      log,
      dayDetail,
      workout: wo,
      expectedWorkout: dayState?.expectedRoutine,
      routineSnapshot: log?.routineSnapshot,
      isScheduledRest: dayState?.isScheduledRest,
      isUnassigned: dayState?.kind === 'unassigned',
    });
  };

  // 4. Selected date analysis
  const selectedDateStr = selectedDate ? format(selectedDate, 'yyyy-MM-dd') : null;
  const selectedDayDetail = selectedDateStr ? (dayDetailMap[selectedDateStr] ?? null) : null;
  const selectedDateLogs = selectedDayDetail?.logs ?? [];
  const selectedLog = useMemo(() => {
    if (selectedDateLogs.length === 0) return null;
    if (selectedLogId) {
      const exact = selectedDateLogs.find((l) => l.id === selectedLogId);
      if (exact) return exact;
    }
    return (
      selectedDayDetail?.completedLogs[0] ||
      selectedDayDetail?.incompleteLogs[0] ||
      selectedDayDetail?.futureLogs[0] ||
      selectedDateLogs[0] ||
      null
    );
  }, [selectedDateLogs, selectedLogId, selectedDayDetail]);
  const selectedDayState = selectedDateStr ? (activeResolver?.getDayState(selectedDateStr) ?? null) : null;
  const expectedWoForSelected = selectedDayState?.expectedRoutine ?? null;
  const isSelectedScheduledRest = Boolean(
    selectedDayState?.isScheduledRest || expectedWoForSelected?.type === 'rest'
  );

  const isSelectedDateFuture = selectedDate
    ? isAfter(startOfDay(selectedDate), startOfDay(todayDate))
    : false;
  const isSelectedDateToday = selectedDate ? isSameDay(selectedDate, todayDate) : false;
  const isSelectedDatePast = selectedDate && !isSelectedDateToday && !isSelectedDateFuture;

  // Per-session counts and external volume derived strictly from the currently selected SessionLog
  const selectedLogIsFuture = Boolean(selectedLog && isSelectedDateFuture);
  const selectedLogIsCompleted = selectedLog
    ? !isSelectedDateFuture && isCompletedSession(selectedLog)
    : false;
  const selectedLogCounts = useMemo(
    () => countSessionSetRows(selectedLog),
    [selectedLog]
  );
  const selectedLogVolume = useMemo(
    () => selectSessionExternalVolume(selectedLog, index.exerciseMetaById),
    [selectedLog, index.exerciseMetaById]
  );

  // Combined Day Total across completed sessions only (never mixed into a single-session summary)
  const dayCompletedCount = selectedDayDetail?.completedCount ?? 0;
  const dayIncompleteCount = selectedDayDetail?.incompleteCount ?? 0;
  const dayTotalCompletedVolume = selectedDateStr ? (index.volumeByDate[selectedDateStr] ?? 0) : 0;
  const dayTotalCompletedSets = selectedDateStr ? (index.completedSetsByDate[selectedDateStr] ?? 0) : 0;
  const dayTotalCompletedWorkingSets = selectedDateStr ? (index.completedWorkingSetsByDate?.[selectedDateStr] ?? 0) : 0;

  return (
    <Stack spacing="md" className="pt-0 pb-6">
      <SectionHeader
        eyebrow="Schedule & Consistency"
        eyebrowColor="zinc"
        title="Calendar"
        size="section"
      />

      <div className="flex flex-col lg:flex-row gap-6 items-start">
        {/* Calendar Grid Container */}
        <div className="flex-1 w-full min-w-0">
        <Card
          variant="standard"
          padding="none"
          className="p-3 sm:p-6 w-full min-w-0"
        >
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className={cn(TYPOGRAPHY.cardTitle, "min-w-0 truncate")}>
              {format(currentMonth, 'MMMM')} {format(currentMonth, 'yyyy')}
            </h3>
            <div className="flex gap-1.5 sm:gap-2 items-center shrink-0">
              {!isSameMonthAsToday && (
                <Button
                  variant="outline"
                  size="sm"
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                  onClick={() => {
                    haptics.selection();
                    const today = new Date();
                    setCurrentMonth(today);
                    setSelectedDate(today);
                  }}
                >
                  Today
                </Button>
              )}
              <Button
                variant="outline"
                size="icon"
                icon={<ChevronLeft size={16} />}
                onClick={() => {
                  haptics.selection();
                  setCurrentMonth(subMonths(currentMonth, 1));
                }}
                aria-label="Previous Month"
                title="Previous Month"
                className="relative after:content-[''] after:absolute after:-inset-1"
              />
              <Button
                variant="outline"
                size="icon"
                icon={<ChevronRight size={16} />}
                onClick={() => {
                  if (isCurrentOrFutureMonth) return;
                  haptics.selection();
                  setCurrentMonth(addMonths(currentMonth, 1));
                }}
                disabled={isCurrentOrFutureMonth}
                aria-label={isCurrentOrFutureMonth ? 'Cannot browse future months' : 'Next Month'}
                title={isCurrentOrFutureMonth ? 'Cannot browse future months' : 'Next Month'}
                className="relative after:content-[''] after:absolute after:-inset-1"
              />
            </div>
          </div>
          {/* Days Grid Responsive Container */}
          <div className="w-full">
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5 pt-2 w-full [&>*]:min-w-0">
              {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map(d => (
                <div
                  key={d}
                  className={cn("text-center pb-2", TYPOGRAPHY.label)}
                >
                  {d}
                </div>
              ))}

              {days.map(day => {
                const dateStr = format(day, 'yyyy-MM-dd');
                const status = getDayStatus(day, dateStr);
                const isToday = isSameDay(day, todayDate);
                const isSelected = selectedDate && isSameDay(day, selectedDate);
                const isCurrentMonthDay = isSameMonth(day, monthStart);

                return (
                  <button
                    key={dateStr}
                    type="button"
                    data-testid={`calendar-day-${dateStr}`}
                    disabled={!isCurrentMonthDay}
                    aria-label={`${format(day, 'MMMM d, yyyy')}${status?.label ? `, ${status.label}` : ''}`}
                    aria-current={isToday ? 'date' : undefined}
                    aria-pressed={Boolean(isSelected)}
                    onClick={() => {
                      haptics.selection();
                      setSelectedDate(day);
                    }}
                    className={cn(
                      "group relative aspect-square sm:aspect-auto sm:min-h-[54px] p-1 sm:p-1.5 border flex flex-col items-center justify-center overflow-hidden cursor-pointer",
                      CONTROL_HEIGHT.touchTarget,
                      FOCUS.visible,
                      TRANSITION.interactive,
                      RADIUS.card,
                      !isCurrentMonthDay && "opacity-20 pointer-events-none disabled:cursor-not-allowed",
                      isSelected
                        ? "border-orange-500/70 bg-zinc-800/90 ring-1 ring-orange-500/40"
                        : isToday
                          ? "border-zinc-500 bg-zinc-800/50"
                          : cn(BORDER.subtle, SURFACE.recessed, INTERACTIVE.hover)
                    )}
                  >
                    {/* Date Number Badge */}
                    <span
                      className={cn(
                        "text-xs font-mono leading-none w-6 h-6 sm:w-7 sm:h-7 flex items-center justify-center rounded-full font-bold",
                        TYPOGRAPHY.listValue,
                        TRANSITION.colors,
                        status ? ((status.isScheduled || status.isFuture) ? 'border-2 border-dashed' : 'border-2') : 'border-2 border-transparent',
                        isSelected
                          ? (isToday ? "bg-zinc-800 text-orange-400 font-black" : "bg-zinc-800 text-white font-bold")
                          : isToday
                            ? "bg-zinc-800 text-orange-400 font-black"
                            : status
                              ? "text-zinc-200"
                              : "text-zinc-400"
                      )}
                      style={status ? { borderColor: status.color } : undefined}
                    >
                      {format(day, 'd')}
                    </span>

                    {/* Color-Coded Status Dot + Non-Color Status Glyph */}
                    {status && (
                      <div className="flex items-center justify-center gap-0.5 mt-1 leading-none">
                        <div
                          className={cn(
                            "w-1.5 h-1.5 rounded-full shrink-0",
                            TRANSITION.opacity,
                            (status.isScheduled || status.isFuture) ? "opacity-70" : "opacity-100"
                          )}
                          style={{ backgroundColor: status.color }}
                        />
                        <span
                          aria-hidden="true"
                          className={cn(
                            TYPOGRAPHY.micro,
                            "tracking-normal leading-none",
                            status.isMissed
                              ? "text-red-400"
                              : status.isPartial
                              ? "text-amber-400"
                              : status.isRest
                              ? "text-emerald-400"
                              : (status.isScheduled || status.isFuture)
                              ? "text-zinc-400"
                              : "text-zinc-200"
                          )}
                        >
                          {status.isMissed
                            ? '!'
                            : status.isPartial
                            ? '◐'
                            : status.isRest
                            ? '—'
                            : (status.isScheduled || status.isFuture)
                            ? '·'
                            : '✓'}
                        </span>
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Legend — Status Shapes + Routine Colors */}
          <div className={cn("mt-6 pt-5 border-t space-y-3", BORDER.standard)}>
            <div className="flex flex-wrap gap-x-4 gap-y-2 items-center">
              <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Status:</span>
              <span className={cn(TYPOGRAPHY.label, "text-zinc-300 flex items-center gap-1")}>
                <span aria-hidden="true" className="font-mono text-zinc-200">✓</span> Completed
              </span>
              <span className={cn(TYPOGRAPHY.label, "text-zinc-300 flex items-center gap-1")}>
                <span aria-hidden="true" className="font-mono text-amber-400">◐</span> Incomplete
              </span>
              <span className={cn(TYPOGRAPHY.label, "text-zinc-300 flex items-center gap-1")}>
                <span aria-hidden="true" className="font-mono text-red-400">!</span> Missed
              </span>
              <span className={cn(TYPOGRAPHY.label, "text-zinc-300 flex items-center gap-1")}>
                <span aria-hidden="true" className="font-mono text-zinc-400">·</span> Scheduled
              </span>
              <span className={cn(TYPOGRAPHY.label, "text-zinc-300 flex items-center gap-1")}>
                <span aria-hidden="true" className="font-mono text-emerald-400">—</span> Rest
              </span>
            </div>

            <div className="flex flex-wrap gap-x-3.5 sm:gap-x-5 gap-y-2 items-center">
              <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Routines:</span>
              {[
                { label: 'Push', color: WORKOUT_COLORS.push },
                { label: 'Pull', color: WORKOUT_COLORS.pull },
                { label: 'Upper', color: WORKOUT_COLORS.upper },
                { label: 'Lower', color: WORKOUT_COLORS.lower },
                { label: 'Hybrid', color: WORKOUT_COLORS.hybrid },
                { label: 'Custom', color: WORKOUT_COLORS.custom },
                { label: 'Rest', color: WORKOUT_COLORS.rest },
              ].map(l => (
                <div key={l.label} className="flex items-center gap-1.5">
                  <div
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: l.color }}
                  />
                  <span className={cn(TYPOGRAPHY.label, "text-zinc-400")}>
                    {l.label}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </Card>
      </div>

      {/* Selected Day Detail Panel */}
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
                      setSelectedDate(null);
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
                          : selectSessionExternalVolume(logItem, index.exerciseMetaById);
                        const isActive = selectedLog?.id === logItem.id;
                        return (
                          <button
                            key={logItem.id || `sess-${idx}`}
                            type="button"
                            onClick={() => {
                              haptics.selection();
                              setSelectedLogId(logItem.id);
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

                {/* 1. PRIMARY SECTION: Exercise & Set Breakdown (Logged or Future Planned) */}
                {selectedLog && (
                  <div className="space-y-3" data-testid="calendar-exercise-breakdown">
                    <div className="flex items-center justify-between">
                      <span className={TYPOGRAPHY.label}>
                        {selectedLogIsFuture ? 'Planned Exercise Breakdown' : 'Exercise Breakdown'}
                      </span>
                      <span className={TYPOGRAPHY.metadata}>
                        {selectedLogIsFuture
                          ? `${Object.keys(selectedLog.sets || {}).length} exercises · planned only`
                          : `${Object.keys(selectedLog.sets || {}).length} exercises`}
                      </span>
                    </div>

                    <div className={cn("border divide-y divide-zinc-800/60 overflow-hidden", RADIUS.card, BORDER.subtle, SURFACE.recessed)}>
                      {Object.entries(selectedLog.sets || {}).map(([exKey, sets]) => {
                        const snap = selectedLog.exerciseSnapshots?.[exKey];
                        const assignment = assignmentMap.get(exKey);
                        const performedDefId =
                          snap?.exerciseDefinitionId ||
                          assignment?.exerciseDefinitionId ||
                          exKey;
                        const meta = resolveExerciseMeta(performedDefId);
                        const plannedMeta = snap?.plannedExerciseDefinitionId
                          ? resolveExerciseMeta(snap.plannedExerciseDefinitionId)
                          : null;
                        const setsList = (sets as SetLog[]) || [];
                        const doneSets = selectedLogIsFuture ? [] : setsList.filter(s => s && s.done);
                        const trackingMode = snap?.trackingMode ?? meta?.trackingMode;

                        if (setsList.length === 0) return null;

                        return (
                          <div
                            key={exKey}
                            className="p-3 space-y-2"
                          >
                            <div className="flex justify-between items-start gap-2">
                              <div className="min-w-0">
                                <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-white leading-tight break-words")}>
                                  {snap?.name || meta?.name || 'Custom Exercise'}
                                </h5>
                                {snap?.isSubstitution && plannedMeta && !plannedMeta.isUnknown ? (
                                  <span className={cn(TYPOGRAPHY.caption, "text-amber-400/90 block")}>
                                    Swapped from {plannedMeta.name}
                                  </span>
                                ) : (snap?.target || meta?.target) ? (
                                  <span className={TYPOGRAPHY.caption}>
                                    {snap?.target || meta?.target}
                                  </span>
                                ) : null}
                              </div>
                              {selectedLogIsFuture ? (
                                <Badge
                                  label={`${setsList.length} planned`}
                                  color="zinc"
                                  variant="subtle"
                                />
                              ) : (
                                <Badge
                                  label={`${doneSets.length} / ${setsList.length} sets`}
                                  color={doneSets.length === setsList.length ? 'emerald' : 'zinc'}
                                  variant="subtle"
                                />
                              )}
                            </div>

                            {/* Set Pills */}
                            <div className="flex gap-1.5 flex-wrap pt-0.5">
                              {setsList.map((s, idx) => {
                                const parsedW = parseStrictWeight(s.weight, 0.0001, 5000);
                                const primaryText =
                                  trackingMode === 'duration' && typeof s.durationSeconds === 'number' && s.durationSeconds > 0
                                    ? formatDurationSeconds(s.durationSeconds)
                                    : trackingMode === 'distance' && typeof s.distanceMeters === 'number' && s.distanceMeters > 0
                                      ? formatDistance(s.distanceMeters, distanceUnit)
                                      : parsedW !== null
                                        ? `${formatWeight(parsedW, unitSystem)}${unitLabel}`
                                        : 'BW';
                                const showReps =
                                  trackingMode !== 'duration' && trackingMode !== 'distance';
                                return (
                                  <div
                                    key={`set-${exKey}-${idx}`}
                                    data-testid={selectedLogIsFuture ? 'calendar-future-planned-set' : undefined}
                                    className={cn(
                                      "border px-2 py-1 flex items-center gap-1.5",
                                      RADIUS.badge,
                                      TYPOGRAPHY.metadata,
                                      selectedLogIsFuture
                                        ? cn(SURFACE.recessed, BORDER.subtle, "text-zinc-300")
                                        : s.done
                                          ? cn(SURFACE.default, BORDER.strong, "text-white")
                                          : cn(SURFACE.recessed, BORDER.subtle, "text-zinc-600 line-through")
                                    )}
                                  >
                                    {s.setType && s.setType !== 'working' && (
                                      <span className={cn(TYPOGRAPHY.micro, "text-orange-400 uppercase")}>
                                        {s.setType === 'warmup' ? 'W' : s.setType === 'drop' ? 'D' : s.setType === 'failure' ? 'F' : 'A'}
                                      </span>
                                    )}
                                    <span className={selectedLogIsFuture ? "font-semibold text-zinc-200" : "font-bold text-white/90"}>{primaryText}</span>
                                    {showReps && (
                                      <>
                                        <span className={cn(TYPOGRAPHY.micro, "text-zinc-500")}>×</span>
                                        <span className="text-zinc-300">{s.reps || '0'}</span>
                                      </>
                                    )}
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* 2. PRIMARY SECTION: Scheduled Workout Preview (Today or Future) */}
                {!selectedLog && (isSelectedDateFuture || isSelectedDateToday) && (expectedWoForSelected || isSelectedScheduledRest) && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className={cn(TYPOGRAPHY.label, "text-orange-400 flex items-center gap-1.5")}>
                        <CalendarIcon size={12} />
                        {isSelectedDateToday ? "Today's Scheduled Protocol" : "Scheduled Protocol"}
                      </span>
                      <span className={TYPOGRAPHY.metadata}>
                        {isSelectedScheduledRest
                          ? 'Rest Day'
                          : `${expectedWoForSelected?.exerciseAssignments?.length || 0} Exercises`}
                      </span>
                    </div>

                    {isSelectedScheduledRest ? (
                      <Card variant="standard" padding="standard" className="space-y-2.5 border-emerald-500/30 bg-emerald-500/5">
                        <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-emerald-300")}>
                          {expectedWoForSelected?.name || selectedDayState?.label || 'Rest & Adaptation Protocol'}
                        </h5>
                        <p className={cn(TYPOGRAPHY.body, "text-xs text-zinc-300 leading-relaxed")}>
                          {selectedDayState?.note || expectedWoForSelected?.description || 'Muscle recovery window. Prioritize hydration, sleep quality, and reaching your daily protein targets.'}
                        </p>
                      </Card>
                    ) : expectedWoForSelected ? (
                      <div className="space-y-2">
                        <Card variant="standard" padding="compact" className="flex items-center justify-between">
                          <div>
                            <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Workout Routine</p>
                            <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-white")}>{expectedWoForSelected.name}</h5>
                          </div>
                          <Badge
                            label={expectedWoForSelected.type.toUpperCase()}
                            colorOverride={WORKOUT_COLORS[expectedWoForSelected.type] || SEMANTIC_COLORS.zinc}
                            variant="solid"
                          />
                        </Card>

                        {/* List of Planned Exercises as unified divided rows */}
                        <div className={cn("border divide-y divide-zinc-800/60 overflow-hidden", RADIUS.card, BORDER.subtle, SURFACE.recessed)}>
                          {(expectedWoForSelected.exerciseAssignments || []).map((ex, eIdx) => {
                            const exDefId = ex.exerciseDefinitionId || '';
                            const meta = resolveExerciseMeta(exDefId);
                            return (
                              <div
                                key={`planned-${ex.id || exDefId || eIdx}`}
                                className="p-3 flex items-center justify-between gap-2"
                              >
                                <div className="space-y-0.5 min-w-0">
                                  <p className="text-xs font-semibold text-zinc-200 break-words">{meta?.name || 'Exercise'}</p>
                                  {meta?.target && (
                                    <p className={cn(TYPOGRAPHY.caption, "text-zinc-400")}>{meta.target}</p>
                                  )}
                                </div>
                                <div className="text-right shrink-0">
                                  <span className={cn("font-mono text-xs font-bold text-zinc-200 bg-zinc-900 border border-zinc-800 px-2 py-0.5 tabular-nums", RADIUS.badge)}>
                                    {ex.prescribedSets} × {ex.prescribedReps}
                                  </span>
                                </div>
                              </div>
                            );
                          })}
                        </div>

                        {isSelectedDateToday && onStartWorkout && (
                          <Button
                            variant="primary"
                            size="md"
                            fullWidth
                            onClick={() => {
                              onStartWorkout(expectedWoForSelected.id);
                            }}
                            className={cn("mt-2", CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
                          >
                            Start Scheduled Session
                          </Button>
                        )}
                      </div>
                    ) : null}
                  </div>
                )}

                {/* 3. PRIMARY SECTION: Missed Past Day Preview */}
                {!selectedLog && isSelectedDatePast && (expectedWoForSelected || isSelectedScheduledRest) && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className={cn(TYPOGRAPHY.label, isSelectedScheduledRest ? "text-emerald-400" : "text-red-400", "flex items-center gap-1.5")}>
                        <AlertCircle size={12} />
                        {isSelectedScheduledRest ? 'Rest Day' : 'Missed Session Preview'}
                      </span>
                    </div>

                    {isSelectedScheduledRest ? (
                      <Card variant="standard" padding="standard" className="space-y-2 border-emerald-500/30 bg-emerald-500/5">
                        <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-emerald-300")}>
                          {expectedWoForSelected?.name || selectedDayState?.label || 'Scheduled Rest Day'}
                        </h5>
                        <p className={cn(TYPOGRAPHY.body, "text-xs text-zinc-300 leading-relaxed")}>
                          {selectedDayState?.note || 'This date was a planned recovery day.'}
                        </p>
                      </Card>
                    ) : expectedWoForSelected ? (
                      <div className="space-y-2.5">
                        <Card variant="standard" padding="standard" className="space-y-1.5 border-red-500/30 bg-red-500/5">
                          <div className="flex justify-between items-center">
                            <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-white")}>
                              {expectedWoForSelected.name}
                            </h5>
                            <Badge label="MISSED" color="red" variant="subtle" />
                          </div>
                          <p className="text-xs text-zinc-400 font-sans">
                            No performance log was submitted for this scheduled routine.
                          </p>
                        </Card>

                        {/* List of exercises that were scheduled */}
                        <div className="space-y-1.5">
                          <span className={cn(TYPOGRAPHY.caption, "text-zinc-400 block font-bold")}>
                            Planned Exercises:
                          </span>
                          <div className={cn("border divide-y divide-zinc-800/60 overflow-hidden", RADIUS.card, BORDER.subtle, SURFACE.recessed)}>
                            {(expectedWoForSelected.exerciseAssignments || []).map((ex, eIdx) => {
                              const exDefId = ex.exerciseDefinitionId || '';
                              const meta = resolveExerciseMeta(exDefId);
                              return (
                                <div
                                  key={`missed-${ex.id || exDefId || eIdx}`}
                                  className="p-3 flex items-center justify-between gap-2 text-xs"
                                >
                                  <div className="min-w-0">
                                    <span className="font-sans font-semibold text-zinc-200 break-words">{meta?.name || 'Exercise'}</span>
                                    {meta?.target && (
                                      <span className={cn(TYPOGRAPHY.caption, "text-zinc-400 ml-2")}>({meta.target})</span>
                                    )}
                                  </div>
                                  <span className={cn(TYPOGRAPHY.metadata, "text-zinc-300 shrink-0 tabular-nums")}>
                                    {ex.prescribedSets} × {ex.prescribedReps}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}

                {/* 4. Empty / Unscheduled Day fallback */}
                {!selectedLog && !expectedWoForSelected && !isSelectedScheduledRest && (
                  <EmptyState
                    icon={CalendarIcon}
                    title="Off-Protocol Day"
                    description="No training session was scheduled or recorded."
                    size="compact"
                  />
                )}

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
    </div>
    </Stack>
  );
};

