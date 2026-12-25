import React, { useState, useMemo } from 'react';
import { format, isSameMonth, isSameDay, addMonths, subMonths, isAfter, startOfDay } from 'date-fns';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useReducedMotion } from 'motion/react';
import { useFitness } from '../context/FitnessContext';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { WORKOUT_COLORS } from '../utils/fitnessHelpers';
import {
  countSessionSetRows,
  isCompletedSession,
} from '../utils/fitnessCalculations';
import { selectSessionExternalVolume } from '../utils/fitnessDerivedSelectors';
import { resolveCalendarDayStatus } from '../utils/calendarHelpers';
import { getWeightUnitLabel } from '../utils/unitConversion';
import { RoutineExercise } from '../types/fitness';
import { HistoryNavigationTarget } from '../types/tabViewState';
import { haptics } from '../utils/haptics';
import { useCalendarGrid } from '../hooks/useCalendarGrid';
import { cn, resolveReducedMotion } from '../lib/utils';
import { CalendarDayDetailPanel } from './calendar/CalendarDayDetailPanel';
import {
  SectionHeader,
  Card,
  Button,
  Stack,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  INTERACTIVE,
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
  const shouldReduceMotion = resolveReducedMotion(useReducedMotion());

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
  const isSelectedDatePast = Boolean(selectedDate && !isSelectedDateToday && !isSelectedDateFuture);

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

        <CalendarDayDetailPanel
          selectedDate={selectedDate}
          selectedDateStr={selectedDateStr}
          selectedDateLogs={selectedDateLogs}
          selectedLog={selectedLog}
          selectedLogIsFuture={selectedLogIsFuture}
          selectedLogIsCompleted={selectedLogIsCompleted}
          selectedLogCounts={selectedLogCounts}
          selectedLogVolume={selectedLogVolume}
          isSelectedDateFuture={isSelectedDateFuture}
          isSelectedDateToday={isSelectedDateToday}
          isSelectedDatePast={isSelectedDatePast}
          expectedWoForSelected={expectedWoForSelected}
          selectedDayState={selectedDayState}
          isSelectedScheduledRest={isSelectedScheduledRest}
          effectiveRoutineMap={effectiveRoutineMap}
          exerciseMetaById={index.exerciseMetaById}
          assignmentMap={assignmentMap}
          resolveExerciseMeta={resolveExerciseMeta}
          dayCompletedCount={dayCompletedCount}
          dayIncompleteCount={dayIncompleteCount}
          dayTotalCompletedVolume={dayTotalCompletedVolume}
          dayTotalCompletedSets={dayTotalCompletedSets}
          dayTotalCompletedWorkingSets={dayTotalCompletedWorkingSets}
          unitSystem={unitSystem}
          unitLabel={unitLabel}
          distanceUnit={distanceUnit}
          shouldReduceMotion={shouldReduceMotion}
          onClose={() => setSelectedDate(null)}
          onSelectLogId={setSelectedLogId}
          onNavigateToHistory={onNavigateToHistory}
          onStartWorkout={onStartWorkout}
        />
      </div>
    </Stack>
  );
};
