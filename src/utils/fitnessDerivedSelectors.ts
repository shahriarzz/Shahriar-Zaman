import {
  format,
  parseISO,
  isValid,
  startOfWeek,
} from 'date-fns';
import {
  SessionLog,
  SetLog,
  ExerciseDefinition,
  ExerciseLoadMode,
  ExerciseTrackingMode,
  ExerciseSnapshot,
} from '../types/fitness';
import {
  calculateE1RM,
  parseStrictWeight,
  parseStrictReps,
  buildCycleScheduleResolver,
  CycleScheduleResolver,
  CycleScheduleDayState,
  isCompletedSession,
  isValidCalendarDate,
  resolveLocalCalendarDate,
  DateRange,
  SparklineData,
} from './fitnessCalculations';
import {
  ProgramScheduleResolver,
  buildProgramScheduleResolver,
  resolveActiveProgram,
} from './programSchedule';
import {
  resolveExercise,
  MuscleCategory,
  MUSCLE_CATEGORIES,
  MovementPatternCategory,
  ResolvedExerciseMeta,
  ExerciseMetricEligibility,
  resolveExerciseMetricEligibility,
  mapTargetToCategory,
  isValidMovementPattern,
} from './exerciseResolver';
import {
  MuscleGroup,
  ALL_MUSCLE_GROUPS,
  MuscleInvolvementRole,
  MuscleInvolvement,
  getRoleWeight,
  AttributionSource,
  ExerciseMuscleProfile,
  AttributionCoverageCounts,
  AttributionCoverageSummary,
  MuscleGroupBalance,
  MuscleBalanceResult,
  MuscleRecoveryItem,
  MuscleRecoveryResult,
  resolveExerciseMuscleProfile,
  resolveSnapshotMuscleProfile,
  selectMuscleBalanceForRange,
  selectMuscleRecovery,
} from './muscleIntelligence';
import {
  REP_BAND_KEYS,
  REP_BAND_LABELS,
  type WeightPRRecord,
  type E1RMPRRecord,
  type ExerciseFrequencyStat,
  type MuscleDistributionStats,
  type LifetimeStats,
  type WeightSummaryData,
  type ExerciseAssignmentSegment,
  type ExerciseSessionHistoryEntry,
  type E1RMProgressionPoint,
  type ExerciseIndexEntry,
  type AnalyticsTimeRange,
  type RepBandKey,
  type RepBandPRRecord,
  type ExerciseRepBandPRSummary,
  type NonExternalProgressionPoint,
  type NonExternalExerciseProgressionSummary,
  type VolumeComparisonStatus,
  type PeriodMetricComparison,
  type PeriodRangeSummary,
  type PeriodComparisonSummary,
  type WeeklyBucketStatus,
  type WeeklyCategoryGroupItem,
  type WeeklyTrendBucket,
  type WeeklyAnalyticsTrendsResult,
  type MovementPatternCountItem,
  type MovementPatternBalanceResult,
  type WindowCadenceSummary,
  type Selectable1RMExercise,
  type FitnessIndex,
} from './derived/types';
import {
  computeCalendarTrainingStreakFromDates,
  computeConsecutiveDaysStreak,
  computeLongestStreakFromDates,
  createEmptyMuscleCategoryRecord,
  createEmptyMovementPatternRecord,
  getRepBandKey,
  buildResolvedMetaFromSnapshot,
} from './derived/helpers';

export type {
  SparklineData,
  CycleScheduleResolver,
  CycleScheduleDayState,
  DateRange,
  ProgramScheduleResolver,
  MuscleGroup,
  MuscleInvolvementRole,
  MuscleInvolvement,
  AttributionSource,
  ExerciseMuscleProfile,
  AttributionCoverageCounts,
  AttributionCoverageSummary,
  MuscleGroupBalance,
  MuscleBalanceResult,
  MuscleRecoveryItem,
  MuscleRecoveryResult,
  WeightPRRecord,
  E1RMPRRecord,
  ExerciseFrequencyStat,
  MuscleDistributionStats,
  LifetimeStats,
  WeightSummaryData,
  ExerciseAssignmentSegment,
  ExerciseSessionHistoryEntry,
  E1RMProgressionPoint,
  ExerciseIndexEntry,
  AnalyticsTimeRange,
  RepBandKey,
  RepBandPRRecord,
  ExerciseRepBandPRSummary,
  NonExternalProgressionPoint,
  NonExternalExerciseProgressionSummary,
  VolumeComparisonStatus,
  PeriodMetricComparison,
  PeriodRangeSummary,
  PeriodComparisonSummary,
  WeeklyBucketStatus,
  WeeklyCategoryGroupItem,
  WeeklyTrendBucket,
  WeeklyAnalyticsTrendsResult,
  MovementPatternCountItem,
  MovementPatternBalanceResult,
  WindowCadenceSummary,
  Selectable1RMExercise,
  FitnessIndex,
};

export {
  buildCycleScheduleResolver,
  buildProgramScheduleResolver,
  resolveActiveProgram,
  selectMuscleBalanceForRange,
  selectMuscleRecovery,
  REP_BAND_KEYS,
  REP_BAND_LABELS,
  computeConsecutiveDaysStreak,
  getRepBandKey,
};

/**
 * Builds the canonical FitnessIndex with O(N log N + S + E log E + D log D) sorting and traversal cost.
 * Enforces canonical date validation boundary: invalid calendar dates and future-dated logs never qualify
 * as completed or contribute to lifetime volume, PRs, streaks, or completion metrics.
 * Honors immutable ExerciseSnapshot & RoutineSnapshot records when present so historical analytics
 * remain accurate even if definitions or routines are later edited, archived, or deleted.
 */
export function buildFitnessIndex(
  logs: Record<string, SessionLog> | SessionLog[] | null | undefined,
  defsMap: Map<string, ExerciseDefinition> = new Map(),
  now: Date | string = new Date()
): FitnessIndex {
  const validNow = resolveLocalCalendarDate(now);
  const todayStr = format(validNow, 'yyyy-MM-dd');

  const rawLogs = Array.isArray(logs) ? logs : Object.values(logs || {});

  // Validated & sorted logs (strict YYYY-MM-DD round-trip validity, rejecting rollovers like 2026-02-31)
  const sortedLogsDescending = rawLogs.filter(l => {
    return Boolean(l && isValidCalendarDate(l.date));
  }).sort((a, b) => {
    if (a.date !== b.date) return b.date.localeCompare(a.date);
    return (b.id || '').localeCompare(a.id || '');
  });

  const sortedLogsAscending = [...sortedLogsDescending].reverse();

  const logsByDate = new Map<string, SessionLog[]>();
  const latestLoggedSessionByExercise = new Map<string, ExerciseSessionHistoryEntry>();
  const latestLoggedSessionByAssignment = new Map<string, ExerciseSessionHistoryEntry>();
  const historyByExercise = new Map<string, ExerciseSessionHistoryEntry[]>();
  const completedSetsByExercise = new Map<string, { date: string; set: SetLog; logId: string }[]>();
  const volumeByExercise = new Map<string, number>();
  const exerciseCountsMap = new Map<string, { count: number; volume: number; name: string; category: MuscleCategory; resolvedMeta: ResolvedExerciseMeta }>();

  // Independent PR & progression maps
  const weightPRsMap = new Map<string, WeightPRRecord>();
  const e1RMPRsMap = new Map<string, E1RMPRRecord>();
  const repBandPRsMap = new Map<string, Partial<Record<RepBandKey, RepBandPRRecord>>>();
  const e1rmHistoryByExercise = new Map<string, E1RMProgressionPoint[]>();
  const nonExternalProgressionByExercise = new Map<string, NonExternalProgressionPoint[]>();
  const weeklyVolumeMap: Record<string, number> = {};

  // Canonical resolution map containing ALL exercise definitions plus any in logs
  const exerciseMetaById = new Map<string, ResolvedExerciseMeta>();
  defsMap.forEach((_, defId) => {
    exerciseMetaById.set(defId, resolveExercise(defId, defsMap));
  });

  // Additional indexed structures populated in single pass
  const volumeByDate: Record<string, number> = {};
  const completedSetsByDate: Record<string, number> = {};
  const completedWorkingSetsByDate: Record<string, number> = {};
  const eligibleSetRowsByDate: Record<string, number> = {};
  const completedSessionCountByDate: Record<string, number> = {};
  const volumeByMuscleCategoryByDate: Record<string, Record<MuscleCategory, number>> = {};
  const setsByMuscleCategoryByDate: Record<string, Record<MuscleCategory, number>> = {};
  const movementPatternSetsByDate: Record<string, Record<MovementPatternCategory, number>> = {};
  const plannedSetsByDate: Record<string, number> = {};
  const logsByRoutine: Record<string, SessionLog[]> = {};
  const sessionsByExercise: Record<string, ExerciseSessionHistoryEntry[]> = {};
  const volumeByRoutine: Record<string, number> = {};
  const setsByRoutine: Record<string, number> = {};
  const muscleFrequencyByDate: Record<string, Record<MuscleCategory, number>> = {};
  const maxWeightByExercise = new Map<string, number>();

  // Initialize muscle aggregations with all categories including Uncategorized
  const volumeByMuscle = createEmptyMuscleCategoryRecord();
  const setsByMuscle = createEmptyMuscleCategoryRecord();
  const muscleOccurrence: Record<MuscleCategory, Set<string>> = {} as any;

  MUSCLE_CATEGORIES.forEach(cat => {
    muscleOccurrence[cat] = new Set();
  });

  const muscleStimulusByDate: Record<string, Record<MuscleGroup, number>> = {};
  const muscleAttributionCoverageByDate: Record<string, AttributionCoverageCounts> = {};
  const lifetimeLastTrainedDateByMuscle: Record<MuscleGroup, string | null> = {} as any;
  ALL_MUSCLE_GROUPS.forEach(m => {
    lifetimeLastTrainedDateByMuscle[m] = null;
  });
  const muscleProfileByExId = new Map<string, ExerciseMuscleProfile>();

  let totalLifetimeVolume = 0;
  let totalLifetimeSets = 0;
  let totalLifetimeWorkingSets = 0;
  let totalLifetimeMinutes = 0;
  let measuredLifetimeCount = 0;
  let totalCompletedSessions = 0;
  let firstCompletedDate: string | null = null;
  let lastCompletedDate: string | null = null;
  const completedDatesSet = new Set<string>();

  // Single pass over ascending logs (chronological order)
  sortedLogsAscending.forEach(log => {
    let logSessionVol = 0;
    // Canonical boundary: invalid or future-dated logs cannot qualify as completed
    const isCompleted = isCompletedSession(log) && isValidCalendarDate(log.date) && log.date <= todayStr;
    let parsedCompletedDate: Date | null = null;
    let completedDisplayDate = '';

    if (isCompleted) {
      totalCompletedSessions++;
      completedSessionCountByDate[log.date] = (completedSessionCountByDate[log.date] || 0) + 1;
      if (!firstCompletedDate) firstCompletedDate = log.date;
      lastCompletedDate = log.date;
      completedDatesSet.add(log.date);
      const parsed = parseISO(log.date);
      if (isValid(parsed)) {
        parsedCompletedDate = parsed;
        completedDisplayDate = format(parsed, 'MMM dd');
      }
      if (log.durationMinutes && log.durationMinutes > 0) {
        totalLifetimeMinutes += log.durationMinutes;
        measuredLifetimeCount++;
      }
    }

    // Index by date (all logs for calendar/session lookup)
    if (log.date) {
      if (!logsByDate.has(log.date)) {
        logsByDate.set(log.date, []);
      }
      logsByDate.get(log.date)!.push(log);

      if (!muscleFrequencyByDate[log.date]) {
        muscleFrequencyByDate[log.date] = createEmptyMuscleCategoryRecord();
      }

      if (isCompleted) {
        if (!volumeByMuscleCategoryByDate[log.date]) {
          volumeByMuscleCategoryByDate[log.date] = createEmptyMuscleCategoryRecord();
        }
        if (!setsByMuscleCategoryByDate[log.date]) {
          setsByMuscleCategoryByDate[log.date] = createEmptyMuscleCategoryRecord();
        }
        if (!movementPatternSetsByDate[log.date]) {
          movementPatternSetsByDate[log.date] = createEmptyMovementPatternRecord();
        }
        if (!muscleStimulusByDate[log.date]) {
          muscleStimulusByDate[log.date] = {} as any;
          ALL_MUSCLE_GROUPS.forEach(m => {
            muscleStimulusByDate[log.date][m] = 0;
          });
        }
        if (!muscleAttributionCoverageByDate[log.date]) {
          muscleAttributionCoverageByDate[log.date] = {
            curatedSets: 0,
            userStructuredSets: 0,
            inferredSets: 0,
            unclassifiedSets: 0,
            totalEligibleSets: 0
          };
        }
      }
    }

    // Index by routine (falling back to legacy workoutId if routineId missing)
    const routineKey = log.routineId || (log as { workoutId?: string }).workoutId;
    if (routineKey) {
      if (!logsByRoutine[routineKey]) {
        logsByRoutine[routineKey] = [];
      }
      logsByRoutine[routineKey].push(log);
    }

    // Process sets in a single pass, grouping multiple routineExercise assignments of the same definition within one log
    if (log.sets && typeof log.sets === 'object') {
      type PerExAccum = {
        normId: string;
        exMeta: ResolvedExerciseMeta;
        displayExName: string;
        category: MuscleCategory;
        // First assignment metadata/metrics kept flat to avoid allocating segments for ordinary single-assignment logs
        firstAssignmentKey: string;
        firstDisplayExName: string;
        firstCategory: MuscleCategory;
        firstLoadMode: ExerciseLoadMode | null;
        firstTrackingMode: ExerciseTrackingMode | null;
        firstHasValidMetadata: boolean;
        firstMetricSource: 'snapshot' | 'definition' | 'unknown';
        firstEligibility: ExerciseMetricEligibility;
        firstCompatKey: string;
        firstBestSetReps: number;
        firstTotalReps: number;
        firstBestAddedLoad: number | null;
        firstMinAssistanceWeight: number | null;
        hasConflict: boolean;
        doneSets: SetLog[];
        workingDoneSetsCount: number;
        loggedSets: SetLog[];
        segments: ExerciseAssignmentSegment[] | null;
        volume: number;
        maxW: number;
        maxEpley: number;
        maxSetDetail: string;
        bestSetReps: number;
        totalReps: number;
        bestAddedLoad: number | null;
        repsAtBestAddedLoad: number;
        minAssistanceWeight: number | null;
        repsAtMinAssistance: number;
      };
      const perExMap = new Map<string, PerExAccum>();
      const logSetEntries = Object.entries(log.sets);

      for (let entryIdx = 0; entryIdx < logSetEntries.length; entryIdx++) {
        const [assignmentKey, setList] = logSetEntries[entryIdx];
        if (!Array.isArray(setList)) continue;
        if (log.date) {
          plannedSetsByDate[log.date] = (plannedSetsByDate[log.date] || 0) + setList.length;
        }

        const snap: ExerciseSnapshot | undefined = log.exerciseSnapshots?.[assignmentKey];
        const performedDefId = snap?.exerciseDefinitionId || assignmentKey;

        let exMeta = exerciseMetaById.get(performedDefId);
        if (!exMeta) {
          const resolved = resolveExercise(performedDefId, defsMap);
          exMeta = resolved.isUnknown && snap?.name
            ? buildResolvedMetaFromSnapshot(snap, performedDefId)
            : resolved;
          exerciseMetaById.set(performedDefId, exMeta);
        }
        const normId = exMeta.id;
        if (!exerciseMetaById.has(normId)) {
          exerciseMetaById.set(normId, exMeta);
        }

        const rawDef = defsMap.get(normId);
        const snapCategory = snap
          ? mapTargetToCategory(snap.target || '', snap.primaryMuscles)
          : 'Uncategorized';
        const category = snapCategory !== 'Uncategorized' ? snapCategory : exMeta.category;
        const eligibility = resolveExerciseMetricEligibility({
          snapshot: snap,
          meta: exMeta,
          rawDef,
        });
        const loadMode = eligibility.loadMode;
        const movementPattern: MovementPatternCategory =
          snap && !snap.metadataIncomplete && isValidMovementPattern(snap.movementPattern)
            ? snap.movementPattern
            : exMeta.resolvedMovementPattern;
        const displayExName = snap?.name || exMeta.name;

        // Canonical Invariant: Only verified non-future completed sessions contribute to training analytics
        if (!isCompleted) continue;

        // Track eligibility compatibility strictly by (hasValidMetadata, loadMode, trackingMode).
        // Snapshot vs definition is provenance only — never a metric-eligibility conflict.
        const compatKey = `${eligibility.hasValidMetadata ? 1 : 0}:${loadMode ?? 'null'}:${eligibility.trackingMode ?? 'null'}`;

        // Guarantee exactly one accumulator per (logId, normId)
        let accum = perExMap.get(normId);
        const isFirstAssignment = !accum;
        if (!accum) {
          accum = {
            normId,
            exMeta,
            displayExName,
            category,
            firstAssignmentKey: assignmentKey,
            firstDisplayExName: displayExName,
            firstCategory: category,
            firstLoadMode: loadMode,
            firstTrackingMode: eligibility.trackingMode,
            firstHasValidMetadata: eligibility.hasValidMetadata,
            firstMetricSource: eligibility.source,
            firstEligibility: eligibility,
            firstCompatKey: compatKey,
            firstBestSetReps: 0,
            firstTotalReps: 0,
            firstBestAddedLoad: null,
            firstMinAssistanceWeight: null,
            hasConflict: false,
            doneSets: [],
            workingDoneSetsCount: 0,
            loggedSets: [],
            segments: null,
            volume: 0,
            maxW: 0,
            maxEpley: 0,
            maxSetDetail: '',
            bestSetReps: 0,
            totalReps: 0,
            bestAddedLoad: null,
            repsAtBestAddedLoad: 0,
            minAssistanceWeight: null,
            repsAtMinAssistance: 0
          };
          perExMap.set(normId, accum);
        } else {
          // Lazily materialize assignment segments once a second assignment shares this normalized ID
          if (!accum.segments) {
            accum.segments = [{
              assignmentId: accum.firstAssignmentKey,
              sets: accum.doneSets.slice(),
              loggedSets: accum.loggedSets.slice(),
              doneSetsCount: accum.doneSets.length,
              category: accum.firstCategory,
              exerciseName: accum.firstDisplayExName,
              loadMode: accum.firstLoadMode,
              trackingMode: accum.firstTrackingMode,
              hasValidMetadata: accum.firstHasValidMetadata,
              metricSource: accum.firstMetricSource,
              metricEligibility: accum.firstEligibility,
              volume: accum.firstEligibility.supportsExternalTonnage ? accum.volume : 0,
              maxW: accum.firstEligibility.supportsWeightPR ? accum.maxW : 0,
              maxE1RM: accum.firstEligibility.supportsE1RM ? accum.maxEpley : 0,
              bestSetReps: accum.firstBestSetReps,
              totalReps: accum.firstTotalReps,
              bestAddedLoad: accum.firstEligibility.supportsAddedLoad ? accum.firstBestAddedLoad : null,
              minAssistanceWeight: accum.firstEligibility.supportsAssistance ? accum.firstMinAssistanceWeight : null
            }];
          }
          if (compatKey !== accum.firstCompatKey) {
            accum.hasConflict = true;
          }
        }

        // Single pass over setList: extract logged/done sets, count rows, parse weight/reps once,
        // compute per-assignment/segment metrics, and update exercise accumulator & PR maps.
        const loggedSets: SetLog[] = [];
        const doneSets: SetLog[] = [];
        let completedSetRows = 0;
        let completedWorkingSets = 0;
        let assignVol = 0;
        let assignMaxW = 0;
        let assignMaxEpley = 0;
        let segBestSetReps = 0;
        let segTotalReps = 0;
        let segBestAddedLoad: number | null = null;
        let segMinAssistanceWeight: number | null = null;

        const supportsExternalTonnage = eligibility.supportsExternalTonnage && loadMode === 'external';
        const supportsWeightOrE1RMOrBand =
          eligibility.supportsWeightPR || eligibility.supportsE1RM || eligibility.supportsRepBandPR;
        const supportsValidRepTracking = eligibility.hasValidMetadata && eligibility.supportsRepTracking;
        const supportsAddedLoad = eligibility.supportsAddedLoad;
        const supportsAssistance = eligibility.supportsAssistance;
        const supportsWeightPR = eligibility.supportsWeightPR;
        const supportsE1RM = eligibility.supportsE1RM;
        const supportsRepBandPR = eligibility.supportsRepBandPR;

        let exCompletedSets = completedSetsByExercise.get(normId);
        let prevExMax = supportsWeightPR ? (maxWeightByExercise.get(normId) || 0) : 0;
        let existingWeightPR = supportsWeightPR ? weightPRsMap.get(normId) : undefined;
        let existingE1RMPR = supportsE1RM ? e1RMPRsMap.get(normId) : undefined;
        let exBands = supportsRepBandPR ? repBandPRsMap.get(normId) : undefined;

        for (let sIdx = 0; sIdx < setList.length; sIdx++) {
          const s = setList[sIdx];
          if (!s) continue;
          loggedSets.push(s);
          if (!s.done) continue;

          doneSets.push(s);
          completedSetRows++;
          if (s.setType === 'warmup') continue;

          completedWorkingSets++;
          const parsedW = parseStrictWeight(s.weight, 0.0001, 5000);
          const parsedR = parseStrictReps(s.reps, 1, 1000);
          const w = parsedW !== null ? parsedW : 0;
          const r = parsedR !== null ? parsedR : 0;

          if (supportsExternalTonnage && parsedW !== null && parsedR !== null) {
            const setVol = parsedW * parsedR;
            if (Number.isFinite(setVol)) {
              assignVol += setVol;
              accum.volume += setVol;
            }
          }

          if (supportsValidRepTracking) {
            segTotalReps += r;
            if (r > segBestSetReps) segBestSetReps = r;
            if (supportsAddedLoad && w > 0) {
              if (segBestAddedLoad === null || w > segBestAddedLoad) segBestAddedLoad = w;
            } else if (supportsAssistance && w > 0) {
              if (segMinAssistanceWeight === null || w < segMinAssistanceWeight) segMinAssistanceWeight = w;
            }
          }

          if (supportsWeightOrE1RMOrBand) {
            if (supportsWeightPR) {
              if (w > assignMaxW) assignMaxW = w;
              if (w > accum.maxW) accum.maxW = w;
              if (w > prevExMax) {
                prevExMax = w;
                maxWeightByExercise.set(normId, w);
              }
              if (w > 0 && (!existingWeightPR || w > existingWeightPR.weight || (w === existingWeightPR.weight && r > existingWeightPR.reps))) {
                existingWeightPR = {
                  exerciseDefinitionId: normId,
                  exerciseName: displayExName,
                  weight: w,
                  reps: r,
                  date: log.date,
                  logId: log.id,
                  category
                };
                weightPRsMap.set(normId, existingWeightPR);
              }
            }

            if (w > 0 && r > 0) {
              if (supportsE1RM) {
                const epley = calculateE1RM(w, r);
                if (epley > assignMaxEpley) assignMaxEpley = epley;
                if (epley > accum.maxEpley) {
                  accum.maxEpley = epley;
                  accum.maxSetDetail = `${w}kg × ${r} reps`;
                }
                if (!existingE1RMPR || epley > existingE1RMPR.maxEpley) {
                  existingE1RMPR = {
                    exerciseDefinitionId: normId,
                    exerciseName: displayExName,
                    maxEpley: epley,
                    weight: w,
                    reps: r,
                    date: log.date,
                    logId: log.id,
                    setDetail: `${w}kg × ${r} reps`,
                    category
                  };
                  e1RMPRsMap.set(normId, existingE1RMPR);
                }
              }

              // Rep-band personal records (1-5, 6-10, 11-15, 16-20; reps > 20 excluded)
              if (supportsRepBandPR) {
                const band = getRepBandKey(r);
                if (band) {
                  if (!exBands) {
                    exBands = {};
                    repBandPRsMap.set(normId, exBands);
                  }
                  const prevBand = exBands[band];
                  if (
                    !prevBand ||
                    w > prevBand.weight ||
                    (w === prevBand.weight && r >= prevBand.reps)
                  ) {
                    exBands[band] = {
                      exerciseDefinitionId: normId,
                      exerciseName: displayExName,
                      repBand: band,
                      weight: w,
                      reps: r,
                      date: log.date,
                      logId: log.id,
                      category
                    };
                  }
                }
              }
            }
          } else if (supportsValidRepTracking) {
            // Non-external bodyweight / added_load / assistance rep tracking (never duration/distance/unknown)
            accum.totalReps += r;
            if (r > accum.bestSetReps) {
              accum.bestSetReps = r;
            }
            if (supportsAddedLoad && w > 0) {
              if (
                accum.bestAddedLoad === null ||
                w > accum.bestAddedLoad ||
                (w === accum.bestAddedLoad && r > accum.repsAtBestAddedLoad)
              ) {
                accum.bestAddedLoad = w;
                accum.repsAtBestAddedLoad = r;
              }
            } else if (supportsAssistance && w > 0) {
              if (
                accum.minAssistanceWeight === null ||
                w < accum.minAssistanceWeight ||
                (w === accum.minAssistanceWeight && r > accum.repsAtMinAssistance)
              ) {
                accum.minAssistanceWeight = w;
                accum.repsAtMinAssistance = r;
              }
            }
          }

          if (!exCompletedSets) {
            exCompletedSets = [];
            completedSetsByExercise.set(normId, exCompletedSets);
          }
          exCompletedSets.push({ date: log.date, set: s, logId: log.id });
        }

        // Eligible set rows denominator includes all logged rows (done: true and done: false) within verified completed sessions
        eligibleSetRowsByDate[log.date] = (eligibleSetRowsByDate[log.date] || 0) + loggedSets.length;

        // Record latest session keyed by assignmentId (routineExerciseId) for session prefill fidelity
        latestLoggedSessionByAssignment.set(assignmentKey, {
          date: log.date,
          sets: doneSets,
          loggedSets,
          logId: log.id,
          maxW: assignMaxW,
          maxE1RM: assignMaxEpley,
          volume: assignVol,
          doneSetsCount: completedSetRows,
          category,
          exerciseName: displayExName,
          loadMode,
          trackingMode: eligibility.trackingMode,
          hasValidMetadata: eligibility.hasValidMetadata,
          metricSource: eligibility.source,
          metricEligibility: eligibility
        });

        if (isFirstAssignment) {
          accum.loggedSets = loggedSets;
          accum.doneSets = doneSets;
          accum.workingDoneSetsCount = completedWorkingSets;
          accum.firstBestSetReps = segBestSetReps;
          accum.firstTotalReps = segTotalReps;
          accum.firstBestAddedLoad = segBestAddedLoad;
          accum.firstMinAssistanceWeight = segMinAssistanceWeight;
        } else {
          for (let i = 0; i < loggedSets.length; i++) {
            accum.loggedSets.push(loggedSets[i]);
          }
          for (let i = 0; i < doneSets.length; i++) {
            accum.doneSets.push(doneSets[i]);
          }
          accum.workingDoneSetsCount += completedWorkingSets;
          accum.segments!.push({
            assignmentId: assignmentKey,
            sets: doneSets,
            loggedSets,
            doneSetsCount: completedSetRows,
            category,
            exerciseName: displayExName,
            loadMode,
            trackingMode: eligibility.trackingMode,
            hasValidMetadata: eligibility.hasValidMetadata,
            metricSource: eligibility.source,
            metricEligibility: eligibility,
            volume: eligibility.supportsExternalTonnage ? assignVol : 0,
            maxW: supportsWeightPR ? assignMaxW : 0,
            maxE1RM: supportsE1RM ? assignMaxEpley : 0,
            bestSetReps: segBestSetReps,
            totalReps: segTotalReps,
            bestAddedLoad: supportsAddedLoad ? segBestAddedLoad : null,
            minAssistanceWeight: supportsAssistance ? segMinAssistanceWeight : null
          });
        }

        if (completedSetRows === 0) {
          continue;
        }

        // Resolve muscle profile strictly from immutable snapshot when present, otherwise cached definition lookup
        let muscleProfile: ExerciseMuscleProfile | undefined;
        if (snap) {
          muscleProfile = resolveSnapshotMuscleProfile(snap, rawDef);
        } else {
          muscleProfile = muscleProfileByExId.get(normId);
          if (!muscleProfile) {
            const fallbackDef = rawDef || { id: normId, name: exMeta.name, target: exMeta.target };
            muscleProfile = resolveExerciseMuscleProfile(fallbackDef);
            muscleProfileByExId.set(normId, muscleProfile);
          }
        }

        // Attribution coverage & stimulus accounting strictly over non-warmup working sets
        if (completedWorkingSets > 0) {
          const dateCoverage = muscleAttributionCoverageByDate[log.date];
          if (dateCoverage) {
            dateCoverage.totalEligibleSets += completedWorkingSets;
            if (muscleProfile.source === 'curated') {
              dateCoverage.curatedSets += completedWorkingSets;
            } else if (muscleProfile.source === 'user_structured') {
              dateCoverage.userStructuredSets += completedWorkingSets;
            } else if (muscleProfile.source === 'inferred') {
              dateCoverage.inferredSets += completedWorkingSets;
            } else {
              dateCoverage.unclassifiedSets += completedWorkingSets;
            }
          }

          const dayStimulus = muscleStimulusByDate[log.date];
          if (dayStimulus && muscleProfile.involvements.length > 0) {
            for (let mIdx = 0; mIdx < muscleProfile.involvements.length; mIdx++) {
              const inv = muscleProfile.involvements[mIdx];
              const wse = getRoleWeight(inv.role);
              dayStimulus[inv.muscle] = (dayStimulus[inv.muscle] || 0) + wse * completedWorkingSets;
              lifetimeLastTrainedDateByMuscle[inv.muscle] = log.date;
            }
          }

          setsByMuscleCategoryByDate[log.date][category] =
            (setsByMuscleCategoryByDate[log.date][category] || 0) + completedWorkingSets;
          movementPatternSetsByDate[log.date][movementPattern] =
            (movementPatternSetsByDate[log.date][movementPattern] || 0) + completedWorkingSets;
          setsByMuscle[category] = (setsByMuscle[category] || 0) + completedWorkingSets;
        }

        totalLifetimeSets += completedSetRows;
        totalLifetimeWorkingSets += completedWorkingSets;
        completedSetsByDate[log.date] = (completedSetsByDate[log.date] || 0) + completedSetRows;
        completedWorkingSetsByDate[log.date] = (completedWorkingSetsByDate[log.date] || 0) + completedWorkingSets;

        if (routineKey) {
          setsByRoutine[routineKey] = (setsByRoutine[routineKey] || 0) + completedSetRows;
        }
      }

      // Finalize exactly one ExerciseSessionHistoryEntry per (log, normId)
      const recordedMuscleFreqForLog = new Set<MuscleCategory>();
      const setLatestLoggedSessionDeterministically = (normId: string, candidate: ExerciseSessionHistoryEntry) => {
        const existing = latestLoggedSessionByExercise.get(normId);
        if (!existing) {
          latestLoggedSessionByExercise.set(normId, candidate);
          return;
        }
        if (candidate.date > existing.date || (candidate.date === existing.date && candidate.logId.localeCompare(existing.logId) >= 0)) {
          latestLoggedSessionByExercise.set(normId, candidate);
        }
      };

      perExMap.forEach((accum) => {
        const {
          normId,
          exMeta,
          displayExName,
          category,
          doneSets,
          loggedSets,
          segments,
          hasConflict
        } = accum;

        let supportsExternalTonnage = false;
        let supportsWeightPR = false;
        let supportsE1RM = false;
        let supportsRepBandPR = false;
        let supportsRepTracking = false;
        let supportsAddedLoad = false;
        let supportsAssistance = false;
        let resolvedLoadMode: ExerciseLoadMode | null;
        let resolvedTrackingMode: ExerciseTrackingMode | null;
        let resolvedHasValidMetadata: boolean;
        let resolvedMetricSource: 'snapshot' | 'definition' | 'unknown';
        let aggregateEligibility: ExerciseMetricEligibility;
        let repLoadMode: 'bodyweight' | 'added_load' | 'assistance' | null = null;

        if (!segments) {
          // Fast path: ordinary single-assignment exercise session (zero segment array/object allocations)
          const firstElig = accum.firstEligibility;
          if (doneSets.length > 0) {
            supportsExternalTonnage = firstElig.supportsExternalTonnage;
            supportsWeightPR = firstElig.supportsWeightPR;
            supportsE1RM = firstElig.supportsE1RM;
            supportsRepBandPR = firstElig.supportsRepBandPR;
            supportsRepTracking = firstElig.supportsRepTracking;
            supportsAddedLoad = firstElig.supportsAddedLoad;
            supportsAssistance = firstElig.supportsAssistance;
            if (
              accum.firstHasValidMetadata &&
              firstElig.supportsRepTracking &&
              (accum.firstLoadMode === 'bodyweight' ||
                accum.firstLoadMode === 'added_load' ||
                accum.firstLoadMode === 'assistance')
            ) {
              repLoadMode = accum.firstLoadMode;
            }
          }
          resolvedLoadMode = accum.firstLoadMode;
          resolvedTrackingMode = accum.firstTrackingMode;
          resolvedHasValidMetadata = accum.firstHasValidMetadata;
          resolvedMetricSource = !resolvedHasValidMetadata ? 'unknown' : accum.firstMetricSource;
          aggregateEligibility = firstElig;
        } else {
          // Single pass over materialized multi-assignment segments
          let firstDoneSeg: ExerciseAssignmentSegment | null = null;
          let hasAnyValidDone = false;
          let hasSnapshotDone = false;
          let hasDefinitionDone = false;
          let hasAnyValidAll = false;
          let hasSnapshotAll = false;
          let hasDefinitionAll = false;

          for (let i = 0; i < segments.length; i++) {
            const seg = segments[i];
            if (seg.hasValidMetadata) hasAnyValidAll = true;
            if (seg.metricSource === 'snapshot') hasSnapshotAll = true;
            else if (seg.metricSource === 'definition') hasDefinitionAll = true;

            if (seg.doneSetsCount > 0) {
              if (!firstDoneSeg) firstDoneSeg = seg;
              const segElig = seg.metricEligibility;
              if (segElig.supportsExternalTonnage) supportsExternalTonnage = true;
              if (segElig.supportsWeightPR) supportsWeightPR = true;
              if (segElig.supportsE1RM) supportsE1RM = true;
              if (segElig.supportsRepBandPR) supportsRepBandPR = true;
              if (segElig.supportsRepTracking) supportsRepTracking = true;
              if (segElig.supportsAddedLoad) supportsAddedLoad = true;
              if (segElig.supportsAssistance) supportsAssistance = true;
              if (seg.hasValidMetadata) hasAnyValidDone = true;
              if (seg.metricSource === 'snapshot') hasSnapshotDone = true;
              else if (seg.metricSource === 'definition') hasDefinitionDone = true;
              if (
                repLoadMode === null &&
                seg.hasValidMetadata &&
                segElig.supportsRepTracking &&
                (seg.loadMode === 'bodyweight' ||
                  seg.loadMode === 'added_load' ||
                  seg.loadMode === 'assistance')
              ) {
                repLoadMode = seg.loadMode;
              }
            }
          }

          const firstActiveSeg = firstDoneSeg ?? segments[0];
          const hasAnyValidActive = firstDoneSeg ? hasAnyValidDone : hasAnyValidAll;
          const hasSnapshotActive = firstDoneSeg ? hasSnapshotDone : hasSnapshotAll;
          const hasDefinitionActive = firstDoneSeg ? hasDefinitionDone : hasDefinitionAll;

          resolvedLoadMode = hasConflict ? null : firstActiveSeg.loadMode;
          resolvedTrackingMode = hasConflict ? null : firstActiveSeg.trackingMode;
          resolvedHasValidMetadata = hasConflict ? hasAnyValidActive : firstActiveSeg.hasValidMetadata;
          resolvedMetricSource = !resolvedHasValidMetadata
            ? 'unknown'
            : hasSnapshotActive
              ? 'snapshot'
              : hasDefinitionActive
                ? 'definition'
                : 'unknown';

          aggregateEligibility = hasConflict
            ? {
                isKnown: resolvedHasValidMetadata,
                hasValidMetadata: resolvedHasValidMetadata,
                loadMode: null,
                trackingMode: null,
                source: resolvedMetricSource,
                supportsExternalTonnage,
                supportsWeightPR,
                supportsE1RM,
                supportsRepBandPR,
                supportsRepTracking,
                supportsAddedLoad,
                supportsAssistance
              }
            : firstActiveSeg.metricEligibility;
        }

        if (doneSets.length === 0) {
          setLatestLoggedSessionDeterministically(normId, {
            date: log.date,
            sets: [],
            loggedSets,
            logId: log.id,
            maxW: 0,
            maxE1RM: 0,
            volume: 0,
            doneSetsCount: 0,
            category,
            exerciseName: displayExName,
            loadMode: resolvedLoadMode,
            trackingMode: resolvedTrackingMode,
            hasValidMetadata: resolvedHasValidMetadata,
            metricSource: resolvedMetricSource,
            metricEligibility: aggregateEligibility,
            ...(segments ? { assignmentSegments: segments } : {}),
            ...(hasConflict ? { hasConflictingAssignmentEligibility: true } : {})
          });
          return;
        }

        const exSessionVol = accum.volume;
        logSessionVol += exSessionVol;

        volumeByMuscle[category] = (volumeByMuscle[category] || 0) + exSessionVol;
        if (exSessionVol > 0) {
          volumeByMuscleCategoryByDate[log.date][category] =
            (volumeByMuscleCategoryByDate[log.date][category] || 0) + exSessionVol;
        }
        muscleOccurrence[category].add(log.id);
        if (muscleFrequencyByDate[log.date] && !recordedMuscleFreqForLog.has(category)) {
          recordedMuscleFreqForLog.add(category);
          muscleFrequencyByDate[log.date][category] = (muscleFrequencyByDate[log.date][category] || 0) + 1;
        }

        volumeByExercise.set(normId, (volumeByExercise.get(normId) || 0) + exSessionVol);

        if (!exerciseCountsMap.has(normId)) {
          exerciseCountsMap.set(normId, { count: 0, volume: 0, name: exMeta.name, category, resolvedMeta: exMeta });
        }
        const freqEntry = exerciseCountsMap.get(normId)!;
        freqEntry.count += 1;
        freqEntry.volume += exSessionVol;

        const sessionHistoryItem: ExerciseSessionHistoryEntry = {
          date: log.date,
          sets: doneSets,
          loggedSets,
          logId: log.id,
          maxW: supportsWeightPR ? accum.maxW : 0,
          maxE1RM: supportsE1RM ? accum.maxEpley : 0,
          volume: supportsExternalTonnage ? exSessionVol : 0,
          doneSetsCount: doneSets.length,
          category,
          exerciseName: displayExName,
          loadMode: resolvedLoadMode,
          trackingMode: resolvedTrackingMode,
          hasValidMetadata: resolvedHasValidMetadata,
          metricSource: resolvedMetricSource,
          metricEligibility: aggregateEligibility,
          ...(segments ? { assignmentSegments: segments } : {}),
          ...(hasConflict ? { hasConflictingAssignmentEligibility: true } : {})
        };

        setLatestLoggedSessionDeterministically(normId, sessionHistoryItem);

        if (!historyByExercise.has(normId)) {
          historyByExercise.set(normId, []);
        }
        historyByExercise.get(normId)!.push(sessionHistoryItem);

        if (!sessionsByExercise[normId]) {
          sessionsByExercise[normId] = [];
        }
        sessionsByExercise[normId].push(sessionHistoryItem);

        if (supportsE1RM && accum.maxEpley > 0) {
          if (!e1rmHistoryByExercise.has(normId)) {
            e1rmHistoryByExercise.set(normId, []);
          }
          e1rmHistoryByExercise.get(normId)!.push({
            date: log.date,
            displayDate: completedDisplayDate,
            epley1RM: accum.maxEpley,
            setDetail: accum.maxSetDetail
          });
        } else if (
          supportsRepTracking &&
          !supportsE1RM &&
          (accum.bestSetReps > 0 || accum.bestAddedLoad !== null || accum.minAssistanceWeight !== null) &&
          repLoadMode
        ) {
          if (!nonExternalProgressionByExercise.has(normId)) {
            nonExternalProgressionByExercise.set(normId, []);
          }
          let detail = `${accum.bestSetReps} reps best · ${accum.totalReps} total`;
          if (supportsAddedLoad && accum.bestAddedLoad !== null) {
            detail = accum.repsAtBestAddedLoad > 0
              ? `+${accum.bestAddedLoad}kg × ${accum.repsAtBestAddedLoad} reps`
              : `+${accum.bestAddedLoad}kg`;
          } else if (supportsAssistance && accum.minAssistanceWeight !== null) {
            detail = accum.repsAtMinAssistance > 0
              ? `${accum.minAssistanceWeight}kg assist × ${accum.repsAtMinAssistance} reps`
              : `${accum.minAssistanceWeight}kg assist`;
          }
          nonExternalProgressionByExercise.get(normId)!.push({
            date: log.date,
            displayDate: completedDisplayDate,
            logId: log.id,
            loadMode: repLoadMode,
            completedSetsCount: accum.workingDoneSetsCount > 0 ? accum.workingDoneSetsCount : doneSets.length,
            bestSetReps: accum.bestSetReps,
            totalReps: accum.totalReps,
            bestAddedLoad: accum.bestAddedLoad,
            repsAtBestAddedLoad: accum.repsAtBestAddedLoad,
            minAssistanceWeight: accum.minAssistanceWeight,
            repsAtMinAssistance: accum.repsAtMinAssistance,
            detail
          });
        }
      });
    }

    // Accumulate total lifetime volume and date/routine/week aggregations only for completed sessions
    if (isCompleted) {
      totalLifetimeVolume += logSessionVol;

      if (log.date && logSessionVol > 0) {
        volumeByDate[log.date] = (volumeByDate[log.date] || 0) + logSessionVol;

        if (parsedCompletedDate) {
          try {
            const weekStr = format(startOfWeek(parsedCompletedDate, { weekStartsOn: 1 }), 'MMM dd, yyyy');
            weeklyVolumeMap[weekStr] = (weeklyVolumeMap[weekStr] || 0) + logSessionVol;
          } catch (_) {}
        }
      }

      if (routineKey) {
        volumeByRoutine[routineKey] = (volumeByRoutine[routineKey] || 0) + logSessionVol;
      }
    }
  });

  // Biggest week ever
  let biggestWeek = { weekStr: 'N/A', volume: 0 };
  Object.entries(weeklyVolumeMap).forEach(([wStr, vol]) => {
    if (vol > biggestWeek.volume) {
      biggestWeek = { weekStr: wStr, volume: vol };
    }
  });

  // Frequency array sorted descending
  const frequencyByExercise: ExerciseFrequencyStat[] = Array.from(exerciseCountsMap.entries()).map(([id, val]) => ({
    exerciseDefinitionId: id,
    name: val.name,
    count: val.count,
    volume: val.volume,
    category: val.category
  })).sort((a, b) => b.count - a.count || b.volume - a.volume);

  // PR lists sorted descending
  const weightPRs = Array.from(weightPRsMap.values()).sort((a, b) => b.weight - a.weight || b.reps - a.reps);
  const e1RMPRs = Array.from(e1RMPRsMap.values()).sort((a, b) => b.maxEpley - a.maxEpley);

  // Frequency by muscle
  const frequencyByMuscle = createEmptyMuscleCategoryRecord();
  MUSCLE_CATEGORIES.forEach(cat => {
    frequencyByMuscle[cat] = muscleOccurrence[cat]?.size || 0;
  });

  const distinctDates = Array.from(logsByDate.keys());

  const exerciseIndex = new Map<string, ExerciseIndexEntry>();
  exerciseCountsMap.forEach((freqVal, exId) => {
    const ascendingSessions = historyByExercise.get(exId) || [];
    const sessions = [...ascendingSessions].reverse();
    const latestSession = sessions[0] || null;
    const completedSets = completedSetsByExercise.get(exId) || [];
    const weightPR = weightPRsMap.get(exId) || null;
    const e1RMPR = e1RMPRsMap.get(exId) || null;
    const progression = e1rmHistoryByExercise.get(exId) || [];
    const maxWeight = maxWeightByExercise.get(exId) || 0;

    exerciseIndex.set(exId, {
      exerciseDefinitionId: exId,
      name: freqVal.name,
      category: freqVal.category,
      resolvedExercise: freqVal.resolvedMeta,
      sessions,
      latestSession,
      completedSets,
      totalVolume: freqVal.volume,
      sessionCount: freqVal.count,
      maxWeight,
      weightPR,
      e1RMPR,
      progression
    });
  });

  const calendarCurrentStreak = computeCalendarTrainingStreakFromDates(completedDatesSet, validNow);
  const calendarLongestStreak = computeLongestStreakFromDates(Array.from(completedDatesSet));

  const lifetimeStats: LifetimeStats = {
    totalSessions: totalCompletedSessions,
    totalVolume: totalLifetimeVolume,
    totalSets: totalLifetimeSets,
    totalWorkingSets: totalLifetimeWorkingSets,
    totalMinutes: totalLifetimeMinutes,
    measuredSessionsCount: measuredLifetimeCount,
    calendarTrainingStreak: calendarCurrentStreak,
    longestCalendarStreak: calendarLongestStreak,
    currentStreak: calendarCurrentStreak,
    longestStreak: calendarLongestStreak,
    consecutiveDaysStreak: calendarCurrentStreak,
    consecutiveCalendarStreak: calendarCurrentStreak,
    firstSessionDate: firstCompletedDate,
    lastSessionDate: lastCompletedDate
  };

  return {
    sortedLogsDescending,
    sortedLogsAscending,
    logsByDate,
    distinctDates,
    volumeByDate,
    completedSetsByDate,
    completedWorkingSetsByDate,
    eligibleSetRowsByDate,
    completedSessionCountByDate,
    volumeByMuscleCategoryByDate,
    setsByMuscleCategoryByDate,
    movementPatternSetsByDate,
    plannedSetsByDate,
    exerciseMetaById,
    logsByRoutine,
    logsByWorkout: logsByRoutine,
    sessionsByExercise,
    volumeByRoutine,
    volumeByWorkout: volumeByRoutine,
    setsByRoutine,
    setsByWorkout: setsByRoutine,
    muscleFrequencyByDate,
    exerciseIndex,
    latestLoggedSessionByExercise,
    latestLoggedSessionByAssignment,
    historyByExercise,
    completedSetsByExercise,
    volumeByExercise,
    volumeByMuscle,
    setsByMuscle,
    frequencyByMuscle,
    frequencyByExercise,
    weightPRsMap,
    weightPRs,
    e1RMPRsMap,
    e1RMPRs,
    repBandPRsMap,
    e1rmHistoryByExercise,
    nonExternalProgressionByExercise,
    lifetimeStats,
    weeklyVolumeMap,
    biggestWeek,
    muscleStimulusByDate,
    muscleAttributionCoverageByDate,
    lifetimeLastTrainedDateByMuscle,
    referenceTodayStr: todayStr
  };
}

// -------------------------------------------------------------
// PURE SELECTORS (Fast, non-allocating reads over pre-computed FitnessIndex)
// -------------------------------------------------------------

export {
  selectSortedLogs,
  selectLifetimeStats,
  selectWeightPRs,
  selectE1RMPRs,
  selectExerciseWeightPR,
  selectExerciseE1RMPR,
  selectHistoryForExercise,
  selectLatestForExercise,
  selectNextCycleDay,
  selectCycleDayForDate,
  type CoreWorkoutMapValidationResult,
  buildValidatedCoreWorkoutMap,
  selectCoreWorkoutForCycleDay,
  selectTodayCoreWorkout,
  isNewPersonalBest,
  selectExerciseHistory,
  selectExercise1RMProgression,
  selectDefault1RMExerciseId,
  selectMuscleDistribution,
  selectExerciseFrequency,
  selectWeightSummary,
  type MonthlyHeatmapSummary,
  selectMonthlyHeatmapSummary,
  type PreviousSetSummary,
  type PreviousPerformanceComparison,
  selectBestPreviousSet,
  compareExercisePerformanceToPrevious,
  type ProgrammedFinishStatus,
  getProgrammedFinishStatus,
  selectSessionExternalVolume,
} from './derived/indexSelectors';

export {
  type TimeRangeAnalyticsProgramOptions,
  selectTimeRangeAnalytics,
  selectWeeklyAnalyticsTrends,
  selectMovementPatternBalance,
  selectRepBandPRs,
  selectNonExternalExerciseProgressions,
} from './derived/analyticsSelectors';



