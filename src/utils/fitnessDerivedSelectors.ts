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
  startOfMonth,
  endOfMonth,
  startOfDay
} from 'date-fns';
import {
  SessionLog,
  SetLog,
  Routine,
  TrainingProgram,
  LegacyWorkout,
  ExerciseDefinition,
  ExerciseLoadMode,
  ExerciseTrackingMode,
  ExerciseSnapshot,
  WorkoutType
} from '../types/fitness';
import { INITIAL_ROUTINES, INITIAL_PROGRAM_SLOTS } from '../types/initialData';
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
  isValidCalendarDate,
  resolveLocalCalendarDate,
  DateRange,
  getRollingDateRange,
  getPreviousDateRange,
  dk,
  CYCLE_LENGTH,
  SparklineData
} from './fitnessCalculations';
import {
  ProgramScheduleResolver,
  buildProgramScheduleResolver,
  resolveActiveProgram
} from './programSchedule';

export type {
  SparklineData,
  CycleScheduleResolver,
  CycleScheduleDayState,
  DateRange,
  ProgramScheduleResolver
};
export { buildCycleScheduleResolver, buildProgramScheduleResolver, resolveActiveProgram };

import {
  resolveExercise,
  MuscleCategory,
  MUSCLE_CATEGORIES,
  MOVEMENT_PATTERNS,
  MovementPatternCategory,
  MOVEMENT_PATTERN_LABELS,
  ResolvedExerciseMeta,
  formatEquipmentSummary,
  mapTargetToCategory,
  isValidExerciseLoadMode,
  isValidMovementPattern,
  isValidTrackingMode,
  ExerciseMetricEligibility,
  resolveExerciseMetricEligibility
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
  resolveSnapshotMuscleProfile,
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
  /** Completed set rows including warm-up sets (done: true) */
  totalSets: number;
  /** Completed non-warmup working sets (done: true && setType !== 'warmup') */
  totalWorkingSets?: number;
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

export interface ExerciseAssignmentSegment {
  assignmentId: string;
  sets: SetLog[];
  loggedSets: SetLog[];
  doneSetsCount: number;
  category: MuscleCategory;
  exerciseName: string;
  loadMode: ExerciseLoadMode | null;
  trackingMode: ExerciseTrackingMode | null;
  hasValidMetadata: boolean;
  metricSource: 'snapshot' | 'definition' | 'unknown';
  metricEligibility: ExerciseMetricEligibility;
  volume: number;
  maxW: number;
  maxE1RM: number;
  bestSetReps: number;
  totalReps: number;
  bestAddedLoad: number | null;
  minAssistanceWeight: number | null;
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
  /** Immutable per-session metric eligibility resolved from this session's snapshot (or current definition when absent) */
  loadMode?: ExerciseLoadMode | null;
  trackingMode?: ExerciseTrackingMode | null;
  hasValidMetadata?: boolean;
  metricSource?: 'snapshot' | 'definition' | 'unknown';
  metricEligibility?: ExerciseMetricEligibility;
  /** Per-assignment segments preserving individual metadata and eligibility within this (logId, exerciseDefinitionId) */
  assignmentSegments?: ExerciseAssignmentSegment[];
  /** True when assignments sharing this definition ID in the same log had conflicting load/tracking metadata */
  hasConflictingAssignmentEligibility?: boolean;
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

export type AnalyticsTimeRange = '7d' | '30d' | '90d' | 'all';

export type RepBandKey = '1-5' | '6-10' | '11-15' | '16-20';

export const REP_BAND_KEYS: readonly RepBandKey[] = ['1-5', '6-10', '11-15', '16-20'] as const;

export const REP_BAND_LABELS: Record<RepBandKey, string> = {
  '1-5': '1–5 reps',
  '6-10': '6–10 reps',
  '11-15': '11–15 reps',
  '16-20': '16–20 reps'
};

export interface RepBandPRRecord {
  exerciseDefinitionId: string;
  exerciseName: string;
  repBand: RepBandKey;
  weight: number;
  reps: number;
  date: string;
  logId?: string;
  category: MuscleCategory;
}

export interface ExerciseRepBandPRSummary {
  exerciseDefinitionId: string;
  exerciseName: string;
  category: MuscleCategory;
  bands: Partial<Record<RepBandKey, RepBandPRRecord>>;
  latestDate: string;
}

export interface NonExternalProgressionPoint {
  date: string;
  displayDate: string;
  logId: string;
  loadMode: Exclude<ExerciseLoadMode, 'external'>;
  completedSetsCount: number;
  bestSetReps: number;
  totalReps: number;
  bestAddedLoad: number | null;
  repsAtBestAddedLoad: number;
  minAssistanceWeight: number | null;
  repsAtMinAssistance: number;
  detail: string;
}

export interface NonExternalExerciseProgressionSummary {
  exerciseDefinitionId: string;
  exerciseName: string;
  loadMode: Exclude<ExerciseLoadMode, 'external'>;
  category: MuscleCategory;
  points: NonExternalProgressionPoint[];
  latestDetail: string;
  progressDeltaLabel: string | null;
  improved: boolean | null;
}

export type VolumeComparisonStatus =
  | 'valid'
  | 'new_activity'
  | 'no_prior_tonnage'
  | 'no_tonnage_recorded'
  | 'not_applicable';

export interface PeriodMetricComparison {
  status: VolumeComparisonStatus;
  label: string;
  changePct: number | null;
  delta: number | null;
  currentValue: number;
  priorValue: number;
}

export interface PeriodRangeSummary {
  start: string;
  end: string;
  volume: number;
  completedSets: number;
  completedSessions: number;
  activeDays: number;
  volumeByCategory: Record<MuscleCategory, number>;
  setsByCategory: Record<MuscleCategory, number>;
  muscleBalance: MuscleBalanceResult;
}

export interface PeriodComparisonSummary {
  currentRange: DateRange;
  previousRange: DateRange;
  current: PeriodRangeSummary;
  previous: PeriodRangeSummary;
  volume: PeriodMetricComparison;
  completedSets: PeriodMetricComparison;
  completedSessions: PeriodMetricComparison;
  activeDays: PeriodMetricComparison;
  muscleWSE: PeriodMetricComparison;
}

export type WeeklyBucketStatus = 'complete' | 'partial' | 'future';

export interface WeeklyCategoryGroupItem {
  category: MuscleCategory | 'Other';
  label: string;
  volume: number;
  underlyingCategories: MuscleCategory[];
}

export interface WeeklyTrendBucket {
  weekStartDate: string;
  weekEndDate: string;
  label: string;
  status: WeeklyBucketStatus;
  volume: number;
  completedSets: number;
  completedSessions: number;
  activeDays: number;
  volumeByCategory: Record<MuscleCategory, number>;
  setsByCategory: Record<MuscleCategory, number>;
  categoryDistributionGroups: WeeklyCategoryGroupItem[];
  wseByMuscle: Record<MuscleGroup, number>;
  totalWSE: number;
  attributionCoverage: AttributionCoverageSummary;
  volumeWoWPct: number | null;
  volumeWoWDelta: number | null;
  setsWoWDelta: number | null;
  sessionsWoWDelta: number | null;
}

export interface WeeklyAnalyticsTrendsResult {
  timeRange: AnalyticsTimeRange;
  rangeStart: string | null;
  rangeEnd: string;
  weeks: WeeklyTrendBucket[];
  completeWeeksCount: number;
  partialWeeksCount: number;
}

export interface MovementPatternCountItem {
  pattern: MovementPatternCategory;
  label: string;
  sets: number;
  shareOfClassifiedPct: number | null;
}

export interface MovementPatternBalanceResult {
  patterns: MovementPatternCountItem[];
  setsByPattern: Record<MovementPatternCategory, number>;
  totalEligibleSets: number;
  classifiedSets: number;
  unclassifiedSets: number;
  coveragePercent: number | null;
  pushPullSummary: {
    pushSets: number;
    pullSets: number;
    available: boolean;
    note: string;
  };
  horizontalVerticalSummary: {
    horizontalSets: number;
    verticalSets: number;
    available: boolean;
    note: string;
  };
}

export interface WindowCadenceSummary {
  completedSessionsPerWeek: number;
  activeDaysPerWeek: number;
  avgGapDaysInWindow: number | null;
  priorCompletedSessions: number | null;
  frequencyDeltaSessions: number | null;
  frequencyComparisonStatus: VolumeComparisonStatus;
  distinctActiveDatesCount: number;
}

export interface Selectable1RMExercise {
  id: string;
  name: string;
  target: string;
  latestDate: string;
  pointsCount: number;
  isPriority: boolean;
}

/**
 * High-performance canonical index of fitness data.
 * Constructed in O(N log N + S + E log E + D log D) over session logs, sets, exercises, and distinct dates.
 *
 * Sets Accounting Semantics:
 * - `completedSetsByDate`: Total performed (done: true) set rows including warm-ups from verified completed sessions only.
 * - `completedWorkingSetsByDate`: Total performed non-warmup working sets from verified completed sessions only.
 * - `eligibleSetRowsByDate`: All logged set rows (both done: true and done: false) from verified non-future completed sessions.
 * - `plannedSetsByDate`: Total programmed or logged set rows on this date across all sessions (including incomplete sessions).
 */
export interface FitnessIndex {
  sortedLogsDescending: SessionLog[];
  sortedLogsAscending: SessionLog[];
  logsByDate: Map<string, SessionLog[]>;
  distinctDates: string[];
  volumeByDate: Record<string, number>;
  /** Total performed (done: true) set rows including warm-ups from verified completed sessions */
  completedSetsByDate: Record<string, number>;
  /** Total performed non-warmup working sets from verified completed sessions */
  completedWorkingSetsByDate: Record<string, number>;
  /** All logged set rows from verified non-future completed sessions (completion-rate denominator) */
  eligibleSetRowsByDate: Record<string, number>;
  /** Total verified non-future completed sessions per calendar date */
  completedSessionCountByDate: Record<string, number>;
  /** External tonnage grouped by exercise primary MuscleCategory per date */
  volumeByMuscleCategoryByDate: Record<string, Record<MuscleCategory, number>>;
  /** Done set counts grouped by exercise primary MuscleCategory per date */
  setsByMuscleCategoryByDate: Record<string, Record<MuscleCategory, number>>;
  /** Done set counts grouped by primary MovementPatternCategory per date */
  movementPatternSetsByDate: Record<string, Record<MovementPatternCategory, number>>;
  /** Total programmed/logged set rows on this date across all sessions (including incomplete) */
  plannedSetsByDate: Record<string, number>;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  logsByRoutine: Record<string, SessionLog[]>;
  logsByWorkout: Record<string, SessionLog[]>;
  sessionsByExercise: Record<string, ExerciseSessionHistoryEntry[]>;
  volumeByRoutine: Record<string, number>;
  volumeByWorkout: Record<string, number>;
  setsByRoutine: Record<string, number>;
  setsByWorkout: Record<string, number>;
  muscleFrequencyByDate: Record<string, Record<MuscleCategory, number>>;
  exerciseIndex: Map<string, ExerciseIndexEntry>;
  latestLoggedSessionByExercise: Map<string, ExerciseSessionHistoryEntry>;
  latestLoggedSessionByAssignment: Map<string, ExerciseSessionHistoryEntry>;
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
  repBandPRsMap: Map<string, Partial<Record<RepBandKey, RepBandPRRecord>>>;
  e1rmHistoryByExercise: Map<string, E1RMProgressionPoint[]>;
  nonExternalProgressionByExercise: Map<string, NonExternalProgressionPoint[]>;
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
  const todayStr = format(resolveLocalCalendarDate(referenceDate), 'yyyy-MM-dd');
  const datesSet = new Set<string>();
  for (let i = 0; i < logs.length; i++) {
    const l = logs[i];
    if (l && isValidCalendarDate(l.date) && l.date <= todayStr && isCompletedSession(l)) {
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

function createEmptyMuscleCategoryRecord(): Record<MuscleCategory, number> {
  const rec = {} as Record<MuscleCategory, number>;
  MUSCLE_CATEGORIES.forEach(cat => {
    rec[cat] = 0;
  });
  return rec;
}

const ALL_MOVEMENT_PATTERN_CATEGORIES: readonly MovementPatternCategory[] = [
  ...MOVEMENT_PATTERNS,
  'unclassified'
] as const;

function createEmptyMovementPatternRecord(): Record<MovementPatternCategory, number> {
  const rec = {} as Record<MovementPatternCategory, number>;
  ALL_MOVEMENT_PATTERN_CATEGORIES.forEach(p => {
    rec[p] = 0;
  });
  return rec;
}

export function getRepBandKey(reps: number): RepBandKey | null {
  if (!Number.isInteger(reps) || reps < 1 || reps > 20) return null;
  if (reps <= 5) return '1-5';
  if (reps <= 10) return '6-10';
  if (reps <= 15) return '11-15';
  return '16-20';
}

function buildResolvedMetaFromSnapshot(
  snapshot: ExerciseSnapshot,
  fallbackId: string
): ResolvedExerciseMeta {
  const defId = snapshot.exerciseDefinitionId || fallbackId;
  const hasValidLoad = isValidExerciseLoadMode(snapshot.loadMode);
  const hasValidTracking = isValidTrackingMode(snapshot.trackingMode);
  const isIncomplete = snapshot.metadataIncomplete === true || !hasValidLoad || !hasValidTracking;
  const loadMode: ExerciseLoadMode = hasValidLoad ? snapshot.loadMode : 'external';
  const movementPattern = isValidMovementPattern(snapshot.movementPattern) ? snapshot.movementPattern : undefined;
  const equipmentCategories = (Array.isArray(snapshot.equipment) ? snapshot.equipment : []).filter(
    (e): e is NonNullable<ResolvedExerciseMeta['equipmentCategories']>[number] => typeof e === 'string'
  );
  return {
    id: defId,
    name: snapshot.name || 'Archived Exercise',
    aliases: [],
    target: snapshot.target || '',
    category: mapTargetToCategory(snapshot.target || '', snapshot.primaryMuscles),
    primaryMuscles: Array.isArray(snapshot.primaryMuscles) ? [...snapshot.primaryMuscles] : [],
    secondaryMuscles: Array.isArray(snapshot.secondaryMuscles) ? [...snapshot.secondaryMuscles] : [],
    tags: [],
    equipment: formatEquipmentSummary(equipmentCategories, snapshot.customEquipment),
    equipmentCategories,
    ...(snapshot.customEquipment ? { customEquipment: snapshot.customEquipment } : {}),
    instructions: '',
    loadMode: hasValidLoad ? snapshot.loadMode : undefined,
    trackingMode: hasValidTracking ? snapshot.trackingMode : undefined,
    ...(movementPattern ? { movementPattern } : {}),
    resolvedLoadMode: loadMode,
    resolvedMovementPattern: movementPattern ?? 'unclassified',
    isUnknown: isIncomplete,
    ...(isIncomplete ? { metadataIncomplete: true } : {})
  };
}

/**
 * Builds the canonical FitnessIndex with O(N log N + S + E log E + D log D) sorting and traversal cost.
 * Enforces canonical date validation boundary: invalid calendar dates and future-dated logs never qualify
 * as completed or contribute to lifetime volume, PRs, streaks, or completion metrics.
 * Honors immutable ExerciseSnapshot & RoutineSnapshot records when present so historical analytics
 * remain accurate even if definitions or routines are later edited, archived, or deleted.
 */
export function buildFitnessIndex(
  logs: Record<string, SessionLog> | SessionLog[] | null | undefined,
  defsMap: Map<string, ExerciseDefinition> = new Map(),
  now: Date | string = new Date()
): FitnessIndex {
  const validNow = resolveLocalCalendarDate(now);
  const todayStr = format(validNow, 'yyyy-MM-dd');

  const rawLogs = Array.isArray(logs) ? logs : Object.values(logs || {});

  // Validated & sorted logs (strict YYYY-MM-DD round-trip validity, rejecting rollovers like 2026-02-31)
  const sortedLogsDescending = rawLogs.filter(l => {
    return Boolean(l && isValidCalendarDate(l.date));
  }).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.id || '').localeCompare(a.id || '');
  });

  const sortedLogsAscending = [...sortedLogsDescending].reverse();

  const logsByDate = new Map<string, SessionLog[]>();
  const latestLoggedSessionByExercise = new Map<string, ExerciseSessionHistoryEntry>();
  const latestLoggedSessionByAssignment = new Map<string, ExerciseSessionHistoryEntry>();
  const historyByExercise = new Map<string, ExerciseSessionHistoryEntry[]>();
  const completedSetsByExercise = new Map<string, { date: string; set: SetLog; logId: string }[]>();
  const volumeByExercise = new Map<string, number>();
  const exerciseCountsMap = new Map<string, { count: number; volume: number; name: string; category: MuscleCategory; resolvedMeta: ResolvedExerciseMeta }>();

  // Independent PR & progression maps
  const weightPRsMap = new Map<string, WeightPRRecord>();
  const e1RMPRsMap = new Map<string, E1RMPRRecord>();
  const repBandPRsMap = new Map<string, Partial<Record<RepBandKey, RepBandPRRecord>>>();
  const e1rmHistoryByExercise = new Map<string, E1RMProgressionPoint[]>();
  const nonExternalProgressionByExercise = new Map<string, NonExternalProgressionPoint[]>();
  const weeklyVolumeMap: Record<string, number> = {};

  // Canonical resolution map containing ALL exercise definitions plus any in logs
  const exerciseMetaById = new Map<string, ResolvedExerciseMeta>();
  defsMap.forEach((_, defId) => {
    exerciseMetaById.set(defId, resolveExercise(defId, defsMap));
  });

  // Additional indexed structures populated in single pass
  const volumeByDate: Record<string, number> = {};
  const completedSetsByDate: Record<string, number> = {};
  const completedWorkingSetsByDate: Record<string, number> = {};
  const eligibleSetRowsByDate: Record<string, number> = {};
  const completedSessionCountByDate: Record<string, number> = {};
  const volumeByMuscleCategoryByDate: Record<string, Record<MuscleCategory, number>> = {};
  const setsByMuscleCategoryByDate: Record<string, Record<MuscleCategory, number>> = {};
  const movementPatternSetsByDate: Record<string, Record<MovementPatternCategory, number>> = {};
  const plannedSetsByDate: Record<string, number> = {};
  const logsByRoutine: Record<string, SessionLog[]> = {};
  const sessionsByExercise: Record<string, ExerciseSessionHistoryEntry[]> = {};
  const volumeByRoutine: Record<string, number> = {};
  const setsByRoutine: Record<string, number> = {};
  const muscleFrequencyByDate: Record<string, Record<MuscleCategory, number>> = {};
  const maxWeightByExercise = new Map<string, number>();

  // Initialize muscle aggregations with all categories including Uncategorized
  const volumeByMuscle = createEmptyMuscleCategoryRecord();
  const setsByMuscle = createEmptyMuscleCategoryRecord();
  const muscleOccurrence: Record<MuscleCategory, Set<string>> = {} as any;

  MUSCLE_CATEGORIES.forEach(cat => {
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
  let totalLifetimeWorkingSets = 0;
  let totalLifetimeMinutes = 0;
  let measuredLifetimeCount = 0;
  let totalCompletedSessions = 0;
  let firstCompletedDate: string | null = null;
  let lastCompletedDate: string | null = null;
  const completedDatesSet = new Set<string>();

  // Single pass over ascending logs (chronological order)
  sortedLogsAscending.forEach(log => {
    let logSessionVol = 0;
    // Canonical boundary: invalid or future-dated logs cannot qualify as completed
    const isCompleted = isCompletedSession(log) && isValidCalendarDate(log.date) && log.date <= todayStr;
    let parsedCompletedDate: Date | null = null;
    let completedDisplayDate = '';

    if (isCompleted) {
      totalCompletedSessions++;
      completedSessionCountByDate[log.date] = (completedSessionCountByDate[log.date] || 0) + 1;
      if (!firstCompletedDate) firstCompletedDate = log.date;
      lastCompletedDate = log.date;
      completedDatesSet.add(log.date);
      const parsed = parseISO(log.date);
      if (isValid(parsed)) {
        parsedCompletedDate = parsed;
        completedDisplayDate = format(parsed, 'MMM dd');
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
        muscleFrequencyByDate[log.date] = createEmptyMuscleCategoryRecord();
      }

      if (isCompleted) {
        if (!volumeByMuscleCategoryByDate[log.date]) {
          volumeByMuscleCategoryByDate[log.date] = createEmptyMuscleCategoryRecord();
        }
        if (!setsByMuscleCategoryByDate[log.date]) {
          setsByMuscleCategoryByDate[log.date] = createEmptyMuscleCategoryRecord();
        }
        if (!movementPatternSetsByDate[log.date]) {
          movementPatternSetsByDate[log.date] = createEmptyMovementPatternRecord();
        }
        if (!muscleStimulusByDate[log.date]) {
          muscleStimulusByDate[log.date] = {} as any;
          ALL_MUSCLE_GROUPS.forEach(m => {
            muscleStimulusByDate[log.date][m] = 0;
          });
        }
        if (!muscleAttributionCoverageByDate[log.date]) {
          muscleAttributionCoverageByDate[log.date] = {
            curatedSets: 0,
            userStructuredSets: 0,
            inferredSets: 0,
            unclassifiedSets: 0,
            totalEligibleSets: 0
          };
        }
      }
    }

    // Index by routine (falling back to legacy workoutId if routineId missing)
    const routineKey = log.routineId || (log as { workoutId?: string }).workoutId;
    if (routineKey) {
      if (!logsByRoutine[routineKey]) {
        logsByRoutine[routineKey] = [];
      }
      logsByRoutine[routineKey].push(log);
    }

    // Process sets in a single pass, grouping multiple routineExercise assignments of the same definition within one log
    if (log.sets && typeof log.sets === 'object') {
      type PerExAccum = {
        normId: string;
        exMeta: ResolvedExerciseMeta;
        displayExName: string;
        category: MuscleCategory;
        // First assignment metadata/metrics kept flat to avoid allocating segments for ordinary single-assignment logs
        firstAssignmentKey: string;
        firstDisplayExName: string;
        firstCategory: MuscleCategory;
        firstLoadMode: ExerciseLoadMode | null;
        firstTrackingMode: ExerciseTrackingMode | null;
        firstHasValidMetadata: boolean;
        firstMetricSource: 'snapshot' | 'definition' | 'unknown';
        firstEligibility: ExerciseMetricEligibility;
        firstCompatKey: string;
        firstBestSetReps: number;
        firstTotalReps: number;
        firstBestAddedLoad: number | null;
        firstMinAssistanceWeight: number | null;
        hasConflict: boolean;
        doneSets: SetLog[];
        workingDoneSetsCount: number;
        loggedSets: SetLog[];
        segments: ExerciseAssignmentSegment[] | null;
        volume: number;
        maxW: number;
        maxEpley: number;
        maxSetDetail: string;
        bestSetReps: number;
        totalReps: number;
        bestAddedLoad: number | null;
        repsAtBestAddedLoad: number;
        minAssistanceWeight: number | null;
        repsAtMinAssistance: number;
      };
      const perExMap = new Map<string, PerExAccum>();
      const logSetEntries = Object.entries(log.sets);

      for (let entryIdx = 0; entryIdx < logSetEntries.length; entryIdx++) {
        const [assignmentKey, setList] = logSetEntries[entryIdx];
        if (!Array.isArray(setList)) continue;
        if (log.date) {
          plannedSetsByDate[log.date] = (plannedSetsByDate[log.date] || 0) + setList.length;
        }

        const snap: ExerciseSnapshot | undefined = log.exerciseSnapshots?.[assignmentKey];
        const performedDefId = snap?.exerciseDefinitionId || assignmentKey;

        let exMeta = exerciseMetaById.get(performedDefId);
        if (!exMeta) {
          const resolved = resolveExercise(performedDefId, defsMap);
          exMeta = resolved.isUnknown && snap?.name
            ? buildResolvedMetaFromSnapshot(snap, performedDefId)
            : resolved;
          exerciseMetaById.set(performedDefId, exMeta);
        }
        const normId = exMeta.id;
        if (!exerciseMetaById.has(normId)) {
          exerciseMetaById.set(normId, exMeta);
        }

        const rawDef = defsMap.get(normId);
        const snapCategory = snap
          ? mapTargetToCategory(snap.target || '', snap.primaryMuscles)
          : 'Uncategorized';
        const category = snapCategory !== 'Uncategorized' ? snapCategory : exMeta.category;
        const eligibility = resolveExerciseMetricEligibility({
          snapshot: snap,
          meta: exMeta,
          rawDef,
        });
        const loadMode = eligibility.loadMode;
        const movementPattern: MovementPatternCategory =
          snap && !snap.metadataIncomplete && isValidMovementPattern(snap.movementPattern)
            ? snap.movementPattern
            : exMeta.resolvedMovementPattern;
        const displayExName = snap?.name || exMeta.name;

        // Canonical Invariant: Only verified non-future completed sessions contribute to training analytics
        if (!isCompleted) continue;

        // Track eligibility compatibility strictly by (hasValidMetadata, loadMode, trackingMode).
        // Snapshot vs definition is provenance only — never a metric-eligibility conflict.
        const compatKey = `${eligibility.hasValidMetadata ? 1 : 0}:${loadMode ?? 'null'}:${eligibility.trackingMode ?? 'null'}`;

        // Guarantee exactly one accumulator per (logId, normId)
        let accum = perExMap.get(normId);
        const isFirstAssignment = !accum;
        if (!accum) {
          accum = {
            normId,
            exMeta,
            displayExName,
            category,
            firstAssignmentKey: assignmentKey,
            firstDisplayExName: displayExName,
            firstCategory: category,
            firstLoadMode: loadMode,
            firstTrackingMode: eligibility.trackingMode,
            firstHasValidMetadata: eligibility.hasValidMetadata,
            firstMetricSource: eligibility.source,
            firstEligibility: eligibility,
            firstCompatKey: compatKey,
            firstBestSetReps: 0,
            firstTotalReps: 0,
            firstBestAddedLoad: null,
            firstMinAssistanceWeight: null,
            hasConflict: false,
            doneSets: [],
            workingDoneSetsCount: 0,
            loggedSets: [],
            segments: null,
            volume: 0,
            maxW: 0,
            maxEpley: 0,
            maxSetDetail: '',
            bestSetReps: 0,
            totalReps: 0,
            bestAddedLoad: null,
            repsAtBestAddedLoad: 0,
            minAssistanceWeight: null,
            repsAtMinAssistance: 0
          };
          perExMap.set(normId, accum);
        } else {
          // Lazily materialize assignment segments once a second assignment shares this normalized ID
          if (!accum.segments) {
            accum.segments = [{
              assignmentId: accum.firstAssignmentKey,
              sets: accum.doneSets.slice(),
              loggedSets: accum.loggedSets.slice(),
              doneSetsCount: accum.doneSets.length,
              category: accum.firstCategory,
              exerciseName: accum.firstDisplayExName,
              loadMode: accum.firstLoadMode,
              trackingMode: accum.firstTrackingMode,
              hasValidMetadata: accum.firstHasValidMetadata,
              metricSource: accum.firstMetricSource,
              metricEligibility: accum.firstEligibility,
              volume: accum.firstEligibility.supportsExternalTonnage ? accum.volume : 0,
              maxW: accum.firstEligibility.supportsWeightPR ? accum.maxW : 0,
              maxE1RM: accum.firstEligibility.supportsE1RM ? accum.maxEpley : 0,
              bestSetReps: accum.firstBestSetReps,
              totalReps: accum.firstTotalReps,
              bestAddedLoad: accum.firstEligibility.supportsAddedLoad ? accum.firstBestAddedLoad : null,
              minAssistanceWeight: accum.firstEligibility.supportsAssistance ? accum.firstMinAssistanceWeight : null
            }];
          }
          if (compatKey !== accum.firstCompatKey) {
            accum.hasConflict = true;
          }
        }

        // Single pass over setList: extract logged/done sets, count rows, parse weight/reps once,
        // compute per-assignment/segment metrics, and update exercise accumulator & PR maps.
        const loggedSets: SetLog[] = [];
        const doneSets: SetLog[] = [];
        let completedSetRows = 0;
        let completedWorkingSets = 0;
        let assignVol = 0;
        let assignMaxW = 0;
        let assignMaxEpley = 0;
        let segBestSetReps = 0;
        let segTotalReps = 0;
        let segBestAddedLoad: number | null = null;
        let segMinAssistanceWeight: number | null = null;

        const supportsExternalTonnage = eligibility.supportsExternalTonnage && loadMode === 'external';
        const supportsWeightOrE1RMOrBand =
          eligibility.supportsWeightPR || eligibility.supportsE1RM || eligibility.supportsRepBandPR;
        const supportsValidRepTracking = eligibility.hasValidMetadata && eligibility.supportsRepTracking;
        const supportsAddedLoad = eligibility.supportsAddedLoad;
        const supportsAssistance = eligibility.supportsAssistance;
        const supportsWeightPR = eligibility.supportsWeightPR;
        const supportsE1RM = eligibility.supportsE1RM;
        const supportsRepBandPR = eligibility.supportsRepBandPR;

        let exCompletedSets = completedSetsByExercise.get(normId);
        let prevExMax = supportsWeightPR ? (maxWeightByExercise.get(normId) || 0) : 0;
        let existingWeightPR = supportsWeightPR ? weightPRsMap.get(normId) : undefined;
        let existingE1RMPR = supportsE1RM ? e1RMPRsMap.get(normId) : undefined;
        let exBands = supportsRepBandPR ? repBandPRsMap.get(normId) : undefined;

        for (let sIdx = 0; sIdx < setList.length; sIdx++) {
          const s = setList[sIdx];
          if (!s) continue;
          loggedSets.push(s);
          if (!s.done) continue;

          doneSets.push(s);
          completedSetRows++;
          if (s.setType === 'warmup') continue;

          completedWorkingSets++;
          const parsedW = parseStrictWeight(s.weight, 0.0001, 5000);
          const parsedR = parseStrictReps(s.reps, 1, 1000);
          const w = parsedW !== null ? parsedW : 0;
          const r = parsedR !== null ? parsedR : 0;

          if (supportsExternalTonnage && parsedW !== null && parsedR !== null) {
            const setVol = parsedW * parsedR;
            if (Number.isFinite(setVol)) {
              assignVol += setVol;
              accum.volume += setVol;
            }
          }

          if (supportsValidRepTracking) {
            segTotalReps += r;
            if (r > segBestSetReps) segBestSetReps = r;
            if (supportsAddedLoad && w > 0) {
              if (segBestAddedLoad === null || w > segBestAddedLoad) segBestAddedLoad = w;
            } else if (supportsAssistance && w > 0) {
              if (segMinAssistanceWeight === null || w < segMinAssistanceWeight) segMinAssistanceWeight = w;
            }
          }

          if (supportsWeightOrE1RMOrBand) {
            if (supportsWeightPR) {
              if (w > assignMaxW) assignMaxW = w;
              if (w > accum.maxW) accum.maxW = w;
              if (w > prevExMax) {
                prevExMax = w;
                maxWeightByExercise.set(normId, w);
              }
              if (w > 0 && (!existingWeightPR || w > existingWeightPR.weight || (w === existingWeightPR.weight && r > existingWeightPR.reps))) {
                existingWeightPR = {
                  exerciseDefinitionId: normId,
                  exerciseName: displayExName,
                  weight: w,
                  reps: r,
                  date: log.date,
                  logId: log.id,
                  category
                };
                weightPRsMap.set(normId, existingWeightPR);
              }
            }

            if (w > 0 && r > 0) {
              if (supportsE1RM) {
                const epley = calculateE1RM(w, r);
                if (epley > assignMaxEpley) assignMaxEpley = epley;
                if (epley > accum.maxEpley) {
                  accum.maxEpley = epley;
                  accum.maxSetDetail = `${w}kg × ${r} reps`;
                }
                if (!existingE1RMPR || epley > existingE1RMPR.maxEpley) {
                  existingE1RMPR = {
                    exerciseDefinitionId: normId,
                    exerciseName: displayExName,
                    maxEpley: epley,
                    weight: w,
                    reps: r,
                    date: log.date,
                    logId: log.id,
                    setDetail: `${w}kg × ${r} reps`,
                    category
                  };
                  e1RMPRsMap.set(normId, existingE1RMPR);
                }
              }

              // Rep-band personal records (1-5, 6-10, 11-15, 16-20; reps > 20 excluded)
              if (supportsRepBandPR) {
                const band = getRepBandKey(r);
                if (band) {
                  if (!exBands) {
                    exBands = {};
                    repBandPRsMap.set(normId, exBands);
                  }
                  const prevBand = exBands[band];
                  if (
                    !prevBand ||
                    w > prevBand.weight ||
                    (w === prevBand.weight && r >= prevBand.reps)
                  ) {
                    exBands[band] = {
                      exerciseDefinitionId: normId,
                      exerciseName: displayExName,
                      repBand: band,
                      weight: w,
                      reps: r,
                      date: log.date,
                      logId: log.id,
                      category
                    };
                  }
                }
              }
            }
          } else if (supportsValidRepTracking) {
            // Non-external bodyweight / added_load / assistance rep tracking (never duration/distance/unknown)
            accum.totalReps += r;
            if (r > accum.bestSetReps) {
              accum.bestSetReps = r;
            }
            if (supportsAddedLoad && w > 0) {
              if (
                accum.bestAddedLoad === null ||
                w > accum.bestAddedLoad ||
                (w === accum.bestAddedLoad && r > accum.repsAtBestAddedLoad)
              ) {
                accum.bestAddedLoad = w;
                accum.repsAtBestAddedLoad = r;
              }
            } else if (supportsAssistance && w > 0) {
              if (
                accum.minAssistanceWeight === null ||
                w < accum.minAssistanceWeight ||
                (w === accum.minAssistanceWeight && r > accum.repsAtMinAssistance)
              ) {
                accum.minAssistanceWeight = w;
                accum.repsAtMinAssistance = r;
              }
            }
          }

          if (!exCompletedSets) {
            exCompletedSets = [];
            completedSetsByExercise.set(normId, exCompletedSets);
          }
          exCompletedSets.push({ date: log.date, set: s, logId: log.id });
        }

        // Eligible set rows denominator includes all logged rows (done: true and done: false) within verified completed sessions
        eligibleSetRowsByDate[log.date] = (eligibleSetRowsByDate[log.date] || 0) + loggedSets.length;

        // Record latest session keyed by assignmentId (routineExerciseId) for session prefill fidelity
        latestLoggedSessionByAssignment.set(assignmentKey, {
          date: log.date,
          sets: doneSets,
          loggedSets,
          logId: log.id,
          maxW: assignMaxW,
          maxE1RM: assignMaxEpley,
          volume: assignVol,
          doneSetsCount: completedSetRows,
          category,
          exerciseName: displayExName,
          loadMode,
          trackingMode: eligibility.trackingMode,
          hasValidMetadata: eligibility.hasValidMetadata,
          metricSource: eligibility.source,
          metricEligibility: eligibility
        });

        if (isFirstAssignment) {
          accum.loggedSets = loggedSets;
          accum.doneSets = doneSets;
          accum.workingDoneSetsCount = completedWorkingSets;
          accum.firstBestSetReps = segBestSetReps;
          accum.firstTotalReps = segTotalReps;
          accum.firstBestAddedLoad = segBestAddedLoad;
          accum.firstMinAssistanceWeight = segMinAssistanceWeight;
        } else {
          for (let i = 0; i < loggedSets.length; i++) {
            accum.loggedSets.push(loggedSets[i]);
          }
          for (let i = 0; i < doneSets.length; i++) {
            accum.doneSets.push(doneSets[i]);
          }
          accum.workingDoneSetsCount += completedWorkingSets;
          accum.segments!.push({
            assignmentId: assignmentKey,
            sets: doneSets,
            loggedSets,
            doneSetsCount: completedSetRows,
            category,
            exerciseName: displayExName,
            loadMode,
            trackingMode: eligibility.trackingMode,
            hasValidMetadata: eligibility.hasValidMetadata,
            metricSource: eligibility.source,
            metricEligibility: eligibility,
            volume: eligibility.supportsExternalTonnage ? assignVol : 0,
            maxW: supportsWeightPR ? assignMaxW : 0,
            maxE1RM: supportsE1RM ? assignMaxEpley : 0,
            bestSetReps: segBestSetReps,
            totalReps: segTotalReps,
            bestAddedLoad: supportsAddedLoad ? segBestAddedLoad : null,
            minAssistanceWeight: supportsAssistance ? segMinAssistanceWeight : null
          });
        }

        if (completedSetRows === 0) {
          continue;
        }

        // Resolve muscle profile strictly from immutable snapshot when present, otherwise cached definition lookup
        let muscleProfile: ExerciseMuscleProfile | undefined;
        if (snap) {
          muscleProfile = resolveSnapshotMuscleProfile(snap, rawDef);
        } else {
          muscleProfile = muscleProfileByExId.get(normId);
          if (!muscleProfile) {
            const fallbackDef = rawDef || { id: normId, name: exMeta.name, target: exMeta.target };
            muscleProfile = resolveExerciseMuscleProfile(fallbackDef);
            muscleProfileByExId.set(normId, muscleProfile);
          }
        }

        // Attribution coverage & stimulus accounting strictly over non-warmup working sets
        if (completedWorkingSets > 0) {
          const dateCoverage = muscleAttributionCoverageByDate[log.date];
          if (dateCoverage) {
            dateCoverage.totalEligibleSets += completedWorkingSets;
            if (muscleProfile.source === 'curated') {
              dateCoverage.curatedSets += completedWorkingSets;
            } else if (muscleProfile.source === 'user_structured') {
              dateCoverage.userStructuredSets += completedWorkingSets;
            } else if (muscleProfile.source === 'inferred') {
              dateCoverage.inferredSets += completedWorkingSets;
            } else {
              dateCoverage.unclassifiedSets += completedWorkingSets;
            }
          }

          const dayStimulus = muscleStimulusByDate[log.date];
          if (dayStimulus && muscleProfile.involvements.length > 0) {
            for (let mIdx = 0; mIdx < muscleProfile.involvements.length; mIdx++) {
              const inv = muscleProfile.involvements[mIdx];
              const wse = getRoleWeight(inv.role);
              dayStimulus[inv.muscle] = (dayStimulus[inv.muscle] || 0) + wse * completedWorkingSets;
              lifetimeLastTrainedDateByMuscle[inv.muscle] = log.date;
            }
          }

          setsByMuscleCategoryByDate[log.date][category] =
            (setsByMuscleCategoryByDate[log.date][category] || 0) + completedWorkingSets;
          movementPatternSetsByDate[log.date][movementPattern] =
            (movementPatternSetsByDate[log.date][movementPattern] || 0) + completedWorkingSets;
          setsByMuscle[category] = (setsByMuscle[category] || 0) + completedWorkingSets;
        }

        totalLifetimeSets += completedSetRows;
        totalLifetimeWorkingSets += completedWorkingSets;
        completedSetsByDate[log.date] = (completedSetsByDate[log.date] || 0) + completedSetRows;
        completedWorkingSetsByDate[log.date] = (completedWorkingSetsByDate[log.date] || 0) + completedWorkingSets;

        if (routineKey) {
          setsByRoutine[routineKey] = (setsByRoutine[routineKey] || 0) + completedSetRows;
        }
      }

      // Finalize exactly one ExerciseSessionHistoryEntry per (log, normId)
      const recordedMuscleFreqForLog = new Set<MuscleCategory>();
      const setLatestLoggedSessionDeterministically = (normId: string, candidate: ExerciseSessionHistoryEntry) => {
        const existing = latestLoggedSessionByExercise.get(normId);
        if (!existing) {
          latestLoggedSessionByExercise.set(normId, candidate);
          return;
        }
        if (candidate.date > existing.date || (candidate.date === existing.date && candidate.logId.localeCompare(existing.logId) >= 0)) {
          latestLoggedSessionByExercise.set(normId, candidate);
        }
      };

      perExMap.forEach((accum) => {
        const {
          normId,
          exMeta,
          displayExName,
          category,
          doneSets,
          loggedSets,
          segments,
          hasConflict
        } = accum;

        let supportsExternalTonnage = false;
        let supportsWeightPR = false;
        let supportsE1RM = false;
        let supportsRepBandPR = false;
        let supportsRepTracking = false;
        let supportsAddedLoad = false;
        let supportsAssistance = false;
        let resolvedLoadMode: ExerciseLoadMode | null;
        let resolvedTrackingMode: ExerciseTrackingMode | null;
        let resolvedHasValidMetadata: boolean;
        let resolvedMetricSource: 'snapshot' | 'definition' | 'unknown';
        let aggregateEligibility: ExerciseMetricEligibility;
        let repLoadMode: 'bodyweight' | 'added_load' | 'assistance' | null = null;

        if (!segments) {
          // Fast path: ordinary single-assignment exercise session (zero segment array/object allocations)
          const firstElig = accum.firstEligibility;
          if (doneSets.length > 0) {
            supportsExternalTonnage = firstElig.supportsExternalTonnage;
            supportsWeightPR = firstElig.supportsWeightPR;
            supportsE1RM = firstElig.supportsE1RM;
            supportsRepBandPR = firstElig.supportsRepBandPR;
            supportsRepTracking = firstElig.supportsRepTracking;
            supportsAddedLoad = firstElig.supportsAddedLoad;
            supportsAssistance = firstElig.supportsAssistance;
            if (
              accum.firstHasValidMetadata &&
              firstElig.supportsRepTracking &&
              (accum.firstLoadMode === 'bodyweight' ||
                accum.firstLoadMode === 'added_load' ||
                accum.firstLoadMode === 'assistance')
            ) {
              repLoadMode = accum.firstLoadMode;
            }
          }
          resolvedLoadMode = accum.firstLoadMode;
          resolvedTrackingMode = accum.firstTrackingMode;
          resolvedHasValidMetadata = accum.firstHasValidMetadata;
          resolvedMetricSource = !resolvedHasValidMetadata ? 'unknown' : accum.firstMetricSource;
          aggregateEligibility = firstElig;
        } else {
          // Single pass over materialized multi-assignment segments
          let firstDoneSeg: ExerciseAssignmentSegment | null = null;
          let hasAnyValidDone = false;
          let hasSnapshotDone = false;
          let hasDefinitionDone = false;
          let hasAnyValidAll = false;
          let hasSnapshotAll = false;
          let hasDefinitionAll = false;

          for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            if (seg.hasValidMetadata) hasAnyValidAll = true;
            if (seg.metricSource === 'snapshot') hasSnapshotAll = true;
            else if (seg.metricSource === 'definition') hasDefinitionAll = true;

            if (seg.doneSetsCount > 0) {
              if (!firstDoneSeg) firstDoneSeg = seg;
              const segElig = seg.metricEligibility;
              if (segElig.supportsExternalTonnage) supportsExternalTonnage = true;
              if (segElig.supportsWeightPR) supportsWeightPR = true;
              if (segElig.supportsE1RM) supportsE1RM = true;
              if (segElig.supportsRepBandPR) supportsRepBandPR = true;
              if (segElig.supportsRepTracking) supportsRepTracking = true;
              if (segElig.supportsAddedLoad) supportsAddedLoad = true;
              if (segElig.supportsAssistance) supportsAssistance = true;
              if (seg.hasValidMetadata) hasAnyValidDone = true;
              if (seg.metricSource === 'snapshot') hasSnapshotDone = true;
              else if (seg.metricSource === 'definition') hasDefinitionDone = true;
              if (
                repLoadMode === null &&
                seg.hasValidMetadata &&
                segElig.supportsRepTracking &&
                (seg.loadMode === 'bodyweight' ||
                  seg.loadMode === 'added_load' ||
                  seg.loadMode === 'assistance')
              ) {
                repLoadMode = seg.loadMode;
              }
            }
          }

          const firstActiveSeg = firstDoneSeg ?? segments[0];
          const hasAnyValidActive = firstDoneSeg ? hasAnyValidDone : hasAnyValidAll;
          const hasSnapshotActive = firstDoneSeg ? hasSnapshotDone : hasSnapshotAll;
          const hasDefinitionActive = firstDoneSeg ? hasDefinitionDone : hasDefinitionAll;

          resolvedLoadMode = hasConflict ? null : firstActiveSeg.loadMode;
          resolvedTrackingMode = hasConflict ? null : firstActiveSeg.trackingMode;
          resolvedHasValidMetadata = hasConflict ? hasAnyValidActive : firstActiveSeg.hasValidMetadata;
          resolvedMetricSource = !resolvedHasValidMetadata
            ? 'unknown'
            : hasSnapshotActive
              ? 'snapshot'
              : hasDefinitionActive
                ? 'definition'
                : 'unknown';

          aggregateEligibility = hasConflict
            ? {
                isKnown: resolvedHasValidMetadata,
                hasValidMetadata: resolvedHasValidMetadata,
                loadMode: null,
                trackingMode: null,
                source: resolvedMetricSource,
                supportsExternalTonnage,
                supportsWeightPR,
                supportsE1RM,
                supportsRepBandPR,
                supportsRepTracking,
                supportsAddedLoad,
                supportsAssistance
              }
            : firstActiveSeg.metricEligibility;
        }

        if (doneSets.length === 0) {
          setLatestLoggedSessionDeterministically(normId, {
            date: log.date,
            sets: [],
            loggedSets,
            logId: log.id,
            maxW: 0,
            maxE1RM: 0,
            volume: 0,
            doneSetsCount: 0,
            category,
            exerciseName: displayExName,
            loadMode: resolvedLoadMode,
            trackingMode: resolvedTrackingMode,
            hasValidMetadata: resolvedHasValidMetadata,
            metricSource: resolvedMetricSource,
            metricEligibility: aggregateEligibility,
            ...(segments ? { assignmentSegments: segments } : {}),
            ...(hasConflict ? { hasConflictingAssignmentEligibility: true } : {})
          });
          return;
        }

        const exSessionVol = accum.volume;
        logSessionVol += exSessionVol;

        volumeByMuscle[category] = (volumeByMuscle[category] || 0) + exSessionVol;
        if (exSessionVol > 0) {
          volumeByMuscleCategoryByDate[log.date][category] =
            (volumeByMuscleCategoryByDate[log.date][category] || 0) + exSessionVol;
        }
        muscleOccurrence[category].add(log.id);
        if (muscleFrequencyByDate[log.date] && !recordedMuscleFreqForLog.has(category)) {
          recordedMuscleFreqForLog.add(category);
          muscleFrequencyByDate[log.date][category] = (muscleFrequencyByDate[log.date][category] || 0) + 1;
        }

        volumeByExercise.set(normId, (volumeByExercise.get(normId) || 0) + exSessionVol);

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
          maxW: supportsWeightPR ? accum.maxW : 0,
          maxE1RM: supportsE1RM ? accum.maxEpley : 0,
          volume: supportsExternalTonnage ? exSessionVol : 0,
          doneSetsCount: doneSets.length,
          category,
          exerciseName: displayExName,
          loadMode: resolvedLoadMode,
          trackingMode: resolvedTrackingMode,
          hasValidMetadata: resolvedHasValidMetadata,
          metricSource: resolvedMetricSource,
          metricEligibility: aggregateEligibility,
          ...(segments ? { assignmentSegments: segments } : {}),
          ...(hasConflict ? { hasConflictingAssignmentEligibility: true } : {})
        };

        setLatestLoggedSessionDeterministically(normId, sessionHistoryItem);

        if (!historyByExercise.has(normId)) {
          historyByExercise.set(normId, []);
        }
        historyByExercise.get(normId)!.push(sessionHistoryItem);

        if (!sessionsByExercise[normId]) {
          sessionsByExercise[normId] = [];
        }
        sessionsByExercise[normId].push(sessionHistoryItem);

        if (supportsE1RM && accum.maxEpley > 0) {
          if (!e1rmHistoryByExercise.has(normId)) {
            e1rmHistoryByExercise.set(normId, []);
          }
          e1rmHistoryByExercise.get(normId)!.push({
            date: log.date,
            displayDate: completedDisplayDate,
            epley1RM: accum.maxEpley,
            setDetail: accum.maxSetDetail
          });
        } else if (
          supportsRepTracking &&
          !supportsE1RM &&
          (accum.bestSetReps > 0 || accum.bestAddedLoad !== null || accum.minAssistanceWeight !== null) &&
          repLoadMode
        ) {
          if (!nonExternalProgressionByExercise.has(normId)) {
            nonExternalProgressionByExercise.set(normId, []);
          }
          let detail = `${accum.bestSetReps} reps best · ${accum.totalReps} total`;
          if (supportsAddedLoad && accum.bestAddedLoad !== null) {
            detail = accum.repsAtBestAddedLoad > 0
              ? `+${accum.bestAddedLoad}kg × ${accum.repsAtBestAddedLoad} reps`
              : `+${accum.bestAddedLoad}kg`;
          } else if (supportsAssistance && accum.minAssistanceWeight !== null) {
            detail = accum.repsAtMinAssistance > 0
              ? `${accum.minAssistanceWeight}kg assist × ${accum.repsAtMinAssistance} reps`
              : `${accum.minAssistanceWeight}kg assist`;
          }
          nonExternalProgressionByExercise.get(normId)!.push({
            date: log.date,
            displayDate: completedDisplayDate,
            logId: log.id,
            loadMode: repLoadMode,
            completedSetsCount: accum.workingDoneSetsCount > 0 ? accum.workingDoneSetsCount : doneSets.length,
            bestSetReps: accum.bestSetReps,
            totalReps: accum.totalReps,
            bestAddedLoad: accum.bestAddedLoad,
            repsAtBestAddedLoad: accum.repsAtBestAddedLoad,
            minAssistanceWeight: accum.minAssistanceWeight,
            repsAtMinAssistance: accum.repsAtMinAssistance,
            detail
          });
        }
      });
    }

    // Accumulate total lifetime volume and date/routine/week aggregations only for completed sessions
    if (isCompleted) {
      totalLifetimeVolume += logSessionVol;

      if (log.date && logSessionVol > 0) {
        volumeByDate[log.date] = (volumeByDate[log.date] || 0) + logSessionVol;

        if (parsedCompletedDate) {
          try {
            const weekStr = format(startOfWeek(parsedCompletedDate, { weekStartsOn: 1 }), 'MMM dd, yyyy');
            weeklyVolumeMap[weekStr] = (weeklyVolumeMap[weekStr] || 0) + logSessionVol;
          } catch (_) {}
        }
      }

      if (routineKey) {
        volumeByRoutine[routineKey] = (volumeByRoutine[routineKey] || 0) + logSessionVol;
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
  const frequencyByMuscle = createEmptyMuscleCategoryRecord();
  MUSCLE_CATEGORIES.forEach(cat => {
    frequencyByMuscle[cat] = muscleOccurrence[cat]?.size || 0;
  });

  const distinctDates = Array.from(logsByDate.keys());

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
    totalWorkingSets: totalLifetimeWorkingSets,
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
    completedWorkingSetsByDate,
    eligibleSetRowsByDate,
    completedSessionCountByDate,
    volumeByMuscleCategoryByDate,
    setsByMuscleCategoryByDate,
    movementPatternSetsByDate,
    plannedSetsByDate,
    exerciseMetaById,
    logsByRoutine,
    logsByWorkout: logsByRoutine,
    sessionsByExercise,
    volumeByRoutine,
    volumeByWorkout: volumeByRoutine,
    setsByRoutine,
    setsByWorkout: setsByRoutine,
    muscleFrequencyByDate,
    exerciseIndex,
    latestLoggedSessionByExercise,
    latestLoggedSessionByAssignment,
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
    repBandPRsMap,
    e1rmHistoryByExercise,
    nonExternalProgressionByExercise,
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
  const rangeMuscleFrequency: Record<MuscleCategory, Set<string>> = {} as any;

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



