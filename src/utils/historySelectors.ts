import { format, isValid, parseISO } from 'date-fns';
import { DistanceUnit, LegacyWorkout, Routine, SessionLog, SetLog, UnitSystem } from '../types/fitness';
import {
  HistoryChartRange,
  HistoryExerciseMetric,
  HistoryExerciseSort,
  HistoryFrequencyFilter,
} from '../types/tabViewState';
import {
  calculateE1RM,
  dk,
  getRollingDateRange,
  isCompletedSession,
  parseStrictReps,
  parseStrictWeight,
} from './fitnessCalculations';
import {
  convertWeightForDisplay,
  formatDistance,
  formatDurationSeconds,
  formatWeight,
  getWeightUnitLabel,
} from './unitConversion';
import {
  MuscleCategory,
  ResolvedExerciseMeta,
  ExerciseLoadCapability,
  ExerciseLoadClassification,
  ExerciseMetricEligibility,
  classifyExerciseCapability,
  resolveExerciseMetricEligibility,
} from './exerciseResolver';
import { ExerciseLoadMode, ExerciseTrackingMode } from '../types/fitness';
import {
  E1RMPRRecord,
  ExerciseAssignmentSegment,
  ExerciseIndexEntry,
  ExerciseSessionHistoryEntry,
  FitnessIndex,
  WeightPRRecord,
} from './fitnessDerivedSelectors';
import { PREvent } from './trainingIntelligence';

export type { ExerciseLoadCapability, ExerciseLoadClassification };
export { classifyExerciseCapability };

export interface HistoryMetricConfig {
  value: HistoryExerciseMetric;
  label: string;
  shortLabel: string;
  unit: 'kg' | 'lbs' | 'reps';
}

export function getHistoryMetricConfigs(
  unitSystem: UnitSystem = 'metric'
): Record<HistoryExerciseMetric, HistoryMetricConfig> {
  const weightUnit = getWeightUnitLabel(unitSystem);
  return {
    e1rm: {
      value: 'e1rm',
      label: 'Estimated 1RM',
      shortLabel: 'Est. 1RM',
      unit: weightUnit,
    },
    maxWeight: {
      value: 'maxWeight',
      label: 'Max Weight',
      shortLabel: 'Max Weight',
      unit: weightUnit,
    },
    sessionVolume: {
      value: 'sessionVolume',
      label: 'Session Volume',
      shortLabel: 'Volume',
      unit: weightUnit,
    },
    bestSetReps: {
      value: 'bestSetReps',
      label: 'Best Set Reps',
      shortLabel: 'Best Reps',
      unit: 'reps',
    },
    totalReps: {
      value: 'totalReps',
      label: 'Total Reps',
      shortLabel: 'Total Reps',
      unit: 'reps',
    },
    maxAddedLoad: {
      value: 'maxAddedLoad',
      label: 'Max Added Load',
      shortLabel: 'Added Load',
      unit: weightUnit,
    },
  };
}

export const HISTORY_METRIC_CONFIGS: Record<HistoryExerciseMetric, HistoryMetricConfig> =
  getHistoryMetricConfigs('metric');

export interface MonthlySummary {
  monthKey: string;
  monthName: string;
  sessionsCount: number;
  totalDuration: number;
  totalVolume: number;
  prCount: number;
  peakLifts: Record<string, { exerciseName: string; weight: number }>;
  workoutsByType: Record<string, number>;
}

export interface PartitionedPREvents {
  byLogId: Map<string, PREvent[]>;
  unambiguousLegacyByDate: Map<string, PREvent[]>;
  eligibleCompletedDatesCount: Map<string, number>;
  cutoffToday?: string;
}

export interface HistoryExerciseListFilters {
  search: string;
  muscle: string;
  workoutType: string;
  frequency: HistoryFrequencyFilter;
  sort: HistoryExerciseSort;
}

export interface HistoryExerciseListItem {
  exerciseDefinitionId: string;
  name: string;
  target: string;
  category: MuscleCategory;
  equipment: string;
  lastCompletedDate: string;
  lastCompletedDisplayDate: string;
  completedSessionCount: number;
  sessions90dCount: number;
  latestPerformanceLabel: string;
  historicalWorkoutTypes: string[];
  archivedAt?: number | null;
}

export interface HistoryExerciseListModel {
  items: HistoryExerciseListItem[];
  totalExercisesCount: number;
  availableMuscles: MuscleCategory[];
  availableWorkoutTypes: string[];
}

export interface ExerciseChartPoint {
  pointKey: string;
  logId: string;
  date: string;
  displayDate: string;
  value: number;
  unit: 'kg' | 'lbs' | 'reps';
  metricLabel: string;
  setDetail: string;
  workoutName: string;
  workoutType: string;
}

export interface ExerciseDetailHistoryRow {
  logId: string;
  date: string;
  displayDate: string;
  workoutId: string;
  workoutName: string;
  workoutType: string;
  sets: SetLog[];
  doneSetsCount: number;
  maxW: number;
  maxE1RM: number;
  volume: number;
  /** Immutable per-session metadata retained for accurate mixed-history display */
  loadMode?: ExerciseLoadMode | null;
  trackingMode?: ExerciseTrackingMode | null;
  hasValidMetadata?: boolean;
  metricSource?: 'snapshot' | 'definition' | 'unknown';
  /** True when the session carries explicit metadata (distinguishes unknown snapshots from genuinely absent legacy rows) */
  hasSessionMetadata?: boolean;
  isWeightedEligible?: boolean;
  /** True when assignments sharing this definition ID in the same log had conflicting load/tracking metadata */
  hasConflictingAssignmentEligibility?: boolean;
  assignmentSegments?: ExerciseAssignmentSegment[];
  bestSetReps: number;
  totalReps: number;
  bestAddedLoad: number;
  bestSetDetail: string;
  metricValue: number | null;
  hasPR: boolean;
  prBadgeLabel: string | null;
}

export interface ExerciseDetailModel {
  entry: ExerciseIndexEntry;
  classification: ExerciseLoadClassification;
  availableMetrics: HistoryMetricConfig[];
  activeMetric: HistoryExerciseMetric | null;
  activeMetricConfig: HistoryMetricConfig | null;
  chartPoints: ExerciseChartPoint[];
  allTimeHistoryRows: ExerciseDetailHistoryRow[];
  weightPR: WeightPRRecord | null;
  e1RMPR: E1RMPRRecord | null;
  bestRepPerformance: {
    reps: number;
    date: string;
    logId: string;
    setDetail: string;
  } | null;
  bestAddedLoadPerformance: {
    weight: number;
    reps: number;
    date: string;
    logId: string;
    setDetail: string;
  } | null;
}

function resolveTodayCutoff(todayStr?: string): string {
  if (todayStr && /^\d{4}-\d{2}-\d{2}$/.test(todayStr)) {
    return todayStr;
  }
  return dk();
}

const EXERCISE_NAME_COLLATOR = new Intl.Collator(undefined, {
  sensitivity: 'base',
  numeric: true,
});

function formatDisplayDateShort(dateStr: string): string {
  if (!dateStr) return '';
  const parsed = parseISO(dateStr);
  if (!isValid(parsed)) return dateStr;
  return format(parsed, 'MMM dd');
}

export function formatWorkoutTypeLabel(type: string): string {
  if (!type || type === 'unresolved') {
    return 'Unresolved / Custom';
  }
  return type;
}

function resolveLogRoutineMeta(
  log: SessionLog | undefined,
  routineMap: Map<string, Routine | LegacyWorkout>
): { id: string; name: string; type: string } {
  const rId = log?.routineId || (log as { workoutId?: string } | undefined)?.workoutId || '';
  const routine = rId ? routineMap.get(rId) : undefined;
  const snapName = log?.routineSnapshot?.name?.trim();
  const hasMeaningfulSnapshot = Boolean(snapName) && snapName !== 'Archived / Removed Routine';
  return {
    id: rId,
    name: hasMeaningfulSnapshot ? snapName! : (routine?.name || 'Custom Protocol'),
    type: hasMeaningfulSnapshot
      ? (log?.routineSnapshot?.type || routine?.type || 'custom')
      : (routine?.type || 'unresolved'),
  };
}

/**
 * Aggregates monthly training metrics strictly from eligible completed, non-future sessions
 * and canonical index/PR selectors. Unresolved routine definitions are tracked explicitly
 * under the `'unresolved'` bucket instead of being silently omitted.
 */
export function compileMonthlySummaries({
  sortedLogs,
  routineMap,
  exerciseMetaById,
  prEvents,
  getVolumeForRange,
  todayStr,
}: {
  sortedLogs: SessionLog[];
  routineMap: Map<string, Routine | LegacyWorkout>;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  prEvents: PREvent[];
  getVolumeForRange: (start: string, end: string) => number;
  todayStr?: string;
}): MonthlySummary[] {
  const cutoffToday = resolveTodayCutoff(todayStr);
  const summaries: Record<string, MonthlySummary> = {};

  const eligibleCompletedLogs = (sortedLogs || []).filter(
    (log) => isCompletedSession(log) && Boolean(log.date) && log.date <= cutoffToday
  );

  const prCountsByMonth = new Map<string, number>();
  for (const pr of prEvents || []) {
    if (pr.date && pr.date > cutoffToday) continue;
    if (pr.monthKey) {
      prCountsByMonth.set(pr.monthKey, (prCountsByMonth.get(pr.monthKey) || 0) + 1);
    }
  }

  eligibleCompletedLogs.forEach((log) => {
    const monthKey = log.date.substring(0, 7);
    if (!/^\d{4}-\d{2}$/.test(monthKey)) return;

    const [year, month] = monthKey.split('-');
    const dateObj = new Date(parseInt(year, 10), parseInt(month, 10) - 1, 1);
    const monthName = dateObj.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });

    if (!summaries[monthKey]) {
      summaries[monthKey] = {
        monthKey,
        monthName,
        sessionsCount: 0,
        totalDuration: 0,
        totalVolume: 0,
        prCount: prCountsByMonth.get(monthKey) || 0,
        peakLifts: {},
        workoutsByType: {},
      };
    }

    const summary = summaries[monthKey];
    summary.sessionsCount += 1;
    summary.totalDuration += log.durationMinutes || 0;

    const routineMeta = resolveLogRoutineMeta(log, routineMap);
    summary.workoutsByType[routineMeta.type] = (summary.workoutsByType[routineMeta.type] || 0) + 1;

    Object.entries(log.sets || {}).forEach(([assignmentKey, sets]) => {
      const doneSets = (sets as SetLog[]).filter((s) => s.done);
      if (doneSets.length === 0) return;

      const workingDoneSets = doneSets.filter((s) => s.setType !== 'warmup');
      const snap = log.exerciseSnapshots?.[assignmentKey];
      const performedDefId = snap?.exerciseDefinitionId || assignmentKey;
      const meta = exerciseMetaById.get(performedDefId);
      const normId = meta?.id || performedDefId;
      const exerciseName = snap?.name || meta?.name || 'Deleted or Custom Exercise';
      const eligibility = resolveExerciseMetricEligibility({ snapshot: snap, meta });

      if (eligibility.supportsWeightPR) {
        let logMaxWeight = 0;
        for (const s of workingDoneSets) {
          const w = parseStrictWeight(s.weight, 0.0001, 5000);
          if (w !== null && w > logMaxWeight) {
            logMaxWeight = w;
          }
        }

        if (logMaxWeight > 0) {
          if (!summary.peakLifts[normId] || logMaxWeight > summary.peakLifts[normId].weight) {
            summary.peakLifts[normId] = { exerciseName, weight: logMaxWeight };
          }
        }
      }
    });
  });

  Object.values(summaries).forEach((summary) => {
    const [year, month] = summary.monthKey.split('-').map(Number);
    const lastDayOfCurMonth = new Date(year, month, 0).getDate();
    const monthStart = `${summary.monthKey}-01`;
    const monthEnd = `${summary.monthKey}-${String(lastDayOfCurMonth).padStart(2, '0')}`;
    const canonicalVol =
      typeof getVolumeForRange === 'function' ? getVolumeForRange(monthStart, monthEnd) : 0;
    summary.totalVolume =
      typeof canonicalVol === 'number' && Number.isFinite(canonicalVol) ? canonicalVol : 0;
  });

  return Object.values(summaries).sort((a, b) => b.monthKey.localeCompare(a.monthKey));
}

function buildLogByIdMap(logs: SessionLog[] | undefined): Map<string, SessionLog> {
  const logById = new Map<string, SessionLog>();
  for (const log of logs || []) {
    if (log.id) {
      logById.set(log.id, log);
    }
  }
  return logById;
}

/**
 * Partitions PR events deterministically so each session receives only PRs belonging to
 * its exact `logId`. Legacy PR events lacking `logId` match by `date` strictly when
 * that date has exactly one eligible non-future completed session.
 */
export function partitionSessionPREvents(
  prEvents: PREvent[],
  logs: SessionLog[],
  todayStr?: string
): PartitionedPREvents {
  const cutoffToday = todayStr ? resolveTodayCutoff(todayStr) : undefined;
  const byLogId = new Map<string, PREvent[]>();
  const unambiguousLegacyByDate = new Map<string, PREvent[]>();
  const eligibleCompletedDatesCount = new Map<string, number>();

  for (const log of logs || []) {
    if (!isCompletedSession(log) || !log.date) continue;
    if (cutoffToday && log.date > cutoffToday) continue;
    eligibleCompletedDatesCount.set(
      log.date,
      (eligibleCompletedDatesCount.get(log.date) || 0) + 1
    );
  }

  for (const pr of prEvents || []) {
    if (cutoffToday && pr.date && pr.date > cutoffToday) continue;
    if (pr.logId) {
      const list = byLogId.get(pr.logId);
      if (list) {
        if (!pr.id || !list.some((existing) => existing.id === pr.id)) {
          list.push(pr);
        }
      } else {
        byLogId.set(pr.logId, [pr]);
      }
    } else if (pr.date && eligibleCompletedDatesCount.get(pr.date) === 1) {
      const list = unambiguousLegacyByDate.get(pr.date);
      if (list) {
        if (!pr.id || !list.some((existing) => existing.id === pr.id)) {
          list.push(pr);
        }
      } else {
        unambiguousLegacyByDate.set(pr.date, [pr]);
      }
    }
  }

  return {
    byLogId,
    unambiguousLegacyByDate,
    eligibleCompletedDatesCount,
    cutoffToday,
  };
}

function isEquivalentPREvent(exactEvent: PREvent, legacyEvent: PREvent): boolean {
  if (exactEvent.exerciseDefinitionId !== legacyEvent.exerciseDefinitionId) {
    return false;
  }

  const sameE1RM = Math.round(exactEvent.e1rm * 100) === Math.round(legacyEvent.e1rm * 100);
  const sameSet =
    exactEvent.weight === legacyEvent.weight &&
    exactEvent.reps === legacyEvent.reps &&
    sameE1RM;

  if (
    sameSet &&
    (!legacyEvent.isWeightPR || exactEvent.isWeightPR) &&
    (!legacyEvent.isE1RMPR || exactEvent.isE1RMPR)
  ) {
    return true;
  }

  if (
    legacyEvent.isWeightPR &&
    !legacyEvent.isE1RMPR &&
    exactEvent.isWeightPR &&
    exactEvent.weight === legacyEvent.weight &&
    exactEvent.reps === legacyEvent.reps
  ) {
    return true;
  }

  if (
    legacyEvent.isE1RMPR &&
    !legacyEvent.isWeightPR &&
    exactEvent.isE1RMPR &&
    sameE1RM
  ) {
    return true;
  }

  return false;
}

export function getSessionPREvents(
  partitioned: PartitionedPREvents,
  session: Pick<SessionLog, 'id' | 'date' | 'complete'>
): PREvent[] {
  if (!isCompletedSession(session)) return [];
  if (partitioned.cutoffToday && session.date && session.date > partitioned.cutoffToday) {
    return [];
  }
  const exact = session.id ? (partitioned.byLogId.get(session.id) || []) : [];
  const legacy = session.date ? (partitioned.unambiguousLegacyByDate.get(session.date) || []) : [];
  if (exact.length === 0) return legacy;
  if (legacy.length === 0) return exact;

  const seenIds = new Set<string>();
  const exactByExercise = new Map<string, PREvent[]>();
  const merged: PREvent[] = [];

  for (const pr of exact) {
    if (pr.id) {
      if (seenIds.has(pr.id)) continue;
      seenIds.add(pr.id);
    }
    if (pr.exerciseDefinitionId) {
      const list = exactByExercise.get(pr.exerciseDefinitionId);
      if (list) list.push(pr);
      else exactByExercise.set(pr.exerciseDefinitionId, [pr]);
    }
    merged.push(pr);
  }

  for (const pr of legacy) {
    if (pr.id && seenIds.has(pr.id)) continue;
    const exactMatches = pr.exerciseDefinitionId
      ? exactByExercise.get(pr.exerciseDefinitionId)
      : undefined;
    if (exactMatches && exactMatches.some((exactEvent) => isEquivalentPREvent(exactEvent, pr))) {
      continue;
    }
    if (pr.id) seenIds.add(pr.id);
    merged.push(pr);
  }

  return merged;
}

// Capability classification is owned and re-exported from ./exerciseResolver

export function getAvailableMetricsForExercise(
  classification: ExerciseLoadClassification,
  unitSystem: UnitSystem = 'metric'
): HistoryMetricConfig[] {
  if (
    classification.capability === 'duration' ||
    classification.capability === 'distance' ||
    classification.capability === 'unknown' ||
    classification.isUnknown === true
  ) {
    return [];
  }

  const configs = getHistoryMetricConfigs(unitSystem);
  if (classification.capability === 'weighted') {
    return [
      configs.e1rm,
      configs.maxWeight,
      configs.sessionVolume,
    ];
  }

  if (classification.hasMeaningfulAddedLoad && !classification.isAssisted) {
    return [
      configs.bestSetReps,
      configs.totalReps,
      configs.maxAddedLoad,
    ];
  }

  return [
    configs.bestSetReps,
    configs.totalReps,
  ];
}

export function getDefaultMetricForExercise(
  classification: ExerciseLoadClassification
): HistoryExerciseMetric | null {
  if (
    classification.capability === 'duration' ||
    classification.capability === 'distance' ||
    classification.capability === 'unknown' ||
    classification.isUnknown === true
  ) {
    return null;
  }
  return classification.capability === 'weighted' ? 'e1rm' : 'bestSetReps';
}

function summarizeSessionRepsAndLoad(
  sets: SetLog[],
  unitSystem: UnitSystem = 'metric'
): {
  bestSetReps: number;
  totalReps: number;
  bestAddedLoad: number;
  bestRepsSetDetail: string;
  bestAddedLoadDetail: string;
} {
  let bestSetReps = 0;
  let totalReps = 0;
  let bestAddedLoad = 0;
  let bestRepsForBestLoad = 0;
  let bestAddedLoadDetail = '';

  for (const s of sets) {
    if (!s.done || s.setType === 'warmup') continue;
    const r = parseStrictReps(s.reps, 1, 1000) ?? 0;
    const w = parseStrictWeight(s.weight, 0.0001, 5000) ?? 0;
    totalReps += r;
    if (r > bestSetReps) {
      bestSetReps = r;
    }
    if (w > 0 && (w > bestAddedLoad || (w === bestAddedLoad && r > bestRepsForBestLoad))) {
      bestAddedLoad = w;
      bestRepsForBestLoad = r;
      const wLabel = formatWeight(w, unitSystem);
      bestAddedLoadDetail = r > 0 ? `+${wLabel} × ${r} reps` : `+${wLabel}`;
    }
  }

  const bestRepsSetDetail = bestSetReps > 0 ? `${bestSetReps} reps` : '';

  return {
    bestSetReps,
    totalReps,
    bestAddedLoad,
    bestRepsSetDetail,
    bestAddedLoadDetail,
  };
}

function formatLatestPerformanceSummary(
  latestSession: ExerciseSessionHistoryEntry,
  classification: ExerciseLoadClassification,
  trackingMode?: string,
  unitSystem: UnitSystem = 'metric',
  distanceUnit: DistanceUnit = 'km'
): string {
  const workingSets = latestSession.sets.filter((s) => s.done && s.setType !== 'warmup');
  const candidateSets = workingSets.length > 0 ? workingSets : latestSession.sets.filter((s) => s.done);

  if (
    latestSession.hasValidMetadata === false ||
    latestSession.metricSource === 'unknown' ||
    classification.capability === 'unknown' ||
    classification.isUnknown === true
  ) {
    return `${latestSession.doneSetsCount} sets`;
  }

  if (trackingMode === 'duration' || classification.capability === 'duration') {
    let bestSec = 0;
    for (const s of candidateSets) {
      if (typeof s.durationSeconds === 'number' && s.durationSeconds > bestSec) {
        bestSec = s.durationSeconds;
      }
    }
    if (bestSec > 0) {
      return formatDurationSeconds(bestSec);
    }
    return `${latestSession.doneSetsCount} sets`;
  }

  if (trackingMode === 'distance' || classification.capability === 'distance') {
    let bestDist = 0;
    for (const s of candidateSets) {
      if (typeof s.distanceMeters === 'number' && s.distanceMeters > bestDist) {
        bestDist = s.distanceMeters;
      }
    }
    if (bestDist > 0) {
      return formatDistance(bestDist, distanceUnit);
    }
    return `${latestSession.doneSetsCount} sets`;
  }

  if (classification.capability === 'weighted') {
    let bestWeight = 0;
    let bestWeightReps = 0;
    let bestRepsOnly = 0;
    for (const s of candidateSets) {
      const w = parseStrictWeight(s.weight, 0.0001, 5000) ?? 0;
      const r = parseStrictReps(s.reps, 1, 1000) ?? 0;
      if (w > bestWeight || (w === bestWeight && r > bestWeightReps)) {
        bestWeight = w;
        bestWeightReps = r;
      }
      if (r > bestRepsOnly) {
        bestRepsOnly = r;
      }
    }
    if (bestWeight > 0) {
      const wLabel = formatWeight(bestWeight, unitSystem);
      return bestWeightReps > 0 ? `${wLabel} × ${bestWeightReps}` : wLabel;
    }
    if (bestRepsOnly > 0) {
      return `${bestRepsOnly} reps`;
    }
    return `${latestSession.doneSetsCount} sets`;
  }

  const { bestSetReps, bestAddedLoad, totalReps } = summarizeSessionRepsAndLoad(candidateSets, unitSystem);
  if (!classification.isAssisted && bestAddedLoad > 0) {
    let repsAtBestAdded = 0;
    for (const s of candidateSets) {
      const w = parseStrictWeight(s.weight, 0.0001, 5000) ?? 0;
      const r = parseStrictReps(s.reps, 1, 1000) ?? 0;
      if (w === bestAddedLoad && r > repsAtBestAdded) {
        repsAtBestAdded = r;
      }
    }
    const wLabel = formatWeight(bestAddedLoad, unitSystem);
    return repsAtBestAdded > 0
      ? `+${wLabel} × ${repsAtBestAdded}`
      : `+${wLabel}`;
  }
  if (bestSetReps > 0) {
    return `${bestSetReps} reps best · ${totalReps} total`;
  }
  return `${latestSession.doneSetsCount} sets`;
}

/**
 * Derives the searchable, filterable, deterministically sorted exercise browser model
 * from the canonical `FitnessIndex`. Only exercises with eligible completed history are
 * included, and latest performance always reflects the newest valid completed session.
 */
export function selectHistoryExerciseListModel({
  index,
  routineMap,
  filters,
  todayStr,
  unitSystem = 'metric',
  distanceUnit = 'km',
}: {
  index: FitnessIndex;
  routineMap: Map<string, Routine | LegacyWorkout>;
  filters: HistoryExerciseListFilters;
  todayStr?: string;
  unitSystem?: UnitSystem;
  distanceUnit?: DistanceUnit;
}): HistoryExerciseListModel {
  const cutoffToday = resolveTodayCutoff(todayStr ?? index.referenceTodayStr);
  const range90 = getRollingDateRange(cutoffToday, 90);

  const logById = buildLogByIdMap(index.sortedLogsDescending);

  const allItems: HistoryExerciseListItem[] = [];
  const musclesSet = new Set<MuscleCategory>();
  const workoutTypesSet = new Set<string>();

  index.exerciseIndex.forEach((entry) => {
    const eligibleSessions = entry.sessions.filter(
      (s) => s.doneSetsCount > 0 && (!s.date || s.date <= cutoffToday)
    );
    if (eligibleSessions.length === 0) return;

    const latestCompleted = eligibleSessions[0];
    const classification = classifyExerciseCapability(entry.resolvedExercise, entry, cutoffToday);

    const recent90LogIds = new Set<string>();
    const exWorkoutTypes = new Set<string>();

    for (let i = 0; i < eligibleSessions.length; i++) {
      const session = eligibleSessions[i];
      if (session.date && session.date >= range90.start && session.date <= range90.end) {
        recent90LogIds.add(session.logId || `${session.date}_${i}`);
      }
      const parentLog = logById.get(session.logId);
      const { type: typeKey } = resolveLogRoutineMeta(parentLog, routineMap);
      exWorkoutTypes.add(typeKey);
      workoutTypesSet.add(typeKey);
    }

    musclesSet.add(entry.category);

    allItems.push({
      exerciseDefinitionId: entry.exerciseDefinitionId,
      name: entry.name,
      target: entry.resolvedExercise.target || 'General',
      category: entry.category,
      equipment: entry.resolvedExercise.equipment || '',
      lastCompletedDate: latestCompleted.date,
      lastCompletedDisplayDate: formatDisplayDateShort(latestCompleted.date),
      completedSessionCount: eligibleSessions.length,
      sessions90dCount: recent90LogIds.size,
      latestPerformanceLabel: (() => {
        const hasSessionMeta =
          latestCompleted.hasValidMetadata !== undefined ||
          latestCompleted.metricSource !== undefined ||
          latestCompleted.metricEligibility !== undefined;
        const isExplicitlyUnknown =
          latestCompleted.hasValidMetadata === false || latestCompleted.metricSource === 'unknown';
        if (isExplicitlyUnknown) {
          return `${latestCompleted.doneSetsCount} sets`;
        }
        // For mixed-metadata logs, pick the highest-priority valid completed segment for the summary label
        const doneSegments = (latestCompleted.assignmentSegments || []).filter((seg) => seg.doneSetsCount > 0);
        if (latestCompleted.hasConflictingAssignmentEligibility && doneSegments.length > 0) {
          const preferredSeg =
            doneSegments.find((seg) => seg.metricEligibility.supportsE1RM) ||
            doneSegments.find((seg) => seg.metricEligibility.supportsAddedLoad) ||
            doneSegments.find((seg) => seg.metricEligibility.supportsRepTracking) ||
            doneSegments.find((seg) => seg.hasValidMetadata) ||
            doneSegments[0];
          const segPseudoSession: ExerciseSessionHistoryEntry = {
            ...latestCompleted,
            sets: preferredSeg.sets,
            doneSetsCount: preferredSeg.doneSetsCount,
            loadMode: preferredSeg.loadMode,
            trackingMode: preferredSeg.trackingMode,
            hasValidMetadata: preferredSeg.hasValidMetadata,
            metricSource: preferredSeg.metricSource,
            metricEligibility: preferredSeg.metricEligibility,
          };
          const segCls: ExerciseLoadClassification = {
            ...classification,
            loadMode: preferredSeg.loadMode,
            trackingMode: preferredSeg.trackingMode ?? undefined,
            isUnknown: !preferredSeg.hasValidMetadata,
            isAssisted: preferredSeg.loadMode === 'assistance',
            hasMeaningfulAddedLoad: preferredSeg.metricEligibility.supportsAddedLoad,
            capability: preferredSeg.metricEligibility.supportsE1RM
              ? 'weighted'
              : preferredSeg.trackingMode === 'duration'
              ? 'duration'
              : preferredSeg.trackingMode === 'distance'
              ? 'distance'
              : preferredSeg.metricEligibility.supportsRepTracking
              ? 'bodyweight_assisted'
              : 'unknown',
          };
          return formatLatestPerformanceSummary(
            segPseudoSession,
            segCls,
            preferredSeg.trackingMode ?? undefined,
            unitSystem,
            distanceUnit
          );
        }
        const effectiveClassification: ExerciseLoadClassification = latestCompleted.metricEligibility
          ? {
              ...classification,
              loadMode: latestCompleted.loadMode ?? null,
              trackingMode: latestCompleted.trackingMode ?? undefined,
              isUnknown: !latestCompleted.hasValidMetadata,
              isAssisted: latestCompleted.loadMode === 'assistance',
              hasMeaningfulAddedLoad: latestCompleted.metricEligibility.supportsAddedLoad,
              capability: (latestCompleted.metricEligibility.supportsE1RM
                ? 'weighted'
                : latestCompleted.trackingMode === 'duration'
                ? 'duration'
                : latestCompleted.trackingMode === 'distance'
                ? 'distance'
                : latestCompleted.metricEligibility.supportsRepTracking
                ? 'bodyweight_assisted'
                : 'unknown') as ExerciseLoadCapability,
            }
          : classification;
        const effectiveTrackingMode = hasSessionMeta
          ? (latestCompleted.trackingMode ?? undefined)
          : entry.resolvedExercise.trackingMode;
        return formatLatestPerformanceSummary(
          latestCompleted,
          effectiveClassification,
          effectiveTrackingMode,
          unitSystem,
          distanceUnit
        );
      })(),
      historicalWorkoutTypes: Array.from(exWorkoutTypes),
      archivedAt: entry.resolvedExercise.archivedAt ?? null,
    });
  });

  const searchLower = filters.search.trim().toLowerCase();

  const filtered = allItems.filter((item) => {
    if (searchLower) {
      const matchesSearch =
        item.name.toLowerCase().includes(searchLower) ||
        item.target.toLowerCase().includes(searchLower) ||
        item.category.toLowerCase().includes(searchLower) ||
        item.equipment.toLowerCase().includes(searchLower);
      if (!matchesSearch) return false;
    }

    if (filters.muscle && filters.muscle !== 'all' && item.category !== filters.muscle) {
      return false;
    }

    if (
      filters.workoutType &&
      filters.workoutType !== 'all' &&
      !item.historicalWorkoutTypes.includes(filters.workoutType)
    ) {
      return false;
    }

    if (filters.frequency === '4plus' && item.sessions90dCount < 4) {
      return false;
    }
    if (
      filters.frequency === '1to3' &&
      (item.sessions90dCount < 1 || item.sessions90dCount > 3)
    ) {
      return false;
    }
    if (filters.frequency === '0' && item.sessions90dCount !== 0) {
      return false;
    }

    return true;
  });

  filtered.sort((a, b) => {
    if (filters.sort === 'frequent') {
      return (
        b.completedSessionCount - a.completedSessionCount ||
        b.lastCompletedDate.localeCompare(a.lastCompletedDate) ||
        EXERCISE_NAME_COLLATOR.compare(a.name, b.name) ||
        a.exerciseDefinitionId.localeCompare(b.exerciseDefinitionId)
      );
    }
    if (filters.sort === 'az') {
      return (
        EXERCISE_NAME_COLLATOR.compare(a.name, b.name) ||
        a.exerciseDefinitionId.localeCompare(b.exerciseDefinitionId)
      );
    }
    // Default: 'recent'
    return (
      b.lastCompletedDate.localeCompare(a.lastCompletedDate) ||
      EXERCISE_NAME_COLLATOR.compare(a.name, b.name) ||
      a.exerciseDefinitionId.localeCompare(b.exerciseDefinitionId)
    );
  });

  const orderedWorkoutTypes = Array.from(workoutTypesSet).sort((a, b) => {
    if (a === 'unresolved') return 1;
    if (b === 'unresolved') return -1;
    return a.localeCompare(b);
  });

  return {
    items: filtered,
    totalExercisesCount: allItems.length,
    availableMuscles: Array.from(musclesSet),
    availableWorkoutTypes: orderedWorkoutTypes,
  };
}

interface EffectiveSegmentSlice {
  sets: SetLog[];
  volume: number;
  eligibility: ExerciseMetricEligibility;
}

function getEffectiveSessionSegments(
  session: ExerciseSessionHistoryEntry,
  fallbackEligibility: ExerciseMetricEligibility
): EffectiveSegmentSlice[] {
  if (session.assignmentSegments && session.assignmentSegments.length > 0) {
    return session.assignmentSegments
      .filter((seg) => seg.doneSetsCount > 0)
      .map((seg) => ({
        sets: seg.sets,
        volume: seg.volume,
        eligibility: seg.metricEligibility,
      }));
  }
  return [
    {
      sets: session.sets,
      volume: session.volume,
      eligibility: session.metricEligibility ?? fallbackEligibility,
    },
  ];
}

function computeSessionMetricValue(
  session: ExerciseSessionHistoryEntry,
  metric: HistoryExerciseMetric,
  sessionEligibility: ExerciseMetricEligibility,
  unitSystem: UnitSystem = 'metric'
): { value: number | null; setDetail: string } {
  const segments = getEffectiveSessionSegments(session, sessionEligibility);
  if (segments.length === 0) {
    return { value: null, setDetail: '' };
  }

  if (metric === 'e1rm') {
    let bestE1RM = 0;
    let bestDetail = '';
    for (const seg of segments) {
      if (!seg.eligibility.hasValidMetadata || !seg.eligibility.supportsE1RM) continue;
      for (const s of seg.sets) {
        if (!s.done || s.setType === 'warmup') continue;
        const w = parseStrictWeight(s.weight, 0.0001, 5000);
        const r = parseStrictReps(s.reps, 1, 1000);
        if (w !== null && r !== null) {
          const e1rm = calculateE1RM(w, r);
          if (e1rm > bestE1RM) {
            bestE1RM = e1rm;
            bestDetail = `${formatWeight(w, unitSystem)} × ${r} reps`;
          }
        }
      }
    }
    const displayVal = convertWeightForDisplay(bestE1RM, unitSystem);
    return bestE1RM > 0
      ? { value: Math.round(displayVal * 10) / 10, setDetail: bestDetail }
      : { value: null, setDetail: '' };
  }

  if (metric === 'maxWeight') {
    let bestW = 0;
    let bestR = 0;
    for (const seg of segments) {
      if (!seg.eligibility.hasValidMetadata || !seg.eligibility.supportsWeightPR) continue;
      for (const s of seg.sets) {
        if (!s.done || s.setType === 'warmup') continue;
        const w = parseStrictWeight(s.weight, 0.0001, 5000);
        if (w !== null) {
          const r = parseStrictReps(s.reps, 1, 1000) ?? 0;
          if (w > bestW || (w === bestW && r > bestR)) {
            bestW = w;
            bestR = r;
          }
        }
      }
    }
    const displayW = convertWeightForDisplay(bestW, unitSystem);
    const wLabel = formatWeight(bestW, unitSystem);
    return bestW > 0
      ? {
          value: unitSystem === 'metric' ? bestW : Math.round(displayW * 10) / 10,
          setDetail: bestR > 0 ? `${wLabel} × ${bestR} reps` : wLabel,
        }
      : { value: null, setDetail: '' };
  }

  if (metric === 'sessionVolume') {
    let vol = 0;
    let eligibleSetCount = 0;
    for (const seg of segments) {
      if (!seg.eligibility.hasValidMetadata || !seg.eligibility.supportsExternalTonnage) continue;
      vol += seg.volume;
      eligibleSetCount += seg.sets.filter((s) => s.done && s.setType !== 'warmup').length;
    }
    const displayVol = convertWeightForDisplay(vol, unitSystem);
    const unitLabel = getWeightUnitLabel(unitSystem);
    return vol > 0
      ? {
          value: Math.round(displayVol * 10) / 10,
          setDetail: `${eligibleSetCount} sets · ${Math.round(displayVol)}${unitLabel}`,
        }
      : { value: null, setDetail: '' };
  }

  // Non-external rep / added-load metrics: aggregate strictly across segments eligible for each metric
  if (metric === 'maxAddedLoad') {
    const addedSets: SetLog[] = [];
    for (const seg of segments) {
      if (!seg.eligibility.hasValidMetadata || !seg.eligibility.supportsAddedLoad) continue;
      for (const s of seg.sets) {
        if (s.done && s.setType !== 'warmup') addedSets.push(s);
      }
    }
    if (addedSets.length === 0) return { value: null, setDetail: '' };
    const { bestAddedLoad, bestAddedLoadDetail } = summarizeSessionRepsAndLoad(addedSets, unitSystem);
    if (bestAddedLoad <= 0) return { value: null, setDetail: '' };
    const displayAdded = convertWeightForDisplay(bestAddedLoad, unitSystem);
    return {
      value: unitSystem === 'metric' ? bestAddedLoad : Math.round(displayAdded * 10) / 10,
      setDetail: bestAddedLoadDetail,
    };
  }

  const repSets: SetLog[] = [];
  for (const seg of segments) {
    if (!seg.eligibility.hasValidMetadata || !seg.eligibility.supportsRepTracking) continue;
    for (const s of seg.sets) {
      if (s.done && s.setType !== 'warmup') repSets.push(s);
    }
  }
  if (repSets.length === 0) {
    return { value: null, setDetail: '' };
  }
  const { bestSetReps, totalReps, bestRepsSetDetail } = summarizeSessionRepsAndLoad(repSets, unitSystem);

  if (metric === 'totalReps') {
    return totalReps > 0
      ? { value: totalReps, setDetail: `${repSets.length} sets · ${totalReps} total reps` }
      : { value: null, setDetail: '' };
  }

  // Default 'bestSetReps'
  return bestSetReps > 0
    ? { value: bestSetReps, setDetail: bestRepsSetDetail }
    : { value: null, setDetail: '' };
}

/**
 * Selects the full Exercise Detail model: available metrics, range-filtered chronological
 * chart series (omitting invalid/unmeaningful zero points and excluding future dates), and
 * the newest-first all-time session timeline.
 */
export function selectExerciseDetailModel({
  index,
  exerciseDefinitionId,
  range,
  requestedMetric,
  routineMap,
  prEvents,
  todayStr,
  unitSystem = 'metric',
}: {
  index: FitnessIndex;
  exerciseDefinitionId: string;
  range: HistoryChartRange;
  requestedMetric?: HistoryExerciseMetric | null;
  routineMap: Map<string, Routine | LegacyWorkout>;
  prEvents: PREvent[];
  todayStr?: string;
  unitSystem?: UnitSystem;
}): ExerciseDetailModel | null {
  const entry = index.exerciseIndex.get(exerciseDefinitionId);
  if (!entry) return null;

  const cutoffToday = resolveTodayCutoff(todayStr ?? index.referenceTodayStr);
  const eligibleNewestFirst = entry.sessions.filter(
    (s) => s.doneSetsCount > 0 && (!s.date || s.date <= cutoffToday)
  );
  if (eligibleNewestFirst.length === 0) return null;

  const classification = classifyExerciseCapability(entry.resolvedExercise, entry, cutoffToday);
  const fallbackEligibility = resolveExerciseMetricEligibility({ meta: entry.resolvedExercise });
  const getSessionEligibility = (s: ExerciseSessionHistoryEntry): ExerciseMetricEligibility =>
    s.metricEligibility ?? fallbackEligibility;

  // Derive available metrics strictly from valid historical segment-level eligibility
  let hasExternalTonnage = false;
  let hasWeightPR = false;
  let hasE1RM = false;
  let hasNonExternalReps = false;
  let hasAddedLoad = false;
  let hasPositiveAddedLoad = false;
  for (const s of eligibleNewestFirst) {
    const segs = getEffectiveSessionSegments(s, getSessionEligibility(s));
    for (const seg of segs) {
      const el = seg.eligibility;
      if (!el.hasValidMetadata) continue;
      if (el.supportsExternalTonnage) hasExternalTonnage = true;
      if (el.supportsWeightPR) hasWeightPR = true;
      if (el.supportsE1RM) hasE1RM = true;
      if (el.supportsAddedLoad) {
        hasAddedLoad = true;
        if (
          seg.sets.some(
            (row) =>
              row.done &&
              row.setType !== 'warmup' &&
              (parseStrictWeight(row.weight, 0.0001, 5000) ?? 0) > 0
          )
        ) {
          hasPositiveAddedLoad = true;
        }
      }
      if (el.supportsRepTracking && !el.supportsE1RM && !el.supportsWeightPR) hasNonExternalReps = true;
    }
  }

  const metricConfigs = getHistoryMetricConfigs(unitSystem);
  const availableMetrics: HistoryMetricConfig[] = [];
  if (hasE1RM) availableMetrics.push(metricConfigs.e1rm);
  if (hasWeightPR) availableMetrics.push(metricConfigs.maxWeight);
  if (hasExternalTonnage) availableMetrics.push(metricConfigs.sessionVolume);
  if (hasNonExternalReps || hasAddedLoad) {
    availableMetrics.push(metricConfigs.bestSetReps);
    availableMetrics.push(metricConfigs.totalReps);
    if (hasPositiveAddedLoad) availableMetrics.push(metricConfigs.maxAddedLoad);
  }

  const fallbackMetric: HistoryExerciseMetric | null =
    hasE1RM
      ? 'e1rm'
      : hasWeightPR
      ? 'maxWeight'
      : hasExternalTonnage
      ? 'sessionVolume'
      : (hasNonExternalReps || hasAddedLoad)
      ? 'bestSetReps'
      : null;

  const activeMetric =
    requestedMetric && availableMetrics.some((m) => m.value === requestedMetric)
      ? requestedMetric
      : fallbackMetric;
  const activeMetricConfig = activeMetric ? metricConfigs[activeMetric] : null;

  const logById = buildLogByIdMap(index.sortedLogsDescending);
  const exercisePREvents = (prEvents || []).filter(
    (pr) => pr.exerciseDefinitionId === entry.exerciseDefinitionId
  );
  const partitionedExercisePRs = partitionSessionPREvents(
    exercisePREvents,
    index.sortedLogsDescending || [],
    cutoffToday
  );

  const rangeWindow =
    range === '30d'
      ? getRollingDateRange(cutoffToday, 30)
      : range === '90d'
      ? getRollingDateRange(cutoffToday, 90)
      : null;

  let weightPR: WeightPRRecord | null = null;
  let e1RMPR: E1RMPRRecord | null = null;
  let bestRepPerformance: ExerciseDetailModel['bestRepPerformance'] = null;
  let bestAddedLoadPerformance: ExerciseDetailModel['bestAddedLoadPerformance'] = null;
  const rowsOldestFirst: ExerciseDetailHistoryRow[] = [];
  const chartPoints: ExerciseChartPoint[] = [];
  const seenPointKeys = new Set<string>();

  // Single chronological pass (oldest -> newest): each session is evaluated strictly against its own eligibility
  for (let i = eligibleNewestFirst.length - 1; i >= 0; i--) {
    const session = eligibleNewestFirst[i];
    const sessionElig = getSessionEligibility(session);
    const parentLog = logById.get(session.logId);
    const { id: resolvedWorkoutId, name: workoutName, type: workoutType } = resolveLogRoutineMeta(
      parentLog,
      routineMap
    );

    const segSlices = getEffectiveSessionSegments(session, sessionElig);
    const repEligibleSets: SetLog[] = [];
    const addedEligibleSets: SetLog[] = [];
    let sessionSupportsWeightPR = false;
    let sessionSupportsE1RM = false;
    let sessionSupportsExternalTonnage = false;
    let sessionSupportsAddedLoad = false;

    for (const seg of segSlices) {
      const el = seg.eligibility;
      if (!el.hasValidMetadata) continue;
      if (el.supportsWeightPR) sessionSupportsWeightPR = true;
      if (el.supportsE1RM) sessionSupportsE1RM = true;
      if (el.supportsExternalTonnage) sessionSupportsExternalTonnage = true;
      if (el.supportsAddedLoad) {
        sessionSupportsAddedLoad = true;
        addedEligibleSets.push(...seg.sets);
      }
      if (el.supportsRepTracking) {
        repEligibleSets.push(...seg.sets);
      }
    }

    const repSummary =
      repEligibleSets.length > 0
        ? summarizeSessionRepsAndLoad(repEligibleSets, unitSystem)
        : {
            bestSetReps: 0,
            totalReps: 0,
            bestAddedLoad: 0,
            bestRepsSetDetail: '',
            bestAddedLoadDetail: '',
          };
    const addedSummary =
      addedEligibleSets.length > 0
        ? summarizeSessionRepsAndLoad(addedEligibleSets, unitSystem)
        : {
            bestSetReps: 0,
            totalReps: 0,
            bestAddedLoad: 0,
            bestRepsSetDetail: '',
            bestAddedLoadDetail: '',
          };
    const { value: metricValue, setDetail: metricDetail } =
      activeMetric !== null && activeMetricConfig !== null
        ? computeSessionMetricValue(session, activeMetric, sessionElig, unitSystem)
        : { value: null, setDetail: '' };

    if (
      repSummary.bestSetReps > 0 &&
      (!bestRepPerformance || repSummary.bestSetReps > bestRepPerformance.reps)
    ) {
      bestRepPerformance = {
        reps: repSummary.bestSetReps,
        date: session.date,
        logId: session.logId,
        setDetail: `${repSummary.bestSetReps} reps`,
      };
    }

    for (const seg of segSlices) {
      const el = seg.eligibility;
      if (!el.hasValidMetadata || (!el.supportsWeightPR && !el.supportsE1RM)) continue;
      for (const s of seg.sets) {
        if (!s.done || s.setType === 'warmup') continue;
        const w = parseStrictWeight(s.weight, 0.0001, 5000);
        if (w === null) continue;
        const r = parseStrictReps(s.reps, 1, 1000) ?? 0;

        if (
          el.supportsWeightPR &&
          (!weightPR || w > weightPR.weight || (w === weightPR.weight && r > weightPR.reps))
        ) {
          weightPR = {
            exerciseDefinitionId: entry.exerciseDefinitionId,
            exerciseName: session.exerciseName || entry.name,
            weight: w,
            reps: r,
            date: session.date,
            logId: session.logId,
            category: session.category || entry.category,
          };
        }

        if (el.supportsE1RM && r > 0) {
          const epley = calculateE1RM(w, r);
          if (!e1RMPR || epley > e1RMPR.maxEpley) {
            e1RMPR = {
              exerciseDefinitionId: entry.exerciseDefinitionId,
              exerciseName: session.exerciseName || entry.name,
              maxEpley: epley,
              weight: w,
              reps: r,
              date: session.date,
              logId: session.logId,
              setDetail: `${formatWeight(w, unitSystem)} × ${r} reps`,
              category: session.category || entry.category,
            };
          }
        }
      }
    }

    if (sessionSupportsAddedLoad && addedSummary.bestAddedLoad > 0) {
      let repsAtBest = 0;
      for (const s of addedEligibleSets) {
        if (!s.done || s.setType === 'warmup') continue;
        const w = parseStrictWeight(s.weight, 0.0001, 5000) ?? 0;
        const r = parseStrictReps(s.reps, 1, 1000) ?? 0;
        if (w === addedSummary.bestAddedLoad && r > repsAtBest) {
          repsAtBest = r;
        }
      }
      if (
        !bestAddedLoadPerformance ||
        addedSummary.bestAddedLoad > bestAddedLoadPerformance.weight ||
        (addedSummary.bestAddedLoad === bestAddedLoadPerformance.weight &&
          repsAtBest > bestAddedLoadPerformance.reps)
      ) {
        const wLabel = formatWeight(addedSummary.bestAddedLoad, unitSystem);
        bestAddedLoadPerformance = {
          weight: addedSummary.bestAddedLoad,
          reps: repsAtBest,
          date: session.date,
          logId: session.logId,
          setDetail:
            repsAtBest > 0
              ? `+${wLabel} × ${repsAtBest} reps`
              : `+${wLabel}`,
        };
      }
    }

    const sessionSupportsPR = sessionSupportsWeightPR || sessionSupportsE1RM;
    const matchedPRs = sessionSupportsPR
      ? getSessionPREvents(
          partitionedExercisePRs,
          parentLog ?? { id: session.logId, date: session.date, complete: true }
        )
      : [];

    let prBadgeLabel: string | null = null;
    if (sessionSupportsPR && matchedPRs.length > 0) {
      const hasWeight = sessionSupportsWeightPR && matchedPRs.some((p) => p.isWeightPR);
      const hasE1RM = sessionSupportsE1RM && matchedPRs.some((p) => p.isE1RMPR);
      if (hasWeight && hasE1RM) prBadgeLabel = 'PR PEAK';
      else if (hasWeight) prBadgeLabel = 'WEIGHT PR';
      else if (hasE1RM) prBadgeLabel = 'e1RM PR';
    }

    const displayDate = formatDisplayDateShort(session.date);
    const bestSetDetail =
      metricDetail || repSummary.bestRepsSetDetail || `${session.doneSetsCount} sets`;

    const hasSessionMetadata =
      session.hasValidMetadata !== undefined ||
      session.metricSource !== undefined ||
      session.metricEligibility !== undefined;

    const row: ExerciseDetailHistoryRow = {
      logId: session.logId,
      date: session.date,
      displayDate,
      workoutId: resolvedWorkoutId,
      workoutName,
      workoutType,
      sets: session.sets,
      doneSetsCount: session.doneSetsCount,
      maxW: sessionSupportsWeightPR ? session.maxW : 0,
      maxE1RM: sessionSupportsE1RM ? session.maxE1RM : 0,
      volume: sessionSupportsExternalTonnage ? session.volume : 0,
      loadMode: session.loadMode ?? (hasSessionMetadata ? null : sessionElig.loadMode),
      trackingMode: session.trackingMode ?? (hasSessionMetadata ? null : sessionElig.trackingMode),
      hasValidMetadata: session.hasValidMetadata ?? sessionElig.hasValidMetadata,
      metricSource: session.metricSource ?? sessionElig.source,
      hasSessionMetadata,
      isWeightedEligible: sessionSupportsE1RM && sessionSupportsWeightPR,
      ...(session.hasConflictingAssignmentEligibility ? { hasConflictingAssignmentEligibility: true } : {}),
      ...(session.assignmentSegments ? { assignmentSegments: session.assignmentSegments } : {}),
      bestSetReps: repSummary.bestSetReps,
      totalReps: repSummary.totalReps,
      bestAddedLoad: sessionSupportsAddedLoad ? addedSummary.bestAddedLoad : 0,
      bestSetDetail,
      metricValue,
      hasPR: Boolean(prBadgeLabel),
      prBadgeLabel,
    };
    rowsOldestFirst.push(row);

    if (
      activeMetricConfig !== null &&
      metricValue !== null &&
      (!rangeWindow || (session.date >= rangeWindow.start && session.date <= rangeWindow.end))
    ) {
      const basePointKey = session.logId || `${session.date}_${i}`;
      const pointKey = seenPointKeys.has(basePointKey) ? `${basePointKey}_${i}` : basePointKey;
      seenPointKeys.add(pointKey);
      chartPoints.push({
        pointKey,
        logId: session.logId,
        date: session.date,
        displayDate,
        value: metricValue,
        unit: activeMetricConfig.unit,
        metricLabel: activeMetricConfig.shortLabel,
        setDetail: bestSetDetail,
        workoutName,
        workoutType,
      });
    }
  }

  return {
    entry,
    classification,
    availableMetrics,
    activeMetric,
    activeMetricConfig,
    chartPoints,
    allTimeHistoryRows: rowsOldestFirst.reverse(),
    weightPR,
    e1RMPR,
    bestRepPerformance,
    bestAddedLoadPerformance,
  };
}
