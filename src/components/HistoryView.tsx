import React, { useState, useEffect, useRef, useId } from 'react';
import { useReducedMotion } from 'motion/react';
import { Search, X } from 'lucide-react';
import { useFitness } from '../context/FitnessContext';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { useConfirm } from '../context/ConfirmContext';
import {
  formatStoredWeightStringForInput,
  formatWeight,
  getWeightUnitLabel,
} from '../utils/unitConversion';
import { SessionLog, SetLog } from '../types/fitness';
import {
  compileMonthlySummaries,
  partitionSessionPREvents,
} from '../utils/historySelectors';
import { cn } from '../lib/utils';
import { haptics } from '../utils/haptics';
import {
  SectionHeader,
  Button,
  Input,
  Banner,
  Stack,
  SegmentedControl,
  TYPOGRAPHY,
  CONTROL_HEIGHT,
} from './ui';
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
import { HistoryMonthlyReportsSection } from './history/HistoryMonthlyReportsSection';
import { HistorySessionsSection } from './history/HistorySessionsSection';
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

  const handleStartEditSession = (session: SessionLog) => {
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
  };

  const handleDiscardEditSession = () => {
    setEditingLogId(null);
    setEditSessionState(null);
    setEditWeightInputs({});
    setEditVerified(false);
  };

  const handleDeleteSession = async (sessionId: string) => {
    const proceed = await confirm({
      title: 'Delete Workout Log',
      message: 'Permanently delete this workout log from history? This cannot be undone.',
      isDanger: true,
    });
    if (proceed) {
      haptics.warning();
      await deleteLog(sessionId);
    }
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
            <HistoryMonthlyReportsSection
              monthlySummaries={monthlySummaries}
              latestMonthlySummary={latestMonthlySummary}
              activeMonthTab={activeMonthTab}
              showMonthlyReports={showMonthlyReports}
              unitSystem={unitSystem}
              unitLabel={unitLabel}
              shouldReduceMotion={shouldReduceMotion}
              getStrengthTrendForRange={getStrengthTrendForRange}
              onToggleShowMonthlyReports={() => setShowMonthlyReports((prev) => !prev)}
              onSelectMonthTab={setActiveMonthTab}
            />
          )}

          {/* Main Training Session History — Compact archive preview + session-only drilldown */}
          <HistorySessionsSection
            sortedLogs={sortedLogs}
            filteredSessions={filteredSessions}
            visibleSessions={visibleSessions}
            isSearchingSessions={isSearchingSessions}
            search={search}
            showAllSessions={showAllSessions}
            loading={Boolean(loading)}
            lifetimeStats={lifetimeStats}
            routineMap={routineMap}
            exerciseMetaById={index.exerciseMetaById}
            exerciseIndex={index.exerciseIndex}
            partitionedPRs={partitionedPRs}
            expandedDate={expandedDate}
            selectedExKey={selectedExKey}
            editingLogId={editingLogId}
            editSessionState={editSessionState}
            editWeightInputs={editWeightInputs}
            editVerified={editVerified}
            editVerifyCheckboxId={editVerifyCheckboxId}
            unitSystem={unitSystem}
            distanceUnit={distanceUnit}
            unitLabel={unitLabel}
            shouldReduceMotion={shouldReduceMotion}
            onToggleShowAllSessions={() => setShowAllSessions((prev) => !prev)}
            onClearFilter={clearFilter}
            onToggleExpandSession={(sessionId, isExpanded) =>
              setExpandedDate(isExpanded ? null : sessionId)
            }
            onStartEditSession={handleStartEditSession}
            onDeleteSession={(sessionId) => {
              void handleDeleteSession(sessionId);
            }}
            onSelectExKey={setSelectedExKey}
            onOpenExerciseFromSession={handleOpenExerciseFromSession}
            setEditSessionState={setEditSessionState}
            setEditWeightInputs={setEditWeightInputs}
            setEditVerified={setEditVerified}
            onSaveEdit={() => {
              void handleSaveEdit();
            }}
            onDiscardEdit={handleDiscardEditSession}
          />
        </Stack>
      )}
    </Stack>
  );
};
