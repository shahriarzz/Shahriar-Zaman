import type { MuscleCategory } from '../utils/exerciseResolver';

export type HistoryViewMode = 'sessions' | 'exercises';
export type HistoryChartRange = '30d' | '90d' | 'all';
export type HistoryExerciseMetric =
  | 'e1rm'
  | 'maxWeight'
  | 'sessionVolume'
  | 'bestSetReps'
  | 'totalReps'
  | 'maxAddedLoad';
export type HistoryFrequencyFilter = 'all' | '4plus' | '1to3' | '0';
export type HistoryExerciseSort = 'recent' | 'frequent' | 'az';

export interface HistoryNavigationTarget {
  date?: string;
  logId?: string;
  exerciseDefinitionId?: string;
  searchQuery?: string;
  view?: HistoryViewMode;
}

export type AnalyticsFocusSection = 'consistency' | 'frequency' | 'strength';

export interface HistoryTabState {
  search: string;
  expandedDate: string | null;
  selectedExKey: string | null;
  activeMonthTab: string | null;
  activeView?: HistoryViewMode;
  exerciseSearch?: string;
  showMonthlyReports?: boolean;
  showAllSessions?: boolean;
  selectedExerciseId?: string | null;
  chartRange?: HistoryChartRange;
  chartMetric?: HistoryExerciseMetric | null;
  muscleFilter?: string;
  workoutTypeFilter?: string;
  frequencyFilter?: HistoryFrequencyFilter;
  exerciseSort?: HistoryExerciseSort;
}

export type WeeklyTrendMetric = 'volume' | 'category' | 'sets' | 'sessions';

export interface WeeklySetTargetRange {
  min: number;
  max: number;
}

export interface AnalyticsTabState {
  timeRange: '7d' | '30d' | '90d' | 'all';
  muscleMetric: 'volume' | 'sets' | 'frequency';
  selected1RMExerciseId: string | null;
  currentHeatmapMonth: Date;
  weeklySetTargets?: Partial<Record<MuscleCategory, WeeklySetTargetRange>>;
  weeklyTrendMetric?: WeeklyTrendMetric;
}

export interface SavedTabState {
  history: HistoryTabState;
  analytics: AnalyticsTabState;
}

export const DEFAULT_HISTORY_TAB_STATE: HistoryTabState = {
  search: '',
  expandedDate: null,
  selectedExKey: null,
  activeMonthTab: null,
  activeView: 'sessions',
  exerciseSearch: '',
  showMonthlyReports: false,
  showAllSessions: false,
  selectedExerciseId: null,
  chartRange: '90d',
  chartMetric: null,
  muscleFilter: 'all',
  workoutTypeFilter: 'all',
  frequencyFilter: 'all',
  exerciseSort: 'recent',
};

export const DEFAULT_ANALYTICS_TAB_STATE: AnalyticsTabState = {
  timeRange: '30d',
  muscleMetric: 'volume',
  selected1RMExerciseId: null,
  currentHeatmapMonth: new Date()
};

