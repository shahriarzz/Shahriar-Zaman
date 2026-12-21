import React from 'react';
import { Plus } from 'lucide-react';
import {
  EquipmentCategory,
  ExerciseDefinition,
  ExerciseLoadMode,
  ExerciseTrackingMode,
  MuscleGroup,
} from '../../types/fitness';
import { ALL_MUSCLE_GROUPS, MUSCLE_GROUP_LABELS } from '../../utils/muscleIntelligence';
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_CATEGORY_LABELS,
  EXERCISE_LOAD_MODES,
  EXERCISE_LOAD_MODE_LABELS,
  EXERCISE_TRACKING_MODES,
  EXERCISE_TRACKING_MODE_LABELS,
  formatEquipmentSummary,
  formatMuscleSummary,
} from '../../utils/exerciseResolver';
import {
  Banner,
  Button,
  Card,
  DropdownSelect,
  DropdownSelectOption,
  Grid,
  Input,
  SegmentedControl,
} from '../ui';
import {
  BORDER,
  CONTROL_HEIGHT,
  RADIUS,
  SURFACE,
  TRANSITION,
  TYPOGRAPHY,
} from '../../styles/tokens';
import { cn } from '../../lib/utils';
import {
  MAX_ASSIGNMENT_SETS,
  MIN_ASSIGNMENT_SETS,
  clampAssignmentSetCount,
} from './workoutEditorHelpers';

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

export interface AddExercisePanelProps {
  routineName: string;
  addMode: 'pick' | 'new';
  activeLibraryDefs: ExerciseDefinition[];
  searchLibraryQuery: string;
  newExName: string;
  newExMuscle: MuscleGroup;
  newExEquipment: EquipmentCategory;
  newExLoadMode: ExerciseLoadMode;
  newExTrackingMode: ExerciseTrackingMode;
  newExSets: number;
  newExReps: string;
  isCreatingExercise?: boolean;
  createExerciseError?: string | null;
  onAddModeChange: (mode: 'pick' | 'new') => void;
  onSearchQueryChange: (q: string) => void;
  onNewExNameChange: (val: string) => void;
  onNewExMuscleChange: (val: MuscleGroup) => void;
  onNewExEquipmentChange: (val: EquipmentCategory) => void;
  onNewExLoadModeChange: (val: ExerciseLoadMode) => void;
  onNewExTrackingModeChange: (val: ExerciseTrackingMode) => void;
  onNewExSetsChange: (val: number) => void;
  onNewExRepsChange: (val: string) => void;
  onClose: () => void;
  onAddFromLibrary: (def: ExerciseDefinition) => void;
  onCreateCustomAndAdd: () => Promise<void> | void;
}

export const AddExercisePanel: React.FC<AddExercisePanelProps> = ({
  routineName,
  addMode,
  activeLibraryDefs,
  searchLibraryQuery,
  newExName,
  newExMuscle,
  newExEquipment,
  newExLoadMode,
  newExTrackingMode,
  newExSets,
  newExReps,
  isCreatingExercise = false,
  createExerciseError = null,
  onAddModeChange,
  onSearchQueryChange,
  onNewExNameChange,
  onNewExMuscleChange,
  onNewExEquipmentChange,
  onNewExLoadModeChange,
  onNewExTrackingModeChange,
  onNewExSetsChange,
  onNewExRepsChange,
  onClose,
  onAddFromLibrary,
  onCreateCustomAndAdd,
}) => (
  <Card variant="standard" surface="recessed" accent="orange" padding="standard" className="space-y-4">
    <div className={cn('flex items-center justify-between border-b pb-3', BORDER.standard)}>
      <h3 className={cn(TYPOGRAPHY.label, 'text-white text-xs font-bold flex items-center gap-2')}>
        <Plus size={14} className="text-orange-500" />
        Add Exercise to {routineName}
      </h3>
      <Button
        variant="ghost"
        size="sm"
        disabled={isCreatingExercise}
        onClick={onClose}
        className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
      >
        Cancel
      </Button>
    </div>

    <SegmentedControl<'pick' | 'new'>
      value={addMode}
      onChange={onAddModeChange}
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
          onChange={(e) => onSearchQueryChange(e.target.value)}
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
                  onClick={() => onAddFromLibrary(def)}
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
        {createExerciseError && (
          <Banner variant="destructive" size="compact" title={createExerciseError} />
        )}
        <Grid cols={1} colsMd={2} gap="sm">
          <Input
            label="Exercise Name"
            placeholder="e.g. Dumbbell Hammer Curl"
            value={newExName}
            onChange={(e) => onNewExNameChange(e.target.value)}
            disabled={isCreatingExercise}
            required
          />
          <div className="space-y-1">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Primary Muscle</label>
            <DropdownSelect<MuscleGroup>
              ariaLabel="New exercise primary muscle"
              value={newExMuscle}
              options={MUSCLE_OPTIONS}
              disabled={isCreatingExercise}
              onChange={onNewExMuscleChange}
            />
          </div>
          <div className="space-y-1">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Equipment</label>
            <DropdownSelect<EquipmentCategory>
              ariaLabel="New exercise equipment"
              value={newExEquipment}
              options={EQUIPMENT_OPTIONS}
              disabled={isCreatingExercise}
              onChange={onNewExEquipmentChange}
            />
          </div>
          <div className="space-y-1">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Load Mode</label>
            <DropdownSelect<ExerciseLoadMode>
              ariaLabel="New exercise load mode"
              value={newExLoadMode}
              options={LOAD_MODE_OPTIONS}
              disabled={isCreatingExercise}
              onChange={onNewExLoadModeChange}
            />
          </div>
          <div className="space-y-1">
            <label className={cn(TYPOGRAPHY.label, 'block')}>Tracking Mode</label>
            <DropdownSelect<ExerciseTrackingMode>
              ariaLabel="New exercise tracking mode"
              value={newExTrackingMode}
              options={TRACKING_OPTIONS}
              disabled={isCreatingExercise}
              onChange={onNewExTrackingModeChange}
            />
          </div>
          <Input
            label="Initial Sets"
            type="number"
            min={MIN_ASSIGNMENT_SETS}
            max={MAX_ASSIGNMENT_SETS}
            step={1}
            value={newExSets}
            disabled={isCreatingExercise}
            onChange={(e) => onNewExSetsChange(clampAssignmentSetCount(e.target.value, newExSets))}
          />
          <Input
            label="Initial Rep Range"
            value={newExReps}
            placeholder="e.g. 10–12"
            disabled={isCreatingExercise}
            onChange={(e) => onNewExRepsChange(e.target.value)}
          />
        </Grid>

        <div className="flex justify-end gap-2 pt-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={isCreatingExercise}
            onClick={onClose}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
          >
            Cancel
          </Button>
          <Button
            variant="primary"
            size="sm"
            loading={isCreatingExercise}
            disabled={!newExName.trim() || isCreatingExercise}
            onClick={() => void onCreateCustomAndAdd()}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
          >
            {isCreatingExercise ? 'Creating...' : 'Create & Add Exercise'}
          </Button>
        </div>
      </div>
    )}
  </Card>
);
