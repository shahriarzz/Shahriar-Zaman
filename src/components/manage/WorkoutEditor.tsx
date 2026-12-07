import React, { useState, useEffect } from 'react';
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
  Check
} from 'lucide-react';
import { Workout, Exercise, WorkoutExercise, ExerciseDefinition } from '../../types/fitness';
import { resolveWorkoutExercise } from '../../utils/fitnessHelpers';
import { useConfirm } from '../../context/ConfirmContext';
import { useFitness } from '../../context/FitnessContext';
import { haptics } from '../../utils/haptics';
import {
  Card,
  Button,
  Input,
  Badge,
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
  FOCUS
} from '../ui';
import { cn } from '../../lib/utils';

export interface WorkoutEditorProps {
  workout: Workout;
  allWorkouts: Workout[];
  onSaveWorkout: (updatedWorkout: Workout) => void;
  onOpenExerciseEditor: (exercise: Exercise) => void;
  onBack: () => void;
}

export const WorkoutEditor: React.FC<WorkoutEditorProps> = ({
  workout,
  allWorkouts: _allWorkouts,
  onSaveWorkout,
  onOpenExerciseEditor,
  onBack
}) => {
  const { confirm } = useConfirm();
  const { exerciseDefinitions, addExerciseDefinition } = useFitness();
  const shouldReduceMotion = useReducedMotion();

  // Track expanded state for each exercise card (using item key/index)
  const [expandedExKeys, setExpandedExKeys] = useState<Set<number>>(new Set());

  // Adding exercise modal / drawer state
  const [isAddingExercise, setIsAddingExercise] = useState(false);
  const [addMode, setAddMode] = useState<'pick' | 'new'>('pick');
  const [newExName, setNewExName] = useState('');
  const [newExTarget, setNewExTarget] = useState('');
  const [newExSets, setNewExSets] = useState(3);
  const [newExReps, setNewExReps] = useState('10–12');
  const [searchLibraryQuery, setSearchLibraryQuery] = useState('');

  // Workout name & badge editing
  const [isEditingMeta, setIsEditingMeta] = useState(false);
  const [workoutName, setWorkoutName] = useState(workout.name);
  const [workoutBadge, setWorkoutBadge] = useState(workout.badge);

  // Rest day notes editing
  const [restNotes, setRestNotes] = useState<string[]>(workout.restNotes || []);
  const [newRestNote, setNewRestNote] = useState('');

  useEffect(() => {
    setExpandedExKeys(new Set());
    setIsAddingExercise(false);
    setAddMode('pick');
    setSearchLibraryQuery('');
    setIsEditingMeta(false);
    setNewRestNote('');
  }, [workout.id]);

  useEffect(() => {
    setWorkoutName(workout.name);
    setWorkoutBadge(workout.badge);
    setRestNotes(workout.restNotes || []);
  }, [workout.id, workout.name, workout.badge, workout.restNotes]);

  // Use persisted exercise definitions from library
  const libraryExercises = React.useMemo(() => {
    return (exerciseDefinitions || []).map(def => ({
      id: def.id,
      exerciseDefinitionId: def.id,
      name: def.name,
      target: def.target,
      equipment: def.equipment,
      instructions: def.instructions,
      tags: def.tags || [],
      sets: 3,
      reps: '10–12',
      rest: '90s',
      note: ''
    }));
  }, [exerciseDefinitions]);

  const filteredLibraryExercises = React.useMemo(() => {
    const q = searchLibraryQuery.toLowerCase().trim();
    if (!q) return libraryExercises;
    return libraryExercises.filter(ex =>
      ex.name.toLowerCase().includes(q) || ex.target.toLowerCase().includes(q)
    );
  }, [libraryExercises, searchLibraryQuery]);

  const toggleExpandExercise = (rowIndex: number) => {
    haptics.selection();
    setExpandedExKeys(prev => {
      const next = new Set(prev);
      if (next.has(rowIndex)) {
        next.delete(rowIndex);
      } else {
        next.add(rowIndex);
      }
      return next;
    });
  };

  const handleMoveExercise = (index: number, direction: 'up' | 'down') => {
    const targetIndex = direction === 'up' ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= workout.exercises.length) return;

    haptics.medium();
    const updatedExercises = [...workout.exercises];
    const temp = updatedExercises[index];
    updatedExercises[index] = updatedExercises[targetIndex];
    updatedExercises[targetIndex] = temp;

    setExpandedExKeys(prev => {
      const next = new Set(prev);
      const hadIndex = prev.has(index);
      const hadTarget = prev.has(targetIndex);
      if (hadIndex) next.add(targetIndex);
      else next.delete(targetIndex);
      if (hadTarget) next.add(index);
      else next.delete(index);
      return next;
    });

    onSaveWorkout({
      ...workout,
      exercises: updatedExercises
    });
  };

  const handleDeleteExercise = async (rowIndex: number, exName: string) => {
    const proceed = await confirm({
      title: 'Remove Exercise',
      message: `Remove "${exName}" from ${workout.name}?`,
      isDanger: true
    });
    if (!proceed) return;

    haptics.warning();
    setExpandedExKeys(prev => {
      const next = new Set<number>();
      prev.forEach(idx => {
        if (idx < rowIndex) next.add(idx);
        else if (idx > rowIndex) next.add(idx - 1);
      });
      return next;
    });
    onSaveWorkout({
      ...workout,
      exercises: workout.exercises.filter((_, i) => i !== rowIndex)
    });
  };

  const handleUpdateExerciseField = (
    rowIndex: number,
    field: keyof WorkoutExercise,
    value: any
  ) => {
    const updatedExercises = workout.exercises.map((ex, i) => {
      if (i === rowIndex) {
        return { ...ex, [field]: value };
      }
      return ex;
    });

    onSaveWorkout({
      ...workout,
      exercises: updatedExercises
    });
  };

  const handleTogglePriorityTag = (rowIndex: number) => {
    haptics.selection();
    const ex = workout.exercises[rowIndex];
    if (!ex) return;
    const currentTags = ex.tags || [];
    const newTags = currentTags.includes('priority')
      ? currentTags.filter(t => t !== 'priority')
      : [...currentTags, 'priority'];
    handleUpdateExerciseField(rowIndex, 'tags', newTags);
  };

  const handleToggleDailyTag = (rowIndex: number) => {
    haptics.selection();
    const ex = workout.exercises[rowIndex];
    if (!ex) return;
    const currentTags = ex.tags || [];
    const newTags = currentTags.includes('daily')
      ? currentTags.filter(t => t !== 'daily')
      : [...currentTags, 'daily'];
    handleUpdateExerciseField(rowIndex, 'tags', newTags);
  };

  const handleAddExerciseFromLibrary = (libEx: Exercise | ExerciseDefinition) => {
    haptics.success();
    const defId = (libEx as Exercise).exerciseDefinitionId || libEx.id;
    const newEx: WorkoutExercise = {
      exerciseDefinitionId: defId,
      sets: (libEx as Exercise).sets || 3,
      reps: (libEx as Exercise).reps || '10–12',
      rest: (libEx as Exercise).rest || '90s',
      tags: [],
      note: (libEx as Exercise).note || ''
    };

    onSaveWorkout({
      ...workout,
      exercises: [...(workout.exercises || []), newEx]
    });
    setIsAddingExercise(false);
  };

  const handleCreateNewExercise = async () => {
    if (!newExName.trim()) return;
    haptics.success();

    const createdDef = await addExerciseDefinition({
      name: newExName.trim(),
      target: newExTarget.trim() || 'General',
      equipment: '',
      instructions: '',
      tags: []
    });

    const newEx: WorkoutExercise = {
      exerciseDefinitionId: createdDef.id,
      sets: Math.max(1, newExSets || 3),
      reps: newExReps.trim() || '10–12',
      rest: '90s',
      tags: [],
      note: ''
    };

    onSaveWorkout({
      ...workout,
      exercises: [...(workout.exercises || []), newEx]
    });

    setNewExName('');
    setNewExTarget('');
    setIsAddingExercise(false);
  };

  const handleSaveMeta = () => {
    if (!workoutName.trim()) return;
    haptics.success();
    onSaveWorkout({
      ...workout,
      name: workoutName.trim(),
      badge: workoutBadge.trim() || workout.badge
    });
    showToast({ message: `Renamed routine to ${workoutName.trim()}`, tone: 'success' });
    setIsEditingMeta(false);
  };

  const handleAddRestNote = () => {
    if (!newRestNote.trim()) return;
    haptics.light();
    const updated = [...restNotes, newRestNote.trim()];
    setRestNotes(updated);
    onSaveWorkout({
      ...workout,
      restNotes: updated
    });
    setNewRestNote('');
  };

  const handleDeleteRestNote = (index: number) => {
    haptics.warning();
    const updated = restNotes.filter((_, i) => i !== index);
    setRestNotes(updated);
    onSaveWorkout({
      ...workout,
      restNotes: updated
    });
  };

  const isRest = workout.type === 'rest';

  return (
    <Stack spacing="lg">
      {/* Top Breadcrumb Navigation */}
      <div className={cn(EDITOR_HEADER.container, BORDER.standard)}>
        <div className="flex items-center gap-3">
          <Button
            variant="ghost"
            size="sm"
            onClick={onBack}
            icon={<ChevronLeft size={16} />}
            className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
          >
            Back to Program Cycle
          </Button>
          <div className={EDITOR_HEADER.divider} />
          <span className={cn(TYPOGRAPHY.label, "text-zinc-400")}>
            {workout.cycleDay ? `Day ${workout.cycleDay}` : 'Auxiliary'}
          </span>
        </div>

        {!isRest && (
          <Button
            variant="primary"
            size="sm"
            icon={<Plus size={14} />}
            onClick={() => {
              setIsAddingExercise(true);
              setAddMode('pick');
            }}
            className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
          >
            Add Exercise
          </Button>
        )}
      </div>

      {/* Workout Header Card */}
      <Card variant="standard" padding="standard">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <WorkoutColorIndicator type={workout.type} size="lg" />
            <div className="space-y-1 min-w-0">
              {isEditingMeta ? (
                <div className="flex flex-col sm:flex-row gap-2 pt-1">
                  <Input
                    size="sm"
                    value={workoutName}
                    onChange={(e) => setWorkoutName(e.target.value)}
                    placeholder="Workout Name"
                  />
                  <div className="flex gap-2">
                    <Button size="sm" variant="primary" onClick={handleSaveMeta} className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}>
                      Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setIsEditingMeta(false)} className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}>
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-2.5 flex-wrap">
                  <h2 className={cn(TYPOGRAPHY.titleSection, "text-white text-xl")}>
                    {workout.name}
                  </h2>
                  <Button
                    variant="ghost"
                    size="icon"
                    icon={<Edit3 size={13} />}
                    className="text-zinc-500 hover:text-white"
                    aria-label="Edit routine title"
                    title="Edit routine title"
                    onClick={() => {
                      setWorkoutName(workout.name);
                      setWorkoutBadge(workout.badge);
                      setIsEditingMeta(true);
                    }}
                  />
                </div>
              )}

              <div className="flex items-center gap-2 flex-wrap text-xs text-zinc-400">
                <Badge
                  label={workout.badge}
                  color={isRest ? 'zinc' : (workout.type as any)}
                  variant="subtle"
                  size="sm"
                />
                <span>·</span>
                <span className={cn(TYPOGRAPHY.label, "text-zinc-400")}>
                  {isRest ? 'Recovery Day' : `${workout.exercises?.length || 0} Programmed Exercises`}
                </span>
                {workout.cardio && (
                  <>
                    <span>·</span>
                    <span className="text-orange-400 font-mono text-xs font-bold">
                      {workout.cardio.name} ({workout.cardio.duration})
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>
        </div>
      </Card>

      {/* REST DAY VIEW */}
      {isRest ? (
        <Card variant="standard" surface="recessed" padding="section" className="space-y-6">
          <div className="flex items-center gap-3">
            <div className={cn("p-3 text-zinc-400 border", RADIUS.card, SURFACE.subtle, BORDER.standard)}>
              <Moon size={24} className="text-orange-400" />
            </div>
            <div>
              <h3 className={cn(TYPOGRAPHY.label, "text-white text-sm font-bold")}>
                Recovery & Regeneration Phase
              </h3>
              <p className={cn(TYPOGRAPHY.body, "text-xs text-zinc-400")}>
                No heavy resistance training scheduled. Focus on hydration, nutrition targets, and sleep.
              </p>
            </div>
          </div>

          <div className="space-y-3 pt-2">
            <label className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 block")}>
              Recovery Protocol Checkpoints
            </label>
            <div className="space-y-2">
              {restNotes.map((note, idx) => (
                <ListRow
                  key={idx}
                  leading={<Check size={14} className="text-emerald-400 shrink-0" />}
                  content={<span className="break-words">{note}</span>}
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
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
              >
                Add
              </Button>
            </div>
          </div>
        </Card>
      ) : (
        /* ACTIVE WORKOUT: EXPANDABLE EXERCISE CARDS */
        <div className="space-y-3">
          {workout.exercises.length === 0 ? (
            <Card variant="standard" surface="recessed" padding="section" className="text-center space-y-3">
              <Dumbbell size={32} className="text-zinc-600 mx-auto" />
              <div className={cn(TYPOGRAPHY.label, "text-zinc-400")}>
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
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
              >
                Add Your First Exercise
              </Button>
            </Card>
          ) : (
            workout.exercises.map((ex, index) => {
              const resolvedEx = resolveWorkoutExercise(ex, exerciseDefinitions);
              const exId = ex.exerciseDefinitionId;
              const isExpanded = expandedExKeys.has(index);
              const exPanelId = `workout-ex-panel-${exId}-${index}`;
              const isFirst = index === 0;
              const isLast = index === workout.exercises.length - 1;
              const isPriority = (ex.tags || []).includes('priority');
              const isDaily = (ex.tags || []).includes('daily');

              return (
                <div
                  key={`${exId}-${index}`}
                  className={cn(
                    SURFACE.default,
                    BORDER.standard,
                    RADIUS.card,
                    "border overflow-hidden",
                    TRANSITION.interactive,
                    isExpanded ? cn(BORDER.interactive, SURFACE.subtle) : BORDER.hover
                  )}
                >
                  {/* COLLAPSED HEADER: native summary button + sibling reorder & expand buttons */}
                  <div className="p-3 sm:p-4 flex items-center justify-between gap-2 select-none">
                    <button
                      type="button"
                      onClick={() => toggleExpandExercise(index)}
                      aria-expanded={isExpanded}
                      aria-controls={exPanelId}
                      className={cn(
                        "flex-1 min-w-0 text-left flex items-center gap-3 p-1 -m-1 hover:bg-zinc-800/20",
                        CONTROL_HEIGHT.touchTarget,
                        RADIUS.button,
                        TRANSITION.colors,
                        FOCUS.visible
                      )}
                    >
                      {/* Exercise Index Badge */}
                      <div className={cn("w-7 h-7 flex items-center justify-center font-mono text-xs font-bold text-zinc-400 shrink-0 border tabular-nums", RADIUS.badge, SURFACE.recessed, BORDER.standard)}>
                        {index + 1}
                      </div>

                      <div className="space-y-0.5 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-bold text-white text-sm break-words">
                            {resolvedEx.name}
                          </span>
                          {isPriority && (
                            <Badge label="PRIORITY" color="orange" size="sm" dot={false} />
                          )}
                          {isDaily && (
                            <Badge label="DAILY" color="amber" size="sm" dot={false} />
                          )}
                        </div>

                        <div className={cn(TYPOGRAPHY.label, "text-zinc-400 flex items-center gap-1.5 flex-wrap tabular-nums")}>
                          <span>{resolvedEx.target}</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-zinc-300 font-bold">{ex.sets} Sets</span>
                          <span aria-hidden="true">·</span>
                          <span className="text-zinc-300 font-bold">{ex.reps} Reps</span>
                          {ex.rest && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="text-zinc-400">{ex.rest} rest</span>
                            </>
                          )}
                        </div>
                      </div>
                    </button>

                    {/* Reorder and Expand Affordances (sibling interactive controls) */}
                    <div className="flex items-center gap-1 shrink-0">
                      {/* Quick touch-friendly reorder controls */}
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={<ArrowUp size={14} />}
                        disabled={isFirst}
                        onClick={() => handleMoveExercise(index, 'up')}
                        aria-label="Move exercise up"
                        className={cn(
                          "relative after:content-[''] after:absolute after:-inset-y-0.5 after:inset-x-0 text-zinc-500 hover:text-white",
                          isFirst && "opacity-20 cursor-not-allowed"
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
                          isLast && "opacity-20 cursor-not-allowed"
                        )}
                      />

                      {/* Expand/Collapse Chevron */}
                      <Button
                        variant="ghost"
                        size="icon"
                        icon={
                          <ChevronDown
                            size={16}
                            className={cn("transition-transform duration-200 motion-reduce:transition-none", isExpanded && "rotate-180")}
                          />
                        }
                        onClick={() => toggleExpandExercise(index)}
                        aria-label={isExpanded ? "Collapse exercise details" : "Expand exercise details"}
                        aria-expanded={isExpanded}
                        aria-controls={exPanelId}
                        className="relative after:content-[''] after:absolute after:-inset-y-0.5 after:inset-x-0 text-zinc-500 hover:text-zinc-200"
                      />
                    </div>
                  </div>

                  {/* EXPANDED DETAILS (Form & Programming Controls) */}
                  <AnimatePresence initial={false}>
                    {isExpanded && (
                      <motion.div
                        id={exPanelId}
                        initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
                        animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
                        exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
                        transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
                        className={cn("overflow-hidden border-t p-4 space-y-4", BORDER.standard, SURFACE.recessed)}
                      >
                        <Grid cols={1} colsMd={3} gap="sm">
                          {/* Sets adjustment */}
                          <div className="space-y-1">
                            <label className={cn(TYPOGRAPHY.label, "block")}>Sets</label>
                            <div className="flex items-center gap-1.5">
                              <Button
                                variant="outline"
                                size="icon"
                                icon={<Minus size={14} />}
                                aria-label="Decrease sets"
                                onClick={() => handleUpdateExerciseField(index, 'sets', Math.max(1, ex.sets - 1))}
                              />
                              <div className={cn(SURFACE.subtle, BORDER.standard, RADIUS.button, "flex-1 h-11 border flex items-center justify-center font-mono font-bold text-xs text-white")}>
                                {ex.sets}
                              </div>
                              <Button
                                variant="outline"
                                size="icon"
                                icon={<Plus size={14} />}
                                aria-label="Increase sets"
                                onClick={() => handleUpdateExerciseField(index, 'sets', ex.sets + 1)}
                              />
                            </div>
                          </div>

                          {/* Rep Range */}
                          <Input
                            size="sm"
                            label="Rep Range"
                            value={ex.reps}
                            placeholder="e.g. 8–10"
                            onChange={(e) => handleUpdateExerciseField(index, 'reps', e.target.value)}
                          />

                          {/* Rest */}
                          <Input
                            size="sm"
                            label="Rest Target"
                            value={ex.rest || '90s'}
                            placeholder="e.g. 90s, 2 min"
                            onChange={(e) => handleUpdateExerciseField(index, 'rest', e.target.value)}
                          />
                        </Grid>

                        {/* Note / Execution Cues */}
                        <Input
                          size="sm"
                          label="Execution Cues & Notes"
                          value={ex.note || ''}
                          placeholder="e.g. 45° elbow tuck; focus on the deep stretch."
                          onChange={(e) => handleUpdateExerciseField(index, 'note', e.target.value)}
                        />

                        {/* Priority / Tag Toggles & Deep Editor Link */}
                        <div className={cn("flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t", BORDER.subtle)}>
                          <div className="flex flex-wrap items-center gap-2">
                            <ToggleChip
                              selected={isPriority}
                              color="orange"
                              onClick={() => handleTogglePriorityTag(index)}
                            >
                              {isPriority ? '★ Priority Item' : '+ Mark Priority'}
                            </ToggleChip>
                            <ToggleChip
                              selected={isDaily}
                              color="amber"
                              onClick={() => handleToggleDailyTag(index)}
                            >
                              {isDaily ? 'Daily High-Frequency' : '+ Mark Daily'}
                            </ToggleChip>
                          </div>

                          <div className="flex items-center gap-2">
                            <Button
                              variant="outline"
                              size="sm"
                              icon={<Edit3 size={12} />}
                              onClick={() => onOpenExerciseEditor(resolvedEx)}
                              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                            >
                              Edit Prescription →
                            </Button>

                            <Button
                              variant="ghost"
                              size="sm"
                              icon={<Trash2 size={13} />}
                              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0 text-zinc-500 hover:text-red-400")}
                              onClick={() => handleDeleteExercise(index, resolvedEx.name)}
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

      {/* ADD EXERCISE MODAL / DRAWER */}
      {isAddingExercise && (
        <Card variant="standard" surface="recessed" accent="orange" padding="standard" className="space-y-4">
          <div className={cn("flex items-center justify-between border-b pb-3", BORDER.standard)}>
            <h3 className={cn(TYPOGRAPHY.label, "text-white text-xs font-bold flex items-center gap-2")}>
              <Plus size={14} className="text-orange-500" />
              Add Exercise to {workout.name}
            </h3>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setIsAddingExercise(false)}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
            >
              Cancel
            </Button>
          </div>

          <SegmentedControl<'pick' | 'new'>
            value={addMode}
            onChange={setAddMode}
            accent="orange"
            options={[
              { value: 'pick', label: `Choose from Library (${libraryExercises.length})` },
              { value: 'new', label: '+ Create New Custom' }
            ]}
          />

          {addMode === 'pick' ? (
            <div className="space-y-3">
              <Input
                size="sm"
                placeholder="Search library by name or muscle group..."
                value={searchLibraryQuery}
                onChange={(e) => setSearchLibraryQuery(e.target.value)}
              />

              <div className="max-h-60 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
                {filteredLibraryExercises.length === 0 ? (
                  <div className="p-4 text-center text-xs text-zinc-400 font-mono">
                    No matching exercises found in library.
                  </div>
                ) : (
                  filteredLibraryExercises.map((libEx) => (
                    <div
                      key={libEx.id}
                      className={cn(
                        SURFACE.subtle,
                        BORDER.standard,
                        RADIUS.button,
                        "p-2.5 border flex items-center justify-between",
                        TRANSITION.interactive
                      )}
                    >
                      <div className="space-y-0.5 min-w-0 pr-2">
                        <div className="text-xs font-bold text-white">{libEx.name}</div>
                        <div className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                          {libEx.target} · {libEx.sets} sets × {libEx.reps}
                        </div>
                      </div>
                      <Button
                        variant="secondary"
                        size="sm"
                        icon={<Plus size={12} />}
                        onClick={() => handleAddExerciseFromLibrary(libEx)}
                        className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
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
                <Input
                  label="Target Muscle Group"
                  placeholder="e.g. Forearms, Biceps"
                  value={newExTarget}
                  onChange={(e) => setNewExTarget(e.target.value)}
                />
                <Input
                  label="Initial Sets"
                  type="number"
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
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!newExName.trim()}
                  onClick={handleCreateNewExercise}
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                >
                  Add Exercise to Workout
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}
    </Stack>
  );
};
