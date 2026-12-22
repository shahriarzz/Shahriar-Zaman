import {
  format,
  parseISO,
  subDays,
  subWeeks,
  startOfWeek,
  endOfWeek,
  eachDayOfInterval
} from 'date-fns';
import type { FitnessIndex, ExerciseIndexEntry } from '../fitnessDerivedSelectors';
import {
  isValidCalendarDate,
  resolveLocalCalendarDate
} from '../fitnessCalculations';
import { resolveExerciseMetricEligibility } from '../exerciseResolver';
import type {
  CalculatePerformanceScoreOptions,
  CalculateStrengthTrendOptions,
  DateRange,
  ExerciseStrengthTrendBreakdown,
  PerformanceEvaluationWindow,
  PerformanceScoreComponent,
  PerformanceScoreInsight,
  StrengthTrendInsight,
} from './types';

/**
 * Calculates the exact median of a numbers array.
 * Odd count -> exact middle value.
 * Even count -> average of the two middle values.
 * Empty array -> 0.
 */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 !== 0
    ? sorted[mid]
    : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Canonical volume calculation for a date range: sum(weight * reps).
 * Invariant: Only completed sets from verified completed sessions contribute.
 */
export function selectVolumeForRange(
  index: FitnessIndex,
  startDate: Date | string,
  endDate: Date | string
): number {
  const startStr = typeof startDate === 'string' ? startDate : format(startDate, 'yyyy-MM-dd');
  const endStr = typeof endDate === 'string' ? endDate : format(endDate, 'yyyy-MM-dd');

  let totalVolume = 0;
  Object.entries(index.volumeByDate).forEach(([dateStr, vol]) => {
    if (dateStr >= startStr && dateStr <= endStr) {
      totalVolume += vol;
    }
  });
  return totalVolume;
}

/**
 * Exercise-level progression calculation comparing two date ranges.
 * Uses best valid Epley e1RM in each range.
 */
function calculateExerciseStrengthTrend(
  exerciseEntry: ExerciseIndexEntry,
  currentRange: DateRange,
  comparisonRange: DateRange
): ExerciseStrengthTrendBreakdown | null {
  // Strength e1RM comparisons apply strictly to sessions with valid external-load weight_reps eligibility
  const fallbackEligibility = resolveExerciseMetricEligibility({ meta: exerciseEntry.resolvedExercise });
  const isSessionEligible = (s: ExerciseIndexEntry['sessions'][number]) =>
    s.metricEligibility ? s.metricEligibility.supportsE1RM : fallbackEligibility.supportsE1RM;

  // entry.sessions only contains completed sessions with completed sets
  const currentSessions = exerciseEntry.sessions.filter(
    s => isSessionEligible(s) && isValidCalendarDate(s.date) && s.date >= currentRange.start && s.date <= currentRange.end && s.maxE1RM > 0
  );
  const previousSessions = exerciseEntry.sessions.filter(
    s => isSessionEligible(s) && isValidCalendarDate(s.date) && s.date >= comparisonRange.start && s.date <= comparisonRange.end && s.maxE1RM > 0
  );

  if (currentSessions.length === 0 || previousSessions.length === 0) {
    return null;
  }

  const currentBestE1RM = Math.max(...currentSessions.map(s => s.maxE1RM));
  const previousBestE1RM = Math.max(...previousSessions.map(s => s.maxE1RM));

  if (currentBestE1RM <= 0 || previousBestE1RM <= 0) {
    return null;
  }

  const percentChange = ((currentBestE1RM - previousBestE1RM) / previousBestE1RM) * 100;

  return {
    exerciseDefinitionId: exerciseEntry.exerciseDefinitionId,
    exerciseName: exerciseEntry.name,
    currentBestE1RM: Math.round(currentBestE1RM * 10) / 10,
    previousBestE1RM: Math.round(previousBestE1RM * 10) / 10,
    percentChange: Math.round(percentChange * 10) / 10
  };
}

/**
 * Aggregates exercise-level e1RM progression robustly via median.
 * Protects against outliers, new exercises, and sparse history.
 */
export function calculateStrengthTrend({
  index,
  currentRange,
  comparisonRange
}: CalculateStrengthTrendOptions): StrengthTrendInsight {
  const exerciseBreakdown: ExerciseStrengthTrendBreakdown[] = [];

  index.exerciseIndex.forEach(entry => {
    const trend = calculateExerciseStrengthTrend(entry, currentRange, comparisonRange);
    if (trend) {
      exerciseBreakdown.push(trend);
    }
  });

  if (exerciseBreakdown.length === 0) {
    return {
      percentChange: null,
      currentValue: null,
      previousValue: null,
      comparableExercises: 0,
      confidence: 'low',
      exerciseBreakdown: []
    };
  }

  const medianChange = median(exerciseBreakdown.map(e => e.percentChange));
  const medianCurrent = median(exerciseBreakdown.map(e => e.currentBestE1RM));
  const medianPrevious = median(exerciseBreakdown.map(e => e.previousBestE1RM));

  const currentValue = Math.round(medianCurrent * 10) / 10;
  const previousValue = Math.round(medianPrevious * 10) / 10;

  let confidence: 'high' | 'medium' | 'low' = 'low';
  if (exerciseBreakdown.length === 1) {
    confidence = 'low';
  } else if (exerciseBreakdown.length === 2) {
    confidence = 'medium';
  } else if (exerciseBreakdown.length >= 3) {
    confidence = 'high';
  }

  return {
    percentChange: Math.round(medianChange * 10) / 10,
    currentValue,
    previousValue,
    medianCurrentE1RM: currentValue,
    medianPreviousE1RM: previousValue,
    comparableExercises: exerciseBreakdown.length,
    confidence,
    exerciseBreakdown
  };
}

/**
 * Calculates contextual Performance Score (0-100) using 4 required core components (sum = 1.00):
 * - Adherence (30%)
 * - Completion (15%)
 * - Strength Progression (35%)
 * - Volume Consistency (20%)
 * Plus diagnostic-only Previous Session comparison (0% composite weight).
 */
export function calculatePerformanceScore({
  adherence,
  strengthTrend,
  index,
  now = new Date(),
  evaluationWindow
}: CalculatePerformanceScoreOptions): PerformanceScoreInsight {
  const primaryFactors: string[] = [];

  const validNow = resolveLocalCalendarDate(now);
  const currentEndStr = format(validNow, 'yyyy-MM-dd');
  const currentStartStr = format(subDays(validNow, 27), 'yyyy-MM-dd');
  const prevEndStr = format(subDays(validNow, 28), 'yyyy-MM-dd');
  const prevStartStr = format(subDays(validNow, 55), 'yyyy-MM-dd');

  const evalWindow: PerformanceEvaluationWindow = evaluationWindow || {
    currentRange: { start: currentStartStr, end: currentEndStr },
    previousRange: { start: prevStartStr, end: prevEndStr }
  };

  // Component 1: Adherence (baseWeight 0.30, minimum 4 evaluated scheduled core workouts)
  const minAdherenceSamples = 4;
  const adherenceSamples = adherence.evaluatedScheduledWorkouts;
  const adherenceAvailable = adherenceSamples >= minAdherenceSamples;
  let adherenceScore: number | null = null;
  if (adherenceAvailable) {
    adherenceScore = Math.min(100, Math.max(0, adherence.percent));
    if (adherenceScore >= 90) {
      primaryFactors.push(`High scheduled workout adherence (${adherence.percent}%)`);
    } else if (adherenceScore < 70) {
      primaryFactors.push(`Missed scheduled workouts detected (${adherence.missedPastCoreDays} skipped)`);
    }
  }

  const adherenceComponent: PerformanceScoreComponent = {
    score: adherenceScore,
    weight: 0.30,
    baseWeight: 0.30,
    available: adherenceAvailable,
    sampleCount: adherenceSamples,
    minimumSampleCount: minAdherenceSamples,
    availabilityReason: adherenceAvailable
      ? `Evaluated ${adherenceSamples} scheduled core workouts.`
      : `Requires at least ${minAdherenceSamples} evaluated scheduled core workouts (${adherenceSamples}/${minAdherenceSamples}).`,
    windowType: 'current_window',
    windowDescription: `Current evaluation window (${evalWindow.currentRange.start} to ${evalWindow.currentRange.end})`
  };

  // Component 2: Set completion (baseWeight 0.15, minimum 10 eligible set rows from verified completed sessions)
  const minCompletionSamples = 10;
  let eligibleSetRowsCount = 0;
  let completedSetRowsCount = 0;
  Object.entries(index.eligibleSetRowsByDate || {}).forEach(([d, rows]) => {
    if (isValidCalendarDate(d) && d >= evalWindow.currentRange.start && d <= evalWindow.currentRange.end) {
      eligibleSetRowsCount += rows || 0;
      completedSetRowsCount += index.completedSetsByDate?.[d] || 0;
    }
  });

  const resolvedCompletionRate =
    eligibleSetRowsCount > 0 ? completedSetRowsCount / eligibleSetRowsCount : undefined;

  const completionAvailable =
    eligibleSetRowsCount >= minCompletionSamples &&
    resolvedCompletionRate !== undefined &&
    Number.isFinite(resolvedCompletionRate);

  let completionScore: number | null = null;
  if (completionAvailable && resolvedCompletionRate !== undefined) {
    completionScore = Math.min(100, Math.max(0, Math.round(resolvedCompletionRate * 100)));
    if (completionScore >= 90) {
      primaryFactors.push('Consistent set completion rate');
    }
  }

  const completionComponent: PerformanceScoreComponent = {
    score: completionScore,
    weight: 0.15,
    baseWeight: 0.15,
    available: completionAvailable,
    sampleCount: eligibleSetRowsCount,
    minimumSampleCount: minCompletionSamples,
    availabilityReason: completionAvailable
      ? `Evaluated ${eligibleSetRowsCount} eligible set rows across completed sessions.`
      : `Requires at least ${minCompletionSamples} eligible set rows from completed sessions (${eligibleSetRowsCount}/${minCompletionSamples}).`,
    windowType: 'current_window',
    windowDescription: `Current evaluation window (${evalWindow.currentRange.start} to ${evalWindow.currentRange.end})`
  };

  // Component 3: Strength progression (baseWeight 0.35, minimum 3 comparable weighted exercises)
  const minStrengthSamples = 3;
  const strengthSamples = strengthTrend?.comparableExercises ?? 0;
  const strengthAvailable =
    strengthSamples >= minStrengthSamples &&
    strengthTrend?.percentChange !== null &&
    strengthTrend?.percentChange !== undefined &&
    Number.isFinite(strengthTrend.percentChange);

  let strengthScore: number | null = null;
  if (strengthAvailable && strengthTrend && strengthTrend.percentChange !== null) {
    const baseline = 75;
    const scaled = baseline + (strengthTrend.percentChange * 5);
    strengthScore = Math.min(100, Math.max(0, Math.round(scaled)));
    if (strengthTrend.percentChange > 0) {
      primaryFactors.push(`Strength progression: +${strengthTrend.percentChange.toFixed(1)}%`);
    } else if (strengthTrend.percentChange < 0) {
      primaryFactors.push(`Strength regression: ${strengthTrend.percentChange.toFixed(1)}%`);
    } else {
      primaryFactors.push('Strength maintenance steady');
    }
  }

  const strengthProgressionComponent: PerformanceScoreComponent = {
    score: strengthScore,
    weight: 0.35,
    baseWeight: 0.35,
    available: strengthAvailable,
    sampleCount: strengthSamples,
    minimumSampleCount: minStrengthSamples,
    availabilityReason: strengthAvailable
      ? `Compared ${strengthSamples} weighted exercises across current and prior windows.`
      : `Requires at least ${minStrengthSamples} comparable weighted exercises (${strengthSamples}/${minStrengthSamples}).`,
    windowType: 'previous_window',
    windowDescription: `Current window (${evalWindow.currentRange.start} to ${evalWindow.currentRange.end}) vs previous window (${evalWindow.previousRange.start} to ${evalWindow.previousRange.end})`
  };

  // Diagnostic-only Component 4: Previous Session comparison (weight 0, excluded from composite)
  const minPrevPairSamples = 3;
  const recentRatios: number[] = [];
  const comparedPairsSummary: string[] = [];
  const windowStartStr = evalWindow.currentRange.start;
  const windowEndStr = evalWindow.currentRange.end;
  const maxPrecedingAgeDaysStr = format(subDays(resolveLocalCalendarDate(evalWindow.currentRange.end), 90), 'yyyy-MM-dd');

  index.exerciseIndex.forEach(entry => {
    const fallbackEligibility = resolveExerciseMetricEligibility({ meta: entry.resolvedExercise });
    const eligibleSessions = entry.sessions.filter(s =>
      s.metricEligibility ? s.metricEligibility.supportsE1RM : fallbackEligibility.supportsE1RM
    );
    if (eligibleSessions.length >= 2) {
      const s0 = eligibleSessions[0];
      const s1 = eligibleSessions[1];
      if (!isValidCalendarDate(s0.date) || !isValidCalendarDate(s1.date)) return;
      if (s0.date < windowStartStr || s0.date > windowEndStr) return;
      if (s1.date < maxPrecedingAgeDaysStr) return;
      if (s0.maxE1RM > 0 && s1.maxE1RM > 0) {
        recentRatios.push(s0.maxE1RM / s1.maxE1RM);
        comparedPairsSummary.push(`${s0.date} vs ${s1.date}`);
      }
    }
  });

  const prevPairSamples = recentRatios.length;
  const performanceAvailable = prevPairSamples >= minPrevPairSamples;
  let performanceScoreVal: number | null = null;
  if (performanceAvailable) {
    const medianRatio = median(recentRatios);
    if (medianRatio >= 1.05) performanceScoreVal = 95;
    else if (medianRatio >= 1.0) performanceScoreVal = 85;
    else if (medianRatio >= 0.95) performanceScoreVal = 75;
    else if (medianRatio >= 0.90) performanceScoreVal = 65;
    else performanceScoreVal = 50;
  }

  const latestComparedContext = comparedPairsSummary.length > 0
    ? ` (${comparedPairsSummary.slice(0, 2).join(', ')}${comparedPairsSummary.length > 2 ? ` +${comparedPairsSummary.length - 2} more` : ''})`
    : '';

  const performanceVsPreviousComponent: PerformanceScoreComponent = {
    score: performanceScoreVal,
    weight: 0,
    baseWeight: 0,
    available: performanceAvailable,
    sampleCount: prevPairSamples,
    minimumSampleCount: minPrevPairSamples,
    availabilityReason: performanceAvailable
      ? `Diagnostic only: compared ${prevPairSamples} recent weighted sessions vs immediately preceding session${latestComparedContext}.`
      : `Diagnostic only: requires at least ${minPrevPairSamples} comparable weighted session pairs (${prevPairSamples}/${minPrevPairSamples}).`,
    windowType: 'current_window',
    windowDescription: `Latest session in ${evalWindow.currentRange.start} to ${evalWindow.currentRange.end} vs immediately preceding session (up to 90d prior)`
  };

  // Component 5: Weekly volume regularity (baseWeight 0.20, minimum 3 eligible weeks from latest 4 fully elapsed Mon-Sun weeks)
  const minVolumeWeeks = 3;
  let volumeScore: number | null = null;

  const validEvalEnd = resolveLocalCalendarDate(evalWindow.currentRange.end);
  const evalEndStr = format(validEvalEnd, 'yyyy-MM-dd');
  const currentWeekStart = startOfWeek(validEvalEnd, { weekStartsOn: 1 });

  const firstSessionStr = index.lifetimeStats.firstSessionDate;
  const hasHistory = Boolean(firstSessionStr && isValidCalendarDate(firstSessionStr));
  const earliestWeekStart = hasHistory
    ? startOfWeek(parseISO(firstSessionStr!), { weekStartsOn: 1 })
    : currentWeekStart;

  const elapsedCalendarWeeks: {
    weekStartStr: string;
    weekEndStr: string;
    volume: number;
    isZeroExternalCompletedWeek: boolean;
  }[] = [];

  for (let i = 5; i >= 0; i--) {
    const wStart = subWeeks(currentWeekStart, i);
    const wEnd = endOfWeek(wStart, { weekStartsOn: 1 });
    const wStartStr = format(wStart, 'yyyy-MM-dd');
    const wEndStr = format(wEnd, 'yyyy-MM-dd');

    // Exclude the current incomplete week (and any future week beyond evalEndStr),
    // independent of evalWindow.currentRange.start so 28D boundary shifts never drop an elapsed week.
    if (wEndStr >= evalEndStr) continue;
    if (!hasHistory || wStart < earliestWeekStart) continue;

    const weekDays = eachDayOfInterval({ start: wStart, end: wEnd });
    let weekExternalVolume = 0;
    let weekCompletedSessions = 0;

    weekDays.forEach(d => {
      const dStr = format(d, 'yyyy-MM-dd');
      weekExternalVolume += index.volumeByDate[dStr] || 0;
      weekCompletedSessions += index.completedSessionCountByDate?.[dStr] || 0;
    });

    elapsedCalendarWeeks.push({
      weekStartStr: wStartStr,
      weekEndStr: wEndStr,
      volume: weekExternalVolume,
      isZeroExternalCompletedWeek: weekCompletedSessions > 0 && weekExternalVolume === 0
    });
  }

  const latestFourElapsedWeeks = elapsedCalendarWeeks.slice(-4);
  // Exclude completed weeks with no external tonnage from external-tonnage regularity samples
  const evaluatedWeeks = latestFourElapsedWeeks.filter(w => !w.isZeroExternalCompletedWeek);
  const volumeSamples = evaluatedWeeks.length;
  const volumeAvailable = hasHistory && volumeSamples >= minVolumeWeeks;
  const actualVolumeRange: DateRange | undefined =
    latestFourElapsedWeeks.length > 0
      ? {
          start: latestFourElapsedWeeks[0].weekStartStr,
          end: latestFourElapsedWeeks[latestFourElapsedWeeks.length - 1].weekEndStr
        }
      : undefined;

  if (volumeAvailable) {
    const evaluatedVolumes = evaluatedWeeks.map(w => w.volume);
    const minV = Math.min(...evaluatedVolumes);
    const maxV = Math.max(...evaluatedVolumes);

    if (minV === 0) {
      volumeScore = 50;
      primaryFactors.push('Inconsistent weekly volume regularity (zero-volume elapsed week detected)');
    } else {
      const ratio = maxV > 0 ? minV / maxV : 0;
      if (ratio >= 0.7) {
        volumeScore = 90;
        primaryFactors.push('Consistent weekly volume regularity across completed weeks');
      } else if (ratio >= 0.5) {
        volumeScore = 75;
      } else {
        volumeScore = 60;
      }
    }
  }

  const volumeConsistencyComponent: PerformanceScoreComponent = {
    score: volumeScore,
    weight: 0.20,
    baseWeight: 0.20,
    available: volumeAvailable,
    sampleCount: volumeSamples,
    minimumSampleCount: minVolumeWeeks,
    availabilityReason: volumeAvailable
      ? `Evaluated ${volumeSamples} eligible Mon–Sun weeks (${actualVolumeRange!.start} to ${actualVolumeRange!.end}).`
      : actualVolumeRange
      ? `Requires at least ${minVolumeWeeks} eligible Mon–Sun weeks in ${actualVolumeRange.start} to ${actualVolumeRange.end} (${volumeSamples}/${minVolumeWeeks}).`
      : `Requires at least ${minVolumeWeeks} fully elapsed Mon–Sun calendar weeks (${volumeSamples}/${minVolumeWeeks}).`,
    windowType: 'calendar_weeks',
    ...(actualVolumeRange ? { dateRange: actualVolumeRange } : {}),
    windowDescription: actualVolumeRange
      ? `Latest ${latestFourElapsedWeeks.length} elapsed Mon–Sun calendar weeks (${actualVolumeRange.start} to ${actualVolumeRange.end}, partial current week excluded)`
      : `Latest 4 elapsed Mon–Sun calendar weeks prior to ${evalEndStr} (partial current week excluded)`
  };

  const componentsMap = {
    adherence: adherenceComponent,
    completion: completionComponent,
    strengthProgression: strengthProgressionComponent,
    performanceVsPrevious: performanceVsPreviousComponent,
    volumeConsistency: volumeConsistencyComponent
  };

  const activeCoreComponents = [
    adherenceComponent,
    completionComponent,
    strengthProgressionComponent,
    volumeConsistencyComponent
  ];

  const availableComponents = activeCoreComponents.filter(c => c.available && c.score !== null);
  const availableComponentsCount = availableComponents.length;
  const availableWeightSum = Math.round(availableComponents.reduce((sum, c) => sum + c.baseWeight, 0) * 100) / 100;

  // Composite eligibility gate: requires ALL 4 active core components (100% weight)
  if (availableComponentsCount < 4 || availableWeightSum < 1.0) {
    const missingNames: string[] = [];
    if (!adherenceComponent.available) missingNames.push('Adherence');
    if (!completionComponent.available) missingNames.push('Set Completion');
    if (!strengthProgressionComponent.available) missingNames.push('Strength Progression');
    if (!volumeConsistencyComponent.available) missingNames.push('Volume Consistency');

    const reason =
      `Composite score unavailable (${availableComponentsCount}/4 core components ready, ${Math.round(availableWeightSum * 100)}% of 100% weight). ` +
      (missingNames.length > 0 ? `Insufficient evidence for: ${missingNames.join(', ')}.` : '');

    return {
      score: null,
      status: 'Unavailable',
      components: componentsMap,
      confidence: 'low',
      availableComponentsCount,
      availableWeightSum,
      unavailableReason: reason,
      primaryFactors: [reason],
      evaluationWindow: evalWindow
    };
  }

  const weightedSum = availableComponents.reduce((sum, c) => sum + (c.score! * c.baseWeight), 0);
  const finalScore = Math.round(weightedSum / availableWeightSum);

  const hasStrongEvidence =
    adherenceComponent.sampleCount >= 6 &&
    completionComponent.sampleCount >= 20 &&
    strengthProgressionComponent.sampleCount >= 4 &&
    volumeConsistencyComponent.sampleCount >= 4;

  const confidence: 'high' | 'medium' | 'low' = hasStrongEvidence ? 'high' : 'medium';

  return {
    score: finalScore,
    status: 'Custom Index',
    components: componentsMap,
    confidence,
    availableComponentsCount,
    availableWeightSum,
    unavailableReason: null,
    primaryFactors,
    evaluationWindow: evalWindow
  };
}
