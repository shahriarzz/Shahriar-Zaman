import {
  format,
  parseISO,
  subDays,
  differenceInCalendarDays,
  isValid,
  startOfWeek,
  endOfWeek,
  addWeeks,
  eachDayOfInterval,
} from 'date-fns';
import {
  SessionLog,
  Routine,
  TrainingProgram,
  LegacyWorkout,
  WorkoutType,
} from '../../types/fitness';
import {
  buildCycleScheduleResolver,
  isCompletedSession,
  isValidCalendarDate,
  resolveLocalCalendarDate,
  DateRange,
  getRollingDateRange,
  getPreviousDateRange,
} from '../fitnessCalculations';
import {
  ProgramScheduleResolver,
  buildProgramScheduleResolver,
} from '../programSchedule';
import {
  MuscleCategory,
  MUSCLE_CATEGORIES,
  MOVEMENT_PATTERNS,
  MOVEMENT_PATTERN_LABELS,
  resolveExerciseMetricEligibility,
} from '../exerciseResolver';
import { calculateAdherence, calculateTrainingStreak } from '../trainingIntelligence';
import {
  MuscleGroup,
  ALL_MUSCLE_GROUPS,
  selectMuscleBalanceForRange,
} from '../muscleIntelligence';
import type {
  AnalyticsTimeRange,
  ExerciseRepBandPRSummary,
  FitnessIndex,
  MovementPatternBalanceResult,
  MovementPatternCountItem,
  NonExternalExerciseProgressionSummary,
  PeriodComparisonSummary,
  PeriodMetricComparison,
  PeriodRangeSummary,
  RepBandPRRecord,
  WeeklyAnalyticsTrendsResult,
  WeeklyBucketStatus,
  WeeklyCategoryGroupItem,
  WeeklyTrendBucket,
  WindowCadenceSummary,
} from './types';
import {
  ALL_MOVEMENT_PATTERN_CATEGORIES,
  computeCalendarTrainingStreak,
  createEmptyMovementPatternRecord,
  createEmptyMuscleCategoryRecord,
} from './helpers';
import { selectExercise1RMProgression } from './indexSelectors';

function buildPeriodMetricComparison(
  currentValue: number,
  priorValue: number,
  timeRange: AnalyticsTimeRange,
  options?: {
    priorCompletedSessions?: number;
    mode?: 'tonnage' | 'generic';
  }
): PeriodMetricComparison {
  const mode = options?.mode ?? 'generic';
  const priorCompletedSessions = options?.priorCompletedSessions ?? 0;

  if (timeRange === 'all') {
    return {
      status: 'not_applicable',
      label: 'No previous equal-length window',
      changePct: null,
      delta: null,
      currentValue,
      priorValue
    };
  }

  if (priorValue > 0) {
    const changePct = Math.round(((currentValue - priorValue) / priorValue) * 100);
    const sign = changePct > 0 ? '+' : '';
    return {
      status: 'valid',
      label: `${sign}${changePct}%`,
      changePct,
      delta: Math.round((currentValue - priorValue) * 100) / 100,
      currentValue,
      priorValue
    };
  }

  if (currentValue === 0) {
    return {
      status: 'no_tonnage_recorded',
      label: mode === 'tonnage' ? 'No tonnage recorded' : 'No activity recorded',
      changePct: null,
      delta: 0,
      currentValue,
      priorValue
    };
  }

  if (mode === 'tonnage' && priorCompletedSessions > 0) {
    return {
      status: 'no_prior_tonnage',
      label: 'No prior tonnage',
      changePct: null,
      delta: currentValue,
      currentValue,
      priorValue
    };
  }

  return {
    status: 'new_activity',
    label: 'New activity',
    changePct: null,
    delta: currentValue,
    currentValue,
    priorValue
  };
}

function aggregatePeriodRangeSummary(
  index: FitnessIndex,
  startStr: string,
  endStr: string
): PeriodRangeSummary {
  let volume = 0;
  let completedSets = 0;
  let completedSessions = 0;
  const activeDaysSet = new Set<string>();
  const volumeByCategory = createEmptyMuscleCategoryRecord();
  const setsByCategory = createEmptyMuscleCategoryRecord();

  const startDate = parseISO(startStr);
  const endDate = parseISO(endStr);
  if (isValid(startDate) && isValid(endDate) && startDate <= endDate) {
    const days = eachDayOfInterval({ start: startDate, end: endDate });
    for (const day of days) {
      const d = format(day, 'yyyy-MM-dd');
      const v = index.volumeByDate[d] || 0;
      const s = index.completedSetsByDate[d] || 0;
      const sessCount = index.completedSessionCountByDate[d] || 0;
      volume += v;
      completedSets += s;
      completedSessions += sessCount;
      if (sessCount > 0) {
        activeDaysSet.add(d);
      }

      const dayCatVol = index.volumeByMuscleCategoryByDate[d];
      if (dayCatVol) {
        MUSCLE_CATEGORIES.forEach(cat => {
          volumeByCategory[cat] += dayCatVol[cat] || 0;
        });
      }

      const dayCatSets = index.setsByMuscleCategoryByDate[d];
      if (dayCatSets) {
        MUSCLE_CATEGORIES.forEach(cat => {
          setsByCategory[cat] += dayCatSets[cat] || 0;
        });
      }
    }
  }

  const muscleBalance = selectMuscleBalanceForRange(index, startStr, endStr);

  return {
    start: startStr,
    end: endStr,
    volume: Math.round(volume * 100) / 100,
    completedSets,
    completedSessions,
    activeDays: activeDaysSet.size,
    volumeByCategory,
    setsByCategory,
    muscleBalance
  };
}

export interface TimeRangeAnalyticsProgramOptions {
  activeProgram?: TrainingProgram | null;
  scheduleResolver?: ProgramScheduleResolver;
  routines?: Map<string, Routine> | readonly Routine[] | null;
}

/**
 * Pure selector for time-windowed analytics aggregation without re-calculating primitives.
 * Enforces canonical calendar date validation, non-future exclusion, zero-baseline protection,
 * and equal-length period comparisons.
 */
export function selectTimeRangeAnalytics(
  index: FitnessIndex,
  workoutMap: Map<string, Routine | LegacyWorkout>,
  coreWorkoutByCycleDayMap: Map<number, Routine | LegacyWorkout> | undefined,
  timeRange: AnalyticsTimeRange,
  cycleStart?: string | null,
  active1RMExerciseId?: string,
  now: Date | string = new Date(),
  programOptions?: TimeRangeAnalyticsProgramOptions
) {
  const validNow = resolveLocalCalendarDate(now);
  const todayStr = format(validNow, 'yyyy-MM-dd');

  let currentRangeObj: DateRange | null = null;
  let previousRangeObj: DateRange | null = null;
  let cutoffDateStr: string | null = null;

  if (timeRange === '7d') {
    currentRangeObj = getRollingDateRange(validNow, 7);
    previousRangeObj = getPreviousDateRange(currentRangeObj.start, 7);
    cutoffDateStr = currentRangeObj.start;
  } else if (timeRange === '30d') {
    currentRangeObj = getRollingDateRange(validNow, 30);
    previousRangeObj = getPreviousDateRange(currentRangeObj.start, 30);
    cutoffDateStr = currentRangeObj.start;
  } else if (timeRange === '90d') {
    currentRangeObj = getRollingDateRange(validNow, 90);
    previousRangeObj = getPreviousDateRange(currentRangeObj.start, 90);
    cutoffDateStr = currentRangeObj.start;
  }

  const isInCurrentRange = (date: string) =>
    (!cutoffDateStr || date >= cutoffDateStr) && date <= todayStr;

  const rangeLogs: SessionLog[] = [];
  const rangeDates = new Set<string>();
  const priorDates = new Set<string>();
  let priorCompletedSessionsCount = 0;
  let totalGaps = 0;
  let validGapsCount = 0;
  let prevGapDateObj: Date | null = null;

  for (let i = 0; i < index.sortedLogsAscending.length; i++) {
    const l = index.sortedLogsAscending[i];
    if (!isCompletedSession(l) || !isValidCalendarDate(l.date) || l.date > todayStr) continue;

    const curDateObj = parseISO(l.date);
    if (isValid(curDateObj)) {
      if (prevGapDateObj) {
        totalGaps += Math.max(0, differenceInCalendarDays(curDateObj, prevGapDateObj));
        validGapsCount++;
      }
      prevGapDateObj = curDateObj;
    }

    if (isInCurrentRange(l.date)) {
      rangeLogs.push(l);
      rangeDates.add(l.date);
    }
    if (previousRangeObj && l.date >= previousRangeObj.start && l.date <= previousRangeObj.end) {
      priorDates.add(l.date);
      priorCompletedSessionsCount++;
    }
  }

  let rangeVolume = 0;
  rangeDates.forEach(d => {
    rangeVolume += (index.volumeByDate[d] || 0);
  });

  let priorVolume = 0;
  priorDates.forEach(d => {
    priorVolume += (index.volumeByDate[d] || 0);
  });

  const volumeComparison = buildPeriodMetricComparison(rangeVolume, priorVolume, timeRange, {
    priorCompletedSessions: priorCompletedSessionsCount,
    mode: 'tonnage'
  });
  const volumePeriodChangePct = volumeComparison.changePct;

  const rangeMuscleVolume = createEmptyMuscleCategoryRecord();
  const rangeMuscleSets = createEmptyMuscleCategoryRecord();
  const rangeMuscleFrequency = {} as Record<MuscleCategory, Set<string>>;

  MUSCLE_CATEGORIES.forEach(cat => {
    rangeMuscleFrequency[cat] = new Set();
  });

  const exerciseSessionCounts: Record<string, { name: string; count: number; volume: number }> = {};
  const workoutTypeDistribution: Record<string, number> = {};
  const activeDatesSet = new Set<string>();
  let rangeMeasuredMinutes = 0;
  let rangeMeasuredCount = 0;

  rangeLogs.forEach(log => {
    if (log.durationMinutes && log.durationMinutes > 0) {
      rangeMeasuredMinutes += log.durationMinutes;
      rangeMeasuredCount++;
    }
    if (log.date) activeDatesSet.add(log.date);

    const rId = log.routineId || (log as { workoutId?: string }).workoutId;
    const woMeta = rId ? workoutMap.get(rId) : undefined;
    const snapName = log.routineSnapshot?.name?.trim();
    const hasMeaningfulSnapshot = Boolean(snapName) && snapName !== 'Archived / Removed Routine';
    const wType: WorkoutType | 'unresolved' = hasMeaningfulSnapshot
      ? (log.routineSnapshot!.type || woMeta?.type || 'custom')
      : (woMeta ? (woMeta.type || 'custom') : 'unresolved');
    workoutTypeDistribution[wType] = (workoutTypeDistribution[wType] || 0) + 1;
  });

  index.exerciseIndex.forEach((entry, normId) => {
    let exRangeVol = 0;
    let exRangeSets = 0;
    let exRangeCount = 0;
    const category = entry.category;

    for (let i = 0; i < entry.sessions.length; i++) {
      const sess = entry.sessions[i];
      if (!isValidCalendarDate(sess.date)) continue;
      if (sess.date > todayStr) continue;
      if (cutoffDateStr && sess.date < cutoffDateStr) break;

      exRangeVol += sess.volume;
      exRangeSets += sess.doneSetsCount;
      exRangeCount++;
      rangeMuscleFrequency[category]?.add(sess.logId);
    }

    if (exRangeCount === 0) return;

    rangeMuscleVolume[category] = (rangeMuscleVolume[category] || 0) + exRangeVol;
    rangeMuscleSets[category] = (rangeMuscleSets[category] || 0) + exRangeSets;

    exerciseSessionCounts[normId] = {
      name: entry.name,
      count: exRangeCount,
      volume: exRangeVol
    };
  });

  // Scheduled Adherence and Streak calculation via canonical training intelligence
  const firstLogDate = index.lifetimeStats.firstSessionDate;
  const rangeStartDate = cutoffDateStr
    ? parseISO(cutoffDateStr)
    : (firstLogDate && isValidCalendarDate(firstLogDate) ? parseISO(firstLogDate) : subDays(validNow, 29));

  const validRangeStart = isValid(rangeStartDate) ? rangeStartDate : subDays(validNow, 29);
  const intervalStart = validRangeStart > validNow ? validNow : validRangeStart;

  const usesProgramSchedule =
    programOptions !== undefined &&
    (programOptions.activeProgram !== undefined || programOptions.scheduleResolver !== undefined);

  const resolvedSchedule = usesProgramSchedule
    ? (programOptions!.scheduleResolver ??
        buildProgramScheduleResolver({
          program: programOptions!.activeProgram,
          routines: programOptions!.routines ?? (workoutMap as Map<string, Routine>),
          logsByDate: index.logsByDate,
          referenceToday: validNow
        }))
    : buildCycleScheduleResolver({
        cycleStart: cycleStart ?? format(intervalStart, 'yyyy-MM-dd'),
        referenceToday: validNow,
        coreWorkoutByCycleDayMap,
        logsByDate: index.logsByDate
      });

  const adherence = calculateAdherence({
    index,
    coreWorkoutByCycleDayMap,
    cycleStart,
    startDate: intervalStart,
    endDate: validNow,
    now: validNow,
    scheduleResolver: resolvedSchedule,
    ...(usesProgramSchedule ? { activeProgram: programOptions?.activeProgram, routines: programOptions?.routines } : {})
  });

  const trainingStreak = calculateTrainingStreak({
    index,
    coreWorkoutByCycleDayMap,
    cycleStart,
    now: validNow,
    scheduleResolver: resolvedSchedule,
    ...(usesProgramSchedule ? { activeProgram: programOptions?.activeProgram, routines: programOptions?.routines } : {})
  });

  const avgDuration = rangeMeasuredCount > 0 ? Math.round(rangeMeasuredMinutes / rangeMeasuredCount) : 0;
  const lifetimeHours = index.lifetimeStats.totalMinutes > 0 ? Math.round((index.lifetimeStats.totalMinutes / 60) * 10) / 10 : 0;

  const mostFrequentExercises = Object.values(exerciseSessionCounts)
    .sort((a, b) => b.count - a.count || b.volume - a.volume);

  // Active 1RM Trend strictly scoped to active range (Phase A2)
  const active1RMTrend = active1RMExerciseId
    ? selectExercise1RMProgression(index, active1RMExerciseId, currentRangeObj ?? timeRange, validNow)
    : [];

  // Days since last workout (strictly non-future lastSessionDate)
  let daysSinceLast = 0;
  if (index.lifetimeStats.lastSessionDate && isValidCalendarDate(index.lifetimeStats.lastSessionDate)) {
    const parsedLast = parseISO(index.lifetimeStats.lastSessionDate);
    if (isValid(parsedLast)) {
      daysSinceLast = Math.max(0, differenceInCalendarDays(validNow, parsedLast));
    }
  }

  // Lifetime average training gap across completed workouts
  const avgGapDays = validGapsCount > 0 ? Math.round((totalGaps / validGapsCount) * 10) / 10 : 0;

  // Phase C10: Window-scoped cadence and spacing (unique active dates inside window, >= 2 required)
  const sortedWindowActiveDates = Array.from(activeDatesSet).sort();
  let windowGapSum = 0;
  let windowGapPairs = 0;
  for (let i = 1; i < sortedWindowActiveDates.length; i++) {
    const prevD = parseISO(sortedWindowActiveDates[i - 1]);
    const curD = parseISO(sortedWindowActiveDates[i]);
    if (isValid(prevD) && isValid(curD)) {
      windowGapSum += Math.max(0, differenceInCalendarDays(curD, prevD));
      windowGapPairs++;
    }
  }
  const avgGapDaysInWindow = windowGapPairs >= 1
    ? Math.round((windowGapSum / windowGapPairs) * 10) / 10
    : null;

  const windowSpanDays = currentRangeObj
    ? (timeRange === '7d' ? 7 : timeRange === '30d' ? 30 : 90)
    : (firstLogDate && isValidCalendarDate(firstLogDate)
        ? Math.max(1, differenceInCalendarDays(validNow, parseISO(firstLogDate)) + 1)
        : 1);
  const windowWeeks = Math.max(1 / 7, windowSpanDays / 7);
  const completedSessionsPerWeek = Math.round((rangeLogs.length / windowWeeks) * 10) / 10;
  const activeDaysPerWeek = Math.round((sortedWindowActiveDates.length / windowWeeks) * 10) / 10;

  const sessionFreqComparison = buildPeriodMetricComparison(
    rangeLogs.length,
    priorCompletedSessionsCount,
    timeRange,
    { mode: 'generic' }
  );

  const windowCadence: WindowCadenceSummary = {
    completedSessionsPerWeek,
    activeDaysPerWeek,
    avgGapDaysInWindow,
    priorCompletedSessions: previousRangeObj ? priorCompletedSessionsCount : null,
    frequencyDeltaSessions: previousRangeObj ? rangeLogs.length - priorCompletedSessionsCount : null,
    frequencyComparisonStatus: sessionFreqComparison.status,
    distinctActiveDatesCount: sortedWindowActiveDates.length
  };

  // Phase C8: Full equal-length period comparison for 7d/30d/90d
  let periodComparison: PeriodComparisonSummary | null = null;
  if (currentRangeObj && previousRangeObj) {
    const currentSummary = aggregatePeriodRangeSummary(index, currentRangeObj.start, currentRangeObj.end);
    const previousSummary = aggregatePeriodRangeSummary(index, previousRangeObj.start, previousRangeObj.end);
    periodComparison = {
      currentRange: currentRangeObj,
      previousRange: previousRangeObj,
      current: currentSummary,
      previous: previousSummary,
      volume: buildPeriodMetricComparison(currentSummary.volume, previousSummary.volume, timeRange, {
        priorCompletedSessions: previousSummary.completedSessions,
        mode: 'tonnage'
      }),
      completedSets: buildPeriodMetricComparison(currentSummary.completedSets, previousSummary.completedSets, timeRange, { mode: 'generic' }),
      completedSessions: buildPeriodMetricComparison(currentSummary.completedSessions, previousSummary.completedSessions, timeRange, { mode: 'generic' }),
      activeDays: buildPeriodMetricComparison(currentSummary.activeDays, previousSummary.activeDays, timeRange, { mode: 'generic' }),
      muscleWSE: buildPeriodMetricComparison(
        currentSummary.muscleBalance.totalAttributedWSE,
        previousSummary.muscleBalance.totalAttributedWSE,
        timeRange,
        { mode: 'generic' }
      )
    };
  }

  const calStreak = computeCalendarTrainingStreak(index.sortedLogsDescending, validNow);

  return {
    totalLogsCount: index.lifetimeStats.totalSessions,
    rangeLogsCount: rangeLogs.length,
    lifetimeVolume: index.lifetimeStats.totalVolume,
    lifetimeSets: index.lifetimeStats.totalSets,
    lifetimeHours,
    firstLogDate: index.lifetimeStats.firstSessionDate,
    lastLogDate: index.lifetimeStats.lastSessionDate,
    rangeVolume,
    priorVolume,
    volumePeriodChangePct,
    volumeComparison,
    periodComparison,
    windowCadence,
    currentRange: currentRangeObj,
    previousRange: previousRangeObj,
    referenceTodayStr: todayStr,
    activeDaysCount: activeDatesSet.size,
    scheduledCoreWorkouts: adherence.scheduledCoreWorkouts,
    completedScheduledCore: adherence.completedScheduled,
    scheduledRestDays: adherence.scheduledRestDays,
    missedPastCoreDays: adherence.missedPastCoreDays,
    bonusCompletedSessions: adherence.bonusCompletedSessions,
    isTodayCorePending: adherence.isTodayPending,
    adherencePct: adherence.percent,
    scheduledTrainingStreak: trainingStreak,
    calendarTrainingStreak: calStreak,
    // Compatibility properties for existing callers
    currentStreak: trainingStreak.currentStreak,
    longestStreak: trainingStreak.longestStreak,
    consecutiveDaysStreak: calStreak,
    consecutiveCalendarStreak: calStreak,
    trainingStreak,
    adherence,
    avgDuration,
    biggestWeek: index.biggestWeek,
    recordsList: index.weightPRs,
    rangeMuscleVolume,
    rangeMuscleSets,
    rangeMuscleFrequency,
    mostFrequentExercises,
    workoutTypeDistribution,
    active1RMTrend,
    daysSinceLast,
    avgGapDays
  };
}

/**
 * Phase C2–C7, C12: Canonical Monday–Sunday weekly analytics trends selector over FitnessIndex.
 * Evaluates date-range boundaries consistently, fills zero-activity weeks, excludes future dates,
 * and marks partial boundary/in-progress weeks distinct from full comparable weeks.
 */
export function selectWeeklyAnalyticsTrends(
  index: FitnessIndex,
  timeRange: AnalyticsTimeRange,
  now: Date | string = new Date()
): WeeklyAnalyticsTrendsResult {
  const validNow = resolveLocalCalendarDate(now);
  const todayStr = format(validNow, 'yyyy-MM-dd');

  let rangeStart: string | null = null;
  if (timeRange === '7d') {
    rangeStart = getRollingDateRange(validNow, 7).start;
  } else if (timeRange === '30d') {
    rangeStart = getRollingDateRange(validNow, 30).start;
  } else if (timeRange === '90d') {
    rangeStart = getRollingDateRange(validNow, 90).start;
  } else {
    rangeStart = index.lifetimeStats.firstSessionDate;
  }

  if (!rangeStart || !isValidCalendarDate(rangeStart) || rangeStart > todayStr) {
    return {
      timeRange,
      rangeStart: null,
      rangeEnd: todayStr,
      weeks: [],
      completeWeeksCount: 0,
      partialWeeksCount: 0
    };
  }

  const startParsed = parseISO(rangeStart);
  const firstMonday = startOfWeek(startParsed, { weekStartsOn: 1 });
  const lastMonday = startOfWeek(validNow, { weekStartsOn: 1 });

  const weeks: WeeklyTrendBucket[] = [];
  let cursorMonday = firstMonday;
  let guard = 0;

  while (cursorMonday <= lastMonday && guard < 1000) {
    guard++;
    const weekStartDate = format(cursorMonday, 'yyyy-MM-dd');
    const cursorSunday = endOfWeek(cursorMonday, { weekStartsOn: 1 });
    const weekEndDate = format(cursorSunday, 'yyyy-MM-dd');

    let status: WeeklyBucketStatus = 'complete';
    if (weekStartDate > todayStr) {
      status = 'future';
    } else if (weekStartDate < rangeStart || weekEndDate > todayStr) {
      status = 'partial';
    }

    const effStartStr = weekStartDate > rangeStart ? weekStartDate : rangeStart;
    const effEndStr = weekEndDate < todayStr ? weekEndDate : todayStr;

    let volume = 0;
    let completedSets = 0;
    let completedSessions = 0;
    let activeDays = 0;
    const volumeByCategory = createEmptyMuscleCategoryRecord();
    const setsByCategory = createEmptyMuscleCategoryRecord();
    const wseByMuscle = {} as Record<MuscleGroup, number>;
    ALL_MUSCLE_GROUPS.forEach(m => {
      wseByMuscle[m] = 0;
    });
    let curatedSets = 0;
    let userStructuredSets = 0;
    let inferredSets = 0;
    let unclassifiedSets = 0;
    let totalEligibleSets = 0;

    if (effStartStr <= effEndStr) {
      const days = eachDayOfInterval({
        start: parseISO(effStartStr),
        end: parseISO(effEndStr)
      });

      for (const day of days) {
        const dStr = format(day, 'yyyy-MM-dd');
        volume += index.volumeByDate[dStr] || 0;
        completedSets += index.completedSetsByDate[dStr] || 0;
        const sessCount = index.completedSessionCountByDate[dStr] || 0;
        completedSessions += sessCount;
        if (sessCount > 0) activeDays += 1;

        const dayCatVol = index.volumeByMuscleCategoryByDate[dStr];
        if (dayCatVol) {
          MUSCLE_CATEGORIES.forEach(cat => {
            volumeByCategory[cat] += dayCatVol[cat] || 0;
          });
        }

        const dayCatSets = index.setsByMuscleCategoryByDate[dStr];
        if (dayCatSets) {
          MUSCLE_CATEGORIES.forEach(cat => {
            setsByCategory[cat] += dayCatSets[cat] || 0;
          });
        }

        const dayWse = index.muscleStimulusByDate[dStr];
        if (dayWse) {
          ALL_MUSCLE_GROUPS.forEach(m => {
            wseByMuscle[m] += dayWse[m] || 0;
          });
        }

        const dayCov = index.muscleAttributionCoverageByDate[dStr];
        if (dayCov) {
          curatedSets += dayCov.curatedSets || 0;
          userStructuredSets += dayCov.userStructuredSets || 0;
          inferredSets += dayCov.inferredSets || 0;
          unclassifiedSets += dayCov.unclassifiedSets || 0;
          totalEligibleSets += dayCov.totalEligibleSets || 0;
        }
      }
    }

    let totalWSE = 0;
    ALL_MUSCLE_GROUPS.forEach(m => {
      wseByMuscle[m] = Math.round(wseByMuscle[m] * 100) / 100;
      totalWSE += wseByMuscle[m];
    });
    totalWSE = Math.round(totalWSE * 100) / 100;

    const coveragePercent = totalEligibleSets > 0
      ? Math.round(((curatedSets + userStructuredSets + inferredSets) / totalEligibleSets) * 1000) / 10
      : null;

    // C12: Primary-category tonnage grouping preserving underlying categories
    const nonZeroCategories = MUSCLE_CATEGORIES
      .filter(cat => (volumeByCategory[cat] || 0) > 0)
      .map(cat => ({ category: cat, volume: Math.round((volumeByCategory[cat] || 0) * 100) / 100 }))
      .sort((a, b) => b.volume - a.volume || a.category.localeCompare(b.category));

    const categoryDistributionGroups: WeeklyCategoryGroupItem[] = [];
    if (nonZeroCategories.length <= 5) {
      nonZeroCategories.forEach(item => {
        categoryDistributionGroups.push({
          category: item.category,
          label: item.category,
          volume: item.volume,
          underlyingCategories: [item.category]
        });
      });
    } else {
      nonZeroCategories.slice(0, 4).forEach(item => {
        categoryDistributionGroups.push({
          category: item.category,
          label: item.category,
          volume: item.volume,
          underlyingCategories: [item.category]
        });
      });
      const tail = nonZeroCategories.slice(4);
      const otherSum = Math.round(tail.reduce((s, item) => s + item.volume, 0) * 100) / 100;
      categoryDistributionGroups.push({
        category: 'Other',
        label: 'Other',
        volume: otherSum,
        underlyingCategories: tail.map(t => t.category)
      });
    }

    const prevWeek = weeks.length > 0 ? weeks[weeks.length - 1] : null;
    const bothComplete = status === 'complete' && prevWeek?.status === 'complete';
    const roundedVol = Math.round(volume * 100) / 100;

    const volumeWoWPct =
      bothComplete && prevWeek!.volume > 0
        ? Math.round(((roundedVol - prevWeek!.volume) / prevWeek!.volume) * 100)
        : null;
    const volumeWoWDelta = bothComplete ? Math.round((roundedVol - prevWeek!.volume) * 100) / 100 : null;
    const setsWoWDelta = bothComplete ? completedSets - prevWeek!.completedSets : null;
    const sessionsWoWDelta = bothComplete ? completedSessions - prevWeek!.completedSessions : null;

    weeks.push({
      weekStartDate,
      weekEndDate,
      label: format(cursorMonday, 'MMM dd'),
      status,
      volume: roundedVol,
      completedSets,
      completedSessions,
      activeDays,
      volumeByCategory,
      setsByCategory,
      categoryDistributionGroups,
      wseByMuscle,
      totalWSE,
      attributionCoverage: {
        curatedSets,
        userStructuredSets,
        inferredSets,
        unclassifiedSets,
        totalEligibleSets,
        coveragePercent
      },
      volumeWoWPct,
      volumeWoWDelta,
      setsWoWDelta,
      sessionsWoWDelta
    });

    cursorMonday = addWeeks(cursorMonday, 1);
  }

  return {
    timeRange,
    rangeStart,
    rangeEnd: todayStr,
    weeks,
    completeWeeksCount: weeks.filter(w => w.status === 'complete').length,
    partialWeeksCount: weeks.filter(w => w.status === 'partial').length
  };
}

/**
 * Phase D3: Aggregates explicit primary movement-pattern sets within [startDate, endDate].
 * Preserves unclassified sets in coverage denominators and keeps upper-body push/pull and horizontal/vertical
 * comparisons cleanly separated from lower-body, core, and rotation work.
 */
export function selectMovementPatternBalance(
  index: FitnessIndex,
  startDate: string,
  endDate: string
): MovementPatternBalanceResult {
  const setsByPattern = createEmptyMovementPatternRecord();
  const validStart = isValidCalendarDate(startDate) ? startDate : '';
  const validEnd = isValidCalendarDate(endDate) ? endDate : '';

  if (validStart && validEnd && validStart <= validEnd) {
    Object.entries(index.movementPatternSetsByDate || {}).forEach(([dateStr, dayPatterns]) => {
      if (dateStr >= validStart && dateStr <= validEnd && dayPatterns) {
        ALL_MOVEMENT_PATTERN_CATEGORIES.forEach(p => {
          setsByPattern[p] += dayPatterns[p] || 0;
        });
      }
    });
  }

  let classifiedSets = 0;
  MOVEMENT_PATTERNS.forEach(p => {
    classifiedSets += setsByPattern[p] || 0;
  });
  const unclassifiedSets = setsByPattern.unclassified || 0;
  const totalEligibleSets = classifiedSets + unclassifiedSets;
  const coveragePercent = totalEligibleSets > 0
    ? Math.round((classifiedSets / totalEligibleSets) * 1000) / 10
    : null;

  const patterns: MovementPatternCountItem[] = ALL_MOVEMENT_PATTERN_CATEGORIES
    .map(pattern => ({
      pattern,
      label: MOVEMENT_PATTERN_LABELS[pattern],
      sets: setsByPattern[pattern] || 0,
      shareOfClassifiedPct:
        pattern !== 'unclassified' && classifiedSets > 0
          ? Math.round(((setsByPattern[pattern] || 0) / classifiedSets) * 1000) / 10
          : null
    }))
    .filter(item => item.sets > 0 || item.pattern === 'unclassified')
    .sort((a, b) => {
      if (a.pattern === 'unclassified') return 1;
      if (b.pattern === 'unclassified') return -1;
      return b.sets - a.sets || a.label.localeCompare(b.label);
    });

  const pushSets = (setsByPattern.horizontal_push || 0) + (setsByPattern.vertical_push || 0);
  const pullSets = (setsByPattern.horizontal_pull || 0) + (setsByPattern.vertical_pull || 0);
  const horizontalSets = (setsByPattern.horizontal_push || 0) + (setsByPattern.horizontal_pull || 0);
  const verticalSets = (setsByPattern.vertical_push || 0) + (setsByPattern.vertical_pull || 0);

  return {
    patterns,
    setsByPattern,
    totalEligibleSets,
    classifiedSets,
    unclassifiedSets,
    coveragePercent,
    pushPullSummary: {
      pushSets,
      pullSets,
      available: pushSets + pullSets > 0,
      note: 'Upper-body classified sets only (horizontal + vertical push vs pull).'
    },
    horizontalVerticalSummary: {
      horizontalSets,
      verticalSets,
      available: horizontalSets + verticalSets > 0,
      note: 'Upper-body classified sets only (horizontal vs vertical planes).'
    }
  };
}

/**
 * Phase D1: Selects canonical rep-range personal records (1-5, 6-10, 11-15, 16-20)
 * for external-load exercises sorted by most recent achievement.
 */
export function selectRepBandPRs(index: FitnessIndex): ExerciseRepBandPRSummary[] {
  const summaries: ExerciseRepBandPRSummary[] = [];

  index.repBandPRsMap.forEach((bands, exId) => {
    const meta = index.exerciseMetaById.get(exId);
    const entry = index.exerciseIndex.get(exId);
    const hasEligibleSession = entry?.sessions.some(
      s => s.metricEligibility?.supportsRepBandPR
    );
    const eligibility = resolveExerciseMetricEligibility({ meta });
    if (!meta || !(hasEligibleSession || eligibility.supportsRepBandPR)) return;
    const records = Object.values(bands).filter((r): r is RepBandPRRecord => Boolean(r));
    if (records.length === 0) return;
    let latestDate = '';
    for (const r of records) {
      if (r.date > latestDate) latestDate = r.date;
    }
    summaries.push({
      exerciseDefinitionId: exId,
      exerciseName: meta.name,
      category: meta.category,
      bands,
      latestDate
    });
  });

  return summaries.sort(
    (a, b) => b.latestDate.localeCompare(a.latestDate) || a.exerciseName.localeCompare(b.exerciseName)
  );
}

/**
 * Phase D2: Selects progression summaries for bodyweight, added_load, and assistance movements
 * without computing fake standard barbell tonnage or e1RM.
 */
export function selectNonExternalExerciseProgressions(
  index: FitnessIndex,
  rangeWindow?: DateRange | AnalyticsTimeRange,
  now: Date | string = new Date()
): NonExternalExerciseProgressionSummary[] {
  const todayStr = index.referenceTodayStr && isValidCalendarDate(index.referenceTodayStr)
    ? index.referenceTodayStr
    : format(resolveLocalCalendarDate(now), 'yyyy-MM-dd');

  let startBound: string | null = null;
  let endBound = todayStr;

  if (typeof rangeWindow === 'string') {
    if (rangeWindow === '7d') {
      const r = getRollingDateRange(todayStr, 7);
      startBound = r.start;
      endBound = r.end;
    } else if (rangeWindow === '30d') {
      const r = getRollingDateRange(todayStr, 30);
      startBound = r.start;
      endBound = r.end;
    } else if (rangeWindow === '90d') {
      const r = getRollingDateRange(todayStr, 90);
      startBound = r.start;
      endBound = r.end;
    }
  } else if (rangeWindow && typeof rangeWindow === 'object') {
    if (isValidCalendarDate(rangeWindow.start)) startBound = rangeWindow.start;
    if (isValidCalendarDate(rangeWindow.end)) {
      endBound = rangeWindow.end < todayStr ? rangeWindow.end : todayStr;
    }
  }

  const results: NonExternalExerciseProgressionSummary[] = [];

  index.nonExternalProgressionByExercise.forEach((rawPoints, exId) => {
    const meta = index.exerciseMetaById.get(exId);
    const eligibility = resolveExerciseMetricEligibility({ meta });
    if (!meta || !eligibility.hasValidMetadata || eligibility.loadMode === 'external' || !eligibility.supportsRepTracking) return;
    const points = rawPoints.filter(p => {
      if (!isValidCalendarDate(p.date) || p.date > endBound) return false;
      if (startBound && p.date < startBound) return false;
      return true;
    });
    if (points.length === 0) return;

    const latest = points[points.length - 1];
    const prev = points.length >= 2 ? points[points.length - 2] : null;
    let progressDeltaLabel: string | null = null;
    let improved: boolean | null = null;

    if (prev) {
      if (meta.resolvedLoadMode === 'assistance') {
        // Less assistance is improvement ONLY at matched or higher reps; more reps at same assistance is improvement
        if (
          latest.minAssistanceWeight !== null &&
          prev.minAssistanceWeight !== null &&
          latest.minAssistanceWeight < prev.minAssistanceWeight &&
          latest.repsAtMinAssistance >= prev.repsAtMinAssistance
        ) {
          const reducedBy = Math.round((prev.minAssistanceWeight - latest.minAssistanceWeight) * 10) / 10;
          progressDeltaLabel = `-${reducedBy}kg assistance at ${latest.repsAtMinAssistance} reps`;
          improved = true;
        } else if (
          latest.minAssistanceWeight !== null &&
          prev.minAssistanceWeight !== null &&
          latest.minAssistanceWeight === prev.minAssistanceWeight &&
          latest.bestSetReps > prev.bestSetReps
        ) {
          progressDeltaLabel = `+${latest.bestSetReps - prev.bestSetReps} reps at ${latest.minAssistanceWeight}kg assistance`;
          improved = true;
        } else if (latest.minAssistanceWeight === null && prev.minAssistanceWeight === null && latest.bestSetReps !== prev.bestSetReps) {
          const diff = latest.bestSetReps - prev.bestSetReps;
          progressDeltaLabel = `${diff > 0 ? '+' : ''}${diff} best reps`;
          improved = diff > 0;
        } else {
          progressDeltaLabel = `${latest.bestSetReps} reps best (${latest.completedSetsCount} sets)`;
          improved = null;
        }
      } else if (meta.resolvedLoadMode === 'added_load') {
        if (latest.bestAddedLoad !== null && prev.bestAddedLoad !== null) {
          const diff = Math.round((latest.bestAddedLoad - prev.bestAddedLoad) * 10) / 10;
          if (diff > 0) {
            if (latest.repsAtBestAddedLoad >= prev.repsAtBestAddedLoad) {
              progressDeltaLabel = `+${diff}kg added at ${latest.repsAtBestAddedLoad} reps`;
              improved = true;
            } else {
              // Heavier added load with fewer reps is a load/rep tradeoff, never unconditionally improved
              progressDeltaLabel = `+${diff}kg added (${latest.repsAtBestAddedLoad} vs ${prev.repsAtBestAddedLoad} reps)`;
              improved = null;
            }
          } else if (diff < 0) {
            if (latest.repsAtBestAddedLoad <= prev.repsAtBestAddedLoad) {
              progressDeltaLabel = `${diff}kg added at ${latest.repsAtBestAddedLoad} reps`;
              improved = false;
            } else {
              progressDeltaLabel = `${diff}kg added (${latest.repsAtBestAddedLoad} vs ${prev.repsAtBestAddedLoad} reps)`;
              improved = null;
            }
          } else if (latest.repsAtBestAddedLoad !== prev.repsAtBestAddedLoad) {
            const repDiff = latest.repsAtBestAddedLoad - prev.repsAtBestAddedLoad;
            progressDeltaLabel = `${repDiff > 0 ? '+' : ''}${repDiff} reps at +${latest.bestAddedLoad}kg added`;
            improved = repDiff > 0;
          } else if (latest.bestSetReps !== prev.bestSetReps) {
            const repDiff = latest.bestSetReps - prev.bestSetReps;
            progressDeltaLabel = `${repDiff > 0 ? '+' : ''}${repDiff} best reps`;
            improved = repDiff > 0;
          }
        } else if (latest.bestAddedLoad !== null && prev.bestAddedLoad === null) {
          if (latest.repsAtBestAddedLoad >= prev.bestSetReps) {
            progressDeltaLabel = `+${latest.bestAddedLoad}kg added at ${latest.repsAtBestAddedLoad} reps`;
            improved = true;
          } else {
            progressDeltaLabel = `+${latest.bestAddedLoad}kg added (${latest.repsAtBestAddedLoad} vs ${prev.bestSetReps} BW reps)`;
            improved = null;
          }
        } else if (latest.bestAddedLoad === null && prev.bestAddedLoad !== null) {
          progressDeltaLabel = `${latest.bestSetReps} BW reps (prev +${prev.bestAddedLoad}kg)`;
          improved = null;
        } else if (latest.bestSetReps !== prev.bestSetReps) {
          const diff = latest.bestSetReps - prev.bestSetReps;
          progressDeltaLabel = `${diff > 0 ? '+' : ''}${diff} best reps`;
          improved = diff > 0;
        }
      } else {
        // bodyweight
        if (latest.bestSetReps !== prev.bestSetReps) {
          const diff = latest.bestSetReps - prev.bestSetReps;
          progressDeltaLabel = `${diff > 0 ? '+' : ''}${diff} best reps`;
          improved = diff > 0;
        } else if (latest.totalReps !== prev.totalReps) {
          const diff = latest.totalReps - prev.totalReps;
          progressDeltaLabel = `${diff > 0 ? '+' : ''}${diff} total reps`;
          improved = diff > 0;
        }
      }
    }

    results.push({
      exerciseDefinitionId: exId,
      exerciseName: meta.name,
      loadMode: eligibility.loadMode as 'bodyweight' | 'added_load' | 'assistance',
      category: meta.category,
      points,
      latestDetail: latest.detail,
      progressDeltaLabel,
      improved
    });
  });

  return results.sort((a, b) => {
    const aLast = a.points[a.points.length - 1]?.date || '';
    const bLast = b.points[b.points.length - 1]?.date || '';
    return bLast.localeCompare(aLast) || a.exerciseName.localeCompare(b.exerciseName);
  });
}
