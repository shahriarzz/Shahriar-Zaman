import React, { useMemo, useState } from 'react';
import { Plus, Copy, Archive, RotateCcw, Check, Calendar, Edit3, PowerOff } from 'lucide-react';
import { ProgramSchedule, Routine, TrainingProgram, WeekdayIndex } from '../../types/fitness';
import { CreateProgramInput } from '../../hooks/useFitnessWorkouts';
import { dk } from '../../utils/fitnessCalculations';
import { WEEKDAY_SHORT_NAMES } from '../../utils/programSchedule';
import { useConfirm } from '../../context/ConfirmContext';
import {
  Card,
  Button,
  Input,
  Textarea,
  Badge,
  Checkbox,
  SegmentedControl,
  Stack,
  Grid,
  EmptyState,
  showToast,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  CONTROL_HEIGHT,
  TRANSITION,
} from '../ui';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';

export interface ProgramListProps {
  programs: TrainingProgram[];
  activeProgramId: string | null;
  selectedProgramId: string | null;
  routines: Routine[];
  onSelectProgramForSchedule: (programId: string) => void;
  onActivateProgram: (programId: string | null) => Promise<{ success: boolean; error?: string }>;
  onCreateProgram: (input: CreateProgramInput) => Promise<TrainingProgram>;
  onUpdateProgram: (program: TrainingProgram) => Promise<void>;
  onDuplicateProgram: (
    programId: string,
    options?: { duplicateRoutines?: boolean; newName?: string }
  ) => Promise<TrainingProgram | null>;
  onArchiveProgram: (programId: string) => Promise<void>;
  onRestoreProgram: (programId: string) => Promise<void>;
}

export const ProgramList: React.FC<ProgramListProps> = ({
  programs,
  activeProgramId,
  selectedProgramId,
  routines,
  onSelectProgramForSchedule,
  onActivateProgram,
  onCreateProgram,
  onUpdateProgram,
  onDuplicateProgram,
  onArchiveProgram,
  onRestoreProgram,
}) => {
  const { confirm } = useConfirm();
  const [showArchived, setShowArchived] = useState(false);

  // Create program form state
  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newMode, setNewMode] = useState<'weekly' | 'rotation'>('weekly');
  const [newCycleLength, setNewCycleLength] = useState<number>(8);
  const [activateOnCreate, setActivateOnCreate] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Inline rename / metadata draft per program
  const [editingMetaId, setEditingMetaId] = useState<string | null>(null);
  const [draftMetaName, setDraftMetaName] = useState('');
  const [draftMetaDesc, setDraftMetaDesc] = useState('');

  // Inline duplicate dialog state
  const [duplicatingProgramId, setDuplicatingProgramId] = useState<string | null>(null);
  const [duplicateName, setDuplicateName] = useState('');
  const [duplicateWithRoutines, setDuplicateWithRoutines] = useState(false);

  const activePrograms = useMemo(
    () => programs.filter((p) => p.status !== 'archived'),
    [programs]
  );
  const archivedPrograms = useMemo(
    () => programs.filter((p) => p.status === 'archived'),
    [programs]
  );

  const displayedPrograms = showArchived ? programs : activePrograms;
  const routineNameMap = useMemo(() => new Map(routines.map((r) => [r.id, r])), [routines]);

  const summarizeProgram = (p: TrainingProgram): string => {
    if (p.schedule.mode === 'rotation') {
      const trainingCount = p.schedule.slots.filter((s) => s.kind === 'routine' && s.routineId).length;
      return `${p.schedule.cycleLength}-day rotation · ${trainingCount} training / ${p.schedule.slots.length - trainingCount} rest`;
    }
    const trainingDays = p.schedule.days.filter((d) => d.kind === 'routine' && d.routineId);
    const weekdaySummary = trainingDays.map((d) => WEEKDAY_SHORT_NAMES[d.weekday]).join(', ');
    return `Weekly · ${trainingDays.length} active days${weekdaySummary ? ` (${weekdaySummary})` : ''}`;
  };

  const countReferencedRoutines = (p: TrainingProgram): number => {
    const ids = new Set<string>(p.routineIds || []);
    if (p.schedule.mode === 'rotation') {
      p.schedule.slots.forEach((s) => s.routineId && ids.add(s.routineId));
    } else {
      p.schedule.days.forEach((d) => d.routineId && ids.add(d.routineId));
    }
    let validCount = 0;
    ids.forEach((id) => {
      if (routineNameMap.has(id)) validCount += 1;
    });
    return validCount;
  };

  const handleCreateSubmit = async () => {
    if (!newName.trim() || busyAction) return;
    setBusyAction('create');
    try {
      const safeLength = Math.max(1, Math.min(28, Math.round(newCycleLength || 7)));
      const schedule: ProgramSchedule =
        newMode === 'rotation'
          ? {
              mode: 'rotation',
              anchorDate: dk(new Date()),
              cycleLength: safeLength,
              slots: Array.from({ length: safeLength }, (_, idx) => ({
                position: idx + 1,
                kind: 'rest' as const,
              })),
              progressionMode: 'carry_forward',
            }
          : {
              mode: 'weekly',
              days: ([0, 1, 2, 3, 4, 5, 6] as WeekdayIndex[]).map((weekday) => ({
                weekday,
                kind: 'unassigned' as const,
              })),
            };

      const created = await onCreateProgram({
        name: newName.trim(),
        description: newDescription.trim() || undefined,
        schedule,
        activate: activateOnCreate,
      });

      haptics.success();
      showToast({ message: `Created program "${created.name}"`, tone: 'success' });
      setNewName('');
      setNewDescription('');
      setActivateOnCreate(false);
      setIsCreating(false);
      onSelectProgramForSchedule(created.id);
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveMeta = async (program: TrainingProgram) => {
    if (!draftMetaName.trim() || busyAction) return;
    setBusyAction(`meta-${program.id}`);
    try {
      await onUpdateProgram({
        ...program,
        name: draftMetaName.trim(),
        description: draftMetaDesc.trim() || undefined,
      });
      haptics.success();
      showToast({ message: `Updated "${draftMetaName.trim()}"`, tone: 'success' });
      setEditingMetaId(null);
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmDuplicate = async (program: TrainingProgram) => {
    if (busyAction) return;
    setBusyAction(`dup-${program.id}`);
    try {
      const copy = await onDuplicateProgram(program.id, {
        duplicateRoutines: duplicateWithRoutines,
        newName: duplicateName.trim() || `${program.name} (Copy)`,
      });
      if (copy) {
        haptics.success();
        showToast({
          message: duplicateWithRoutines
            ? `Duplicated "${copy.name}" with independent routine copies`
            : `Duplicated "${copy.name}" (sharing routine templates)`,
          tone: 'success',
        });
        setDuplicatingProgramId(null);
        onSelectProgramForSchedule(copy.id);
      }
    } finally {
      setBusyAction(null);
    }
  };

  const handleArchive = async (program: TrainingProgram) => {
    const isCurrentlyActive = activeProgramId === program.id;
    const proceed = await confirm({
      title: 'Archive Program',
      message: isCurrentlyActive
        ? `Archive "${program.name}"? Because it is currently active, your active schedule will become unset until you activate another program. Historical logs remain preserved.`
        : `Archive "${program.name}"? You can restore it anytime. Historical logs and shared routines remain preserved.`,
      isDanger: isCurrentlyActive,
    });
    if (!proceed) return;
    haptics.warning();
    await onArchiveProgram(program.id);
    showToast({ message: `Archived "${program.name}"`, tone: 'info' });
  };

  return (
    <Stack spacing="md">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className={cn(TYPOGRAPHY.titleSubsection, 'text-white')}>
            Training Programs ({activePrograms.length})
          </h3>
          <p className={cn(TYPOGRAPHY.bodySecondary, 'mt-0.5')}>
            Create multiple splits or switch which program drives Dashboard & Calendar.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {archivedPrograms.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              aria-pressed={showArchived}
              onClick={() => setShowArchived((v) => !v)}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              {showArchived ? 'Hide Archived' : `Archived (${archivedPrograms.length})`}
            </Button>
          )}
          {activeProgramId && (
            <Button
              variant="ghost"
              size="sm"
              icon={<PowerOff size={13} />}
              onClick={async () => {
                await onActivateProgram(null);
                showToast({ message: 'Cleared active program selection', tone: 'info' });
              }}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 text-zinc-400 hover:text-white')}
            >
              Deactivate
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} />}
            onClick={() => setIsCreating((v) => !v)}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
          >
            New Program
          </Button>
        </div>
      </div>

      {/* Create New Program Panel */}
      {isCreating && (
        <Card variant="standard" surface="recessed" accent="orange" padding="standard" className="space-y-4">
          <div className={cn('flex items-center justify-between border-b pb-2.5', BORDER.standard)}>
            <h4 className={cn(TYPOGRAPHY.label, 'text-white font-bold')}>Create Training Program</h4>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsCreating(false)}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Cancel
            </Button>
          </div>

          <Grid cols={1} colsMd={2} gap="sm">
            <Input
              label="Program Name"
              placeholder="e.g. 4-Day Upper / Lower"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              required
            />
            <div className="space-y-1.5">
              <label className={cn(TYPOGRAPHY.label, 'block')}>Schedule Type</label>
              <SegmentedControl<'weekly' | 'rotation'>
                value={newMode}
                onChange={(v) => setNewMode(v)}
                accent="orange"
                options={[
                  { value: 'weekly', label: 'Weekly (Mon–Sun)' },
                  { value: 'rotation', label: 'N-Day Rotation' },
                ]}
              />
            </div>
          </Grid>

          {newMode === 'rotation' && (
            <Input
              label="Rotation Length (Days)"
              type="number"
              min={1}
              max={28}
              value={newCycleLength}
              onChange={(e) => setNewCycleLength(parseInt(e.target.value, 10) || 1)}
            />
          )}

          <Textarea
            label="Description (Optional)"
            placeholder="Notes about split structure or mesocycle goal..."
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
            rows={2}
          />

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <Checkbox
              label="Activate this program immediately"
              checked={activateOnCreate}
              onChange={(e) => setActivateOnCreate(e.target.checked)}
            />

            <div className="flex items-center gap-2 justify-end">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setIsCreating(false)}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Cancel
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={busyAction === 'create'}
                disabled={!newName.trim()}
                onClick={handleCreateSubmit}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Create Program
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Program List */}
      {displayedPrograms.length === 0 ? (
        <EmptyState
          icon={Calendar}
          title="No Programs Configured"
          description="Create a training program to organize your weekly or rotation schedule."
          action={{
            label: '+ New Program',
            onClick: () => setIsCreating(true),
          }}
        />
      ) : (
        <div className="space-y-3" data-testid="program-list">
          {displayedPrograms.map((program) => {
            const isActive = activeProgramId === program.id;
            const isArchived = program.status === 'archived';
            const isSelectedForSchedule = selectedProgramId === program.id;
            const isEditingMeta = editingMetaId === program.id;
            const isDuplicatingThis = duplicatingProgramId === program.id;
            const refRoutineCount = countReferencedRoutines(program);

            return (
              <Card
                key={program.id}
                variant={isSelectedForSchedule ? 'selected' : 'standard'}
                surface="base"
                padding="standard"
                className={cn('space-y-3', isArchived && 'opacity-75')}
              >
                {isEditingMeta ? (
                  <div className="space-y-3">
                    <Input
                      label="Program Name"
                      value={draftMetaName}
                      onChange={(e) => setDraftMetaName(e.target.value)}
                    />
                    <Textarea
                      label="Description"
                      value={draftMetaDesc}
                      onChange={(e) => setDraftMetaDesc(e.target.value)}
                      rows={2}
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditingMetaId(null)}
                        className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busyAction === `meta-${program.id}`}
                        disabled={!draftMetaName.trim()}
                        onClick={() => handleSaveMeta(program)}
                        className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                      >
                        Save Details
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-white text-base break-words">
                          {program.name}
                        </span>
                        {isActive && (
                          <Badge label="ACTIVE" color="orange" variant="solid" size="sm" dot={false} />
                        )}
                        {isArchived && (
                          <Badge label="ARCHIVED" color="zinc" variant="subtle" size="sm" dot={false} />
                        )}
                        {isSelectedForSchedule && !isActive && (
                          <Badge label="EDITING SCHEDULE" color="zinc" variant="outline" size="sm" dot={false} />
                        )}
                      </div>

                      {program.description && (
                        <p className={cn(TYPOGRAPHY.bodySecondary, 'break-words')}>
                          {program.description}
                        </p>
                      )}

                      <div className={cn(TYPOGRAPHY.label, 'text-zinc-400 flex items-center gap-2 flex-wrap')}>
                        <span>{summarizeProgram(program)}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          {refRoutineCount} {refRoutineCount === 1 ? 'routine' : 'routines'}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap shrink-0">
                      {!isArchived && !isActive && (
                        <Button
                          variant="primary"
                          size="sm"
                          icon={<Check size={13} />}
                          onClick={async () => {
                            const res = await onActivateProgram(program.id);
                            if (res.success) {
                              haptics.success();
                              showToast({ message: `Activated "${program.name}"`, tone: 'success' });
                              onSelectProgramForSchedule(program.id);
                            } else if (res.error) {
                              showToast({ message: res.error, tone: 'error' });
                            }
                          }}
                          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                        >
                          Activate
                        </Button>
                      )}

                      <Button
                        variant={isSelectedForSchedule ? 'secondary' : 'outline'}
                        size="sm"
                        icon={<Calendar size={13} />}
                        onClick={() => onSelectProgramForSchedule(program.id)}
                        className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                      >
                        Schedule
                      </Button>

                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Edit3 size={13} />}
                        onClick={() => {
                          setEditingMetaId(program.id);
                          setDraftMetaName(program.name);
                          setDraftMetaDesc(program.description || '');
                        }}
                        className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                      >
                        Rename
                      </Button>

                      <Button
                        variant="ghost"
                        size="sm"
                        icon={<Copy size={13} />}
                        onClick={() => {
                          setDuplicatingProgramId(isDuplicatingThis ? null : program.id);
                          setDuplicateName(`${program.name} (Copy)`);
                          setDuplicateWithRoutines(false);
                        }}
                        className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                      >
                        Duplicate
                      </Button>

                      {isArchived ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          icon={<RotateCcw size={13} />}
                          onClick={async () => {
                            await onRestoreProgram(program.id);
                            showToast({ message: `Restored "${program.name}"`, tone: 'success' });
                          }}
                          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                        >
                          Restore
                        </Button>
                      ) : (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<Archive size={13} />}
                          onClick={() => handleArchive(program)}
                          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 text-zinc-400 hover:text-amber-400')}
                        >
                          Archive
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                {/* Inline Duplicate Prompt */}
                {isDuplicatingThis && (
                  <div className={cn('p-3 border space-y-3', SURFACE.recessed, BORDER.standard, RADIUS.button, TRANSITION.colors)}>
                    <Input
                      size="sm"
                      label="Duplicated Program Name"
                      value={duplicateName}
                      onChange={(e) => setDuplicateName(e.target.value)}
                    />
                    <Checkbox
                      label="Also duplicate referenced routines (recommended if you plan to modify exercises independently)"
                      checked={duplicateWithRoutines}
                      onChange={(e) => setDuplicateWithRoutines(e.target.checked)}
                    />
                    <div className="flex justify-end gap-2">
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setDuplicatingProgramId(null)}
                        className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                      >
                        Cancel
                      </Button>
                      <Button
                        variant="primary"
                        size="sm"
                        loading={busyAction === `dup-${program.id}`}
                        onClick={() => handleConfirmDuplicate(program)}
                        className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                      >
                        Create Copy
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}
    </Stack>
  );
};
