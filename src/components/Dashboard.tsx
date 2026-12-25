import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { TrendingUp, Calendar as CalendarIcon, Dumbbell, CheckCircle2 } from 'lucide-react';
import { getWeightUnitLabel } from '../utils/unitConversion';
import { Calendar } from './Calendar';
import { haptics } from '../utils/haptics';
import { useConfirm } from '../context/ConfirmContext';
import { useDashboardData } from '../hooks/useDashboardData';
import { HistoryNavigationTarget, AnalyticsFocusSection } from '../types/tabViewState';
import { DashboardTodayProtocolSection } from './dashboard/DashboardTodayProtocolSection';
import { DashboardVolumeAndMilestones } from './dashboard/DashboardVolumeAndMilestones';
import { DashboardBodyWeightSection } from './dashboard/DashboardBodyWeightSection';
import { DashboardRoutineLibrarySection } from './dashboard/DashboardRoutineLibrarySection';
import {
  SectionHeader,
  StatCard,
  Button,
  Banner,
  Stack,
  Grid,
  CONTROL_HEIGHT,
  MOTION_CONFIG,
} from './ui';
import { cn, resolveReducedMotion } from '../lib/utils';
import { FitnessContext } from '../context/FitnessContext';

interface DashboardProps {
  onStartWorkout: (id: string) => void;
  onNavigateToHistory: (target?: string | HistoryNavigationTarget) => void;
  onNavigateToAnalytics?: (section: AnalyticsFocusSection) => void;
  onNavigateToManage?: () => void;
  onPrewarmSession?: () => void;
}

interface DashboardKPIAnimationRecord {
  streakAnimated: boolean;
  strengthAnimated: boolean;
}

const dashboardKPIAnimationByAccount = new Map<string, DashboardKPIAnimationRecord>();

function getDashboardKPIAnimationRecord(accountKey: string): DashboardKPIAnimationRecord {
  let record = dashboardKPIAnimationByAccount.get(accountKey);
  if (!record) {
    record = { streakAnimated: false, strengthAnimated: false };
    dashboardKPIAnimationByAccount.set(accountKey, record);
  }
  return record;
}

/** Resets in-memory Dashboard KPI first-appearance state (used by tests to simulate a fresh app session). */
export function resetDashboardKPIAnimationState(): void {
  dashboardKPIAnimationByAccount.clear();
}

export const Dashboard: React.FC<DashboardProps> = ({
  onStartWorkout,
  onNavigateToHistory,
  onNavigateToAnalytics,
  onNavigateToManage,
  onPrewarmSession
}) => {
  const {
    heroDateStr,
    unitSystem,
    activeProgram,
    hasActiveProgram,
    todayDayState,
    todayRoutine,
    nextUpcomingSession,
    trainingStreak,
    trainingFrequency,
    strengthTrend,
    unfinishedSession,
    hasRoutines,
    routines,
    weightSummary,
    recentMilestones,
    clearActiveSession,
    resetToCycleDay1,
    resetDefaultProgramsAndRoutines,
    isTodayCompleted,
    todayCompletedSummary,
    previousProtocolSummary,
    adherence
  } = useDashboardData();

  const unitLabel = getWeightUnitLabel(unitSystem);

  const { confirm } = useConfirm();
  const fitnessCtx = React.useContext(FitnessContext);
  const accountKey = fitnessCtx?.user?.uid ?? 'local';
  const shouldReduceMotion = resolveReducedMotion(useReducedMotion());

  const hasValidStreakValue =
    !trainingStreak.isUnavailable && Number.isFinite(trainingStreak.currentStreak);
  const isStreakUnavailable = !hasValidStreakValue;
  const isStreakEligible = hasValidStreakValue && trainingStreak.currentStreak !== 0;

  const hasValidStrengthValue =
    typeof strengthTrend.percentChange === 'number' &&
    Number.isFinite(strengthTrend.percentChange);
  const strengthPercent = hasValidStrengthValue ? strengthTrend.percentChange : null;
  const isStrengthUnavailable = !hasValidStrengthValue;
  const isStrengthEligible = strengthPercent !== null && strengthPercent !== 0;

  const kpiMountPermissionRef = React.useRef<{
    accountKey: string;
    allowStreak: boolean;
    allowStrength: boolean;
  } | null>(null);

  if (!kpiMountPermissionRef.current || kpiMountPermissionRef.current.accountKey !== accountKey) {
    const record = getDashboardKPIAnimationRecord(accountKey);
    kpiMountPermissionRef.current = {
      accountKey,
      allowStreak: !record.streakAnimated,
      allowStrength: !record.strengthAnimated,
    };
  }

  const allowStreakAnimation = kpiMountPermissionRef.current.allowStreak;
  const allowStrengthAnimation = kpiMountPermissionRef.current.allowStrength;

  React.useEffect(() => {
    const record = getDashboardKPIAnimationRecord(accountKey);
    if (isStreakEligible && allowStreakAnimation) {
      record.streakAnimated = true;
    }
    if (isStrengthEligible && allowStrengthAnimation) {
      record.strengthAnimated = true;
    }
  }, [accountKey, isStreakEligible, isStrengthEligible, allowStreakAnimation, allowStrengthAnimation]);

  const strengthSampleLabel =
    strengthTrend.comparableExercises >= 3
      ? '3+ lift sample'
      : `${strengthTrend.comparableExercises}-lift sample`;

  const schedulePeriodInfo = activeProgram
    ? activeProgram.schedule.mode === 'rotation'
      ? `Active ${activeProgram.schedule.cycleLength}-day rotation history through today.`
      : 'Active weekly program schedule history through today.'
    : 'No active training program selected.';

  return (
    <Stack spacing="2xl" className="pt-4 pb-16">
      {/* 1. Page Header, 2. Stable 4-KPI Overview Grid, 3. Unfinished Session, 4. Today's Protocol */}
      <Stack spacing="lg">
        <SectionHeader
          eyebrow={heroDateStr}
          eyebrowColor="zinc"
          title="Stay Aggressive"
          size="page"
        />

        {/* Stable 4-KPI Overview Grid (Locked slot identities) */}
        <Grid cols={2} colsMd={4} gap="md" data-testid="dashboard-overview-stats">
          <StatCard
            key={`streak-${accountKey}`}
            animateValue={allowStreakAnimation && hasValidStreakValue}
            label="Scheduled Streak"
            value={isStreakUnavailable ? '—' : trainingStreak.currentStreak}
            unit={isStreakUnavailable ? undefined : (trainingStreak.currentStreak === 1 ? 'session' : 'sessions')}
            isUnavailable={isStreakUnavailable}
            unavailableLabel="No active program"
            sublabel={
              isStreakUnavailable
                ? 'Select an active program to track streak'
                : `Best: ${trainingStreak.longestStreak} ${trainingStreak.longestStreak === 1 ? 'session' : 'sessions'} · Recovery days neutral`
            }
            accent="zinc"
            icon={TrendingUp}
            size="standard"
            info={{
              title: 'Scheduled Streak',
              measures: 'Consecutive scheduled program workouts completed in sequence.',
              calculation: 'Increments by 1 for each expected workout completed on its scheduled day.',
              period: schedulePeriodInfo,
              excludes: "Scheduled rest days, unassigned days, unscheduled routines, and today's uncompleted workout do not break or inflate the streak.",
              limitations: 'Skipping a past scheduled training day resets the current streak to 0.'
            }}
            detailAction={onNavigateToAnalytics ? {
              label: 'Open streak consistency in Analytics',
              onClick: () => onNavigateToAnalytics('consistency')
            } : undefined}
          />
          <StatCard
            label="Training Frequency"
            value={trainingFrequency.sessionsPerWeek}
            formatValue={(val) => val.toFixed(1)}
            unit="/ week"
            sublabel={`Last 28d (${trainingFrequency.completedSessions} ${trainingFrequency.completedSessions === 1 ? 'session' : 'sessions'}) · ${trainingFrequency.change >= 0 ? '+' : ''}${trainingFrequency.change.toFixed(1)}/wk vs prior 28d`}
            accent="zinc"
            icon={CalendarIcon}
            size="standard"
            info={{
              title: 'Training Frequency',
              measures: 'Average completed workouts per week over the latest 28-day window.',
              calculation: 'Completed sessions in the last 28 days divided by 4 weeks, compared with the prior 28 days in sessions/wk.',
              period: 'Latest 28 days compared against days 29–56 ago.',
              excludes: 'Incomplete sessions, skipped scheduled workouts, and rest days.',
              limitations: 'Counts both scheduled core sessions and completed bonus workouts.'
            }}
            detailAction={onNavigateToAnalytics ? {
              label: 'Open workout cadence in Analytics',
              onClick: () => onNavigateToAnalytics('frequency')
            } : undefined}
          />
          <StatCard
            key={`strength-${accountKey}`}
            animateValue={allowStrengthAnimation && hasValidStrengthValue}
            label="Strength Progress"
            value={strengthPercent}
            formatValue={(val) => `${val >= 0 ? '+' : ''}${val.toFixed(1)}`}
            unit="%"
            sublabel={
              strengthPercent !== null
                ? `Last 28d vs prior 28d · ${strengthTrend.comparableExercises} ${strengthTrend.comparableExercises === 1 ? 'paired lift' : 'paired lifts'} (${strengthSampleLabel})`
                : 'Need paired lifts across two 28d windows'
            }
            isUnavailable={isStrengthUnavailable}
            accent={
              strengthPercent === null
                ? 'zinc'
                : strengthPercent > 0
                  ? 'emerald'
                  : strengthPercent < 0
                    ? 'red'
                    : 'zinc'
            }
            trendDirection={
              strengthPercent === null
                ? undefined
                : strengthPercent > 0
                  ? 'positive'
                  : strengthPercent < 0
                    ? 'negative'
                    : 'neutral'
            }
            icon={Dumbbell}
            size="standard"
            info={{
              title: 'Strength Progress',
              measures: 'Median percentage change in estimated 1RM across exercises performed in both windows.',
              calculation: 'Finds each matched exercise’s best Epley e1RM in the last 28 days vs the prior 28 days and takes the median % delta.',
              period: 'Latest 28 days compared against the preceding 28 days.',
              excludes: 'Exercises missing completed weighted sets in either 28-day window, plus incomplete sessions.',
              limitations: 'The sample indicator (1, 2, or 3+ lifts) only reflects how many matched exercises were paired — not statistical confidence.'
            }}
            detailAction={onNavigateToAnalytics ? {
              label: 'Open strength chart in Analytics',
              onClick: () => onNavigateToAnalytics('strength')
            } : undefined}
          />
          <StatCard
            label="Adherence"
            value={adherence && adherence.evaluatedScheduledWorkouts > 0 ? adherence.percent : null}
            unit="%"
            isUnavailable={!adherence || adherence.evaluatedScheduledWorkouts === 0}
            unavailableLabel="Building baseline"
            sublabel={
              adherence && adherence.evaluatedScheduledWorkouts > 0
                ? `${adherence.completedScheduled}/${adherence.evaluatedScheduledWorkouts} scheduled due (28d)`
                : 'Complete 1 scheduled workout'
            }
            accent="zinc"
            icon={CheckCircle2}
            size="standard"
            info={{
              title: 'Adherence',
              measures: 'Completion rate for due scheduled program workouts.',
              calculation: 'Completed scheduled workouts divided by evaluated scheduled workouts due (completed + missed past scheduled days).',
              period: activeProgram ? `Last 28 days within ${activeProgram.name}.` : 'Last 28 days (no active program).',
              excludes: "Scheduled rest days, unassigned days, bonus workouts, and today's uncompleted workout.",
              limitations: 'Requires an active program with at least 1 evaluated scheduled training day before a score is displayed.'
            }}
            detailAction={onNavigateToAnalytics ? {
              label: 'Open protocol consistency in Analytics',
              onClick: () => onNavigateToAnalytics('consistency')
            } : undefined}
          />
        </Grid>

        {/* Unfinished Session Alert (only when present) */}
        {unfinishedSession && (
          <motion.div
            data-testid="unfinished-session-banner"
            initial={shouldReduceMotion ? false : MOTION_CONFIG.viewEntrance.initial}
            animate={MOTION_CONFIG.viewEntrance.animate}
            transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.viewEntrance.transition}
          >
            <Banner
              variant="warning"
              badge="UNFINISHED SESSION RESTORED"
              title={unfinishedSession.routine.name}
              description={`Started ${unfinishedSession.relativeTime}`}
              action={
                <div className="flex items-center gap-2 w-full sm:w-auto">
                  <Button
                    variant="outline"
                    size="md"
                    onClick={async () => {
                      const confirmed = await confirm({
                        title: 'Discard Unfinished Session?',
                        message: 'All unsubmitted progress and logged sets in this active session will be lost.',
                        confirmText: 'Discard Session',
                        isDanger: true,
                      });
                      if (confirmed) {
                        haptics.destructive();
                        clearActiveSession();
                      }
                    }}
                    className={cn("flex-1 sm:flex-initial", CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
                  >
                    Discard
                  </Button>
                  <Button
                    variant="warning"
                    size="md"
                    haptic="medium"
                    onPointerDown={() => onPrewarmSession?.()}
                    onMouseEnter={() => onPrewarmSession?.()}
                    onClick={() => {
                      onStartWorkout(unfinishedSession.routineId);
                    }}
                    className={cn("flex-1 sm:flex-initial", CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
                  >
                    Resume Session
                  </Button>
                </div>
              }
            />
          </motion.div>
        )}

        {/* Today's Workout (Single consolidated section heading) */}
        <DashboardTodayProtocolSection
          hasRoutines={hasRoutines}
          hasActiveProgram={hasActiveProgram}
          activeProgram={activeProgram}
          todayDayState={todayDayState}
          todayRoutine={todayRoutine}
          nextUpcomingSession={nextUpcomingSession}
          isTodayCompleted={isTodayCompleted}
          todayCompletedSummary={todayCompletedSummary}
          previousProtocolSummary={previousProtocolSummary}
          unitSystem={unitSystem}
          unitLabel={unitLabel}
          onStartWorkout={onStartWorkout}
          onNavigateToHistory={onNavigateToHistory}
          onNavigateToManage={onNavigateToManage}
          onPrewarmSession={onPrewarmSession}
          resetToCycleDay1={resetToCycleDay1}
          resetDefaultProgramsAndRoutines={resetDefaultProgramsAndRoutines}
        />
      </Stack>

      <DashboardVolumeAndMilestones
        recentMilestones={recentMilestones}
        unitSystem={unitSystem}
        unitLabel={unitLabel}
        onNavigateToHistory={onNavigateToHistory}
      />

      <DashboardBodyWeightSection
        weightSummary={weightSummary}
        unitSystem={unitSystem}
        unitLabel={unitLabel}
      />

      <DashboardRoutineLibrarySection
        routines={routines}
        onStartWorkout={onStartWorkout}
      />

      {/* Calendar Section */}
      <Calendar onNavigateToHistory={onNavigateToHistory} onStartWorkout={onStartWorkout} />
    </Stack>
  );
};
