import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import {
  ChevronLeft,
  ChevronDown,
  Plus,
  Minus,
  Trash2,
  ArrowUp,
  ArrowDown,
  Edit3,
  Moon,
  Dumbbell,
  Check,
  Save,
  Link2,
  Unlink,
  Layers,
  Shuffle,
} from 'lucide-react';
import {
  EquipmentCategory,
  ExerciseDefinition,
  ExerciseLoadMode,
  ExerciseTrackingMode,
  MuscleGroup,
  ResolvedRoutineExercise,
  Routine,
  RoutineExercise,
  SetPrescription,
  SetType,
  WorkoutType,
} from '../../types/fitness';
import { useConfirm } from '../../context/ConfirmContext';
import { useFitness } from '../../context/FitnessContext';
import { generateId } from '../../utils/generateId';
import { ALL_MUSCLE_GROUPS, MUSCLE_GROUP_LABELS } from '../../utils/muscleIntelligence';
import {
  createExerciseDefinitionMap,
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_CATEGORY_LABELS,
  EXERCISE_LOAD_MODES,
  EXERCISE_LOAD_MODE_LABELS,
  EXERCISE_TRACKING_MODES,
  EXERCISE_TRACKING_MODE_LABELS,
  filterExerciseDefinitions,
  formatEquipmentSummary,
  formatMuscleSummary,
  resolveRoutineExercise,
} from '../../utils/exerciseResolver';
import {
  convertDistanceForDisplay,
  convertDistanceInputToMeters,
  convertWeightForDisplay,
  convertWeightInputToKg,
  DEFAULT_REST_SECONDS,
  DEFAULT_USER_PREFERENCES,
  formatDurationSeconds,
  getWeightUnitLabel,
  parseDurationToSeconds,
  roundWeightForDisplay,
} from '../../utils/unitConversion';
import { ExerciseAlternativePicker } from './ExerciseAlternativePicker';
import { haptics } from '../../utils/haptics';
import {
  Banner,
  Card,
  Checkbox,
  Button,
  DropdownSelect,
  DropdownSelectOption,
  Input,
  Badge,
  Textarea,
  ToggleChip,
  WorkoutColorIndicator,
  SegmentedControl,
  ListRow,
  Stack,
  Grid,
  showToast,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  TRANSITION,
  MOTION_CONFIG,
  EDITOR_HEADER,
  CONTROL_HEIGHT,
  FOCUS,
} from '../ui';
import { cn } from '../../lib/utils';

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

const SET_TYPE_OPTIONS: DropdownSelectOption<SetType>[] = [
  { value: 'working', label: 'Working' },
  { value: 'warmup', label: 'Warmup' },
  { value: 'drop', label: 'Drop' },
  { value: 'failure', label: 'Failure' },
  { value: 'amrap', label: 'AMRAP' },
];

const MUSCLE_OPTIONS: DropdownSelectOption<MuscleGroup>[] = ALL_MUSCLE_GROUPS.map((m) => ({
  value: m,
  label: MUSCLE_GROUP_LABELS[m],
}));

const EQUIPMENT_OPTIONS: DropdownSelectOption<EquipmentCategory>[] = EQUIPMENT_CATEGORIES.map((eq) => ({
  value: eq,
  label: EQUIPMENT_CATEGORY_LABELS[eq],
}));

const LOAD_MODE_OPTIONS: DropdownSelectOption<ExerciseLoadMode>[] = EXERCISE_LOAD_MODES.map((m) => ({
  value: m,
  label: EXERCISE_LOAD_MODE_LABELS[m],
}));

const TRACKING_OPTIONS: DropdownSelectOption<ExerciseTrackingMode>[] = EXERCISE_TRACKING_MODES.map((t) => ({
  value: t,
  label: EXERCISE_TRACKING_MODE_LABELS[t],
}));

function normalizeAssignments(assignments: RoutineExercise[]): RoutineExercise[] {
  const counts = new Map<string, number>();
  assignments.forEach((a) => {
    if (a.supersetGroupId) {
      counts.set(a.supersetGroupId, (counts.get(a.supersetGroupId) ?? 0) + 1);
    }
  });
  return assignments.map((a, idx) => {
    const keepGroup = a.supersetGroupId && (counts.get(a.supersetGroupId) ?? 0) >= 2;
    const { supersetGroupId: _drop, ...rest } = a;
    return {
      ...rest,
      order: idx,
      ...(keepGroup ? { supersetGroupId: a.supersetGroupId } : {}),
    };
  });
}

function getSupersetLabels(assignments: RoutineExercise[]): Map<string, string> {
  const map = new Map<string, string>();
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let idx = 0;
  for (const a of assignments) {
    if (a.supersetGroupId && !map.has(a.supersetGroupId)) {
      const letter = alphabet[idx % alphabet.length];
      map.set(a.supersetGroupId, `Superset ${letter}`);
      idx += 1;
    }
  }
  return map;
}

export interface WorkoutEditorProps {
  routine: Routine;
  allRoutines?: Routine[];
  onSaveRoutine: (updatedRoutine: Routine) => Promise<void> | void;
  onOpenExerciseEditor: (assignment: RoutineExercise, resolved: ResolvedRoutineExercise) => void;
  onBack: () => void;
}

export const WorkoutEditor: React.FC<WorkoutEditorProps> = ({
  routine,
  allRoutines: _allRoutines,
  onSaveRoutine,
  onOpenExerciseEditor,
  onBack,
}) => {
  const { confirm } = useConfirm();
  const { exerciseDefinitions, addExerciseDefinition, appState } = useFitness();
  const shouldReduceMotion = useReducedMotion();

  const unitSystem = appState?.preferences?.unitSystem ?? DEFAULT_USER_PREFERENCES.unitSystem;
  const distanceUnit = appState?.preferences?.distanceUnit ?? (unitSystem === 'imperial' ? 'mi' : 'km');
  const defaultRestSec = appState?.preferences?.defaultRestSeconds ?? DEFAULT_REST_SECONDS;
  const weightUnitLabel = getWeightUnitLabel(unitSystem);

  // Local draft routine (explicit Save Routine commit — avoids per-keystroke snapshot writes)
  const [draftRoutine, setDraftRoutine] = useState<Routine>(routine);
  const [isSaving, setIsSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  // Per-assignment UI disclosure states keyed strictly by assignment.id
  const [expandedExIds, setExpandedExIds] = useState<Set<string>>(new Set());
  const [showPrescriptionsIds, setShowPrescriptionsIds] = useState<Set<string>>(new Set());
  const [showAlternativesIds, setShowAlternativesIds] = useState<Set<string>>(new Set());
  const [restTextById, setRestTextById] = useState<Record<string, string>>({});
  const [selectedForSuperset, setSelectedForSuperset] = useState<Set<string>>(new Set());

  // Adding exercise drawer state
  const [isAddingExercise, setIsAddingExercise] = useState(false);
  const [addMode, setAddMode] = useState<'pick' | 'new'>('pick');
  const [searchLibraryQuery, setSearchLibraryQuery] = useState('');
  const [newExName, setNewExName] = useState('');
  const [newExMuscle, setNewExMuscle] = useState<MuscleGroup>('chest');
  const [newExEquipment, setNewExEquipment] = useState<EquipmentCategory>('barbell');
  const [newExLoadMode, setNewExLoadMode] = useState<ExerciseLoadMode>('external');
  const [newExTrackingMode, setNewExTrackingMode] = useState<ExerciseTrackingMode>('weight_reps');
  const [newExSets, setNewExSets] = useState(3);
  const [newExReps, setNewExReps] = useState('10–12');

  // Routine metadata inline edit toggle
  const [isEditingMeta, setIsEditingMeta] = useState(false);
  const [newRestNote, setNewRestNote] = useState('');

  // Cardio finisher draft editor disclosure
  const [showCardioEditor, setShowCardioEditor] = useState(Boolean(routine.cardio));

  // Sync draft when opening a different routine (or clean refresh)
  useEffect(() => {
    setDraftRoutine(routine);
    const restMap: Record<string, string> = {};
    (routine.exerciseAssignments || []).forEach((a) => {
      restMap[a.id] = formatDurationSeconds(a.restSeconds ?? defaultRestSec);
    });
    setRestTextById(restMap);
    setExpandedExIds(new Set());
    setShowPrescriptionsIds(new Set());
    setShowAlternativesIds(new Set());
    setSelectedForSuperset(new Set());
    setIsAddingExercise(false);
    setIsEditingMeta(false);
    setValidationError(null);
    setShowCardioEditor(Boolean(routine.cardio));
    setNewRestNote('');
  }, [routine.id, routine.updatedAt]);

  const isDirty = useMemo(
    () => JSON.stringify(draftRoutine) !== JSON.stringify(routine),
    [draftRoutine, routine]
  );

  const defsMap = useMemo(
    () => createExerciseDefinitionMap(exerciseDefinitions),
    [exerciseDefinitions]
  );

  const activeLibraryDefs = useMemo(
    () =>
      filterExerciseDefinitions(exerciseDefinitions || [], {
        archiveFilter: 'active',
        query: searchLibraryQuery,
      }).sort((a, b) => a.name.localeCompare(b.name)),
    [exerciseDefinitions, searchLibraryQuery]
  );

  const supersetLabels = useMemo(
    () => getSupersetLabels(draftRoutine.exerciseAssignments),
    [draftRoutine.exerciseAssignments]
  );

  const updateAssignmentsDraft = (
    updater: (prev: RoutineExercise[]) => RoutineExercise[]
  ) => {
    setValidationError(null);
    setDraftRoutine((prev) => ({
      ...prev,
      exerciseAssignments: normalizeAssignments(updater(prev.exerciseAssignments || [])),
    }));
  };

  const toggleExpandExercise = (assignmentId: string) => {
    haptics.selection();
    setExpandedExIds((prev) => {
      const next = new Set(prev);
      if (next.has(assignmentId)) next.delete(assignmentId);
      else next.add(assignmentId);
      return next;
    });
  };

  const handleMoveExercise = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    const list = draftRoutine.exerciseAssignments || [];
    if (targetIndex < 0 || targetIndex >= list.length) return;
    haptics.medium();
    const copy = [...list];
    [copy[index], copy[targetIndex]] = [copy[targetIndex], copy[index]];
    updateAssignmentsDraft(() => copy);
  };

  const handleRemoveAssignment = async (assignment: RoutineExercise, exName: string) => {
    const proceed = await confirm({
      title: 'Remove Exercise',
      message: `Remove "${exName}" from ${draftRoutine.name}?`,
      isDanger: true,
    });
    if (!proceed) return;

    haptics.warning();
    setExpandedExIds((prev) => {
      const next = new Set(prev);
      next.delete(assignment.id);
      return next;
    });
    setSelectedForSuperset((prev) => {
      const next = new Set(prev);
      next.delete(assignment.id);
      return next;
    });
    updateAssignmentsDraft((prev) => prev.filter((a) => a.id !== assignment.id));
  };

  const handleToggleSupersetSelect = (assignmentId: string) => {
    haptics.selection();
    setSelectedForSuperset((prev) => {
      const next = new Set(prev);
      if (next.has(assignmentId)) next.delete(assignmentId);
      else next.add(assignmentId);
      return next;
    });
  };

  const handleGroupSuperset = () => {
    if (selectedForSuperset.size < 2) return;
    const groupId = `ss-${generateId().slice(0, 8)}`;
    haptics.success();
    updateAssignmentsDraft((prev) =>
      prev.map((a) => (selectedForSuperset.has(a.id) ? { ...a, supersetGroupId: groupId } : a))
    );
    setSelectedForSuperset(new Set());
  };

  const handleUngroupSuperset = (assignmentId: string) => {
    haptics.selection();
    updateAssignmentsDraft((prev) =>
      prev.map((a) => {
        if (a.id !== assignmentId) return a;
        const { supersetGroupId: _drop, ...rest } = a;
        return rest;
      })
    );
  };

  const handleAssignmentField = <K extends keyof RoutineExercise>(
    assignmentId: string,
    field: K,
    value: RoutineExercise[K]
  ) => {
    updateAssignmentsDraft((prev) =>
      prev.map((a) => (a.id === assignmentId ? { ...a, [field]: value } : a))
    );
  };

  const handleSetCountChange = (assignment: RoutineExercise, nextCountRaw: number) => {
    const nextCount = Math.max(1, Math.min(30, nextCountRaw));
    updateAssignmentsDraft((prev) =>
      prev.map((a) => {
        if (a.id !== assignment.id) return a;
        let nextPrescriptions = a.setPrescriptions;
        if (nextPrescriptions && nextPrescriptions.length > 0) {
          if (nextCount > nextPrescriptions.length) {
            const extra = Array.from(
              { length: nextCount - nextPrescriptions.length },
              (_, i): SetPrescription => ({
                id: `sp-${generateId().slice(0, 8)}`,
                order: nextPrescriptions!.length + i,
                type: 'working',
                targetReps: a.prescribedReps,
                restSeconds: a.restSeconds,
              })
            );
            nextPrescriptions = [...nextPrescriptions, ...extra];
          } else {
            nextPrescriptions = nextPrescriptions
              .slice(0, nextCount)
              .map((sp, i) => ({ ...sp, order: i }));
          }
        }
        return {
          ...a,
          prescribedSets: nextCount,
          ...(nextPrescriptions ? { setPrescriptions: nextPrescriptions } : {}),
        };
      })
    );
  };

  const handleToggleCustomizeSets = (assignment: RoutineExercise) => {
    haptics.selection();
    const hasCustom = Boolean(assignment.setPrescriptions && assignment.setPrescriptions.length > 0);
    if (hasCustom) {
      updateAssignmentsDraft((prev) =>
        prev.map((a) => {
          if (a.id !== assignment.id) return a;
          const { setPrescriptions: _drop, ...rest } = a;
          return rest;
        })
      );
      setShowPrescriptionsIds((prev) => {
        const next = new Set(prev);
        next.delete(assignment.id);
        return next;
      });
    } else {
      const count = Math.max(1, assignment.prescribedSets || 3);
      const seeded: SetPrescription[] = Array.from({ length: count }, (_, idx) => ({
        id: `sp-${generateId().slice(0, 8)}`,
        order: idx,
        type: 'working',
        targetReps: assignment.prescribedReps,
        restSeconds: assignment.restSeconds ?? defaultRestSec,
      }));
      handleAssignmentField(assignment.id, 'setPrescriptions', seeded);
      setShowPrescriptionsIds((prev) => {
        const next = new Set(prev);
        next.add(assignment.id);
        return next;
      });
    }
  };

  const handleUpdatePrescription = (
    assignment: RoutineExercise,
    spId: string,
    patch: Partial<SetPrescription>
  ) => {
    const nextList = (assignment.setPrescriptions || []).map((sp) =>
      sp.id === spId ? { ...sp, ...patch } : sp
    );
    handleAssignmentField(assignment.id, 'setPrescriptions', nextList);
  };

  const handleToggleTag = (assignment: RoutineExercise, tag: 'priority' | 'daily') => {
    haptics.selection();
    const current = assignment.tags || [];
    const next = current.includes(tag) ? current.filter((t) => t !== tag) : [...current, tag];
    handleAssignmentField(assignment.id, 'tags', next);
  };

  const handleAddFromLibrary = (def: ExerciseDefinition) => {
    haptics.success();
    const id = `re-${generateId()}`;
    const newAssignment: RoutineExercise = {
      id,
      exerciseDefinitionId: def.id,
      order: draftRoutine.exerciseAssignments.length,
      prescribedSets: 3,
      prescribedReps: '10–12',
      restSeconds: defaultRestSec,
      note: '',
      tags: [],
    };
    setRestTextById((prev) => ({ ...prev, [id]: formatDurationSeconds(defaultRestSec) }));
    updateAssignmentsDraft((prev) => [...prev, newAssignment]);
    setExpandedExIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setIsAddingExercise(false);
  };

  const handleCreateCustomAndAdd = async () => {
    if (!newExName.trim()) return;
    haptics.success();
    const createdDef = await addExerciseDefinition({
      name: newExName.trim(),
      target: MUSCLE_GROUP_LABELS[newExMuscle] || 'General',
      primaryMuscles: [newExMuscle],
      secondaryMuscles: [],
      equipment: [newExEquipment],
      loadMode: newExLoadMode,
      trackingMode: newExTrackingMode,
      instructions: '',
      tags: [],
    });

    const id = `re-${generateId()}`;
    const newAssignment: RoutineExercise = {
      id,
      exerciseDefinitionId: createdDef.id,
      order: draftRoutine.exerciseAssignments.length,
      prescribedSets: Math.max(1, newExSets || 3),
      prescribedReps: newExReps.trim() || '10–12',
      restSeconds: defaultRestSec,
      note: '',
      tags: [],
    };
    setRestTextById((prev) => ({ ...prev, [id]: formatDurationSeconds(defaultRestSec) }));
    updateAssignmentsDraft((prev) => [...prev, newAssignment]);
    setNewExName('');
    setIsAddingExercise(false);
  };

  const validateDraftBeforeSave = (): string | null => {
    if (!draftRoutine.name.trim()) {
      return 'Routine name cannot be empty.';
    }
    for (const a of draftRoutine.exerciseAssignments) {
      const restText = restTextById[a.id];
      if (restText !== undefined && parseDurationToSeconds(restText) === undefined) {
        const meta = defsMap.get(a.exerciseDefinitionId);
        return `Invalid rest duration "${restText}" on ${meta?.name || 'exercise'}. Use e.g. 90s, 2m, or 1:30.`;
      }
      if (a.setPrescriptions) {
        for (let i = 0; i < a.setPrescriptions.length; i++) {
          const sp = a.setPrescriptions[i];
          if (sp.targetWeightKg !== undefined && (sp.targetWeightKg < 0 || !Number.isFinite(sp.targetWeightKg))) {
            return `Set ${i + 1} weight must be >= 0.`;
          }
          if (sp.targetRpe !== undefined && (sp.targetRpe < 1 || sp.targetRpe > 10)) {
            return `Set ${i + 1} RPE must be between 1 and 10.`;
          }
          if (sp.targetRir !== undefined && (sp.targetRir < 0 || sp.targetRir > 10)) {
            return `Set ${i + 1} RIR must be between 0 and 10.`;
          }
          if (sp.restSeconds !== undefined && (sp.restSeconds < 0 || sp.restSeconds > 3600)) {
            return `Set ${i + 1} rest must be between 0 and 3600 seconds.`;
          }
        }
      }
    }
    return null;
  };

  const handleSaveRoutine = async () => {
    const err = validateDraftBeforeSave();
    if (err) {
      haptics.warning();
      setValidationError(err);
      return;
    }
    if (isSaving) return;
    setIsSaving(true);
    setValidationError(null);
    try {
      const normalizedRoutine: Routine = {
        ...draftRoutine,
        name: draftRoutine.name.trim(),
        badge: draftRoutine.badge?.trim() || draftRoutine.type.toUpperCase(),
        description: draftRoutine.description?.trim() || undefined,
        exerciseAssignments: normalizeAssignments(
          draftRoutine.exerciseAssignments.map((a) => {
            const parsedRest =
              restTextById[a.id] !== undefined
                ? parseDurationToSeconds(restTextById[a.id]) ?? a.restSeconds ?? defaultRestSec
                : a.restSeconds ?? defaultRestSec;
            return { ...a, restSeconds: parsedRest };
          })
        ),
      };
      await onSaveRoutine(normalizedRoutine);
      haptics.success();
      showToast({ message: `Saved routine "${normalizedRoutine.name}"`, tone: 'success' });
      setIsEditingMeta(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleDiscard = () => {
    haptics.selection();
    setDraftRoutine(routine);
    const restMap: Record<string, string> = {};
    (routine.exerciseAssignments || []).forEach((a) => {
      restMap[a.id] = formatDurationSeconds(a.restSeconds ?? defaultRestSec);
    });
    setRestTextById(restMap);
    setValidationError(null);
    setIsEditingMeta(false);
  };

  const handleAddRestNote = () => {
    if (!newRestNote.trim()) return;
    haptics.light();
    setDraftRoutine((prev) => ({
      ...prev,
      restNotes: [...(prev.restNotes || []), newRestNote.trim()],
    }));
    setNewRestNote('');
  };

  const handleDeleteRestNote = (index: number) => {
    haptics.warning();
    setDraftRoutine((prev) => ({
      ...prev,
      restNotes: (prev.restNotes || []).filter((_, i) => i !== index),
    }));
  };

  const isRest = draftRoutine.type === 'rest';

  return (
    <Stack spacing="lg">
      {/* Top Header */}
      <div className={cn(EDITOR_HEADER.container, BORDER.standard)}>
        <div className="flex items-center gap-3 flex-wrap">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            icon={<ChevronLeft size={16} />}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
          >
            Back
          </Button>
          <div className={EDITOR_HEADER.divider} />
          <span className={cn(TYPOGRAPHY.label, 'text-zinc-400')}>
            {draftRoutine.type.toUpperCase()} Template
          </span>
          {isDirty && (
            <Badge label="Unsaved Changes" color="amber" variant="subtle" size="sm" />
          )}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {!isRest && (
            <Button
              variant="outline"
              size="sm"
              icon={<Plus size={14} />}
              onClick={() => {
                setIsAddingExercise(true);
                setAddMode('pick');
              }}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Add Exercise
            </Button>
          )}
          <Button
            variant="primary"
            size="sm"
            loading={isSaving}
            disabled={!isDirty}
            icon={<Save size={14} />}
            onClick={handleSaveRoutine}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
          >
            Save Routine
          </Button>
        </div>
      </div>

      {validationError && (
        <Banner variant="destructive" size="compact" title={validationError} />
      )}

      {/* Routine Metadata Card */}
      <Card variant="standard" padding="standard" className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <WorkoutColorIndicator type={draftRoutine.type} size="lg" />
            <div className="space-y-1 min-w-0 flex-1">
              {isEditingMeta ? (
                <div className="space-y-3 pt-1">
                  <Grid cols={1} colsMd={3} gap="sm">
                    <Input
                      size="sm"
                      label="Routine Name"
                      value={draftRoutine.name}
                      onChange={(e) =>
                        setDraftRoutine((prev) => ({ ...prev, name: e.target.value }))
                      }
                      placeholder="Routine Name"
                    />
                    <Input
                      size="sm"
                      label="Badge"
                      value={draftRoutine.badge || ''}
                      onChange={(e) =>
                        setDraftRoutine((prev) => ({ ...prev, badge: e.target.value }))
                      }
                      placeholder="e.g. PUSH A"
                    />
                    <div className="space-y-1">
                      <label className={cn(TYPOGRAPHY.label, 'block')}>Workout Type</label>
                      <DropdownSelect<WorkoutType>
                        ariaLabel="Routine type"
                        value={draftRoutine.type}
                        options={ROUTINE_TYPE_OPTIONS}
                        onChange={(t) => setDraftRoutine((prev) => ({ ...prev, type: t }))}
                      />
                    </div>
                  </Grid>

                  <Textarea
                    label="Description"
                    value={draftRoutine.description || ''}
                    onChange={(e) =>
                      setDraftRoutine((prev) => ({ ...prev, description: e.target.value }))
                    }
                    rows={2}
                    placeholder="Optional notes about focus or pacing..."
                  />

                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setShowCardioEditor((v) => !v);
                        if (!draftRoutine.cardio && !showCardioEditor) {
                          setDraftRoutine((prev) => ({
                            ...prev,
                            cardio: { name: 'Incline Walk', detail: '3.0 mph · 10%', duration: '15m' },
                          }));
                        }
                      }}
                      className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                    >
                      {draftRoutine.cardio ? 'Edit Cardio Finisher' : '+ Add Cardio Finisher'}
                    </Button>

                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setIsEditingMeta(false)}
                      className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                    >
                      Done Editing Header
                    </Button>
                  </div>

                  {showCardioEditor && draftRoutine.cardio && (
                    <Card variant="standard" surface="recessed" padding="compact" className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className={cn(TYPOGRAPHY.label, 'text-zinc-300')}>Cardio Finisher</span>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDraftRoutine((prev) => ({ ...prev, cardio: null }));
                            setShowCardioEditor(false);
                          }}
                          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 text-red-400')}
                        >
                          Remove Finisher
                        </Button>
                      </div>
                      <Grid cols={1} colsMd={3} gap="sm">
                        <Input
                          size="sm"
                          label="Name"
                          value={draftRoutine.cardio.name}
                          onChange={(e) =>
                            setDraftRoutine((prev) => ({
                              ...prev,
                              cardio: prev.cardio ? { ...prev.cardio, name: e.target.value } : null,
                            }))
                          }
                        />
                        <Input
                          size="sm"
                          label="Detail"
                          value={draftRoutine.cardio.detail}
                          onChange={(e) =>
                            setDraftRoutine((prev) => ({
                              ...prev,
                              cardio: prev.cardio ? { ...prev.cardio, detail: e.target.value } : null,
                            }))
                          }
                        />
                        <Input
                          size="sm"
                          label="Duration"
                          value={draftRoutine.cardio.duration}
                          onChange={(e) =>
                            setDraftRoutine((prev) => ({
                              ...prev,
                              cardio: prev.cardio ? { ...prev.cardio, duration: e.target.value } : null,
                            }))
                          }
                        />
                      </Grid>
                    </Card>
                  )}
                </div>
              ) : (
                <>
                  <div className="flex items-center gap-2.5 flex-wrap">
                    <h2 className={cn(TYPOGRAPHY.titleSection, 'text-white text-xl')}>
                      {draftRoutine.name}
                    </h2>
                    <Button
                      variant="ghost"
                      size="icon"
                      icon={<Edit3 size={13} />}
                      className="text-zinc-500 hover:text-white"
                      aria-label="Edit routine title"
                      title="Edit routine title"
                      onClick={() => setIsEditingMeta(true)}
                    />
                  </div>

                  {draftRoutine.description && (
                    <p className={cn(TYPOGRAPHY.bodySecondary, 'break-words')}>
                      {draftRoutine.description}
                    </p>
                  )}

                  <div className="flex items-center gap-2 flex-wrap text-xs text-zinc-400">
                    <Badge
                      label={draftRoutine.badge || draftRoutine.type.toUpperCase()}
                      color={isRest ? 'zinc' : (draftRoutine.type as any)}
                      variant="subtle"
                      size="sm"
                    />
                    <span>·</span>
                    <span className={cn(TYPOGRAPHY.label, 'text-zinc-400')}>
                      {isRest
                        ? 'Recovery Day'
                        : `${draftRoutine.exerciseAssignments.length} Programmed Exercises`}
                    </span>
                    {draftRoutine.cardio && (
                      <>
                        <span>·</span>
                        <span className="text-orange-400 font-mono text-xs font-bold">
                          {draftRoutine.cardio.name} ({draftRoutine.cardio.duration})
                        </span>
                      </>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </Card>

      {/* REST DAY VIEW */}
      {isRest ? (
        <Card variant="standard" surface="recessed" padding="section" className="space-y-6">
          <div className="flex items-center gap-3">
            <div className={cn('p-3 text-zinc-400 border', RADIUS.card, SURFACE.subtle, BORDER.standard)}>
              <Moon size={24} className="text-orange-400" />
            </div>
            <div>
              <h3 className={cn(TYPOGRAPHY.label, 'text-white text-sm font-bold')}>
                Recovery & Regeneration Phase
              </h3>
              <p className={cn(TYPOGRAPHY.body, 'text-xs text-zinc-400')}>
                No heavy resistance training scheduled. Focus on hydration, nutrition targets, and sleep.
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <label className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400 block')}>
              Recovery Protocol Checkpoints
            </label>
            <div className="space-y-2">
              {(draftRoutine.restNotes || []).map((noteItem, idx) => (
                <ListRow
                  key={idx}
                  leading={<Check size={14} className="text-emerald-400 shrink-0" />}
                  content={<span className="break-words">{noteItem}</span>}
                  trailing={
                    <Button
                      variant="ghost"
                      size="icon"
                      icon={<Trash2 size={13} />}
                      className="text-zinc-500 hover:text-red-400"
                      aria-label="Delete rest note"
                      title="Delete rest note"
                      onClick={() => handleDeleteRestNote(idx)}
                    />
                  }
                />
              ))}
            </div>

            <div className="flex gap-2 pt-2">
              <Input
                size="sm"
                placeholder="Add recovery target (e.g. 150g Protein, 3L Water, 8h Sleep)..."
                value={newRestNote}
                onChange={(e) => setNewRestNote(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleAddRestNote();
                }}
              />
              <Button
                variant="secondary"
                size="sm"
                onClick={handleAddRestNote}
                disabled={!newRestNote.trim()}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Add
              </Button>
            </div>
          </div>
        </Card>
      ) : (
        /* ACTIVE ROUTINE: SUPERSET TOOLBAR + ASSIGNMENTS LIST */
        <div className="space-y-3">
          {draftRoutine.exerciseAssignments.length >= 2 && (
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className={cn(TYPOGRAPHY.micro, 'text-zinc-400')}>
                {selectedForSuperset.size >= 2
                  ? `${selectedForSuperset.size} exercises selected for superset`
                  : 'Select 2+ exercises to link as a superset'}
              </span>
              {selectedForSuperset.size >= 2 && (
                <div className="flex items-center gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelectedForSuperset(new Set())}
                    className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                  >
                    Clear Selection
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    icon={<Link2 size={13} />}
                    onClick={handleGroupSuperset}
                    className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                  >
                    Group Superset
                  </Button>
                </div>
              )}
            </div>
          )}

          {draftRoutine.exerciseAssignments.length === 0 ? (
            <Card variant="standard" surface="recessed" padding="section" className="text-center space-y-3">
              <Dumbbell size={32} className="text-zinc-600 mx-auto" />
              <div className={cn(TYPOGRAPHY.label, 'text-zinc-400')}>
                No exercises programmed in this routine
              </div>
              <Button
                variant="primary"
                size="sm"
                icon={<Plus size={14} />}
                onClick={() => {
                  setIsAddingExercise(true);
                  setAddMode('pick');
                }}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Add Your First Exercise
              </Button>
            </Card>
          ) : (
            draftRoutine.exerciseAssignments.map((assignment, index) => {
              const resolvedEx = resolveRoutineExercise(assignment, defsMap);
              const isExpanded = expandedExIds.has(assignment.id);
              const exPanelId = `workout-ex-panel-${assignment.id}`;
              const isFirst = index === 0;
              const isLast = index === draftRoutine.exerciseAssignments.length - 1;
              const isPriority = (assignment.tags || []).includes('priority');
              const isDaily = (assignment.tags || []).includes('daily');
              const supersetLabel = assignment.supersetGroupId
                ? supersetLabels.get(assignment.supersetGroupId)
                : undefined;
              const hasCustomPrescriptions = Boolean(
                assignment.setPrescriptions && assignment.setPrescriptions.length > 0
              );
              const showPrescriptions = showPrescriptionsIds.has(assignment.id);
              const showAlternatives = showAlternativesIds.has(assignment.id);
              const restValue =
                restTextById[assignment.id] ?? formatDurationSeconds(assignment.restSeconds ?? defaultRestSec);
              const altCount = assignment.alternativeExerciseDefinitionIds?.length ?? 0;

              return (
                <div
                  key={assignment.id}
                  data-testid={`routine-assignment-${assignment.id}`}
                  className={cn(
                    SURFACE.default,
                    BORDER.standard,
                    RADIUS.card,
                    'border overflow-hidden',
                    TRANSITION.interactive,
                    isExpanded ? cn(BORDER.interactive, SURFACE.subtle) : BORDER.hover
                  )}
                >
                  {/* COLLAPSED SUMMARY ROW */}
                  <div className="p-3 sm:p-4 flex items-center justify-between gap-2 select-none">
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <Checkbox
                        aria-label={`Select ${resolvedEx.name} for superset`}
                        checked={selectedForSuperset.has(assignment.id)}
                        onChange={() => handleToggleSupersetSelect(assignment.id)}
                      />

                      <button
                        type="button"
                        onClick={() => toggleExpandExercise(assignment.id)}
                        aria-expanded={isExpanded}
                        aria-controls={exPanelId}
                        className={cn(
                          'flex-1 min-w-0 text-left flex items-center gap-3 p-1 -m-1 hover:bg-zinc-800/20',
                          CONTROL_HEIGHT.touchTarget,
                          RADIUS.button,
                          TRANSITION.colors,
                          FOCUS.visible
                        )}
                      >
                        <div
                          className={cn(
                            'w-7 h-7 flex items-center justify-center font-mono text-xs font-bold text-zinc-400 shrink-0 border tabular-nums',
                            RADIUS.badge,
                            SURFACE.recessed,
                            BORDER.standard
                          )}
                        >
                          {index + 1}
                        </div>

                        <div className="space-y-0.5 min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-white text-sm break-words">
                              {resolvedEx.name}
                            </span>
                            {supersetLabel && (
                              <Badge label={supersetLabel} color="indigo" variant="subtle" size="sm" dot={false} />
                            )}
                            {isPriority && (
                              <Badge label="PRIORITY" color="orange" size="sm" dot={false} />
                            )}
                            {isDaily && (
                              <Badge label="DAILY" color="amber" size="sm" dot={false} />
                            )}
                            {hasCustomPrescriptions && (
                              <Badge
                                label={`${assignment.setPrescriptions!.length} CUSTOM SETS`}
                                color="zinc"
                                variant="outline"
                                size="sm"
                                dot={false}
                              />
                            )}
                          </div>

                          <div
                            className={cn(
                              TYPOGRAPHY.label,
                              'text-zinc-400 flex items-center gap-1.5 flex-wrap tabular-nums'
                            )}
                          >
                            <span>
                              {formatMuscleSummary(
                                resolvedEx.primaryMuscles,
                                resolvedEx.secondaryMuscles,
                                resolvedEx.target
                              )}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-zinc-300 font-bold">
                              {assignment.prescribedSets} Sets
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-zinc-300 font-bold">
                              {assignment.prescribedReps} Reps
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="text-zinc-400">{restValue} rest</span>
                          </div>
                        </div>
                      </button>
                    </div>

                    {/* Sibling Reorder + Expand Controls */}
                    <div className="flex items-center gap-1 shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={<ArrowUp size={14} />}
                        disabled={isFirst}
                        onClick={() => handleMoveExercise(index, 'up')}
                        aria-label="Move exercise up"
                        className={cn(
                          "relative after:content-[''] after:absolute after:-inset-y-0.5 after:inset-x-0 text-zinc-500 hover:text-white",
                          isFirst && 'opacity-20 cursor-not-allowed'
                        )}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={<ArrowDown size={14} />}
                        disabled={isLast}
                        onClick={() => handleMoveExercise(index, 'down')}
                        aria-label="Move exercise down"
                        className={cn(
                          "relative after:content-[''] after:absolute after:-inset-y-0.5 after:inset-x-0 text-zinc-500 hover:text-white",
                          isLast && 'opacity-20 cursor-not-allowed'
                        )}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={
                          <ChevronDown
                            size={16}
                            className={cn(
                              'transition-transform duration-200 motion-reduce:transition-none',
                              isExpanded && 'rotate-180'
                            )}
                          />
                        }
                        onClick={() => toggleExpandExercise(assignment.id)}
                        aria-label={isExpanded ? 'Collapse exercise details' : 'Expand exercise details'}
                        aria-expanded={isExpanded}
                        aria-controls={exPanelId}
                        className="relative after:content-[''] after:absolute after:-inset-y-0.5 after:inset-x-0 text-zinc-500 hover:text-zinc-200"
                      />
                    </div>
                  </div>

                  {/* EXPANDED PROGRAMMING PANEL */}
                  <AnimatePresence initial={false}>
                    {isExpanded && (
                      <motion.div
                        id={exPanelId}
                        initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
                        animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
                        exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
                        transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
                        className={cn('overflow-hidden border-t p-4 space-y-4', BORDER.standard, SURFACE.recessed)}
                      >
                        <Grid cols={1} colsMd={3} gap="sm">
                          <div className="space-y-1">
                            <label className={cn(TYPOGRAPHY.label, 'block')}>Sets</label>
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="outline"
                                size="icon"
                                icon={<Minus size={14} />}
                                aria-label="Decrease sets"
                                onClick={() =>
                                  handleSetCountChange(assignment, assignment.prescribedSets - 1)
                                }
                              />
                              <div
                                className={cn(
                                  SURFACE.subtle,
                                  BORDER.standard,
                                  RADIUS.button,
                                  'flex-1 h-11 border flex items-center justify-center font-mono font-bold text-xs text-white tabular-nums'
                                )}
                              >
                                {assignment.prescribedSets}
                              </div>
                              <Button
                                variant="outline"
                                size="icon"
                                icon={<Plus size={14} />}
                                aria-label="Increase sets"
                                onClick={() =>
                                  handleSetCountChange(assignment, assignment.prescribedSets + 1)
                                }
                              />
                            </div>
                          </div>

                          <Input
                            size="sm"
                            label="Rep Range"
                            value={assignment.prescribedReps}
                            placeholder="e.g. 8–10"
                            onChange={(e) =>
                              handleAssignmentField(assignment.id, 'prescribedReps', e.target.value)
                            }
                          />

                          <Input
                            size="sm"
                            label="Rest Target"
                            value={restValue}
                            placeholder="e.g. 90s, 2m, 1:30"
                            error={
                              parseDurationToSeconds(restValue) === undefined
                                ? 'Enter 90s, 2m, or 1:30'
                                : undefined
                            }
                            onChange={(e) => {
                              const raw = e.target.value;
                              setRestTextById((prev) => ({ ...prev, [assignment.id]: raw }));
                              const parsed = parseDurationToSeconds(raw);
                              if (parsed !== undefined) {
                                handleAssignmentField(assignment.id, 'restSeconds', parsed);
                              }
                            }}
                          />
                        </Grid>

                        <Input
                          size="sm"
                          label="Execution Cues & Notes"
                          value={assignment.note || ''}
                          placeholder="e.g. 45° elbow tuck; pause 1s at stretch."
                          onChange={(e) =>
                            handleAssignmentField(assignment.id, 'note', e.target.value)
                          }
                        />

                        {/* Progressive Disclosure: Per-Set Prescriptions & Alternatives & Superset */}
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            variant={hasCustomPrescriptions ? 'secondary' : 'outline'}
                            size="sm"
                            icon={<Layers size={12} />}
                            onClick={() => handleToggleCustomizeSets(assignment)}
                            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                          >
                            {hasCustomPrescriptions
                              ? 'Use Uniform Working Sets'
                              : 'Customize Individual Sets'}
                          </Button>

                          {hasCustomPrescriptions && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setShowPrescriptionsIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(assignment.id)) next.delete(assignment.id);
                                  else next.add(assignment.id);
                                  return next;
                                })
                              }
                              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                            >
                              {showPrescriptions ? 'Hide Set Table' : 'Show Set Table'}
                            </Button>
                          )}

                          <Button
                            variant={altCount > 0 ? 'secondary' : 'outline'}
                            size="sm"
                            icon={<Shuffle size={12} />}
                            onClick={() =>
                              setShowAlternativesIds((prev) => {
                                const next = new Set(prev);
                                if (next.has(assignment.id)) next.delete(assignment.id);
                                else next.add(assignment.id);
                                return next;
                              })
                            }
                            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                          >
                            Alternatives{altCount > 0 ? ` (${altCount})` : ''}
                          </Button>

                          {assignment.supersetGroupId && (
                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<Unlink size={12} />}
                              onClick={() => handleUngroupSuperset(assignment.id)}
                              className={cn(
                                CONTROL_HEIGHT.touchTarget,
                                'sm:min-h-[32px] sm:min-w-0 text-zinc-400 hover:text-white'
                              )}
                            >
                              Ungroup Superset
                            </Button>
                          )}
                        </div>

                        {/* Per-Set Prescription Table */}
                        {hasCustomPrescriptions && showPrescriptions && (
                          <Card variant="standard" surface="subtle" padding="compact" className="space-y-2.5">
                            <span className={cn(TYPOGRAPHY.label, 'block text-zinc-200')}>
                              Per-Set Prescription Targets ({weightUnitLabel})
                            </span>
                            <div className="space-y-2">
                              {(assignment.setPrescriptions || []).map((sp, spIdx) => {
                                const displayWeight =
                                  sp.targetWeightKg !== undefined
                                    ? String(
                                        roundWeightForDisplay(
                                          convertWeightForDisplay(sp.targetWeightKg, unitSystem),
                                          1
                                        )
                                      )
                                    : '';
                                return (
                                  <div
                                    key={sp.id}
                                    className={cn(
                                      'p-2 border space-y-2',
                                      SURFACE.recessed,
                                      BORDER.subtle,
                                      RADIUS.button
                                    )}
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span className={cn(TYPOGRAPHY.micro, 'text-zinc-400')}>
                                        SET {spIdx + 1}
                                      </span>
                                      <div className="w-36">
                                        <DropdownSelect<SetType>
                                          ariaLabel={`Set ${spIdx + 1} type`}
                                          value={sp.type}
                                          options={SET_TYPE_OPTIONS}
                                          onChange={(val) =>
                                            handleUpdatePrescription(assignment, sp.id, { type: val })
                                          }
                                        />
                                      </div>
                                    </div>

                                    <Grid cols={2} colsMd={5} gap="xs">
                                      <Input
                                        size="sm"
                                        label="Reps"
                                        placeholder="e.g. 8–10"
                                        value={sp.targetReps || ''}
                                        onChange={(e) =>
                                          handleUpdatePrescription(assignment, sp.id, {
                                            targetReps: e.target.value,
                                          })
                                        }
                                      />
                                      {resolvedEx.trackingMode === 'duration' ? (
                                        <Input
                                          size="sm"
                                          label="Target (sec)"
                                          type="number"
                                          step="1"
                                          min={0}
                                          placeholder="sec"
                                          value={sp.targetDurationSeconds ?? ''}
                                          onChange={(e) => {
                                            const raw = e.target.value;
                                            if (!raw.trim()) {
                                              handleUpdatePrescription(assignment, sp.id, {
                                                targetDurationSeconds: undefined,
                                              });
                                              return;
                                            }
                                            const val = Number(raw);
                                            if (Number.isFinite(val) && val >= 0) {
                                              handleUpdatePrescription(assignment, sp.id, {
                                                targetDurationSeconds: Math.round(val),
                                              });
                                            }
                                          }}
                                        />
                                      ) : resolvedEx.trackingMode === 'distance' ? (
                                        <Input
                                          size="sm"
                                          label={`Target (${distanceUnit})`}
                                          type="number"
                                          step="0.05"
                                          min={0}
                                          placeholder={distanceUnit}
                                          value={
                                            sp.targetDistanceMeters !== undefined
                                              ? String(
                                                  Math.round(
                                                    convertDistanceForDisplay(sp.targetDistanceMeters, distanceUnit) * 100
                                                  ) / 100
                                                )
                                              : ''
                                          }
                                          onChange={(e) => {
                                            const raw = e.target.value;
                                            if (!raw.trim()) {
                                              handleUpdatePrescription(assignment, sp.id, {
                                                targetDistanceMeters: undefined,
                                              });
                                              return;
                                            }
                                            const val = Number(raw);
                                            if (Number.isFinite(val) && val >= 0) {
                                              handleUpdatePrescription(assignment, sp.id, {
                                                targetDistanceMeters: Math.round(
                                                  convertDistanceInputToMeters(val, distanceUnit)
                                                ),
                                              });
                                            }
                                          }}
                                        />
                                      ) : (
                                        <Input
                                          size="sm"
                                          label={
                                            resolvedEx.loadMode === 'bodyweight'
                                              ? `Optional Load (${weightUnitLabel})`
                                              : `Target (${weightUnitLabel})`
                                          }
                                          type="number"
                                          step="0.5"
                                          min={0}
                                          placeholder={resolvedEx.loadMode === 'bodyweight' ? `opt. ${weightUnitLabel}` : weightUnitLabel}
                                          value={displayWeight}
                                          onChange={(e) => {
                                            const raw = e.target.value;
                                            if (!raw.trim()) {
                                              handleUpdatePrescription(assignment, sp.id, {
                                                targetWeightKg: undefined,
                                              });
                                              return;
                                            }
                                            const val = Number(raw);
                                            if (Number.isFinite(val)) {
                                              handleUpdatePrescription(assignment, sp.id, {
                                                targetWeightKg:
                                                  Math.round(
                                                    convertWeightInputToKg(val, unitSystem) * 1000
                                                  ) / 1000,
                                              });
                                            }
                                          }}
                                        />
                                      )}
                                      <Input
                                        size="sm"
                                        label="RPE (1–10)"
                                        type="number"
                                        step="0.5"
                                        min={1}
                                        max={10}
                                        placeholder="8"
                                        value={sp.targetRpe ?? ''}
                                        onChange={(e) => {
                                          const raw = e.target.value;
                                          handleUpdatePrescription(assignment, sp.id, {
                                            targetRpe: raw.trim() ? Number(raw) : undefined,
                                          });
                                        }}
                                      />
                                      <Input
                                        size="sm"
                                        label="RIR (0–10)"
                                        type="number"
                                        min={0}
                                        max={10}
                                        placeholder="2"
                                        value={sp.targetRir ?? ''}
                                        onChange={(e) => {
                                          const raw = e.target.value;
                                          handleUpdatePrescription(assignment, sp.id, {
                                            targetRir: raw.trim() ? Number(raw) : undefined,
                                          });
                                        }}
                                      />
                                      <Input
                                        size="sm"
                                        label="Tempo"
                                        placeholder="3-1-1-0"
                                        value={sp.tempo ?? ''}
                                        onChange={(e) =>
                                          handleUpdatePrescription(assignment, sp.id, {
                                            tempo: e.target.value || undefined,
                                          })
                                        }
                                      />
                                    </Grid>
                                  </div>
                                );
                              })}
                            </div>
                          </Card>
                        )}

                        {/* Alternatives Picker */}
                        {showAlternatives && (
                          <ExerciseAlternativePicker
                            definitions={exerciseDefinitions}
                            excludeDefinitionId={assignment.exerciseDefinitionId}
                            selectedAlternativeIds={assignment.alternativeExerciseDefinitionIds || []}
                            onChange={(ids) =>
                              handleAssignmentField(
                                assignment.id,
                                'alternativeExerciseDefinitionIds',
                                ids.length > 0 ? ids : undefined
                              )
                            }
                          />
                        )}

                        {/* Bottom Tags & Deep Prescription / Remove */}
                        <div
                          className={cn(
                            'flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t',
                            BORDER.subtle
                          )}
                        >
                          <div className="flex flex-wrap items-center gap-2">
                            <ToggleChip
                              selected={isPriority}
                              color="orange"
                              onClick={() => handleToggleTag(assignment, 'priority')}
                            >
                              {isPriority ? '★ Priority Item' : '+ Mark Priority'}
                            </ToggleChip>
                            <ToggleChip
                              selected={isDaily}
                              color="amber"
                              onClick={() => handleToggleTag(assignment, 'daily')}
                            >
                              {isDaily ? 'Daily High-Frequency' : '+ Mark Daily'}
                            </ToggleChip>
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              icon={<Edit3 size={12} />}
                              onClick={() => onOpenExerciseEditor(assignment, resolvedEx)}
                              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                            >
                              Edit Prescription →
                            </Button>

                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<Trash2 size={13} />}
                              className={cn(
                                CONTROL_HEIGHT.touchTarget,
                                'sm:min-h-[32px] sm:min-w-0 text-zinc-500 hover:text-red-400'
                              )}
                              onClick={() => handleRemoveAssignment(assignment, resolvedEx.name)}
                            >
                              Remove
                            </Button>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* ADD EXERCISE DRAWER */}
      {isAddingExercise && (
        <Card variant="standard" surface="recessed" accent="orange" padding="standard" className="space-y-4">
          <div className={cn('flex items-center justify-between border-b pb-3', BORDER.standard)}>
            <h3 className={cn(TYPOGRAPHY.label, 'text-white text-xs font-bold flex items-center gap-2')}>
              <Plus size={14} className="text-orange-500" />
              Add Exercise to {draftRoutine.name}
            </h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsAddingExercise(false)}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Cancel
            </Button>
          </div>

          <SegmentedControl<'pick' | 'new'>
            value={addMode}
            onChange={setAddMode}
            accent="orange"
            options={[
              {
                value: 'pick',
                label: `Choose from Active Library (${activeLibraryDefs.length})`,
              },
              { value: 'new', label: '+ Create New Custom' },
            ]}
          />

          {addMode === 'pick' ? (
            <div className="space-y-3">
              <Input
                size="sm"
                placeholder="Search active exercises by name, alias, muscle, or equipment..."
                value={searchLibraryQuery}
                onChange={(e) => setSearchLibraryQuery(e.target.value)}
              />

              <div className="max-h-60 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
                {activeLibraryDefs.length === 0 ? (
                  <div className="p-4 text-center text-xs text-zinc-400 font-mono">
                    No matching active exercises found in library.
                  </div>
                ) : (
                  activeLibraryDefs.map((def) => (
                    <div
                      key={def.id}
                      className={cn(
                        SURFACE.subtle,
                        BORDER.standard,
                        RADIUS.button,
                        'p-2.5 border flex items-center justify-between gap-2',
                        TRANSITION.interactive
                      )}
                    >
                      <div className="space-y-0.5 min-w-0 pr-2">
                        <div className="text-xs font-bold text-white break-words">{def.name}</div>
                        <div className={cn(TYPOGRAPHY.micro, 'text-zinc-400 break-words')}>
                          {formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, def.target)}
                          {def.equipment?.length ? ` · ${formatEquipmentSummary(def.equipment, def.customEquipment)}` : ''}
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Plus size={12} />}
                        onClick={() => handleAddFromLibrary(def)}
                        className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0 shrink-0')}
                      >
                        Add
                      </Button>
                    </div>
                  ))
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <Grid cols={1} colsMd={2} gap="sm">
                <Input
                  label="Exercise Name"
                  placeholder="e.g. Dumbbell Hammer Curl"
                  value={newExName}
                  onChange={(e) => setNewExName(e.target.value)}
                  required
                />
                <div className="space-y-1">
                  <label className={cn(TYPOGRAPHY.label, 'block')}>Primary Muscle</label>
                  <DropdownSelect<MuscleGroup>
                    ariaLabel="New exercise primary muscle"
                    value={newExMuscle}
                    options={MUSCLE_OPTIONS}
                    onChange={setNewExMuscle}
                  />
                </div>
                <div className="space-y-1">
                  <label className={cn(TYPOGRAPHY.label, 'block')}>Equipment</label>
                  <DropdownSelect<EquipmentCategory>
                    ariaLabel="New exercise equipment"
                    value={newExEquipment}
                    options={EQUIPMENT_OPTIONS}
                    onChange={setNewExEquipment}
                  />
                </div>
                <div className="space-y-1">
                  <label className={cn(TYPOGRAPHY.label, 'block')}>Load Mode</label>
                  <DropdownSelect<ExerciseLoadMode>
                    ariaLabel="New exercise load mode"
                    value={newExLoadMode}
                    options={LOAD_MODE_OPTIONS}
                    onChange={setNewExLoadMode}
                  />
                </div>
                <div className="space-y-1">
                  <label className={cn(TYPOGRAPHY.label, 'block')}>Tracking Mode</label>
                  <DropdownSelect<ExerciseTrackingMode>
                    ariaLabel="New exercise tracking mode"
                    value={newExTrackingMode}
                    options={TRACKING_OPTIONS}
                    onChange={setNewExTrackingMode}
                  />
                </div>
                <Input
                  label="Initial Sets"
                  type="number"
                  min={1}
                  max={30}
                  value={newExSets}
                  onChange={(e) => setNewExSets(parseInt(e.target.value, 10) || 3)}
                />
                <Input
                  label="Initial Rep Range"
                  value={newExReps}
                  placeholder="e.g. 10–12"
                  onChange={(e) => setNewExReps(e.target.value)}
                />
              </Grid>

              <div className="flex justify-end gap-2 pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setIsAddingExercise(false)}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!newExName.trim()}
                  onClick={handleCreateCustomAndAdd}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                >
                  Create & Add Exercise
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Unsaved Footer */}
      {isDirty && (
        <Card
          variant="featured"
          padding="compact"
          className="flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <span className={cn(TYPOGRAPHY.caption, 'text-zinc-200')}>
            Unsaved routine changes in <strong>{draftRoutine.name}</strong>.
          </span>
          <div className="flex items-center gap-2 justify-end">
            <Button
              variant="ghost"
              size="sm"
              onClick={handleDiscard}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Discard
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={isSaving}
              icon={<Save size={13} />}
              onClick={handleSaveRoutine}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Save Routine
            </Button>
          </div>
        </Card>
      )}
    </Stack>
  );
};
