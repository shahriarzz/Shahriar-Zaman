import React, { useState, useEffect, useRef, useId } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  Search,
  ChevronRight,
  ChevronDown,
  Trophy,
  Trash2,
  Clock,
  Dumbbell,
  X,
  Edit2,
  Plus,
  Sparkles,
  Check,
  AlertCircle,
  TrendingUp,
} from 'lucide-react';
import { useFitness } from '../context/FitnessContext';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { useConfirm } from '../context/ConfirmContext';
import { generateId, formatCompactWeight } from '../utils/fitnessHelpers';
import {
  convertWeightForDisplay,
  formatCompactTonnage,
  formatDistance,
  formatDurationSeconds,
  formatStoredWeightStringForInput,
  formatWeight,
  getWeightUnitLabel,
  parseWeightInputToCanonicalString,
} from '../utils/unitConversion';
import { SessionLog, SetLog, WorkoutType } from '../types/fitness';
import { isCompletedSession, getCompletedSets, calculateSetsVolume, parseStrictWeight, parseStrictReps } from '../utils/fitnessCalculations';
import {
  compileMonthlySummaries,
  partitionSessionPREvents,
  getSessionPREvents,
  formatWorkoutTypeLabel,
} from '../utils/historySelectors';
import { cn } from '../lib/utils';
import { haptics } from '../utils/haptics';
import {
  Section,
  SectionHeader,
  Card,
  StatCard,
  Badge,
  Button,
  Input,
  Banner,
  Stack,
  Grid,
  EmptyState,
  ProgressBar,
  SegmentedControl,
  Checkbox,
  SEMANTIC_COLORS,
  SEMANTIC_PALETTE,
  getAccentColor,
  RADIUS,
  SURFACE,
  BORDER,
  SPACING,
  TYPOGRAPHY,
  GAP,
  TRANSITION,
  MOTION_CONFIG,
  CONTROL_HEIGHT,
  FOCUS,
} from './ui';
import { DeferredViewSection } from './DeferredViewSection';
import {
  HistoryTabState,
  HistoryNavigationTarget,
  HistoryViewMode,
  HistoryChartRange,
  HistoryExerciseMetric,
  HistoryFrequencyFilter,
  HistoryExerciseSort,
} from '../types/tabViewState';
import { HistoryExercisesView } from './history/HistoryExercisesView';
import { lazyWithRetry } from './lazyWithRetry';

const { Component: HistoryProgressionChart } = lazyWithRetry(
  () => import('./HistoryProgressionChart'),
  (m) => m.HistoryProgressionChart,
  { devModuleUrl: '/src/components/HistoryProgressionChart.tsx' }
);

interface HistoryViewProps {
  initialDate?: string | null;
  initialTarget?: HistoryNavigationTarget | null;
  onClearInitialDate?: () => void;
  savedState?: HistoryTabState;
  onSaveState?: (state: HistoryTabState) => void;
}

const HISTORY_VIEW_OPTIONS: { value: HistoryViewMode; label: string }[] = [
  { value: 'sessions', label: 'Sessions' },
  { value: 'exercises', label: 'Exercises' },
];

export const HistoryView: React.FC<HistoryViewProps> = ({
  initialDate,
  initialTarget,
  onClearInitialDate,
  savedState,
  onSaveState,
}) => {
  const { appState, deleteLog, addLog, loading } = useFitness();
  const {
    sortedLogs,
    routineMap,
    index,
    prEvents,
    getStrengthTrendForRange,
    getVolumeForRange,
    todayStr,
  } = useFitnessDerivedData();
  const { confirm } = useConfirm();

  const unitSystem = appState?.preferences?.unitSystem ?? 'metric';
  const distanceUnit = appState?.preferences?.distanceUnit ?? 'km';
  const unitLabel = getWeightUnitLabel(unitSystem);
  const effectiveTodayStr = todayStr || index?.referenceTodayStr;

  // Navigation & persistent preferences across tab changes
  const [activeView, setActiveView] = useState<HistoryViewMode>(savedState?.activeView ?? 'sessions');
  const [search, setSearch] = useState(savedState?.search ?? '');
  const [exerciseSearch, setExerciseSearch] = useState(savedState?.exerciseSearch ?? '');
  const [expandedDate, setExpandedDate] = useState<string | null>(savedState?.expandedDate ?? null);
  const [selectedExKey, setSelectedExKey] = useState<string | null>(savedState?.selectedExKey ?? null);
  const [activeMonthTab, setActiveMonthTab] = useState<string | null>(savedState?.activeMonthTab ?? null);
  const [showMonthlyReports, setShowMonthlyReports] = useState<boolean>(
    savedState?.showMonthlyReports ?? Boolean(savedState?.activeMonthTab)
  );
  const [showAllSessions, setShowAllSessions] = useState<boolean>(savedState?.showAllSessions ?? false);
  const [selectedExerciseId, setSelectedExerciseId] = useState<string | null>(
    savedState?.selectedExerciseId ?? null
  );
  const [chartRange, setChartRange] = useState<HistoryChartRange>(savedState?.chartRange ?? '90d');
  const [chartMetric, setChartMetric] = useState<HistoryExerciseMetric | null>(
    savedState?.chartMetric ?? null
  );
  const [muscleFilter, setMuscleFilter] = useState<string>(savedState?.muscleFilter ?? 'all');
  const [workoutTypeFilter, setWorkoutTypeFilter] = useState<string>(
    savedState?.workoutTypeFilter ?? 'all'
  );
  const [frequencyFilter, setFrequencyFilter] = useState<HistoryFrequencyFilter>(
    savedState?.frequencyFilter ?? 'all'
  );
  const [exerciseSort, setExerciseSort] = useState<HistoryExerciseSort>(
    savedState?.exerciseSort ?? 'recent'
  );

  // Transient inline edit state
  const [editingLogId, setEditingLogId] = useState<string | null>(null);
  const [editSessionState, setEditSessionState] = useState<SessionLog | null>(null);
  const [editWeightInputs, setEditWeightInputs] = useState<Record<string, string>>({});
  const [editVerified, setEditVerified] = useState(false);
  const editVerifyCheckboxId = useId();
  const shouldReduceMotion = useReducedMotion();

  const consumedInitialTargetRef = useRef<string | null>(null);
  const [consumedTargetSignature, setConsumedTargetSignature] = useState<string | null>(null);
  const staleSavedExerciseIdRef = useRef<string | null>(savedState?.selectedExerciseId ?? null);
  const pendingScrollSelectorRef = useRef<string | null>(null);

  const escapeCssAttrValue = (val: string) =>
    val.replace(/\\/g, '\\\\').replace(/"/g, '\\"');

  const effectiveTarget: HistoryNavigationTarget | null =
    initialTarget ?? (initialDate ? { date: initialDate } : null);

  const targetSignature = effectiveTarget
    ? [
        effectiveTarget.date ?? '',
        effectiveTarget.logId ?? '',
        effectiveTarget.exerciseDefinitionId ?? '',
        effectiveTarget.searchQuery ?? '',
        effectiveTarget.view ?? '',
      ].join('|')
    : null;

  const isTargetPendingConsumption = Boolean(
    targetSignature && consumedTargetSignature !== targetSignature
  );

  // Sync incoming navigation target (Dashboard, Calendar, Deep Links) once data stops loading
  useEffect(() => {
    if (!effectiveTarget || !targetSignature) {
      consumedInitialTargetRef.current = null;
      setConsumedTargetSignature(null);
      return;
    }

    if (consumedInitialTargetRef.current === targetSignature) {
      return;
    }

    const isLoadingData = Boolean(loading);
    if (isLoadingData) {
      return;
    }

    const consumeTarget = () => {
      consumedInitialTargetRef.current = targetSignature;
      setConsumedTargetSignature(targetSignature);
    };

    // Exercise-only navigation (or explicit view: 'exercises') opens the Exercises view/detail
    const isExerciseOnlyTarget =
      Boolean(effectiveTarget.exerciseDefinitionId) &&
      !effectiveTarget.date &&
      !effectiveTarget.logId;

    if (effectiveTarget.view === 'exercises' || isExerciseOnlyTarget) {
      consumeTarget();
      staleSavedExerciseIdRef.current = null;
      if (effectiveTarget.exerciseDefinitionId) {
        const resolvedMeta = index.exerciseMetaById.get(effectiveTarget.exerciseDefinitionId);
        const resolvedId = resolvedMeta?.id || effectiveTarget.exerciseDefinitionId;
        setActiveView('exercises');
        setSelectedExerciseId(resolvedId);
        setChartMetric(null);
      } else {
        setActiveView('exercises');
        setSelectedExerciseId(null);
      }
      if (effectiveTarget.searchQuery !== undefined) {
        setExerciseSearch(effectiveTarget.searchQuery);
      }
      onClearInitialDate?.();
      return;
    }

    let matched: SessionLog | undefined;
    let isAmbiguousDateOnly = false;
    let unresolvedRequestedDateWithSessions = false;

    if (effectiveTarget.logId) {
      // Exact logId match is mandatory; never fall back to first session on the same date
      matched = sortedLogs.find((log) => log.id === effectiveTarget.logId);
      if (!matched && effectiveTarget.date) {
        unresolvedRequestedDateWithSessions = sortedLogs.some(
          (log) => log.date === effectiveTarget.date
        );
      }
    } else if (effectiveTarget.date) {
      const dateMatches = sortedLogs.filter((log) => log.date === effectiveTarget.date);
      if (dateMatches.length > 0) {
        if (effectiveTarget.exerciseDefinitionId) {
          const exerciseMatches = dateMatches.filter((log) =>
            Object.keys(log.sets || {}).some((k) => {
              const snapDefId = log.exerciseSnapshots?.[k]?.exerciseDefinitionId || k;
              return (
                k === effectiveTarget.exerciseDefinitionId ||
                snapDefId === effectiveTarget.exerciseDefinitionId ||
                index.exerciseMetaById.get(snapDefId)?.id === effectiveTarget.exerciseDefinitionId
              );
            })
          );
          if (exerciseMatches.length === 1) {
            matched = exerciseMatches[0];
          } else if (dateMatches.length === 1) {
            matched = dateMatches[0];
          } else {
            isAmbiguousDateOnly = true;
          }
        } else if (dateMatches.length === 1) {
          matched = dateMatches[0];
        } else {
          isAmbiguousDateOnly = true;
        }
      }
    }

    consumeTarget();
    setActiveView('sessions');
    setEditingLogId(null);
    setEditSessionState(null);
    setEditWeightInputs({});
    setEditVerified(false);

    if (matched) {
      const resolvedSearch = effectiveTarget.searchQuery ?? matched.date ?? '';
      setSearch(resolvedSearch);

      const matchingSetKey = effectiveTarget.exerciseDefinitionId
        ? Object.keys(matched.sets || {}).find((k) => {
            const snapDefId = matched?.exerciseSnapshots?.[k]?.exerciseDefinitionId || k;
            return (
              k === effectiveTarget.exerciseDefinitionId ||
              snapDefId === effectiveTarget.exerciseDefinitionId ||
              index.exerciseMetaById.get(snapDefId)?.id === effectiveTarget.exerciseDefinitionId
            );
          }) || null
        : null;

      setExpandedDate(matched.id);
      setShowAllSessions(true);
      setSelectedExKey(matchingSetKey ? `${matched.id}_${matchingSetKey}` : null);

      const safeLogId = escapeCssAttrValue(matched.id);
      if (matchingSetKey) {
        const safeExKey = escapeCssAttrValue(`${matched.date}_${matchingSetKey}`);
        pendingScrollSelectorRef.current = `[data-history-log-id="${safeLogId}"] [data-history-ex-key="${safeExKey}"]`;
      } else {
        pendingScrollSelectorRef.current = `[data-history-log-id="${safeLogId}"]`;
      }
    } else if ((isAmbiguousDateOnly || unresolvedRequestedDateWithSessions) && effectiveTarget.date) {
      setSearch(effectiveTarget.searchQuery ?? effectiveTarget.date);
      setExpandedDate(null);
      setSelectedExKey(null);
      setShowAllSessions(true);
      pendingScrollSelectorRef.current = null;
    } else {
      setSearch(effectiveTarget.searchQuery ?? '');
      setExpandedDate(null);
      setSelectedExKey(null);
      pendingScrollSelectorRef.current = null;
    }

    onClearInitialDate?.();
  }, [
    effectiveTarget,
    targetSignature,
    loading,
    sortedLogs,
    index.exerciseMetaById,
    onClearInitialDate,
  ]);

  // Recover stale saved selectedExerciseId cleanly to the Exercise Browser once data settles
  useEffect(() => {
    if (Boolean(loading) || isTargetPendingConsumption) return;
    if (selectedExerciseId && selectedExerciseId === staleSavedExerciseIdRef.current) {
      const entry = index.exerciseIndex.get(selectedExerciseId);
      const hasEligible = Boolean(
        entry?.sessions.some(
          (s) => s.doneSetsCount > 0 && (!effectiveTodayStr || !s.date || s.date <= effectiveTodayStr)
        )
      );
      staleSavedExerciseIdRef.current = null;
      if (!hasEligible) {
        setSelectedExerciseId(null);
        setChartMetric(null);
      }
    }
  }, [loading, isTargetPendingConsumption, selectedExerciseId, index.exerciseIndex, effectiveTodayStr]);

  // Save lightweight preferences outside the view so state survives tab switches
  // Guarded so mount-time save never overwrites a pending navigation target
  useEffect(() => {
    if (isTargetPendingConsumption) {
      return;
    }
    onSaveState?.({
      search,
      expandedDate,
      selectedExKey,
      activeMonthTab,
      activeView,
      exerciseSearch,
      showMonthlyReports,
      showAllSessions,
      selectedExerciseId,
      chartRange,
      chartMetric,
      muscleFilter,
      workoutTypeFilter,
      frequencyFilter,
      exerciseSort,
    });
  }, [
    isTargetPendingConsumption,
    search,
    expandedDate,
    selectedExKey,
    activeMonthTab,
    activeView,
    exerciseSearch,
    showMonthlyReports,
    showAllSessions,
    selectedExerciseId,
    chartRange,
    chartMetric,
    muscleFilter,
    workoutTypeFilter,
    frequencyFilter,
    exerciseSort,
    onSaveState,
  ]);

  // Partition PR events with strict logId attribution and non-future cutoff
  const partitionedPRs = React.useMemo(
    () => partitionSessionPREvents(prEvents || [], sortedLogs, effectiveTodayStr),
    [prEvents, sortedLogs, effectiveTodayStr]
  );

  // Filter day sessions based on search
  const filteredSessions = React.useMemo(() => {
    const lowercaseSearch = search.trim().toLowerCase();
    if (!lowercaseSearch) return sortedLogs;

    return sortedLogs.filter((session) => {
      const rId = session.routineId || (session as { workoutId?: string }).workoutId || '';
      const wo = routineMap?.get(rId);
      const snapName = session.routineSnapshot?.name?.trim();
      const workoutName =
        snapName && snapName !== 'Archived / Removed Routine'
          ? snapName
          : (wo?.name || 'Session');

      const matchesDate = session.date.includes(lowercaseSearch);
      const matchesWorkout = workoutName.toLowerCase().includes(lowercaseSearch);
      const matchesId = session.id?.toLowerCase().includes(lowercaseSearch);

      const matchesExercises = Object.keys(session.sets || {}).some((exId) => {
        const snap = session.exerciseSnapshots?.[exId];
        const performedDefId = snap?.exerciseDefinitionId || exId;
        const meta = index.exerciseMetaById.get(performedDefId);
        const exName = snap?.name || meta?.name || 'Deleted or Custom Exercise';
        return exName.toLowerCase().includes(lowercaseSearch);
      });

      return matchesDate || matchesWorkout || matchesExercises || matchesId;
    });
  }, [sortedLogs, routineMap, search, index.exerciseMetaById]);

  const isSearchingSessions = search.trim() !== '';
  const visibleSessions = React.useMemo(() => {
    if (isSearchingSessions || showAllSessions) {
      return filteredSessions;
    }
    return filteredSessions.slice(0, 2);
  }, [filteredSessions, isSearchingSessions, showAllSessions]);

  useEffect(() => {
    if (activeView !== 'sessions') return;
    const selector = pendingScrollSelectorRef.current;
    if (!selector || typeof window === 'undefined' || typeof requestAnimationFrame !== 'function') return;
    const rafId = requestAnimationFrame(() => {
      const targetEl = document.querySelector(selector) as HTMLElement | null;
      if (targetEl) {
        if (typeof targetEl.getBoundingClientRect === 'function' && typeof window.scrollTo === 'function') {
          const rect = targetEl.getBoundingClientRect();
          const y = Math.max(0, Math.round(rect.top + window.scrollY - 76));
          window.scrollTo({ top: y, behavior: shouldReduceMotion ? 'auto' : 'smooth' });
        }
        pendingScrollSelectorRef.current = null;
      }
    });
    return () => {
      if (typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(rafId);
      }
    };
  }, [activeView, expandedDate, selectedExKey, visibleSessions.length, shouldReduceMotion]);

  const clearFilter = () => {
    setSearch('');
    setExpandedDate(null);
    setSelectedExKey(null);
    pendingScrollSelectorRef.current = null;
    onClearInitialDate?.();
  };

  const clearExerciseFilters = () => {
    setExerciseSearch('');
    setMuscleFilter('all');
    setWorkoutTypeFilter('all');
    setFrequencyFilter('all');
    setExerciseSort('recent');
  };

  const handleOpenSessionFromExercise = (
    logId: string,
    date: string,
    exerciseDefinitionId: string
  ) => {
    const matched = logId
      ? sortedLogs.find((l) => l.id === logId)
      : (() => {
          const sameDate = date ? sortedLogs.filter((l) => l.date === date) : [];
          return sameDate.length === 1 ? sameDate[0] : undefined;
        })();

    const matchingSetKey = matched
      ? Object.keys(matched.sets || {}).find((k) => {
          const snapDefId = matched?.exerciseSnapshots?.[k]?.exerciseDefinitionId || k;
          return (
            k === exerciseDefinitionId ||
            snapDefId === exerciseDefinitionId ||
            index.exerciseMetaById.get(snapDefId)?.id === exerciseDefinitionId
          );
        }) || null
      : null;

    setActiveView('sessions');
    setSearch('');
    setShowAllSessions(true);
    setEditingLogId(null);
    setEditSessionState(null);
    setEditWeightInputs({});
    setEditVerified(false);
    onClearInitialDate?.();

    if (matched) {
      setExpandedDate(matched.id);
      setSelectedExKey(matchingSetKey ? `${matched.id}_${matchingSetKey}` : null);
      const safeLogId = escapeCssAttrValue(matched.id);
      if (matchingSetKey) {
        const safeExKey = escapeCssAttrValue(`${matched.date}_${matchingSetKey}`);
        pendingScrollSelectorRef.current = `[data-history-log-id="${safeLogId}"] [data-history-ex-key="${safeExKey}"]`;
      } else {
        pendingScrollSelectorRef.current = `[data-history-log-id="${safeLogId}"]`;
      }
    } else {
      setExpandedDate(null);
      setSelectedExKey(null);
      pendingScrollSelectorRef.current = null;
    }
  };

  const handleOpenExerciseFromSession = (normId: string) => {
    setActiveView('exercises');
    setSelectedExerciseId(normId);
    setChartMetric(null);
  };

  // Canonical monthly analytics summaries (excludes future & incomplete logs, labels unresolved types)
  const monthlySummaries = React.useMemo(
    () =>
      compileMonthlySummaries({
        sortedLogs,
        routineMap,
        exerciseMetaById: index.exerciseMetaById,
        prEvents: prEvents || [],
        getVolumeForRange,
        todayStr: effectiveTodayStr,
      }),
    [sortedLogs, routineMap, index.exerciseMetaById, prEvents, getVolumeForRange, effectiveTodayStr]
  );

  const latestMonthlySummary = React.useMemo(() => {
    if (monthlySummaries.length === 0) return null;
    return monthlySummaries.reduce((latest, candidate) => {
      const [ly, lm] = latest.monthKey.split('-').map(Number);
      const [cy, cm] = candidate.monthKey.split('-').map(Number);
      const latestTs = new Date(ly || 0, (lm || 1) - 1, 1).getTime();
      const candidateTs = new Date(cy || 0, (cm || 1) - 1, 1).getTime();
      return candidateTs > latestTs ? candidate : latest;
    }, monthlySummaries[0]);
  }, [monthlySummaries]);

  // Finalize edited session back into canonical store
  const handleSaveEdit = async () => {
    if (!editSessionState || !editingLogId) return;

    if (!editVerified) {
      await confirm({
        title: 'Verification Required',
        message:
          'Please click the checkbox below to verify these alterations before confirming modifications.',
      });
      return;
    }

    const extremeSets: string[] = [];
    Object.entries(editSessionState.sets).forEach(([exId, sets]) => {
      const snap = editSessionState.exerciseSnapshots?.[exId];
      const performedDefId = snap?.exerciseDefinitionId || exId;
      const meta = index.exerciseMetaById.get(performedDefId);
      const exName = snap?.name || meta?.name || 'Deleted or Custom Exercise';
      (sets as SetLog[]).forEach((s, idx) => {
        const w = parseFloat(s.weight) || 0;
        const r = parseInt(s.reps, 10) || 0;
        if (w > 500 || r > 100) {
          extremeSets.push(`${exName} Set ${idx + 1}: ${formatWeight(w, unitSystem)} × ${s.reps} reps`);
        }
      });
    });

    if (extremeSets.length > 0) {
      const textLines = extremeSets.map((e) => `• ${e}`).join('\n');
      const proceed = await confirm({
        title: 'Abnormal Tracking Warning',
        message: `Abnormally high parameters detected:\n${textLines}\n\nLifts exceeding ${formatWeight(500, unitSystem)} or 100 reps are unusual. Proceed only if these are genuine, intentional data edits and NOT typos.`,
        isDanger: true,
      });
      if (!proceed) return;
    }

    haptics.success();
    await addLog(editingLogId, editSessionState);

    setEditingLogId(null);
    setEditSessionState(null);
    setEditWeightInputs({});
    setEditVerified(false);
  };

  const lifetimeStats = index.lifetimeStats || {
    totalSessions: 0,
    totalVolume: 0,
    lastSessionDate: null,
  };

  return (
    <Stack spacing="xl" className="pt-4">
      {/* Upper header + primary Sessions | Exercises segmented control */}
      <div className="space-y-4">
        <SectionHeader
          eyebrow="Growth Protocol"
          eyebrowColor="orange"
          title="History"
          size="page"
        />

        <SegmentedControl
          options={HISTORY_VIEW_OPTIONS}
          value={activeView}
          onChange={(val) => {
            haptics.selection();
            if (isTargetPendingConsumption && !loading) {
              onClearInitialDate?.();
            }
            setActiveView(val);
          }}
          accent="orange"
          size="md"
          label="History sections"
          className="w-full sm:w-fit"
        />
      </div>

      {activeView === 'exercises' ? (
        <HistoryExercisesView
          index={index}
          routineMap={routineMap}
          prEvents={prEvents || []}
          loading={Boolean(loading)}
          todayStr={effectiveTodayStr}
          unitSystem={unitSystem}
          distanceUnit={distanceUnit}
          exerciseSearch={exerciseSearch}
          onExerciseSearchChange={setExerciseSearch}
          muscleFilter={muscleFilter}
          onMuscleFilterChange={setMuscleFilter}
          workoutTypeFilter={workoutTypeFilter}
          onWorkoutTypeFilterChange={setWorkoutTypeFilter}
          frequencyFilter={frequencyFilter}
          onFrequencyFilterChange={setFrequencyFilter}
          exerciseSort={exerciseSort}
          onExerciseSortChange={setExerciseSort}
          selectedExerciseId={selectedExerciseId}
          onSelectExercise={(exId) => {
            setSelectedExerciseId(exId);
            setChartMetric(null);
          }}
          chartRange={chartRange}
          onChartRangeChange={setChartRange}
          chartMetric={chartMetric}
          onChartMetricChange={setChartMetric}
          onClearAllFilters={clearExerciseFilters}
          onOpenSessionInSessions={handleOpenSessionFromExercise}
          ProgressionChart={HistoryProgressionChart}
        />
      ) : (
        <Stack spacing="xl">
          {/* Search Bar */}
          <Input
            type="search"
            placeholder="Search date, routine or exercise…"
            aria-label="Search workout sessions"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            leftIcon={<Search size={18} />}
            rightIcon={
              search ? (
                <Button
                  variant="ghost"
                  size="icon"
                  onClick={clearFilter}
                  className="relative after:content-[''] after:absolute after:-inset-0.5 text-zinc-400 hover:text-white"
                  aria-label="Clear filter"
                  icon={<X size={14} />}
                />
              ) : undefined
            }
          />

          {initialDate && search === initialDate && (
            <Banner
              variant="warning"
              title={`Filtering history for target date: ${initialDate}`}
              onDismiss={clearFilter}
              action={
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={clearFilter}
                  className={cn(TYPOGRAPHY.eyebrow, CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0 text-amber-400")}
                >
                  Clear Filter
                </Button>
              }
            />
          )}

          {/* Monthly Training Analytics — Compact preview & expandable reports above archive */}
          {monthlySummaries.length > 0 && latestMonthlySummary && (
            <Section
              eyebrow="Month-End Summary Reports"
              eyebrowColor="zinc"
              title="Monthly Training Analytics"
              action={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {activeMonthTab && showMonthlyReports && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setActiveMonthTab(null)}
                      className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0 whitespace-nowrap")}
                    >
                      Close Report
                    </Button>
                  )}
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-expanded={showMonthlyReports}
                    onClick={() => setShowMonthlyReports((prev) => !prev)}
                    icon={<ChevronDown size={14} className={cn(TRANSITION.transform, showMonthlyReports && "rotate-180")} />}
                    iconPosition="right"
                    className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0 whitespace-nowrap")}
                  >
                    {showMonthlyReports ? 'Hide Monthly Reports' : `Monthly Reports (${monthlySummaries.length})`}
                  </Button>
                </div>
              }
              padding="section"
            >
              {showMonthlyReports ? (
                <DeferredViewSection minHeight={150}>
                  <div className="space-y-4">
                    <div className={cn("flex overflow-x-auto pb-2 scrollbar-none snap-x pr-2", GAP.sm)}>
                      {monthlySummaries.map((summary) => {
                        const isSelected = activeMonthTab === summary.monthKey;
                        return (
                          <Card
                            key={summary.monthKey}
                            variant={isSelected ? 'selected' : 'interactive'}
                            surface={isSelected ? undefined : 'recessed'}
                            aria-pressed={isSelected}
                            onClick={() => {
                              haptics.selection();
                              setActiveMonthTab(isSelected ? null : summary.monthKey);
                            }}
                            padding="standard"
                            className="snap-start shrink-0 min-w-[172px] sm:min-w-[200px] min-h-[120px] sm:min-h-[132px] text-left relative overflow-hidden group cursor-pointer flex flex-col"
                          >
                            <div
                              className={cn(
                                TYPOGRAPHY.eyebrow,
                                "tabular-nums",
                                isSelected ? "text-orange-400" : "text-zinc-400 group-hover:text-zinc-300",
                                TRANSITION.colors
                              )}
                            >
                              {summary.monthKey}
                            </div>

                            <div className="mt-1 min-h-[2.25rem] flex items-start">
                              <div className="text-sm font-bold uppercase tracking-wide leading-tight text-white break-words">
                                {summary.monthName}
                              </div>
                            </div>

                            <div className="mt-auto pt-3 flex items-center justify-between gap-3">
                              <span className={cn(TYPOGRAPHY.label, "min-w-0 break-words")}>
                                Completed Runs
                              </span>

                              <span className="shrink-0 text-lg font-mono font-bold tabular-nums text-white">
                                {summary.sessionsCount}
                              </span>
                            </div>
                          </Card>
                        );
                      })}
                    </div>

                    <AnimatePresence mode="wait">
                      {activeMonthTab && (() => {
                        const selectedReport = monthlySummaries.find(m => m.monthKey === activeMonthTab);
                        if (!selectedReport) return null;

                        const [curYear, curMonth] = selectedReport.monthKey.split('-').map(Number);
                        const prevMonthDate = new Date(curYear, curMonth - 2, 1);
                        const prevMonthKey = `${prevMonthDate.getFullYear()}-${String(prevMonthDate.getMonth() + 1).padStart(2, '0')}`;
                        const prevMonthName = prevMonthDate.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
                        const prevReport = monthlySummaries.find(m => m.monthKey === prevMonthKey);

                        const earliestMonthKey = monthlySummaries.length > 0
                          ? monthlySummaries[monthlySummaries.length - 1].monthKey
                          : selectedReport.monthKey;
                        const hasEarlierHistory = prevMonthKey >= earliestMonthKey;

                        const currentSessions = selectedReport.sessionsCount;
                        let sessionsTrendText = 'First recorded month';
                        let sessionsTrendDir: 'positive' | 'negative' | 'neutral' = 'neutral';
                        let sessionsSublabel: string | undefined = undefined;

                        if (prevReport) {
                          const sDiff = currentSessions - prevReport.sessionsCount;
                          sessionsTrendText = sDiff > 0 ? `+${sDiff} vs prev month` : sDiff < 0 ? `${sDiff} vs prev month` : `Equal vs prev month`;
                          sessionsTrendDir = sDiff > 0 ? 'positive' : sDiff < 0 ? 'negative' : 'neutral';
                          sessionsSublabel = `${prevReport.sessionsCount} in ${prevReport.monthName.split(' ')[0]}`;
                        } else if (hasEarlierHistory) {
                          sessionsTrendText = currentSessions > 0 ? `+${currentSessions} vs prev month` : `Equal vs prev month`;
                          sessionsTrendDir = currentSessions > 0 ? 'positive' : 'neutral';
                          sessionsSublabel = `0 in ${prevMonthName.split(' ')[0]}`;
                        }

                        const currentVolume = selectedReport.totalVolume;
                        let volumeTrendText = 'First recorded month';
                        let volumeTrendDir: 'positive' | 'negative' | 'neutral' = 'neutral';

                        if (prevReport && prevReport.totalVolume > 0) {
                          const vPct = ((currentVolume - prevReport.totalVolume) / prevReport.totalVolume) * 100;
                          const roundedVPct = Math.round(vPct * 10) / 10;
                          volumeTrendText = roundedVPct > 0 ? `+${roundedVPct}% vs prev month` : `${roundedVPct}% vs prev month`;
                          volumeTrendDir = roundedVPct > 0 ? 'positive' : roundedVPct < 0 ? 'negative' : 'neutral';
                        } else if (prevReport || hasEarlierHistory) {
                          volumeTrendText = currentVolume > 0 ? `+${formatCompactTonnage(currentVolume, unitSystem, true)} (0 prev)` : 'Equal vs prev month';
                          volumeTrendDir = currentVolume > 0 ? 'positive' : 'neutral';
                        }

                        const currentMonthPRCount = selectedReport.prCount;
                        const prevMonthPRCount = prevReport ? prevReport.prCount : 0;
                        let prTrendText = 'First recorded month';
                        let prTrendDir: 'positive' | 'negative' | 'neutral' = 'neutral';
                        let prSublabel: string | undefined = undefined;

                        if (prevReport) {
                          const prDiff = currentMonthPRCount - prevMonthPRCount;
                          prTrendText = prDiff > 0 ? `+${prDiff} vs prev month` : prDiff < 0 ? `${prDiff} vs prev month` : `Equal vs prev month`;
                          prTrendDir = prDiff > 0 ? 'positive' : prDiff < 0 ? 'negative' : 'neutral';
                          prSublabel = `${prevMonthPRCount} in ${prevReport.monthName.split(' ')[0]}`;
                        } else if (hasEarlierHistory) {
                          prTrendText = currentMonthPRCount > 0 ? `+${currentMonthPRCount} vs prev month` : `Equal vs prev month`;
                          prTrendDir = currentMonthPRCount > 0 ? 'positive' : 'neutral';
                          prSublabel = `0 in ${prevMonthName.split(' ')[0]}`;
                        }

                        const lastDayOfCurMonth = new Date(curYear, curMonth, 0).getDate();
                        const curStart = `${selectedReport.monthKey}-01`;
                        const curEnd = `${selectedReport.monthKey}-${String(lastDayOfCurMonth).padStart(2, '0')}`;

                        const lastDayOfPrevMonth = new Date(prevMonthDate.getFullYear(), prevMonthDate.getMonth() + 1, 0).getDate();
                        const prevStart = `${prevMonthKey}-01`;
                        const prevEnd = `${prevMonthKey}-${String(lastDayOfPrevMonth).padStart(2, '0')}`;

                        const rawStrengthTrend = typeof getStrengthTrendForRange === 'function'
                          ? getStrengthTrendForRange(
                              { start: curStart, end: curEnd },
                              { start: prevStart, end: prevEnd }
                            )
                          : null;

                        const monthlyStrengthTrend =
                          rawStrengthTrend && typeof rawStrengthTrend === 'object' && !Array.isArray(rawStrengthTrend)
                            ? rawStrengthTrend
                            : { percentChange: null, comparableExercises: 0 };

                        const strengthChange =
                          typeof monthlyStrengthTrend.percentChange === 'number' &&
                          Number.isFinite(monthlyStrengthTrend.percentChange)
                            ? monthlyStrengthTrend.percentChange
                            : null;
                        const comparableExercises = monthlyStrengthTrend.comparableExercises || 0;
                        const strengthTrendText = comparableExercises > 0
                          ? `${comparableExercises} lift${comparableExercises > 1 ? 's' : ''} compared`
                          : undefined;
                        const strengthTrendDir: 'positive' | 'negative' | 'neutral' =
                          strengthChange !== null && strengthChange > 0 ? 'positive' : strengthChange !== null && strengthChange < 0 ? 'negative' : 'neutral';

                        const totalWorkouts = (Object.values(selectedReport.workoutsByType) as number[]).reduce((a, b) => a + b, 0);

                        const durationHours = Math.floor(selectedReport.totalDuration / 60);
                        const durationMins = selectedReport.totalDuration % 60;
                        const avgDuration = selectedReport.sessionsCount > 0
                          ? Math.round(selectedReport.totalDuration / selectedReport.sessionsCount)
                          : 0;

                        return (
                          <motion.div
                            initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
                            animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
                            exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
                            transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
                            className={cn(SURFACE.recessed, BORDER.standard, RADIUS.card, SPACING.section, "border space-y-6 overflow-hidden text-zinc-200")}
                          >
                            <Grid cols={2} gap="md">
                              <StatCard
                                label="Sessions"
                                value={currentSessions}
                                accent="zinc"
                                trend={sessionsTrendText}
                                trendDirection={sessionsTrendDir}
                                sublabel={sessionsSublabel}
                              />
                              <StatCard
                                label="Window Volume"
                                value={convertWeightForDisplay(currentVolume, unitSystem)}
                                unit={unitLabel}
                                formatValue={formatCompactWeight}
                                accent="zinc"
                                trend={volumeTrendText}
                                trendDirection={volumeTrendDir}
                              />
                              <StatCard
                                label="PRs"
                                value={currentMonthPRCount}
                                accent={currentMonthPRCount > 0 ? "orange" : "zinc"}
                                icon={Trophy}
                                trend={prTrendText}
                                trendDirection={prTrendDir}
                                sublabel={prSublabel}
                              />
                              <StatCard
                                label="Strength Progress"
                                value={strengthChange}
                                unit="%"
                                formatValue={(val) => `${val >= 0 ? '+' : ''}${val.toFixed(1)}`}
                                accent={
                                  strengthChange !== null
                                    ? strengthChange > 0
                                      ? 'emerald'
                                      : strengthChange < 0
                                      ? 'red'
                                      : 'zinc'
                                    : 'zinc'
                                }
                                icon={Sparkles}
                                trend={strengthTrendText}
                                trendDirection={strengthTrendDir}
                                isUnavailable={strengthChange === null}
                                unavailableLabel="No Overlap"
                                sublabel={
                                  strengthChange !== null
                                    ? 'vs previous month'
                                    : (comparableExercises > 0
                                      ? `${comparableExercises} comparable ${comparableExercises === 1 ? 'exercise' : 'exercises'}`
                                      : hasEarlierHistory
                                      ? 'No matching lifts vs prev'
                                      : 'First recorded month')
                                }
                              />
                            </Grid>

                            <div className={cn("flex flex-wrap items-center justify-between gap-4 p-3 border text-xs font-mono", RADIUS.card, SURFACE.subtle, BORDER.standard)}>
                              <div className="flex items-center gap-2 text-zinc-300">
                                <Clock size={15} className="text-orange-400" />
                                <span>Total Time Trained:</span>
                                <span className="font-bold text-white">
                                  {durationHours > 0 ? `${durationHours}h ${durationMins}m` : `${durationMins}m`} ({selectedReport.totalDuration} mins)
                                </span>
                              </div>
                              <div className="flex items-center gap-2 text-zinc-400">
                                <span>Average Session Duration:</span>
                                <span className="font-bold text-zinc-200">{avgDuration} mins</span>
                              </div>
                            </div>

                            <Grid cols={1} colsMd={2} gap="lg" className={cn("pt-2 border-t", BORDER.standard)}>
                              <div className="space-y-3">
                                <h4 className={cn(TYPOGRAPHY.label, "font-bold")}>Training Plan Coverage</h4>
                                <div className="space-y-2.5">
                                  {(Object.entries(selectedReport.workoutsByType) as [string, number][]).map(([type, count]) => {
                                    const percentage = totalWorkouts ? Math.round((count / totalWorkouts) * 100) : 0;
                                    const displayLabel =
                                      type === 'unresolved'
                                        ? formatWorkoutTypeLabel(type)
                                        : `${type} Protocol`;
                                    return count > 0 ? (
                                      <div key={type} className="space-y-1">
                                        <div className="flex justify-between items-center text-xs font-mono">
                                          <span className="uppercase font-bold text-zinc-400">{displayLabel}</span>
                                          <span className="text-zinc-400">{count} workouts ({percentage}%)</span>
                                        </div>
                                        <ProgressBar
                                          value={percentage}
                                          max={100}
                                          colorOverride={
                                            (type !== 'unresolved' && getAccentColor(type as WorkoutType)) ||
                                            getAccentColor('zinc') ||
                                            SEMANTIC_COLORS.zinc
                                          }
                                          aria-label={`${displayLabel} coverage: ${percentage}%`}
                                          className="border-0"
                                        />
                                      </div>
                                    ) : null;
                                  })}
                                </div>
                              </div>

                              <div className="space-y-3">
                                <h4 className={cn(TYPOGRAPHY.label, "font-bold")}>Month Peak Lifts Achievements</h4>
                                <div
                                  tabIndex={0}
                                  role="region"
                                  aria-label="Month peak lifts achievements"
                                  className={cn("space-y-1.5 max-h-[140px] overflow-y-auto custom-scrollbar pr-1", RADIUS.button, FOCUS.visible)}
                                >
                                  {Object.keys(selectedReport.peakLifts).length === 0 ? (
                                    <div className="text-xs text-zinc-400 italic font-mono pt-4 text-center">No heavy lifts recorded this month.</div>
                                  ) : (
                                    (Object.entries(selectedReport.peakLifts) as [string, { exerciseName: string; weight: number }][]).map(([exId, lift]) => (
                                      <div key={exId} className={cn("flex justify-between items-center gap-3 p-2 border text-xs text-zinc-300", RADIUS.button, SURFACE.subtle, BORDER.standard)}>
                                        <span className="min-w-0 flex-1 break-words font-medium">{lift.exerciseName}</span>
                                        <Badge label={formatWeight(lift.weight, unitSystem)} color="orange" variant="subtle" className="shrink-0" />
                                      </div>
                                    ))
                                  )}
                                </div>
                              </div>
                            </Grid>
                          </motion.div>
                        );
                      })()}
                    </AnimatePresence>
                  </div>
                </DeferredViewSection>
              ) : (
                <div
                  data-testid="latest-month-preview"
                  className={cn(
                    "border p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3",
                    SURFACE.recessed,
                    BORDER.standard,
                    RADIUS.card
                  )}
                >
                  <div className="space-y-0.5 min-w-0">
                    <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>
                      Latest Month · {latestMonthlySummary.monthName}
                    </span>
                    <p className={cn(TYPOGRAPHY.bodySecondary, "text-zinc-400")}>
                      {monthlySummaries.length} recorded {monthlySummaries.length === 1 ? 'month' : 'months'} available
                    </p>
                  </div>

                  <div className="grid grid-cols-3 gap-3 sm:gap-5 tabular-nums shrink-0">
                    <div>
                      <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>Sessions</span>
                      <span className="font-mono text-sm sm:text-base font-bold text-white">
                        {latestMonthlySummary.sessionsCount}
                      </span>
                    </div>
                    <div>
                      <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>Volume</span>
                      <span className="font-mono text-sm sm:text-base font-bold text-emerald-400">
                        {formatCompactTonnage(latestMonthlySummary.totalVolume, unitSystem)}
                        <span className="text-xs font-normal text-zinc-400 ml-0.5">{unitLabel}</span>
                      </span>
                    </div>
                    <div>
                      <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>PRs</span>
                      <span className="font-mono text-sm sm:text-base font-bold text-orange-400">
                        {latestMonthlySummary.prCount}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </Section>
          )}

          {/* Main Training Session History — Compact archive preview + session-only drilldown */}
          <Section
            eyebrow="Chronological Archive"
            eyebrowColor="zinc"
            title="Training Sessions"
            action={
              !isSearchingSessions && filteredSessions.length > 2 ? (
                <Button
                  variant="secondary"
                  size="sm"
                  data-testid="history-view-all-sessions"
                  aria-expanded={showAllSessions}
                  onClick={() => {
                    haptics.selection();
                    setShowAllSessions((prev) => !prev);
                  }}
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0 whitespace-nowrap")}
                >
                  {showAllSessions ? 'Show Recent (2)' : `View All (${filteredSessions.length})`}
                </Button>
              ) : undefined
            }
            padding="none"
          >
            {/* Canonical Lifetime Summary Strip */}
            {sortedLogs.length > 0 && (
              <div
                data-testid="history-lifetime-summary"
                className={cn(
                  "border p-3.5 sm:p-4 mb-4 grid grid-cols-3 gap-3 sm:gap-6 tabular-nums",
                  SURFACE.recessed,
                  BORDER.standard,
                  RADIUS.card
                )}
              >
                <div>
                  <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>Completed Sessions</span>
                  <span className="font-mono text-sm sm:text-base font-bold text-white">
                    {lifetimeStats.totalSessions}
                  </span>
                </div>
                <div>
                  <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>Last Completed</span>
                  <span className="font-mono text-sm sm:text-base font-bold text-zinc-200">
                    {lifetimeStats.lastSessionDate || '—'}
                  </span>
                </div>
                <div>
                  <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>Lifetime Volume</span>
                  <span className="font-mono text-sm sm:text-base font-bold text-emerald-400">
                    {formatCompactTonnage(lifetimeStats.totalVolume, unitSystem)}
                    <span className="text-xs font-normal text-zinc-400 ml-0.5">{unitLabel}</span>
                  </span>
                </div>
              </div>
            )}

            {filteredSessions.length === 0 ? (
              sortedLogs.length === 0 ? (
                loading ? (
                  <div
                    data-testid="history-sessions-loading"
                    role="status"
                    aria-busy="true"
                    className={cn(
                      "border p-6 flex flex-col items-center justify-center gap-3 text-center min-h-[140px]",
                      SURFACE.recessed,
                      BORDER.subtle,
                      RADIUS.card
                    )}
                  >
                    <div className="w-5 h-5 border-2 border-zinc-800 border-t-orange-500 rounded-full motion-safe:animate-spin [animation-duration:1s]" />
                    <p className={TYPOGRAPHY.bodySecondary}>Loading training history…</p>
                  </div>
                ) : (
                  <EmptyState
                    icon={Dumbbell}
                    title="No Workouts Logged Yet"
                    description="Complete a training session from the Dashboard to start building your training logbook."
                  />
                )
              ) : (
                <EmptyState
                  icon={Search}
                  title="No Matching Sessions"
                  description={`No logged workouts match "${search.trim()}". Try clearing filters or searching another exercise or date.`}
                  action={{ label: 'Clear Filters', onClick: clearFilter }}
                />
              )
            ) : (
              <div className="space-y-3">
                {visibleSessions.map((session, sIdx) => {
                  const rId = session.routineId || (session as { workoutId?: string }).workoutId || '';
                  const workout = routineMap?.get(rId);
                  const snapName = session.routineSnapshot?.name?.trim();
                  const routineName =
                    snapName && snapName !== 'Archived / Removed Routine'
                      ? snapName
                      : (workout?.name || 'Custom Protocol');
                  const routineType = session.routineSnapshot?.type || workout?.type;
                  const sessionComplete = isCompletedSession(session);
                  const completedSets = getCompletedSets(session);
                  const allLoggedSetRows = Object.values(session.sets || {}).reduce<number>(
                    (acc, rows) => acc + (Array.isArray(rows) ? rows.length : 0),
                    0
                  );
                  const totalSets = completedSets.length;
                  const vol = Object.entries(session.sets || {}).reduce((acc, [exKey, rows]) => {
                    const rowArr = Array.isArray(rows) ? (rows as SetLog[]) : [];
                    const workingDone = rowArr.filter((s) => s.done && s.setType !== 'warmup');
                    if (workingDone.length === 0) return acc;
                    const snap = session.exerciseSnapshots?.[exKey];
                    const defId = snap?.exerciseDefinitionId || exKey;
                    const loadMode =
                      snap?.loadMode ??
                      index.exerciseMetaById.get(defId)?.resolvedLoadMode ??
                      'external';
                    return acc + calculateSetsVolume(workingDone, loadMode);
                  }, 0);
                  const color =
                    (routineType && getAccentColor(routineType as WorkoutType)) ||
                    getAccentColor('zinc') ||
                    SEMANTIC_COLORS.zinc;
                  const isExpanded = expandedDate === session.id;
                  const sessionPRs = getSessionPREvents(partitionedPRs, session);
                  const detailPanelId = `history-session-panel-${session.id || sIdx}`;

                  return (
                    <Card
                      key={session.id ? `session-${session.id}-${sIdx}` : `session-${sIdx}`}
                      data-history-log-id={session.id}
                      variant="standard"
                      surface={isExpanded ? "subtle" : undefined}
                      accent={isExpanded ? "orange" : undefined}
                      accentVariant={isExpanded ? "left" : undefined}
                      padding="none"
                      className="overflow-hidden"
                    >
                      {/* Native expandable summary trigger + sibling Edit/Purge controls */}
                      <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            haptics.light();
                            setExpandedDate(isExpanded ? null : session.id);
                          }}
                          aria-expanded={isExpanded}
                          aria-controls={detailPanelId}
                          className={cn(
                            "flex-1 min-w-0 text-left flex items-center justify-between gap-3 p-1.5 -m-1.5 hover:bg-zinc-800/30",
                            CONTROL_HEIGHT.touchTarget,
                            RADIUS.button,
                            TRANSITION.colors,
                            FOCUS.visible
                          )}
                        >
                          <div className="space-y-1.5 min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                              <span className={cn(TYPOGRAPHY.label, "text-zinc-400 font-bold tabular-nums")}>
                                {session.date}
                              </span>
                              {!sessionComplete && (
                                <Badge label="PARTIAL" tone="warning" size="sm" dot={false} />
                              )}
                            </div>
                            <h3 className={cn(TYPOGRAPHY.titleSubsection, "text-white break-words")}>
                              {routineName}
                            </h3>
                            <div className={cn(TYPOGRAPHY.metadata, "flex flex-wrap items-center gap-x-2.5 gap-y-1 text-zinc-400 normal-case tabular-nums")}>
                              <div className="flex items-center gap-1">
                                <Clock size={13} className="text-zinc-500 shrink-0" /> {session.durationMinutes || 0} min
                              </div>
                              <span aria-hidden="true">·</span>
                              <div className="flex items-center gap-1">
                                <Dumbbell size={13} className="text-zinc-500 shrink-0" />{' '}
                                {sessionComplete
                                  ? `${totalSets} sets`
                                  : `${totalSets}/${allLoggedSetRows} sets`}
                              </div>
                              {vol > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <div>
                                    {sessionComplete ? 'Volume:' : 'Recorded Vol (Partial):'}{' '}
                                    <span className={cn("font-bold", sessionComplete ? "text-emerald-400" : "text-amber-400")}>
                                      {Math.round(convertWeightForDisplay(vol, unitSystem)).toLocaleString()}{unitLabel}
                                    </span>
                                  </div>
                                </>
                              )}
                              {sessionPRs.length > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <div className="flex items-center gap-1 text-orange-400 font-bold">
                                    <Trophy size={12} className="shrink-0 text-orange-400" />
                                    <span>{sessionPRs.length} PR{sessionPRs.length > 1 ? 's' : ''}</span>
                                  </div>
                                </>
                              )}
                            </div>
                          </div>

                          <span
                            aria-hidden="true"
                            className={cn("w-8 h-8 rounded-full border flex items-center justify-center text-zinc-400 shrink-0", SURFACE.recessed, BORDER.standard)}
                          >
                            <ChevronRight
                              size={16}
                              className={cn(TRANSITION.transform, isExpanded && "rotate-90 text-orange-500")}
                            />
                          </span>
                        </button>

                        <div className={cn("flex items-center justify-end gap-2 shrink-0 border-t sm:border-t-0 pt-3 sm:pt-0", BORDER.subtle)}>
                          <Button
                            variant={editingLogId === session.id ? "primary" : "secondary"}
                            size="icon"
                            icon={<Edit2 size={14} />}
                            onClick={() => {
                              const draft = JSON.parse(JSON.stringify(session)) as SessionLog;
                              const nextInputs: Record<string, string> = {};
                              Object.entries(draft.sets || {}).forEach(([k, rows]) => {
                                (rows as SetLog[]).forEach((row, idx) => {
                                  nextInputs[`${k}_${idx}`] = formatStoredWeightStringForInput(row.weight, unitSystem);
                                });
                              });
                              setEditingLogId(session.id);
                              setEditSessionState(draft);
                              setEditWeightInputs(nextInputs);
                              setEditVerified(false);
                              setExpandedDate(session.id);
                            }}
                            className="relative after:content-[''] after:absolute after:-inset-1"
                            title="Edit session logs"
                            aria-label="Edit session logs"
                          />

                          <Button
                            variant="ghost"
                            size="icon"
                            icon={<Trash2 size={14} />}
                            onClick={async () => {
                              const proceed = await confirm({
                                title: 'Delete Workout Log',
                                message: 'Permanently delete this workout log from history? This cannot be undone.',
                                isDanger: true,
                              });
                              if (proceed) {
                                haptics.warning();
                                await deleteLog(session.id);
                              }
                            }}
                            title="Purge session"
                            aria-label="Purge session"
                            className="relative after:content-[''] after:absolute after:-inset-0.5 hover:text-red-400"
                          />
                        </div>
                      </div>

                      {/* Expanded Session Details: Inline Editor OR Session-Only Set Breakdown */}
                      <AnimatePresence>
                        {isExpanded && (
                          <motion.div
                            id={detailPanelId}
                            initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
                            animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
                            exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
                            transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
                            className={cn("border-t p-4 sm:p-6 space-y-4", BORDER.standard, SURFACE.recessed)}
                          >
                            {editingLogId === session.id && editSessionState ? (
                              <div className="space-y-6">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <h4 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-orange-400")}>
                                    Modifying Session Logs
                                  </h4>
                                  <div className="w-32">
                                    <Input
                                      type="number"
                                      size="sm"
                                      suffix="min"
                                      value={editSessionState.durationMinutes}
                                      onChange={(e) => {
                                        const rawVal = e.target.value;
                                        if (rawVal === '') {
                                          setEditSessionState((prev) =>
                                            prev ? { ...prev, durationMinutes: 0 } : null
                                          );
                                          return;
                                        }
                                        let val = parseInt(rawVal, 10) || 0;
                                        if (val < 0) val = 0;
                                        if (val > 600) val = 600;
                                        setEditSessionState((prev) =>
                                          prev ? { ...prev, durationMinutes: val } : null
                                        );
                                      }}
                                      className="text-center font-mono"
                                    />
                                  </div>
                                </div>

                                <div className="space-y-6">
                                  {Object.entries(editSessionState.sets).map(([exId, sets]) => {
                                    const snap = editSessionState.exerciseSnapshots?.[exId];
                                    const performedDefId = snap?.exerciseDefinitionId || exId;
                                    const meta = index.exerciseMetaById.get(performedDefId);
                                    const exName = snap?.name || meta?.name || 'Deleted or Custom Exercise';
                                    return (
                                      <div
                                        key={exId}
                                        className={cn(
                                          "border p-3 sm:p-5 space-y-4 text-zinc-300",
                                          SURFACE.subtle,
                                          BORDER.standard,
                                          RADIUS.card
                                        )}
                                      >
                                        <div className="flex items-center gap-2 flex-wrap">
                                          <span className="w-2 h-2 rounded-full bg-orange-500" />
                                          <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-xs sm:text-sm text-white")}>
                                            {exName}
                                          </h5>
                                          {snap?.isSubstitution && snap.substitutedFromName && (
                                            <span className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                                              Swapped from {snap.substitutedFromName}
                                            </span>
                                          )}
                                        </div>

                                        <div className={cn("grid grid-cols-[20px_minmax(0,1fr)_minmax(0,1fr)_44px] gap-1.5 sm:grid-cols-[36px_1fr_1fr_44px] sm:gap-2.5 items-center", TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                                          <span className="text-center font-bold">Set</span>
                                          <span className="text-center font-bold">Weight ({unitLabel.toUpperCase()})</span>
                                          <span className="text-center font-bold">Reps</span>
                                          <span className="text-center font-bold">Del</span>
                                        </div>

                                        <div className="space-y-2.5">
                                          {(sets as SetLog[]).map((s, idx) => {
                                            const isExtremeW = (parseFloat(s.weight) || 0) > 500;
                                            const isExtremeR = (parseInt(s.reps, 10) || 0) > 100;
                                            const isSetExtreme = isExtremeW || isExtremeR;
                                            const weightInputKey = `${exId}_${idx}`;
                                            const weightInputValue =
                                              editWeightInputs[weightInputKey] ??
                                              formatStoredWeightStringForInput(s.weight, unitSystem);

                                            return (
                                              <div
                                                key={s.id ? `edit-set-${s.id}-${idx}` : `edit-set-${exId}-${idx}`}
                                                className="space-y-1.5"
                                              >
                                                <div className="grid grid-cols-[20px_minmax(0,1fr)_minmax(0,1fr)_44px] gap-1.5 sm:grid-cols-[36px_1fr_1fr_44px] sm:gap-2.5 items-center">
                                                  <span className="font-mono text-xs text-zinc-400 text-center font-bold tabular-nums">
                                                    {idx + 1}
                                                  </span>
                                                  <Input
                                                    type="number"
                                                    variant="standard"
                                                    size="md"
                                                    placeholder="0"
                                                    value={weightInputValue}
                                                    onChange={(e) => {
                                                      const val = e.target.value;
                                                      if (val.length > 7) return;
                                                      setEditWeightInputs((prev) => ({
                                                        ...prev,
                                                        [weightInputKey]: val,
                                                      }));
                                                      const canonicalKg = parseWeightInputToCanonicalString(val, unitSystem);
                                                      setEditSessionState((prev) => {
                                                        if (!prev) return null;
                                                        const newSets = { ...prev.sets };
                                                        newSets[exId] = (newSets[exId] as SetLog[]).map((curS, curI) =>
                                                          curI === idx ? { ...curS, weight: canonicalKg } : curS
                                                        );
                                                        return { ...prev, sets: newSets };
                                                      });
                                                    }}
                                                    aria-label={`Set ${idx + 1} weight`}
                                                    className={cn(
                                                      "text-center text-xs",
                                                      isExtremeW && "border-amber-500 text-amber-400 font-bold"
                                                    )}
                                                  />
                                                  <Input
                                                    type="number"
                                                    variant="standard"
                                                    size="md"
                                                    placeholder="0"
                                                    value={s.reps}
                                                    onChange={(e) => {
                                                      const val = e.target.value;
                                                      if (val.length > 4 || !/^\d*$/.test(val)) return;
                                                      setEditSessionState((prev) => {
                                                        if (!prev) return null;
                                                        const newSets = { ...prev.sets };
                                                        newSets[exId] = (newSets[exId] as SetLog[]).map((curS, curI) =>
                                                          curI === idx ? { ...curS, reps: val } : curS
                                                        );
                                                        return { ...prev, sets: newSets };
                                                      });
                                                    }}
                                                    aria-label={`Set ${idx + 1} reps`}
                                                    className={cn(
                                                      "text-center text-xs",
                                                      isExtremeR && "border-amber-500 text-amber-400 font-bold"
                                                    )}
                                                  />
                                                  <div className="flex items-center justify-center">
                                                    <Button
                                                      type="button"
                                                      variant="ghost"
                                                      size="icon"
                                                      icon={<X size={14} />}
                                                      onClick={() => {
                                                        const updatedSets = (editSessionState.sets[exId] as SetLog[]).filter(
                                                          (_, curI) => curI !== idx
                                                        );
                                                        setEditSessionState((prev) => {
                                                          if (!prev) return null;
                                                          const newSets = { ...prev.sets };
                                                          newSets[exId] = updatedSets;
                                                          return { ...prev, sets: newSets };
                                                        });
                                                        setEditWeightInputs((prev) => {
                                                          const next = { ...prev };
                                                          Object.keys(next).forEach((k) => {
                                                            if (k.startsWith(`${exId}_`)) delete next[k];
                                                          });
                                                          updatedSets.forEach((row, newIdx) => {
                                                            next[`${exId}_${newIdx}`] = formatStoredWeightStringForInput(row.weight, unitSystem);
                                                          });
                                                          return next;
                                                        });
                                                      }}
                                                      className="relative after:content-[''] after:absolute after:-inset-0.5 hover:text-red-400"
                                                      aria-label="Remove set"
                                                      title="Remove set"
                                                    />
                                                  </div>
                                                </div>

                                                {isSetExtreme && (
                                                  <div
                                                    className={cn(
                                                      "ml-9 p-2 bg-amber-500/10 border border-amber-500/20 text-amber-400",
                                                      RADIUS.button,
                                                      TYPOGRAPHY.micro
                                                    )}
                                                  >
                                                    ⚠️ Unusual volume bounds: {isExtremeW ? `Weight exceeds ${formatWeight(500, unitSystem)}.` : ''}{' '}
                                                    {isExtremeR ? 'Reps exceed 100.' : ''} Check typographical mistakes.
                                                  </div>
                                                )}
                                              </div>
                                            );
                                          })}
                                        </div>

                                        <Button
                                          variant="outline"
                                          size="sm"
                                          fullWidth
                                          icon={<Plus size={13} />}
                                          onClick={() => {
                                            const currentRows = (editSessionState.sets[exId] as SetLog[]) || [];
                                            const nextIndex = currentRows.length;
                                            setEditSessionState((prev) => {
                                              if (!prev) return null;
                                              const newSets = { ...prev.sets };
                                              newSets[exId] = [
                                                ...currentRows,
                                                { id: generateId(), weight: '', reps: '', done: true },
                                              ];
                                              return { ...prev, sets: newSets };
                                            });
                                            setEditWeightInputs((prev) => ({
                                              ...prev,
                                              [`${exId}_${nextIndex}`]: '',
                                            }));
                                          }}
                                          className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0 py-2.5 border-dashed")}
                                        >
                                          Add Set
                                        </Button>
                                      </div>
                                    );
                                  })}
                                </div>

                                <div className={cn("p-3 sm:p-4 border text-zinc-300", SURFACE.recessed, BORDER.standard, RADIUS.card)}>
                                  <Checkbox
                                    id={editVerifyCheckboxId}
                                    checked={editVerified}
                                    onChange={(e) => setEditVerified(e.target.checked)}
                                    containerClassName="w-full"
                                    label={
                                      <span>
                                        I verify that these data alterations are{' '}
                                        <strong className="text-white">intentional, accurate, and correct</strong>. I want to sync
                                        updates securely to my history archives.
                                      </span>
                                    }
                                  />
                                </div>

                                <div className="flex items-center gap-3">
                                  <Button
                                    variant="primary"
                                    size="lg"
                                    fullWidth
                                    disabled={!editVerified}
                                    onClick={handleSaveEdit}
                                  >
                                    Confirm Modifications
                                  </Button>
                                  <Button
                                    variant="outline"
                                    size="lg"
                                    onClick={() => {
                                      setEditingLogId(null);
                                      setEditSessionState(null);
                                      setEditWeightInputs({});
                                      setEditVerified(false);
                                    }}
                                  >
                                    Discard
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <>
                                {!sessionComplete && (
                                  <div
                                    className={cn(
                                      "p-3 border flex items-start gap-2.5 text-xs",
                                      RADIUS.card,
                                      SEMANTIC_PALETTE.amber.compound
                                    )}
                                  >
                                    <AlertCircle size={15} className="shrink-0 mt-0.5 text-amber-400" />
                                    <div className="space-y-0.5">
                                      <div className="font-bold uppercase tracking-wide">
                                        Incomplete / Partial Session
                                      </div>
                                      <p className="text-zinc-300 font-sans">
                                        Recorded work below includes both finished and unfinished sets. Partial
                                        volume is excluded from completed training analytics and PR records.
                                      </p>
                                    </div>
                                  </div>
                                )}

                                <div className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                                  Session Exercises · Select an exercise to inspect logged sets
                                </div>

                                <div className="space-y-3">
                                  {Object.entries(session.sets || {}).map(([exId, rawSets]) => {
                                    const allSets = Array.isArray(rawSets) ? (rawSets as SetLog[]) : [];
                                    const doneSets = allSets.filter((s) => s.done);
                                    const snap = session.exerciseSnapshots?.[exId];
                                    const performedDefId = snap?.exerciseDefinitionId || exId;
                                    const meta = index.exerciseMetaById.get(performedDefId);
                                    const normId = meta?.id || performedDefId;
                                    const exerciseName = snap?.name || meta?.name || 'Deleted or Custom Exercise';
                                    const trackingMode = snap?.trackingMode ?? meta?.trackingMode;

                                    const exKey = `${session.date}_${exId}`;
                                    const sessionExKey = `${session.id}_${exId}`;
                                    const isSelected = selectedExKey === sessionExKey;
                                    const exPanelId = `history-ex-panel-${session.id || sIdx}-${exId}`;

                                    const isSessionPR =
                                      sessionComplete &&
                                      sessionPRs.some(
                                        (pr) =>
                                          pr.exerciseDefinitionId === normId || pr.exerciseDefinitionId === exId
                                      );

                                    let currentMaxWeight = 0;
                                    let currentMaxReps = 0;
                                    for (const s of doneSets) {
                                      const w = parseStrictWeight(s.weight, 0.0001, 5000) ?? 0;
                                      const r = parseStrictReps(s.reps, 1, 1000) ?? 0;
                                      if (w > currentMaxWeight) currentMaxWeight = w;
                                      if (r > currentMaxReps) currentMaxReps = r;
                                    }

                                    const exColor =
                                      (routineType && getAccentColor(routineType as WorkoutType)) ||
                                      getAccentColor('zinc') ||
                                      SEMANTIC_COLORS.zinc;
                                    const hasCompletedHistory = index.exerciseIndex.has(normId);

                                    return (
                                      <div
                                        key={exId}
                                        data-history-ex-key={exKey}
                                        className={cn("border overflow-hidden", BORDER.standard, RADIUS.card, SURFACE.subtle)}
                                      >
                                        <button
                                          type="button"
                                          aria-expanded={isSelected}
                                          aria-controls={exPanelId}
                                          onClick={() => {
                                            haptics.selection();
                                            setSelectedExKey(isSelected ? null : sessionExKey);
                                          }}
                                          className={cn(
                                            "w-full text-left p-4 pr-12 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-800/40 cursor-pointer relative",
                                            CONTROL_HEIGHT.touchTarget,
                                            TRANSITION.colors,
                                            FOCUS.visible,
                                            isSelected && "bg-zinc-800/30"
                                          )}
                                        >
                                          <div className="space-y-1 min-w-0">
                                            <div className="flex flex-wrap items-center gap-2">
                                              <span
                                                className="w-1.5 h-1.5 rounded-full shrink-0"
                                                style={{ backgroundColor: exColor }}
                                              />
                                              <h4 className="font-bold text-zinc-200 text-sm tracking-wide break-words">
                                                {exerciseName}
                                              </h4>
                                              {snap?.isSubstitution && snap.substitutedFromName && (
                                                <span className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                                                  Swapped from {snap.substitutedFromName}
                                                </span>
                                              )}
                                            </div>
                                            <div className={cn("flex flex-wrap items-center gap-2", TYPOGRAPHY.label, "text-zinc-400 tabular-nums")}>
                                              <span>
                                                {doneSets.length === 0
                                                  ? `0/${allSets.length} sets completed`
                                                  : doneSets.length === allSets.length
                                                  ? `${doneSets.length} sets completed`
                                                  : `${doneSets.length}/${allSets.length} sets completed`}
                                              </span>
                                              {isSessionPR && (
                                                <span className="text-orange-400 font-bold flex items-center gap-1">
                                                  <Trophy size={10} className="shrink-0" /> PR SET
                                                </span>
                                              )}
                                            </div>
                                          </div>

                                          <div className="flex items-center gap-4 self-start sm:self-auto shrink-0">
                                            {currentMaxWeight > 0 ? (
                                              <div className={cn("px-2.5 py-1 border text-zinc-300 tabular-nums", SURFACE.recessed, BORDER.standard, RADIUS.button, TYPOGRAPHY.metadata)}>
                                                Peak Today: <span className="text-white font-bold">{formatWeight(currentMaxWeight, unitSystem)}</span>
                                              </div>
                                            ) : currentMaxReps > 0 ? (
                                              <div className={cn("px-2.5 py-1 border text-zinc-300 tabular-nums", SURFACE.recessed, BORDER.standard, RADIUS.button, TYPOGRAPHY.metadata)}>
                                                Best Set: <span className="text-white font-bold">{currentMaxReps} reps</span>
                                              </div>
                                            ) : null}
                                            <ChevronRight
                                              size={14}
                                              aria-hidden="true"
                                              className={cn("text-zinc-500 absolute right-4 top-1/2 -translate-y-1/2", TRANSITION.transform, isSelected && "rotate-90")}
                                              style={isSelected ? { color: exColor } : undefined}
                                            />
                                          </div>
                                        </button>

                                        {/* Session-Only Logged Set Details (NO nested lifetime chart or all-time history) */}
                                        <AnimatePresence>
                                          {isSelected && (
                                            <motion.div
                                              id={exPanelId}
                                              initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
                                              animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
                                              exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
                                              transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
                                              className={cn("border-t p-4 sm:p-5 space-y-3", BORDER.standard, SURFACE.recessed)}
                                            >
                                              <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div className="flex items-center gap-2">
                                                  <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                                                    Session Set Breakdown
                                                  </span>
                                                  {isSessionPR && (
                                                    <Badge label="PR PEAK" color="orange" size="sm" dot={false} />
                                                  )}
                                                </div>

                                                {hasCompletedHistory && (
                                                  <Button
                                                    variant="ghost"
                                                    size="sm"
                                                    icon={<TrendingUp size={13} />}
                                                    onClick={() => {
                                                      haptics.selection();
                                                      handleOpenExerciseFromSession(normId);
                                                    }}
                                                    className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0 text-indigo-400")}
                                                  >
                                                    Exercise Progression
                                                  </Button>
                                                )}
                                              </div>

                                              {allSets.length === 0 ? (
                                                <div className={cn("p-3 border text-xs text-zinc-400 font-mono", SURFACE.subtle, BORDER.standard, RADIUS.card)}>
                                                  No set rows logged for this exercise in this session.
                                                </div>
                                              ) : (
                                                <div className="space-y-1.5">
                                                  {allSets.map((s, setIdx) => {
                                                    const weightNum = parseStrictWeight(s.weight, 0.0001, 5000);
                                                    const hasReps = Boolean(s.reps && String(s.reps).trim() !== '');
                                                    const perfText =
                                                      trackingMode === 'duration' && typeof s.durationSeconds === 'number'
                                                        ? formatDurationSeconds(s.durationSeconds)
                                                        : trackingMode === 'distance' && typeof s.distanceMeters === 'number'
                                                        ? formatDistance(s.distanceMeters, distanceUnit)
                                                        : weightNum !== null
                                                        ? `${formatWeight(weightNum, unitSystem)} × ${hasReps ? `${s.reps} reps` : '—'}`
                                                        : hasReps
                                                        ? `${s.reps} reps`
                                                        : '—';

                                                    return (
                                                      <div
                                                        key={s.id || `${exId}_set_${setIdx}`}
                                                        className={cn(
                                                          "flex items-center justify-between gap-3 px-3 py-2 border text-xs font-mono tabular-nums",
                                                          RADIUS.button,
                                                          s.done
                                                            ? cn(SURFACE.subtle, BORDER.standard, "text-zinc-200")
                                                            : cn(SURFACE.recessed, BORDER.subtle, "text-zinc-400")
                                                        )}
                                                      >
                                                        <div className="flex flex-wrap items-center gap-2 min-w-0">
                                                          <span className="text-zinc-400 font-bold">
                                                            Set {setIdx + 1}
                                                          </span>
                                                          <span className={cn("font-bold", s.done ? "text-white" : "text-zinc-400")}>
                                                            {perfText}
                                                          </span>
                                                          {s.setType && s.setType !== 'working' && (
                                                            <Badge label={s.setType} color="zinc" variant="outline" size="sm" dot={false} />
                                                          )}
                                                          {typeof s.rpe === 'number' && (
                                                            <span className="text-zinc-400">RPE {s.rpe}</span>
                                                          )}
                                                          {typeof s.rir === 'number' && (
                                                            <span className="text-zinc-400">RIR {s.rir}</span>
                                                          )}
                                                        </div>

                                                        {s.done ? (
                                                          <span className={cn("inline-flex items-center gap-1 text-emerald-400 shrink-0", TYPOGRAPHY.badgeMd)}>
                                                            <Check size={12} aria-hidden="true" />
                                                            Completed
                                                          </span>
                                                        ) : (
                                                          <span className={cn("inline-flex items-center gap-1 text-amber-400 shrink-0", TYPOGRAPHY.badgeMd)}>
                                                            Unfinished
                                                          </span>
                                                        )}
                                                      </div>
                                                    );
                                                  })}
                                                </div>
                                              )}
                                            </motion.div>
                                          )}
                                        </AnimatePresence>
                                      </div>
                                    );
                                  })}
                                </div>
                              </>
                            )}
                          </motion.div>
                        )}
                      </AnimatePresence>
                    </Card>
                  );
                })}
              </div>
            )}
          </Section>
        </Stack>
      )}
    </Stack>
  );
};
