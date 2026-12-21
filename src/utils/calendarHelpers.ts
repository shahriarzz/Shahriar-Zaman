import { isAfter, startOfDay, isSameDay } from 'date-fns';
import { WORKOUT_COLORS, UNKNOWN_WORKOUT_COLOR } from './fitnessHelpers';
import { SEMANTIC_COLORS } from '../styles/tokens';
import { LegacyWorkout, Routine, RoutineSnapshot, SessionLog } from '../types/fitness';

export interface CalendarDayStatusContext {
  date: Date;
  dateStr?: string;
  today?: Date;
  log?: SessionLog | null;
  dayDetail?: { doneSets: number; totalSets: number } | null;
  workout?: Routine | LegacyWorkout | null;
  expectedWorkout?: Routine | LegacyWorkout | null;
  routineSnapshot?: RoutineSnapshot | null;
  isScheduledRest?: boolean;
  isUnassigned?: boolean;
}

export interface CalendarDayStatus {
  color: string;
  label: string;
  isPartial?: boolean;
  isComplete?: boolean;
  isFuture?: boolean;
  isScheduled?: boolean;
  isRest?: boolean;
  isMissed?: boolean;
  log?: SessionLog;
  expectedWo?: Routine | LegacyWorkout;
}

/**
 * Pure production resolver for Calendar day indicator colors and status.
 * Evaluates completed, partial, scheduled (today & upcoming), rest, unassigned, and missed days.
 */
export function resolveCalendarDayStatus({
  date,
  today = new Date(),
  log,
  dayDetail,
  workout,
  expectedWorkout,
  routineSnapshot,
  isScheduledRest,
  isUnassigned,
}: CalendarDayStatusContext): CalendarDayStatus | null {
  const isFuture = isAfter(startOfDay(date), startOfDay(today));

  if (log) {
    if (isFuture) {
      return {
        color: SEMANTIC_COLORS.zinc,
        label: 'future / excluded',
        isFuture: true,
        isComplete: false,
        isPartial: false,
        log
      };
    }

    const doneSets = dayDetail?.doneSets ?? 0;
    const totalSets = dayDetail?.totalSets ?? 0;

    if (!log.complete) {
      return {
        color: SEMANTIC_COLORS.amber,
        label: totalSets > 0 ? `${doneSets}/${totalSets} sets` : 'partial',
        isPartial: true,
        log
      };
    }
    const snap = routineSnapshot ?? log.routineSnapshot;
    const snapType = snap?.name && snap.name !== 'Archived / Removed Routine' ? snap.type : undefined;
    const resolvedType = snapType ?? workout?.type;
    const woTypeColor = resolvedType ? WORKOUT_COLORS[resolvedType] : undefined;
    return {
      color: woTypeColor || UNKNOWN_WORKOUT_COLOR,
      label: resolvedType || 'session',
      isComplete: true,
      log
    };
  }

  if (isUnassigned && !expectedWorkout && !isScheduledRest) {
    return null;
  }

  if (isFuture) {
    if (isScheduledRest || expectedWorkout?.type === 'rest') {
      return {
        color: WORKOUT_COLORS.rest,
        label: 'rest',
        isFuture: true,
        isScheduled: true,
        isRest: true,
        ...(expectedWorkout ? { expectedWo: expectedWorkout } : {})
      };
    }
    if (expectedWorkout) {
      return {
        color: WORKOUT_COLORS[expectedWorkout.type] || UNKNOWN_WORKOUT_COLOR,
        label: `scheduled: ${expectedWorkout.name}`,
        isFuture: true,
        isScheduled: true,
        expectedWo: expectedWorkout
      };
    }
    return null;
  }

  if (isScheduledRest || expectedWorkout?.type === 'rest') {
    return {
      color: WORKOUT_COLORS.rest,
      label: 'rest',
      isRest: true,
      ...(expectedWorkout ? { expectedWo: expectedWorkout } : {})
    };
  }

  if (expectedWorkout) {
    if (isSameDay(date, today)) {
      return {
        color: WORKOUT_COLORS[expectedWorkout.type] || UNKNOWN_WORKOUT_COLOR,
        label: `scheduled: ${expectedWorkout.name}`,
        isScheduled: true,
        expectedWo: expectedWorkout
      };
    }
    return {
      color: SEMANTIC_COLORS.red,
      label: 'missed',
      isMissed: true,
      expectedWo: expectedWorkout
    };
  }

  return null;
}
