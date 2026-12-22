import {
  format,
  parseISO,
  isValid,
  startOfMonth,
  endOfMonth,
  startOfDay,
} from 'date-fns';
import {
  SessionLog,
  SetLog,
  Routine,
  LegacyWorkout,
} from '../../types/fitness';
import { INITIAL_ROUTINES, INITIAL_PROGRAM_SLOTS } from '../../types/initialData';
import {
  calculateSetVolume,
  calculateE1RM,
  parseStrictWeight,
  parseStrictReps,
  getSortedWeightEntries,
  getWeightSparklineData,
  getCycleDay,
  buildCycleScheduleResolver,
  isCompletedSession,
  isValidCalendarDate,
  resolveLocalCalendarDate,
  DateRange,
  getRollingDateRange,
  dk,
  CYCLE_LENGTH,
} from '../fitnessCalculations';
import {
  ResolvedExerciseMeta,
  resolveExerciseMetricEligibility,
} from '../exerciseResolver';
import { calculateAdherence } from '../trainingIntelligence';
import type {
  AnalyticsTimeRange,
  E1RMPRRecord,
  E1RMProgressionPoint,
  ExerciseFrequencyStat,
  ExerciseSessionHistoryEntry,
  FitnessIndex,
  LifetimeStats,
  MuscleDistributionStats,
  Selectable1RMExercise,
  WeightPRRecord,
  WeightSummaryData,
} from './types';
import type { TimeRangeAnalyticsProgramOptions } from './analyticsSelectors';

export function selectSortedLogs(
  index: FitnessIndex
): SessionLog[] {
  return index.sortedLogsDescending;
}

export function selectLifetimeStats(
  index: FitnessIndex
): LifetimeStats {
  return index.lifetimeStats;
}

export function selectWeightPRs(
  index: FitnessIndex
): WeightPRRecord[] {
  return index.weightPRs;
}

export function selectE1RMPRs(
  index: FitnessIndex
): E1RMPRRecord[] {
  return index.e1RMPRs;
}

export function selectExerciseWeightPR(
  index: FitnessIndex,
  exerciseDefinitionId: string
): WeightPRRecord | null {
  return index.weightPRsMap.get(exerciseDefinitionId) || null;
}

export function selectExerciseE1RMPR(
  index: FitnessIndex,
  exerciseDefinitionId: string
): E1RMPRRecord | null {
  return index.e1RMPRsMap.get(exerciseDefinitionId) || null;
}

/**
 * Canonical Exercise History Selection:
 * Returns exercise session history entries ordered NEWEST -> OLDEST (descending by session date).
 */
export function selectHistoryForExercise(
  index: FitnessIndex,
  exerciseDefinitionId: string
): ExerciseSessionHistoryEntry[] {
  const entry = index.exerciseIndex.get(exerciseDefinitionId);
  return entry ? [...entry.sessions] : [];
}

/**
 * Canonical Latest Exercise Session Selection:
 * Returns the most recent eligible completed session entry containing the exercise's logged sets
 * (including sessions with zero completed sets), or null.
 */
export function selectLatestForExercise(
  index: FitnessIndex,
  exerciseDefinitionId: string
): ExerciseSessionHistoryEntry | null {
  if (index.latestLoggedSessionByExercise) {
    return index.latestLoggedSessionByExercise.get(exerciseDefinitionId) || null;
  }
  const entry = index.exerciseIndex.get(exerciseDefinitionId);
  if (!entry || entry.sessions.length === 0) return null;
  return entry.sessions[0];
}

/**
 * Canonical Cycle Day Selector:
 * Evaluates the current/next cycle day anchored to cycleStart.
 * When index is provided, applies completion-aware carry-forward rules:
 * - Missed core training days carry forward the incomplete core workout.
 * - Scheduled recovery days (Day 4 and Day 8) advance naturally without logs.
 * - Completing an out-of-order core workout advances the next day to (K % 8) + 1.
 * - Bonus workouts and incomplete sessions never advance the core cycle.
 * Without index, falls back to calendar modulo getCycleDay().
 */
export function selectNextCycleDay(
  cycleStart?: string | null,
  now: Date | string = new Date(),
  index?: FitnessIndex | null,
  coreWorkoutByCycleDayMap?: Map<number, Routine | LegacyWorkout> | Map<string, Routine | LegacyWorkout> | (Routine | LegacyWorkout)[] | null,
  excludeLogId?: string
): number {
  if (!index) {
    return getCycleDay(cycleStart, now);
  }
  const resolver = buildCycleScheduleResolver({
    cycleStart,
    referenceToday: now,
    coreWorkoutByCycleDayMap,
    logsByDate: index.logsByDate,
    excludeLogId
  });
  return resolver.getCycleDayForDate(now);
}

/**
 * Resolves the cycle day for a specific target date.
 * Historical dates (< referenceToday) are deterministic based on state up to that date.
 * Returns 0 for pre-cycleStart dates when evaluated against index.
 */
export function selectCycleDayForDate(
  targetDate: Date | string,
  cycleStart?: string | null,
  index?: FitnessIndex | null,
  coreWorkoutByCycleDayMap?: Map<number, Routine | LegacyWorkout> | Map<string, Routine | LegacyWorkout> | (Routine | LegacyWorkout)[] | null,
  referenceToday?: Date | string,
  excludeLogId?: string
): number {
  if (!index) {
    return getCycleDay(cycleStart, targetDate);
  }
  const resolver = buildCycleScheduleResolver({
    cycleStart,
    referenceToday: referenceToday ?? targetDate,
    coreWorkoutByCycleDayMap,
    logsByDate: index.logsByDate,
    excludeLogId
  });
  return resolver.getCycleDayForDate(targetDate);
}

export interface CoreWorkoutMapValidationResult {
  coreWorkoutByCycleDayMap: Map<number, Routine | LegacyWorkout>;
  isValid: boolean;
  errors: string[];
}

function getFallbackInitialWorkoutForCycleDay(day: number): LegacyWorkout | undefined {
  const slot = INITIAL_PROGRAM_SLOTS.find(s => s.position === day);
  if (!slot?.routineId) return undefined;
  const routine = INITIAL_ROUTINES.find(r => r.id === slot.routineId);
  if (!routine) return undefined;
  return {
    id: routine.id,
    name: routine.name,
    type: routine.type,
    isCore: true,
    cycleDay: day,
    restNotes: routine.restNotes,
    ...(routine.cardio ? { cardio: routine.cardio } : {}),
    exercises: routine.exerciseAssignments.map(a => ({
      exerciseDefinitionId: a.exerciseDefinitionId,
      sets: a.prescribedSets,
      reps: a.prescribedReps,
      rest: `${a.restSeconds}s`,
      note: a.note,
      tags: a.tags
    }))
  };
}

/**
 * Validates and constructs the canonical 8-day core workout map.
 * Supports legacy Workout arrays as well as Routine arrays bridged via cycle slots.
 */
export function buildValidatedCoreWorkoutMap(
  workouts: (Routine | LegacyWorkout)[] | undefined | null
): CoreWorkoutMapValidationResult {
  const map = new Map<number, Routine | LegacyWorkout>();
  const errors: string[] = [];

  const byCycleDay = new Map<number, (Routine | LegacyWorkout)[]>();
  for (let day = 1; day <= CYCLE_LENGTH; day++) {
    byCycleDay.set(day, []);
  }

  const candidateCoreWorkouts = (workouts || []).filter((w): w is LegacyWorkout => Boolean(w && 'isCore' in w && w.isCore === true));

  for (const w of candidateCoreWorkouts) {
    if (
      typeof w.cycleDay !== 'number' ||
      !Number.isInteger(w.cycleDay) ||
      w.cycleDay < 1 ||
      w.cycleDay > CYCLE_LENGTH
    ) {
      errors.push(
        `Invalid core workout cycleDay "${w.cycleDay}" for workout "${w.id || w.name}". Must be an integer between 1 and ${CYCLE_LENGTH}.`
      );
      continue;
    }

    byCycleDay.get(w.cycleDay)!.push(w);
  }

  for (let day = 1; day <= CYCLE_LENGTH; day++) {
    const list = byCycleDay.get(day) || [];
    const fallbackWo = getFallbackInitialWorkoutForCycleDay(day);

    if (list.length === 1) {
      map.set(day, list[0]);
    } else if (list.length === 0) {
      errors.push(`Missing core workout for cycle day ${day}.`);
      if (fallbackWo) {
        map.set(day, fallbackWo);
      }
    } else {
      const ids = list.map(w => `"${w.id || w.name}"`).join(', ');
      errors.push(
        `Duplicate core workout cycleDay ${day} detected across ${ids}. Core workouts must have exactly one workout per cycle day.`
      );
      if (fallbackWo) {
        map.set(day, fallbackWo);
      }
    }
  }

  return {
    coreWorkoutByCycleDayMap: map,
    isValid: errors.length === 0,
    errors
  };
}

/**
 * Resolves the scheduled core workout for a given cycle day.
 */
export function selectCoreWorkoutForCycleDay(
  workoutMap: Map<string, Routine | LegacyWorkout> | Map<number, Routine | LegacyWorkout> | (Routine | LegacyWorkout)[] | undefined | null,
  cycleDay: number
): Routine | LegacyWorkout | undefined {
  if (!workoutMap) return undefined;
  if (Array.isArray(workoutMap)) {
    return workoutMap.find((w): w is LegacyWorkout => 'cycleDay' in w && w.cycleDay === cycleDay && Boolean(w.isCore));
  }
  if (workoutMap instanceof Map) {
    const directByNumber = (workoutMap as Map<number, Routine | LegacyWorkout>).get(cycleDay);
    if (directByNumber && 'cycleDay' in directByNumber && directByNumber.cycleDay === cycleDay && directByNumber.isCore) {
      return directByNumber;
    }
    for (const w of workoutMap.values()) {
      if ('cycleDay' in w && w.cycleDay === cycleDay && w.isCore) {
        return w;
      }
    }
  }
  return undefined;
}

/**
 * Resolves today's scheduled core workout based on canonical cycleStart and completion state.
 */
export function selectTodayCoreWorkout(
  workoutMap: Map<string, Routine | LegacyWorkout> | Map<number, Routine | LegacyWorkout> | (Routine | LegacyWorkout)[] | undefined | null,
  cycleStart?: string | null,
  now: Date | string = new Date(),
  index?: FitnessIndex | null,
  excludeLogId?: string
): Routine | LegacyWorkout | undefined {
  const todayCycleDay = selectNextCycleDay(cycleStart, now, index, workoutMap, excludeLogId);
  return selectCoreWorkoutForCycleDay(workoutMap, todayCycleDay);
}

/**
 * Canonical Personal Best evaluator:
 * 1. Heaviest completed weight ever recorded for the exercise.
 * 2. Among sets at that maximum weight, highest reps.
 * 3. A new PR occurs when:
 *    - candidate weight > previous weight
 *    - candidate weight == previous weight AND candidate reps > previous reps
 * 4. Lower weight is never a PR, regardless of reps.
 * 5. Equal weight + equal/lower reps is not a PR.
 */
export function isNewPersonalBest(
  candidate: { weight: number | string; reps: number | string },
  previous: { weight: number | string; reps: number | string } | null | undefined
): boolean {
  const cWeight = parseStrictWeight(candidate?.weight, 0.0001, 5000) || 0;
  const cReps = parseStrictReps(candidate?.reps, 1, 1000) || 0;

  if (cWeight <= 0 || cReps <= 0) return false;
  if (!previous) return true;

  const pWeight = parseStrictWeight(previous.weight, 0.0001, 5000) || 0;
  const pReps = parseStrictReps(previous.reps, 1, 1000) || 0;

  if (pWeight <= 0) return true;

  if (cWeight > pWeight) return true;
  if (cWeight === pWeight && cReps > pReps) return true;
  return false;
}

export function selectExerciseHistory(
  index: FitnessIndex,
  exerciseDefinitionId: string
): ExerciseSessionHistoryEntry[] {
  // Returns descending (newest first)
  const history = index.historyByExercise.get(exerciseDefinitionId) || [];
  return [...history].reverse();
}

export function selectExercise1RMProgression(
  index: FitnessIndex,
  exerciseDefinitionId: string,
  rangeWindow?: DateRange | AnalyticsTimeRange,
  now: Date | string = new Date()
): E1RMProgressionPoint[] {
  const allPoints = index.e1rmHistoryByExercise.get(exerciseDefinitionId) || [];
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

  return allPoints.filter(p => {
    if (!isValidCalendarDate(p.date)) return false;
    if (p.date > endBound) return false;
    if (startBound && p.date < startBound) return false;
    return true;
  });
}

export function selectDefault1RMExerciseId(
  index: FitnessIndex,
  priorityExercises: Pick<ResolvedExerciseMeta, 'id' | 'name' | 'target'>[],
  manualSelectionId?: string
): {
  selectedId: string;
  selectedName: string;
  selectableExercises: Selectable1RMExercise[];
  isFallback: boolean;
} {
  const validToday = index.referenceTodayStr && isValidCalendarDate(index.referenceTodayStr)
    ? index.referenceTodayStr
    : dk();

  const priorityIdSet = new Set(priorityExercises.map(p => p.id));
  const validExercisesMap = new Map<string, Selectable1RMExercise>();

  index.e1rmHistoryByExercise.forEach((points, exId) => {
    const validPoints = points.filter(p => isValidCalendarDate(p.date) && p.date <= validToday && p.epley1RM > 0);
    if (validPoints.length === 0) return;
    const meta = index.exerciseMetaById.get(exId);
    const entry = index.exerciseIndex.get(exId);
    const hasEligibleSession = entry?.sessions.some(
      s => s.metricEligibility?.supportsE1RM && s.maxE1RM > 0
    );
    const eligibility = resolveExerciseMetricEligibility({ meta });
    if (!meta || !(hasEligibleSession || eligibility.supportsE1RM)) return;

    const latestDate = validPoints[validPoints.length - 1].date;
    validExercisesMap.set(exId, {
      id: exId,
      name: meta.name,
      target: meta.target,
      latestDate,
      pointsCount: validPoints.length,
      isPriority: priorityIdSet.has(exId)
    });
  });

  if (validExercisesMap.size === 0) {
    return {
      selectedId: '',
      selectedName: '',
      selectableExercises: [],
      isFallback: false
    };
  }

  const orderedSelectable: Selectable1RMExercise[] = [];
  const added = new Set<string>();

  for (const p of priorityExercises) {
    const item = validExercisesMap.get(p.id);
    if (item && !added.has(item.id)) {
      orderedSelectable.push(item);
      added.add(item.id);
    }
  }

  const remaining = Array.from(validExercisesMap.values())
    .filter(item => !added.has(item.id))
    .sort((a, b) => b.latestDate.localeCompare(a.latestDate) || a.name.localeCompare(b.name));
  orderedSelectable.push(...remaining);

  // 1. Preserve manual selection when it still has valid progression history
  if (manualSelectionId && validExercisesMap.has(manualSelectionId)) {
    const chosen = validExercisesMap.get(manualSelectionId)!;
    return {
      selectedId: chosen.id,
      selectedName: chosen.name,
      selectableExercises: orderedSelectable,
      isFallback: false
    };
  }

  // 2. Highest-priority exercise with at least one valid progression point
  for (const p of priorityExercises) {
    const match = validExercisesMap.get(p.id);
    if (match) {
      return {
        selectedId: match.id,
        selectedName: match.name,
        selectableExercises: orderedSelectable,
        isFallback: Boolean(manualSelectionId)
      };
    }
  }

  // 3. Otherwise exercise with most recent valid progression point
  const fallback = remaining[0] || orderedSelectable[0];
  return {
    selectedId: fallback.id,
    selectedName: fallback.name,
    selectableExercises: orderedSelectable,
    isFallback: Boolean(manualSelectionId)
  };
}

export function selectMuscleDistribution(
  index: FitnessIndex
): MuscleDistributionStats {
  return {
    volume: index.volumeByMuscle,
    sets: index.setsByMuscle,
    frequency: index.frequencyByMuscle,
    totalVolume: index.lifetimeStats.totalVolume,
    totalSets: index.lifetimeStats.totalSets
  };
}

export function selectExerciseFrequency(
  index: FitnessIndex
): ExerciseFrequencyStat[] {
  return index.frequencyByExercise;
}

export function selectWeightSummary(
  weightLog: Record<string, number | { weight: number; updatedAt?: number }> | undefined | null,
  now: Date | string = new Date()
): WeightSummaryData {
  const todayStr = format(resolveLocalCalendarDate(now), 'yyyy-MM-dd');
  const weightEntries = getSortedWeightEntries(weightLog, todayStr);
  const currentWeight = weightEntries.length > 0 ? weightEntries[0][1] : '--';
  const recentWeightLogs = weightEntries.slice(0, 5);
  const sparklineData = getWeightSparklineData(weightLog, todayStr);

  return {
    currentWeight,
    weightEntries,
    recentWeightLogs,
    sparklineData
  };
}

export interface MonthlyHeatmapSummary {
  activeDaysCount: number;
  missedPastCoreDays: number;
  completedScheduled: number;
  evaluatedScheduledWorkouts: number;
  adherencePct: number;
}

/**
 * Pure selector computing completed active days and scheduled adherence strictly
 * for the displayed calendar month (clamped to `now` so future dates are excluded).
 */
export function selectMonthlyHeatmapSummary(
  index: FitnessIndex,
  coreWorkoutByCycleDayMap: Map<number, Routine | LegacyWorkout> | undefined,
  monthDate: Date | string,
  cycleStart?: string | null,
  now: Date | string = new Date(),
  programOptions?: TimeRangeAnalyticsProgramOptions
): MonthlyHeatmapSummary {
  const parsedNow = typeof now === 'string' ? parseISO(now) : now;
  const validNow = startOfDay(isValid(parsedNow) ? parsedNow : new Date());
  const todayStr = format(validNow, 'yyyy-MM-dd');

  const parsedMonth = typeof monthDate === 'string' ? parseISO(monthDate) : monthDate;
  const validMonth = isValid(parsedMonth) ? parsedMonth : validNow;
  const monthStart = startOfDay(startOfMonth(validMonth));
  const monthEnd = startOfDay(endOfMonth(validMonth));
  const monthStartStr = format(monthStart, 'yyyy-MM-dd');
  const monthEndStr = format(monthEnd, 'yyyy-MM-dd');

  const activeMonthDates = new Set<string>();
  const upperMonthBound = monthEndStr < todayStr ? monthEndStr : todayStr;
  for (let i = 0; i < index.sortedLogsAscending.length; i++) {
    const l = index.sortedLogsAscending[i];
    if (!l.date) continue;
    if (l.date > upperMonthBound) break;
    if (l.date >= monthStartStr && isCompletedSession(l)) {
      activeMonthDates.add(l.date);
    }
  }

  if (monthStart > validNow) {
    return {
      activeDaysCount: activeMonthDates.size,
      missedPastCoreDays: 0,
      completedScheduled: 0,
      evaluatedScheduledWorkouts: 0,
      adherencePct: 0,
    };
  }

  const clampedEnd = monthEnd > validNow ? validNow : monthEnd;
  const usesProgramSchedule =
    programOptions !== undefined &&
    (programOptions.activeProgram !== undefined || programOptions.scheduleResolver !== undefined);

  const adherence = calculateAdherence({
    index,
    coreWorkoutByCycleDayMap,
    cycleStart,
    startDate: monthStart,
    endDate: clampedEnd,
    now: validNow,
    ...(usesProgramSchedule
      ? {
          activeProgram: programOptions?.activeProgram,
          scheduleResolver: programOptions?.scheduleResolver,
          routines: programOptions?.routines
        }
      : {})
  });

  return {
    activeDaysCount: activeMonthDates.size,
    missedPastCoreDays: adherence.missedPastCoreDays,
    completedScheduled: adherence.completedScheduled,
    evaluatedScheduledWorkouts: adherence.evaluatedScheduledWorkouts,
    adherencePct: adherence.percent,
  };
}

export interface PreviousSetSummary {
  weight: number;
  reps: number;
  e1rm: number;
}

export type PreviousPerformanceComparison = 'below' | 'matching' | 'exceeding';

function pickBestQuantitativeSet(sets: SetLog[] | null | undefined): PreviousSetSummary | null {
  if (!Array.isArray(sets) || sets.length === 0) return null;

  let best: PreviousSetSummary | null = null;
  for (let i = 0; i < sets.length; i++) {
    const s = sets[i];
    if (!s || s.done !== true) continue;
    const w = parseStrictWeight(s.weight, 0.0001, 5000);
    const r = parseStrictReps(s.reps, 1, 1000);
    if (w === null || r === null) continue;

    const e1rm = calculateE1RM(w, r);
    if (!(e1rm > 0)) continue;

    if (
      !best ||
      e1rm > best.e1rm ||
      (e1rm === best.e1rm && (w > best.weight || (w === best.weight && r > best.reps)))
    ) {
      best = { weight: w, reps: r, e1rm };
    }
  }

  return best;
}

/**
 * Pure selector returning the best completed valid set (highest canonical Epley e1RM,
 * tie-broken by weight then reps) from an exercise's previous completed session entry.
 */
export function selectBestPreviousSet(
  lastSession: ExerciseSessionHistoryEntry | null | undefined
): PreviousSetSummary | null {
  if (!lastSession || !Array.isArray(lastSession.sets)) return null;
  return pickBestQuantitativeSet(lastSession.sets);
}

/**
 * Pure selector comparing today's best completed valid set against the previous session's
 * best completed valid set using canonical Epley e1RM.
 * Returns null if valid prior-session or current-session performance data is unavailable.
 */
export function compareExercisePerformanceToPrevious(
  todaySets: SetLog[] | null | undefined,
  lastSession: ExerciseSessionHistoryEntry | null | undefined
): PreviousPerformanceComparison | null {
  const prevBest = selectBestPreviousSet(lastSession);
  if (!prevBest) return null;

  const todayBest = pickBestQuantitativeSet(todaySets);
  if (!todayBest) return null;

  if (todayBest.e1rm > prevBest.e1rm) return 'exceeding';
  if (todayBest.e1rm < prevBest.e1rm) return 'below';
  return 'matching';
}

export interface ProgrammedFinishStatus {
  totalProgrammedSets: number;
  completedProgrammedSets: number;
  remainingProgrammedSets: number;
  hasIncompleteProgrammedSets: boolean;
}

/**
 * Evaluates completion strictly against programmed set counts per exercise assignment.
 * Supports Schema v3 Routine (`exerciseAssignments` keyed by `ex.id`) and legacy `Workout` (`exercises`).
 * Additional manual sets beyond programmed count do not mark a session as having incomplete programmed sets.
 */
export function getProgrammedFinishStatus(
  workout: Routine | LegacyWorkout | null | undefined,
  sessionSets: Record<string, SetLog[]>
): ProgrammedFinishStatus {
  if (!workout) {
    return {
      totalProgrammedSets: 0,
      completedProgrammedSets: 0,
      remainingProgrammedSets: 0,
      hasIncompleteProgrammedSets: false,
    };
  }

  let totalProgrammedSets = 0;
  let completedProgrammedSets = 0;

  if ('exerciseAssignments' in workout && Array.isArray(workout.exerciseAssignments)) {
    for (let i = 0; i < workout.exerciseAssignments.length; i++) {
      const ex = workout.exerciseAssignments[i];
      const prescribedCount =
        Array.isArray(ex.setPrescriptions) && ex.setPrescriptions.length > 0
          ? ex.setPrescriptions.length
          : typeof ex.prescribedSets === 'number' && Number.isFinite(ex.prescribedSets) && ex.prescribedSets > 0
            ? Math.floor(ex.prescribedSets)
            : 0;
      if (prescribedCount === 0) continue;

      totalProgrammedSets += prescribedCount;
      const setsForEx = sessionSets[ex.id] || [];
      const sliceLen = Math.min(setsForEx.length, prescribedCount);
      for (let j = 0; j < sliceLen; j++) {
        if (setsForEx[j]?.done === true) {
          completedProgrammedSets += 1;
        }
      }
    }
  } else if ('exercises' in workout && Array.isArray(workout.exercises)) {
    for (let i = 0; i < workout.exercises.length; i++) {
      const ex = workout.exercises[i];
      const programmedCount =
        typeof ex.sets === 'number' && Number.isFinite(ex.sets) && ex.sets > 0
          ? Math.floor(ex.sets)
          : 0;
      if (programmedCount === 0) continue;

      totalProgrammedSets += programmedCount;
      const setsForEx = sessionSets[ex.exerciseDefinitionId] || [];
      const sliceLen = Math.min(setsForEx.length, programmedCount);
      for (let j = 0; j < sliceLen; j++) {
        if (setsForEx[j]?.done === true) {
          completedProgrammedSets += 1;
        }
      }
    }
  }

  const remainingProgrammedSets = Math.max(0, totalProgrammedSets - completedProgrammedSets);
  return {
    totalProgrammedSets,
    completedProgrammedSets,
    remainingProgrammedSets,
    hasIncompleteProgrammedSets: totalProgrammedSets > 0 && remainingProgrammedSets > 0,
  };
}

/**
 * Computes canonical external-load tonnage (kg) for a single SessionLog,
 * excluding warmup sets and honoring per-assignment ExerciseSnapshot loadMode
 * before falling back to FitnessIndex resolved exercise metadata.
 */
export function selectSessionExternalVolume(
  log: SessionLog | null | undefined,
  exerciseMetaById?: Map<string, ResolvedExerciseMeta>
): number {
  if (!log || !log.sets || typeof log.sets !== 'object') return 0;
  let total = 0;

  for (const [assignmentKey, rows] of Object.entries(log.sets)) {
    if (!Array.isArray(rows) || rows.length === 0) continue;

    const snap = log.exerciseSnapshots?.[assignmentKey];
    const performedDefId = snap?.exerciseDefinitionId || assignmentKey;
    const meta = exerciseMetaById?.get(performedDefId);
    const eligibility = resolveExerciseMetricEligibility({ snapshot: snap, meta });

    if (!eligibility.supportsExternalTonnage || !eligibility.loadMode) continue;
    for (let i = 0; i < rows.length; i++) {
      total += calculateSetVolume(rows[i], eligibility.loadMode);
    }
  }

  return total;
}
