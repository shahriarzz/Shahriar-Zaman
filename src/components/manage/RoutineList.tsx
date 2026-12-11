import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Copy,
  Moon,
  Plus,
  RotateCcw,
  Search,
} from 'lucide-react';
import { Routine, TrainingProgram, WorkoutType } from '../../types/fitness';
import { CreateRoutineInput, RoutineArchivalResolution } from '../../hooks/useFitnessWorkouts';
import { WEEKDAY_NAMES } from '../../utils/programSchedule';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  DropdownSelect,
  DropdownSelectOption,
  EmptyState,
  Grid,
  Input,
  SegmentedControl,
  Stack,
  Textarea,
  WorkoutColorIndicator,
  showToast,
  BORDER,
  CONTROL_HEIGHT,
  RADIUS,
  SURFACE,
  TRANSITION,
  TYPOGRAPHY,
} from '../ui';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';

const ROUTINE_TYPE_OPTIONS: DropdownSelectOption<WorkoutType>[] = [
  { value: 'push', label: 'Push' },
  { value: 'pull', label: 'Pull' },
  { value: 'hybrid', label: 'Hybrid' },
  { value: 'upper', label: 'Upper Body' },
  { value: 'lower', label: 'Lower Body' },
  { value: 'date', label: 'Pump / Aesthetics' },
  { value: 'custom', label: 'Custom Training' },
  { value: 'rest', label: 'Rest / Recovery' },
];

export interface RoutineListProps {
  routines: Routine[];
  programs: TrainingProgram[];
  activeProgram: TrainingProgram | null;
  onSelectRoutine: (routineId: string) => void;
  onCreateRoutine: (input: CreateRoutineInput) => Promise<Routine>;
  onDuplicateRoutine: (routineId: string, newName?: string) => Promise<Routine | null>;
  onArchiveRoutine: (routineId: string, resolutions?: RoutineArchivalResolution[]) => Promise<void>;
  onRestoreRoutine: (routineId: string) => Promise<void>;
  onReorderRoutines: (orderedIds: string[]) => Promise<void>;
}

interface AffectedSlotEntry {
  programId: string;
  programName: string;
  slotKey: string;
  slotLabel: string;
}

export const RoutineList: React.FC<RoutineListProps> = ({
  routines,
  programs,
  activeProgram,
  onSelectRoutine,
  onCreateRoutine,
  onDuplicateRoutine,
  onArchiveRoutine,
  onRestoreRoutine,
  onReorderRoutines,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [archiveFilter, setArchiveFilter] = useState<'active' | 'archived' | 'all'>('active');

  const [isCreating, setIsCreating] = useState(false);
  const [newName, setNewName] = useState('');
  const [newType, setNewType] = useState<WorkoutType>('push');
  const [newBadge, setNewBadge] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [attachToActiveProgram, setAttachToActiveProgram] = useState(true);
  const [busy, setBusy] = useState(false);
  const [archivingRoutine, setArchivingRoutine] = useState<Routine | null>(null);
  const [slotResolutions, setSlotResolutions] = useState<
    Record<string, { action: 'replace' | 'unassign'; replacementRoutineId?: string }>
  >({});

  const activeRoutines = useMemo(
    () => routines.filter((r) => r.status !== 'archived'),
    [routines]
  );

  const programsUsingRoutine = useMemo(() => {
    const map = new Map<string, string[]>();
    programs.forEach((p) => {
      if (p.status === 'archived') return;
      const refs = new Set<string>(p.routineIds || []);
      if (p.schedule.mode === 'rotation') {
        p.schedule.slots.forEach((s) => s.routineId && refs.add(s.routineId));
      } else {
        p.schedule.days.forEach((d) => d.routineId && refs.add(d.routineId));
      }
      refs.forEach((rid) => {
        const list = map.get(rid) || [];
        list.push(p.name);
        map.set(rid, list);
      });
    });
    return map;
  }, [programs]);

  const affectedSlotsForArchive = useMemo<AffectedSlotEntry[]>(() => {
    if (!archivingRoutine) return [];
    const list: AffectedSlotEntry[] = [];
    programs.forEach((p) => {
      if (p.status === 'archived') return;
      if (p.schedule.mode === 'rotation') {
        p.schedule.slots.forEach((s) => {
          if (s.routineId === archivingRoutine.id) {
            list.push({
              programId: p.id,
              programName: p.name,
              slotKey: `slot-${s.position}`,
              slotLabel: `Day ${s.position}`,
            });
          }
        });
      } else {
        p.schedule.days.forEach((d) => {
          if (d.routineId === archivingRoutine.id) {
            list.push({
              programId: p.id,
              programName: p.name,
              slotKey: `day-${d.weekday}`,
              slotLabel: WEEKDAY_NAMES[d.weekday],
            });
          }
        });
      }
    });
    return list;
  }, [archivingRoutine, programs]);

  const replacementRoutineOptions = useMemo<DropdownSelectOption<string>[]>(() => {
    if (!archivingRoutine) return [];
    return activeRoutines
      .filter((r) => r.id !== archivingRoutine.id)
      .map((r) => ({
        value: r.id,
        label: `${r.name} (${r.type.toUpperCase()})`,
      }));
  }, [activeRoutines, archivingRoutine]);

  const filteredRoutines = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return routines.filter((r) => {
      const isArchived = r.status === 'archived';
      if (archiveFilter === 'active' && isArchived) return false;
      if (archiveFilter === 'archived' && !isArchived) return false;
      if (q) {
        return (
          r.name.toLowerCase().includes(q) ||
          r.type.toLowerCase().includes(q) ||
          (r.badge || '').toLowerCase().includes(q) ||
          (r.description || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [routines, archiveFilter, searchQuery]);

  const canReorder = archiveFilter === 'active' && !searchQuery.trim() && activeRoutines.length > 1;

  const handleCreate = async () => {
    if (!newName.trim() || busy) return;
    setBusy(true);
    try {
      const created = await onCreateRoutine({
        name: newName.trim(),
        type: newType,
        badge: newBadge.trim() || newType.toUpperCase(),
        description: newDescription.trim() || undefined,
        programId: attachToActiveProgram && activeProgram ? activeProgram.id : undefined,
      });
      haptics.success();
      showToast({ message: `Created routine "${created.name}"`, tone: 'success' });
      setNewName('');
      setNewBadge('');
      setNewDescription('');
      setIsCreating(false);
      onSelectRoutine(created.id);
    } finally {
      setBusy(false);
    }
  };

  const handleMove = async (routineId: string, dir: 'up' | 'down') => {
    const ids = activeRoutines.map((r) => r.id);
    const idx = ids.indexOf(routineId);
    const targetIdx = dir === 'up' ? idx - 1 : idx + 1;
    if (idx === -1 || targetIdx < 0 || targetIdx >= ids.length) return;
    haptics.medium();
    const copy = [...ids];
    [copy[idx], copy[targetIdx]] = [copy[targetIdx], copy[idx]];
    const archivedIds = routines.filter((r) => r.status === 'archived').map((r) => r.id);
    await onReorderRoutines([...copy, ...archivedIds]);
  };

  const openArchiveDialog = (r: Routine) => {
    const initialResolutions: Record<string, { action: 'replace' | 'unassign'; replacementRoutineId?: string }> = {};
    const firstReplacement = activeRoutines.find((cand) => cand.id !== r.id && cand.type !== 'rest')?.id;
    programs.forEach((p) => {
      if (p.status === 'archived') return;
      if (p.schedule.mode === 'rotation') {
        p.schedule.slots.forEach((s) => {
          if (s.routineId === r.id) {
            initialResolutions[`${p.id}::slot-${s.position}`] = {
              action: 'unassign',
              ...(firstReplacement ? { replacementRoutineId: firstReplacement } : {}),
            };
          }
        });
      } else {
        p.schedule.days.forEach((d) => {
          if (d.routineId === r.id) {
            initialResolutions[`${p.id}::day-${d.weekday}`] = {
              action: 'unassign',
              ...(firstReplacement ? { replacementRoutineId: firstReplacement } : {}),
            };
          }
        });
      }
    });
    setSlotResolutions(initialResolutions);
    setArchivingRoutine(r);
  };

  const handleConfirmArchive = async () => {
    if (!archivingRoutine || busy) return;
    setBusy(true);
    try {
      const resolutions: RoutineArchivalResolution[] = affectedSlotsForArchive.map((entry) => {
        const key = `${entry.programId}::${entry.slotKey}`;
        const picked = slotResolutions[key];
        if (picked?.action === 'replace' && picked.replacementRoutineId) {
          return {
            programId: entry.programId,
            slotKey: entry.slotKey,
            action: 'replace',
            replacementRoutineId: picked.replacementRoutineId,
          };
        }
        return {
          programId: entry.programId,
          slotKey: entry.slotKey,
          action: 'unassign',
        };
      });

      haptics.warning();
      await onArchiveRoutine(archivingRoutine.id, resolutions);
      showToast({ message: `Archived "${archivingRoutine.name}"`, tone: 'info' });
      setArchivingRoutine(null);
      setSlotResolutions({});
    } finally {
      setBusy(false);
    }
  };

  return (
    <Stack spacing="lg">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className={cn(TYPOGRAPHY.titleSubsection, 'text-white')}>
            Routines ({activeRoutines.length})
          </h3>
          <p className={cn(TYPOGRAPHY.bodySecondary, 'mt-0.5')}>
            Reusable workout templates. Each routine can be scheduled across multiple days or programs.
          </p>
        </div>

        <Button
          variant="primary"
          size="sm"
          icon={<Plus size={14} />}
          onClick={() => setIsCreating((v) => !v)}
          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
        >
          New Routine
        </Button>
      </div>

      {/* Create Routine Drawer */}
      {isCreating && (
        <Card variant="standard" surface="recessed" accent="orange" padding="standard" className="space-y-4">
          <div className={cn('flex items-center justify-between border-b pb-2.5', BORDER.standard)}>
            <h4 className={cn(TYPOGRAPHY.label, 'text-white font-bold')}>Create Routine Template</h4>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsCreating(false)}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Cancel
            </Button>
          </div>

          <Grid cols={1} colsMd={3} gap="sm">
            <Input
              label="Routine Name"
              placeholder="e.g. Upper Hypertrophy"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              required
            />

            <div className="space-y-1.5">
              <label className={cn(TYPOGRAPHY.label, 'block')}>Workout Type</label>
              <DropdownSelect<WorkoutType>
                ariaLabel="Workout Type"
                value={newType}
                options={ROUTINE_TYPE_OPTIONS}
                onChange={(val) => setNewType(val)}
              />
            </div>

            <Input
              label="Badge Label (Optional)"
              placeholder="e.g. UPPER A"
              value={newBadge}
              onChange={(e) => setNewBadge(e.target.value)}
            />
          </Grid>

          <Textarea
            label="Description (Optional)"
            placeholder="Target focus, cadence, or notes..."
            value={newDescription}
            onChange={(e) => setNewDescription(e.target.value)}
            rows={2}
          />

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            {activeProgram ? (
              <Checkbox
                label={`Link to "${activeProgram.name}"`}
                checked={attachToActiveProgram}
                onChange={(e) => setAttachToActiveProgram(e.target.checked)}
              />
            ) : (
              <span />
            )}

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
                loading={busy}
                disabled={!newName.trim()}
                onClick={handleCreate}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Create & Edit
              </Button>
            </div>
          </div>
        </Card>
      )}

      {/* Search & Filter */}
      <div className="flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="flex-1 min-w-0">
          <Input
            placeholder="Search routines by name or type..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            leftIcon={<Search size={14} className="text-zinc-500" />}
          />
        </div>
        <SegmentedControl<'active' | 'archived' | 'all'>
          value={archiveFilter}
          onChange={setArchiveFilter}
          accent="orange"
          options={[
            { value: 'active', label: 'Active' },
            { value: 'archived', label: 'Archived' },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>

      {/* List */}
      <div className="space-y-2.5" data-testid="routine-list">
        {filteredRoutines.length === 0 ? (
          <EmptyState
            icon={Moon}
            title="No routines match"
            description="Create a new routine template or adjust your filter."
            action={{
              label: '+ New Routine',
              onClick: () => setIsCreating(true),
            }}
          />
        ) : (
          filteredRoutines.map((routine, idx) => {
            const isArchived = routine.status === 'archived';
            const isRest = routine.type === 'rest';
            const usedIn = programsUsingRoutine.get(routine.id) || [];

            return (
              <Card
                key={routine.id}
                variant="standard"
                surface="base"
                padding="standard"
                className={cn('flex flex-col sm:flex-row sm:items-center justify-between gap-3', isArchived && 'opacity-75')}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <WorkoutColorIndicator type={routine.type} size="sm" />
                  <div className="min-w-0 space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-bold text-white text-sm break-words">
                        {routine.name}
                      </span>
                      <Badge
                        label={routine.type.toUpperCase()}
                        color={isRest ? 'zinc' : (routine.type as any)}
                        variant="subtle"
                        size="sm"
                      />
                      {isArchived && (
                        <Badge label="ARCHIVED" color="zinc" variant="outline" size="sm" dot={false} />
                      )}
                    </div>

                    <div className={cn(TYPOGRAPHY.micro, 'text-zinc-400 flex items-center gap-1.5 flex-wrap')}>
                      <span>
                        {isRest
                          ? `Recovery · ${routine.restNotes?.length || 0} notes`
                          : `${routine.exerciseAssignments.length} ${routine.exerciseAssignments.length === 1 ? 'exercise' : 'exercises'}`}
                      </span>
                      {usedIn.length > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="break-words">In: {usedIn.join(', ')}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 flex-wrap shrink-0 justify-end">
                  {canReorder && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={<ArrowUp size={14} />}
                        disabled={idx === 0}
                        onClick={() => handleMove(routine.id, 'up')}
                        aria-label={`Move ${routine.name} up`}
                        className={cn('text-zinc-400 hover:text-white', TRANSITION.colors)}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={<ArrowDown size={14} />}
                        disabled={idx === filteredRoutines.length - 1}
                        onClick={() => handleMove(routine.id, 'down')}
                        aria-label={`Move ${routine.name} down`}
                        className={cn('text-zinc-400 hover:text-white', TRANSITION.colors)}
                      />
                    </>
                  )}

                  <Button
                    variant="ghost"
                    size="sm"
                    icon={<Copy size={13} />}
                    onClick={async () => {
                      const copy = await onDuplicateRoutine(routine.id);
                      if (copy) {
                        haptics.success();
                        showToast({ message: `Duplicated "${copy.name}"`, tone: 'success' });
                      }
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
                        await onRestoreRoutine(routine.id);
                        showToast({ message: `Restored "${routine.name}"`, tone: 'success' });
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
                      onClick={() => openArchiveDialog(routine)}
                      className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 text-zinc-400 hover:text-amber-400')}
                    >
                      Archive
                    </Button>
                  )}

                  <Button
                    variant="outline"
                    size="sm"
                    icon={<ChevronRight size={14} />}
                    iconPosition="right"
                    onClick={() => {
                      haptics.selection();
                      onSelectRoutine(routine.id);
                    }}
                    className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                  >
                    Edit
                  </Button>
                </div>
              </Card>
            );
          })
        )}
      </div>

      {/* Routine Archival Impact & Slot Resolution Dialog */}
      <Dialog
        isOpen={Boolean(archivingRoutine)}
        onClose={() => {
          if (!busy) {
            setArchivingRoutine(null);
            setSlotResolutions({});
          }
        }}
        size="lg"
      >
        <DialogHeader
          eyebrow="Routine Archival"
          title={archivingRoutine ? `Archive "${archivingRoutine.name}"?` : 'Archive Routine'}
          description="Historical session logs keep their immutable snapshot. Future scheduled slots referencing this routine must be updated."
          icon={<AlertTriangle size={18} />}
          isDanger
        />
        <DialogBody className="space-y-4">
          {affectedSlotsForArchive.length === 0 ? (
            <div className={cn('p-3 border text-xs text-zinc-300', SURFACE.recessed, BORDER.subtle, RADIUS.button)}>
              No active program schedule slots reference this routine. It can be archived cleanly without affecting your active split.
            </div>
          ) : (
            <div className="space-y-3">
              <p className={TYPOGRAPHY.bodySecondary}>
                {affectedSlotsForArchive.length}{' '}
                {affectedSlotsForArchive.length === 1 ? 'program slot uses' : 'program slots use'} this routine. Choose how to resolve each slot:
              </p>

              <div className="space-y-2.5 max-h-72 overflow-y-auto custom-scrollbar pr-1">
                {affectedSlotsForArchive.map((entry) => {
                  const key = `${entry.programId}::${entry.slotKey}`;
                  const current = slotResolutions[key] || { action: 'unassign' as const };
                  const canReplace = replacementRoutineOptions.length > 0;
                  const resolvedAction =
                    current.action === 'replace' && canReplace ? 'replace' : 'unassign';
                  const selectedReplacement =
                    current.replacementRoutineId || replacementRoutineOptions[0]?.value || '';

                  return (
                    <div
                      key={key}
                      className={cn('p-3 border space-y-2.5', SURFACE.recessed, BORDER.subtle, RADIUS.button)}
                    >
                      <div className="flex items-center justify-between gap-2 flex-wrap">
                        <div className="min-w-0">
                          <span className={cn(TYPOGRAPHY.label, 'text-zinc-100 block truncate')}>
                            {entry.programName}
                          </span>
                          <span className={cn(TYPOGRAPHY.micro, 'text-zinc-400')}>
                            {entry.slotLabel}
                          </span>
                        </div>
                        <SegmentedControl<'unassign' | 'replace'>
                          size="sm"
                          accent="orange"
                          value={resolvedAction}
                          onChange={(action) => {
                            setSlotResolutions((prev) => ({
                              ...prev,
                              [key]: {
                                action,
                                replacementRoutineId:
                                  prev[key]?.replacementRoutineId || replacementRoutineOptions[0]?.value,
                              },
                            }));
                          }}
                          options={[
                            { value: 'unassign', label: 'Unassign' },
                            ...(canReplace ? [{ value: 'replace' as const, label: 'Replace' }] : []),
                          ]}
                        />
                      </div>

                      {resolvedAction === 'replace' && canReplace && (
                        <div className="space-y-1">
                          <span className={cn(TYPOGRAPHY.micro, 'text-zinc-400 block')}>
                            Replacement Routine
                          </span>
                          <DropdownSelect<string>
                            ariaLabel={`Replacement routine for ${entry.programName} ${entry.slotLabel}`}
                            value={selectedReplacement}
                            onChange={(replacementRoutineId) => {
                              setSlotResolutions((prev) => ({
                                ...prev,
                                [key]: {
                                  action: 'replace',
                                  replacementRoutineId,
                                },
                              }));
                            }}
                            options={replacementRoutineOptions}
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => {
              setArchivingRoutine(null);
              setSlotResolutions({});
            }}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[36px] sm:min-w-0')}
          >
            Cancel
          </Button>
          <Button
            variant="destructive"
            size="sm"
            loading={busy}
            onClick={handleConfirmArchive}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[36px] sm:min-w-0')}
          >
            Archive Routine
          </Button>
        </DialogFooter>
      </Dialog>
    </Stack>
  );
};
