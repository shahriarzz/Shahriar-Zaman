import {
  SessionLog,
  SetLog,
  ExerciseLoadMode,
  ExerciseTrackingMode,
  Routine,
  TrainingProgram,
} from '../../types/fitness';
import { DateRange, SparklineData } from '../fitnessCalculations';
import type { ProgramScheduleResolver } from '../programSchedule';
import {
  MuscleCategory,
  MovementPatternCategory,
  ResolvedExerciseMeta,
  ExerciseMetricEligibility,
} from '../exerciseResolver';
import {
  MuscleGroup,
  AttributionCoverageCounts,
  AttributionCoverageSummary,
  MuscleBalanceResult,
} from '../muscleIntelligence';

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

export interface TimeRangeAnalyticsProgramOptions {
  activeProgram?: TrainingProgram | null;
  scheduleResolver?: ProgramScheduleResolver;
  routines?: Map<string, Routine> | readonly Routine[] | null;
}
