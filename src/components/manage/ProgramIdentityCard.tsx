import React, { useMemo } from 'react';
import { ArrowRight, Calendar, Layers, Repeat } from 'lucide-react';
import { Routine, TrainingProgram } from '../../types/fitness';
import { WEEKDAY_SHORT_NAMES } from '../../utils/programSchedule';
import { Card, Button, Badge, EmptyState, TYPOGRAPHY, CONTROL_HEIGHT } from '../ui';
import { cn } from '../../lib/utils';

export interface ProgramIdentityCardProps {
  activeProgram: TrainingProgram | null;
  routines: Routine[];
  onEditProgram: () => void;
}

export const ProgramIdentityCard: React.FC<ProgramIdentityCardProps> = ({
  activeProgram,
  routines,
  onEditProgram,
}) => {
  const activeRoutineCount = useMemo(
    () => routines.filter((r) => r.status !== 'archived').length,
    [routines]
  );

  const summary = useMemo(() => {
    if (!activeProgram) return null;

    if (activeProgram.schedule.mode === 'rotation') {
      const slots = activeProgram.schedule.slots || [];
      const trainingSlots = slots.filter((s) => s.kind === 'routine' && s.routineId).length;
      const restSlots = slots.length - trainingSlots;
      const modeLabel = `${activeProgram.schedule.cycleLength}-Day Rotation`;
      const progressionLabel =
        activeProgram.schedule.progressionMode === 'strict_calendar'
          ? 'Fixed Calendar'
          : 'Carry Forward';
      return {
        modeBadge: modeLabel,
        subLabel: progressionLabel,
        composition: `${trainingSlots} ${trainingSlots === 1 ? 'training day' : 'training days'} · ${restSlots} rest`,
      };
    }

    const days = activeProgram.schedule.days || [];
    const trainingDays = days.filter((d) => d.kind === 'routine' && d.routineId);
    const restDays = days.filter((d) => d.kind === 'rest' || d.kind === 'recovery').length;
    const activeWeekdays = trainingDays
      .map((d) => WEEKDAY_SHORT_NAMES[d.weekday])
      .join(', ');
    return {
      modeBadge: 'Weekly Schedule',
      subLabel: activeWeekdays || 'No active weekdays',
      composition: `${trainingDays.length} ${trainingDays.length === 1 ? 'training day' : 'training days'} · ${restDays} rest`,
    };
  }, [activeProgram]);

  if (!activeProgram || !summary) {
    return (
      <EmptyState
        icon={Layers}
        title="No Active Program"
        description={`No active schedule selected (${activeRoutineCount} ${activeRoutineCount === 1 ? 'routine' : 'routines'} in library). Choose or create a training program to schedule upcoming workouts.`}
        action={{
          label: 'Edit Program',
          onClick: onEditProgram,
        }}
      />
    );
  }

  return (
    <Card variant="standard" padding="section">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-2 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className={cn(TYPOGRAPHY.eyebrow, 'text-orange-500')}>
              Active Program
            </span>
            <Badge
              label={summary.modeBadge}
              color="orange"
              variant="subtle"
              size="sm"
              dot={false}
              icon={
                activeProgram.schedule.mode === 'rotation' ? (
                  <Repeat size={11} />
                ) : (
                  <Calendar size={11} />
                )
              }
            />
          </div>

          <h2 className={cn(TYPOGRAPHY.titleSection, 'text-white break-words')}>
            {activeProgram.name}
          </h2>

          {activeProgram.description && (
            <p className={cn(TYPOGRAPHY.bodySecondary, 'break-words')}>
              {activeProgram.description}
            </p>
          )}

          <p className={cn(TYPOGRAPHY.body, 'text-zinc-400 text-sm tabular-nums')}>
            <strong className="text-zinc-200">{summary.composition}</strong> ·{' '}
            <strong className="text-zinc-200">
              {activeRoutineCount} {activeRoutineCount === 1 ? 'routine' : 'routines'}
            </strong>{' '}
            · {summary.subLabel}
          </p>
        </div>

        <Button
          variant="primary"
          size="md"
          onClick={onEditProgram}
          icon={<ArrowRight size={15} />}
          iconPosition="right"
          className={cn('w-full md:w-auto shrink-0', CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:h-10 sm:min-w-0')}
        >
          Edit Program
        </Button>
      </div>
    </Card>
  );
};
