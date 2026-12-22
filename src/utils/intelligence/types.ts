import { LegacyWorkout, Routine, TrainingProgram } from '../../types/fitness';
import type { FitnessIndex } from '../fitnessDerivedSelectors';
import { MuscleGroup } from '../muscleIntelligence';
import { CycleScheduleResolver } from '../fitnessCalculations';
import { ProgramScheduleResolver } from '../programSchedule';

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

export interface CalculateStreakOptions {
  index: FitnessIndex;
  coreWorkoutByCycleDayMap?: Map<number, Routine | LegacyWorkout>;
  cycleStart?: string | null;
  now?: Date | string;
  scheduleResolver?: ProgramScheduleResolver | CycleScheduleResolver;
  activeProgram?: TrainingProgram | null;
  routines?: Map<string, Routine> | readonly Routine[] | null;
}

export interface CalculateFrequencyOptions {
  index: FitnessIndex;
  now?: Date | string;
  windowDays?: number; // default 28 days
}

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

export interface CalculateStrengthTrendOptions {
  index: FitnessIndex;
  currentRange: DateRange;
  comparisonRange: DateRange;
}

export interface CalculatePerformanceScoreOptions {
  adherence: AdherenceInsight;
  strengthTrend?: StrengthTrendInsight;
  index: FitnessIndex;
  now?: Date | string;
  evaluationWindow?: PerformanceEvaluationWindow;
}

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

export interface UnifiedPerformanceInsight {
  id: string;
  priority: number;
  title?: string;
  summary: string;
  metaLine?: string;
  badgeLabel?: string;
  badgeColor: 'emerald' | 'amber' | 'red' | 'zinc';
}
