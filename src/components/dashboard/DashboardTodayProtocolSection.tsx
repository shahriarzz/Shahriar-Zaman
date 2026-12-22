import React from 'react';
import { Calendar as CalendarIcon, Repeat, Dumbbell, Compass } from 'lucide-react';
import { formatDateStr } from '../../utils/dashboardSelectors';
import { formatCompactTonnage } from '../../utils/unitConversion';
import { WEEKDAY_NAMES } from '../../utils/programSchedule';
import { haptics } from '../../utils/haptics';
import { useDashboardData } from '../../hooks/useDashboardData';
import { HistoryNavigationTarget } from '../../types/tabViewState';
import {
  Section,
  Badge,
  EmptyState,
  Button,
  Stack,
  RADIUS,
  SURFACE,
  BORDER,
  TYPOGRAPHY,
} from '../ui';
import { cn } from '../../lib/utils';

type DashboardData = ReturnType<typeof useDashboardData>;

interface DashboardTodayProtocolSectionProps {
  hasRoutines: DashboardData['hasRoutines'];
  hasActiveProgram: DashboardData['hasActiveProgram'];
  activeProgram: DashboardData['activeProgram'];
  todayDayState: DashboardData['todayDayState'];
  todayRoutine: DashboardData['todayRoutine'];
  nextUpcomingSession: DashboardData['nextUpcomingSession'];
  isTodayCompleted: DashboardData['isTodayCompleted'];
  todayCompletedSummary: DashboardData['todayCompletedSummary'];
  previousProtocolSummary: DashboardData['previousProtocolSummary'];
  unitSystem: DashboardData['unitSystem'];
  unitLabel: string;
  onStartWorkout: (id: string) => void;
  onNavigateToHistory: (target?: string | HistoryNavigationTarget) => void;
  onNavigateToManage?: () => void;
  onPrewarmSession?: () => void;
  resetToCycleDay1: DashboardData['resetToCycleDay1'];
  resetDefaultProgramsAndRoutines: DashboardData['resetDefaultProgramsAndRoutines'];
}

export const DashboardTodayProtocolSection: React.FC<DashboardTodayProtocolSectionProps> = ({
  hasRoutines,
  hasActiveProgram,
  activeProgram,
  todayDayState,
  todayRoutine,
  nextUpcomingSession,
  isTodayCompleted,
  todayCompletedSummary,
  previousProtocolSummary,
  unitSystem,
  unitLabel,
  onStartWorkout,
  onNavigateToHistory,
  onNavigateToManage,
  onPrewarmSession,
  resetToCycleDay1,
  resetDefaultProgramsAndRoutines,
}) => {
  const activeRoutine = todayRoutine;
  const isTodayRest = Boolean(todayDayState?.isScheduledRest || activeRoutine?.type === 'rest');

  const slotBadgeText = (() => {
    if (!activeProgram) return '';
    if (activeProgram.schedule.mode === 'rotation') {
      const pos = todayDayState?.schedulePosition;
      return pos != null ? `DAY ${pos} / ${activeProgram.schedule.cycleLength}` : `${activeProgram.schedule.cycleLength}-DAY ROTATION`;
    }
    if (todayDayState) {
      return `${WEEKDAY_NAMES[todayDayState.weekday].toUpperCase()} · WEEKLY`;
    }
    return 'WEEKLY';
  })();

  const nextScheduledLabel = nextUpcomingSession?.routine
    ? `${nextUpcomingSession.schedulePosition != null ? `Day ${nextUpcomingSession.schedulePosition} · ` : `${WEEKDAY_NAMES[nextUpcomingSession.weekday]} · `}${nextUpcomingSession.routine.name}`
    : null;

  return (
    <Section
      title="Today's Protocol"
      variant="standard"
      padding="section"
    >
      {!hasRoutines ? (
        <EmptyState
          icon={Dumbbell}
          title="Routines Library Is Empty"
          description="Reload default programs and routines to populate your training engine."
          action={{
            label: 'Reload Engine',
            onClick: () => {
              resetDefaultProgramsAndRoutines();
            }
          }}
        />
      ) : !hasActiveProgram ? (
        <EmptyState
          icon={Compass}
          title="No Active Program"
          description="Activate or create a training program in Manage to see today's scheduled routine, or start any routine directly from the Routine Library below."
          action={onNavigateToManage ? {
            label: 'Open Training Setup',
            onClick: () => {
              haptics.selection();
              onNavigateToManage();
            }
          } : undefined}
        />
      ) : activeRoutine || isTodayRest ? (
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <Stack spacing="xs">
            <div className="flex flex-wrap items-center gap-2">
              {slotBadgeText && (
                <span className={cn(TYPOGRAPHY.badgeMd, "font-mono font-bold text-xs tracking-wider px-2 py-0.5 border", RADIUS.badge, SURFACE.recessed, BORDER.subtle, "text-zinc-300 tabular-nums")}>
                  {slotBadgeText}
                </span>
              )}
              {!isTodayRest && (
                <Badge
                  label={isTodayCompleted ? 'COMPLETED TODAY' : 'TRAINING DAY'}
                  color={isTodayCompleted ? 'emerald' : 'orange'}
                  variant="subtle"
                  size="md"
                />
              )}
              {activeProgram && (
                <Badge
                  label={activeProgram.name}
                  color={activeRoutine?.type ?? 'rest'}
                  variant="subtle"
                />
              )}
            </div>
            <h3 className={cn(TYPOGRAPHY.titleSubsection, "text-lg md:text-xl text-white")}>
              {activeRoutine?.name || todayDayState?.label || 'Rest & Recovery'}
            </h3>
            {isTodayCompleted && todayCompletedSummary ? (
              <div className="flex flex-col gap-1">
                <div className="flex items-center gap-3 text-xs font-mono text-zinc-300 tabular-nums">
                  <span>{todayCompletedSummary.setsCount} {todayCompletedSummary.setsCount === 1 ? 'set' : 'sets'}</span>
                  <span className="text-zinc-600" aria-hidden="true">·</span>
                  <span>{todayCompletedSummary.durationMinutes} min</span>
                  <span className="text-zinc-600" aria-hidden="true">·</span>
                  <span>{formatCompactTonnage(todayCompletedSummary.totalVolume, unitSystem)} {unitLabel}</span>
                </div>
                {nextScheduledLabel && (
                  <span className={cn(TYPOGRAPHY.caption, "text-zinc-400 font-mono")}>
                    Next Scheduled: {nextScheduledLabel}
                  </span>
                )}
              </div>
            ) : isTodayRest ? (
              <div className="flex flex-col gap-1">
                <p className={cn(TYPOGRAPHY.metadata, "text-zinc-400 normal-case")}>
                  {todayDayState?.note || 'Scheduled recovery'}
                </p>
                {nextScheduledLabel && (
                  <span className={cn(TYPOGRAPHY.caption, "text-zinc-400 font-mono")}>
                    Next Scheduled: {nextScheduledLabel}
                  </span>
                )}
              </div>
            ) : activeRoutine ? (
              <div className="flex flex-col gap-1">
                <p className={cn(TYPOGRAPHY.metadata, "text-zinc-400 normal-case tabular-nums")}>
                  {activeRoutine.exerciseAssignments.length} {activeRoutine.exerciseAssignments.length === 1 ? 'Exercise' : 'Exercises'}
                </p>
                {previousProtocolSummary ? (
                  <div
                    data-testid="previous-protocol-summary"
                    className={cn(TYPOGRAPHY.caption, "text-zinc-300 font-mono tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5")}
                  >
                    <span className="text-zinc-400">Previous ({formatDateStr(previousProtocolSummary.date)}):</span>
                    <span>{previousProtocolSummary.setsCount} {previousProtocolSummary.setsCount === 1 ? 'set' : 'sets'}</span>
                    <span className="text-zinc-600" aria-hidden="true">·</span>
                    <span>{formatCompactTonnage(previousProtocolSummary.totalVolume, unitSystem)} {unitLabel}</span>
                    {previousProtocolSummary.durationMinutes > 0 && (
                      <>
                        <span className="text-zinc-600" aria-hidden="true">·</span>
                        <span>{previousProtocolSummary.durationMinutes} min</span>
                      </>
                    )}
                  </div>
                ) : (
                  <p data-testid="previous-protocol-empty" className={cn(TYPOGRAPHY.caption, "text-zinc-400 font-mono")}>
                    No previous completed session
                  </p>
                )}
              </div>
            ) : null}
          </Stack>

          {isTodayCompleted ? (
            <Button
              variant="secondary"
              size="lg"
              onClick={() => {
                onNavigateToHistory({
                  date: todayCompletedSummary?.date,
                  logId: todayCompletedSummary?.logId
                });
              }}
              className="w-full md:w-auto"
            >
              Review Session
            </Button>
          ) : (
            <Button
              variant={isTodayRest ? 'secondary' : 'primary'}
              size="lg"
              disabled={isTodayRest || !activeRoutine}
              onPointerDown={() => onPrewarmSession?.()}
              onMouseEnter={() => onPrewarmSession?.()}
              onClick={() => {
                if (!isTodayRest && activeRoutine) {
                  onStartWorkout(activeRoutine.id);
                }
              }}
              className="w-full md:w-auto"
            >
              {isTodayRest ? 'Rest Day' : 'Start Session'}
            </Button>
          )}
        </div>
      ) : todayDayState?.kind === 'unassigned' ? (
        <EmptyState
          icon={CalendarIcon}
          title="Unassigned Day"
          description={`No routine or rest day is assigned to ${WEEKDAY_NAMES[todayDayState.weekday]} in ${activeProgram?.name ?? 'this program'}. Start any routine below or update your schedule in Manage.`}
          action={onNavigateToManage ? {
            label: 'Edit Schedule',
            onClick: () => {
              haptics.selection();
              onNavigateToManage();
            }
          } : undefined}
        />
      ) : (
        <EmptyState
          icon={Repeat}
          title="Schedule Out of Sync"
          description={
            todayDayState?.archivedRoutineReference || todayDayState?.missingRoutineReference
              ? 'The routine assigned to today is missing or archived. Update your schedule in Manage or reset rotation.'
              : `No routine is currently mapped for ${slotBadgeText || 'today'}.`
          }
          action={
            activeProgram?.schedule.mode === 'rotation'
              ? {
                  label: 'Reset to Cycle Day 1',
                  onClick: () => resetToCycleDay1()
                }
              : onNavigateToManage
                ? {
                    label: 'Open Training Setup',
                    onClick: () => onNavigateToManage()
                  }
                : undefined
          }
        />
      )}
    </Section>
  );
};
