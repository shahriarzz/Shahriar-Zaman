import {
  format,
  parseISO,
  differenceInCalendarDays,
  isValid,
} from 'date-fns';
import {
  SessionLog,
  ExerciseLoadMode,
  ExerciseSnapshot,
} from '../../types/fitness';
import {
  isCompletedSession,
  isValidCalendarDate,
  resolveLocalCalendarDate,
} from '../fitnessCalculations';
import {
  MuscleCategory,
  MUSCLE_CATEGORIES,
  MOVEMENT_PATTERNS,
  MovementPatternCategory,
  ResolvedExerciseMeta,
  formatEquipmentSummary,
  mapTargetToCategory,
  isValidExerciseLoadMode,
  isValidMovementPattern,
  isValidTrackingMode,
} from '../exerciseResolver';
import type { RepBandKey } from './types';

export function computeCalendarTrainingStreakFromDates(datesSet: Set<string>, referenceDate: Date = new Date()): number {
  if (datesSet.size === 0) return 0;

  let streak = 0;
  const checkDate = new Date(referenceDate);

  const formatDate = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const r = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${r}`;
  };

  let checkStr = formatDate(checkDate);

  if (!datesSet.has(checkStr)) {
    checkDate.setDate(checkDate.getDate() - 1);
    checkStr = formatDate(checkDate);
    if (!datesSet.has(checkStr)) {
      return 0;
    }
  }

  while (datesSet.has(formatDate(checkDate))) {
    streak++;
    checkDate.setDate(checkDate.getDate() - 1);
  }
  return streak;
}

/**
 * Canonical Calendar Days Training Streak:
 * Strictly counts unbroken consecutive calendar dates on which at least one completed session occurred.
 * This measures daily training frequency regardless of split or rest schedule.
 */
export function computeCalendarTrainingStreak(logs: SessionLog[], referenceDate: Date = new Date()): number {
  const todayStr = format(resolveLocalCalendarDate(referenceDate), 'yyyy-MM-dd');
  const datesSet = new Set<string>();
  for (let i = 0; i < logs.length; i++) {
    const l = logs[i];
    if (l && isValidCalendarDate(l.date) && l.date <= todayStr && isCompletedSession(l)) {
      datesSet.add(l.date);
    }
  }
  return computeCalendarTrainingStreakFromDates(datesSet, referenceDate);
}

export const computeConsecutiveDaysStreak = computeCalendarTrainingStreak;

/**
 * Internal helper to calculate longest consecutive workout day streak
 * from sorted ascending distinct completed session dates.
 */
export function computeLongestStreakFromDates(distinctDatesAscending: string[]): number {
  if (distinctDatesAscending.length === 0) return 0;

  let longestStreak = 0;
  let tempStreak = 0;
  let prevDateObj: Date | null = null;

  for (let i = 0; i < distinctDatesAscending.length; i++) {
    const curDateObj = parseISO(distinctDatesAscending[i]);
    if (isValid(curDateObj)) {
      if (!prevDateObj) {
        tempStreak = 1;
      } else {
        const diff = differenceInCalendarDays(curDateObj, prevDateObj);
        if (diff === 1) {
          tempStreak++;
        } else if (diff > 1) {
          tempStreak = 1;
        }
      }
      if (tempStreak > longestStreak) {
        longestStreak = tempStreak;
      }
      prevDateObj = curDateObj;
    }
  }

  return longestStreak;
}

export function createEmptyMuscleCategoryRecord(): Record<MuscleCategory, number> {
  const rec = {} as Record<MuscleCategory, number>;
  MUSCLE_CATEGORIES.forEach(cat => {
    rec[cat] = 0;
  });
  return rec;
}

export const ALL_MOVEMENT_PATTERN_CATEGORIES: readonly MovementPatternCategory[] = [
  ...MOVEMENT_PATTERNS,
  'unclassified'
] as const;

export function createEmptyMovementPatternRecord(): Record<MovementPatternCategory, number> {
  const rec = {} as Record<MovementPatternCategory, number>;
  ALL_MOVEMENT_PATTERN_CATEGORIES.forEach(p => {
    rec[p] = 0;
  });
  return rec;
}

export function getRepBandKey(reps: number): RepBandKey | null {
  if (!Number.isInteger(reps) || reps < 1 || reps > 20) return null;
  if (reps <= 5) return '1-5';
  if (reps <= 10) return '6-10';
  if (reps <= 15) return '11-15';
  return '16-20';
}

export function buildResolvedMetaFromSnapshot(
  snapshot: ExerciseSnapshot,
  fallbackId: string
): ResolvedExerciseMeta {
  const defId = snapshot.exerciseDefinitionId || fallbackId;
  const hasValidLoad = isValidExerciseLoadMode(snapshot.loadMode);
  const hasValidTracking = isValidTrackingMode(snapshot.trackingMode);
  const isIncomplete = snapshot.metadataIncomplete === true || !hasValidLoad || !hasValidTracking;
  const loadMode: ExerciseLoadMode = hasValidLoad ? snapshot.loadMode : 'external';
  const movementPattern = isValidMovementPattern(snapshot.movementPattern) ? snapshot.movementPattern : undefined;
  const equipmentCategories = (Array.isArray(snapshot.equipment) ? snapshot.equipment : []).filter(
    (e): e is NonNullable<ResolvedExerciseMeta['equipmentCategories']>[number] => typeof e === 'string'
  );
  return {
    id: defId,
    name: snapshot.name || 'Archived Exercise',
    aliases: [],
    target: snapshot.target || '',
    category: mapTargetToCategory(snapshot.target || '', snapshot.primaryMuscles),
    primaryMuscles: Array.isArray(snapshot.primaryMuscles) ? [...snapshot.primaryMuscles] : [],
    secondaryMuscles: Array.isArray(snapshot.secondaryMuscles) ? [...snapshot.secondaryMuscles] : [],
    tags: [],
    equipment: formatEquipmentSummary(equipmentCategories, snapshot.customEquipment),
    equipmentCategories,
    ...(snapshot.customEquipment ? { customEquipment: snapshot.customEquipment } : {}),
    instructions: '',
    loadMode: hasValidLoad ? snapshot.loadMode : undefined,
    trackingMode: hasValidTracking ? snapshot.trackingMode : undefined,
    ...(movementPattern ? { movementPattern } : {}),
    resolvedLoadMode: loadMode,
    resolvedMovementPattern: movementPattern ?? 'unclassified',
    isUnknown: isIncomplete,
    ...(isIncomplete ? { metadataIncomplete: true } : {})
  };
}
