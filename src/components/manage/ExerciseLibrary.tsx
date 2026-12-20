import React, { useMemo, useState } from 'react';
import { Search, Plus, Edit3, Dumbbell, Archive, RotateCcw, SlidersHorizontal } from 'lucide-react';
import {
  EquipmentCategory,
  ExerciseDefinition,
  ExerciseLoadMode,
  ExerciseTrackingMode,
  MovementPattern,
  MuscleGroup,
  Routine,
} from '../../types/fitness';
import { useFitness } from '../../context/FitnessContext';
import { useConfirm } from '../../context/ConfirmContext';
import {
  ALL_MUSCLE_GROUPS,
  MUSCLE_GROUP_LABELS,
} from '../../utils/muscleIntelligence';
import {
  EQUIPMENT_CATEGORIES,
  EQUIPMENT_CATEGORY_LABELS,
  EXERCISE_LOAD_MODES,
  EXERCISE_LOAD_MODE_LABELS,
  EXERCISE_TRACKING_MODES,
  EXERCISE_TRACKING_MODE_LABELS,
  filterExerciseDefinitions,
  formatEquipmentSummary,
  formatMuscleSummary,
  getExerciseUsage,
  MOVEMENT_PATTERNS,
  MOVEMENT_PATTERN_LABELS,
} from '../../utils/exerciseResolver';
import {
  Card,
  Button,
  Input,
  Badge,
  EmptyState,
  Stack,
  Grid,
  SegmentedControl,
  DropdownSelect,
  DropdownSelectOption,
  showToast,
  TYPOGRAPHY,
  RADIUS,
  CONTROL_HEIGHT,
  FOCUS,
  TRANSITION,
} from '../ui';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';

export interface ExerciseLibraryProps {
  routines?: Routine[];
  onOpenExerciseEditor: (definition: ExerciseDefinition) => void;
  onCreateNewExercise: () => void;
}

const MUSCLE_FILTER_OPTIONS: DropdownSelectOption<MuscleGroup | 'all'>[] = [
  { value: 'all', label: 'All Muscles' },
  ...ALL_MUSCLE_GROUPS.map((m) => ({ value: m, label: MUSCLE_GROUP_LABELS[m] })),
];

const EQUIPMENT_FILTER_OPTIONS: DropdownSelectOption<EquipmentCategory | 'all'>[] = [
  { value: 'all', label: 'All Equipment' },
  ...EQUIPMENT_CATEGORIES.map((eq) => ({ value: eq, label: EQUIPMENT_CATEGORY_LABELS[eq] })),
];

const PATTERN_FILTER_OPTIONS: DropdownSelectOption<MovementPattern | 'all'>[] = [
  { value: 'all', label: 'All Patterns' },
  ...MOVEMENT_PATTERNS.map((p) => ({ value: p, label: MOVEMENT_PATTERN_LABELS[p] })),
];

const LOAD_MODE_FILTER_OPTIONS: DropdownSelectOption<ExerciseLoadMode | 'all'>[] = [
  { value: 'all', label: 'All Load Modes' },
  ...EXERCISE_LOAD_MODES.map((m) => ({ value: m, label: EXERCISE_LOAD_MODE_LABELS[m] })),
];

const TRACKING_MODE_FILTER_OPTIONS: DropdownSelectOption<ExerciseTrackingMode | 'all'>[] = [
  { value: 'all', label: 'All Tracking Modes' },
  ...EXERCISE_TRACKING_MODES.map((t) => ({ value: t, label: EXERCISE_TRACKING_MODE_LABELS[t] })),
];

export const ExerciseLibrary: React.FC<ExerciseLibraryProps> = ({
  routines: propRoutines,
  onOpenExerciseEditor,
  onCreateNewExercise,
}) => {
  const {
    exerciseDefinitions,
    routines: contextRoutines,
    archiveExerciseDefinition,
    unarchiveExerciseDefinition,
  } = useFitness();
  const { confirm } = useConfirm();

  const routines = propRoutines ?? contextRoutines ?? [];

  const [searchQuery, setSearchQuery] = useState('');
  const [archiveFilter, setArchiveFilter] = useState<'active' | 'archived' | 'all'>('active');
  const [muscleFilter, setMuscleFilter] = useState<MuscleGroup | 'all'>('all');
  const [equipmentFilter, setEquipmentFilter] = useState<EquipmentCategory | 'all'>('all');
  const [patternFilter, setPatternFilter] = useState<MovementPattern | 'all'>('all');
  const [loadModeFilter, setLoadModeFilter] = useState<ExerciseLoadMode | 'all'>('all');
  const [trackingFilter, setTrackingFilter] = useState<ExerciseTrackingMode | 'all'>('all');
  const [showMoreFilters, setShowMoreFilters] = useState(false);

  const activeCount = useMemo(
    () => (exerciseDefinitions || []).filter((d) => !d.archivedAt).length,
    [exerciseDefinitions]
  );

  const filteredItems = useMemo(() => {
    const filtered = filterExerciseDefinitions(exerciseDefinitions || [], {
      query: searchQuery,
      archiveFilter,
      muscle: muscleFilter,
      equipment: equipmentFilter,
      movementPattern: patternFilter,
      loadMode: loadModeFilter,
      trackingMode: trackingFilter,
    });
    return [...filtered].sort((a, b) => a.name.localeCompare(b.name));
  }, [
    exerciseDefinitions,
    searchQuery,
    archiveFilter,
    muscleFilter,
    equipmentFilter,
    patternFilter,
    loadModeFilter,
    trackingFilter,
  ]);

  const hasSecondaryFilters =
    patternFilter !== 'all' || loadModeFilter !== 'all' || trackingFilter !== 'all';

  const clearFilters = () => {
    setSearchQuery('');
    setMuscleFilter('all');
    setEquipmentFilter('all');
    setPatternFilter('all');
    setLoadModeFilter('all');
    setTrackingFilter('all');
    setArchiveFilter('active');
  };

  const handleArchiveToggle = async (def: ExerciseDefinition) => {
    const isArchived = Boolean(def.archivedAt && def.archivedAt > 0);
    if (isArchived) {
      await unarchiveExerciseDefinition(def.id);
      haptics.success();
      showToast({ message: `Restored "${def.name}"`, tone: 'success' });
      return;
    }

    const usage = getExerciseUsage(def.id, routines);
    const activeUsageCount = usage.routines.filter((r) => r.status !== 'archived').length;
    const proceed = await confirm({
      title: 'Archive Exercise',
      message:
        activeUsageCount > 0
          ? `Archive "${def.name}"? It is currently used in ${activeUsageCount} active ${activeUsageCount === 1 ? 'routine' : 'routines'}. Archiving hides it from new pickers while keeping historical logs and existing routine references intact.`
          : `Archive "${def.name}"? You can restore it anytime from Archived exercises. Historical logs remain preserved.`,
      isDanger: activeUsageCount > 0,
    });
    if (!proceed) return;

    haptics.warning();
    await archiveExerciseDefinition(def.id);
    showToast({ message: `Archived "${def.name}"`, tone: 'info' });
  };

  return (
    <Stack spacing="lg">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className={cn(TYPOGRAPHY.titleSubsection, 'text-white')}>
            Exercise Library ({activeCount})
          </h3>
          <p className={cn(TYPOGRAPHY.bodySecondary, 'mt-0.5')}>
            Canonical exercise definitions, muscle mappings, equipment, and movement patterns.
          </p>
        </div>

        <Button
          variant="primary"
          size="sm"
          icon={<Plus size={14} />}
          onClick={onCreateNewExercise}
          className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
        >
          New Exercise
        </Button>
      </div>

      {/* Search & Archive Segmented Control */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="flex-1 min-w-0">
          <Input
            placeholder="Search by name, alias, muscle, equipment, or tag..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            leftIcon={<Search size={14} className="text-zinc-500" />}
            aria-label="Search Exercise Library"
          />
        </div>

        <SegmentedControl<'active' | 'archived' | 'all'>
          value={archiveFilter}
          onChange={(val) => {
            haptics.selection();
            setArchiveFilter(val);
          }}
          accent="orange"
          options={[
            { value: 'active', label: 'Active' },
            { value: 'archived', label: 'Archived' },
            { value: 'all', label: 'All' },
          ]}
        />
      </div>

      {/* Primary Muscle & Equipment Filters + More Filters Disclosure */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row gap-2.5 items-stretch sm:items-center">
          <div className="flex-1 min-w-0">
            <DropdownSelect<MuscleGroup | 'all'>
              ariaLabel="Filter by muscle group"
              value={muscleFilter}
              options={MUSCLE_FILTER_OPTIONS}
              onChange={(val) => {
                haptics.selection();
                setMuscleFilter(val);
              }}
            />
          </div>

          <div className="flex-1 min-w-0">
            <DropdownSelect<EquipmentCategory | 'all'>
              ariaLabel="Filter by equipment"
              value={equipmentFilter}
              options={EQUIPMENT_FILTER_OPTIONS}
              onChange={(val) => {
                haptics.selection();
                setEquipmentFilter(val);
              }}
            />
          </div>

          <Button
            variant={showMoreFilters || hasSecondaryFilters ? 'secondary' : 'outline'}
            size="sm"
            icon={<SlidersHorizontal size={13} />}
            aria-expanded={showMoreFilters}
            onClick={() => setShowMoreFilters((v) => !v)}
            className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[40px] sm:min-w-0 shrink-0')}
          >
            {hasSecondaryFilters ? 'More Filters · Active' : 'More Filters'}
          </Button>
        </div>

        {showMoreFilters && (
          <Card variant="standard" surface="recessed" padding="compact" className="space-y-3">
            <Grid cols={1} colsMd={3} gap="sm">
              <div className="space-y-1">
                <label className={cn(TYPOGRAPHY.label, 'block')}>Movement Pattern</label>
                <DropdownSelect<MovementPattern | 'all'>
                  ariaLabel="Filter by movement pattern"
                  value={patternFilter}
                  options={PATTERN_FILTER_OPTIONS}
                  onChange={setPatternFilter}
                />
              </div>

              <div className="space-y-1">
                <label className={cn(TYPOGRAPHY.label, 'block')}>Load Mode</label>
                <DropdownSelect<ExerciseLoadMode | 'all'>
                  ariaLabel="Filter by load mode"
                  value={loadModeFilter}
                  options={LOAD_MODE_FILTER_OPTIONS}
                  onChange={setLoadModeFilter}
                />
              </div>

              <div className="space-y-1">
                <label className={cn(TYPOGRAPHY.label, 'block')}>Tracking Mode</label>
                <DropdownSelect<ExerciseTrackingMode | 'all'>
                  ariaLabel="Filter by tracking mode"
                  value={trackingFilter}
                  options={TRACKING_MODE_FILTER_OPTIONS}
                  onChange={setTrackingFilter}
                />
              </div>
            </Grid>

            {hasSecondaryFilters && (
              <div className="flex justify-end">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    setPatternFilter('all');
                    setLoadModeFilter('all');
                    setTrackingFilter('all');
                  }}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                >
                  Clear Secondary Filters
                </Button>
              </div>
            )}
          </Card>
        )}
      </div>

      {/* Exercise List */}
      <div className="space-y-2.5" data-testid="exercise-library-list">
        {filteredItems.length === 0 ? (
          <EmptyState
            icon={Dumbbell}
            title="No exercises match your filters"
            description="Adjust your search filters or create a new custom exercise definition."
            action={{
              label:
                searchQuery || muscleFilter !== 'all' || equipmentFilter !== 'all' || hasSecondaryFilters
                  ? 'Reset Filters'
                  : '+ New Exercise',
              onClick:
                searchQuery || muscleFilter !== 'all' || equipmentFilter !== 'all' || hasSecondaryFilters
                  ? clearFilters
                  : onCreateNewExercise,
            }}
          />
        ) : (
          filteredItems.map((def) => {
            const isArchived = Boolean(def.archivedAt && def.archivedAt > 0);
            const hasPriority = (def.tags || []).includes('priority');
            const hasDaily = (def.tags || []).includes('daily');
            const eqSummary = formatEquipmentSummary(def.equipment, def.customEquipment);
            const muscleSummary = formatMuscleSummary(
              def.primaryMuscles,
              def.secondaryMuscles,
              def.target
            );
            const usage = getExerciseUsage(def.id, routines);

            return (
              <Card
                key={def.id}
                variant="standard"
                surface="base"
                padding="standard"
                className={cn(
                  'flex flex-col sm:flex-row sm:items-center justify-between gap-3 group select-none',
                  isArchived && 'opacity-75'
                )}
              >
                <button
                  type="button"
                  onClick={() => onOpenExerciseEditor(def)}
                  className={cn(
                    'text-left space-y-1.5 min-w-0 flex-1 p-1 -m-1',
                    CONTROL_HEIGHT.touchTarget,
                    'sm:min-h-0',
                    RADIUS.badge,
                    FOCUS.visible,
                    TRANSITION.colors
                  )}
                  aria-label={`Edit ${def.name} definition`}
                >
                  <div className="flex items-center gap-2 flex-wrap">
                    <span
                      className={cn(
                        'font-bold text-white text-sm break-words group-hover:text-orange-400',
                        TRANSITION.colors
                      )}
                    >
                      {def.name}
                    </span>
                    {hasPriority && (
                      <Badge label="PRIORITY" color="orange" size="sm" dot={false} />
                    )}
                    {hasDaily && (
                      <Badge label="DAILY" color="amber" size="sm" dot={false} />
                    )}
                    {eqSummary && (
                      <Badge
                        label={eqSummary}
                        color="zinc"
                        variant="outline"
                        size="sm"
                        dot={false}
                      />
                    )}
                    {isArchived && (
                      <Badge
                        label="ARCHIVED"
                        color="zinc"
                        variant="subtle"
                        size="sm"
                        dot={false}
                      />
                    )}
                  </div>

                  <div className={cn(TYPOGRAPHY.label, 'flex items-center gap-1.5 flex-wrap break-words')}>
                    <span className="text-zinc-300 font-bold">{muscleSummary}</span>
                    <span aria-hidden="true">·</span>
                    <span className="text-zinc-400">
                      {(() => {
                        const activeUsage = usage.routines.filter((r) => r.status !== 'archived').length;
                        const archivedUsage = usage.routines.length - activeUsage;
                        return `Used in ${activeUsage} ${activeUsage === 1 ? 'routine' : 'routines'}${
                          archivedUsage > 0 ? ` (+${archivedUsage} archived)` : ''
                        }`;
                      })()}
                    </span>
                  </div>
                </button>

                <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={isArchived ? <RotateCcw size={12} /> : <Archive size={12} />}
                    onClick={() => handleArchiveToggle(def)}
                    className={cn(
                      CONTROL_HEIGHT.touchTarget,
                      'sm:min-h-[32px] sm:min-w-0',
                      isArchived ? 'text-emerald-400 hover:text-emerald-300' : 'text-zinc-400 hover:text-amber-400'
                    )}
                  >
                    {isArchived ? 'Restore' : 'Archive'}
                  </Button>

                  <Button
                    variant="outline"
                    size="sm"
                    icon={<Edit3 size={12} />}
                    onClick={() => onOpenExerciseEditor(def)}
                    className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                  >
                    Edit Definition
                  </Button>
                </div>
              </Card>
            );
          })
        )}
      </div>
    </Stack>
  );
};
