import {
  format,
  parseISO,
  subDays,
  subWeeks,
  isValid,
  startOfDay,
  startOfWeek,
  endOfWeek,
  isSameDay,
  eachDayOfInterval
} from 'date-fns';
import { LegacyWorkout, Routine, SetLog, TrainingProgram } from '../types/fitness';
import type {
  FitnessIndex,
  ExerciseIndexEntry,
  WeeklyAnalyticsTrendsResult,
  PeriodComparisonSummary,
  MovementPatternBalanceResult,
  AnalyticsTimeRange
} from './fitnessDerivedSelectors';
import { ALL_MUSCLE_GROUPS, MUSCLE_GROUP_LABELS, MuscleBalanceResult, MuscleGroup } from './muscleIntelligence';
import {
  isCompletedSession,
  buildCycleScheduleResolver,
  CycleScheduleResolver,
  parseStrictWeight,
  parseStrictReps,
  calculateE1RM,
  isValidCalendarDate,
  resolveLocalCalendarDate
} from './fitnessCalculations';
import {
  buildProgramScheduleResolver,
  ProgramScheduleResolver,
} from './programSchedule';
import { resolveExerciseMetricEligibility } from './exerciseResolver';

// ----------------------------------------------------------------------------
// Types & Contracts
// ----------------------------------------------------------------------------

export interface StreakInsight {
  currentStreak: number;
  longestStreak: number;
  streakStartDate: string | null;
  streakEndDate: string | null;
  isUnavailable?: boolean;
}

export interface TrainingFrequencyInsight {
  sessionsPerWeek: number;
  completedSessions: number;
  previousSessions: number;
  change: number;
  sessionsChange: number;
}

export interface AdherenceInsight {
  rate: number;
  percent: number;
  completedScheduled: number;
  scheduledCoreWorkouts: number;
  evaluatedScheduledWorkouts: number;
  pendingScheduledWorkouts: number;
  missedPastCoreDays: number;
  scheduledRestDays: number;
  bonusCompletedSessions: number;
  isTodayPending: boolean;
}

export interface PREvent {
  id: string;
  logId?: string;
  exerciseDefinitionId: string;
  exerciseName: string;
  date: string;
  monthKey: string;
  weight: number;
  reps: number;
  e1rm: number;
  isWeightPR: boolean;
  isE1RMPR: boolean;
}

/**
 * Calculates the exact median of a numbers array.
 * Odd count -> exact middle value.
 * Even count -> average of the two middle values.
 * Empty array -> 0.
 */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface ExerciseStrengthTrendBreakdown {
  exerciseDefinitionId: string;
  exerciseName: string;
  currentBestE1RM: number;
  previousBestE1RM: number;
  percentChange: number;
}

export interface StrengthTrendInsight {
  percentChange: number | null;
  /** Median current best e1RM across comparable exercises (not a single athlete e1RM) */
  currentValue: number | null;
  /** Median previous best e1RM across comparable exercises (not a single athlete e1RM) */
  previousValue: number | null;
  /** Explicit alias for currentValue */
  medianCurrentE1RM?: number | null;
  /** Explicit alias for previousValue */
  medianPreviousE1RM?: number | null;
  comparableExercises: number;
  confidence: 'high' | 'medium' | 'low';
  exerciseBreakdown: ExerciseStrengthTrendBreakdown[];
}

export type PerformanceScoreStatus = 'Custom Index' | 'Unavailable';

export interface DateRange {
  start: string; // YYYY-MM-DD
  end: string;   // YYYY-MM-DD
}

export interface PerformanceEvaluationWindow {
  currentRange: DateRange;
  previousRange: DateRange;
}

export interface PerformanceScoreComponent {
  score: number | null;
  weight: number;
  baseWeight: number;
  available: boolean;
  sampleCount: number;
  minimumSampleCount: number;
  availabilityReason: string;
  windowType: 'current_window' | 'previous_window' | 'lifetime_baseline' | 'calendar_weeks';
  windowDescription: string;
  dateRange?: DateRange;
}

export interface PerformanceScoreInsight {
  score: number | null;
  status: PerformanceScoreStatus;
  components: {
    adherence: PerformanceScoreComponent;
    completion: PerformanceScoreComponent;
    strengthProgression: PerformanceScoreComponent;
    performanceVsPrevious: PerformanceScoreComponent;
    volumeConsistency: PerformanceScoreComponent;
  };
  confidence: 'high' | 'medium' | 'low';
  availableComponentsCount: number;
  availableWeightSum: number;
  unavailableReason: string | null;
  primaryFactors: string[];
  evaluationWindow: PerformanceEvaluationWindow;
}

// ----------------------------------------------------------------------------
// 1. Canonical Training Streak
// ----------------------------------------------------------------------------

export interface CalculateStreakOptions {
  index: FitnessIndex;
  coreWorkoutByCycleDayMap?: Map<number, Routine | LegacyWorkout>;
  cycleStart?: string | null;
  now?: Date | string;
  scheduleResolver?: ProgramScheduleResolver | CycleScheduleResolver;
  activeProgram?: TrainingProgram | null;
  routines?: Map<string, Routine> | readonly Routine[] | null;
}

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

// ----------------------------------------------------------------------------
// 2. Training Frequency
// ----------------------------------------------------------------------------

export interface CalculateFrequencyOptions {
  index: FitnessIndex;
  now?: Date | string;
  windowDays?: number; // default 28 days
}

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

// ----------------------------------------------------------------------------
// 3. Adherence Rate
// ----------------------------------------------------------------------------

export interface CalculateAdherenceOptions {
  index: FitnessIndex;
  coreWorkoutByCycleDayMap?: Map<number, Routine | LegacyWorkout>;
  cycleStart?: string | null;
  startDate?: Date | string;
  endDate?: Date | string;
  now?: Date | string;
  scheduleResolver?: ProgramScheduleResolver | CycleScheduleResolver;
  activeProgram?: TrainingProgram | null;
  routines?: Map<string, Routine> | readonly Routine[] | null;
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

// ----------------------------------------------------------------------------
// 4. Volume for Range
// ----------------------------------------------------------------------------

/**
 * Canonical volume calculation for a date range: sum(weight * reps).
 * Invariant: Only completed sets from verified completed sessions contribute.
 */
export function selectVolumeForRange(
  index: FitnessIndex,
  startDate: Date | string,
  endDate: Date | string
): number {
  const startStr = typeof startDate === 'string' ? startDate : format(startDate, 'yyyy-MM-dd');
  const endStr = typeof endDate === 'string' ? endDate : format(endDate, 'yyyy-MM-dd');

  let totalVolume = 0;
  Object.entries(index.volumeByDate).forEach(([dateStr, vol]) => {
    if (dateStr >= startStr && dateStr <= endStr) {
      totalVolume += vol;
    }
  });
  return totalVolume;
}

// ----------------------------------------------------------------------------
// 5. Strength Trend
// ----------------------------------------------------------------------------

/**
 * Exercise-level progression calculation comparing two date ranges.
 * Uses best valid Epley e1RM in each range.
 */
function calculateExerciseStrengthTrend(
  exerciseEntry: ExerciseIndexEntry,
  currentRange: DateRange,
  comparisonRange: DateRange
): ExerciseStrengthTrendBreakdown | null {
  // Strength e1RM comparisons apply strictly to sessions with valid external-load weight_reps eligibility
  const fallbackEligibility = resolveExerciseMetricEligibility({ meta: exerciseEntry.resolvedExercise });
  const isSessionEligible = (s: ExerciseIndexEntry['sessions'][number]) =>
    s.metricEligibility ? s.metricEligibility.supportsE1RM : fallbackEligibility.supportsE1RM;

  // entry.sessions only contains completed sessions with completed sets
  const currentSessions = exerciseEntry.sessions.filter(
    s => isSessionEligible(s) && isValidCalendarDate(s.date) && s.date >= currentRange.start && s.date <= currentRange.end && s.maxE1RM > 0
  );
  const previousSessions = exerciseEntry.sessions.filter(
    s => isSessionEligible(s) && isValidCalendarDate(s.date) && s.date >= comparisonRange.start && s.date <= comparisonRange.end && s.maxE1RM > 0
  );

  if (currentSessions.length === 0 || previousSessions.length === 0) {
    return null;
  }

  const currentBestE1RM = Math.max(...currentSessions.map(s => s.maxE1RM));
  const previousBestE1RM = Math.max(...previousSessions.map(s => s.maxE1RM));

  if (currentBestE1RM <= 0 || previousBestE1RM <= 0) {
    return null;
  }

  const percentChange = ((currentBestE1RM - previousBestE1RM) / previousBestE1RM) * 100;

  return {
    exerciseDefinitionId: exerciseEntry.exerciseDefinitionId,
    exerciseName: exerciseEntry.name,
    currentBestE1RM: Math.round(currentBestE1RM * 10) / 10,
    previousBestE1RM: Math.round(previousBestE1RM * 10) / 10,
    percentChange: Math.round(percentChange * 10) / 10
  };
}

export interface CalculateStrengthTrendOptions {
  index: FitnessIndex;
  currentRange: DateRange;
  comparisonRange: DateRange;
}

/**
 * Aggregates exercise-level e1RM progression robustly via median.
 * Protects against outliers, new exercises, and sparse history.
 */
export function calculateStrengthTrend({
  index,
  currentRange,
  comparisonRange
}: CalculateStrengthTrendOptions): StrengthTrendInsight {
  const exerciseBreakdown: ExerciseStrengthTrendBreakdown[] = [];

  index.exerciseIndex.forEach(entry => {
    const trend = calculateExerciseStrengthTrend(entry, currentRange, comparisonRange);
    if (trend) {
      exerciseBreakdown.push(trend);
    }
  });

  if (exerciseBreakdown.length === 0) {
    return {
      percentChange: null,
      currentValue: null,
      previousValue: null,
      comparableExercises: 0,
      confidence: 'low',
      exerciseBreakdown: []
    };
  }

  const medianChange = median(exerciseBreakdown.map(e => e.percentChange));
  const medianCurrent = median(exerciseBreakdown.map(e => e.currentBestE1RM));
  const medianPrevious = median(exerciseBreakdown.map(e => e.previousBestE1RM));

  const currentValue = Math.round(medianCurrent * 10) / 10;
  const previousValue = Math.round(medianPrevious * 10) / 10;

  let confidence: 'high' | 'medium' | 'low' = 'low';
  if (exerciseBreakdown.length === 1) {
    confidence = 'low';
  } else if (exerciseBreakdown.length === 2) {
    confidence = 'medium';
  } else if (exerciseBreakdown.length >= 3) {
    confidence = 'high';
  }

  return {
    percentChange: Math.round(medianChange * 10) / 10,
    currentValue,
    previousValue,
    medianCurrentE1RM: currentValue,
    medianPreviousE1RM: previousValue,
    comparableExercises: exerciseBreakdown.length,
    confidence,
    exerciseBreakdown
  };
}

// ----------------------------------------------------------------------------
// 6. Performance Score
// ----------------------------------------------------------------------------

export interface CalculatePerformanceScoreOptions {
  adherence: AdherenceInsight;
  strengthTrend?: StrengthTrendInsight;
  index: FitnessIndex;
  now?: Date | string;
  evaluationWindow?: PerformanceEvaluationWindow;
}

/**
 * Calculates contextual Performance Score (0-100) using 4 required core components (sum = 1.00):
 * - Adherence (30%)
 * - Completion (15%)
 * - Strength Progression (35%)
 * - Volume Consistency (20%)
 * Plus diagnostic-only Previous Session comparison (0% composite weight).
 */
export function calculatePerformanceScore({
  adherence,
  strengthTrend,
  index,
  now = new Date(),
  evaluationWindow
}: CalculatePerformanceScoreOptions): PerformanceScoreInsight {
  const primaryFactors: string[] = [];

  const validNow = resolveLocalCalendarDate(now);
  const currentEndStr = format(validNow, 'yyyy-MM-dd');
  const currentStartStr = format(subDays(validNow, 27), 'yyyy-MM-dd');
  const prevEndStr = format(subDays(validNow, 28), 'yyyy-MM-dd');
  const prevStartStr = format(subDays(validNow, 55), 'yyyy-MM-dd');

  const evalWindow: PerformanceEvaluationWindow = evaluationWindow || {
    currentRange: { start: currentStartStr, end: currentEndStr },
    previousRange: { start: prevStartStr, end: prevEndStr }
  };

  // Component 1: Adherence (baseWeight 0.30, minimum 4 evaluated scheduled core workouts)
  const minAdherenceSamples = 4;
  const adherenceSamples = adherence.evaluatedScheduledWorkouts;
  const adherenceAvailable = adherenceSamples >= minAdherenceSamples;
  let adherenceScore: number | null = null;
  if (adherenceAvailable) {
    adherenceScore = Math.min(100, Math.max(0, adherence.percent));
    if (adherenceScore >= 90) {
      primaryFactors.push(`High scheduled workout adherence (${adherence.percent}%)`);
    } else if (adherenceScore < 70) {
      primaryFactors.push(`Missed scheduled workouts detected (${adherence.missedPastCoreDays} skipped)`);
    }
  }

  const adherenceComponent: PerformanceScoreComponent = {
    score: adherenceScore,
    weight: 0.30,
    baseWeight: 0.30,
    available: adherenceAvailable,
    sampleCount: adherenceSamples,
    minimumSampleCount: minAdherenceSamples,
    availabilityReason: adherenceAvailable
      ? `Evaluated ${adherenceSamples} scheduled core workouts.`
      : `Requires at least ${minAdherenceSamples} evaluated scheduled core workouts (${adherenceSamples}/${minAdherenceSamples}).`,
    windowType: 'current_window',
    windowDescription: `Current evaluation window (${evalWindow.currentRange.start} to ${evalWindow.currentRange.end})`
  };

  // Component 2: Set completion (baseWeight 0.15, minimum 10 eligible set rows from verified completed sessions)
  const minCompletionSamples = 10;
  let eligibleSetRowsCount = 0;
  let completedSetRowsCount = 0;
  Object.entries(index.eligibleSetRowsByDate || {}).forEach(([d, rows]) => {
    if (isValidCalendarDate(d) && d >= evalWindow.currentRange.start && d <= evalWindow.currentRange.end) {
      eligibleSetRowsCount += rows || 0;
      completedSetRowsCount += index.completedSetsByDate?.[d] || 0;
    }
  });

  const resolvedCompletionRate =
    eligibleSetRowsCount > 0 ? completedSetRowsCount / eligibleSetRowsCount : undefined;

  const completionAvailable =
    eligibleSetRowsCount >= minCompletionSamples &&
    resolvedCompletionRate !== undefined &&
    Number.isFinite(resolvedCompletionRate);

  let completionScore: number | null = null;
  if (completionAvailable && resolvedCompletionRate !== undefined) {
    completionScore = Math.min(100, Math.max(0, Math.round(resolvedCompletionRate * 100)));
    if (completionScore >= 90) {
      primaryFactors.push('Consistent set completion rate');
    }
  }

  const completionComponent: PerformanceScoreComponent = {
    score: completionScore,
    weight: 0.15,
    baseWeight: 0.15,
    available: completionAvailable,
    sampleCount: eligibleSetRowsCount,
    minimumSampleCount: minCompletionSamples,
    availabilityReason: completionAvailable
      ? `Evaluated ${eligibleSetRowsCount} eligible set rows across completed sessions.`
      : `Requires at least ${minCompletionSamples} eligible set rows from completed sessions (${eligibleSetRowsCount}/${minCompletionSamples}).`,
    windowType: 'current_window',
    windowDescription: `Current evaluation window (${evalWindow.currentRange.start} to ${evalWindow.currentRange.end})`
  };

  // Component 3: Strength progression (baseWeight 0.35, minimum 3 comparable weighted exercises)
  const minStrengthSamples = 3;
  const strengthSamples = strengthTrend?.comparableExercises ?? 0;
  const strengthAvailable =
    strengthSamples >= minStrengthSamples &&
    strengthTrend?.percentChange !== null &&
    strengthTrend?.percentChange !== undefined &&
    Number.isFinite(strengthTrend.percentChange);

  let strengthScore: number | null = null;
  if (strengthAvailable && strengthTrend && strengthTrend.percentChange !== null) {
    const baseline = 75;
    const scaled = baseline + (strengthTrend.percentChange * 5);
    strengthScore = Math.min(100, Math.max(0, Math.round(scaled)));
    if (strengthTrend.percentChange > 0) {
      primaryFactors.push(`Strength progression: +${strengthTrend.percentChange.toFixed(1)}%`);
    } else if (strengthTrend.percentChange < 0) {
      primaryFactors.push(`Strength regression: ${strengthTrend.percentChange.toFixed(1)}%`);
    } else {
      primaryFactors.push('Strength maintenance steady');
    }
  }

  const strengthProgressionComponent: PerformanceScoreComponent = {
    score: strengthScore,
    weight: 0.35,
    baseWeight: 0.35,
    available: strengthAvailable,
    sampleCount: strengthSamples,
    minimumSampleCount: minStrengthSamples,
    availabilityReason: strengthAvailable
      ? `Compared ${strengthSamples} weighted exercises across current and prior windows.`
      : `Requires at least ${minStrengthSamples} comparable weighted exercises (${strengthSamples}/${minStrengthSamples}).`,
    windowType: 'previous_window',
    windowDescription: `Current window (${evalWindow.currentRange.start} to ${evalWindow.currentRange.end}) vs previous window (${evalWindow.previousRange.start} to ${evalWindow.previousRange.end})`
  };

  // Diagnostic-only Component 4: Previous Session comparison (weight 0, excluded from composite)
  const minPrevPairSamples = 3;
  const recentRatios: number[] = [];
  const comparedPairsSummary: string[] = [];
  const windowStartStr = evalWindow.currentRange.start;
  const windowEndStr = evalWindow.currentRange.end;
  const maxPrecedingAgeDaysStr = format(subDays(resolveLocalCalendarDate(evalWindow.currentRange.end), 90), 'yyyy-MM-dd');

  index.exerciseIndex.forEach(entry => {
    const fallbackEligibility = resolveExerciseMetricEligibility({ meta: entry.resolvedExercise });
    const eligibleSessions = entry.sessions.filter(s =>
      s.metricEligibility ? s.metricEligibility.supportsE1RM : fallbackEligibility.supportsE1RM
    );
    if (eligibleSessions.length >= 2) {
      const s0 = eligibleSessions[0];
      const s1 = eligibleSessions[1];
      if (!isValidCalendarDate(s0.date) || !isValidCalendarDate(s1.date)) return;
      if (s0.date < windowStartStr || s0.date > windowEndStr) return;
      if (s1.date < maxPrecedingAgeDaysStr) return;
      if (s0.maxE1RM > 0 && s1.maxE1RM > 0) {
        recentRatios.push(s0.maxE1RM / s1.maxE1RM);
        comparedPairsSummary.push(`${s0.date} vs ${s1.date}`);
      }
    }
  });

  const prevPairSamples = recentRatios.length;
  const performanceAvailable = prevPairSamples >= minPrevPairSamples;
  let performanceScoreVal: number | null = null;
  if (performanceAvailable) {
    const medianRatio = median(recentRatios);
    if (medianRatio >= 1.05) performanceScoreVal = 95;
    else if (medianRatio >= 1.0) performanceScoreVal = 85;
    else if (medianRatio >= 0.95) performanceScoreVal = 75;
    else if (medianRatio >= 0.90) performanceScoreVal = 65;
    else performanceScoreVal = 50;
  }

  const latestComparedContext = comparedPairsSummary.length > 0
    ? ` (${comparedPairsSummary.slice(0, 2).join(', ')}${comparedPairsSummary.length > 2 ? ` +${comparedPairsSummary.length - 2} more` : ''})`
    : '';

  const performanceVsPreviousComponent: PerformanceScoreComponent = {
    score: performanceScoreVal,
    weight: 0,
    baseWeight: 0,
    available: performanceAvailable,
    sampleCount: prevPairSamples,
    minimumSampleCount: minPrevPairSamples,
    availabilityReason: performanceAvailable
      ? `Diagnostic only: compared ${prevPairSamples} recent weighted sessions vs immediately preceding session${latestComparedContext}.`
      : `Diagnostic only: requires at least ${minPrevPairSamples} comparable weighted session pairs (${prevPairSamples}/${minPrevPairSamples}).`,
    windowType: 'current_window',
    windowDescription: `Latest session in ${evalWindow.currentRange.start} to ${evalWindow.currentRange.end} vs immediately preceding session (up to 90d prior)`
  };

  // Component 5: Weekly volume regularity (baseWeight 0.20, minimum 3 eligible weeks from latest 4 fully elapsed Mon-Sun weeks)
  const minVolumeWeeks = 3;
  let volumeScore: number | null = null;

  const validEvalEnd = resolveLocalCalendarDate(evalWindow.currentRange.end);
  const evalEndStr = format(validEvalEnd, 'yyyy-MM-dd');
  const currentWeekStart = startOfWeek(validEvalEnd, { weekStartsOn: 1 });

  const firstSessionStr = index.lifetimeStats.firstSessionDate;
  const hasHistory = Boolean(firstSessionStr && isValidCalendarDate(firstSessionStr));
  const earliestWeekStart = hasHistory
    ? startOfWeek(parseISO(firstSessionStr!), { weekStartsOn: 1 })
    : currentWeekStart;

  const elapsedCalendarWeeks: {
    weekStartStr: string;
    weekEndStr: string;
    volume: number;
    isZeroExternalCompletedWeek: boolean;
  }[] = [];

  for (let i = 5; i >= 0; i--) {
    const wStart = subWeeks(currentWeekStart, i);
    const wEnd = endOfWeek(wStart, { weekStartsOn: 1 });
    const wStartStr = format(wStart, 'yyyy-MM-dd');
    const wEndStr = format(wEnd, 'yyyy-MM-dd');

    // Exclude the current incomplete week (and any future week beyond evalEndStr),
    // independent of evalWindow.currentRange.start so 28D boundary shifts never drop an elapsed week.
    if (wEndStr >= evalEndStr) continue;
    if (!hasHistory || wStart < earliestWeekStart) continue;

    const weekDays = eachDayOfInterval({ start: wStart, end: wEnd });
    let weekExternalVolume = 0;
    let weekCompletedSessions = 0;

    weekDays.forEach(d => {
      const dStr = format(d, 'yyyy-MM-dd');
      weekExternalVolume += index.volumeByDate[dStr] || 0;
      weekCompletedSessions += index.completedSessionCountByDate?.[dStr] || 0;
    });

    elapsedCalendarWeeks.push({
      weekStartStr: wStartStr,
      weekEndStr: wEndStr,
      volume: weekExternalVolume,
      isZeroExternalCompletedWeek: weekCompletedSessions > 0 && weekExternalVolume === 0
    });
  }

  const latestFourElapsedWeeks = elapsedCalendarWeeks.slice(-4);
  // Exclude completed weeks with no external tonnage from external-tonnage regularity samples
  const evaluatedWeeks = latestFourElapsedWeeks.filter(w => !w.isZeroExternalCompletedWeek);
  const volumeSamples = evaluatedWeeks.length;
  const volumeAvailable = hasHistory && volumeSamples >= minVolumeWeeks;
  const actualVolumeRange: DateRange | undefined =
    latestFourElapsedWeeks.length > 0
      ? {
          start: latestFourElapsedWeeks[0].weekStartStr,
          end: latestFourElapsedWeeks[latestFourElapsedWeeks.length - 1].weekEndStr
        }
      : undefined;

  if (volumeAvailable) {
    const evaluatedVolumes = evaluatedWeeks.map(w => w.volume);
    const minV = Math.min(...evaluatedVolumes);
    const maxV = Math.max(...evaluatedVolumes);

    if (minV === 0) {
      volumeScore = 50;
      primaryFactors.push('Inconsistent weekly volume regularity (zero-volume elapsed week detected)');
    } else {
      const ratio = maxV > 0 ? minV / maxV : 0;
      if (ratio >= 0.7) {
        volumeScore = 90;
        primaryFactors.push('Consistent weekly volume regularity across completed weeks');
      } else if (ratio >= 0.5) {
        volumeScore = 75;
      } else {
        volumeScore = 60;
      }
    }
  }

  const volumeConsistencyComponent: PerformanceScoreComponent = {
    score: volumeScore,
    weight: 0.20,
    baseWeight: 0.20,
    available: volumeAvailable,
    sampleCount: volumeSamples,
    minimumSampleCount: minVolumeWeeks,
    availabilityReason: volumeAvailable
      ? `Evaluated ${volumeSamples} eligible Mon–Sun weeks (${actualVolumeRange!.start} to ${actualVolumeRange!.end}).`
      : actualVolumeRange
      ? `Requires at least ${minVolumeWeeks} eligible Mon–Sun weeks in ${actualVolumeRange.start} to ${actualVolumeRange.end} (${volumeSamples}/${minVolumeWeeks}).`
      : `Requires at least ${minVolumeWeeks} fully elapsed Mon–Sun calendar weeks (${volumeSamples}/${minVolumeWeeks}).`,
    windowType: 'calendar_weeks',
    ...(actualVolumeRange ? { dateRange: actualVolumeRange } : {}),
    windowDescription: actualVolumeRange
      ? `Latest ${latestFourElapsedWeeks.length} elapsed Mon–Sun calendar weeks (${actualVolumeRange.start} to ${actualVolumeRange.end}, partial current week excluded)`
      : `Latest 4 elapsed Mon–Sun calendar weeks prior to ${evalEndStr} (partial current week excluded)`
  };

  const componentsMap = {
    adherence: adherenceComponent,
    completion: completionComponent,
    strengthProgression: strengthProgressionComponent,
    performanceVsPrevious: performanceVsPreviousComponent,
    volumeConsistency: volumeConsistencyComponent
  };

  const activeCoreComponents = [
    adherenceComponent,
    completionComponent,
    strengthProgressionComponent,
    volumeConsistencyComponent
  ];

  const availableComponents = activeCoreComponents.filter(c => c.available && c.score !== null);
  const availableComponentsCount = availableComponents.length;
  const availableWeightSum = Math.round(availableComponents.reduce((sum, c) => sum + c.baseWeight, 0) * 100) / 100;

  // Composite eligibility gate: requires ALL 4 active core components (100% weight)
  if (availableComponentsCount < 4 || availableWeightSum < 1.0) {
    const missingNames: string[] = [];
    if (!adherenceComponent.available) missingNames.push('Adherence');
    if (!completionComponent.available) missingNames.push('Set Completion');
    if (!strengthProgressionComponent.available) missingNames.push('Strength Progression');
    if (!volumeConsistencyComponent.available) missingNames.push('Volume Consistency');

    const reason =
      `Composite score unavailable (${availableComponentsCount}/4 core components ready, ${Math.round(availableWeightSum * 100)}% of 100% weight). ` +
      (missingNames.length > 0 ? `Insufficient evidence for: ${missingNames.join(', ')}.` : '');

    return {
      score: null,
      status: 'Unavailable',
      components: componentsMap,
      confidence: 'low',
      availableComponentsCount,
      availableWeightSum,
      unavailableReason: reason,
      primaryFactors: [reason],
      evaluationWindow: evalWindow
    };
  }

  const weightedSum = availableComponents.reduce((sum, c) => sum + (c.score! * c.baseWeight), 0);
  const finalScore = Math.round(weightedSum / availableWeightSum);

  const hasStrongEvidence =
    adherenceComponent.sampleCount >= 6 &&
    completionComponent.sampleCount >= 20 &&
    strengthProgressionComponent.sampleCount >= 4 &&
    volumeConsistencyComponent.sampleCount >= 4;

  const confidence: 'high' | 'medium' | 'low' = hasStrongEvidence ? 'high' : 'medium';

  return {
    score: finalScore,
    status: 'Custom Index',
    components: componentsMap,
    confidence,
    availableComponentsCount,
    availableWeightSum,
    unavailableReason: null,
    primaryFactors,
    evaluationWindow: evalWindow
  };
}

// ----------------------------------------------------------------------------
// 7. Canonical PR Events
// ----------------------------------------------------------------------------

/**
 * Calculates canonical PR events across session history.
 * Strictly tracks external-load exercises.
 * Invariant: A single completed set that simultaneously establishes a Weight PR and e1RM PR
 * counts as ONE user-visible PR event.
 */
export function calculatePREvents(
  index: FitnessIndex,
  referenceToday?: Date | string
): PREvent[] {
  const prEvents: PREvent[] = [];
  const runningMaxWeight = new Map<string, number>();
  const runningMaxWeightReps = new Map<string, number>();
  const runningMaxE1RM = new Map<string, number>();

  let cutoffTodayStr = index.referenceTodayStr;
  if (referenceToday !== undefined) {
    cutoffTodayStr = format(resolveLocalCalendarDate(referenceToday), 'yyyy-MM-dd');
  } else if (!cutoffTodayStr) {
    cutoffTodayStr = format(new Date(), 'yyyy-MM-dd');
  }

  // Process chronologically across verified non-future completed sessions
  const chronologicalLogs = index.sortedLogsAscending.filter(
    log => isCompletedSession(log) && isValidCalendarDate(log.date) && log.date <= cutoffTodayStr!
  );

  chronologicalLogs.forEach(log => {
    const monthKey = log.date.substring(0, 7);
    const setCounterByNormId = new Map<string, number>();

    Object.entries(log.sets || {}).forEach(([assignmentKey, sets]) => {
      const snap = log.exerciseSnapshots?.[assignmentKey];
      const performedDefId =
        snap?.exerciseDefinitionId && snap.exerciseDefinitionId.trim()
          ? snap.exerciseDefinitionId.trim()
          : assignmentKey;
      const meta = index.exerciseMetaById.get(performedDefId);
      const eligibility = resolveExerciseMetricEligibility({ snapshot: snap, meta });
      if (!eligibility.supportsWeightPR && !eligibility.supportsE1RM) return;
      const normId = meta?.id || performedDefId;
      const exName =
        snap?.name && snap.name !== 'Unknown Exercise' && !snap.metadataIncomplete
          ? snap.name
          : (meta?.name || 'Exercise');

      (sets as SetLog[]).forEach((set) => {
        const sIdx = setCounterByNormId.get(normId) || 0;
        setCounterByNormId.set(normId, sIdx + 1);
        if (!set.done || set.setType === 'warmup') return;
        const w = parseStrictWeight(set.weight, 0.0001, 5000);
        const r = parseStrictReps(set.reps, 1, 1000);
        if (w === null || r === null) return;

        const e1rm = calculateE1RM(w, r);

        const prevMaxW = runningMaxWeight.get(normId) || 0;
        const prevMaxWReps = runningMaxWeightReps.get(normId) || 0;
        const prevMaxE1 = runningMaxE1RM.get(normId) || 0;

        const isWeightPR = w > prevMaxW || (w === prevMaxW && r > prevMaxWReps);
        const isE1RMPR = e1rm > prevMaxE1;

        if (isWeightPR || isE1RMPR) {
          prEvents.push({
            id: `${log.id}_${normId}_${sIdx}`,
            logId: log.id,
            exerciseDefinitionId: normId,
            exerciseName: exName,
            date: log.date,
            monthKey,
            weight: w,
            reps: r,
            e1rm,
            isWeightPR,
            isE1RMPR
          });

          if (isWeightPR) {
            runningMaxWeight.set(normId, w);
            runningMaxWeightReps.set(normId, r);
          }
          if (isE1RMPR) runningMaxE1RM.set(normId, e1rm);
        }
      });
    });
  });

  return prEvents;
}

// ----------------------------------------------------------------------------
// 8. Exercise-Level Progression Comparisons (Phase C9)
// ----------------------------------------------------------------------------

export type ExerciseProgressionStatus = 'improving' | 'maintaining' | 'declining';

export interface ExerciseProgressionComparisonItem {
  exerciseDefinitionId: string;
  exerciseName: string;
  currentBestE1RM: number;
  previousBestE1RM: number;
  percentChange: number;
  status: ExerciseProgressionStatus;
  currentRange: DateRange;
  previousRange: DateRange;
  currentSamples: number;
  previousSamples: number;
}

/**
 * Classifies per-exercise weighted e1RM progression across equal-length windows.
 * Thresholds: >= +2.5% improving, <= -2.5% declining, otherwise maintaining.
 * Excludes non-external movements and exercises lacking positive e1RM in either window.
 */
export function selectExerciseProgressionComparisons(
  index: FitnessIndex,
  currentRange: DateRange,
  comparisonRange: DateRange
): ExerciseProgressionComparisonItem[] {
  const results: ExerciseProgressionComparisonItem[] = [];

  index.exerciseIndex.forEach(entry => {
    const fallbackEligibility = resolveExerciseMetricEligibility({ meta: entry.resolvedExercise });
    const isSessionEligible = (s: ExerciseIndexEntry['sessions'][number]) =>
      s.metricEligibility ? s.metricEligibility.supportsE1RM : fallbackEligibility.supportsE1RM;

    const currentSessions = entry.sessions.filter(
      s => isSessionEligible(s) && isValidCalendarDate(s.date) && s.date >= currentRange.start && s.date <= currentRange.end && s.maxE1RM > 0
    );
    const previousSessions = entry.sessions.filter(
      s => isSessionEligible(s) && isValidCalendarDate(s.date) && s.date >= comparisonRange.start && s.date <= comparisonRange.end && s.maxE1RM > 0
    );

    if (currentSessions.length === 0 || previousSessions.length === 0) {
      return;
    }

    const currentBestE1RM = Math.round(Math.max(...currentSessions.map(s => s.maxE1RM)) * 10) / 10;
    const previousBestE1RM = Math.round(Math.max(...previousSessions.map(s => s.maxE1RM)) * 10) / 10;
    if (currentBestE1RM <= 0 || previousBestE1RM <= 0) return;

    const percentChange = Math.round((((currentBestE1RM - previousBestE1RM) / previousBestE1RM) * 100) * 10) / 10;
    const status: ExerciseProgressionStatus =
      percentChange >= 2.5
        ? 'improving'
        : percentChange <= -2.5
        ? 'declining'
        : 'maintaining';

    results.push({
      exerciseDefinitionId: entry.exerciseDefinitionId,
      exerciseName: entry.name,
      currentBestE1RM,
      previousBestE1RM,
      percentChange,
      status,
      currentRange,
      previousRange: comparisonRange,
      currentSamples: currentSessions.length,
      previousSamples: previousSessions.length
    });
  });

  return results.sort(
    (a, b) => Math.abs(b.percentChange) - Math.abs(a.percentChange) || a.exerciseName.localeCompare(b.exerciseName)
  );
}

// ----------------------------------------------------------------------------
// 9. Longitudinal Balance Alerts (Phase D6)
// ----------------------------------------------------------------------------

export interface LongitudinalBalanceAlert {
  id: string;
  kind: 'muscle_distribution_shift' | 'coverage_notice';
  severity: 'caution' | 'info';
  muscle?: MuscleGroup;
  title: string;
  summary: string;
  weeksObserved: number;
  matchingWeeksCount: number;
  coveragePercent: number | null;
}

export function selectLongitudinalBalanceAlerts({
  weeklyTrends,
  movementPatternBalance
}: {
  weeklyTrends: WeeklyAnalyticsTrendsResult;
  movementPatternBalance?: MovementPatternBalanceResult;
}): LongitudinalBalanceAlert[] {
  const alerts: LongitudinalBalanceAlert[] = [];
  const completeWeeks = weeklyTrends.weeks.filter(w => w.status === 'complete');

  // 1. Personal-baseline WSE concentration shifts (requires >= 4 complete weeks & >= 70% coverage)
  if (completeWeeks.length >= 4) {
    const baselineWeeks = completeWeeks.slice(-4, -1);
    const latestComplete = completeWeeks[completeWeeks.length - 1];
    const latestCov = latestComplete.attributionCoverage.coveragePercent;
    const minBaselineCov = baselineWeeks.reduce<number>(
      (minVal, w) => Math.min(minVal, w.attributionCoverage.coveragePercent ?? 0),
      100
    );

    if (
      latestCov !== null &&
      latestCov >= 70 &&
      minBaselineCov >= 70 &&
      latestComplete.totalWSE > 0
    ) {
      const shiftCandidates: { muscle: MuscleGroup; latestShare: number; baselineShare: number; diffPts: number }[] = [];

      ALL_MUSCLE_GROUPS.forEach(muscle => {
        const latestShare = (latestComplete.wseByMuscle[muscle] / latestComplete.totalWSE) * 100;
        const baselineShares = baselineWeeks
          .filter(w => w.totalWSE > 0)
          .map(w => (w.wseByMuscle[muscle] / w.totalWSE) * 100);
        if (baselineShares.length < 3) return;
        const avgBaselineShare = baselineShares.reduce((s, v) => s + v, 0) / baselineShares.length;
        const diffPts = latestShare - avgBaselineShare;
        if (diffPts >= 12 && latestShare >= avgBaselineShare * 1.5) {
          shiftCandidates.push({
            muscle,
            latestShare: Math.round(latestShare * 10) / 10,
            baselineShare: Math.round(avgBaselineShare * 10) / 10,
            diffPts: Math.round(diffPts * 10) / 10
          });
        }
      });

      shiftCandidates
        .sort((a, b) => b.diffPts - a.diffPts || a.muscle.localeCompare(b.muscle))
        .slice(0, 2)
        .forEach(cand => {
          alerts.push({
            id: `wse-shift-${cand.muscle}`,
            kind: 'muscle_distribution_shift',
            severity: 'info',
            muscle: cand.muscle,
            title: `${MUSCLE_GROUP_LABELS[cand.muscle]} WSE concentration shift`,
            summary: `${MUSCLE_GROUP_LABELS[cand.muscle]} accounted for ${cand.latestShare}% of completed WSE in ${latestComplete.label} (${cand.baselineShare}% prior 3-week baseline) — higher than your recent personal distribution.`,
            weeksObserved: 4,
            matchingWeeksCount: 1,
            coveragePercent: latestCov
          });
        });
    }
  }

  // 3. Explicit low movement-pattern coverage disclosure when requested
  if (
    movementPatternBalance &&
    movementPatternBalance.totalEligibleSets >= 10 &&
    movementPatternBalance.coveragePercent !== null &&
    movementPatternBalance.coveragePercent < 50
  ) {
    alerts.push({
      id: 'movement-pattern-coverage-low',
      kind: 'coverage_notice',
      severity: 'info',
      title: 'Movement pattern classification incomplete',
      summary: `${movementPatternBalance.classifiedSets} of ${movementPatternBalance.totalEligibleSets} completed sets (${movementPatternBalance.coveragePercent}%) have an assigned movement pattern.`,
      weeksObserved: completeWeeks.length,
      matchingWeeksCount: 0,
      coveragePercent: movementPatternBalance.coveragePercent
    });
  }

  return alerts;
}

// ----------------------------------------------------------------------------
// 10. Evidence-Based Progress Findings (Phase C11 & D7)
// ----------------------------------------------------------------------------

export type EvidenceFindingType =
  | 'strength_improvement'
  | 'strength_decline'
  | 'workload_change'
  | 'cadence_change'
  | 'muscle_distribution'
  | 'balance_alert';

export interface EvidenceProgressFinding {
  id: string;
  type: EvidenceFindingType;
  priority: number;
  summary: string;
  currentValue: string;
  previousValue: string;
  changeText: string;
  currentRange: DateRange | null;
  previousRange: DateRange | null;
  sampleCount: number;
  coveragePercent: number | null;
  confidence: 'high' | 'medium';
  entityIds: string[];
}

export function selectEvidenceProgressFindings({
  timeRange,
  periodComparison,
  weeklyTrends,
  exerciseProgressions,
  longitudinalAlerts,
  muscleBalance
}: {
  timeRange: AnalyticsTimeRange;
  periodComparison: PeriodComparisonSummary | null;
  weeklyTrends: WeeklyAnalyticsTrendsResult;
  exerciseProgressions: ExerciseProgressionComparisonItem[];
  longitudinalAlerts: LongitudinalBalanceAlert[];
  muscleBalance?: MuscleBalanceResult;
}): EvidenceProgressFinding[] {
  const findings: EvidenceProgressFinding[] = [];
  const usedMetrics = new Set<string>();

  // 1. Strongest comparable weighted improvement
  const topImprovement = exerciseProgressions
    .filter(p => p.status === 'improving')
    .sort((a, b) => b.percentChange - a.percentChange || a.exerciseName.localeCompare(b.exerciseName))[0];
  if (topImprovement) {
    usedMetrics.add(`ex:${topImprovement.exerciseDefinitionId}`);
    findings.push({
      id: `strength-up-${topImprovement.exerciseDefinitionId}`,
      type: 'strength_improvement',
      priority: 1,
      summary: `${topImprovement.exerciseName} estimated 1RM rose +${topImprovement.percentChange}% (${topImprovement.previousBestE1RM}kg to ${topImprovement.currentBestE1RM}kg) vs prior window.`,
      currentValue: `${topImprovement.currentBestE1RM}kg`,
      previousValue: `${topImprovement.previousBestE1RM}kg`,
      changeText: `+${topImprovement.percentChange}%`,
      currentRange: topImprovement.currentRange,
      previousRange: topImprovement.previousRange,
      sampleCount: topImprovement.currentSamples + topImprovement.previousSamples,
      coveragePercent: null,
      confidence: topImprovement.currentSamples >= 2 && topImprovement.previousSamples >= 2 ? 'high' : 'medium',
      entityIds: [topImprovement.exerciseDefinitionId]
    });
  }

  // 2. Comparable weighted decline
  const topDecline = exerciseProgressions
    .filter(p => p.status === 'declining')
    .sort((a, b) => a.percentChange - b.percentChange || a.exerciseName.localeCompare(b.exerciseName))[0];
  if (topDecline) {
    usedMetrics.add(`ex:${topDecline.exerciseDefinitionId}`);
    findings.push({
      id: `strength-down-${topDecline.exerciseDefinitionId}`,
      type: 'strength_decline',
      priority: 2,
      summary: `${topDecline.exerciseName} estimated 1RM declined ${topDecline.percentChange}% (${topDecline.previousBestE1RM}kg to ${topDecline.currentBestE1RM}kg) vs prior window.`,
      currentValue: `${topDecline.currentBestE1RM}kg`,
      previousValue: `${topDecline.previousBestE1RM}kg`,
      changeText: `${topDecline.percentChange}%`,
      currentRange: topDecline.currentRange,
      previousRange: topDecline.previousRange,
      sampleCount: topDecline.currentSamples + topDecline.previousSamples,
      coveragePercent: null,
      confidence: topDecline.currentSamples >= 2 && topDecline.previousSamples >= 2 ? 'high' : 'medium',
      entityIds: [topDecline.exerciseDefinitionId]
    });
  }

  // 3. Period-over-period external tonnage change (valid positive prior baseline only)
  if (
    timeRange !== 'all' &&
    periodComparison &&
    periodComparison.volume.status === 'valid' &&
    periodComparison.volume.changePct !== null &&
    Math.abs(periodComparison.volume.changePct) >= 10 &&
    periodComparison.current.completedSessions >= 2 &&
    periodComparison.previous.completedSessions >= 2
  ) {
    const pct = periodComparison.volume.changePct;
    const sign = pct > 0 ? '+' : '';
    usedMetrics.add('period_volume');
    findings.push({
      id: `volume-shift-${periodComparison.currentRange.start}`,
      type: 'workload_change',
      priority: 3,
      summary: `Completed external-load tonnage changed ${sign}${pct}% (${Math.round(periodComparison.previous.volume).toLocaleString()} kg to ${Math.round(periodComparison.current.volume).toLocaleString()} kg) vs preceding ${timeRange.toUpperCase()}.`,
      currentValue: `${Math.round(periodComparison.current.volume).toLocaleString()} kg`,
      previousValue: `${Math.round(periodComparison.previous.volume).toLocaleString()} kg`,
      changeText: `${sign}${pct}%`,
      currentRange: periodComparison.currentRange,
      previousRange: periodComparison.previousRange,
      sampleCount: periodComparison.current.completedSessions + periodComparison.previous.completedSessions,
      coveragePercent: null,
      confidence: periodComparison.current.completedSessions >= 4 && periodComparison.previous.completedSessions >= 4 ? 'high' : 'medium',
      entityIds: []
    });
  } else if (
    timeRange !== 'all' &&
    periodComparison &&
    periodComparison.completedSets.status === 'valid' &&
    periodComparison.completedSets.changePct !== null &&
    Math.abs(periodComparison.completedSets.changePct) >= 15 &&
    periodComparison.current.completedSets >= 6 &&
    periodComparison.previous.completedSets >= 6 &&
    !usedMetrics.has('period_volume')
  ) {
    const pct = periodComparison.completedSets.changePct;
    const sign = pct > 0 ? '+' : '';
    usedMetrics.add('period_sets');
    findings.push({
      id: `sets-shift-${periodComparison.currentRange.start}`,
      type: 'workload_change',
      priority: 3,
      summary: `Completed sets changed ${sign}${pct}% (${periodComparison.previous.completedSets} to ${periodComparison.current.completedSets} sets) vs preceding ${timeRange.toUpperCase()}.`,
      currentValue: `${periodComparison.current.completedSets} sets`,
      previousValue: `${periodComparison.previous.completedSets} sets`,
      changeText: `${sign}${pct}%`,
      currentRange: periodComparison.currentRange,
      previousRange: periodComparison.previousRange,
      sampleCount: periodComparison.current.completedSessions + periodComparison.previous.completedSessions,
      coveragePercent: null,
      confidence: 'medium',
      entityIds: []
    });
  }

  // 4. Persistent longitudinal balance alerts (personal distribution baseline)
  longitudinalAlerts.forEach(alert => {
    if (alert.kind === 'coverage_notice') return;
    const metricKey = alert.muscle ? `muscle:${alert.muscle}` : alert.id;
    if (usedMetrics.has(metricKey)) return;
    usedMetrics.add(metricKey);
    findings.push({
      id: `alert-${alert.id}`,
      type: 'balance_alert',
      priority: 4,
      summary: alert.summary,
      currentValue: `${alert.matchingWeeksCount}/${alert.weeksObserved} wks`,
      previousValue: 'Personal baseline',
      changeText: alert.title,
      currentRange: weeklyTrends.rangeStart ? { start: weeklyTrends.rangeStart, end: weeklyTrends.rangeEnd } : null,
      previousRange: null,
      sampleCount: alert.weeksObserved,
      coveragePercent: alert.coveragePercent,
      confidence: alert.weeksObserved >= 4 ? 'high' : 'medium',
      entityIds: alert.muscle ? [alert.muscle] : []
    });
  });

  // 5. Completed session frequency comparison
  if (
    timeRange !== 'all' &&
    periodComparison &&
    periodComparison.completedSessions.status === 'valid' &&
    periodComparison.completedSessions.delta !== null &&
    Math.abs(periodComparison.completedSessions.delta) >= 2
  ) {
    const delta = periodComparison.completedSessions.delta;
    const sign = delta > 0 ? '+' : '';
    usedMetrics.add('period_sessions');
    findings.push({
      id: `cadence-shift-${periodComparison.currentRange.start}`,
      type: 'cadence_change',
      priority: 5,
      summary: `Completed session count moved by ${sign}${delta} (${periodComparison.previous.completedSessions} to ${periodComparison.current.completedSessions} sessions) vs prior equal-length window.`,
      currentValue: `${periodComparison.current.completedSessions} sessions`,
      previousValue: `${periodComparison.previous.completedSessions} sessions`,
      changeText: `${sign}${delta} sessions`,
      currentRange: periodComparison.currentRange,
      previousRange: periodComparison.previousRange,
      sampleCount: periodComparison.current.completedSessions + periodComparison.previous.completedSessions,
      coveragePercent: null,
      confidence: periodComparison.previous.completedSessions >= 3 ? 'high' : 'medium',
      entityIds: []
    });
  }

  // 6. Anatomical WSE distribution comparison (requires >= 60% attribution coverage in both periods)
  if (timeRange !== 'all' && periodComparison) {
    const curBal = muscleBalance || periodComparison.current.muscleBalance;
    const prevBal = periodComparison.previous.muscleBalance;
    const curCov = curBal.coverage.coveragePercent;
    const prevCov = prevBal.coverage.coveragePercent;

    if (
      curCov !== null &&
      prevCov !== null &&
      curCov >= 60 &&
      prevCov >= 60 &&
      curBal.totalAttributedWSE > 0 &&
      prevBal.totalAttributedWSE > 0
    ) {
      const prevShareMap = new Map<MuscleGroup, number>(
        prevBal.allGroups.map(g => [g.muscle, g.sharePercent])
      );
      const topShift = curBal.allGroups
        .map(g => {
          const prevShare = prevShareMap.get(g.muscle) ?? 0;
          return {
            ...g,
            prevShare,
            diff: Math.round((g.sharePercent - prevShare) * 10) / 10
          };
        })
        .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.muscle.localeCompare(b.muscle))[0];

      if (topShift && Math.abs(topShift.diff) >= 5 && !usedMetrics.has(`muscle:${topShift.muscle}`)) {
        const sign = topShift.diff > 0 ? '+' : '';
        findings.push({
          id: `wse-period-${topShift.muscle}`,
          type: 'muscle_distribution',
          priority: 6,
          summary: `Estimated ${topShift.label} WSE share shifted ${sign}${topShift.diff} pts (${topShift.prevShare}% to ${topShift.sharePercent}%, ${curCov}% attribution coverage).`,
          currentValue: `${topShift.sharePercent}%`,
          previousValue: `${topShift.prevShare}%`,
          changeText: `${sign}${topShift.diff} pts`,
          currentRange: periodComparison.currentRange,
          previousRange: periodComparison.previousRange,
          sampleCount: curBal.coverage.totalEligibleSets + prevBal.coverage.totalEligibleSets,
          coveragePercent: curCov,
          confidence: curCov >= 80 && prevCov >= 80 ? 'high' : 'medium',
          entityIds: [topShift.muscle]
        });
      }
    }
  }

  return findings.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}

export interface UnifiedPerformanceInsight {
  id: string;
  priority: number;
  title?: string;
  summary: string;
  metaLine?: string;
  badgeLabel?: string;
  badgeColor: 'emerald' | 'amber' | 'red' | 'zinc';
}

/**
 * Merges evidence findings and longitudinal alerts into one deduplicated, priority-sorted list
 * so Performance Insights never renders duplicate or conflicting cards.
 */
export function selectUnifiedPerformanceInsights({
  evidenceFindings,
  longitudinalAlerts,
  fallbackSentences = []
}: {
  evidenceFindings: EvidenceProgressFinding[];
  longitudinalAlerts: LongitudinalBalanceAlert[];
  fallbackSentences?: string[];
}): UnifiedPerformanceInsight[] {
  const items: UnifiedPerformanceInsight[] = [];
  const seenIds = new Set<string>();

  for (const finding of evidenceFindings || []) {
    if (seenIds.has(finding.id)) continue;
    seenIds.add(finding.id);
    if (finding.id.startsWith('alert-')) {
      seenIds.add(finding.id.slice('alert-'.length));
    }

    const metaLine =
      `${finding.previousValue} → ${finding.currentValue} (${finding.changeText}) · ` +
      `${finding.sampleCount} samples · ${finding.confidence} confidence` +
      (finding.coveragePercent !== null ? ` · ${finding.coveragePercent}% mapped coverage` : '');

    let badgeLabel: string | undefined;
    let badgeColor: 'emerald' | 'amber' | 'red' | 'zinc' = 'zinc';
    if (finding.type === 'strength_improvement') {
      badgeLabel = finding.changeText;
      badgeColor = 'emerald';
    } else if (finding.type === 'strength_decline') {
      badgeLabel = finding.changeText;
      badgeColor = 'red';
    } else if (finding.type === 'balance_alert') {
      badgeLabel = 'Pattern';
      badgeColor = 'zinc';
    }

    items.push({
      id: finding.id,
      priority: finding.priority,
      summary: finding.summary,
      metaLine,
      badgeLabel,
      badgeColor
    });
  }

  for (const alert of longitudinalAlerts || []) {
    if (seenIds.has(alert.id) || seenIds.has(`alert-${alert.id}`)) continue;
    seenIds.add(alert.id);
    const isCaution = alert.severity === 'caution';
    items.push({
      id: alert.id,
      priority: isCaution ? 4 : 7,
      title: alert.title,
      summary: alert.summary,
      badgeLabel: isCaution ? 'Review' : 'Pattern',
      badgeColor: isCaution ? 'amber' : 'zinc'
    });
  }

  if (items.length === 0) {
    return (fallbackSentences || []).map((sentence, idx) => ({
      id: `fallback-insight-${idx}`,
      priority: 99 + idx,
      summary: sentence,
      badgeColor: 'zinc' as const
    }));
  }

  return items.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}
