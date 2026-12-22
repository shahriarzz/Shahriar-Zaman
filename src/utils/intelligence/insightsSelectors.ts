import { format } from 'date-fns';
import { SetLog } from '../../types/fitness';
import type {
  FitnessIndex,
  ExerciseIndexEntry,
  WeeklyAnalyticsTrendsResult,
  PeriodComparisonSummary,
  MovementPatternBalanceResult,
  AnalyticsTimeRange
} from '../fitnessDerivedSelectors';
import { ALL_MUSCLE_GROUPS, MUSCLE_GROUP_LABELS, MuscleBalanceResult, MuscleGroup } from '../muscleIntelligence';
import {
  isCompletedSession,
  parseStrictWeight,
  parseStrictReps,
  calculateE1RM,
  isValidCalendarDate,
  resolveLocalCalendarDate
} from '../fitnessCalculations';
import { resolveExerciseMetricEligibility } from '../exerciseResolver';
import type {
  DateRange,
  EvidenceProgressFinding,
  ExerciseProgressionComparisonItem,
  ExerciseProgressionStatus,
  LongitudinalBalanceAlert,
  PREvent,
  UnifiedPerformanceInsight,
} from './types';

/**
 * Calculates canonical PR events across session history.
 * Strictly tracks external-load exercises.
 * Invariant: A single completed set that simultaneously establishes a Weight PR and e1RM PR
 * counts as ONE user-visible PR event.
 */
export function calculatePREvents(
  index: FitnessIndex,
  referenceToday?: Date | string
): PREvent[] {
  const prEvents: PREvent[] = [];
  const runningMaxWeight = new Map<string, number>();
  const runningMaxWeightReps = new Map<string, number>();
  const runningMaxE1RM = new Map<string, number>();

  let cutoffTodayStr = index.referenceTodayStr;
  if (referenceToday !== undefined) {
    cutoffTodayStr = format(resolveLocalCalendarDate(referenceToday), 'yyyy-MM-dd');
  } else if (!cutoffTodayStr) {
    cutoffTodayStr = format(new Date(), 'yyyy-MM-dd');
  }

  // Process chronologically across verified non-future completed sessions
  const chronologicalLogs = index.sortedLogsAscending.filter(
    log => isCompletedSession(log) && isValidCalendarDate(log.date) && log.date <= cutoffTodayStr!
  );

  chronologicalLogs.forEach(log => {
    const monthKey = log.date.substring(0, 7);
    const setCounterByNormId = new Map<string, number>();

    Object.entries(log.sets || {}).forEach(([assignmentKey, sets]) => {
      const snap = log.exerciseSnapshots?.[assignmentKey];
      const performedDefId =
        snap?.exerciseDefinitionId && snap.exerciseDefinitionId.trim()
          ? snap.exerciseDefinitionId.trim()
          : assignmentKey;
      const meta = index.exerciseMetaById.get(performedDefId);
      const eligibility = resolveExerciseMetricEligibility({ snapshot: snap, meta });
      if (!eligibility.supportsWeightPR && !eligibility.supportsE1RM) return;
      const normId = meta?.id || performedDefId;
      const exName =
        snap?.name && snap.name !== 'Unknown Exercise' && !snap.metadataIncomplete
          ? snap.name
          : (meta?.name || 'Exercise');

      (sets as SetLog[]).forEach((set) => {
        const sIdx = setCounterByNormId.get(normId) || 0;
        setCounterByNormId.set(normId, sIdx + 1);
        if (!set.done || set.setType === 'warmup') return;
        const w = parseStrictWeight(set.weight, 0.0001, 5000);
        const r = parseStrictReps(set.reps, 1, 1000);
        if (w === null || r === null) return;

        const e1rm = calculateE1RM(w, r);

        const prevMaxW = runningMaxWeight.get(normId) || 0;
        const prevMaxWReps = runningMaxWeightReps.get(normId) || 0;
        const prevMaxE1 = runningMaxE1RM.get(normId) || 0;

        const isWeightPR = w > prevMaxW || (w === prevMaxW && r > prevMaxWReps);
        const isE1RMPR = e1rm > prevMaxE1;

        if (isWeightPR || isE1RMPR) {
          prEvents.push({
            id: `${log.id}_${normId}_${sIdx}`,
            logId: log.id,
            exerciseDefinitionId: normId,
            exerciseName: exName,
            date: log.date,
            monthKey,
            weight: w,
            reps: r,
            e1rm,
            isWeightPR,
            isE1RMPR
          });

          if (isWeightPR) {
            runningMaxWeight.set(normId, w);
            runningMaxWeightReps.set(normId, r);
          }
          if (isE1RMPR) runningMaxE1RM.set(normId, e1rm);
        }
      });
    });
  });

  return prEvents;
}

/**
 * Classifies per-exercise weighted e1RM progression across equal-length windows.
 * Thresholds: >= +2.5% improving, <= -2.5% declining, otherwise maintaining.
 * Excludes non-external movements and exercises lacking positive e1RM in either window.
 */
export function selectExerciseProgressionComparisons(
  index: FitnessIndex,
  currentRange: DateRange,
  comparisonRange: DateRange
): ExerciseProgressionComparisonItem[] {
  const results: ExerciseProgressionComparisonItem[] = [];

  index.exerciseIndex.forEach(entry => {
    const fallbackEligibility = resolveExerciseMetricEligibility({ meta: entry.resolvedExercise });
    const isSessionEligible = (s: ExerciseIndexEntry['sessions'][number]) =>
      s.metricEligibility ? s.metricEligibility.supportsE1RM : fallbackEligibility.supportsE1RM;

    const currentSessions = entry.sessions.filter(
      s => isSessionEligible(s) && isValidCalendarDate(s.date) && s.date >= currentRange.start && s.date <= currentRange.end && s.maxE1RM > 0
    );
    const previousSessions = entry.sessions.filter(
      s => isSessionEligible(s) && isValidCalendarDate(s.date) && s.date >= comparisonRange.start && s.date <= comparisonRange.end && s.maxE1RM > 0
    );

    if (currentSessions.length === 0 || previousSessions.length === 0) {
      return;
    }

    const currentBestE1RM = Math.round(Math.max(...currentSessions.map(s => s.maxE1RM)) * 10) / 10;
    const previousBestE1RM = Math.round(Math.max(...previousSessions.map(s => s.maxE1RM)) * 10) / 10;
    if (currentBestE1RM <= 0 || previousBestE1RM <= 0) return;

    const percentChange = Math.round((((currentBestE1RM - previousBestE1RM) / previousBestE1RM) * 100) * 10) / 10;
    const status: ExerciseProgressionStatus =
      percentChange >= 2.5
        ? 'improving'
        : percentChange <= -2.5
        ? 'declining'
        : 'maintaining';

    results.push({
      exerciseDefinitionId: entry.exerciseDefinitionId,
      exerciseName: entry.name,
      currentBestE1RM,
      previousBestE1RM,
      percentChange,
      status,
      currentRange,
      previousRange: comparisonRange,
      currentSamples: currentSessions.length,
      previousSamples: previousSessions.length
    });
  });

  return results.sort(
    (a, b) => Math.abs(b.percentChange) - Math.abs(a.percentChange) || a.exerciseName.localeCompare(b.exerciseName)
  );
}

export function selectLongitudinalBalanceAlerts({
  weeklyTrends,
  movementPatternBalance
}: {
  weeklyTrends: WeeklyAnalyticsTrendsResult;
  movementPatternBalance?: MovementPatternBalanceResult;
}): LongitudinalBalanceAlert[] {
  const alerts: LongitudinalBalanceAlert[] = [];
  const completeWeeks = weeklyTrends.weeks.filter(w => w.status === 'complete');

  // 1. Personal-baseline WSE concentration shifts (requires >= 4 complete weeks & >= 70% coverage)
  if (completeWeeks.length >= 4) {
    const baselineWeeks = completeWeeks.slice(-4, -1);
    const latestComplete = completeWeeks[completeWeeks.length - 1];
    const latestCov = latestComplete.attributionCoverage.coveragePercent;
    const minBaselineCov = baselineWeeks.reduce<number>(
      (minVal, w) => Math.min(minVal, w.attributionCoverage.coveragePercent ?? 0),
      100
    );

    if (
      latestCov !== null &&
      latestCov >= 70 &&
      minBaselineCov >= 70 &&
      latestComplete.totalWSE > 0
    ) {
      const shiftCandidates: { muscle: MuscleGroup; latestShare: number; baselineShare: number; diffPts: number }[] = [];

      ALL_MUSCLE_GROUPS.forEach(muscle => {
        const latestShare = (latestComplete.wseByMuscle[muscle] / latestComplete.totalWSE) * 100;
        const baselineShares = baselineWeeks
          .filter(w => w.totalWSE > 0)
          .map(w => (w.wseByMuscle[muscle] / w.totalWSE) * 100);
        if (baselineShares.length < 3) return;
        const avgBaselineShare = baselineShares.reduce((s, v) => s + v, 0) / baselineShares.length;
        const diffPts = latestShare - avgBaselineShare;
        if (diffPts >= 12 && latestShare >= avgBaselineShare * 1.5) {
          shiftCandidates.push({
            muscle,
            latestShare: Math.round(latestShare * 10) / 10,
            baselineShare: Math.round(avgBaselineShare * 10) / 10,
            diffPts: Math.round(diffPts * 10) / 10
          });
        }
      });

      shiftCandidates
        .sort((a, b) => b.diffPts - a.diffPts || a.muscle.localeCompare(b.muscle))
        .slice(0, 2)
        .forEach(cand => {
          alerts.push({
            id: `wse-shift-${cand.muscle}`,
            kind: 'muscle_distribution_shift',
            severity: 'info',
            muscle: cand.muscle,
            title: `${MUSCLE_GROUP_LABELS[cand.muscle]} WSE concentration shift`,
            summary: `${MUSCLE_GROUP_LABELS[cand.muscle]} accounted for ${cand.latestShare}% of completed WSE in ${latestComplete.label} (${cand.baselineShare}% prior 3-week baseline) — higher than your recent personal distribution.`,
            weeksObserved: 4,
            matchingWeeksCount: 1,
            coveragePercent: latestCov
          });
        });
    }
  }

  // 3. Explicit low movement-pattern coverage disclosure when requested
  if (
    movementPatternBalance &&
    movementPatternBalance.totalEligibleSets >= 10 &&
    movementPatternBalance.coveragePercent !== null &&
    movementPatternBalance.coveragePercent < 50
  ) {
    alerts.push({
      id: 'movement-pattern-coverage-low',
      kind: 'coverage_notice',
      severity: 'info',
      title: 'Movement pattern classification incomplete',
      summary: `${movementPatternBalance.classifiedSets} of ${movementPatternBalance.totalEligibleSets} completed sets (${movementPatternBalance.coveragePercent}%) have an assigned movement pattern.`,
      weeksObserved: completeWeeks.length,
      matchingWeeksCount: 0,
      coveragePercent: movementPatternBalance.coveragePercent
    });
  }

  return alerts;
}

export function selectEvidenceProgressFindings({
  timeRange,
  periodComparison,
  weeklyTrends,
  exerciseProgressions,
  longitudinalAlerts,
  muscleBalance
}: {
  timeRange: AnalyticsTimeRange;
  periodComparison: PeriodComparisonSummary | null;
  weeklyTrends: WeeklyAnalyticsTrendsResult;
  exerciseProgressions: ExerciseProgressionComparisonItem[];
  longitudinalAlerts: LongitudinalBalanceAlert[];
  muscleBalance?: MuscleBalanceResult;
}): EvidenceProgressFinding[] {
  const findings: EvidenceProgressFinding[] = [];
  const usedMetrics = new Set<string>();

  // 1. Strongest comparable weighted improvement
  const topImprovement = exerciseProgressions
    .filter(p => p.status === 'improving')
    .sort((a, b) => b.percentChange - a.percentChange || a.exerciseName.localeCompare(b.exerciseName))[0];
  if (topImprovement) {
    usedMetrics.add(`ex:${topImprovement.exerciseDefinitionId}`);
    findings.push({
      id: `strength-up-${topImprovement.exerciseDefinitionId}`,
      type: 'strength_improvement',
      priority: 1,
      summary: `${topImprovement.exerciseName} estimated 1RM rose +${topImprovement.percentChange}% (${topImprovement.previousBestE1RM}kg to ${topImprovement.currentBestE1RM}kg) vs prior window.`,
      currentValue: `${topImprovement.currentBestE1RM}kg`,
      previousValue: `${topImprovement.previousBestE1RM}kg`,
      changeText: `+${topImprovement.percentChange}%`,
      currentRange: topImprovement.currentRange,
      previousRange: topImprovement.previousRange,
      sampleCount: topImprovement.currentSamples + topImprovement.previousSamples,
      coveragePercent: null,
      confidence: topImprovement.currentSamples >= 2 && topImprovement.previousSamples >= 2 ? 'high' : 'medium',
      entityIds: [topImprovement.exerciseDefinitionId]
    });
  }

  // 2. Comparable weighted decline
  const topDecline = exerciseProgressions
    .filter(p => p.status === 'declining')
    .sort((a, b) => a.percentChange - b.percentChange || a.exerciseName.localeCompare(b.exerciseName))[0];
  if (topDecline) {
    usedMetrics.add(`ex:${topDecline.exerciseDefinitionId}`);
    findings.push({
      id: `strength-down-${topDecline.exerciseDefinitionId}`,
      type: 'strength_decline',
      priority: 2,
      summary: `${topDecline.exerciseName} estimated 1RM declined ${topDecline.percentChange}% (${topDecline.previousBestE1RM}kg to ${topDecline.currentBestE1RM}kg) vs prior window.`,
      currentValue: `${topDecline.currentBestE1RM}kg`,
      previousValue: `${topDecline.previousBestE1RM}kg`,
      changeText: `${topDecline.percentChange}%`,
      currentRange: topDecline.currentRange,
      previousRange: topDecline.previousRange,
      sampleCount: topDecline.currentSamples + topDecline.previousSamples,
      coveragePercent: null,
      confidence: topDecline.currentSamples >= 2 && topDecline.previousSamples >= 2 ? 'high' : 'medium',
      entityIds: [topDecline.exerciseDefinitionId]
    });
  }

  // 3. Period-over-period external tonnage change (valid positive prior baseline only)
  if (
    timeRange !== 'all' &&
    periodComparison &&
    periodComparison.volume.status === 'valid' &&
    periodComparison.volume.changePct !== null &&
    Math.abs(periodComparison.volume.changePct) >= 10 &&
    periodComparison.current.completedSessions >= 2 &&
    periodComparison.previous.completedSessions >= 2
  ) {
    const pct = periodComparison.volume.changePct;
    const sign = pct > 0 ? '+' : '';
    usedMetrics.add('period_volume');
    findings.push({
      id: `volume-shift-${periodComparison.currentRange.start}`,
      type: 'workload_change',
      priority: 3,
      summary: `Completed external-load tonnage changed ${sign}${pct}% (${Math.round(periodComparison.previous.volume).toLocaleString()} kg to ${Math.round(periodComparison.current.volume).toLocaleString()} kg) vs preceding ${timeRange.toUpperCase()}.`,
      currentValue: `${Math.round(periodComparison.current.volume).toLocaleString()} kg`,
      previousValue: `${Math.round(periodComparison.previous.volume).toLocaleString()} kg`,
      changeText: `${sign}${pct}%`,
      currentRange: periodComparison.currentRange,
      previousRange: periodComparison.previousRange,
      sampleCount: periodComparison.current.completedSessions + periodComparison.previous.completedSessions,
      coveragePercent: null,
      confidence: periodComparison.current.completedSessions >= 4 && periodComparison.previous.completedSessions >= 4 ? 'high' : 'medium',
      entityIds: []
    });
  } else if (
    timeRange !== 'all' &&
    periodComparison &&
    periodComparison.completedSets.status === 'valid' &&
    periodComparison.completedSets.changePct !== null &&
    Math.abs(periodComparison.completedSets.changePct) >= 15 &&
    periodComparison.current.completedSets >= 6 &&
    periodComparison.previous.completedSets >= 6 &&
    !usedMetrics.has('period_volume')
  ) {
    const pct = periodComparison.completedSets.changePct;
    const sign = pct > 0 ? '+' : '';
    usedMetrics.add('period_sets');
    findings.push({
      id: `sets-shift-${periodComparison.currentRange.start}`,
      type: 'workload_change',
      priority: 3,
      summary: `Completed sets changed ${sign}${pct}% (${periodComparison.previous.completedSets} to ${periodComparison.current.completedSets} sets) vs preceding ${timeRange.toUpperCase()}.`,
      currentValue: `${periodComparison.current.completedSets} sets`,
      previousValue: `${periodComparison.previous.completedSets} sets`,
      changeText: `${sign}${pct}%`,
      currentRange: periodComparison.currentRange,
      previousRange: periodComparison.previousRange,
      sampleCount: periodComparison.current.completedSessions + periodComparison.previous.completedSessions,
      coveragePercent: null,
      confidence: 'medium',
      entityIds: []
    });
  }

  // 4. Persistent longitudinal balance alerts (personal distribution baseline)
  longitudinalAlerts.forEach(alert => {
    if (alert.kind === 'coverage_notice') return;
    const metricKey = alert.muscle ? `muscle:${alert.muscle}` : alert.id;
    if (usedMetrics.has(metricKey)) return;
    usedMetrics.add(metricKey);
    findings.push({
      id: `alert-${alert.id}`,
      type: 'balance_alert',
      priority: 4,
      summary: alert.summary,
      currentValue: `${alert.matchingWeeksCount}/${alert.weeksObserved} wks`,
      previousValue: 'Personal baseline',
      changeText: alert.title,
      currentRange: weeklyTrends.rangeStart ? { start: weeklyTrends.rangeStart, end: weeklyTrends.rangeEnd } : null,
      previousRange: null,
      sampleCount: alert.weeksObserved,
      coveragePercent: alert.coveragePercent,
      confidence: alert.weeksObserved >= 4 ? 'high' : 'medium',
      entityIds: alert.muscle ? [alert.muscle] : []
    });
  });

  // 5. Completed session frequency comparison
  if (
    timeRange !== 'all' &&
    periodComparison &&
    periodComparison.completedSessions.status === 'valid' &&
    periodComparison.completedSessions.delta !== null &&
    Math.abs(periodComparison.completedSessions.delta) >= 2
  ) {
    const delta = periodComparison.completedSessions.delta;
    const sign = delta > 0 ? '+' : '';
    usedMetrics.add('period_sessions');
    findings.push({
      id: `cadence-shift-${periodComparison.currentRange.start}`,
      type: 'cadence_change',
      priority: 5,
      summary: `Completed session count moved by ${sign}${delta} (${periodComparison.previous.completedSessions} to ${periodComparison.current.completedSessions} sessions) vs prior equal-length window.`,
      currentValue: `${periodComparison.current.completedSessions} sessions`,
      previousValue: `${periodComparison.previous.completedSessions} sessions`,
      changeText: `${sign}${delta} sessions`,
      currentRange: periodComparison.currentRange,
      previousRange: periodComparison.previousRange,
      sampleCount: periodComparison.current.completedSessions + periodComparison.previous.completedSessions,
      coveragePercent: null,
      confidence: periodComparison.previous.completedSessions >= 3 ? 'high' : 'medium',
      entityIds: []
    });
  }

  // 6. Anatomical WSE distribution comparison (requires >= 60% attribution coverage in both periods)
  if (timeRange !== 'all' && periodComparison) {
    const curBal = muscleBalance || periodComparison.current.muscleBalance;
    const prevBal = periodComparison.previous.muscleBalance;
    const curCov = curBal.coverage.coveragePercent;
    const prevCov = prevBal.coverage.coveragePercent;

    if (
      curCov !== null &&
      prevCov !== null &&
      curCov >= 60 &&
      prevCov >= 60 &&
      curBal.totalAttributedWSE > 0 &&
      prevBal.totalAttributedWSE > 0
    ) {
      const prevShareMap = new Map<MuscleGroup, number>(
        prevBal.allGroups.map(g => [g.muscle, g.sharePercent])
      );
      const topShift = curBal.allGroups
        .map(g => {
          const prevShare = prevShareMap.get(g.muscle) ?? 0;
          return {
            ...g,
            prevShare,
            diff: Math.round((g.sharePercent - prevShare) * 10) / 10
          };
        })
        .sort((a, b) => Math.abs(b.diff) - Math.abs(a.diff) || a.muscle.localeCompare(b.muscle))[0];

      if (topShift && Math.abs(topShift.diff) >= 5 && !usedMetrics.has(`muscle:${topShift.muscle}`)) {
        const sign = topShift.diff > 0 ? '+' : '';
        findings.push({
          id: `wse-period-${topShift.muscle}`,
          type: 'muscle_distribution',
          priority: 6,
          summary: `Estimated ${topShift.label} WSE share shifted ${sign}${topShift.diff} pts (${topShift.prevShare}% to ${topShift.sharePercent}%, ${curCov}% attribution coverage).`,
          currentValue: `${topShift.sharePercent}%`,
          previousValue: `${topShift.prevShare}%`,
          changeText: `${sign}${topShift.diff} pts`,
          currentRange: periodComparison.currentRange,
          previousRange: periodComparison.previousRange,
          sampleCount: curBal.coverage.totalEligibleSets + prevBal.coverage.totalEligibleSets,
          coveragePercent: curCov,
          confidence: curCov >= 80 && prevCov >= 80 ? 'high' : 'medium',
          entityIds: [topShift.muscle]
        });
      }
    }
  }

  return findings.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}

/**
 * Merges evidence findings and longitudinal alerts into one deduplicated, priority-sorted list
 * so Performance Insights never renders duplicate or conflicting cards.
 */
export function selectUnifiedPerformanceInsights({
  evidenceFindings,
  longitudinalAlerts,
  fallbackSentences = []
}: {
  evidenceFindings: EvidenceProgressFinding[];
  longitudinalAlerts: LongitudinalBalanceAlert[];
  fallbackSentences?: string[];
}): UnifiedPerformanceInsight[] {
  const items: UnifiedPerformanceInsight[] = [];
  const seenIds = new Set<string>();

  for (const finding of evidenceFindings || []) {
    if (seenIds.has(finding.id)) continue;
    seenIds.add(finding.id);
    if (finding.id.startsWith('alert-')) {
      seenIds.add(finding.id.slice('alert-'.length));
    }

    const metaLine =
      `${finding.previousValue} → ${finding.currentValue} (${finding.changeText}) · ` +
      `${finding.sampleCount} samples · ${finding.confidence} confidence` +
      (finding.coveragePercent !== null ? ` · ${finding.coveragePercent}% mapped coverage` : '');

    let badgeLabel: string | undefined;
    let badgeColor: 'emerald' | 'amber' | 'red' | 'zinc' = 'zinc';
    if (finding.type === 'strength_improvement') {
      badgeLabel = finding.changeText;
      badgeColor = 'emerald';
    } else if (finding.type === 'strength_decline') {
      badgeLabel = finding.changeText;
      badgeColor = 'red';
    } else if (finding.type === 'balance_alert') {
      badgeLabel = 'Pattern';
      badgeColor = 'zinc';
    }

    items.push({
      id: finding.id,
      priority: finding.priority,
      summary: finding.summary,
      metaLine,
      badgeLabel,
      badgeColor
    });
  }

  for (const alert of longitudinalAlerts || []) {
    if (seenIds.has(alert.id) || seenIds.has(`alert-${alert.id}`)) continue;
    seenIds.add(alert.id);
    const isCaution = alert.severity === 'caution';
    items.push({
      id: alert.id,
      priority: isCaution ? 4 : 7,
      title: alert.title,
      summary: alert.summary,
      badgeLabel: isCaution ? 'Review' : 'Pattern',
      badgeColor: isCaution ? 'amber' : 'zinc'
    });
  }

  if (items.length === 0) {
    return (fallbackSentences || []).map((sentence, idx) => ({
      id: `fallback-insight-${idx}`,
      priority: 99 + idx,
      summary: sentence,
      badgeColor: 'zinc' as const
    }));
  }

  return items.sort((a, b) => a.priority - b.priority || a.id.localeCompare(b.id));
}
