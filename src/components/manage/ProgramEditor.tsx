import React, { useMemo, useState } from 'react';
import { ChevronLeft, Dumbbell, LayoutList, Repeat } from 'lucide-react';
import { ExerciseDefinition, RoutineExercise } from '../../types/fitness';
import { useFitness } from '../../context/FitnessContext';
import { generateId } from '../../utils/generateId';
import { haptics } from '../../utils/haptics';
import { ProgramList } from './ProgramList';
import { ProgramScheduleEditor } from './ProgramScheduleEditor';
import { RoutineList } from './RoutineList';
import { WorkoutEditor } from './WorkoutEditor';
import { ExerciseEditor } from './ExerciseEditor';
import { ExerciseLibrary } from './ExerciseLibrary';
import {
  Button,
  SegmentedControl,
  Stack,
  TYPOGRAPHY,
  BORDER,
  EDITOR_HEADER,
  CONTROL_HEIGHT,
  EmptyState,
} from '../ui';
import { cn } from '../../lib/utils';

export type ProgramEditorArea = 'setup' | 'routines' | 'exercises';

export interface ProgramEditorProps {
  initialArea?: ProgramEditorArea;
  onBackToManage: () => void;
}

export const ProgramEditor: React.FC<ProgramEditorProps> = ({
  initialArea = 'setup',
  onBackToManage,
}) => {
  const {
    programs,
    activeProgram,
    routines,
    exerciseDefinitions,
    createProgram,
    updateProgram,
    duplicateProgram,
    archiveProgram,
    restoreProgram,
    setActiveProgram,
    updateProgramSchedule,
    createRoutine,
    updateRoutine,
    duplicateRoutine,
    archiveRoutine,
    restoreRoutine,
    reorderRoutines,
    updateRoutineExercise,
    addExerciseDefinition,
    updateExerciseDefinition,
    archiveExerciseDefinition,
    unarchiveExerciseDefinition,
  } = useFitness();

  const [activeArea, setActiveArea] = useState<ProgramEditorArea>(initialArea);
  const [selectedProgramId, setSelectedProgramId] = useState<string | null>(
    () => activeProgram?.id ?? programs.find((p) => p.status !== 'archived')?.id ?? programs[0]?.id ?? null
  );
  const [selectedRoutineId, setSelectedRoutineId] = useState<string | null>(null);
  const [editingContext, setEditingContext] = useState<{
    definition: ExerciseDefinition;
    assignment?: RoutineExercise | null;
    routineId?: string | null;
  } | null>(null);

  const selectedProgram = useMemo(() => {
    if (selectedProgramId) {
      const match = programs.find((p) => p.id === selectedProgramId);
      if (match) return match;
    }
    return activeProgram ?? programs.find((p) => p.status !== 'archived') ?? null;
  }, [programs, selectedProgramId, activeProgram]);

  const selectedRoutine = useMemo(() => {
    if (!selectedRoutineId) return null;
    return routines.find((r) => r.id === selectedRoutineId) || null;
  }, [routines, selectedRoutineId]);

  const defMap = useMemo(
    () => new Map(exerciseDefinitions.map((d) => [d.id, d])),
    [exerciseDefinitions]
  );

  const handleOpenNewLibraryExercise = () => {
    const newId = `ex-${generateId()}`;
    const blank: ExerciseDefinition = {
      id: newId,
      name: '',
      aliases: [],
      target: '',
      primaryMuscles: [],
      secondaryMuscles: [],
      equipment: [],
      loadMode: 'external',
      trackingMode: 'weight_reps',
      laterality: 'bilateral',
      instructions: '',
      tags: [],
    };
    setEditingContext({ definition: blank, assignment: null, routineId: null });
  };

  // 1. Deep ExerciseEditor View (either Global Definition or Routine Assignment Prescription)
  if (editingContext) {
    const parentRoutine = editingContext.routineId
      ? routines.find((r) => r.id === editingContext.routineId) || null
      : null;
    const isExistingDef = exerciseDefinitions.some((d) => d.id === editingContext.definition.id);
    const isArchivedDef = Boolean(editingContext.definition.archivedAt);

    return (
      <ExerciseEditor
        definition={editingContext.definition}
        assignment={editingContext.assignment ?? null}
        routine={parentRoutine}
        allDefinitions={exerciseDefinitions}
        routines={routines}
        onSaveDefinition={async (savedDef) => {
          if (isExistingDef) {
            await updateExerciseDefinition(savedDef);
          } else {
            await addExerciseDefinition(savedDef);
          }
          setEditingContext(null);
        }}
        onSaveAssignment={async (savedAssignment) => {
          if (!parentRoutine) return;
          await updateRoutineExercise(parentRoutine.id, savedAssignment.id, savedAssignment);
          setEditingContext(null);
        }}
        onArchiveToggle={
          isExistingDef && !parentRoutine
            ? async () => {
                if (isArchivedDef) {
                  await unarchiveExerciseDefinition(editingContext.definition.id);
                } else {
                  await archiveExerciseDefinition(editingContext.definition.id);
                }
                setEditingContext(null);
              }
            : undefined
        }
        onCancel={() => setEditingContext(null)}
      />
    );
  }

  // 2. Deep Routine / Workout Editor View
  if (selectedRoutine) {
    return (
      <WorkoutEditor
        routine={selectedRoutine}
        allRoutines={routines}
        onSaveRoutine={async (updated) => {
          await updateRoutine(updated, { syncCloud: true, recordBackup: true });
        }}
        onOpenExerciseEditor={(assignment, resolved) => {
          const def = defMap.get(assignment.exerciseDefinitionId) ?? {
            id: assignment.exerciseDefinitionId,
            name: resolved.name,
            aliases: resolved.aliases,
            target: resolved.target,
            primaryMuscles: resolved.primaryMuscles,
            secondaryMuscles: resolved.secondaryMuscles,
            equipment: resolved.equipment,
            loadMode: resolved.loadMode,
            trackingMode: resolved.trackingMode,
            laterality: resolved.laterality,
            instructions: resolved.instructions,
            tags: resolved.globalTags,
          };
          setEditingContext({
            definition: def,
            assignment,
            routineId: selectedRoutine.id,
          });
        }}
        onBack={() => setSelectedRoutineId(null)}
      />
    );
  }

  // 3. Main Manage Area View (Training Setup | Routines | Exercises)
  return (
    <Stack spacing="lg">
      <div className={cn(EDITOR_HEADER.container, BORDER.standard)}>
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBackToManage}
            icon={<ChevronLeft size={16} />}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
          >
            Back to Manage
          </Button>
          <div className={EDITOR_HEADER.divider} />
          <span className={cn(TYPOGRAPHY.label, 'text-zinc-400 font-bold')}>
            Training Management
          </span>
        </div>

        <SegmentedControl<ProgramEditorArea>
          value={activeArea}
          onChange={(val) => {
            haptics.selection();
            setActiveArea(val);
          }}
          options={[
            { value: 'setup', label: 'Setup', icon: <Repeat size={13} /> },
            { value: 'routines', label: 'Routines', icon: <LayoutList size={13} /> },
            { value: 'exercises', label: 'Exercises', icon: <Dumbbell size={13} /> },
          ]}
          accent="orange"
          size="sm"
        />
      </div>

      {activeArea === 'setup' && (
        <Stack spacing="xl">
          <ProgramList
            programs={programs}
            activeProgramId={activeProgram?.id ?? null}
            selectedProgramId={selectedProgram?.id ?? null}
            routines={routines}
            onSelectProgramForSchedule={(pid) => setSelectedProgramId(pid)}
            onActivateProgram={setActiveProgram}
            onCreateProgram={createProgram}
            onUpdateProgram={updateProgram}
            onDuplicateProgram={duplicateProgram}
            onArchiveProgram={archiveProgram}
            onRestoreProgram={restoreProgram}
          />

          {selectedProgram ? (
            <ProgramScheduleEditor
              program={selectedProgram}
              routines={routines}
              onSaveSchedule={updateProgramSchedule}
              onSelectRoutine={(routineId) => setSelectedRoutineId(routineId)}
            />
          ) : (
            <EmptyState
              icon={Repeat}
              title="Select a Program to Edit Schedule"
              description="Choose or create a training program above to configure rotation days or weekly slots."
            />
          )}
        </Stack>
      )}

      {activeArea === 'routines' && (
        <RoutineList
          routines={routines}
          programs={programs}
          activeProgram={activeProgram}
          onSelectRoutine={(routineId) => setSelectedRoutineId(routineId)}
          onCreateRoutine={createRoutine}
          onDuplicateRoutine={duplicateRoutine}
          onArchiveRoutine={archiveRoutine}
          onRestoreRoutine={restoreRoutine}
          onReorderRoutines={reorderRoutines}
        />
      )}

      {activeArea === 'exercises' && (
        <ExerciseLibrary
          routines={routines}
          onOpenExerciseEditor={(def) =>
            setEditingContext({ definition: def, assignment: null, routineId: null })
          }
          onCreateNewExercise={handleOpenNewLibraryExercise}
        />
      )}
    </Stack>
  );
};
