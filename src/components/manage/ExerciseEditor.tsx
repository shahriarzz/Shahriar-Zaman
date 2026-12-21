import React, { useMemo, useState } from 'react';
import { ChevronLeft, Save, Layers, Minus, Plus, Archive, RotateCcw } from 'lucide-react';
import {
  EquipmentCategory,
  ExerciseDefinition,
  ExerciseLaterality,
  ExerciseLoadMode,
  ExerciseTrackingMode,
  MovementPattern,
  MuscleGroup,
  Routine,
  RoutineExercise,
} from '../../types/fitness';
import { useConfirm } from '../../context/ConfirmContext';
import {
  ALL_MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
} from '../../utils/muscleIntelligence';
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_CATEGORY_LABELS,
  EXERCISE_LATERALITY_LABELS,
  EXERCISE_LATERALITY_OPTIONS,
  EXERCISE_LOAD_MODES,
  EXERCISE_LOAD_MODE_LABELS,
  EXERCISE_TRACKING_MODES,
  EXERCISE_TRACKING_MODE_LABELS,
  formatMuscleSummary,
  getExerciseUsage,
  MOVEMENT_PATTERNS,
  MOVEMENT_PATTERN_LABELS,
} from '../../utils/exerciseResolver';
import {
  DEFAULT_REST_SECONDS,
  formatDurationSeconds,
  parseDurationToSeconds,
} from '../../utils/unitConversion';
import { ExerciseAlternativePicker } from './ExerciseAlternativePicker';
import {
  DEFAULT_ASSIGNMENT_SETS,
  MAX_ASSIGNMENT_SETS,
  MIN_ASSIGNMENT_SETS,
  clampAssignmentSetCount,
  resizeSetPrescriptions,
} from './workoutEditorHelpers';
import { generateId } from '../../utils/generateId';
import {
  Card,
  Button,
  Input,
  Textarea,
  Badge,
  Banner,
  ToggleChip,
  DropdownSelect,
  DropdownSelectOption,
  Stack,
  Grid,
  SegmentedControl,
  showToast,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  EDITOR_HEADER,
  CONTROL_HEIGHT,
} from '../ui';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';

const LOAD_MODE_OPTIONS: DropdownSelectOption<ExerciseLoadMode>[] = EXERCISE_LOAD_MODES.map((m) => ({
  value: m,
  label: EXERCISE_LOAD_MODE_LABELS[m],
}));

const TRACKING_MODE_OPTIONS: DropdownSelectOption<ExerciseTrackingMode>[] = EXERCISE_TRACKING_MODES.map((t) => ({
  value: t,
  label: EXERCISE_TRACKING_MODE_LABELS[t],
}));

const MOVEMENT_PATTERN_OPTIONS: DropdownSelectOption<string>[] = [
  { value: '', label: 'Unclassified' },
  ...MOVEMENT_PATTERNS.map((p) => ({ value: p, label: MOVEMENT_PATTERN_LABELS[p] })),
];

const LATERALITY_OPTIONS: DropdownSelectOption<ExerciseLaterality>[] = EXERCISE_LATERALITY_OPTIONS.map((lat) => ({
  value: lat,
  label: EXERCISE_LATERALITY_LABELS[lat],
}));

const GLOBAL_TAGS = ['priority', 'daily', 'compound', 'isolation', 'machine', 'free-weight'] as const;

export interface ExerciseEditorProps {
  definition: ExerciseDefinition;
  assignment?: RoutineExercise | null;
  routine?: Routine | null;
  allDefinitions?: ExerciseDefinition[];
  routines?: Routine[];
  onSaveDefinition?: (def: ExerciseDefinition) => Promise<void> | void;
  onSaveAssignment?: (assignment: RoutineExercise) => Promise<void> | void;
  onArchiveToggle?: () => Promise<void> | void;
  onCancel: () => void;
}

export const ExerciseEditor: React.FC<ExerciseEditorProps> = ({
  definition,
  assignment = null,
  routine = null,
  allDefinitions = [],
  routines = [],
  onSaveDefinition,
  onSaveAssignment,
  onArchiveToggle,
  onCancel,
}) => {
  const { confirm } = useConfirm();
  const isRoutineMode = Boolean(routine && assignment);
  const isArchived = Boolean(definition.archivedAt && definition.archivedAt > 0);

  // 1. Global ExerciseDefinition Draft State
  const [name, setName] = useState(definition.name || '');
  const [nameTouched, setNameTouched] = useState(false);
  const [aliasesInput, setAliasesInput] = useState((definition.aliases || []).join(', '));
  const [primaryMuscles, setPrimaryMuscles] = useState<MuscleGroup[]>(definition.primaryMuscles || []);
  const [secondaryMuscles, setSecondaryMuscles] = useState<MuscleGroup[]>(definition.secondaryMuscles || []);
  const [equipment, setEquipment] = useState<EquipmentCategory[]>(definition.equipment || []);
  const [customEquipment, setCustomEquipment] = useState(definition.customEquipment || '');
  const [movementPattern, setMovementPattern] = useState<string>(definition.movementPattern || '');
  const [loadMode, setLoadMode] = useState<ExerciseLoadMode>(definition.loadMode || 'external');
  const [trackingMode, setTrackingMode] = useState<ExerciseTrackingMode>(definition.trackingMode || 'weight_reps');
  const [laterality, setLaterality] = useState<ExerciseLaterality>(definition.laterality || 'bilateral');
  const [instructions, setInstructions] = useState(definition.instructions || '');
  const [globalTags, setGlobalTags] = useState<string[]>(definition.tags || []);

  // 2. RoutineExercise Assignment Draft State (isolated from global definition)
  const [prescribedSets, setPrescribedSets] = useState<number>(() =>
    clampAssignmentSetCount(assignment?.prescribedSets ?? DEFAULT_ASSIGNMENT_SETS, DEFAULT_ASSIGNMENT_SETS)
  );
  const [prescribedReps, setPrescribedReps] = useState<string>(assignment?.prescribedReps || '10–12');
  const [restInput, setRestInput] = useState<string>(
    formatDurationSeconds(assignment?.restSeconds ?? DEFAULT_REST_SECONDS)
  );
  const [restError, setRestError] = useState<string | undefined>(undefined);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [note, setNote] = useState<string>(assignment?.note || '');
  const [assignmentTags, setAssignmentTags] = useState<string[]>(assignment?.tags || []);
  const [alternativeIds, setAlternativeIds] = useState<string[]>(
    assignment?.alternativeExerciseDefinitionIds || []
  );

  const [activeTab, setActiveTab] = useState<'definition' | 'programming'>(
    isRoutineMode ? 'programming' : 'definition'
  );
  const [isSaving, setIsSaving] = useState(false);

  const usageSummary = useMemo(
    () => getExerciseUsage(definition.id, routines),
    [definition.id, routines]
  );

  const togglePrimaryMuscle = (m: MuscleGroup) => {
    if (isRoutineMode) return;
    haptics.selection();
    setPrimaryMuscles((prev) =>
      prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]
    );
    // Enforce disjoint invariant: remove from secondary if added to primary
    setSecondaryMuscles((prev) => prev.filter((x) => x !== m));
  };

  const toggleSecondaryMuscle = (m: MuscleGroup) => {
    if (isRoutineMode) return;
    haptics.selection();
    setSecondaryMuscles((prev) =>
      prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]
    );
    setPrimaryMuscles((prev) => prev.filter((x) => x !== m));
  };

  const toggleEquipment = (eq: EquipmentCategory) => {
    if (isRoutineMode) return;
    haptics.selection();
    setEquipment((prev) => (prev.includes(eq) ? prev.filter((x) => x !== eq) : [...prev, eq]));
  };

  const toggleGlobalTag = (tag: string) => {
    if (isRoutineMode) return;
    haptics.selection();
    setGlobalTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const toggleAssignmentTag = (tag: string) => {
    haptics.selection();
    setAssignmentTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const isDirty = useMemo(() => {
    if (isRoutineMode && assignment) {
      const parsedRest = parseDurationToSeconds(restInput);
      const origRest = assignment.restSeconds ?? DEFAULT_REST_SECONDS;
      return (
        prescribedSets !== assignment.prescribedSets ||
        prescribedReps !== assignment.prescribedReps ||
        parsedRest !== origRest ||
        note !== (assignment.note || '') ||
        assignmentTags.slice().sort().join(',') !== (assignment.tags || []).slice().sort().join(',') ||
        alternativeIds.slice().sort().join(',') !==
          (assignment.alternativeExerciseDefinitionIds || []).slice().sort().join(',')
      );
    }

    return (
      name !== (definition.name || '') ||
      aliasesInput !== (definition.aliases || []).join(', ') ||
      primaryMuscles.slice().sort().join(',') !== (definition.primaryMuscles || []).slice().sort().join(',') ||
      secondaryMuscles.slice().sort().join(',') !== (definition.secondaryMuscles || []).slice().sort().join(',') ||
      equipment.slice().sort().join(',') !== (definition.equipment || []).slice().sort().join(',') ||
      customEquipment !== (definition.customEquipment || '') ||
      movementPattern !== (definition.movementPattern || '') ||
      loadMode !== (definition.loadMode || 'external') ||
      trackingMode !== (definition.trackingMode || 'weight_reps') ||
      laterality !== (definition.laterality || 'bilateral') ||
      instructions !== (definition.instructions || '') ||
      globalTags.slice().sort().join(',') !== (definition.tags || []).slice().sort().join(',')
    );
  }, [
    isRoutineMode,
    assignment,
    prescribedSets,
    prescribedReps,
    restInput,
    note,
    assignmentTags,
    alternativeIds,
    definition,
    name,
    aliasesInput,
    primaryMuscles,
    secondaryMuscles,
    equipment,
    customEquipment,
    movementPattern,
    loadMode,
    trackingMode,
    laterality,
    instructions,
    globalTags,
  ]);

  const handleSave = async () => {
    if (isSaving) return;

    if (isRoutineMode && assignment && routine) {
      const parsedRest = parseDurationToSeconds(restInput);
      if (parsedRest === undefined) {
        setRestError('Enter valid rest duration (e.g. 90s, 2m, or 1:30).');
        setActiveTab('programming');
        haptics.warning();
        return;
      }
      setRestError(undefined);
      setSaveError(null);
      setIsSaving(true);
      try {
        const boundedSets = clampAssignmentSetCount(prescribedSets, DEFAULT_ASSIGNMENT_SETS);
        const nextPrescriptions = resizeSetPrescriptions(assignment, boundedSets, generateId);
        const nextAssignment: RoutineExercise = {
          ...assignment,
          prescribedSets: boundedSets,
          prescribedReps: prescribedReps.trim() || '10–12',
          restSeconds: parsedRest,
          note: note.trim(),
          tags: assignmentTags,
          ...(nextPrescriptions ? { setPrescriptions: nextPrescriptions } : {}),
          ...(alternativeIds.length > 0
            ? { alternativeExerciseDefinitionIds: alternativeIds }
            : { alternativeExerciseDefinitionIds: undefined }),
        };
        await onSaveAssignment?.(nextAssignment);
        haptics.success();
        showToast({
          message: `Saved ${definition.name} prescription for ${routine.name}`,
          tone: 'success',
        });
      } catch (error: unknown) {
        haptics.warning();
        setSaveError(
          error instanceof Error && error.message.trim()
            ? error.message.trim()
            : 'Failed to save assignment prescription. Your changes have been preserved.'
        );
      } finally {
        setIsSaving(false);
      }
      return;
    }

    setNameTouched(true);
    if (!name.trim()) {
      setActiveTab('definition');
      haptics.warning();
      return;
    }

    setSaveError(null);
    setIsSaving(true);
    try {
      const aliases = aliasesInput
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean);
      const nextTarget =
        primaryMuscles.length > 0
          ? formatMuscleSummary(primaryMuscles, secondaryMuscles, definition.target)
          : definition.target || 'General';

      const nextDef: ExerciseDefinition = {
        ...definition,
        name: name.trim(),
        aliases,
        target: nextTarget,
        primaryMuscles,
        secondaryMuscles,
        equipment,
        ...(equipment.includes('other') && customEquipment.trim()
          ? { customEquipment: customEquipment.trim() }
          : { customEquipment: undefined }),
        ...(movementPattern ? { movementPattern: movementPattern as MovementPattern } : { movementPattern: undefined }),
        loadMode,
        trackingMode,
        laterality,
        instructions: instructions.trim(),
        tags: globalTags,
      };

      await onSaveDefinition?.(nextDef);
      haptics.success();
      showToast({ message: `Saved ${nextDef.name} definition`, tone: 'success' });
    } catch (error: unknown) {
      haptics.warning();
      setSaveError(
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : 'Failed to save exercise definition. Your changes have been preserved.'
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleArchiveAction = async () => {
    if (!onArchiveToggle || isRoutineMode) return;
    if (!isArchived) {
      const activeCount = usageSummary.routines.filter((r) => r.status !== 'archived').length;
      const proceed = await confirm({
        title: 'Archive Exercise',
        message:
          activeCount > 0
            ? `Archive "${definition.name}"? It is currently assigned to ${activeCount} active ${activeCount === 1 ? 'routine' : 'routines'}. Existing routines and historical logs remain intact.`
            : `Archive "${definition.name}"? You can restore it later from the Exercise Library.`,
        isDanger: activeCount > 0,
      });
      if (!proceed) return;
      haptics.warning();
    } else {
      haptics.success();
    }
    await onArchiveToggle();
  };

  return (
    <Stack spacing="lg">
      {/* Top Header */}
      <div className={cn(EDITOR_HEADER.container, BORDER.standard)}>
        <div className="flex items-center gap-3 flex-wrap min-w-0">
          <Button
            variant="ghost"
            size="sm"
            onClick={onCancel}
            icon={<ChevronLeft size={16} />}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
          >
            {routine ? `Back to ${routine.name}` : 'Back to Library'}
          </Button>
          <div className={EDITOR_HEADER.divider} />
          <span className={cn(TYPOGRAPHY.label, 'text-zinc-400')}>
            Exercise Configuration
          </span>
          {isDirty && (
            <Badge label="Unsaved Changes" color="amber" variant="subtle" size="sm" />
          )}
          {isArchived && (
            <Badge label="ARCHIVED" color="zinc" variant="outline" size="sm" dot={false} />
          )}
        </div>
      </div>

      {/* Mode Tabs */}
      <div className="w-full sm:w-fit overflow-x-auto scrollbar-none">
        <SegmentedControl
          options={[
            { value: 'definition', label: '1. Exercise Definition' },
            ...(routine ? [{ value: 'programming', label: `2. Programming (${routine.name})` }] : []),
          ]}
          value={activeTab}
          onChange={(val) => setActiveTab(val as 'definition' | 'programming')}
          accent="orange"
        />
      </div>

      {saveError && (
        <Banner variant="destructive" size="compact" title={saveError} />
      )}

      {/* SECTION 1: GLOBAL DEFINITION */}
      {activeTab === 'definition' && (
        <Card variant="standard" padding="standard" className="space-y-6">
          <Banner
            variant={isRoutineMode ? 'warning' : 'info'}
            size="compact"
            title={
              isRoutineMode && routine
                ? `Viewing Global Definition inside ${routine.name}`
                : 'Global Exercise Definition'
            }
            description={
              isRoutineMode && routine
                ? `Saving from a routine updates sets, reps, rest, alternatives, and notes only for ${routine.name}. Global exercise identity and muscles are locked here — edit them in Exercise Library.`
                : 'Changes here update canonical identity, muscle attribution, equipment, and tracking mode across the Exercise Library.'
            }
          />

          <div className="space-y-1">
            <h3 className={cn(TYPOGRAPHY.label, 'text-white text-sm font-bold flex items-center gap-2')}>
              <Layers size={14} className="text-orange-400" />
              Identity & Classification
            </h3>
          </div>

          <Grid cols={1} colsMd={2} gap="md">
            <Input
              label="Exercise Name"
              placeholder="e.g. Incline Dumbbell Press"
              value={name}
              onChange={(e) => {
                setNameTouched(true);
                setName(e.target.value);
              }}
              onBlur={() => setNameTouched(true)}
              error={nameTouched && !name.trim() ? 'Exercise name is required.' : undefined}
              disabled={isRoutineMode}
              required
            />

            <Input
              label="Aliases (Comma-Separated)"
              placeholder="e.g. Incline DB Press, Upper Chest Press"
              value={aliasesInput}
              onChange={(e) => setAliasesInput(e.target.value)}
              disabled={isRoutineMode}
            />

            <div className="space-y-1.5">
              <label className={cn(TYPOGRAPHY.label, 'block')}>Movement Pattern</label>
              <DropdownSelect
                options={MOVEMENT_PATTERN_OPTIONS}
                value={movementPattern}
                onChange={(val) => {
                  haptics.selection();
                  setMovementPattern(val);
                }}
                ariaLabel="Movement Pattern"
                disabled={isRoutineMode}
              />
            </div>

            <div className="space-y-1.5">
              <label className={cn(TYPOGRAPHY.label, 'block')}>Load Mode</label>
              <DropdownSelect<ExerciseLoadMode>
                options={LOAD_MODE_OPTIONS}
                value={loadMode}
                onChange={(val) => {
                  haptics.selection();
                  setLoadMode(val);
                }}
                ariaLabel="Load Classification"
                disabled={isRoutineMode}
              />
            </div>

            <div className="space-y-1.5">
              <label className={cn(TYPOGRAPHY.label, 'block')}>Tracking Mode</label>
              <DropdownSelect<ExerciseTrackingMode>
                options={TRACKING_MODE_OPTIONS}
                value={trackingMode}
                onChange={(val) => {
                  haptics.selection();
                  setTrackingMode(val);
                }}
                ariaLabel="Tracking Mode"
                disabled={isRoutineMode}
              />
            </div>

            <div className="space-y-1.5">
              <label className={cn(TYPOGRAPHY.label, 'block')}>Laterality</label>
              <DropdownSelect<ExerciseLaterality>
                options={LATERALITY_OPTIONS}
                value={laterality}
                onChange={(val) => {
                  haptics.selection();
                  setLaterality(val);
                }}
                ariaLabel="Laterality"
                disabled={isRoutineMode}
              />
            </div>
          </Grid>

          {/* Primary Muscles */}
          <div className="space-y-1.5">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Primary Muscles (1.0× WSE)</label>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {ALL_MUSCLE_GROUPS.map((m) => {
                const isSelected = primaryMuscles.includes(m);
                return (
                  <ToggleChip
                    key={`prim-${m}`}
                    selected={isSelected}
                    disabled={isRoutineMode}
                    onClick={() => togglePrimaryMuscle(m)}
                  >
                    {MUSCLE_GROUP_LABELS[m]}
                  </ToggleChip>
                );
              })}
            </div>
          </div>

          {/* Secondary Muscles */}
          <div className="space-y-1.5">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Secondary Muscles (0.5× WSE)</label>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {ALL_MUSCLE_GROUPS.map((m) => {
                const isSelected = secondaryMuscles.includes(m);
                return (
                  <ToggleChip
                    key={`sec-${m}`}
                    selected={isSelected}
                    color="amber"
                    disabled={isRoutineMode}
                    onClick={() => toggleSecondaryMuscle(m)}
                  >
                    {MUSCLE_GROUP_LABELS[m]}
                  </ToggleChip>
                );
              })}
            </div>
          </div>

          {/* Equipment Multi-Select */}
          <div className="space-y-2">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Equipment Categories</label>
            <div className="flex flex-wrap gap-1.5">
              {EQUIPMENT_CATEGORIES.map((eq) => {
                const isSelected = equipment.includes(eq);
                return (
                  <ToggleChip
                    key={`eq-${eq}`}
                    selected={isSelected}
                    disabled={isRoutineMode}
                    onClick={() => toggleEquipment(eq)}
                  >
                    {EQUIPMENT_CATEGORY_LABELS[eq]}
                  </ToggleChip>
                );
              })}
            </div>

            {equipment.includes('other') && (
              <Input
                label="Custom Equipment Label"
                placeholder="e.g. Safety Squat Bar, Landmine"
                value={customEquipment}
                onChange={(e) => setCustomEquipment(e.target.value)}
                disabled={isRoutineMode}
              />
            )}
          </div>

          {/* Global Tags */}
          <div className="space-y-1.5">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Global Tags & Attributes</label>
            <div className="flex flex-wrap gap-1.5 pt-1">
              {GLOBAL_TAGS.map((t) => {
                const isSelected = globalTags.includes(t);
                return (
                  <ToggleChip
                    key={t}
                    selected={isSelected}
                    disabled={isRoutineMode}
                    onClick={() => toggleGlobalTag(t)}
                  >
                    {isSelected ? `✓ ${t}` : `+ ${t}`}
                  </ToggleChip>
                );
              })}
            </div>
          </div>

          {/* Instructions */}
          <Textarea
            label="Form Cues & Technique Guidance"
            value={instructions}
            onChange={(e) => setInstructions(e.target.value)}
            placeholder="e.g. 45° elbow tuck; pause 1s at bottom stretch."
            disabled={isRoutineMode}
            rows={3}
          />
        </Card>
      )}

      {/* SECTION 2: ROUTINE-SPECIFIC PROGRAMMING */}
      {activeTab === 'programming' && isRoutineMode && routine && assignment && (
        <Card variant="standard" padding="standard" className="space-y-6">
          <Banner
            variant="info"
            size="compact"
            title={`Routine-Specific Prescription · ${routine.name}`}
            description={`Sets, reps, rest, alternatives, and coaching notes below apply strictly to this placement in ${routine.name}.`}
          />

          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Badge label={routine.name} color="orange" variant="subtle" size="sm" />
              <span className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400')}>Assignment Prescription</span>
            </div>
            <h3 className={cn(TYPOGRAPHY.label, 'text-white text-sm font-bold')}>
              Volume, Rest & Tags
            </h3>
          </div>

          <Grid cols={1} colsMd={3} gap="md">
            <div className="space-y-1.5">
              <label className={cn(TYPOGRAPHY.label, 'block')}>Working Sets</label>
              <div className="flex items-center gap-2">
                <Button
                  variant="outline"
                  size="icon"
                  icon={<Minus size={14} />}
                  aria-label="Decrease sets"
                  disabled={prescribedSets <= MIN_ASSIGNMENT_SETS}
                  onClick={() => setPrescribedSets((s) => Math.max(MIN_ASSIGNMENT_SETS, s - 1))}
                />
                <div
                  className={cn(
                    SURFACE.subtle,
                    BORDER.standard,
                    RADIUS.button,
                    'flex-1 h-11 border flex items-center justify-center font-mono font-bold text-white text-base tabular-nums'
                  )}
                >
                  {prescribedSets}
                </div>
                <Button
                  variant="outline"
                  size="icon"
                  icon={<Plus size={14} />}
                  aria-label="Increase sets"
                  disabled={prescribedSets >= MAX_ASSIGNMENT_SETS}
                  onClick={() => setPrescribedSets((s) => Math.min(MAX_ASSIGNMENT_SETS, s + 1))}
                />
              </div>
            </div>

            <Input
              label="Rep Range"
              placeholder="e.g. 8–10, 12–15, Max"
              value={prescribedReps}
              onChange={(e) => setPrescribedReps(e.target.value)}
            />

            <Input
              label="Rest Target"
              placeholder="e.g. 90s, 2m, 1:30"
              value={restInput}
              error={restError}
              onChange={(e) => {
                setRestInput(e.target.value);
                if (restError) setRestError(undefined);
              }}
            />
          </Grid>

          <div className="space-y-1.5">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Routine-Specific Assignment Tags</label>
            <div className="flex flex-wrap gap-2">
              <ToggleChip
                selected={assignmentTags.includes('priority')}
                color="orange"
                onClick={() => toggleAssignmentTag('priority')}
              >
                {assignmentTags.includes('priority') ? '★ Priority in Routine' : '+ Mark Priority'}
              </ToggleChip>
              <ToggleChip
                selected={assignmentTags.includes('daily')}
                color="amber"
                onClick={() => toggleAssignmentTag('daily')}
              >
                {assignmentTags.includes('daily') ? 'Daily High-Frequency' : '+ Mark Daily'}
              </ToggleChip>
            </div>
          </div>

          <Textarea
            label="Routine Execution Note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="e.g. Drop pin 1 notch on final set; pause 1s at stretch."
            rows={3}
          />

          {allDefinitions.length > 0 && (
            <ExerciseAlternativePicker
              definitions={allDefinitions}
              excludeDefinitionId={definition.id}
              selectedAlternativeIds={alternativeIds}
              onChange={setAlternativeIds}
            />
          )}
        </Card>
      )}

      {/* Footer Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <div>
          {onArchiveToggle && !isRoutineMode && (
            <Button
              variant={isArchived ? 'secondary' : 'outline'}
              size="md"
              icon={isArchived ? <RotateCcw size={14} /> : <Archive size={14} />}
              onClick={handleArchiveAction}
              className={cn(
                CONTROL_HEIGHT.touchTarget,
                'sm:min-h-[40px] sm:min-w-0',
                !isArchived && 'text-amber-400 border-amber-500/30 hover:bg-amber-500/10'
              )}
            >
              {isArchived ? 'Restore Exercise' : 'Archive Exercise'}
            </Button>
          )}
        </div>

        <div className="flex justify-end gap-3">
          <Button
            variant="outline"
            size="md"
            onClick={onCancel}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:min-w-0')}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="md"
            loading={isSaving}
            icon={<Save size={14} />}
            disabled={!isRoutineMode && !name.trim()}
            onClick={handleSave}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:min-w-0')}
          >
            Save Changes
          </Button>
        </div>
      </div>
    </Stack>
  );
};
