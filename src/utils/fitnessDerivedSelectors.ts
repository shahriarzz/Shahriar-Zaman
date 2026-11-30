import { format, parseISO, subDays, differenceInCalendarDays, isValid, startOfWeek, startOfMonth, endOfMonth, startOfDay } from 'date-fns';
import { SessionLog, SetLog, Workout, ExerciseDefinition } from '../types/fitness';
import { INITIAL_WORKOUTS } from '../types/initialData';
import {
  calculateSetVolume,
  calculateE1RM,
  parseStrictWeight,
  parseStrictReps,
  getSortedWeightEntries,
  getWeightSparklineData,
  getCycleDay,
  buildCycleScheduleResolver,
  CycleScheduleResolver,
  CycleScheduleDayState,
  isCompletedSession,
  getRollingDateRange,
  getPreviousDateRange,
  dk,
  CYCLE_LENGTH,
  SparklineData
} from './fitnessCalculations';

export type { SparklineData, CycleScheduleResolver, CycleScheduleDayState };
export { buildCycleScheduleResolver };

import {
  resolveExercise,
  MuscleCategory,
  MUSCLE_CATEGORIES,
  ResolvedExerciseMeta
} from './exerciseResolver';
import { calculateAdherence, calculateTrainingStreak } from './trainingIntelligence';
import {
  MuscleGroup,
  ALL_MUSCLE_GROUPS,
  MuscleInvolvementRole,
  MuscleInvolvement,
  getRoleWeight,
  AttributionSource,
  ExerciseMuscleProfile,
  AttributionCoverageCounts,
  AttributionCoverageSummary,
  MuscleGroupBalance,
  MuscleBalanceResult,
  MuscleRecoveryItem,
  MuscleRecoveryResult,
  resolveExerciseMuscleProfile,
  selectMuscleBalanceForRange,
  selectMuscleRecovery
} from './muscleIntelligence';

export type {
  MuscleGroup,
  MuscleInvolvementRole,
  MuscleInvolvement,
  AttributionSource,
  ExerciseMuscleProfile,
  AttributionCoverageCounts,
  AttributionCoverageSummary,
  MuscleGroupBalance,
  MuscleBalanceResult,
  MuscleRecoveryItem,
  MuscleRecoveryResult
};

export {
  selectMuscleBalanceForRange,
  selectMuscleRecovery
};

/**
 * Canonical Weight PR Representation.
 * Represents all-time heaviest successful lift (weight in kg and performed reps).
 */
export interface WeightPRRecord {
  exerciseDefinitionId: string;
  exerciseName: string;
  weight: number;
  reps: number;
  date: string;
  logId?: string;
  category: MuscleCategory;
}

/**
 * Canonical Estimated 1RM (e1RM) PR Representation.
 * Represents all-time highest calculated 1RM (Epley formula: weight * (1 + reps/30)).
 */
export interface E1RMPRRecord {
  exerciseDefinitionId: string;
  exerciseName: string;
  maxEpley: number;
  weight: number;
  reps: number;
  date: string;
  logId?: string;
  setDetail: string;
  category: MuscleCategory;
}


export interface ExerciseFrequencyStat {
  exerciseDefinitionId: string;
  name: string;
  count: number;
  volume: number;
  category: MuscleCategory;
}

export interface MuscleDistributionStats {
  volume: Record<MuscleCategory, number>;
  sets: Record<MuscleCategory, number>;
  frequency: Record<MuscleCategory, number>;
  totalVolume: number;
  totalSets: number;
}

export interface LifetimeStats {
  totalSessions: number;
  totalVolume: number;
  totalSets: number;
  totalMinutes: number;
  measuredSessionsCount: number;
  /** Consecutive calendar training dates streak */
  calendarTrainingStreak: number;
  longestCalendarStreak: number;
  currentStreak: number;
  longestStreak: number;
  consecutiveDaysStreak: number;
  consecutiveCalendarStreak: number;
  firstSessionDate: string | null;
  lastSessionDate: string | null;
}

export interface WeightSummaryData {
  currentWeight: string | number;
  weightEntries: [string, number][];
  recentWeightLogs: [string, number][];
  sparklineData: SparklineData | null;
}

export interface ExerciseSessionHistoryEntry {
  date: string;
  sets: SetLog[];
  loggedSets?: SetLog[];
  logId: string;
  maxW: number;
  maxE1RM: number;
  volume: number;
  doneSetsCount: number;
  category: MuscleCategory;
  exerciseName: string;
}

export interface E1RMProgressionPoint {
  date: string;
  displayDate: string;
  epley1RM: number;
  setDetail: string;
}

/**
 * Reusable single-exercise indexed entry constructed in the canonical pass.
 * INVARIANT: The canonical exercise history must always be:
 * sessions[0] = newest
 * sessions[1] = next newest
 * ...
 * sessions[n] = oldest
 * `latestSession` is always `sessions[0]`.
 */
export interface ExerciseIndexEntry {
  exerciseDefinitionId: string;
  name: string;
  category: MuscleCategory;
  resolvedExercise: ResolvedExerciseMeta;
  /** Ordered newest to oldest: sessions[0] = newest, sessions[n] = oldest */
  sessions: ExerciseSessionHistoryEntry[];
  latestSession: ExerciseSessionHistoryEntry | null;
  completedSets: { date: string; set: SetLog; logId: string }[];
  totalVolume: number;
  sessionCount: number;
  maxWeight: number;
  weightPR: WeightPRRecord | null;
  e1RMPR: E1RMPRRecord | null;
  progression: E1RMProgressionPoint[];
}

/**
 * High-performance canonical index of fitness data.
 * Constructed in O(N log N + S + E log E + D log D) over session logs, sets, exercises, and distinct dates.
 *
 * Sets Accounting Semantics:
 * - `completedSetsByDate`: Total performed (done: true) sets from verified completed sessions only.
 * - `plannedSetsByDate`: Total programmed or logged set rows on this date across all sessions (including incomplete sessions).
 */
export interface FitnessIndex {
  sortedLogsDescending: SessionLog[];
  sortedLogsAscending: SessionLog[];
  logsByDate: Map<string, SessionLog[]>;
  distinctDates: string[];
  volumeByDate: Record<string, number>;
  /** Total performed (done: true) sets from verified completed sessions */
  completedSetsByDate: Record<string, number>;
  /** Total programmed/logged set rows on this date across all sessions (including incomplete) */
  plannedSetsByDate: Record<string, number>;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  logsByWorkout: Record<string, SessionLog[]>;
  sessionsByExercise: Record<string, ExerciseSessionHistoryEntry[]>;
  volumeByWorkout: Record<string, number>;
  setsByWorkout: Record<string, number>;
  muscleFrequencyByDate: Record<string, Record<MuscleCategory, number>>;
  exerciseIndex: Map<string, ExerciseIndexEntry>;
  latestLoggedSessionByExercise: Map<string, ExerciseSessionHistoryEntry>;
  historyByExercise: Map<string, ExerciseSessionHistoryEntry[]>;
  completedSetsByExercise: Map<string, { date: string; set: SetLog; logId: string }[]>;
  volumeByExercise: Map<string, number>;
  volumeByMuscle: Record<MuscleCategory, number>;
  setsByMuscle: Record<MuscleCategory, number>;
  frequencyByMuscle: Record<MuscleCategory, number>;
  frequencyByExercise: ExerciseFrequencyStat[];
  weightPRsMap: Map<string, WeightPRRecord>;
  weightPRs: WeightPRRecord[];
  e1RMPRsMap: Map<string, E1RMPRRecord>;
  e1RMPRs: E1RMPRRecord[];
  e1rmHistoryByExercise: Map<string, E1RMProgressionPoint[]>;
  lifetimeStats: LifetimeStats;
  weeklyVolumeMap: Record<string, number>;
  biggestWeek: { weekStr: string; volume: number };
  muscleStimulusByDate: Record<string, Record<MuscleGroup, number>>;
  muscleAttributionCoverageByDate: Record<string, AttributionCoverageCounts>;
  lifetimeLastTrainedDateByMuscle: Record<MuscleGroup, string | null>;
  referenceTodayStr?: string;
}

function computeCalendarTrainingStreakFromDates(datesSet: Set<string>, referenceDate: Date = new Date()): number {
  if (datesSet.size === 0) return 0;

  let streak = 0;
  const checkDate = new Date(referenceDate);

  const formatDate = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const r = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${r}`;
  };

  let checkStr = formatDate(checkDate);

  if (!datesSet.has(checkStr)) {
    checkDate.setDate(checkDate.getDate() - 1);
    checkStr = formatDate(checkDate);
    if (!datesSet.has(checkStr)) {
      return 0;
    }
  }

  while (datesSet.has(formatDate(checkDate))) {
    streak++;
    checkDate.setDate(checkDate.getDate() - 1);
  }
  return streak;
}

/**
 * Canonical Calendar Days Training Streak:
 * Strictly counts unbroken consecutive calendar dates on which at least one completed session occurred.
 * This measures daily training frequency regardless of split or rest schedule.
 */
function computeCalendarTrainingStreak(logs: SessionLog[], referenceDate: Date = new Date()): number {
  const datesSet = new Set<string>();
  for (let i = 0; i < logs.length; i++) {
    const l = logs[i];
    if (l && l.date && isCompletedSession(l)) {
      datesSet.add(l.date);
    }
  }
  return computeCalendarTrainingStreakFromDates(datesSet, referenceDate);
}

export const computeConsecutiveDaysStreak = computeCalendarTrainingStreak;

/**
 * Internal helper to calculate longest consecutive workout day streak
 * from sorted ascending distinct completed session dates.
 */
function computeLongestStreakFromDates(distinctDatesAscending: string[]): number {
  if (distinctDatesAscending.length === 0) return 0;

  let longestStreak = 0;
  let tempStreak = 0;
  let prevDateObj: Date | null = null;

  for (let i = 0; i < distinctDatesAscending.length; i++) {
    const curDateObj = parseISO(distinctDatesAscending[i]);
    if (isValid(curDateObj)) {
      if (!prevDateObj) {
        tempStreak = 1;
      } else {
        const diff = differenceInCalendarDays(curDateObj, prevDateObj);
        if (diff === 1) {
          tempStreak++;
        } else if (diff > 1) {
          tempStreak = 1;
        }
      }
      if (tempStreak > longestStreak) {
        longestStreak = tempStreak;
      }
      prevDateObj = curDateObj;
    }
  }

  return longestStreak;
}

/**
 * Builds the canonical FitnessIndex with O(N log N + S + E log E + D log D) sorting and traversal cost.
 * Enforces canonical date validation boundary: future-dated logs never qualify
 * as completed or contribute to lifetime volume, PRs, streaks, or completion metrics.
 */
export function buildFitnessIndex(
  logs: Record<string, SessionLog> | SessionLog[] | null | undefined,
  defsMap: Map<string, ExerciseDefinition> = new Map(),
  now: Date | string = new Date()
): FitnessIndex {
  const parsedNow = typeof now === 'string' ? parseISO(now) : now;
  const validNow = isValid(parsedNow) ? parsedNow : new Date();
  const todayStr = format(validNow, 'yyyy-MM-dd');

  const rawLogs = Array.isArray(logs) ? logs : Object.values(logs || {});
  
  // Validated & sorted logs (avoid extra spread copy before sort)
  const sortedLogsDescending = rawLogs.filter(l => {
    if (!l || !l.date) return false;
    return isValid(parseISO(l.date));
  }).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.id || '').localeCompare(a.id || '');
  });

  const sortedLogsAscending = [...sortedLogsDescending].reverse();

  const logsByDate = new Map<string, SessionLog[]>();
  const latestLoggedSessionByExercise = new Map<string, ExerciseSessionHistoryEntry>();
  const historyByExercise = new Map<string, ExerciseSessionHistoryEntry[]>();
  const completedSetsByExercise = new Map<string, { date: string; set: SetLog; logId: string }[]>();
  const volumeByExercise = new Map<string, number>();
  const exerciseCountsMap = new Map<string, { count: number; volume: number; name: string; category: MuscleCategory; resolvedMeta: ResolvedExerciseMeta }>();
  
  // Independent PR maps
  const weightPRsMap = new Map<string, WeightPRRecord>();
  const e1RMPRsMap = new Map<string, E1RMPRRecord>();
  const e1rmHistoryByExercise = new Map<string, E1RMProgressionPoint[]>();
  const weeklyVolumeMap: Record<string, number> = {};

  // Canonical resolution map containing ALL exercise definitions plus any in logs
  const exerciseMetaById = new Map<string, ResolvedExerciseMeta>();
  defsMap.forEach((_, defId) => {
    exerciseMetaById.set(defId, resolveExercise(defId, defsMap));
  });

  // Additional indexed structures populated in single pass
  const volumeByDate: Record<string, number> = {};
  const completedSetsByDate: Record<string, number> = {};
  const plannedSetsByDate: Record<string, number> = {};
  const logsByWorkout: Record<string, SessionLog[]> = {};
  const sessionsByExercise: Record<string, ExerciseSessionHistoryEntry[]> = {};
  const volumeByWorkout: Record<string, number> = {};
  const setsByWorkout: Record<string, number> = {};
  const muscleFrequencyByDate: Record<string, Record<MuscleCategory, number>> = {};
  const maxWeightByExercise = new Map<string, number>();

  // Initialize muscle aggregations with all categories including Uncategorized
  const volumeByMuscle: Record<MuscleCategory, number> = {} as any;
  const setsByMuscle: Record<MuscleCategory, number> = {} as any;
  const muscleOccurrence: Record<MuscleCategory, Set<string>> = {} as any;

  MUSCLE_CATEGORIES.forEach(cat => {
    volumeByMuscle[cat] = 0;
    setsByMuscle[cat] = 0;
    muscleOccurrence[cat] = new Set();
  });

  const muscleStimulusByDate: Record<string, Record<MuscleGroup, number>> = {};
  const muscleAttributionCoverageByDate: Record<string, AttributionCoverageCounts> = {};
  const lifetimeLastTrainedDateByMuscle: Record<MuscleGroup, string | null> = {} as any;
  ALL_MUSCLE_GROUPS.forEach(m => {
    lifetimeLastTrainedDateByMuscle[m] = null;
  });
  const muscleProfileByExId = new Map<string, ExerciseMuscleProfile>();

  let totalLifetimeVolume = 0;
  let totalLifetimeSets = 0;
  let totalLifetimeMinutes = 0;
  let measuredLifetimeCount = 0;
  let totalCompletedSessions = 0;
  let firstCompletedDate: string | null = null;
  let lastCompletedDate: string | null = null;
  const completedDatesSet = new Set<string>();

  // Single pass over ascending logs (chronological order)
  sortedLogsAscending.forEach(log => {
    let logSessionVol = 0;
    // Canonical boundary: future-dated logs cannot qualify as completed for lifetime/PR metrics
    const isCompleted = isCompletedSession(log) && (!log.date || log.date <= todayStr);
    let parsedCompletedDate: Date | null = null;
    let completedDisplayDate = '';

    if (isCompleted) {
      totalCompletedSessions++;
      if (log.date) {
        if (!firstCompletedDate) firstCompletedDate = log.date;
        lastCompletedDate = log.date;
        completedDatesSet.add(log.date);
        const parsed = parseISO(log.date);
        if (isValid(parsed)) {
          parsedCompletedDate = parsed;
          completedDisplayDate = format(parsed, 'MMM dd');
        }
      }
      if (log.durationMinutes && log.durationMinutes > 0) {
        totalLifetimeMinutes += log.durationMinutes;
        measuredLifetimeCount++;
      }
    }

    // Index by date (all logs for calendar/session lookup)
    if (log.date) {
      if (!logsByDate.has(log.date)) {
        logsByDate.set(log.date, []);
      }
      logsByDate.get(log.date)!.push(log);

      if (!muscleFrequencyByDate[log.date]) {
        muscleFrequencyByDate[log.date] = {} as any;
        MUSCLE_CATEGORIES.forEach(cat => {
          muscleFrequencyByDate[log.date][cat] = 0;
        });
      }

      if (isCompleted) {
        if (!muscleStimulusByDate[log.date]) {
          muscleStimulusByDate[log.date] = {} as any;
          ALL_MUSCLE_GROUPS.forEach(m => {
            muscleStimulusByDate[log.date][m] = 0;
          });
        }
        if (!muscleAttributionCoverageByDate[log.date]) {
          muscleAttributionCoverageByDate[log.date] = {
            curatedSets: 0,
            inferredSets: 0,
            unclassifiedSets: 0,
            totalEligibleSets: 0
          };
        }
      }
    }

    // Index by workout (all logs for calendar/session lookup)
    if (log.workoutId) {
      if (!logsByWorkout[log.workoutId]) {
        logsByWorkout[log.workoutId] = [];
      }
      logsByWorkout[log.workoutId].push(log);
    }

    // Process sets in a single pass
    if (log.sets && typeof log.sets === 'object') {
      Object.entries(log.sets).forEach(([exId, setList]) => {
        if (!Array.isArray(setList)) return;
        if (log.date) {
          plannedSetsByDate[log.date] = (plannedSetsByDate[log.date] || 0) + setList.length;
        }

        let exMeta = exerciseMetaById.get(exId);
        if (!exMeta) {
          exMeta = resolveExercise(exId, defsMap);
          exerciseMetaById.set(exId, exMeta);
        }
        const normId = exMeta.id;
        if (!exerciseMetaById.has(normId)) {
          exerciseMetaById.set(normId, exMeta);
        }
        const category = exMeta.category;

        // Canonical Invariant: Only completed sessions contribute to training analytics
        if (!isCompleted) return;

        const loggedSets = setList.filter((s): s is SetLog => Boolean(s));
        const doneSets = loggedSets.filter(s => Boolean(s.done));
        if (doneSets.length === 0) {
          latestLoggedSessionByExercise.set(normId, {
            date: log.date,
            sets: [],
            loggedSets,
            logId: log.id,
            maxW: 0,
            maxE1RM: 0,
            volume: 0,
            doneSetsCount: 0,
            category,
            exerciseName: exMeta.name
          });
          return;
        }

        // Resolve muscle profile once per exercise definition with fingerprint guard
        let muscleProfile = muscleProfileByExId.get(normId);
        if (!muscleProfile) {
          const rawDef = defsMap.get(normId) || (exMeta ? { id: normId, name: exMeta.name, target: exMeta.target } : undefined);
          muscleProfile = resolveExerciseMuscleProfile(rawDef);
          muscleProfileByExId.set(normId, muscleProfile);
        }

        // Attribution coverage & stimulus accounting (each eligible set contributes to denominator exactly once)
        if (log.date) {
          const dateCoverage = muscleAttributionCoverageByDate[log.date];
          if (dateCoverage) {
            dateCoverage.totalEligibleSets += doneSets.length;
            if (muscleProfile.source === 'curated') {
              dateCoverage.curatedSets += doneSets.length;
            } else if (muscleProfile.source === 'inferred') {
              dateCoverage.inferredSets += doneSets.length;
            } else {
              dateCoverage.unclassifiedSets += doneSets.length;
            }
          }

          const dayStimulus = muscleStimulusByDate[log.date];
          if (dayStimulus && muscleProfile.involvements.length > 0) {
            doneSets.forEach(() => {
              muscleProfile.involvements.forEach(inv => {
                const wse = getRoleWeight(inv.role);
                dayStimulus[inv.muscle] = (dayStimulus[inv.muscle] || 0) + wse;
                lifetimeLastTrainedDateByMuscle[inv.muscle] = log.date;
              });
            });
          }
        }

        totalLifetimeSets += doneSets.length;
        if (log.date) {
          completedSetsByDate[log.date] = (completedSetsByDate[log.date] || 0) + doneSets.length;
        }
        if (log.workoutId) {
          setsByWorkout[log.workoutId] = (setsByWorkout[log.workoutId] || 0) + doneSets.length;
        }

        if (log.date && muscleFrequencyByDate[log.date]) {
          muscleFrequencyByDate[log.date][category] = (muscleFrequencyByDate[log.date][category] || 0) + 1;
        }

        let exSessionVol = 0;
        let maxWInSession = 0;
        let maxEpleyInSession = 0;
        let maxSetDetailInSession = '';

        doneSets.forEach(s => {
          const parsedW = parseStrictWeight(s.weight, 0.0001, 5000);
          const w = parsedW !== null ? parsedW : 0;
          const parsedR = parseStrictReps(s.reps, 1, 1000);
          const r = parsedR !== null ? parsedR : 0;
          const setVol = calculateSetVolume(s);
          exSessionVol += setVol;

          if (w > maxWInSession) maxWInSession = w;

          // Single-pass maxWeight tracking across all sessions for this exercise
          const prevExMax = maxWeightByExercise.get(normId) || 0;
          if (w > prevExMax) {
            maxWeightByExercise.set(normId, w);
          }

          if (w > 0) {
            // Independent Weight PR tracking
            const existingWeightPR = weightPRsMap.get(normId);
            const isWeightPR = !existingWeightPR || w > existingWeightPR.weight || (w === existingWeightPR.weight && r > existingWeightPR.reps);
            if (isWeightPR) {
              weightPRsMap.set(normId, {
                exerciseDefinitionId: normId,
                exerciseName: exMeta.name,
                weight: w,
                reps: r,
                date: log.date,
                logId: log.id,
                category
              });
            }
          }

          if (w > 0 && r > 0) {
            const epley = calculateE1RM(w, r);
            if (epley > maxEpleyInSession) {
              maxEpleyInSession = epley;
              maxSetDetailInSession = `${w}kg × ${r} reps`;
            }

            // Independent e1RM PR tracking
            const existingE1RMPR = e1RMPRsMap.get(normId);
            const isE1RMPR = !existingE1RMPR || epley > existingE1RMPR.maxEpley;
            if (isE1RMPR) {
              e1RMPRsMap.set(normId, {
                exerciseDefinitionId: normId,
                exerciseName: exMeta.name,
                maxEpley: epley,
                weight: w,
                reps: r,
                date: log.date,
                logId: log.id,
                setDetail: `${w}kg × ${r} reps`,
                category
              });
            }
          }

          // Completed sets list
          if (!completedSetsByExercise.has(normId)) {
            completedSetsByExercise.set(normId, []);
          }
          completedSetsByExercise.get(normId)!.push({ date: log.date, set: s, logId: log.id });
        });

        // Accumulate single-pass volume into log session total
        logSessionVol += exSessionVol;

        // Muscle distribution
        volumeByMuscle[category] = (volumeByMuscle[category] || 0) + exSessionVol;
        setsByMuscle[category] = (setsByMuscle[category] || 0) + doneSets.length;
        muscleOccurrence[category].add(log.id);

        // Exercise volume total
        volumeByExercise.set(normId, (volumeByExercise.get(normId) || 0) + exSessionVol);

        // Exercise frequency ranking
        if (!exerciseCountsMap.has(normId)) {
          exerciseCountsMap.set(normId, { count: 0, volume: 0, name: exMeta.name, category, resolvedMeta: exMeta });
        }
        const freqEntry = exerciseCountsMap.get(normId)!;
        freqEntry.count += 1;
        freqEntry.volume += exSessionVol;

        const sessionHistoryItem: ExerciseSessionHistoryEntry = {
          date: log.date,
          sets: doneSets,
          loggedSets,
          logId: log.id,
          maxW: maxWInSession,
          maxE1RM: maxEpleyInSession,
          volume: exSessionVol,
          doneSetsCount: doneSets.length,
          category,
          exerciseName: exMeta.name
        };

        latestLoggedSessionByExercise.set(normId, sessionHistoryItem);

        // Exercise history record
        if (!historyByExercise.has(normId)) {
          historyByExercise.set(normId, []);
        }
        historyByExercise.get(normId)!.push(sessionHistoryItem);

        if (!sessionsByExercise[normId]) {
          sessionsByExercise[normId] = [];
        }
        sessionsByExercise[normId].push(sessionHistoryItem);

        // 1RM progression entry
        if (maxEpleyInSession > 0) {
          if (!e1rmHistoryByExercise.has(normId)) {
            e1rmHistoryByExercise.set(normId, []);
          }
          e1rmHistoryByExercise.get(normId)!.push({
            date: log.date,
            displayDate: completedDisplayDate,
            epley1RM: maxEpleyInSession,
            setDetail: maxSetDetailInSession
          });
        }
      });
    }

    // Accumulate total lifetime volume and date/workout/week aggregations only for completed sessions
    if (isCompleted) {
      totalLifetimeVolume += logSessionVol;

      if (log.date && logSessionVol > 0) {
        volumeByDate[log.date] = (volumeByDate[log.date] || 0) + logSessionVol;

        // Weekly volume
        if (parsedCompletedDate) {
          try {
            const weekStr = format(startOfWeek(parsedCompletedDate, { weekStartsOn: 1 }), 'MMM dd, yyyy');
            weeklyVolumeMap[weekStr] = (weeklyVolumeMap[weekStr] || 0) + logSessionVol;
          } catch (_) {}
        }
      }

      if (log.workoutId) {
        volumeByWorkout[log.workoutId] = (volumeByWorkout[log.workoutId] || 0) + logSessionVol;
      }
    }
  });

  // Biggest week ever
  let biggestWeek = { weekStr: 'N/A', volume: 0 };
  Object.entries(weeklyVolumeMap).forEach(([wStr, vol]) => {
    if (vol > biggestWeek.volume) {
      biggestWeek = { weekStr: wStr, volume: vol };
    }
  });

  // Frequency array sorted descending
  const frequencyByExercise: ExerciseFrequencyStat[] = Array.from(exerciseCountsMap.entries()).map(([id, val]) => ({
    exerciseDefinitionId: id,
    name: val.name,
    count: val.count,
    volume: val.volume,
    category: val.category
  })).sort((a, b) => b.count - a.count || b.volume - a.volume);

  // PR lists sorted descending
  const weightPRs = Array.from(weightPRsMap.values()).sort((a, b) => b.weight - a.weight || b.reps - a.reps);
  const e1RMPRs = Array.from(e1RMPRsMap.values()).sort((a, b) => b.maxEpley - a.maxEpley);

  // Frequency by muscle
  const frequencyByMuscle: Record<MuscleCategory, number> = {} as any;
  MUSCLE_CATEGORIES.forEach(cat => {
    frequencyByMuscle[cat] = muscleOccurrence[cat]?.size || 0;
  });

  // logsByDate keys were inserted in ascending sortedLogsAscending order
  const distinctDates = Array.from(logsByDate.keys());

  // Construct comprehensive exerciseIndex map for O(1) multi-faceted access
  // Uses single-pass maxWeight directly (no 2nd iteration of completedSets!)
  const exerciseIndex = new Map<string, ExerciseIndexEntry>();
  exerciseCountsMap.forEach((freqVal, exId) => {
    const ascendingSessions = historyByExercise.get(exId) || [];
    const sessions = [...ascendingSessions].reverse();
    const latestSession = sessions[0] || null;
    const completedSets = completedSetsByExercise.get(exId) || [];
    const weightPR = weightPRsMap.get(exId) || null;
    const e1RMPR = e1RMPRsMap.get(exId) || null;
    const progression = e1rmHistoryByExercise.get(exId) || [];
    const maxWeight = maxWeightByExercise.get(exId) || 0;

    exerciseIndex.set(exId, {
      exerciseDefinitionId: exId,
      name: freqVal.name,
      category: freqVal.category,
      resolvedExercise: freqVal.resolvedMeta,
      sessions,
      latestSession,
      completedSets,
      totalVolume: freqVal.volume,
      sessionCount: freqVal.count,
      maxWeight,
      weightPR,
      e1RMPR,
      progression
    });
  });

  const calendarCurrentStreak = computeCalendarTrainingStreakFromDates(completedDatesSet, validNow);
  const calendarLongestStreak = computeLongestStreakFromDates(Array.from(completedDatesSet));

  const lifetimeStats: LifetimeStats = {
    totalSessions: totalCompletedSessions,
    totalVolume: totalLifetimeVolume,
    totalSets: totalLifetimeSets,
    totalMinutes: totalLifetimeMinutes,
    measuredSessionsCount: measuredLifetimeCount,
    calendarTrainingStreak: calendarCurrentStreak,
    longestCalendarStreak: calendarLongestStreak,
    currentStreak: calendarCurrentStreak,
    longestStreak: calendarLongestStreak,
    consecutiveDaysStreak: calendarCurrentStreak,
    consecutiveCalendarStreak: calendarCurrentStreak,
    firstSessionDate: firstCompletedDate,
    lastSessionDate: lastCompletedDate
  };

  return {
    sortedLogsDescending,
    sortedLogsAscending,
    logsByDate,
    distinctDates,
    volumeByDate,
    completedSetsByDate,
    plannedSetsByDate,
    exerciseMetaById,
    logsByWorkout,
    sessionsByExercise,
    volumeByWorkout,
    setsByWorkout,
    muscleFrequencyByDate,
    exerciseIndex,
    latestLoggedSessionByExercise,
    historyByExercise,
    completedSetsByExercise,
    volumeByExercise,
    volumeByMuscle,
    setsByMuscle,
    frequencyByMuscle,
    frequencyByExercise,
    weightPRsMap,
    weightPRs,
    e1RMPRsMap,
    e1RMPRs,
    e1rmHistoryByExercise,
    lifetimeStats,
    weeklyVolumeMap,
    biggestWeek,
    muscleStimulusByDate,
    muscleAttributionCoverageByDate,
    lifetimeLastTrainedDateByMuscle,
    referenceTodayStr: todayStr
  };
}

// -------------------------------------------------------------
// PURE SELECTORS (Fast, non-allocating reads over pre-computed FitnessIndex)
// -------------------------------------------------------------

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
  coreWorkoutByCycleDayMap?: Map<number, Workout> | Map<string, Workout> | Workout[] | null,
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
  coreWorkoutByCycleDayMap?: Map<number, Workout> | Map<string, Workout> | Workout[] | null,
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
  coreWorkoutByCycleDayMap: Map<number, Workout>;
  isValid: boolean;
  errors: string[];
}

/**
 * Validates and constructs the canonical 8-day core workout map.
 * Enforces:
 * - Exactly one core workout per cycle day 1–8.
 * - Detects duplicate core cycleDay assignments without silent Map.set() overwrite.
 * - Detects invalid or missing cycleDay assignments.
 * - Keeps bonus workouts (isCore !== true) strictly outside the core map.
 * - Deterministic fallback to initial core routines if invalid or missing, with explicit errors.
 */
export function buildValidatedCoreWorkoutMap(
  workouts: Workout[] | undefined | null
): CoreWorkoutMapValidationResult {
  const map = new Map<number, Workout>();
  const errors: string[] = [];

  // 1. Group valid core workouts strictly matching w?.isCore === true
  const byCycleDay = new Map<number, Workout[]>();
  for (let day = 1; day <= CYCLE_LENGTH; day++) {
    byCycleDay.set(day, []);
  }

  const candidateCoreWorkouts = (workouts || []).filter(w => w?.isCore === true);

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

  // 2. Finalize mapping for each cycle day 1..CYCLE_LENGTH
  for (let day = 1; day <= CYCLE_LENGTH; day++) {
    const list = byCycleDay.get(day) || [];
    const fallbackWo = INITIAL_WORKOUTS.find(iw => iw.cycleDay === day && iw.isCore);

    if (list.length === 1) {
      // Exactly one valid core workout: retain user customization
      map.set(day, list[0]);
    } else if (list.length === 0) {
      // Missing slot: report error and use canonical fallback
      errors.push(`Missing core workout for cycle day ${day}.`);
      if (fallbackWo) {
        map.set(day, fallbackWo);
      }
    } else {
      // Multiple workouts (duplicate cycleDay): report duplicate and deterministically fall back to initial workout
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
  workoutMap: Map<string, Workout> | Map<number, Workout> | Workout[] | undefined | null,
  cycleDay: number
): Workout | undefined {
  if (!workoutMap) return undefined;
  if (Array.isArray(workoutMap)) {
    return workoutMap.find(w => w.cycleDay === cycleDay && w.isCore);
  }
  if (workoutMap instanceof Map) {
    const directByNumber = (workoutMap as Map<number, Workout>).get(cycleDay);
    if (directByNumber && directByNumber.cycleDay === cycleDay && directByNumber.isCore) {
      return directByNumber;
    }
    for (const w of workoutMap.values()) {
      if (w.cycleDay === cycleDay && w.isCore) {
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
  workoutMap: Map<string, Workout> | Map<number, Workout> | Workout[] | undefined | null,
  cycleStart?: string | null,
  now: Date | string = new Date(),
  index?: FitnessIndex | null,
  excludeLogId?: string
): Workout | undefined {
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
  exerciseDefinitionId: string
): E1RMProgressionPoint[] {
  return index.e1rmHistoryByExercise.get(exerciseDefinitionId) || [];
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
  const parsedNow = typeof now === 'string' ? parseISO(now) : now;
  const todayStr = isValid(parsedNow) ? format(parsedNow, 'yyyy-MM-dd') : dk();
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

/**
 * Pure selector for time-windowed analytics aggregation without re-calculating primitives
 * Consumes existing workoutMap and coreWorkoutByCycleDayMap without rebuilding maps.
 */
export function selectTimeRangeAnalytics(
  index: FitnessIndex,
  workoutMap: Map<string, Workout>,
  coreWorkoutByCycleDayMap: Map<number, Workout>,
  timeRange: '7d' | '30d' | '90d' | 'all',
  cycleStart?: string | null,
  active1RMExerciseId?: string,
  now: Date | string = new Date()
) {
  const parsedNow = typeof now === 'string' ? parseISO(now) : now;
  const validNow = isValid(parsedNow) ? parsedNow : new Date();
  const todayStr = format(validNow, 'yyyy-MM-dd');

  // Calculate cutoffs using canonical rolling date range helpers
  let cutoffDateStr: string | null = null;
  let priorCutoffDateStr: string | null = null;

  if (timeRange === '7d') {
    const currentRange = getRollingDateRange(validNow, 7);
    const priorRange = getPreviousDateRange(currentRange.start, 7);
    cutoffDateStr = currentRange.start;
    priorCutoffDateStr = priorRange.start;
  } else if (timeRange === '30d') {
    const currentRange = getRollingDateRange(validNow, 30);
    const priorRange = getPreviousDateRange(currentRange.start, 30);
    cutoffDateStr = currentRange.start;
    priorCutoffDateStr = priorRange.start;
  } else if (timeRange === '90d') {
    const currentRange = getRollingDateRange(validNow, 90);
    const priorRange = getPreviousDateRange(currentRange.start, 90);
    cutoffDateStr = currentRange.start;
    priorCutoffDateStr = priorRange.start;
  }

  // Upper boundary enforcement: logs cannot be dated in the future
  const isInCurrentRange = (date: string) =>
    (!cutoffDateStr || date >= cutoffDateStr) && date <= todayStr;

  // Single-pass canonical completion filter for current/prior range logs and gap stats
  const rangeLogs: SessionLog[] = [];
  const rangeDates = new Set<string>();
  const priorDates = new Set<string>();
  let totalGaps = 0;
  let validGapsCount = 0;
  let prevGapDateObj: Date | null = null;

  for (let i = 0; i < index.sortedLogsAscending.length; i++) {
    const l = index.sortedLogsAscending[i];
    if (!isCompletedSession(l) || !l.date) continue;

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
    if (cutoffDateStr && priorCutoffDateStr && l.date >= priorCutoffDateStr && l.date < cutoffDateStr) {
      priorDates.add(l.date);
    }
  }

  // Calculate range and prior volumes using indexed volumeByDate
  let rangeVolume = 0;
  rangeDates.forEach(d => {
    rangeVolume += (index.volumeByDate[d] || 0);
  });

  let priorVolume = 0;
  priorDates.forEach(d => {
    priorVolume += (index.volumeByDate[d] || 0);
  });

  // Period over period volume change
  let volumePeriodChangePct: number | null = null;
  if (cutoffDateStr && priorVolume > 0) {
    volumePeriodChangePct = Math.round(((rangeVolume - priorVolume) / priorVolume) * 100);
  } else if (cutoffDateStr && priorVolume === 0 && rangeVolume > 0) {
    volumePeriodChangePct = 100;
  }

  // Muscle group and exercise breakdown within the time range aggregated from indexed structures
  const rangeMuscleVolume: Record<MuscleCategory, number> = {} as any;
  const rangeMuscleSets: Record<MuscleCategory, number> = {} as any;
  const rangeMuscleFrequency: Record<MuscleCategory, Set<string>> = {} as any;

  MUSCLE_CATEGORIES.forEach(cat => {
    rangeMuscleVolume[cat] = 0;
    rangeMuscleSets[cat] = 0;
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

    const woMeta = workoutMap.get(log.workoutId);
    const wType = woMeta?.type || 'custom';
    workoutTypeDistribution[wType] = (workoutTypeDistribution[wType] || 0) + 1;
  });

  // Aggregate muscle & exercise stats purely from pre-indexed exercise entries
  // entry.sessions is ordered newest -> oldest, enabling early break below cutoffDateStr
  index.exerciseIndex.forEach((entry, normId) => {
    let exRangeVol = 0;
    let exRangeSets = 0;
    let exRangeCount = 0;
    const category = entry.category;

    for (let i = 0; i < entry.sessions.length; i++) {
      const sess = entry.sessions[i];
      if (!sess.date) continue;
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
    : (firstLogDate ? parseISO(firstLogDate) : subDays(validNow, 29));
  
  const validRangeStart = isValid(rangeStartDate) ? rangeStartDate : subDays(validNow, 29);
  const intervalStart = validRangeStart > validNow ? validNow : validRangeStart;

  const scheduleResolver = buildCycleScheduleResolver({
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
    scheduleResolver
  });

  const trainingStreak = calculateTrainingStreak({
    index,
    coreWorkoutByCycleDayMap,
    cycleStart,
    now: validNow,
    scheduleResolver
  });

  const avgDuration = rangeMeasuredCount > 0 ? Math.round(rangeMeasuredMinutes / rangeMeasuredCount) : 0;
  const lifetimeHours = index.lifetimeStats.totalMinutes > 0 ? Math.round((index.lifetimeStats.totalMinutes / 60) * 10) / 10 : 0;

  const mostFrequentExercises = Object.values(exerciseSessionCounts)
    .sort((a, b) => b.count - a.count || b.volume - a.volume);

  // Active 1RM Trend
  const active1RMTrend = active1RMExerciseId ? (index.e1rmHistoryByExercise.get(active1RMExerciseId) || []) : [];

  // Days since last workout (computed strictly from last completed session date)
  let daysSinceLast = 0;
  if (index.lifetimeStats.lastSessionDate) {
    const parsedLast = parseISO(index.lifetimeStats.lastSessionDate);
    if (isValid(parsedLast)) {
      daysSinceLast = Math.max(0, differenceInCalendarDays(validNow, parsedLast));
    }
  }

  // Average training gap across completed workouts (computed in single ascending pass above)
  const avgGapDays = validGapsCount > 0 ? Math.round((totalGaps / validGapsCount) * 10) / 10 : 0;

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
  coreWorkoutByCycleDayMap: Map<number, Workout>,
  monthDate: Date | string,
  cycleStart?: string | null,
  now: Date | string = new Date()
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
  const adherence = calculateAdherence({
    index,
    coreWorkoutByCycleDayMap,
    cycleStart,
    startDate: monthStart,
    endDate: clampedEnd,
    now: validNow,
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
 * Evaluates completion strictly against programmed set counts per exercise
 * (indices 0 .. ex.sets - 1). Additional manual sets beyond ex.sets do not
 * mark a session as having incomplete programmed sets.
 */
export function getProgrammedFinishStatus(
  workout: Workout | null | undefined,
  sessionSets: Record<string, SetLog[]>
): ProgrammedFinishStatus {
  if (!workout || !Array.isArray(workout.exercises) || workout.exercises.length === 0) {
    return {
      totalProgrammedSets: 0,
      completedProgrammedSets: 0,
      remainingProgrammedSets: 0,
      hasIncompleteProgrammedSets: false,
    };
  }

  let totalProgrammedSets = 0;
  let completedProgrammedSets = 0;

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

  const remainingProgrammedSets = Math.max(0, totalProgrammedSets - completedProgrammedSets);
  return {
    totalProgrammedSets,
    completedProgrammedSets,
    remainingProgrammedSets,
    hasIncompleteProgrammedSets: totalProgrammedSets > 0 && remainingProgrammedSets > 0,
  };
}


