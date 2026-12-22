import {
  format,
  parseISO,
  subDays,
  isValid,
  startOfDay,
  isSameDay,
  eachDayOfInterval
} from 'date-fns';
import { LegacyWorkout } from '../types/fitness';
import {
  isCompletedSession,
  buildCycleScheduleResolver,
  CycleScheduleResolver,
} from './fitnessCalculations';
import {
  buildProgramScheduleResolver,
  ProgramScheduleResolver,
} from './programSchedule';
import type {
  AdherenceInsight,
  CalculateAdherenceOptions,
  CalculateFrequencyOptions,
  CalculateStreakOptions,
  StreakInsight,
  TrainingFrequencyInsight,
} from './intelligence/types';

export type {
  StreakInsight,
  TrainingFrequencyInsight,
  AdherenceInsight,
  PREvent,
  ExerciseStrengthTrendBreakdown,
  StrengthTrendInsight,
  PerformanceScoreStatus,
  DateRange,
  PerformanceEvaluationWindow,
  PerformanceScoreComponent,
  PerformanceScoreInsight,
  CalculateStreakOptions,
  CalculateFrequencyOptions,
  CalculateAdherenceOptions,
  CalculateStrengthTrendOptions,
  CalculatePerformanceScoreOptions,
  ExerciseProgressionStatus,
  ExerciseProgressionComparisonItem,
  LongitudinalBalanceAlert,
  EvidenceFindingType,
  EvidenceProgressFinding,
  UnifiedPerformanceInsight,
} from './intelligence/types';

export {
  median,
  selectVolumeForRange,
  calculateStrengthTrend,
  calculatePerformanceScore,
} from './intelligence/performanceScore';

export {
  calculatePREvents,
  selectExerciseProgressionComparisons,
  selectLongitudinalBalanceAlerts,
  selectEvidenceProgressFindings,
  selectUnifiedPerformanceInsights,
} from './intelligence/insightsSelectors';

function isProgramScheduleResolver(
  resolver: ProgramScheduleResolver | CycleScheduleResolver | undefined
): resolver is ProgramScheduleResolver {
  return Boolean(resolver && 'program' in resolver && 'getNextScheduledSession' in resolver);
}

/**
 * Canonical Scheduled Protocol Streak:
 * Protocol-aware streak that respects completion-aware cycle progression and programmed recovery days.
 * An active scheduled protocol streak is NOT broken on rest days or by unperformed workouts on future/current days.
 * Returns zero streak cleanly when no active program is selected.
 */
function calculateScheduledProtocolStreak({
  index,
  coreWorkoutByCycleDayMap,
  cycleStart,
  now = new Date(),
  scheduleResolver,
  activeProgram,
  routines,
}: CalculateStreakOptions): StreakInsight {
  const completedLogs = index.sortedLogsAscending.filter(isCompletedSession);

  // If explicitly using a TrainingProgram schedule and there is no active program, mark unavailable.
  if (
    activeProgram === null ||
    (isProgramScheduleResolver(scheduleResolver) && scheduleResolver.program === null)
  ) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      streakStartDate: null,
      streakEndDate: null,
      isUnavailable: true
    };
  }

  if (completedLogs.length === 0) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      streakStartDate: null,
      streakEndDate: null
    };
  }

  const firstDateStr = index.lifetimeStats.firstSessionDate || completedLogs[0]?.date;
  if (!firstDateStr) {
    return {
      currentStreak: 0,
      longestStreak: 0,
      streakStartDate: null,
      streakEndDate: null
    };
  }

  const parsedStart = parseISO(firstDateStr);
  const parsedNow = typeof now === 'string' ? parseISO(now) : now;
  const validStart = isValid(parsedStart) ? startOfDay(parsedStart) : startOfDay(new Date());
  const validNow = isValid(parsedNow) ? startOfDay(parsedNow) : startOfDay(new Date());
  const todayStr = format(validNow, 'yyyy-MM-dd');

  const intervalStart = validStart > validNow ? validNow : validStart;
  const days = eachDayOfInterval({ start: intervalStart, end: validNow });

  const resolvedProgramResolver: ProgramScheduleResolver | null = isProgramScheduleResolver(scheduleResolver)
    ? scheduleResolver
    : activeProgram
      ? buildProgramScheduleResolver({
          program: activeProgram,
          routines,
          logsByDate: index.logsByDate,
          referenceToday: validNow
        })
      : null;

  const legacyResolver: CycleScheduleResolver | null = resolvedProgramResolver
    ? null
    : (scheduleResolver as CycleScheduleResolver | undefined) ?? buildCycleScheduleResolver({
        cycleStart: cycleStart ?? format(intervalStart, 'yyyy-MM-dd'),
        referenceToday: validNow,
        coreWorkoutByCycleDayMap: coreWorkoutByCycleDayMap as Map<number, LegacyWorkout> | undefined,
        logsByDate: index.logsByDate
      });

  let currentStreak = 0;
  let longestStreak = 0;
  let tempStreakStart: string | null = null;
  let tempStreakEnd: string | null = null;

  days.forEach(dayDate => {
    const dateStr = format(dayDate, 'yyyy-MM-dd');
    const isToday = isSameDay(dayDate, validNow) || dateStr === todayStr;
    const isPast = dayDate < validNow && !isToday;
    const dayLogs = index.logsByDate.get(dateStr) || [];

    if (resolvedProgramResolver) {
      const effectiveAnchor = resolvedProgramResolver.effectiveAnchorDate;
      const isWithinActiveSchedule =
        resolvedProgramResolver.mode === 'weekly'
          ? true
          : (!effectiveAnchor || dateStr >= effectiveAnchor);

      if (isWithinActiveSchedule) {
        const dayState = resolvedProgramResolver.getDayState(dateStr);
        const isScheduledTraining = Boolean(dayState?.isExpectedTrainingDay);
        const hasCompletedScheduled = isScheduledTraining && (dayState?.completedMatchingLogs.length ?? 0) > 0;

        if (isScheduledTraining) {
          if (hasCompletedScheduled) {
            currentStreak++;
            if (!tempStreakStart) tempStreakStart = dateStr;
            tempStreakEnd = dateStr;
            if (currentStreak > longestStreak) longestStreak = currentStreak;
          } else if (isPast) {
            currentStreak = 0;
            tempStreakStart = null;
            tempStreakEnd = null;
          }
        }
      } else {
        const hasCompleted = dayLogs.some(isCompletedSession);
        if (hasCompleted) {
          currentStreak++;
          if (!tempStreakStart) tempStreakStart = dateStr;
          tempStreakEnd = dateStr;
          if (currentStreak > longestStreak) longestStreak = currentStreak;
        } else {
          currentStreak = 0;
          tempStreakStart = null;
          tempStreakEnd = null;
        }
      }
      return;
    }

    const isWithinActiveSchedule = !cycleStart || dateStr >= cycleStart;

    if (isWithinActiveSchedule && legacyResolver) {
      const dayState = legacyResolver.getDayState(dateStr);
      const isScheduledCore = Boolean(dayState?.isExpectedCore);
      const hasCompletedCore = isScheduledCore && (dayState?.completedCoreLogs.length ?? 0) > 0;

      if (isScheduledCore) {
        if (hasCompletedCore) {
          currentStreak++;
          if (!tempStreakStart) {
            tempStreakStart = dateStr;
          }
          tempStreakEnd = dateStr;
          if (currentStreak > longestStreak) {
            longestStreak = currentStreak;
          }
        } else if (isPast) {
          currentStreak = 0;
          tempStreakStart = null;
          tempStreakEnd = null;
        }
      }
    } else {
      const hasCompleted = dayLogs.some(isCompletedSession);
      if (hasCompleted) {
        currentStreak++;
        if (!tempStreakStart) {
          tempStreakStart = dateStr;
        }
        tempStreakEnd = dateStr;
        if (currentStreak > longestStreak) {
          longestStreak = currentStreak;
        }
      } else {
        currentStreak = 0;
        tempStreakStart = null;
        tempStreakEnd = null;
      }
    }
  });

  return {
    currentStreak,
    longestStreak,
    streakStartDate: currentStreak > 0 ? tempStreakStart : null,
    streakEndDate: currentStreak > 0 ? tempStreakEnd : null
  };
}

/** Canonical alias for backward compatibility */
export const calculateTrainingStreak = calculateScheduledProtocolStreak;

/**
 * Calculates training frequency (sessions per week) over the rolling window (default 28 days).
 *
 * Invariants:
 * - Counts completed scheduled sessions and completed bonus sessions.
 * - Does not count incomplete sessions, skipped sessions, or rest days.
 * - Compares with the preceding equal-length window.
 */
export function calculateTrainingFrequency({
  index,
  now = new Date(),
  windowDays = 28
}: CalculateFrequencyOptions): TrainingFrequencyInsight {
  const parsedNow = typeof now === 'string' ? parseISO(now) : now;
  const validNow = isValid(parsedNow) ? startOfDay(parsedNow) : startOfDay(new Date());

  const currentEndStr = format(validNow, 'yyyy-MM-dd');
  const currentStartStr = format(subDays(validNow, windowDays - 1), 'yyyy-MM-dd');

  const previousEndStr = format(subDays(validNow, windowDays), 'yyyy-MM-dd');
  const previousStartStr = format(subDays(validNow, (2 * windowDays) - 1), 'yyyy-MM-dd');

  const completedLogs = index.sortedLogsAscending.filter(isCompletedSession);

  const completedSessions = completedLogs.filter(l => l.date >= currentStartStr && l.date <= currentEndStr).length;
  const previousSessions = completedLogs.filter(l => l.date >= previousStartStr && l.date <= previousEndStr).length;

  const weeks = windowDays / 7;
  const sessionsPerWeek = completedSessions / weeks;
  const previousSessionsPerWeek = previousSessions / weeks;
  const change = sessionsPerWeek - previousSessionsPerWeek;
  const sessionsChange = completedSessions - previousSessions;

  return {
    sessionsPerWeek,
    completedSessions,
    previousSessions,
    change,
    sessionsChange
  };
}

/**
 * Calculates adherence rate:
 * completed scheduled workouts / (completed scheduled workouts + skipped scheduled workouts)
 *
 * Invariants:
 * - Rest days, unassigned weekdays, and bonus workouts are excluded from adherence formula.
 * - Incomplete scheduled workouts count as not completed.
 * - Pending today's workout does not count as skipped.
 * - Absent or archived active program evaluates 0 scheduled workouts without fabricating misses.
 */
export function calculateAdherence({
  index,
  coreWorkoutByCycleDayMap,
  cycleStart,
  startDate,
  endDate,
  now = new Date(),
  scheduleResolver,
  activeProgram,
  routines,
}: CalculateAdherenceOptions): AdherenceInsight {
  const parsedNow = typeof now === 'string' ? parseISO(now) : now;
  const validNow = isValid(parsedNow) ? startOfDay(parsedNow) : startOfDay(new Date());
  const todayStr = format(validNow, 'yyyy-MM-dd');

  const parsedStart = startDate
    ? (typeof startDate === 'string' ? parseISO(startDate) : startDate)
    : subDays(validNow, 27);
  const parsedEnd = endDate
    ? (typeof endDate === 'string' ? parseISO(endDate) : endDate)
    : validNow;

  const validStart = isValid(parsedStart) ? startOfDay(parsedStart) : subDays(validNow, 27);
  const validEnd = isValid(parsedEnd) ? startOfDay(parsedEnd) : validNow;

  const intervalStart = validStart > validEnd ? validEnd : validStart;
  const days = eachDayOfInterval({ start: intervalStart, end: validEnd });

  const hasExplicitEmptyProgram =
    activeProgram === null ||
    (isProgramScheduleResolver(scheduleResolver) && scheduleResolver.program === null);

  if (hasExplicitEmptyProgram) {
    let bonusCompletedSessions = 0;
    days.forEach(dayDate => {
      const dateStr = format(dayDate, 'yyyy-MM-dd');
      const dayLogs = index.logsByDate.get(dateStr) || [];
      bonusCompletedSessions += dayLogs.filter(isCompletedSession).length;
    });
    return {
      rate: 0,
      percent: 0,
      completedScheduled: 0,
      scheduledCoreWorkouts: 0,
      evaluatedScheduledWorkouts: 0,
      pendingScheduledWorkouts: 0,
      missedPastCoreDays: 0,
      scheduledRestDays: 0,
      bonusCompletedSessions,
      isTodayPending: false
    };
  }

  const resolvedProgramResolver: ProgramScheduleResolver | null = isProgramScheduleResolver(scheduleResolver)
    ? scheduleResolver
    : activeProgram
      ? buildProgramScheduleResolver({
          program: activeProgram,
          routines,
          logsByDate: index.logsByDate,
          referenceToday: validNow
        })
      : null;

  const legacyResolver: CycleScheduleResolver | null = resolvedProgramResolver
    ? null
    : (scheduleResolver as CycleScheduleResolver | undefined) ?? buildCycleScheduleResolver({
        cycleStart: cycleStart ?? format(intervalStart, 'yyyy-MM-dd'),
        referenceToday: validNow,
        coreWorkoutByCycleDayMap: coreWorkoutByCycleDayMap as Map<number, LegacyWorkout> | undefined,
        logsByDate: index.logsByDate
      });

  let completedScheduled = 0;
  let missedPastCoreDays = 0;
  let scheduledRestDays = 0;
  let bonusCompletedSessions = 0;
  let isTodayPending = false;

  days.forEach(dayDate => {
    const dateStr = format(dayDate, 'yyyy-MM-dd');
    const isToday = isSameDay(dayDate, validNow) || dateStr === todayStr;
    const isPast = dayDate < validNow && !isToday;

    const dayLogs = index.logsByDate.get(dateStr) || [];
    const completedLogs = dayLogs.filter(isCompletedSession);

    if (resolvedProgramResolver) {
      const effectiveAnchor = resolvedProgramResolver.effectiveAnchorDate;
      const isWithinActiveSchedule =
        resolvedProgramResolver.mode === 'weekly'
          ? true
          : (!effectiveAnchor || dateStr >= effectiveAnchor);

      if (isWithinActiveSchedule) {
        const dayState = resolvedProgramResolver.getDayState(dateStr);
        const isScheduledTraining = Boolean(dayState?.isExpectedTrainingDay);
        const isScheduledRest = Boolean(dayState?.isScheduledRest);
        const completedMatchingLogs = dayState?.completedMatchingLogs || [];

        if (isScheduledTraining) {
          if (completedMatchingLogs.length > 0) {
            completedScheduled++;
            const primaryLogId = completedMatchingLogs[0]?.id;
            const extraOnScheduledDay = completedLogs.filter(l => l.id !== primaryLogId);
            bonusCompletedSessions += extraOnScheduledDay.length;
          } else {
            if (isPast) {
              missedPastCoreDays++;
            } else if (isToday) {
              isTodayPending = true;
            }
            bonusCompletedSessions += completedLogs.length;
          }
        } else if (isScheduledRest) {
          scheduledRestDays++;
          bonusCompletedSessions += completedLogs.length;
        } else {
          bonusCompletedSessions += completedLogs.length;
        }
      } else {
        bonusCompletedSessions += completedLogs.length;
      }
      return;
    }

    const isWithinActiveSchedule = !cycleStart || dateStr >= cycleStart;

    if (isWithinActiveSchedule && legacyResolver) {
      const dayState = legacyResolver.getDayState(dateStr);
      const isScheduledCore = Boolean(dayState?.isExpectedCore);
      const isScheduledRest = Boolean(dayState?.isScheduledRest);
      const completedCoreLogs = dayState?.completedCoreLogs || [];

      if (isScheduledCore) {
        if (completedCoreLogs.length > 0) {
          completedScheduled++;
          const primaryCoreLogId = completedCoreLogs[0]?.id;
          const extraOnScheduledDay = completedLogs.filter(l => l.id !== primaryCoreLogId);
          bonusCompletedSessions += extraOnScheduledDay.length;
        } else {
          if (isPast) {
            missedPastCoreDays++;
          } else if (isToday) {
            isTodayPending = true;
          }
          bonusCompletedSessions += completedLogs.length;
        }
      } else if (isScheduledRest) {
        scheduledRestDays++;
        bonusCompletedSessions += completedLogs.length;
      } else {
        bonusCompletedSessions += completedLogs.length;
      }
    } else {
      bonusCompletedSessions += completedLogs.length;
    }
  });

  const evaluatedScheduledWorkouts = completedScheduled + missedPastCoreDays;
  const pendingScheduledWorkouts = isTodayPending ? 1 : 0;
  const rate = evaluatedScheduledWorkouts > 0 ? completedScheduled / evaluatedScheduledWorkouts : 0;
  const percent = evaluatedScheduledWorkouts > 0 ? Math.min(100, Math.round(rate * 100)) : 0;

  return {
    rate,
    percent,
    completedScheduled,
    scheduledCoreWorkouts: evaluatedScheduledWorkouts + pendingScheduledWorkouts,
    evaluatedScheduledWorkouts,
    pendingScheduledWorkouts,
    missedPastCoreDays,
    scheduledRestDays,
    bonusCompletedSessions,
    isTodayPending
  };
}
