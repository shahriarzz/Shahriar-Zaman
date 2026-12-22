import { parseISO, isValid } from 'date-fns';
import {
  SessionLog,
  SetLog,
  ExerciseLoadMode,
  Routine,
  LegacyWorkout
} from '../types/fitness';
import { CYCLE_LENGTH, dk, isValidCalendarDate } from './calculations/dateHelpers';
import { normalizeWeightEntry, parseStrictReps, parseStrictWeight } from './calculations/sanitizers';

export {
  CYCLE_LENGTH,
  dk,
  formatDateStr,
  isValidCalendarDate,
  resolveLocalCalendarDate,
  getRollingDateRange,
  getPreviousDateRange,
  getAdjustedCycleStart,
  getCycleDay,
  getRelativeTimeString,
} from './calculations/dateHelpers';
export type { DateRange } from './calculations/dateHelpers';

export {
  BODY_WEIGHT_LIMITS,
  sanitizeTimestamp,
  parseStrictBoolean,
  MIN_ASSIGNMENT_SETS,
  MAX_ASSIGNMENT_SETS,
  DEFAULT_ASSIGNMENT_SETS,
  sanitizeWorkoutSetCount,
  VALID_SET_TYPES,
  VALID_TRACKING_MODES,
  VALID_LATERALITY_VALUES,
  VALID_EQUIPMENT_CATEGORIES,
  VALID_MUSCLE_GROUPS,
  parseStrictWeight,
  parseStrictReps,
  parseStrictRpe,
  parseStrictRir,
  parseStrictDurationSeconds,
  parseStrictDistanceMeters,
  sanitizeSetType,
  sanitizeSetLog,
  sanitizeSetPrescription,
  normalizeLegacyEquipmentToCategories,
  sanitizeMuscleGroupList,
  sanitizeExerciseSnapshot,
  sanitizeSessionLog,
  sanitizeExerciseDefinition,
  sanitizeRoutineExercise,
  sanitizeRoutine,
  sanitizeProgramSchedule,
  sanitizeTrainingProgram,
  sanitizeWorkout,
  normalizeWeightEntry,
  sanitizeDeletedWeightDatesMap,
  sanitizeAppState,
} from './calculations/sanitizers';
export type { RawSetLog, RawSessionLogInput } from './calculations/sanitizers';

/**
 * Single canonical predicate determining if a SessionLog is a completed workout session.
 * Used consistently across all analytics, adherence, streaks, frequencies, and lifetime summaries.
 * Strict invariant: runtime predicate checks exclusively for complete === true.
 * Legacy inferencing is performed exclusively in migration/sanitization.
 */
export function isCompletedSession(log: Partial<SessionLog> | null | undefined): boolean {
  return log?.complete === true;
}

/**
 * Canonical sorting rule for historical SessionLogs:
 * Primary: Date descending (newest date first)
 * Secondary: ID descending
 */
export function getSortedLogsDescending(logs: Record<string, SessionLog> | SessionLog[] | null | undefined): SessionLog[] {
  if (!logs) return [];
  const logArray = Array.isArray(logs) ? logs : Object.values(logs);
  return [...logArray].sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.id || '').localeCompare(a.id || '');
  });
}

/**
 * Canonical filter for completed sets (done === true invariant).
 * Only done === true sets count as performed training data.
 */
export function getCompletedSets(setsOrLog: SetLog[] | SessionLog | null | undefined): SetLog[] {
  if (!setsOrLog) return [];
  if (Array.isArray(setsOrLog)) {
    return setsOrLog.filter(s => s && s.done);
  }
  // If a session log is passed, aggregate all completed sets across exercises
  if (setsOrLog.sets && typeof setsOrLog.sets === 'object') {
    const allSets: SetLog[] = [];
    Object.values(setsOrLog.sets).forEach(exSets => {
      if (Array.isArray(exSets)) {
        exSets.forEach(s => {
          if (s && s.done) allSets.push(s);
        });
      }
    });
    return allSets;
  }
  return [];
}

/**
 * Calculates standard external-load tonnage (weight × reps in kg) for a single set.
 * Invariant: only done === true sets with loadMode === 'external' contribute to external tonnage.
 * Warmup sets (`setType === 'warmup'`) are excluded from working training volume by default.
 */
export function calculateSetVolume(
  set: Partial<SetLog> | null | undefined,
  loadMode: ExerciseLoadMode = 'external',
  options?: { includeWarmup?: boolean }
): number {
  if (!set || !set.done || loadMode !== 'external') return 0;
  if (!options?.includeWarmup && set.setType === 'warmup') return 0;
  const w = parseStrictWeight(set.weight, 0.0001, 5000);
  const r = parseStrictReps(set.reps, 1, 1000);
  if (w === null || r === null) return 0;
  const vol = w * r;
  return Number.isFinite(vol) ? vol : 0;
}

/**
 * Calculates total standard external-load volume across an array of sets.
 * Invariant: only done === true sets with loadMode === 'external' count (excluding warmup by default).
 */
export function calculateSetsVolume(
  sets: (Partial<SetLog> | null | undefined)[] | null | undefined,
  loadMode: ExerciseLoadMode = 'external',
  options?: { includeWarmup?: boolean }
): number {
  if (!Array.isArray(sets) || sets.length === 0 || loadMode !== 'external') return 0;
  return sets.reduce((total, s) => total + calculateSetVolume(s, loadMode, options), 0);
}

/**
 * Canonical set-row count breakdown.
 * - completedSetRows: all completed set rows (done: true), including warm-ups.
 * - completedWorkingSets: completed non-warmup working sets (done: true && setType !== 'warmup').
 * - eligibleSetRows: all valid logged set rows (both done: true and done: false) used as completion denominators.
 */
export interface SetRowCounts {
  completedSetRows: number;
  completedWorkingSets: number;
  eligibleSetRows: number;
}

export function countSetRows(
  sets: (Partial<SetLog> | null | undefined)[] | null | undefined
): SetRowCounts {
  if (!Array.isArray(sets) || sets.length === 0) {
    return { completedSetRows: 0, completedWorkingSets: 0, eligibleSetRows: 0 };
  }
  let completedSetRows = 0;
  let completedWorkingSets = 0;
  let eligibleSetRows = 0;
  for (let i = 0; i < sets.length; i++) {
    const s = sets[i];
    if (!s) continue;
    eligibleSetRows++;
    if (s.done) {
      completedSetRows++;
      if (s.setType !== 'warmup') {
        completedWorkingSets++;
      }
    }
  }
  return { completedSetRows, completedWorkingSets, eligibleSetRows };
}

export function countSessionSetRows(
  log: Pick<SessionLog, 'sets'> | null | undefined
): SetRowCounts {
  if (!log || !log.sets || typeof log.sets !== 'object') {
    return { completedSetRows: 0, completedWorkingSets: 0, eligibleSetRows: 0 };
  }
  let completedSetRows = 0;
  let completedWorkingSets = 0;
  let eligibleSetRows = 0;
  const entries = Object.values(log.sets);
  for (let i = 0; i < entries.length; i++) {
    const c = countSetRows(entries[i]);
    completedSetRows += c.completedSetRows;
    completedWorkingSets += c.completedWorkingSets;
    eligibleSetRows += c.eligibleSetRows;
  }
  return { completedSetRows, completedWorkingSets, eligibleSetRows };
}

/**
 * Calculates Estimated 1RM (e1RM) using the standard Epley formula:
 * e1RM = weight * (1 + reps / 30) for reps > 1, or weight for reps === 1.
 * Capped at 30 reps for realism.
 * Invariant: weight and reps must be strictly positive and finite.
 */
export function calculateE1RM(weight: number | string, reps: number | string): number {
  const w = parseStrictWeight(weight, 0.0001, 5000);
  const r = parseStrictReps(reps, 1, 1000);

  if (w === null || r === null) return 0;
  if (r === 1) return Math.round(w * 10) / 10;

  const effectiveReps = Math.min(r, 30);
  const e1rm = w * (1 + effectiveReps / 30);
  return Number.isFinite(e1rm) ? Math.round(e1rm * 10) / 10 : 0;
}

export interface CycleScheduleDayState {
  /** Scheduled / carried-forward cycle day for this calendar date (1..8) */
  scheduledCycleDay: number;
  /** Effective cycle day for selectors/UI (matches scheduledCycleDay unless overridden today by a completed out-of-order core workout) */
  effectiveCycleDay: number;
  isScheduledRest: boolean;
  isExpectedCore: boolean;
  completedCoreLogs: SessionLog[];
  expectedWorkout: Routine | LegacyWorkout | undefined;
}

export interface CycleScheduleResolver {
  effectiveStart: string;
  todayStr: string;
  nextDayAfterToday: number;
  getCycleDayForDate: (targetDate: Date | string) => number;
  getDayState: (targetDate: Date | string) => CycleScheduleDayState | null;
}

export interface BuildCycleScheduleOptions {
  cycleStart?: string | null;
  referenceToday?: Date | string;
  coreWorkoutByCycleDayMap?: Map<number, Routine | LegacyWorkout> | Map<string, Routine | LegacyWorkout> | (Routine | LegacyWorkout)[] | null;
  logsByDate?: Map<string, SessionLog[]> | SessionLog[] | Record<string, SessionLog> | null;
  excludeLogId?: string;
}

const EMPTY_SESSION_LOGS: SessionLog[] = [];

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

function normalizeToDateStr(input: Date | string | undefined): string {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (isValidCalendarDate(trimmed)) return trimmed;
    const parsed = parseISO(trimmed);
    return isValid(parsed) ? dk(parsed) : dk();
  }
  if (input instanceof Date && isValid(input)) {
    return dk(input);
  }
  return dk();
}

export function buildCycleScheduleResolver({
  cycleStart,
  referenceToday = new Date(),
  coreWorkoutByCycleDayMap,
  logsByDate,
  excludeLogId
}: BuildCycleScheduleOptions): CycleScheduleResolver {
  const todayStr = normalizeToDateStr(referenceToday);
  const effectiveStart = isValidCalendarDate(cycleStart) ? cycleStart.trim() : todayStr;

  const coreWorkoutByDay = new Map<number, Routine | LegacyWorkout>();
  const coreWorkoutById = new Map<string, Routine | LegacyWorkout>();
  const coreCycleDayById = new Map<string, number>();

  if (coreWorkoutByCycleDayMap) {
    const registerCoreWorkout = (w: Routine | LegacyWorkout | undefined | null, explicitDay?: number) => {
      if (!w) return;
      const isLegacy = 'exercises' in w;
      const isCore = isLegacy ? w.isCore === true : explicitDay !== undefined;
      if (!isCore) return;
      const day = explicitDay !== undefined ? explicitDay : (isLegacy ? w.cycleDay : undefined);
      if (typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= CYCLE_LENGTH) {
        if (!coreWorkoutByDay.has(day)) {
          coreWorkoutByDay.set(day, w);
        }
        if (w.id) {
          coreWorkoutById.set(w.id, w);
          if (!coreCycleDayById.has(w.id)) {
            coreCycleDayById.set(w.id, day);
          }
        }
      }
    };

    if (Array.isArray(coreWorkoutByCycleDayMap)) {
      coreWorkoutByCycleDayMap.forEach(w => registerCoreWorkout(w));
    } else if (coreWorkoutByCycleDayMap instanceof Map) {
      coreWorkoutByCycleDayMap.forEach((w, key) => {
        if (typeof key === 'number') {
          registerCoreWorkout(w, key);
        } else {
          registerCoreWorkout(w);
        }
      });
    }
  }

  const isExplicitCoreMap = coreWorkoutByDay.size > 0;

  // Normalize completed core training logs per calendar date
  const completedCoreByDate = new Map<string, SessionLog[]>();
  const addLogIfCompletedCore = (log: SessionLog | null | undefined) => {
    if (!log || !isCompletedSession(log) || !log.date || log.date < effectiveStart || log.date > todayStr) {
      return;
    }
    if (excludeLogId && log.id === excludeLogId) return;
    const coreWo = log.routineId ? coreWorkoutById.get(log.routineId) : undefined;
    if (!coreWo || coreWo.type === 'rest') return;
    const list = completedCoreByDate.get(log.date);
    if (list) {
      list.push(log);
    } else {
      completedCoreByDate.set(log.date, [log]);
    }
  };

  if (logsByDate instanceof Map) {
    logsByDate.forEach(dayLogs => {
      if (Array.isArray(dayLogs)) {
        dayLogs.forEach(addLogIfCompletedCore);
      }
    });
  } else if (Array.isArray(logsByDate)) {
    logsByDate.forEach(addLogIfCompletedCore);
  } else if (logsByDate && typeof logsByDate === 'object') {
    Object.values(logsByDate).forEach(addLogIfCompletedCore);
  }

  completedCoreByDate.forEach(list => {
    if (list.length > 1) {
      list.sort((a, b) => {
        const ua = Number(a.updatedAt) || 0;
        const ub = Number(b.updatedAt) || 0;
        if (ua !== ub) return ua - ub;
        return (a.id || '').localeCompare(b.id || '');
      });
    }
  });

  const sortedActiveCoreDates = Array.from(completedCoreByDate.keys()).sort();
  let activeDatePtr = 0;

  const dayStatesMap = new Map<string, CycleScheduleDayState>();
  const carrySegments: { start: string; endBefore: string; state: CycleScheduleDayState }[] = [];

  let scheduledDay = 1;
  let nextDayAfterToday = 1;

  if (effectiveStart <= todayStr) {
    let curStr = effectiveStart;

    while (curStr <= todayStr) {
      const scheduledWo = coreWorkoutByDay.get(scheduledDay);
      const isScheduledRest = scheduledWo
        ? scheduledWo.type === 'rest'
        : (!isExplicitCoreMap && (scheduledDay === 4 || scheduledDay === 8));
      const isExpectedCore = scheduledWo
        ? scheduledWo.type !== 'rest'
        : (!isExplicitCoreMap && !isScheduledRest);

      const completedCoreLogs = completedCoreByDate.get(curStr) || EMPTY_SESSION_LOGS;

      if (curStr === todayStr) {
        let effectiveCycleDay = scheduledDay;
        if (completedCoreLogs.length > 0) {
          const lastCoreLog = completedCoreLogs[completedCoreLogs.length - 1];
          const lastCoreId = lastCoreLog.routineId || (lastCoreLog as { workoutId?: string }).workoutId;
          const mappedDay = lastCoreId ? coreCycleDayById.get(lastCoreId) : undefined;
          if (mappedDay) {
            effectiveCycleDay = mappedDay;
          }
        }
        dayStatesMap.set(curStr, {
          scheduledCycleDay: scheduledDay,
          effectiveCycleDay,
          isScheduledRest,
          isExpectedCore,
          completedCoreLogs,
          expectedWorkout: scheduledWo
        });
        nextDayAfterToday = (effectiveCycleDay % CYCLE_LENGTH) + 1;
        break;
      }

      // curStr < todayStr (historical date)
      if (completedCoreLogs.length > 0) {
        dayStatesMap.set(curStr, {
          scheduledCycleDay: scheduledDay,
          effectiveCycleDay: scheduledDay,
          isScheduledRest,
          isExpectedCore,
          completedCoreLogs,
          expectedWorkout: scheduledWo
        });
        const lastCoreLog = completedCoreLogs[completedCoreLogs.length - 1];
        const lastCoreId = lastCoreLog.routineId || (lastCoreLog as { workoutId?: string }).workoutId;
        const completedDay = (lastCoreId ? coreCycleDayById.get(lastCoreId) : undefined) || scheduledDay;
        scheduledDay = (completedDay % CYCLE_LENGTH) + 1;
        curStr = addDaysToYMD(curStr, 1);
      } else if (isScheduledRest || !isExpectedCore) {
        // Recovery / unmapped slots advance naturally without requiring a log
        dayStatesMap.set(curStr, {
          scheduledCycleDay: scheduledDay,
          effectiveCycleDay: scheduledDay,
          isScheduledRest,
          isExpectedCore,
          completedCoreLogs: EMPTY_SESSION_LOGS,
          expectedWorkout: scheduledWo
        });
        scheduledDay = (scheduledDay % CYCLE_LENGTH) + 1;
        curStr = addDaysToYMD(curStr, 1);
      } else {
        // Missed core training day -> carries forward unchanged until next completed core log date (< todayStr) or todayStr
        while (activeDatePtr < sortedActiveCoreDates.length && sortedActiveCoreDates[activeDatePtr] <= curStr) {
          activeDatePtr++;
        }
        const nextActive =
          activeDatePtr < sortedActiveCoreDates.length && sortedActiveCoreDates[activeDatePtr] < todayStr
            ? sortedActiveCoreDates[activeDatePtr]
            : todayStr;

        carrySegments.push({
          start: curStr,
          endBefore: nextActive,
          state: {
            scheduledCycleDay: scheduledDay,
            effectiveCycleDay: scheduledDay,
            isScheduledRest: false,
            isExpectedCore: true,
            completedCoreLogs: EMPTY_SESSION_LOGS,
            expectedWorkout: scheduledWo
          }
        });
        curStr = nextActive;
      }
    }
  }

  const getDayState = (targetDate: Date | string): CycleScheduleDayState | null => {
    const targetStr = normalizeToDateStr(targetDate);
    if (targetStr < effectiveStart || targetStr > todayStr) return null;

    const direct = dayStatesMap.get(targetStr);
    if (direct) return direct;

    // Binary search carrySegments (sorted, non-overlapping [start, endBefore))
    let lo = 0;
    let hi = carrySegments.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const seg = carrySegments[mid];
      if (targetStr < seg.start) {
        hi = mid - 1;
      } else if (targetStr >= seg.endBefore) {
        lo = mid + 1;
      } else {
        return seg.state;
      }
    }
    return null;
  };

  const getCycleDayForDate = (targetDate: Date | string): number => {
    const targetStr = normalizeToDateStr(targetDate);
    if (targetStr < effectiveStart) {
      return 0;
    }
    if (targetStr <= todayStr) {
      return getDayState(targetStr)?.effectiveCycleDay ?? 0;
    }
    // Future date projection
    if (effectiveStart > todayStr) {
      const diffFromFutureStart = diffCalendarDaysYMD(targetStr, effectiveStart);
      return ((diffFromFutureStart % CYCLE_LENGTH) + CYCLE_LENGTH) % CYCLE_LENGTH + 1;
    }
    const daysBeyondToday = diffCalendarDaysYMD(targetStr, todayStr);
    return ((nextDayAfterToday - 1 + (daysBeyondToday - 1)) % CYCLE_LENGTH) + 1;
  };

  return {
    effectiveStart,
    todayStr,
    nextDayAfterToday,
    getCycleDayForDate,
    getDayState
  };
}

export function getSortedWeightEntries(
  weightLog: Record<string, number | { weight: number; updatedAt?: number }> | undefined | null,
  maxDateStr?: string
): [string, number][] {
  if (!weightLog) return [];
  const entries: [string, number][] = [];
  const capDate = maxDateStr || dk();
  Object.entries(weightLog).forEach(([date, val]) => {
    if (capDate && date > capDate) return;
    const norm = normalizeWeightEntry(val);
    if (norm && !isNaN(norm.weight) && norm.weight > 0) {
      entries.push([date, norm.weight]);
    }
  });
  return entries.sort((a, b) => b[0].localeCompare(a[0]));
}

export interface SparklineData {
  sorted: [string, number][];
  weights: number[];
  min: number;
  max: number;
  observedMin: number;
  observedMax: number;
  range: number;
  w: number;
}

export function getWeightSparklineData(
  weightLog: Record<string, number | { weight: number; updatedAt?: number }> | undefined | null,
  maxDateStr?: string
): SparklineData | null {
  if (!weightLog) return null;
  const raw: [string, number][] = [];
  const capDate = maxDateStr || dk();
  Object.entries(weightLog).forEach(([date, val]) => {
    if (capDate && date > capDate) return;
    const norm = normalizeWeightEntry(val);
    if (norm && !isNaN(norm.weight) && norm.weight > 0) {
      raw.push([date, norm.weight]);
    }
  });
  if (raw.length <= 1) return null;
  const sorted = [...raw].sort((a, b) => a[0].localeCompare(b[0])).slice(-8);
  const weights = sorted.map(e => e[1]);
  const observedMin = Math.min(...weights);
  const observedMax = Math.max(...weights);
  const min = observedMin - 0.5;
  const max = observedMax + 0.5;
  const range = max - min || 1;
  const w = sorted.length > 1 ? 100 / (sorted.length - 1) : 100;
  return { sorted, weights, min, max, observedMin, observedMax, range, w };
}

/**
 * Compact weight formatter for tonnage and volume metrics.
 * 846 -> "846"
 * 1200 -> "1.2k"
 * 124600 -> "124.6k"
 * 1300000 -> "1.3M"
 */
export function formatCompactWeight(value: number): string {
  if (!Number.isFinite(value) || value <= 0) return '0';
  if (value < 1000) {
    return Math.round(value).toLocaleString();
  }
  if (value >= 1_000_000) {
    const millions = value / 1_000_000;
    const formatted = millions.toFixed(1);
    return `${formatted.endsWith('.0') ? formatted.slice(0, -2) : formatted}M`;
  }
  const thousands = value / 1000;
  const formatted = thousands.toFixed(1);
  return `${formatted.endsWith('.0') ? formatted.slice(0, -2) : formatted}k`;
}
