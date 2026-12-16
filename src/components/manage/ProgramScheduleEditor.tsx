import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, ChevronRight, Moon, Repeat, RotateCcw, Save } from 'lucide-react';
import {
  ProgramSchedule,
  RotationProgressionMode,
  Routine,
  ScheduleSlot,
  ScheduleSlotKind,
  TrainingProgram,
  WeekdayIndex,
  WeeklyScheduleSlot,
} from '../../types/fitness';
import { dk } from '../../utils/fitnessCalculations';
import { validateProgramSchedule, WEEKDAY_NAMES } from '../../utils/programSchedule';
import {
  Banner,
  Badge,
  Button,
  Card,
  DropdownSelect,
  DropdownSelectOption,
  Grid,
  Input,
  SectionHeader,
  SegmentedControl,
  Stack,
  WorkoutColorIndicator,
  showToast,
  BORDER,
  CONTROL_HEIGHT,
  RADIUS,
  SURFACE,
  TYPOGRAPHY,
} from '../ui';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';

const WEEKLY_DISPLAY_ORDER: readonly WeekdayIndex[] = [1, 2, 3, 4, 5, 6, 0];

const ROTATION_SLOT_KIND_OPTIONS: DropdownSelectOption<ScheduleSlotKind>[] = [
  { value: 'routine', label: 'Routine Workout' },
  { value: 'rest', label: 'Rest Day' },
  { value: 'recovery', label: 'Recovery Day' },
];

const WEEKLY_SLOT_KIND_OPTIONS: DropdownSelectOption<ScheduleSlotKind | 'unassigned'>[] = [
  { value: 'routine', label: 'Routine Workout' },
  { value: 'rest', label: 'Rest Day' },
  { value: 'recovery', label: 'Recovery Day' },
  { value: 'unassigned', label: 'Unscheduled' },
];

export interface ProgramScheduleEditorProps {
  program: TrainingProgram;
  routines: Routine[];
  onSaveSchedule: (
    programId: string,
    schedule: ProgramSchedule
  ) => Promise<{ success: boolean; warnings?: string[]; error?: string }>;
  onSelectRoutine: (routineId: string) => void;
}

function normalizeScheduleForMode(
  current: ProgramSchedule,
  targetMode: 'rotation' | 'weekly',
  fallbackLength: number = 7
): ProgramSchedule {
  if (current.mode === targetMode) return current;
  if (current.mode === 'weekly' && targetMode === 'rotation') {
    const routineRefs = current.days
      .filter((d) => d.kind === 'routine' && d.routineId)
      .map((d) => d.routineId!);
    const cycleLength = Math.max(1, Math.min(28, fallbackLength || routineRefs.length || 7));
    const slots: ScheduleSlot[] = Array.from({ length: cycleLength }, (_, idx) => {
      const assigned = routineRefs[idx];
      return assigned
        ? { position: idx + 1, kind: 'routine', routineId: assigned }
        : { position: idx + 1, kind: 'rest' };
    });
    return {
      mode: 'rotation',
      anchorDate: dk(new Date()),
      cycleLength,
      slots,
      progressionMode: 'carry_forward',
    };
  }

  if (current.mode === 'rotation' && targetMode === 'weekly') {
    const slotRoutines = current.slots.map((s) => s);
    const days: WeeklyScheduleSlot[] = ([0, 1, 2, 3, 4, 5, 6] as WeekdayIndex[]).map((wd) => {
      const sample = slotRoutines[wd === 0 ? 6 : wd - 1];
      if (!sample) {
        return { weekday: wd, kind: 'unassigned' };
      }
      return {
        weekday: wd,
        kind: sample.kind,
        ...(sample.routineId ? { routineId: sample.routineId } : {}),
        ...(sample.label ? { label: sample.label } : {}),
        ...(sample.note ? { note: sample.note } : {}),
      };
    });
    return { mode: 'weekly', days };
  }

  return current;
}

export const ProgramScheduleEditor: React.FC<ProgramScheduleEditorProps> = ({
  program,
  routines,
  onSaveSchedule,
  onSelectRoutine,
}) => {
  const [draftSchedule, setDraftSchedule] = useState<ProgramSchedule>(program.schedule);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const isDirty = useMemo(
    () => JSON.stringify(draftSchedule) !== JSON.stringify(program.schedule),
    [draftSchedule, program.schedule]
  );

  useEffect(() => {
    setDraftSchedule(program.schedule);
    setSaveError(null);
  }, [program.id, program.schedule]);

  const routineMap = useMemo(() => new Map(routines.map((r) => [r.id, r])), [routines]);
  const activeRoutines = useMemo(
    () => routines.filter((r) => r.status !== 'archived'),
    [routines]
  );

  const buildRoutineOptions = (currentRoutineId?: string | null): DropdownSelectOption<string>[] => {
    const opts: DropdownSelectOption<string>[] = [
      { value: '', label: 'Select a routine...' },
      ...activeRoutines.map((r) => ({
        value: r.id,
        label: r.name,
        description: `${r.type.toUpperCase()} · ${r.exerciseAssignments.length} exercises`,
      })),
    ];

    if (currentRoutineId && !activeRoutines.some((r) => r.id === currentRoutineId)) {
      const existing = routineMap.get(currentRoutineId);
      opts.push({
        value: currentRoutineId,
        label: existing ? `${existing.name} (Archived)` : `Missing routine (${currentRoutineId})`,
      });
    }
    return opts;
  };

  const validation = useMemo(
    () => validateProgramSchedule({ ...program, schedule: draftSchedule }, routineMap),
    [program, draftSchedule, routineMap]
  );

  const handleModeSwitch = (mode: 'rotation' | 'weekly') => {
    haptics.selection();
    setSaveError(null);
    setDraftSchedule((prev) => normalizeScheduleForMode(prev, mode));
  };

  const handleRotationLengthChange = (rawLen: number) => {
    const cycleLength = Math.max(1, Math.min(28, Math.round(rawLen || 1)));
    setDraftSchedule((prev) => {
      if (prev.mode !== 'rotation') return prev;
      const byPos = new Map<number, ScheduleSlot>(
        prev.slots.map((s): [number, ScheduleSlot] => [s.position, s])
      );
      const slots: ScheduleSlot[] = Array.from({ length: cycleLength }, (_, idx) => {
        const pos = idx + 1;
        return byPos.get(pos) ?? { position: pos, kind: 'rest' };
      });
      return { ...prev, cycleLength, slots };
    });
  };

  const updateRotationSlot = (position: number, patch: Partial<ScheduleSlot>) => {
    setDraftSchedule((prev) => {
      if (prev.mode !== 'rotation') return prev;
      return {
        ...prev,
        slots: prev.slots.map((s) => (s.position === position ? { ...s, ...patch } : s)),
      };
    });
  };

  const updateWeeklySlot = (weekday: WeekdayIndex, patch: Partial<WeeklyScheduleSlot>) => {
    setDraftSchedule((prev) => {
      if (prev.mode !== 'weekly') return prev;
      const existing = new Map<WeekdayIndex, WeeklyScheduleSlot>(
        prev.days.map((d): [WeekdayIndex, WeeklyScheduleSlot] => [d.weekday, d])
      );
      const current = existing.get(weekday) ?? { weekday, kind: 'unassigned' as const };
      existing.set(weekday, { ...current, ...patch, weekday });
      const orderedDays = ([0, 1, 2, 3, 4, 5, 6] as WeekdayIndex[]).map(
        (wd) => existing.get(wd) ?? { weekday: wd, kind: 'unassigned' as const }
      );
      return { mode: 'weekly', days: orderedDays };
    });
  };

  const handleSave = async () => {
    if (isSaving) return;
    setSaveError(null);
    setIsSaving(true);
    try {
      const res = await onSaveSchedule(program.id, draftSchedule);
      if (!res.success) {
        haptics.warning();
        setSaveError(res.error || 'Schedule validation failed.');
        return;
      }
      haptics.success();
      showToast({ message: `Saved schedule for "${program.name}"`, tone: 'success' });
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <Stack spacing="lg">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <SectionHeader
          size="subsection"
          title={`${program.name} — Schedule`}
          description="Configure rotation or weekday structure. Tap an assigned routine to edit its exercises."
        />

        {isDirty && (
          <div className="flex items-center gap-2 shrink-0">
            <Badge label="Unsaved Changes" color="amber" variant="subtle" size="sm" />
          </div>
        )}
      </div>

      {/* Mode Switcher */}
      <Card variant="standard" padding="standard" className="space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-0.5">
            <span className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400 block')}>Schedule Mode</span>
            <p className={TYPOGRAPHY.bodySecondary}>
              Rotation repeats every N days from an anchor date; Weekly binds specific days of the week.
            </p>
          </div>

          <SegmentedControl<'rotation' | 'weekly'>
            value={draftSchedule.mode}
            onChange={(val) => handleModeSwitch(val)}
            accent="orange"
            options={[
              { value: 'rotation', label: 'Rotation', icon: <Repeat size={13} /> },
              { value: 'weekly', label: 'Weekly', icon: <Calendar size={13} /> },
            ]}
          />
        </div>

        {draftSchedule.mode === 'rotation' && (
          <Grid cols={1} colsMd={3} gap="sm" className={cn('pt-3 border-t', BORDER.subtle)}>
            <Input
              label="Cycle Length (1–28 Days)"
              type="number"
              min={1}
              max={28}
              value={draftSchedule.cycleLength}
              onChange={(e) => handleRotationLengthChange(parseInt(e.target.value, 10) || 1)}
            />

            <div className="space-y-1">
              <Input
                label="Anchor Date (Day 1)"
                type="date"
                value={draftSchedule.anchorDate}
                onChange={(e) =>
                  setDraftSchedule((prev) =>
                    prev.mode === 'rotation' ? { ...prev, anchorDate: e.target.value } : prev
                  )
                }
              />
              <Button
                variant="ghost"
                size="sm"
                icon={<RotateCcw size={12} />}
                onClick={() =>
                  setDraftSchedule((prev) =>
                    prev.mode === 'rotation' ? { ...prev, anchorDate: dk(new Date()) } : prev
                  )
                }
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 text-zinc-400')}
              >
                Reset Anchor to Today
              </Button>
            </div>

            <div className="space-y-1.5">
              <label className={cn(TYPOGRAPHY.label, 'block')}>Progression Rule</label>
              <SegmentedControl<RotationProgressionMode>
                value={draftSchedule.progressionMode ?? 'carry_forward'}
                onChange={(val) =>
                  setDraftSchedule((prev) =>
                    prev.mode === 'rotation' ? { ...prev, progressionMode: val } : prev
                  )
                }
                accent="zinc"
                size="sm"
                options={[
                  { value: 'carry_forward', label: 'Carry Forward' },
                  { value: 'strict_calendar', label: 'Fixed Calendar' },
                ]}
              />
            </div>
          </Grid>
        )}
      </Card>

      {/* Validation Warnings */}
      {(!validation.valid || saveError) && (
        <Banner
          variant={saveError ? 'destructive' : 'warning'}
          size="compact"
          title={saveError ? 'Unable to save schedule' : 'Schedule validation warnings'}
          description={saveError || validation.warnings.join(' · ')}
        />
      )}

      {/* Slots / Days List */}
      {draftSchedule.mode === 'rotation' ? (
        <div className="space-y-3" data-testid="cycle-list">
          {draftSchedule.slots.map((slot) => {
            const routine = slot.routineId ? routineMap.get(slot.routineId) : undefined;
            const isRest = slot.kind === 'rest' || slot.kind === 'recovery' || routine?.type === 'rest';
            const canOpenRoutine = slot.kind === 'routine' && Boolean(routine);

            return (
              <Card
                key={`slot-${slot.position}`}
                variant="standard"
                surface="base"
                padding="standard"
                data-testid={`cycle-slot-${slot.position}`}
                data-cycle-day={slot.position}
                className="space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={cn(
                        'flex flex-col items-center justify-center w-12 h-12 shrink-0 border',
                        RADIUS.button,
                        SURFACE.recessed,
                        BORDER.standard
                      )}
                    >
                      <span className={cn(TYPOGRAPHY.micro, 'text-zinc-400')}>DAY</span>
                      <span className="font-display text-lg font-bold text-white leading-none">
                        {slot.position}
                      </span>
                    </div>

                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2 flex-wrap">
                        {routine && !isRest && <WorkoutColorIndicator type={routine.type} size="sm" />}
                        <span className="font-bold text-white text-sm break-words">
                          {slot.kind === 'routine'
                            ? routine?.name || 'Unassigned Training Day'
                            : slot.label || (slot.kind === 'recovery' ? 'Recovery Day' : 'Rest Day')}
                        </span>
                        {isRest && (
                          <Badge
                            label={slot.kind === 'recovery' ? 'Recovery' : 'Rest'}
                            color="zinc"
                            variant="subtle"
                            size="sm"
                            icon={<Moon size={10} />}
                          />
                        )}
                      </div>
                      <div className={cn(TYPOGRAPHY.micro, 'text-zinc-400')}>
                        {slot.kind === 'routine' && routine
                          ? `${routine.exerciseAssignments.length} exercises`
                          : slot.note || 'No scheduled workouts'}
                      </div>
                    </div>
                  </div>

                  {canOpenRoutine && routine && (
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<ChevronRight size={14} />}
                      iconPosition="right"
                      onClick={() => {
                        haptics.selection();
                        onSelectRoutine(routine.id);
                      }}
                      className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 self-start sm:self-center shrink-0')}
                    >
                      Open Routine
                    </Button>
                  )}
                </div>

                <Grid cols={1} colsMd={slot.kind === 'routine' ? 3 : 2} gap="sm">
                  <DropdownSelect<ScheduleSlotKind>
                    ariaLabel={`Day ${slot.position} type`}
                    value={slot.kind}
                    options={ROTATION_SLOT_KIND_OPTIONS}
                    onChange={(kind) =>
                      updateRotationSlot(slot.position, {
                        kind,
                        routineId: kind === 'routine' ? slot.routineId ?? '' : null,
                      })
                    }
                  />

                  {slot.kind === 'routine' && (
                    <DropdownSelect<string>
                      ariaLabel={`Day ${slot.position} routine`}
                      value={slot.routineId ?? ''}
                      options={buildRoutineOptions(slot.routineId)}
                      onChange={(routineId) =>
                        updateRotationSlot(slot.position, { routineId: routineId || null })
                      }
                    />
                  )}

                  <Input
                    size="sm"
                    placeholder="Optional label or note..."
                    value={slot.label ?? ''}
                    onChange={(e) =>
                      updateRotationSlot(slot.position, { label: e.target.value || undefined })
                    }
                    aria-label={`Day ${slot.position} label`}
                    className={cn(CONTROL_HEIGHT.touchTarget, 'h-11 md:min-h-[40px] md:min-w-0 md:h-10')}
                  />
                </Grid>
              </Card>
            );
          })}
        </div>
      ) : (
        <div className="space-y-3" data-testid="weekly-schedule-list">
          {WEEKLY_DISPLAY_ORDER.map((wd) => {
            const slot = draftSchedule.days.find((d) => d.weekday === wd) ?? {
              weekday: wd,
              kind: 'unassigned' as const,
            };
            const routine = slot.routineId ? routineMap.get(slot.routineId) : undefined;
            const canOpenRoutine = slot.kind === 'routine' && Boolean(routine);

            return (
              <Card
                key={`weekday-${wd}`}
                variant="standard"
                surface="base"
                padding="standard"
                data-testid={`weekly-slot-${wd}`}
                className="space-y-3"
              >
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div className="flex items-center gap-3 min-w-0">
                    {routine && slot.kind === 'routine' && (
                      <WorkoutColorIndicator type={routine.type} size="sm" />
                    )}
                    <div className="min-w-0">
                      <div className="font-bold text-white text-sm">{WEEKDAY_NAMES[wd]}</div>
                      <div className={cn(TYPOGRAPHY.micro, 'text-zinc-400')}>
                        {slot.kind === 'routine'
                          ? routine
                            ? `${routine.name} · ${routine.exerciseAssignments.length} exercises`
                            : 'Select a routine'
                          : slot.kind === 'rest'
                            ? 'Rest Day'
                            : slot.kind === 'recovery'
                              ? 'Recovery Day'
                              : 'Unscheduled'}
                      </div>
                    </div>
                  </div>

                  {canOpenRoutine && routine && (
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<ChevronRight size={14} />}
                      iconPosition="right"
                      onClick={() => {
                        haptics.selection();
                        onSelectRoutine(routine.id);
                      }}
                      className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 shrink-0')}
                    >
                      Open Routine
                    </Button>
                  )}
                </div>

                <Grid cols={1} colsMd={slot.kind === 'routine' ? 3 : 2} gap="sm">
                  <DropdownSelect<ScheduleSlotKind | 'unassigned'>
                    ariaLabel={`${WEEKDAY_NAMES[wd]} schedule type`}
                    value={slot.kind}
                    options={WEEKLY_SLOT_KIND_OPTIONS}
                    onChange={(kind) =>
                      updateWeeklySlot(wd, {
                        kind,
                        routineId: kind === 'routine' ? slot.routineId ?? '' : null,
                      })
                    }
                  />

                  {slot.kind === 'routine' && (
                    <DropdownSelect<string>
                      ariaLabel={`${WEEKDAY_NAMES[wd]} routine`}
                      value={slot.routineId ?? ''}
                      options={buildRoutineOptions(slot.routineId)}
                      onChange={(routineId) =>
                        updateWeeklySlot(wd, { routineId: routineId || null })
                      }
                    />
                  )}

                  <Input
                    size="sm"
                    placeholder="Optional note..."
                    value={slot.label ?? ''}
                    onChange={(e) =>
                      updateWeeklySlot(wd, { label: e.target.value || undefined })
                    }
                    aria-label={`${WEEKDAY_NAMES[wd]} note`}
                    className={cn(CONTROL_HEIGHT.touchTarget, 'h-11 md:min-h-[40px] md:min-w-0 md:h-10')}
                  />
                </Grid>
              </Card>
            );
          })}
        </div>
      )}

      {/* Save / Discard Footer */}
      {isDirty && (
        <Card variant="featured" padding="compact" className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <span className={cn(TYPOGRAPHY.caption, 'text-zinc-200')}>
            You have unsaved schedule changes for <strong>{program.name}</strong>.
          </span>
          <div className="flex items-center gap-2 justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setDraftSchedule(program.schedule);
                setSaveError(null);
              }}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Discard
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={isSaving}
              disabled={!validation.valid}
              icon={<Save size={13} />}
              onClick={handleSave}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Save Schedule
            </Button>
          </div>
        </Card>
      )}
    </Stack>
  );
};
