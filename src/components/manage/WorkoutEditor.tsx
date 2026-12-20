import React, { useState, useEffect, useMemo } from 'react';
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
import { cn } from '../../lib/utils';
import { RoutineMetaCard } from './RoutineMetaCard';
import { RestDayProtocolCard } from './RestDayProtocolCard';
import { RoutineAssignmentCard } from './RoutineAssignmentCard';
import { AddExercisePanel } from './AddExercisePanel';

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

  const [draftRoutine, setDraftRoutine] = useState<Routine>(routine);
  const [isSaving, setIsSaving] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);

  const [expandedExIds, setExpandedExIds] = useState<Set<string>>(new Set());
  const [showPrescriptionsIds, setShowPrescriptionsIds] = useState<Set<string>>(new Set());
  const [showAlternativesIds, setShowAlternativesIds] = useState<Set<string>>(new Set());
  const [restTextById, setRestTextById] = useState<Record<string, string>>({});
  const [selectedForSuperset, setSelectedForSuperset] = useState<Set<string>>(new Set());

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

  const [isEditingMeta, setIsEditingMeta] = useState(false);
  const [newRestNote, setNewRestNote] = useState('');
  const [showCardioEditor, setShowCardioEditor] = useState(Boolean(routine.cardio));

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

  const handleRestTextChange = (assignmentId: string, raw: string) => {
    setRestTextById((prev) => ({ ...prev, [assignmentId]: raw }));
    const parsed = parseDurationToSeconds(raw);
    if (parsed !== undefined) {
      handleAssignmentField(assignmentId, 'restSeconds', parsed);
    }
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

  const handleBackClick = async () => {
    if (isDirty) {
      const discard = await confirm({
        title: 'Discard Unsaved Changes',
        message: `Leave "${draftRoutine.name}" without saving your routine changes?`,
        isDanger: true,
      });
      if (!discard) return;
    }
    onBack();
  };

  const handleOpenExerciseEditorClick = async (
    assignment: RoutineExercise,
    resolved: ResolvedRoutineExercise
  ) => {
    if (isDirty) {
      const discard = await confirm({
        title: 'Discard Unsaved Routine Changes',
        message: `Opening the prescription editor for "${resolved.name}" will discard unsaved edits in "${draftRoutine.name}". Continue without saving?`,
        isDanger: true,
      });
      if (!discard) return;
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
          onAddModeChange={setAddMode}
          onSearchQueryChange={setSearchLibraryQuery}
          onNewExNameChange={setNewExName}
          onNewExMuscleChange={setNewExMuscle}
          onNewExEquipmentChange={setNewExEquipment}
          onNewExLoadModeChange={setNewExLoadMode}
          onNewExTrackingModeChange={setNewExTrackingMode}
          onNewExSetsChange={setNewExSets}
          onNewExRepsChange={setNewExReps}
          onClose={() => setIsAddingExercise(false)}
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
