import { format, isValid } from 'date-fns';
import {
  HistoricalScheduleSnapshot,
  ProgramSchedule,
  Routine,
  ScheduleSlotKind,
  SessionLog,
  TrainingProgram,
  WeekdayIndex,
} from '../types/fitness';
import { dk, isCompletedSession, isValidCalendarDate } from './fitnessCalculations';

export const WEEKDAY_NAMES: readonly string[] = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export const WEEKDAY_SHORT_NAMES: readonly string[] = [
  'Sun',
  'Mon',
  'Tue',
  'Wed',
  'Thu',
  'Fri',
  'Sat',
] as const;

export interface ScheduleValidationResult {
  valid: boolean;
  warnings: string[];
  missingRoutineIds: string[];
  archivedRoutineIds: string[];
  duplicatePositions: number[];
}

export interface ScheduledDayState {
  programId: string;
  mode: ProgramSchedule['mode'];
  dateStr: string;
  /** 1..cycleLength for rotation, null for weekly */
  schedulePosition: number | null;
  /** Effective position for today if out-of-order completion occurred in carry-forward rotation */
  effectivePosition: number | null;
  weekday: WeekdayIndex;
  kind: ScheduleSlotKind | 'unassigned';
  routineId: string | null;
  expectedRoutine: Routine | undefined;
  isScheduledRest: boolean;
  isExpectedTrainingDay: boolean;
  occurrenceId: string | null;
  completedMatchingLogs: SessionLog[];
  allCompletedLogs: SessionLog[];
  label?: string;
  note?: string;
  missingRoutineReference?: boolean;
  archivedRoutineReference?: boolean;
}

export interface NextScheduledSession {
  dateStr: string;
  isToday: boolean;
  schedulePosition: number | null;
  weekday: WeekdayIndex;
  kind: ScheduleSlotKind | 'unassigned';
  routine: Routine | undefined;
  occurrenceId: string | null;
  label?: string;
}

export interface AdherenceOccurrence {
  dateStr: string;
  occurrenceId: string;
  routineId: string;
  expectedRoutine: Routine | undefined;
  completed: boolean;
  schedulePosition: number | null;
  weekday: WeekdayIndex;
}

export interface ProgramScheduleResolver {
  program: TrainingProgram | null;
  mode: ProgramSchedule['mode'] | null;
  todayStr: string;
  effectiveAnchorDate: string | null;
  cycleLength: number | null;
  nextPositionAfterToday: number | null;
  getDayState: (targetDate: Date | string) => ScheduledDayState | null;
  getExpectedRoutineForDate: (targetDate: Date | string) => Routine | undefined;
  getNextScheduledSession: (fromDate?: Date | string) => NextScheduledSession | null;
  getAdherenceOccurrences: (startDate: string, endDate: string) => AdherenceOccurrence[];
}

function parseYMDParts(dateStr: string): [number, number, number] | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  const y = Number(dateStr.slice(0, 4));
  const m = Number(dateStr.slice(5, 7));
  const d = Number(dateStr.slice(8, 10));
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  return [y, m, d];
}

function addDaysToYMD(dateStr: string, days: number): string {
  const parts = parseYMDParts(dateStr);
  if (!parts) return dateStr;
  const dt = new Date(parts[0], parts[1] - 1, parts[2] + days);
  const yy = dt.getFullYear();
  const mm = String(dt.getMonth() + 1).padStart(2, '0');
  const dd = String(dt.getDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

function diffCalendarDaysYMD(targetStr: string, baseStr: string): number {
  const t = parseYMDParts(targetStr);
  const b = parseYMDParts(baseStr);
  if (!t || !b) return 0;
  const utcT = Date.UTC(t[0], t[1] - 1, t[2]);
  const utcB = Date.UTC(b[0], b[1] - 1, b[2]);
  return Math.round((utcT - utcB) / 86400000);
}

function getWeekdayForYMD(dateStr: string): WeekdayIndex {
  const parts = parseYMDParts(dateStr);
  if (!parts) return 0;
  return new Date(parts[0], parts[1] - 1, parts[2]).getDay() as WeekdayIndex;
}

function normalizeDateInput(input: Date | string | undefined): string | null {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (!trimmed) return null;
    if (isValidCalendarDate(trimmed)) return trimmed;
    return null;
  }
  if (input instanceof Date && isValid(input)) {
    return format(input, 'yyyy-MM-dd');
  }
  return null;
}

function normalizeTodayInput(input: Date | string | undefined): string {
  return normalizeDateInput(input) ?? dk();
}

/**
 * Resolves the single active TrainingProgram from canonical state.
 * Never activates or falls back to an archived program.
 */
export function resolveActiveProgram(
  programs: readonly TrainingProgram[],
  activeProgramId: string | null | undefined
): TrainingProgram | null {
  if (!activeProgramId || !Array.isArray(programs) || programs.length === 0) {
    return null;
  }
  const match = programs.find((p) => p && p.id === activeProgramId);
  if (!match || match.status === 'archived') {
    return null;
  }
  return match;
}

/**
 * Pure calendar modulo calculation for a rotation schedule.
 * Returns 1..cycleLength, or 0 if dateStr or anchorDate is invalid.
 */
export function getRotationPositionForDate(
  anchorDate: string | null | undefined,
  cycleLength: number,
  targetDate: Date | string
): number {
  if (!Number.isInteger(cycleLength) || cycleLength < 1) return 0;
  const targetStr = normalizeDateInput(targetDate);
  if (!targetStr) return 0;
  const anchorStr = isValidCalendarDate(anchorDate) ? anchorDate.trim() : targetStr;
  const diff = diffCalendarDaysYMD(targetStr, anchorStr);
  return (((diff % cycleLength) + cycleLength) % cycleLength) + 1;
}

/**
 * Deterministic occurrence identity for a scheduled slot on a specific calendar date.
 */
export function getScheduleOccurrenceId(
  programId: string,
  schedule: ProgramSchedule,
  dateStr: string,
  positionOrWeekday: number
): string {
  if (schedule.mode === 'weekly') {
    return `week:${programId}:wd${positionOrWeekday}:${dateStr}`;
  }
  return `rot:${programId}:${schedule.anchorDate}:pos${positionOrWeekday}:${dateStr}`;
}

export function validateProgramSchedule(
  program: TrainingProgram | null | undefined,
  routineMap: Map<string, Routine> | readonly Routine[]
): ScheduleValidationResult {
  const warnings: string[] = [];
  const missingRoutineIds = new Set<string>();
  const archivedRoutineIds = new Set<string>();
  const duplicatePositions: number[] = [];

  if (!program) {
    return {
      valid: false,
      warnings: ['No program provided.'],
      missingRoutineIds: [],
      archivedRoutineIds: [],
      duplicatePositions: [],
    };
  }

  const rMap: Map<string, Routine> = Array.isArray(routineMap)
    ? new Map<string, Routine>(routineMap.map((r): [string, Routine] => [r.id, r]))
    : (routineMap as Map<string, Routine>);

  const inspectRoutineRef = (routineId: string | null | undefined, contextLabel: string) => {
    if (!routineId) return;
    const found = rMap.get(routineId);
    if (!found) {
      missingRoutineIds.add(routineId);
      warnings.push(`${contextLabel}: references missing routine "${routineId}".`);
    } else if (found.status === 'archived') {
      archivedRoutineIds.add(routineId);
      warnings.push(`${contextLabel}: references archived routine "${found.name}".`);
    }
  };

  if (program.schedule.mode === 'rotation') {
    const { cycleLength, anchorDate, slots } = program.schedule;
    if (!Number.isInteger(cycleLength) || cycleLength < 1 || cycleLength > 28) {
      warnings.push(`Invalid rotation length (${cycleLength}); must be between 1 and 28.`);
    }
    if (!isValidCalendarDate(anchorDate)) {
      warnings.push(`Invalid anchor date "${anchorDate}".`);
    }
    const seenPos = new Set<number>();
    for (const slot of slots) {
      if (seenPos.has(slot.position)) {
        duplicatePositions.push(slot.position);
        warnings.push(`Duplicate schedule slot at Day ${slot.position}.`);
      }
      seenPos.add(slot.position);
      if (slot.kind === 'routine' && !slot.routineId) {
        warnings.push(`Day ${slot.position} is marked as training without a routine assigned.`);
      }
      inspectRoutineRef(slot.routineId, `Day ${slot.position}`);
    }
  } else {
    const seenWeekdays = new Set<number>();
    for (const day of program.schedule.days) {
      if (seenWeekdays.has(day.weekday)) {
        warnings.push(`Duplicate weekday entry for ${WEEKDAY_NAMES[day.weekday]}.`);
      }
      seenWeekdays.add(day.weekday);
      if (day.kind === 'routine' && !day.routineId) {
        warnings.push(`${WEEKDAY_NAMES[day.weekday]} is marked as training without a routine assigned.`);
      }
      inspectRoutineRef(day.routineId, WEEKDAY_NAMES[day.weekday]);
    }
  }

  return {
    valid: warnings.length === 0,
    warnings,
    missingRoutineIds: Array.from(missingRoutineIds),
    archivedRoutineIds: Array.from(archivedRoutineIds),
    duplicatePositions,
  };
}

function indexLogsByDate(
  logsByDate: Map<string, SessionLog[]> | SessionLog[] | Record<string, SessionLog> | null | undefined,
  excludeLogId?: string
): Map<string, SessionLog[]> {
  const result = new Map<string, SessionLog[]>();
  const add = (log: SessionLog | null | undefined) => {
    if (!log || !isCompletedSession(log) || !isValidCalendarDate(log.date)) return;
    if (excludeLogId && log.id === excludeLogId) return;
    const list = result.get(log.date);
    if (list) {
      list.push(log);
    } else {
      result.set(log.date, [log]);
    }
  };

  if (logsByDate instanceof Map) {
    logsByDate.forEach((dayLogs) => {
      if (Array.isArray(dayLogs)) dayLogs.forEach(add);
    });
  } else if (Array.isArray(logsByDate)) {
    logsByDate.forEach(add);
  } else if (logsByDate && typeof logsByDate === 'object') {
    Object.values(logsByDate).forEach(add);
  }

  result.forEach((list) => {
    if (list.length > 1) {
      list.sort((a, b) => {
        const ua = Number(a.updatedAt) || 0;
        const ub = Number(b.updatedAt) || 0;
        if (ua !== ub) return ua - ub;
        return (a.id || '').localeCompare(b.id || '');
      });
    }
  });

  return result;
}

const EMPTY_LOGS: SessionLog[] = [];

function applyHistoricalScheduleSnapshot(
  baseState: ScheduledDayState,
  allCompletedLogs: SessionLog[],
  program: TrainingProgram,
  routineMap: Map<string, Routine>,
  todayStr: string
): ScheduledDayState {
  if (baseState.dateStr > todayStr || allCompletedLogs.length === 0) {
    return baseState;
  }

  const matchingSnapLogs = allCompletedLogs.filter((l) => {
    const snap = l.scheduleSnapshot;
    if (!snap) return false;
    return !snap.programId || snap.programId === program.id;
  });
  if (matchingSnapLogs.length === 0) {
    return baseState;
  }

  const histLog =
    [...matchingSnapLogs].reverse().find((l) => l.scheduleSnapshot?.wasScheduledRoutineMatch) ??
    matchingSnapLogs[matchingSnapLogs.length - 1];
  const snap: HistoricalScheduleSnapshot = histLog.scheduleSnapshot!;

  if (
    snap.wasScheduledDay === undefined &&
    snap.kind === undefined &&
    snap.expectedRoutineId === undefined
  ) {
    return baseState;
  }

  const effectiveKind = snap.kind ?? baseState.kind;
  const effectiveRoutineId =
    snap.expectedRoutineId !== undefined ? snap.expectedRoutineId : baseState.routineId;
  const effectiveSchedulePos =
    snap.schedulePosition !== undefined ? snap.schedulePosition : baseState.schedulePosition;
  const effectiveWeekday = snap.weekday !== undefined ? snap.weekday : baseState.weekday;

  const existingRoutine = effectiveRoutineId ? routineMap.get(effectiveRoutineId) : undefined;
  const syntheticRoutine: Routine | undefined =
    !existingRoutine && effectiveRoutineId && snap.expectedRoutineName
      ? {
          id: effectiveRoutineId,
          name: snap.expectedRoutineName,
          type: histLog.routineSnapshot?.type || 'custom',
          exerciseAssignments: [],
          status: 'archived',
          createdAt: 0,
          updatedAt: 0,
        }
      : undefined;
  const expectedRoutine = existingRoutine ?? syntheticRoutine;

  const isRest =
    snap.wasScheduledDay === false
      ? effectiveKind === 'rest' || effectiveKind === 'recovery'
      : effectiveKind === 'rest' || effectiveKind === 'recovery' || expectedRoutine?.type === 'rest';
  const isTrainingDay =
    snap.wasScheduledDay !== undefined
      ? snap.wasScheduledDay
      : effectiveKind === 'routine' && Boolean(expectedRoutine) && !isRest;

  const completedMatchingLogs = allCompletedLogs.filter(
    (l) =>
      l.scheduleSnapshot?.wasScheduledRoutineMatch === true ||
      (Boolean(effectiveRoutineId) && l.routineId === effectiveRoutineId) ||
      (Boolean(histLog.scheduleOccurrenceId) && l.scheduleOccurrenceId === histLog.scheduleOccurrenceId)
  );

  return {
    ...baseState,
    schedulePosition: effectiveSchedulePos,
    weekday: effectiveWeekday,
    kind: effectiveKind,
    routineId: effectiveRoutineId,
    expectedRoutine,
    isScheduledRest: Boolean(isRest),
    isExpectedTrainingDay: Boolean(isTrainingDay),
    occurrenceId: histLog.scheduleOccurrenceId ?? baseState.occurrenceId,
    completedMatchingLogs,
    ...(snap.label ? { label: snap.label } : baseState.label ? { label: baseState.label } : {}),
    missingRoutineReference: Boolean(effectiveRoutineId && !expectedRoutine),
    archivedRoutineReference: false,
  };
}

export interface BuildProgramScheduleOptions {
  program: TrainingProgram | null | undefined;
  routines?: Map<string, Routine> | readonly Routine[] | null;
  logsByDate?: Map<string, SessionLog[]> | SessionLog[] | Record<string, SessionLog> | null;
  referenceToday?: Date | string;
  excludeLogId?: string;
}

/**
 * Pure schedule resolver supporting both rotation schedules (arbitrary cycle lengths with
 * carry-forward or strict-calendar semantics) and fixed 7-day weekly schedules.
 */
export function buildProgramScheduleResolver({
  program,
  routines,
  logsByDate,
  referenceToday = new Date(),
  excludeLogId,
}: BuildProgramScheduleOptions): ProgramScheduleResolver {
  const todayStr = normalizeTodayInput(referenceToday);
  const routineMap = new Map<string, Routine>();
  if (routines instanceof Map) {
    routines.forEach((r, id) => {
      if (r) routineMap.set(id, r);
    });
  } else if (Array.isArray(routines)) {
    routines.forEach((r) => {
      if (r && r.id) routineMap.set(r.id, r);
    });
  }

  const completedLogsByDate = indexLogsByDate(logsByDate, excludeLogId);

  if (!program || program.status === 'archived') {
    return {
      program: null,
      mode: null,
      todayStr,
      effectiveAnchorDate: null,
      cycleLength: null,
      nextPositionAfterToday: null,
      getDayState: () => null,
      getExpectedRoutineForDate: () => undefined,
      getNextScheduledSession: () => null,
      getAdherenceOccurrences: () => [],
    };
  }

  // WEEKLY SCHEDULE MODE
  if (program.schedule.mode === 'weekly') {
    const schedule = program.schedule;
    const dayConfigMap = new Map<WeekdayIndex, typeof schedule.days[number]>();
    schedule.days.forEach((d) => dayConfigMap.set(d.weekday, d));

    const getDayState = (targetDate: Date | string): ScheduledDayState | null => {
      const dateStr = normalizeDateInput(targetDate);
      if (!dateStr) return null;
      const weekday = getWeekdayForYMD(dateStr);
      const slot = dayConfigMap.get(weekday) ?? { weekday, kind: 'unassigned' as const };
      const routineId = slot.routineId ?? null;
      const routine = routineId ? routineMap.get(routineId) : undefined;
      const missingRoutineReference = Boolean(routineId && !routine);
      const archivedRoutineReference = Boolean(routine && routine.status === 'archived');
      const validRoutine = routine && routine.status !== 'archived' ? routine : undefined;
      const isRest = slot.kind === 'rest' || slot.kind === 'recovery' || validRoutine?.type === 'rest';
      const isTrainingDay = slot.kind === 'routine' && Boolean(validRoutine) && !isRest;
      const occurrenceId = slot.kind === 'unassigned'
        ? null
        : getScheduleOccurrenceId(program.id, schedule, dateStr, weekday);

      const allCompletedLogs = completedLogsByDate.get(dateStr) || EMPTY_LOGS;
      const completedMatchingLogs = isTrainingDay && validRoutine
        ? allCompletedLogs.filter((l) => l.routineId === validRoutine.id)
        : EMPTY_LOGS;

      return applyHistoricalScheduleSnapshot(
        {
          programId: program.id,
          mode: 'weekly',
          dateStr,
          schedulePosition: null,
          effectivePosition: null,
          weekday,
          kind: slot.kind,
          routineId,
          expectedRoutine: validRoutine,
          isScheduledRest: isRest,
          isExpectedTrainingDay: isTrainingDay,
          occurrenceId,
          completedMatchingLogs,
          allCompletedLogs,
          ...(slot.label ? { label: slot.label } : {}),
          ...(slot.note ? { note: slot.note } : {}),
          ...(missingRoutineReference ? { missingRoutineReference: true } : {}),
          ...(archivedRoutineReference ? { archivedRoutineReference: true } : {}),
        },
        allCompletedLogs,
        program,
        routineMap,
        todayStr
      );
    };

    const getExpectedRoutineForDate = (targetDate: Date | string): Routine | undefined => {
      return getDayState(targetDate)?.expectedRoutine;
    };

    const getNextScheduledSession = (fromDate: Date | string = todayStr): NextScheduledSession | null => {
      const startStr = normalizeDateInput(fromDate) ?? todayStr;
      for (let offset = 0; offset < 7; offset++) {
        const candidateStr = addDaysToYMD(startStr, offset);
        const state = getDayState(candidateStr);
        if (!state) continue;
        if (offset === 0 && (state.isExpectedTrainingDay || state.isScheduledRest)) {
          // If today is a training day already completed, keep checking or show today's state cleanly
          if (state.isExpectedTrainingDay && state.completedMatchingLogs.length === 0) {
            return {
              dateStr: candidateStr,
              isToday: true,
              schedulePosition: null,
              weekday: state.weekday,
              kind: state.kind,
              routine: state.expectedRoutine,
              occurrenceId: state.occurrenceId,
              label: state.label,
            };
          }
          if (state.isScheduledRest && state.allCompletedLogs.length === 0) {
            return {
              dateStr: candidateStr,
              isToday: true,
              schedulePosition: null,
              weekday: state.weekday,
              kind: state.kind,
              routine: state.expectedRoutine,
              occurrenceId: state.occurrenceId,
              label: state.label,
            };
          }
        }
        if (state.isExpectedTrainingDay && (offset > 0 || state.completedMatchingLogs.length === 0)) {
          return {
            dateStr: candidateStr,
            isToday: offset === 0,
            schedulePosition: null,
            weekday: state.weekday,
            kind: state.kind,
            routine: state.expectedRoutine,
            occurrenceId: state.occurrenceId,
            label: state.label,
          };
        }
      }
      return null;
    };

    const getAdherenceOccurrences = (startDate: string, endDate: string): AdherenceOccurrence[] => {
      if (!isValidCalendarDate(startDate) || !isValidCalendarDate(endDate) || startDate > endDate) {
        return [];
      }
      const cappedEnd = endDate > todayStr ? todayStr : endDate;
      if (startDate > cappedEnd) return [];
      const occurrences: AdherenceOccurrence[] = [];
      let curStr = startDate;
      while (curStr <= cappedEnd) {
        const state = getDayState(curStr);
        if (state && state.isExpectedTrainingDay && state.routineId && state.occurrenceId) {
          occurrences.push({
            dateStr: curStr,
            occurrenceId: state.occurrenceId,
            routineId: state.routineId,
            expectedRoutine: state.expectedRoutine,
            completed: state.completedMatchingLogs.length > 0,
            schedulePosition: null,
            weekday: state.weekday,
          });
        }
        curStr = addDaysToYMD(curStr, 1);
      }
      return occurrences;
    };

    return {
      program,
      mode: 'weekly',
      todayStr,
      effectiveAnchorDate: null,
      cycleLength: null,
      nextPositionAfterToday: null,
      getDayState,
      getExpectedRoutineForDate,
      getNextScheduledSession,
      getAdherenceOccurrences,
    };
  }

  // ROTATION SCHEDULE MODE
  const schedule = program.schedule;
  const cycleLength = Math.max(1, Math.min(28, Math.floor(schedule.cycleLength || 1)));
  const effectiveAnchor = isValidCalendarDate(schedule.anchorDate) ? schedule.anchorDate.trim() : todayStr;
  const progressionMode = schedule.progressionMode ?? 'carry_forward';

  const slotByPos = new Map<number, typeof schedule.slots[number]>();
  const firstPosByRoutineId = new Map<string, number>();
  const scheduledRoutineIds = new Set<string>();

  schedule.slots.forEach((slot) => {
    if (slot.position >= 1 && slot.position <= cycleLength && !slotByPos.has(slot.position)) {
      slotByPos.set(slot.position, slot);
      if (slot.routineId && slot.kind === 'routine') {
        scheduledRoutineIds.add(slot.routineId);
        if (!firstPosByRoutineId.has(slot.routineId)) {
          firstPosByRoutineId.set(slot.routineId, slot.position);
        }
      }
    }
  });

  const buildStateForPosition = (
    dateStr: string,
    scheduledPos: number,
    effectivePos: number,
    allCompletedLogs: SessionLog[]
  ): ScheduledDayState => {
    const slot = slotByPos.get(scheduledPos) ?? { position: scheduledPos, kind: 'rest' as const };
    const routineId = slot.routineId ?? null;
    const routine = routineId ? routineMap.get(routineId) : undefined;
    const missingRoutineReference = Boolean(routineId && !routine);
    const archivedRoutineReference = Boolean(routine && routine.status === 'archived');
    const validRoutine = routine && routine.status !== 'archived' ? routine : undefined;
    const isRest = slot.kind === 'rest' || slot.kind === 'recovery' || validRoutine?.type === 'rest';
    const isTrainingDay = slot.kind === 'routine' && Boolean(validRoutine) && !isRest;
    const occurrenceId = getScheduleOccurrenceId(program.id, schedule, dateStr, scheduledPos);
    const completedMatchingLogs = allCompletedLogs.filter((l) => scheduledRoutineIds.has(l.routineId));

    return applyHistoricalScheduleSnapshot(
      {
        programId: program.id,
        mode: 'rotation',
        dateStr,
        schedulePosition: scheduledPos,
        effectivePosition: effectivePos,
        weekday: getWeekdayForYMD(dateStr),
        kind: slot.kind,
        routineId,
        expectedRoutine: validRoutine,
        isScheduledRest: isRest,
        isExpectedTrainingDay: isTrainingDay,
        occurrenceId,
        completedMatchingLogs,
        allCompletedLogs,
        ...(slot.label ? { label: slot.label } : {}),
        ...(slot.note ? { note: slot.note } : {}),
        ...(missingRoutineReference ? { missingRoutineReference: true } : {}),
        ...(archivedRoutineReference ? { archivedRoutineReference: true } : {}),
      },
      allCompletedLogs,
      program,
      routineMap,
      todayStr
    );
  };

  // STRICT CALENDAR ROTATION MODE (missed days remain missed, position strictly by modulo from anchorDate)
  if (progressionMode === 'strict_calendar') {
    const getDayState = (targetDate: Date | string): ScheduledDayState | null => {
      const dateStr = normalizeDateInput(targetDate);
      if (!dateStr || dateStr < effectiveAnchor) return null;
      const pos = getRotationPositionForDate(effectiveAnchor, cycleLength, dateStr);
      const dayLogs = completedLogsByDate.get(dateStr) || EMPTY_LOGS;
      return buildStateForPosition(dateStr, pos, pos, dayLogs);
    };

    const todayPos = effectiveAnchor <= todayStr
      ? getRotationPositionForDate(effectiveAnchor, cycleLength, todayStr)
      : 1;
    const nextPositionAfterToday = (todayPos % cycleLength) + 1;

    return {
      program,
      mode: 'rotation',
      todayStr,
      effectiveAnchorDate: effectiveAnchor,
      cycleLength,
      nextPositionAfterToday,
      getDayState,
      getExpectedRoutineForDate: (d) => getDayState(d)?.expectedRoutine,
      getNextScheduledSession: (fromDate = todayStr) => {
        const startStr = normalizeDateInput(fromDate) ?? todayStr;
        const effectiveStart = startStr < effectiveAnchor ? effectiveAnchor : startStr;
        for (let offset = 0; offset < cycleLength; offset++) {
          const candidateStr = addDaysToYMD(effectiveStart, offset);
          const state = getDayState(candidateStr);
          if (!state) continue;
          if (state.isExpectedTrainingDay || (offset === 0 && state.isScheduledRest)) {
            return {
              dateStr: candidateStr,
              isToday: candidateStr === todayStr,
              schedulePosition: state.schedulePosition,
              weekday: state.weekday,
              kind: state.kind,
              routine: state.expectedRoutine,
              occurrenceId: state.occurrenceId,
              label: state.label,
            };
          }
        }
        return null;
      },
      getAdherenceOccurrences: (startDate, endDate) => {
        if (!isValidCalendarDate(startDate) || !isValidCalendarDate(endDate) || startDate > endDate) {
          return [];
        }
        const effectiveStart = startDate < effectiveAnchor ? effectiveAnchor : startDate;
        const cappedEnd = endDate > todayStr ? todayStr : endDate;
        if (effectiveStart > cappedEnd) return [];
        const occurrences: AdherenceOccurrence[] = [];
        let curStr = effectiveStart;
        while (curStr <= cappedEnd) {
          const state = getDayState(curStr);
          if (state && state.isExpectedTrainingDay && state.routineId && state.occurrenceId) {
            occurrences.push({
              dateStr: curStr,
              occurrenceId: state.occurrenceId,
              routineId: state.routineId,
              expectedRoutine: state.expectedRoutine,
              completed:
                state.completedMatchingLogs.length > 0 ||
                state.allCompletedLogs.some((l) => l.routineId === state.routineId),
              schedulePosition: state.schedulePosition,
              weekday: state.weekday,
            });
          }
          curStr = addDaysToYMD(curStr, 1);
        }
        return occurrences;
      },
    };
  }

  // CARRY-FORWARD ROTATION MODE (preserves exact existing GAINLOG 8-day progression while supporting arbitrary cycleLength)
  const completedRotationByDate = new Map<string, SessionLog[]>();
  completedLogsByDate.forEach((dayLogs, dateStr) => {
    if (dateStr < effectiveAnchor || dateStr > todayStr) return;
    const matching = dayLogs.filter((l) => {
      if (l.scheduleSnapshot && (!l.scheduleSnapshot.programId || l.scheduleSnapshot.programId === program.id)) {
        if (l.scheduleSnapshot.wasScheduledRoutineMatch) return true;
      }
      if (!scheduledRoutineIds.has(l.routineId)) return false;
      const r = routineMap.get(l.routineId);
      return !r || r.type !== 'rest';
    });
    if (matching.length > 0) {
      completedRotationByDate.set(dateStr, matching);
    }
  });

  const sortedActiveDates = Array.from(completedRotationByDate.keys()).sort();
  let activePtr = 0;

  const dayStatesMap = new Map<string, ScheduledDayState>();
  const carrySegments: { start: string; endBefore: string; scheduledPos: number }[] = [];

  let scheduledPos = 1;
  let nextPositionAfterToday = 1;

  if (effectiveAnchor <= todayStr) {
    let curStr = effectiveAnchor;
    while (curStr <= todayStr) {
      const slot = slotByPos.get(scheduledPos) ?? { position: scheduledPos, kind: 'rest' as const };
      const routine = slot.routineId ? routineMap.get(slot.routineId) : undefined;
      const validRoutine = routine && routine.status !== 'archived' ? routine : undefined;
      const isRest = slot.kind === 'rest' || slot.kind === 'recovery' || validRoutine?.type === 'rest';
      const isTraining = slot.kind === 'routine' && !isRest && Boolean(validRoutine);
      const dayAllLogs = completedLogsByDate.get(curStr) || EMPTY_LOGS;
      const dayCoreLogs = completedRotationByDate.get(curStr) || EMPTY_LOGS;

      if (curStr === todayStr) {
        let effectivePos = scheduledPos;
        if (dayCoreLogs.length > 0) {
          const lastLog = dayCoreLogs[dayCoreLogs.length - 1];
          const matchedPos =
            firstPosByRoutineId.get(lastLog.routineId) ??
            lastLog.scheduleSnapshot?.schedulePosition ??
            undefined;
          if (matchedPos !== undefined && matchedPos !== null) {
            effectivePos = matchedPos;
          }
        }
        dayStatesMap.set(curStr, buildStateForPosition(curStr, scheduledPos, effectivePos, dayAllLogs));
        nextPositionAfterToday = (effectivePos % cycleLength) + 1;
        break;
      }

      if (dayCoreLogs.length > 0) {
        dayStatesMap.set(curStr, buildStateForPosition(curStr, scheduledPos, scheduledPos, dayAllLogs));
        const lastLog = dayCoreLogs[dayCoreLogs.length - 1];
        const completedPos =
          firstPosByRoutineId.get(lastLog.routineId) ??
          lastLog.scheduleSnapshot?.schedulePosition ??
          scheduledPos;
        scheduledPos = (completedPos % cycleLength) + 1;
        curStr = addDaysToYMD(curStr, 1);
      } else if (isRest || !isTraining) {
        dayStatesMap.set(curStr, buildStateForPosition(curStr, scheduledPos, scheduledPos, dayAllLogs));
        scheduledPos = (scheduledPos % cycleLength) + 1;
        curStr = addDaysToYMD(curStr, 1);
      } else {
        while (activePtr < sortedActiveDates.length && sortedActiveDates[activePtr] <= curStr) {
          activePtr++;
        }
        const nextActive =
          activePtr < sortedActiveDates.length && sortedActiveDates[activePtr] < todayStr
            ? sortedActiveDates[activePtr]
            : todayStr;
        carrySegments.push({
          start: curStr,
          endBefore: nextActive,
          scheduledPos,
        });
        curStr = nextActive;
      }
    }
  }

  const findCarryPosition = (dateStr: string): number | null => {
    let lo = 0;
    let hi = carrySegments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = carrySegments[mid];
      if (dateStr < seg.start) hi = mid - 1;
      else if (dateStr >= seg.endBefore) lo = mid + 1;
      else return seg.scheduledPos;
    }
    return null;
  };

  const getDayState = (targetDate: Date | string): ScheduledDayState | null => {
    const dateStr = normalizeDateInput(targetDate);
    if (!dateStr || dateStr < effectiveAnchor) return null;

    if (dateStr <= todayStr) {
      const direct = dayStatesMap.get(dateStr);
      if (direct) return direct;
      const carryPos = findCarryPosition(dateStr);
      if (carryPos !== null) {
        const dayAllLogs = completedLogsByDate.get(dateStr) || EMPTY_LOGS;
        return buildStateForPosition(dateStr, carryPos, carryPos, dayAllLogs);
      }
      return null;
    }

    // Future projection
    let futurePos: number;
    if (effectiveAnchor > todayStr) {
      const diff = diffCalendarDaysYMD(dateStr, effectiveAnchor);
      futurePos = (((diff % cycleLength) + cycleLength) % cycleLength) + 1;
    } else {
      const daysBeyond = diffCalendarDaysYMD(dateStr, todayStr);
      futurePos = ((nextPositionAfterToday - 1 + (daysBeyond - 1)) % cycleLength) + 1;
    }
    return buildStateForPosition(dateStr, futurePos, futurePos, EMPTY_LOGS);
  };

  const getExpectedRoutineForDate = (targetDate: Date | string): Routine | undefined => {
    return getDayState(targetDate)?.expectedRoutine;
  };

  const getNextScheduledSession = (fromDate: Date | string = todayStr): NextScheduledSession | null => {
    const startStr = normalizeDateInput(fromDate) ?? todayStr;
    const effectiveStart = startStr < effectiveAnchor ? effectiveAnchor : startStr;
    const state = getDayState(effectiveStart);
    if (state) {
      return {
        dateStr: effectiveStart,
        isToday: effectiveStart === todayStr,
        schedulePosition: state.effectivePosition ?? state.schedulePosition,
        weekday: state.weekday,
        kind: state.kind,
        routine: state.expectedRoutine,
        occurrenceId: state.occurrenceId,
        label: state.label,
      };
    }
    return null;
  };

  const getAdherenceOccurrences = (startDate: string, endDate: string): AdherenceOccurrence[] => {
    if (!isValidCalendarDate(startDate) || !isValidCalendarDate(endDate) || startDate > endDate) {
      return [];
    }
    const effectiveStart = startDate < effectiveAnchor ? effectiveAnchor : startDate;
    const cappedEnd = endDate > todayStr ? todayStr : endDate;
    if (effectiveStart > cappedEnd) return [];

    const occurrences: AdherenceOccurrence[] = [];
    let curStr = effectiveStart;
    while (curStr <= cappedEnd) {
      const state = getDayState(curStr);
      if (state && state.isExpectedTrainingDay && state.routineId && state.occurrenceId) {
        occurrences.push({
          dateStr: curStr,
          occurrenceId: state.occurrenceId,
          routineId: state.routineId,
          expectedRoutine: state.expectedRoutine,
          completed:
            state.completedMatchingLogs.length > 0 ||
            state.allCompletedLogs.some((l) => l.routineId === state.routineId),
          schedulePosition: state.schedulePosition,
          weekday: state.weekday,
        });
      }
      curStr = addDaysToYMD(curStr, 1);
    }
    return occurrences;
  };

  return {
    program,
    mode: 'rotation',
    todayStr,
    effectiveAnchorDate: effectiveAnchor,
    cycleLength,
    nextPositionAfterToday,
    getDayState,
    getExpectedRoutineForDate,
    getNextScheduledSession,
    getAdherenceOccurrences,
  };
}
