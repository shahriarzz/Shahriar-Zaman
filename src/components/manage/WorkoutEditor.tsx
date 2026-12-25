import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useReducedMotion } from 'motion/react';
import {
  ChevronLeft,
  Plus,
  Dumbbell,
  Save,
  Link2,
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
} from '../../types/fitness';
import { useConfirm } from '../../context/ConfirmContext';
import { useFitness } from '../../context/FitnessContext';
import { generateId } from '../../utils/generateId';
import { MUSCLE_GROUP_LABELS } from '../../utils/muscleIntelligence';
import {
  createExerciseDefinitionMap,
  filterExerciseDefinitions,
  resolveRoutineExercise,
} from '../../utils/exerciseResolver';
import {
  DEFAULT_REST_SECONDS,
  DEFAULT_USER_PREFERENCES,
  formatDurationSeconds,
  getWeightUnitLabel,
  parseDurationToSeconds,
} from '../../utils/unitConversion';
import { haptics } from '../../utils/haptics';
import {
  Banner,
  Card,
  Button,
  Badge,
  Stack,
  showToast,
  TYPOGRAPHY,
  BORDER,
  EDITOR_HEADER,
  CONTROL_HEIGHT,
} from '../ui';
import { cn, resolveReducedMotion } from '../../lib/utils';
import { RoutineMetaCard } from './RoutineMetaCard';
import { RestDayProtocolCard } from './RestDayProtocolCard';
import { RoutineAssignmentCard } from './RoutineAssignmentCard';
import { AddExercisePanel } from './AddExercisePanel';
import {
  DEFAULT_ASSIGNMENT_SETS,
  buildRestTextMap,
  clampAssignmentSetCount,
  getSupersetLabels,
  normalizeAssignments,
  normalizeRoutineForSave,
  resizeSetPrescriptions,
  validateNewAssignmentSetCount,
  validateRoutineDraft,
} from './workoutEditorHelpers';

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
  const shouldReduceMotion = resolveReducedMotion(useReducedMotion());

  const unitSystem = appState?.preferences?.unitSystem ?? DEFAULT_USER_PREFERENCES.unitSystem;
  const distanceUnit = appState?.preferences?.distanceUnit ?? (unitSystem === 'imperial' ? 'mi' : 'km');
  const defaultRestSec = appState?.preferences?.defaultRestSeconds ?? DEFAULT_REST_SECONDS;
  const weightUnitLabel = getWeightUnitLabel(unitSystem);

  const [draftRoutine, setDraftRoutine] = useState<Routine>(routine);
  const [isSaving, setIsSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [isCreatingExercise, setIsCreatingExercise] = useState(false);
  const [createExerciseError, setCreateExerciseError] = useState<string | null>(null);

  const [expandedExIds, setExpandedExIds] = useState<Set<string>>(new Set());
  const [showPrescriptionsIds, setShowPrescriptionsIds] = useState<Set<string>>(new Set());
  const [showAlternativesIds, setShowAlternativesIds] = useState<Set<string>>(new Set());
  const [restTextById, setRestTextById] = useState<Record<string, string>>(() =>
    buildRestTextMap(routine.exerciseAssignments, defaultRestSec)
  );
  const [selectedForSuperset, setSelectedForSuperset] = useState<Set<string>>(new Set());

  const [isAddingExercise, setIsAddingExercise] = useState(false);
  const [addMode, setAddMode] = useState<'pick' | 'new'>('pick');
  const [searchLibraryQuery, setSearchLibraryQuery] = useState('');
  const [newExName, setNewExName] = useState('');
  const [newExMuscle, setNewExMuscle] = useState<MuscleGroup>('chest');
  const [newExEquipment, setNewExEquipment] = useState<EquipmentCategory>('barbell');
  const [newExLoadMode, setNewExLoadMode] = useState<ExerciseLoadMode>('external');
  const [newExTrackingMode, setNewExTrackingMode] = useState<ExerciseTrackingMode>('weight_reps');
  const [newExSets, setNewExSets] = useState(DEFAULT_ASSIGNMENT_SETS);
  const [newExReps, setNewExReps] = useState('10–12');

  const [isEditingMeta, setIsEditingMeta] = useState(false);
  const [newRestNote, setNewRestNote] = useState('');
  const [showCardioEditor, setShowCardioEditor] = useState(Boolean(routine.cardio));

  const isMountedRef = useRef(true);
  const draftGenerationRef = useRef(0);
  const saveInFlightRef = useRef(false);
  const createExerciseInFlightRef = useRef(false);
  const lastRoutineIdRef = useRef(routine.id);
  const justSavedRef = useRef(false);
  const createdExerciseIdsInDraftRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      draftGenerationRef.current += 1;
    };
  }, []);

  const isDirty = useMemo(
    () => JSON.stringify(draftRoutine) !== JSON.stringify(routine),
    [draftRoutine, routine]
  );
  const isDirtyRef = useRef(isDirty);
  isDirtyRef.current = isDirty;

  useEffect(() => {
    const routineSwitched = lastRoutineIdRef.current !== routine.id;
    const allowRefresh = routineSwitched || !isDirtyRef.current || justSavedRef.current;
    lastRoutineIdRef.current = routine.id;
    justSavedRef.current = false;
    if (!allowRefresh) return;

    if (routineSwitched) {
      draftGenerationRef.current += 1;
      createExerciseInFlightRef.current = false;
      setIsCreatingExercise(false);
    }

    setDraftRoutine(routine);
    setRestTextById(buildRestTextMap(routine.exerciseAssignments, defaultRestSec));
    if (routineSwitched) {
      setExpandedExIds(new Set());
      setShowPrescriptionsIds(new Set());
      setShowAlternativesIds(new Set());
      setSelectedForSuperset(new Set());
      setIsAddingExercise(false);
      setIsEditingMeta(false);
      setCreateExerciseError(null);
      setShowCardioEditor(Boolean(routine.cardio));
      setNewRestNote('');
      createdExerciseIdsInDraftRef.current.clear();
    }
    setValidationError(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routine.id, routine.updatedAt]);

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

  const handleRestTextChange = (assignmentId: string, raw: string) => {
    setRestTextById((prev) => ({ ...prev, [assignmentId]: raw }));
    const parsed = parseDurationToSeconds(raw);
    if (parsed !== undefined) {
      handleAssignmentField(assignmentId, 'restSeconds', parsed);
    }
  };

  const handleSetCountChange = (assignment: RoutineExercise, nextCountRaw: number) => {
    const nextCount = clampAssignmentSetCount(nextCountRaw, DEFAULT_ASSIGNMENT_SETS);
    updateAssignmentsDraft((prev) =>
      prev.map((a) => {
        if (a.id !== assignment.id) return a;
        const nextPrescriptions = resizeSetPrescriptions(a, nextCount, generateId);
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
      const count = clampAssignmentSetCount(assignment.prescribedSets, DEFAULT_ASSIGNMENT_SETS);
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
      prescribedSets: DEFAULT_ASSIGNMENT_SETS,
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
    if (createExerciseInFlightRef.current || isCreatingExercise) return;

    const trimmedName = newExName.trim();
    if (!trimmedName) {
      setCreateExerciseError('Exercise name is required.');
      return;
    }

    const setValidation = validateNewAssignmentSetCount(newExSets);
    if (!setValidation.ok) {
      haptics.warning();
      setCreateExerciseError(setValidation.error);
      return;
    }

    const capturedRoutineId = lastRoutineIdRef.current;
    const capturedGeneration = draftGenerationRef.current;
    const capturedReps = newExReps.trim() || '10–12';
    const capturedSets = setValidation.sets;

    createExerciseInFlightRef.current = true;
    setIsCreatingExercise(true);
    setCreateExerciseError(null);
    try {
      const createdDef = await addExerciseDefinition({
        name: trimmedName,
        target: MUSCLE_GROUP_LABELS[newExMuscle] || 'General',
        primaryMuscles: [newExMuscle],
        secondaryMuscles: [],
        equipment: [newExEquipment],
        loadMode: newExLoadMode,
        trackingMode: newExTrackingMode,
        instructions: '',
        tags: [],
      });

      const isStale =
        !isMountedRef.current ||
        lastRoutineIdRef.current !== capturedRoutineId ||
        draftGenerationRef.current !== capturedGeneration;
      if (isStale) {
        return;
      }

      createdExerciseIdsInDraftRef.current.add(createdDef.id);
      const id = `re-${generateId()}`;
      const newAssignment: RoutineExercise = {
        id,
        exerciseDefinitionId: createdDef.id,
        order: draftRoutine.exerciseAssignments.length,
        prescribedSets: capturedSets,
        prescribedReps: capturedReps,
        restSeconds: defaultRestSec,
        note: '',
        tags: [],
      };
      setRestTextById((prev) => ({ ...prev, [id]: formatDurationSeconds(defaultRestSec) }));
      updateAssignmentsDraft((prev) => [...prev, newAssignment]);
      haptics.success();
      setNewExName('');
      setNewExSets(DEFAULT_ASSIGNMENT_SETS);
      setNewExReps('10–12');
      setCreateExerciseError(null);
      setIsAddingExercise(false);
    } catch (error: unknown) {
      const isStale =
        !isMountedRef.current ||
        lastRoutineIdRef.current !== capturedRoutineId ||
        draftGenerationRef.current !== capturedGeneration;
      if (isStale) {
        return;
      }
      haptics.warning();
      const message =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : 'Failed to create exercise definition. Please review the details and try again.';
      setCreateExerciseError(message);
    } finally {
      const isCurrentGeneration =
        lastRoutineIdRef.current === capturedRoutineId &&
        draftGenerationRef.current === capturedGeneration;
      if (isCurrentGeneration) {
        createExerciseInFlightRef.current = false;
        if (isMountedRef.current) {
          setIsCreatingExercise(false);
        }
      }
    }
  };

  const handleSaveRoutine = async () => {
    if (saveInFlightRef.current || isSaving) return;

    const err = validateRoutineDraft(draftRoutine, restTextById, defsMap);
    if (err) {
      haptics.warning();
      setValidationError(err);
      return;
    }

    const capturedRoutineId = lastRoutineIdRef.current;
    const capturedGeneration = draftGenerationRef.current;

    saveInFlightRef.current = true;
    setIsSaving(true);
    setValidationError(null);
    try {
      const normalizedRoutine = normalizeRoutineForSave(draftRoutine, restTextById, defaultRestSec);
      await onSaveRoutine(normalizedRoutine);
      const isCurrent =
        isMountedRef.current &&
        lastRoutineIdRef.current === capturedRoutineId &&
        draftGenerationRef.current === capturedGeneration;
      if (!isCurrent) {
        return;
      }
      justSavedRef.current = true;
      createdExerciseIdsInDraftRef.current.clear();
      haptics.success();
      showToast({ message: `Saved routine "${normalizedRoutine.name}"`, tone: 'success' });
      setIsEditingMeta(false);
    } catch (error: unknown) {
      const isCurrent =
        isMountedRef.current &&
        lastRoutineIdRef.current === capturedRoutineId &&
        draftGenerationRef.current === capturedGeneration;
      if (!isCurrent) {
        return;
      }
      haptics.warning();
      const message =
        error instanceof Error && error.message.trim()
          ? error.message.trim()
          : 'Failed to save routine changes. Your draft has been preserved.';
      setValidationError(message);
    } finally {
      saveInFlightRef.current = false;
      if (isMountedRef.current) {
        setIsSaving(false);
      }
    }
  };

  const handleDiscard = () => {
    if (saveInFlightRef.current) return;
    haptics.selection();
    draftGenerationRef.current += 1;
    createExerciseInFlightRef.current = false;
    setIsCreatingExercise(false);
    setIsAddingExercise(false);
    const retainedLibraryCount = createdExerciseIdsInDraftRef.current.size;
    createdExerciseIdsInDraftRef.current.clear();
    setDraftRoutine(routine);
    setRestTextById(buildRestTextMap(routine.exerciseAssignments, defaultRestSec));
    setValidationError(null);
    setCreateExerciseError(null);
    setIsEditingMeta(false);
    if (retainedLibraryCount > 0) {
      showToast({
        message: `Routine changes discarded. ${retainedLibraryCount} newly created exercise${retainedLibraryCount === 1 ? ' remains' : 's remain'} in your Exercise Library.`,
        tone: 'info',
      });
    }
  };

  const handleBackClick = async () => {
    if (saveInFlightRef.current) return;
    if (isDirty) {
      const discard = await confirm({
        title: 'Discard Unsaved Changes',
        message: `Leave "${draftRoutine.name}" without saving your routine changes?`,
        isDanger: true,
      });
      if (!discard || saveInFlightRef.current) return;
    }
    onBack();
  };

  const handleOpenExerciseEditorClick = async (
    assignment: RoutineExercise,
    resolved: ResolvedRoutineExercise
  ) => {
    if (saveInFlightRef.current) return;
    if (isDirty) {
      const discard = await confirm({
        title: 'Discard Unsaved Routine Changes',
        message: `Opening the prescription editor for "${resolved.name}" will discard unsaved edits in "${draftRoutine.name}". Continue without saving?`,
        isDanger: true,
      });
      if (!discard || saveInFlightRef.current) return;
    }
    onOpenExerciseEditor(assignment, resolved);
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
            disabled={isSaving}
            onClick={handleBackClick}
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
              disabled={isSaving}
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
            disabled={!isDirty || isSaving}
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

      <RoutineMetaCard
        draftRoutine={draftRoutine}
        isRest={isRest}
        isEditingMeta={isEditingMeta}
        showCardioEditor={showCardioEditor}
        onSetEditingMeta={setIsEditingMeta}
        onSetShowCardioEditor={setShowCardioEditor}
        onUpdateRoutine={setDraftRoutine}
      />

      {isRest ? (
        <RestDayProtocolCard
          restNotes={draftRoutine.restNotes || []}
          newRestNote={newRestNote}
          onNewRestNoteChange={setNewRestNote}
          onAddRestNote={handleAddRestNote}
          onDeleteRestNote={handleDeleteRestNote}
        />
      ) : (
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
                disabled={isSaving}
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
              const restValue =
                restTextById[assignment.id] ?? formatDurationSeconds(assignment.restSeconds ?? defaultRestSec);
              return (
                <RoutineAssignmentCard
                  key={assignment.id}
                  assignment={assignment}
                  index={index}
                  resolvedEx={resolvedEx}
                  exerciseDefinitions={exerciseDefinitions}
                  isExpanded={expandedExIds.has(assignment.id)}
                  isFirst={index === 0}
                  isLast={index === draftRoutine.exerciseAssignments.length - 1}
                  isSelectedForSuperset={selectedForSuperset.has(assignment.id)}
                  supersetLabel={
                    assignment.supersetGroupId ? supersetLabels.get(assignment.supersetGroupId) : undefined
                  }
                  showPrescriptions={showPrescriptionsIds.has(assignment.id)}
                  showAlternatives={showAlternativesIds.has(assignment.id)}
                  restValue={restValue}
                  unitSystem={unitSystem}
                  distanceUnit={distanceUnit}
                  weightUnitLabel={weightUnitLabel}
                  shouldReduceMotion={shouldReduceMotion}
                  onToggleSupersetSelect={handleToggleSupersetSelect}
                  onToggleExpand={toggleExpandExercise}
                  onMove={handleMoveExercise}
                  onSetCountChange={handleSetCountChange}
                  onFieldChange={handleAssignmentField}
                  onRestTextChange={handleRestTextChange}
                  onToggleCustomizeSets={handleToggleCustomizeSets}
                  onToggleShowPrescriptions={(id) =>
                    setShowPrescriptionsIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                  onToggleShowAlternatives={(id) =>
                    setShowAlternativesIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(id)) next.delete(id);
                      else next.add(id);
                      return next;
                    })
                  }
                  onUngroupSuperset={handleUngroupSuperset}
                  onUpdatePrescription={handleUpdatePrescription}
                  onToggleTag={handleToggleTag}
                  onOpenExerciseEditor={handleOpenExerciseEditorClick}
                  onRemove={handleRemoveAssignment}
                />
              );
            })
          )}
        </div>
      )}

      {isAddingExercise && (
        <AddExercisePanel
          routineName={draftRoutine.name}
          addMode={addMode}
          activeLibraryDefs={activeLibraryDefs}
          searchLibraryQuery={searchLibraryQuery}
          newExName={newExName}
          newExMuscle={newExMuscle}
          newExEquipment={newExEquipment}
          newExLoadMode={newExLoadMode}
          newExTrackingMode={newExTrackingMode}
          newExSets={newExSets}
          newExReps={newExReps}
          isCreatingExercise={isCreatingExercise}
          createExerciseError={createExerciseError}
          onAddModeChange={(mode) => {
            setCreateExerciseError(null);
            setAddMode(mode);
          }}
          onSearchQueryChange={setSearchLibraryQuery}
          onNewExNameChange={(val) => {
            setCreateExerciseError(null);
            setNewExName(val);
          }}
          onNewExMuscleChange={setNewExMuscle}
          onNewExEquipmentChange={setNewExEquipment}
          onNewExLoadModeChange={setNewExLoadMode}
          onNewExTrackingModeChange={setNewExTrackingMode}
          onNewExSetsChange={(val) => {
            setCreateExerciseError(null);
            setNewExSets(val);
          }}
          onNewExRepsChange={setNewExReps}
          onClose={() => {
            if (isCreatingExercise) return;
            setCreateExerciseError(null);
            setIsAddingExercise(false);
          }}
          onAddFromLibrary={handleAddFromLibrary}
          onCreateCustomAndAdd={handleCreateCustomAndAdd}
        />
      )}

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
              disabled={isSaving}
              onClick={handleDiscard}
              className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
            >
              Discard
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={isSaving}
              disabled={isSaving}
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
