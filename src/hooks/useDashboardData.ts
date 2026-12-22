import React from 'react';
import { addDays, format } from 'date-fns';
import { useFitness } from '../context/FitnessContext';
import { useActiveSessionMeta } from '../context/ActiveSessionContext';
import { useFitnessDerivedData } from './useFitnessDerivedData';
import { useWeightSummary } from '../context/FitnessDerivedContext';
import {
  dk,
  getRollingDateRange,
  formatDateStr,
  isCompletedSession,
  getCompletedSets,
  BODY_WEIGHT_LIMITS,
} from '../utils/fitnessCalculations';
import { Routine, TrainingProgram, UnitSystem } from '../types/fitness';
import { getRelativeTimeString } from '../utils/dashboardSelectors';
import { SparklineData, selectSessionExternalVolume } from '../utils/fitnessDerivedSelectors';
import { NextScheduledSession, ScheduledDayState } from '../utils/programSchedule';
import {
  convertWeightForDisplay,
  convertWeightInputToKg,
  roundWeightForDisplay,
} from '../utils/unitConversion';
import {
  StreakInsight,
  TrainingFrequencyInsight,
  StrengthTrendInsight,
  AdherenceInsight,
  PREvent
} from '../utils/trainingIntelligence';

export interface DashboardStats {
  totalWeight: number;
}

export interface UnfinishedSessionInfo {
  routineId: string;
  routine: Routine;
  relativeTime: string;
  isArchivedOrDeleted?: boolean;
}

export interface RecentVolumeInfo {
  volume: number;
  startDateStr: string;
  endDateStr: string;
  dateRangeLabel: string;
}

export interface DashboardPREvent extends PREvent {
  logId?: string;
}

export interface DashboardMilestones {
  recentPREvents: DashboardPREvent[];
  recentVolume: RecentVolumeInfo;
}

export interface CompletedWorkoutSummary {
  logId: string;
  date?: string;
  durationMinutes: number;
  setsCount: number;
  totalVolume: number;
}

export interface PreviousProtocolSummary {
  logId: string;
  date: string;
  setsCount: number;
  totalVolume: number;
  durationMinutes: number;
}

export interface WeightSummary {
  currentWeight: string | number;
  latestWeightDate?: string | null;
  weightEntries: [string, number][];
  recentWeightLogs: [string, number][];
  sparklineData: SparklineData | null;
  logWeight: (weight: number) => Promise<void>;
  deleteWeight: (dateStr: string) => Promise<void>;
}

export interface DashboardData {
  heroDateStr: string;
  unitSystem: UnitSystem;
  activeProgram: TrainingProgram | null;
  hasActiveProgram: boolean;
  todayDayState: ScheduledDayState | null;
  todayRoutine: Routine | undefined;
  nextScheduledSession: NextScheduledSession | null;
  nextUpcomingSession: NextScheduledSession | null;
  stats: DashboardStats;
  trainingStreak: StreakInsight;
  trainingFrequency: TrainingFrequencyInsight;
  strengthTrend: StrengthTrendInsight;
  adherence: AdherenceInsight;
  unfinishedSession: UnfinishedSessionInfo | null;
  isTodayCompleted: boolean;
  todayCompletedSummary: CompletedWorkoutSummary | null;
  previousProtocolSummary?: PreviousProtocolSummary | null;
  hasRoutines: boolean;
  routines: Routine[];
  weightSummary: WeightSummary;
  recentMilestones: DashboardMilestones;
  clearActiveSession: () => void;
  resetToCycleDay1: () => void;
  resetDefaultProgramsAndRoutines: () => Promise<void>;
}

/**
 * Strictly parses and validates a raw body weight input in the caller's unit system.
 * Returns canonical weight in kg rounded to 1 decimal place (within BODY_WEIGHT_LIMITS kg).
 */
export function parseStrictBodyWeight(
  raw: string,
  unitSystem: UnitSystem = 'metric'
): { value: number | null; error: string | null } {
  const unitLabel = unitSystem === 'imperial' ? 'lbs' : 'kg';
  let trimmed = raw.trim();
  if (!trimmed) {
    return { value: null, error: `Enter a weight in ${unitLabel}.` };
  }
  const commaCount = (trimmed.match(/,/g) || []).length;
  const periodCount = (trimmed.match(/\./g) || []).length;
  if (commaCount === 1 && periodCount === 0) {
    trimmed = trimmed.replace(',', '.');
  } else if (commaCount > 1 || (commaCount >= 1 && periodCount >= 1)) {
    return { value: null, error: 'Enter a valid numeric weight.' };
  }

  if (!/^\d+(\.\d+)?$/.test(trimmed)) {
    return { value: null, error: 'Enter a valid numeric weight.' };
  }
  const val = Number(trimmed);
  if (isNaN(val) || !Number.isFinite(val)) {
    return { value: null, error: 'Enter a valid finite weight.' };
  }
  const kgVal = convertWeightInputToKg(val, unitSystem);
  if (kgVal < BODY_WEIGHT_LIMITS.min || kgVal > BODY_WEIGHT_LIMITS.max) {
    const minDisplay = Math.round(convertWeightForDisplay(BODY_WEIGHT_LIMITS.min, unitSystem) * 10) / 10;
    const maxDisplay = Math.round(convertWeightForDisplay(BODY_WEIGHT_LIMITS.max, unitSystem) * 10) / 10;
    return {
      value: null,
      error: `Weight must be between ${minDisplay} ${unitLabel} and ${maxDisplay} ${unitLabel}.`,
    };
  }
  const roundedKg = Math.round(kgVal * 10) / 10;
  return { value: roundedKg, error: null };
}

export function useDashboardData(): DashboardData {
  const {
    routines,
    activeProgram,
    appState,
    updateProgramSchedule,
    resetDefaultProgramsAndRoutines,
    logBodyWeight,
    deleteBodyWeight,
  } = useFitness();

  const { activeSession, clearActiveSession } = useActiveSessionMeta();

  const derivedWeightSummary = useWeightSummary();
  const {
    currentDate,
    todayStr,
    index,
    lifetimeStats,
    todayDayState,
    todayRoutine,
    nextScheduledSession,
    programScheduleResolver,
    trainingStreak,
    trainingFrequency,
    strengthTrend,
    adherenceInsight,
    prEvents,
    getVolumeForRange
  } = useFitnessDerivedData();

  const unitSystem = appState.preferences.unitSystem;

  // 1. Hero Date String
  const heroDateStr = React.useMemo(() => {
    return currentDate.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  }, [currentDate]);

  // 2. Today's Routine (only when active program schedules today)
  const todayCompletedInfo = React.useMemo<{ isCompleted: boolean; summary: CompletedWorkoutSummary | null }>(() => {
    if (!todayRoutine || todayRoutine.type === 'rest' || todayDayState?.isScheduledRest) {
      return { isCompleted: false, summary: null };
    }
    const todayLogs = index.logsByDate.get(todayStr) || [];
    const matchingTodayLogs = todayLogs.filter(
      l => isCompletedSession(l) && l.routineId === todayRoutine.id
    );
    const completedLog = matchingTodayLogs[matchingTodayLogs.length - 1];
    if (!completedLog) {
      return { isCompleted: false, summary: null };
    }
    const completedSets = getCompletedSets(completedLog);
    const totalVolume = selectSessionExternalVolume(completedLog, index.exerciseMetaById);
    return {
      isCompleted: true,
      summary: {
        logId: completedLog.id,
        date: completedLog.date,
        durationMinutes: completedLog.durationMinutes,
        setsCount: completedSets.length,
        totalVolume
      }
    };
  }, [todayRoutine, todayDayState?.isScheduledRest, index.logsByDate, index.exerciseMetaById, todayStr]);

  // Last completed instance of the same scheduled routine
  const previousProtocolSummary = React.useMemo<PreviousProtocolSummary | null>(() => {
    if (!todayRoutine || todayRoutine.type === 'rest') {
      return null;
    }
    const sameRoutineLogs = index.logsByRoutine[todayRoutine.id] || [];
    let latestLog: (typeof sameRoutineLogs)[number] | null = null;
    for (const log of sameRoutineLogs) {
      if (!isCompletedSession(log)) continue;
      if (log.date >= todayStr) continue;
      if (
        !latestLog ||
        log.date > latestLog.date ||
        (log.date === latestLog.date && (log.id || '').localeCompare(latestLog.id || '') > 0)
      ) {
        latestLog = log;
      }
    }
    if (!latestLog) {
      return null;
    }
    const completedSets = getCompletedSets(latestLog);
    return {
      logId: latestLog.id,
      date: latestLog.date,
      setsCount: completedSets.length,
      totalVolume: selectSessionExternalVolume(latestLog, index.exerciseMetaById),
      durationMinutes: latestLog.durationMinutes || 0
    };
  }, [todayRoutine, index.logsByRoutine, index.exerciseMetaById, todayStr]);

  // Next upcoming scheduled session starting tomorrow when active program exists
  const nextUpcomingSession = React.useMemo<NextScheduledSession | null>(() => {
    if (!activeProgram) return null;
    const tomorrowStr = format(addDays(currentDate, 1), 'yyyy-MM-dd');
    return programScheduleResolver.getNextScheduledSession(tomorrowStr);
  }, [activeProgram, currentDate, programScheduleResolver]);

  // 3. Stats & Metrics from canonical derived pipeline
  const stats: DashboardStats = {
    totalWeight: lifetimeStats.totalVolume
  };

  // 4. Recent Milestones
  const recentMilestones = React.useMemo<DashboardMilestones>(() => {
    const range = getRollingDateRange(currentDate, 7);
    const volume = getVolumeForRange(range.start, range.end);
    const startFormatted = formatDateStr(range.start);
    const endFormatted = formatDateStr(range.end);
    const recentVolume: RecentVolumeInfo = {
      volume,
      startDateStr: range.start,
      endDateStr: range.end,
      dateRangeLabel: `Last 7 Days (${startFormatted} – ${endFormatted})`
    };

    const sortedPREvents = [...prEvents].sort((a, b) => b.date.localeCompare(a.date));
    const recentPREvents: DashboardPREvent[] = sortedPREvents.slice(0, 4).map(pr => {
      const exerciseSessions = index.exerciseIndex.get(pr.exerciseDefinitionId)?.sessions || [];
      const marker = `_${pr.exerciseDefinitionId}_`;
      const markerIdx = pr.id.lastIndexOf(marker);
      let resolvedLogId: string | undefined;

      if (markerIdx > 0 && /^\d+$/.test(pr.id.slice(markerIdx + marker.length))) {
        const candidateLogId = pr.id.slice(0, markerIdx);
        if (exerciseSessions.some(s => s.logId === candidateLogId)) {
          resolvedLogId = candidateLogId;
        }
      }

      return {
        ...pr,
        logId: resolvedLogId
      };
    });

    return {
      recentPREvents,
      recentVolume
    };
  }, [currentDate, getVolumeForRange, prEvents, index.exerciseIndex]);

  // 5. Unfinished Session (prefers frozen routineSnapshotAtStart; supports archived/deleted routine fallback)
  const unfinishedSession = React.useMemo<UnfinishedSessionInfo | null>(() => {
    if (!activeSession) return null;
    const found = (routines || []).find(r => r.id === activeSession.routineId);
    const resolvedRoutine: Routine | null = activeSession.routineSnapshotAtStart
      ? activeSession.routineSnapshotAtStart
      : found
        ? found
        : activeSession.routineSnapshot
          ? {
              id: activeSession.routineId,
              name: activeSession.routineSnapshot.name,
              ...(activeSession.routineSnapshot.badge ? { badge: activeSession.routineSnapshot.badge } : {}),
              ...(activeSession.routineSnapshot.description
                ? { description: activeSession.routineSnapshot.description }
                : {}),
              type: activeSession.routineSnapshot.type,
              status: 'archived',
              exerciseAssignments: [],
              cardio: null,
              createdAt: activeSession.startTime,
              updatedAt: activeSession.startTime,
            }
          : null;

    if (!resolvedRoutine) return null;

    return {
      routineId: activeSession.routineId,
      routine: resolvedRoutine,
      relativeTime: getRelativeTimeString(activeSession.startTime),
      isArchivedOrDeleted: !found || found.status === 'archived'
    };
  }, [activeSession, routines]);

  // 6. Body Weight Biometrics from canonical pipeline (stored canonically in kg)
  const handleLogWeight = React.useCallback(async (valInKgOrCurrentUnit: number): Promise<void> => {
    if (typeof valInKgOrCurrentUnit !== 'number' || isNaN(valInKgOrCurrentUnit) || !isFinite(valInKgOrCurrentUnit)) {
      throw new Error('Enter a valid numeric weight.');
    }
    // Inputs to handleLogWeight are canonical kg when coming from parseStrictBodyWeight
    if (valInKgOrCurrentUnit < BODY_WEIGHT_LIMITS.min || valInKgOrCurrentUnit > BODY_WEIGHT_LIMITS.max) {
      throw new Error(`Weight must be between ${BODY_WEIGHT_LIMITS.min} kg and ${BODY_WEIGHT_LIMITS.max} kg.`);
    }
    const rounded = Math.round(valInKgOrCurrentUnit * 10) / 10;
    await logBodyWeight(dk(), rounded);
  }, [logBodyWeight]);

  const handleDeleteWeight = React.useCallback(async (dateStr: string): Promise<void> => {
    await deleteBodyWeight(dateStr);
  }, [deleteBodyWeight]);

  const weightSummary: WeightSummary = React.useMemo(() => ({
    currentWeight: derivedWeightSummary.currentWeight,
    latestWeightDate: derivedWeightSummary.weightEntries[0]?.[0] ?? null,
    weightEntries: derivedWeightSummary.weightEntries,
    recentWeightLogs: derivedWeightSummary.recentWeightLogs,
    sparklineData: derivedWeightSummary.sparklineData,
    logWeight: handleLogWeight,
    deleteWeight: handleDeleteWeight
  }), [derivedWeightSummary, handleLogWeight, handleDeleteWeight]);

  // 7. Action Handlers
  const resetToCycleDay1 = React.useCallback(() => {
    if (activeProgram && activeProgram.schedule.mode === 'rotation') {
      void updateProgramSchedule(activeProgram.id, {
        ...activeProgram.schedule,
        anchorDate: todayStr
      });
    }
  }, [activeProgram, updateProgramSchedule, todayStr]);

  const activeRoutines = React.useMemo(
    () => (routines || []).filter(r => r.status !== 'archived'),
    [routines]
  );

  return {
    heroDateStr,
    unitSystem,
    activeProgram,
    hasActiveProgram: Boolean(activeProgram),
    todayDayState,
    todayRoutine,
    nextScheduledSession,
    nextUpcomingSession,
    stats,
    trainingStreak,
    trainingFrequency,
    strengthTrend,
    adherence: adherenceInsight,
    unfinishedSession,
    isTodayCompleted: todayCompletedInfo.isCompleted,
    todayCompletedSummary: todayCompletedInfo.summary,
    previousProtocolSummary,
    hasRoutines: activeRoutines.length > 0,
    routines: activeRoutines,
    weightSummary,
    recentMilestones,
    clearActiveSession,
    resetToCycleDay1,
    resetDefaultProgramsAndRoutines,
  };
}

export { roundWeightForDisplay };

