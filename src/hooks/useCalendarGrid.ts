import { useMemo } from 'react';
import {
  format,
  startOfMonth,
  endOfMonth,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval
} from 'date-fns';
import { LegacyWorkout, Routine, SessionLog } from '../types/fitness';
import { FitnessIndex } from '../utils/fitnessDerivedSelectors';
import {
  isCompletedSession,
  isValidCalendarDate,
  resolveLocalCalendarDate
} from '../utils/fitnessCalculations';

export interface DayDetail {
  workoutNames: string[];
  workoutIds: string[];
  completedLogs: SessionLog[];
  incompleteLogs: SessionLog[];
  futureLogs: SessionLog[];
  completedWorkoutNames: string[];
  incompleteWorkoutNames: string[];
  futureWorkoutNames: string[];
  completedCount: number;
  incompleteCount: number;
  futureCount: number;
  hasIncompleteLogs: boolean;
  hasFutureLogs: boolean;
  volume: number;
  doneSets: number;
  totalSets: number;
  isComplete: boolean;
  logs: SessionLog[];
}

export interface UseCalendarGridOptions {
  monthDate: Date;
  index: FitnessIndex;
  workoutMap?: Map<string, Routine | LegacyWorkout>;
  routineMap?: Map<string, Routine | LegacyWorkout>;
  weekStartsOn?: 0 | 1;
  referenceToday?: Date | string;
}

export interface UseCalendarGridResult {
  monthStart: Date;
  days: Date[];
  logsByDateMap: Map<string, SessionLog>;
  dayDetailMap: Record<string, DayDetail>;
}

export function useCalendarGrid({
  monthDate,
  index,
  workoutMap,
  routineMap,
  weekStartsOn = 0,
  referenceToday
}: UseCalendarGridOptions): UseCalendarGridResult {
  const effectiveMap = routineMap ?? workoutMap ?? new Map<string, Routine | LegacyWorkout>();

  const effectiveTodayStr = useMemo(() => {
    if (referenceToday !== undefined) {
      return format(resolveLocalCalendarDate(referenceToday), 'yyyy-MM-dd');
    }
    if (index.referenceTodayStr && isValidCalendarDate(index.referenceTodayStr)) {
      return index.referenceTodayStr;
    }
    return format(resolveLocalCalendarDate(new Date()), 'yyyy-MM-dd');
  }, [referenceToday, index.referenceTodayStr]);

  // 1. Compute calendar grid interval and days
  const { monthStart, days } = useMemo(() => {
    const mStart = startOfMonth(monthDate);
    const mEnd = endOfMonth(mStart);
    const sDate = startOfWeek(mStart, { weekStartsOn });
    const eDate = endOfWeek(mEnd, { weekStartsOn });
    const dList = eachDayOfInterval({ start: sDate, end: eDate });
    return {
      monthStart: mStart,
      days: dList
    };
  }, [monthDate, weekStartsOn]);

  // 2. Map logs by date and extract per-day detail directly from the canonical index
  const { logsByDateMap, dayDetailMap } = useMemo(() => {
    const dateMap = new Map<string, SessionLog>();
    const volMap: Record<string, number> = index.volumeByDate || {};
    const detailMap: Record<string, DayDetail> = {};

    index.logsByDate.forEach((logsForDate, dateStr) => {
      if (!logsForDate || logsForDate.length === 0) return;

      const isFutureDate = !isValidCalendarDate(dateStr) || dateStr > effectiveTodayStr;
      const completedLogs: SessionLog[] = [];
      const incompleteLogs: SessionLog[] = [];
      const futureLogs: SessionLog[] = [];
      const completedWorkoutNames: string[] = [];
      const incompleteWorkoutNames: string[] = [];
      const futureWorkoutNames: string[] = [];
      const workoutNames: string[] = [];
      const workoutIds: string[] = [];

      logsForDate.forEach(l => {
        const rId = l.routineId || (l as { workoutId?: string }).workoutId || '';
        const wo = rId ? effectiveMap.get(rId) : undefined;
        const snapName = l.routineSnapshot?.name?.trim();
        const hasRealSnap = Boolean(snapName) && snapName !== 'Archived / Removed Routine';
        const name = hasRealSnap ? snapName! : (wo?.name || 'Session');
        workoutNames.push(name);
        workoutIds.push(rId);

        if (isFutureDate) {
          futureLogs.push(l);
          futureWorkoutNames.push(name);
        } else if (isCompletedSession(l)) {
          completedLogs.push(l);
          completedWorkoutNames.push(name);
        } else {
          incompleteLogs.push(l);
          incompleteWorkoutNames.push(name);
        }
      });

      const primaryLog = completedLogs[0] || incompleteLogs[0] || futureLogs[0] || logsForDate[0];
      dateMap.set(dateStr, primaryLog);
      if (primaryLog.id) {
        dateMap.set(primaryLog.id, primaryLog);
        if (primaryLog.id.length >= 10) {
          dateMap.set(primaryLog.id.slice(0, 10), primaryLog);
        }
      }

      const hasCompleted = completedLogs.length > 0;
      const dayVol = hasCompleted ? (volMap[dateStr] || 0) : 0;
      const doneSets = hasCompleted ? (index.completedSetsByDate[dateStr] || 0) : 0;
      const totalSets = index.plannedSetsByDate[dateStr] || 0;

      detailMap[dateStr] = {
        workoutNames,
        workoutIds,
        completedLogs,
        incompleteLogs,
        futureLogs,
        completedWorkoutNames,
        incompleteWorkoutNames,
        futureWorkoutNames,
        completedCount: completedLogs.length,
        incompleteCount: incompleteLogs.length,
        futureCount: futureLogs.length,
        hasIncompleteLogs: incompleteLogs.length > 0,
        hasFutureLogs: futureLogs.length > 0,
        volume: dayVol,
        doneSets,
        totalSets,
        isComplete: hasCompleted,
        logs: logsForDate
      };
    });

    return {
      logsByDateMap: dateMap,
      dayDetailMap: detailMap
    };
  }, [index, effectiveMap, effectiveTodayStr]);

  return {
    monthStart,
    days,
    logsByDateMap,
    dayDetailMap
  };
}

