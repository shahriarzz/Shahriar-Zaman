import React, { createContext, useMemo, useCallback } from 'react';
import { format, subDays } from 'date-fns';
import { useFitness } from './FitnessContext';
import {
  ExerciseDefinition,
  LegacyWorkout,
  Routine,
  SessionLog,
  TrainingProgram
} from '../types/fitness';
import {
  buildFitnessIndex,
  selectWeightSummary,
  selectMuscleDistribution,
  FitnessIndex,
  ExerciseIndexEntry,
  WeightPRRecord,
  E1RMPRRecord,
  MuscleDistributionStats,
  ExerciseFrequencyStat,
  LifetimeStats,
  WeightSummaryData,
  ExerciseSessionHistoryEntry
} from '../utils/fitnessDerivedSelectors';
import {
  createExerciseDefinitionMap,
  EMPTY_RESOLVED_EXERCISE,
  getPriorityExercises,
  ResolvedExerciseMeta
} from '../utils/exerciseResolver';
import {
  buildProgramScheduleResolver,
  NextScheduledSession,
  ProgramScheduleResolver,
  ScheduledDayState
} from '../utils/programSchedule';
import {
  calculateTrainingStreak,
  calculateTrainingFrequency,
  calculateAdherence,
  calculateStrengthTrend,
  calculatePerformanceScore,
  calculatePREvents,
  selectVolumeForRange,
  StreakInsight,
  TrainingFrequencyInsight,
  AdherenceInsight,
  StrengthTrendInsight,
  PerformanceScoreInsight,
  PREvent,
  DateRange
} from '../utils/trainingIntelligence';

export interface FitnessDerivedData {
  index: FitnessIndex;
  defsMap: Map<string, ExerciseDefinition>;
  routines: Routine[];
  routineMap: Map<string, Routine>;
  workoutMap: Map<string, Routine | LegacyWorkout>;
  activeProgram: TrainingProgram | null;
  programScheduleResolver: ProgramScheduleResolver;
  todayDayState: ScheduledDayState | null;
  todayRoutine: Routine | undefined;
  nextScheduledSession: NextScheduledSession | null;
  coreWorkoutByCycleDayMap: Map<number, Routine | LegacyWorkout>;
  priorityExercises: ResolvedExerciseMeta[];
  exerciseIndex: Map<string, ExerciseIndexEntry>;
  sortedLogs: SessionLog[];
  totalVolume: number;
  totalSets: number;
  sessionCount: number;
  streak: number;
  longestStreak: number;
  trainingStreak: StreakInsight;
  trainingFrequency: TrainingFrequencyInsight;
  strengthTrend: StrengthTrendInsight;
  adherenceInsight: AdherenceInsight;
  performanceScore: PerformanceScoreInsight;
  weightPRs: WeightPRRecord[];
  e1RMPRs: E1RMPRRecord[];
  prEvents: PREvent[];
  muscleDistribution: MuscleDistributionStats;
  exerciseFrequency: ExerciseFrequencyStat[];
  lifetimeStats: LifetimeStats;
  weightSummary: WeightSummaryData;
  nextCycleDay: number;
  getCycleDayForDate: (targetDate: Date | string) => number;
  resolveExerciseMeta: (exerciseDefinitionId: string) => ResolvedExerciseMeta;
  getHistoryForExercise: (exerciseDefinitionId: string) => ExerciseSessionHistoryEntry[];
  getLatestForExercise: (exerciseDefinitionId: string) => ExerciseSessionHistoryEntry | null;
  getLatestForAssignment: (assignmentId: string) => ExerciseSessionHistoryEntry | null;
  getWeightPRForExercise: (exerciseDefinitionId: string) => WeightPRRecord | null;
  getE1RMPRForExercise: (exerciseDefinitionId: string) => E1RMPRRecord | null;
  getStrengthTrendForRange: (currentRange: DateRange, comparisonRange: DateRange) => StrengthTrendInsight;
  getVolumeForRange: (startDate: Date | string, endDate: Date | string) => number;
  currentDate: Date;
  todayStr: string;
}

export const FitnessDerivedContext = createContext<FitnessDerivedData | null>(null);

export const FitnessDerivedProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { logs, routines, activeProgram, exerciseDefinitions, appState } = useFitness();

  // 1. Reactive Calendar Date Tracking (midnight and visibility updates)
  const [currentDate, setCurrentDate] = React.useState<Date>(() => new Date());

  React.useEffect(() => {
    const checkDayChange = () => {
      const latest = new Date();
      setCurrentDate(prev => {
        if (format(latest, 'yyyy-MM-dd') !== format(prev, 'yyyy-MM-dd')) {
          return latest;
        }
        return prev;
      });
    };

    const onVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        checkDayChange();
      }
    };
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', onVisibilityOrFocus);
    }

    let timerId: NodeJS.Timeout | null = null;
    const scheduleNextMidnight = () => {
      const current = new Date();
      const nextMidnight = new Date(current.getFullYear(), current.getMonth(), current.getDate() + 1, 0, 0, 1);
      const msUntilMidnight = Math.max(1000, nextMidnight.getTime() - current.getTime());

      timerId = setTimeout(() => {
        checkDayChange();
        scheduleNextMidnight();
      }, msUntilMidnight);
    };

    scheduleNextMidnight();

    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityOrFocus);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', onVisibilityOrFocus);
      }
      if (timerId) clearTimeout(timerId);
    };
  }, []);

  const todayStr = useMemo(() => format(currentDate, 'yyyy-MM-dd'), [currentDate]);

  // 2. Canonical Definition Map
  const defsMap = useMemo(() => {
    return createExerciseDefinitionMap(exerciseDefinitions);
  }, [exerciseDefinitions]);

  // 3. Routine Lookup Map
  const routineMap = useMemo(() => {
    const map = new Map<string, Routine>();
    (routines || []).forEach(r => {
      if (r && r.id) map.set(r.id, r);
    });
    return map;
  }, [routines]);

  // 4. Rotation Cycle Day Bridge Map (derived strictly from active rotation program if any)
  const coreWorkoutByCycleDayMap = useMemo(() => {
    const map = new Map<number, Routine | LegacyWorkout>();
    if (activeProgram && activeProgram.schedule.mode === 'rotation') {
      activeProgram.schedule.slots.forEach(slot => {
        if (slot.routineId) {
          const r = routineMap.get(slot.routineId);
          if (r && r.status !== 'archived') {
            map.set(slot.position, r);
          }
        }
      });
    }
    return map;
  }, [activeProgram, routineMap]);

  // 5. Priority & Compound Exercises for Strength Progression
  const priorityExercises = useMemo(() => {
    return getPriorityExercises(exerciseDefinitions || [], routines || [], defsMap);
  }, [exerciseDefinitions, routines, defsMap]);

  // 6. Canonical FitnessIndex
  const index = useMemo(() => {
    return buildFitnessIndex(logs, defsMap, currentDate);
  }, [logs, defsMap, todayStr]);

  // 7. Body Weight Biometrics summary
  const weightSummary = useMemo(() => {
    return selectWeightSummary(appState?.weightLog, currentDate);
  }, [appState?.weightLog, currentDate]);

  // 8. Muscle Distribution summary
  const muscleDistribution = useMemo(() => {
    return selectMuscleDistribution(index);
  }, [index]);

  // 9. Canonical Program Schedule Resolver & Today Calculations
  const programScheduleResolver = useMemo(() => {
    return buildProgramScheduleResolver({
      program: activeProgram,
      routines: routineMap,
      logsByDate: index.logsByDate,
      referenceToday: currentDate
    });
  }, [activeProgram, routineMap, index.logsByDate, currentDate]);

  const todayDayState = useMemo(() => {
    return programScheduleResolver.getDayState(currentDate);
  }, [programScheduleResolver, currentDate]);

  const todayRoutine = useMemo(() => {
    return todayDayState?.expectedRoutine;
  }, [todayDayState]);

  const nextScheduledSession = useMemo(() => {
    return programScheduleResolver.getNextScheduledSession(currentDate);
  }, [programScheduleResolver, currentDate]);

  const nextCycleDay = useMemo(() => {
    return todayDayState?.effectivePosition ?? todayDayState?.schedulePosition ?? 0;
  }, [todayDayState]);

  const getCycleDayForDate = useCallback((targetDate: Date | string): number => {
    const ds = programScheduleResolver.getDayState(targetDate);
    return ds?.effectivePosition ?? ds?.schedulePosition ?? 0;
  }, [programScheduleResolver]);

  // 10. Canonical Training Intelligence Calculations
  const trainingStreak = useMemo(() => {
    return calculateTrainingStreak({
      index,
      now: currentDate,
      scheduleResolver: programScheduleResolver,
      activeProgram,
      routines: routineMap
    });
  }, [index, currentDate, programScheduleResolver, activeProgram, routineMap]);

  const trainingFrequency = useMemo(() => {
    return calculateTrainingFrequency({
      index,
      now: currentDate,
      windowDays: 28
    });
  }, [index, currentDate]);

  const adherenceInsight = useMemo(() => {
    const currentEndStr = todayStr;
    const currentStartStr = format(subDays(currentDate, 27), 'yyyy-MM-dd');
    return calculateAdherence({
      index,
      startDate: currentStartStr,
      endDate: currentEndStr,
      now: currentDate,
      scheduleResolver: programScheduleResolver,
      activeProgram,
      routines: routineMap
    });
  }, [index, currentDate, todayStr, programScheduleResolver, activeProgram, routineMap]);

  const strengthTrend = useMemo(() => {
    const currentEndStr = todayStr;
    const currentStartStr = format(subDays(currentDate, 27), 'yyyy-MM-dd');
    const comparisonEndStr = format(subDays(currentDate, 28), 'yyyy-MM-dd');
    const comparisonStartStr = format(subDays(currentDate, 55), 'yyyy-MM-dd');

    return calculateStrengthTrend({
      index,
      currentRange: { start: currentStartStr, end: currentEndStr },
      comparisonRange: { start: comparisonStartStr, end: comparisonEndStr }
    });
  }, [index, currentDate, todayStr]);

  const performanceScore = useMemo(() => {
    const currentEndStr = todayStr;
    const currentStartStr = format(subDays(currentDate, 27), 'yyyy-MM-dd');
    const comparisonEndStr = format(subDays(currentDate, 28), 'yyyy-MM-dd');
    const comparisonStartStr = format(subDays(currentDate, 55), 'yyyy-MM-dd');

    return calculatePerformanceScore({
      adherence: adherenceInsight,
      strengthTrend,
      index,
      now: currentDate,
      evaluationWindow: {
        currentRange: { start: currentStartStr, end: currentEndStr },
        previousRange: { start: comparisonStartStr, end: comparisonEndStr }
      }
    });
  }, [adherenceInsight, strengthTrend, index, currentDate, todayStr]);

  // Helper callbacks querying the indexed structures
  const resolveExerciseMeta = useCallback((exerciseDefinitionId: string): ResolvedExerciseMeta => {
    return index.exerciseMetaById.get(exerciseDefinitionId) || {
      ...EMPTY_RESOLVED_EXERCISE,
      id: exerciseDefinitionId || 'unknown'
    };
  }, [index]);

  const getHistoryForExercise = useCallback((exerciseDefinitionId: string): ExerciseSessionHistoryEntry[] => {
    const entry = index.exerciseIndex.get(exerciseDefinitionId);
    if (!entry) return [];
    return [...entry.sessions];
  }, [index]);

  const getLatestForExercise = useCallback((exerciseDefinitionId: string): ExerciseSessionHistoryEntry | null => {
    return index.latestLoggedSessionByExercise.get(exerciseDefinitionId) || null;
  }, [index]);

  const getLatestForAssignment = useCallback((assignmentId: string): ExerciseSessionHistoryEntry | null => {
    return index.latestLoggedSessionByAssignment?.get(assignmentId) || null;
  }, [index]);

  const getWeightPRForExercise = useCallback((exerciseDefinitionId: string): WeightPRRecord | null => {
    return index.weightPRsMap.get(exerciseDefinitionId) || null;
  }, [index]);

  const getE1RMPRForExercise = useCallback((exerciseDefinitionId: string): E1RMPRRecord | null => {
    return index.e1RMPRsMap.get(exerciseDefinitionId) || null;
  }, [index]);

  const getStrengthTrendForRange = useCallback((currentRange: DateRange, comparisonRange: DateRange): StrengthTrendInsight => {
    return calculateStrengthTrend({ index, currentRange, comparisonRange });
  }, [index]);

  const getVolumeForRange = useCallback((startDate: Date | string, endDate: Date | string): number => {
    return selectVolumeForRange(index, startDate, endDate);
  }, [index]);

  const prEvents = useMemo(() => {
    return calculatePREvents(index, currentDate);
  }, [index, currentDate]);

  const value: FitnessDerivedData = useMemo(() => ({
    index,
    defsMap,
    routines: routines || [],
    routineMap,
    workoutMap: routineMap,
    activeProgram,
    programScheduleResolver,
    todayDayState,
    todayRoutine,
    nextScheduledSession,
    coreWorkoutByCycleDayMap,
    priorityExercises,
    exerciseIndex: index.exerciseIndex,
    sortedLogs: index.sortedLogsDescending,
    totalVolume: index.lifetimeStats.totalVolume,
    totalSets: index.lifetimeStats.totalSets,
    sessionCount: index.lifetimeStats.totalSessions,
    streak: trainingStreak.currentStreak,
    longestStreak: trainingStreak.longestStreak,
    trainingStreak,
    trainingFrequency,
    strengthTrend,
    adherenceInsight,
    performanceScore,
    weightPRs: index.weightPRs,
    e1RMPRs: index.e1RMPRs,
    prEvents,
    muscleDistribution,
    exerciseFrequency: index.frequencyByExercise,
    lifetimeStats: index.lifetimeStats,
    weightSummary,
    nextCycleDay,
    getCycleDayForDate,
    resolveExerciseMeta,
    getHistoryForExercise,
    getLatestForExercise,
    getLatestForAssignment,
    getWeightPRForExercise,
    getE1RMPRForExercise,
    getStrengthTrendForRange,
    getVolumeForRange,
    currentDate,
    todayStr
  }), [
    index,
    defsMap,
    routines,
    routineMap,
    activeProgram,
    programScheduleResolver,
    todayDayState,
    todayRoutine,
    nextScheduledSession,
    coreWorkoutByCycleDayMap,
    priorityExercises,
    trainingStreak,
    trainingFrequency,
    strengthTrend,
    adherenceInsight,
    performanceScore,
    prEvents,
    muscleDistribution,
    weightSummary,
    nextCycleDay,
    getCycleDayForDate,
    resolveExerciseMeta,
    getHistoryForExercise,
    getLatestForExercise,
    getLatestForAssignment,
    getWeightPRForExercise,
    getE1RMPRForExercise,
    getStrengthTrendForRange,
    getVolumeForRange,
    currentDate,
    todayStr
  ]);

  return (
    <FitnessDerivedContext.Provider value={value}>
      {children}
    </FitnessDerivedContext.Provider>
  );
};

