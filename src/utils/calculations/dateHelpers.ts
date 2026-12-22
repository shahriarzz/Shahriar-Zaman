import { format, differenceInCalendarDays, parseISO, subDays, isValid } from 'date-fns';

export const CYCLE_LENGTH = 8;

/**
 * Standard date key formatter: YYYY-MM-DD
 */
export function dk(d: Date = new Date()): string {
  return format(d, 'yyyy-MM-dd');
}

/**
 * Formats a YYYY-MM-DD date string to a localized short format (e.g. "Oct 24")
 */
export function formatDateStr(dateStr: string): string {
  try {
    const parts = dateStr.split('-');
    if (parts.length !== 3) return dateStr;
    const date = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  } catch {
    return dateStr;
  }
}

/**
 * Strictly validates that a value is a valid YYYY-MM-DD calendar date string.
 * Enforces:
 * - Must be string.
 * - Must match exact /^\d{4}-\d{2}-\d{2}$/ format.
 * - Must parse to a valid Date object.
 * - Re-formatting must match input exactly (rejects calendar rollovers like '2026-02-31').
 */
export function isValidCalendarDate(dateStr: unknown): dateStr is string {
  if (typeof dateStr !== 'string') return false;
  const trimmed = dateStr.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return false;
  const parsed = parseISO(trimmed);
  if (!isValid(parsed)) return false;
  return format(parsed, 'yyyy-MM-dd') === trimmed;
}

export interface DateRange {
  start: string;
  end: string;
}

/**
 * Resolves a local calendar Date safely from Date | string without timezone drift.
 */
export function resolveLocalCalendarDate(input: Date | string = new Date()): Date {
  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (isValidCalendarDate(trimmed)) {
      return parseISO(trimmed);
    }
    return new Date();
  }
  return input instanceof Date && isValid(input) ? input : new Date();
}

/**
 * Returns a rolling date range [today - (days - 1), today]
 */
export function getRollingDateRange(now: Date | string = new Date(), days: number): DateRange {
  const validNow = resolveLocalCalendarDate(now);
  const safeDays = Number.isFinite(days) ? Math.max(1, Math.floor(days)) : 1;
  const endStr = dk(validNow);
  const startStr = dk(subDays(validNow, safeDays - 1));
  return { start: startStr, end: endStr };
}

/**
 * Returns the preceding date range of identical length prior to currentRangeStart
 */
export function getPreviousDateRange(currentRangeStart: string, days: number): DateRange {
  const validStart = isValidCalendarDate(currentRangeStart)
    ? parseISO(currentRangeStart.trim())
    : new Date();
  const safeDays = Number.isFinite(days) ? Math.max(1, Math.floor(days)) : 1;
  const prevEnd = subDays(validStart, 1);
  const prevStart = subDays(validStart, safeDays);
  return { start: dk(prevStart), end: dk(prevEnd) };
}

export function getAdjustedCycleStart(workoutCycleDay: number, referenceDate: Date | string = new Date()): string {
  const ref = typeof referenceDate === 'string' ? parseISO(referenceDate) : referenceDate;
  const validRef = isValid(ref) ? ref : new Date();
  const adjusted = subDays(validRef, workoutCycleDay - 1);
  return format(adjusted, 'yyyy-MM-dd');
}

/**
 * Calculates the protocol cycle day (1-8) for a given target date based on canonical cycleStart anchor.
 * Fallback is fully deterministic: if cycleStart is missing or invalid, anchors to target date (Day 1).
 */
export function getCycleDay(cycleStart: string | undefined | null, targetDate: Date | string = new Date()): number {
  const targetParsed = typeof targetDate === 'string' ? parseISO(targetDate) : targetDate;
  const target = isValid(targetParsed) ? targetParsed : new Date();
  
  let start: Date;
  if (isValidCalendarDate(cycleStart)) {
    start = parseISO(cycleStart);
  } else {
    // Deterministic fallback: anchor to supplied targetDate
    start = target;
  }
  
  const diff = differenceInCalendarDays(target, start);
  return (((diff % CYCLE_LENGTH) + CYCLE_LENGTH) % CYCLE_LENGTH) + 1;
}

export function getRelativeTimeString(startTime: number, now: number = Date.now()): string {
  if (!Number.isFinite(startTime) || startTime <= 0) return 'recently';
  // Clamp or explicitly handle future timestamps so it cannot display negative minutes ago
  if (startTime > now) return 'just now';
  const elapsedMin = Math.floor((now - startTime) / 60000);
  if (elapsedMin < 1) return 'just now';
  return elapsedMin < 60 
    ? `${elapsedMin} min ago` 
    : `${Math.floor(elapsedMin / 60)}h ago`;
}
