import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Edit3,
  Layers,
  Minus,
  Plus,
  Shuffle,
  Trash2,
  Unlink,
} from 'lucide-react';
import {
  DistanceUnit,
  ExerciseDefinition,
  ResolvedRoutineExercise,
  RoutineExercise,
  SetPrescription,
  SetType,
  UnitSystem,
} from '../../types/fitness';
import { formatMuscleSummary } from '../../utils/exerciseResolver';
import {
  convertDistanceForDisplay,
  convertDistanceInputToMeters,
  convertWeightForDisplay,
  convertWeightInputToKg,
  parseDurationToSeconds,
  roundWeightForDisplay,
} from '../../utils/unitConversion';
import { ExerciseAlternativePicker } from './ExerciseAlternativePicker';
import {
  Badge,
  Button,
  Card,
  Checkbox,
  DropdownSelect,
  DropdownSelectOption,
  Grid,
  Input,
  ToggleChip,
} from '../ui';
import {
  BORDER,
  CONTROL_HEIGHT,
  FOCUS,
  MOTION_CONFIG,
  RADIUS,
  SURFACE,
  TRANSITION,
  TYPOGRAPHY,
} from '../../styles/tokens';
import { cn } from '../../lib/utils';

const SET_TYPE_OPTIONS: DropdownSelectOption<SetType>[] = [
  { value: 'working', label: 'Working' },
  { value: 'warmup', label: 'Warmup' },
  { value: 'drop', label: 'Drop' },
  { value: 'failure', label: 'Failure' },
  { value: 'amrap', label: 'AMRAP' },
];

export interface RoutineAssignmentCardProps {
  assignment: RoutineExercise;
  index: number;
  resolvedEx: ResolvedRoutineExercise;
  exerciseDefinitions: ExerciseDefinition[];
  isExpanded: boolean;
  isFirst: boolean;
  isLast: boolean;
  isSelectedForSuperset: boolean;
  supersetLabel?: string;
  showPrescriptions: boolean;
  showAlternatives: boolean;
  restValue: string;
  unitSystem: UnitSystem;
  distanceUnit: DistanceUnit;
  weightUnitLabel: string;
  shouldReduceMotion: boolean | null;
  onToggleSupersetSelect: (assignmentId: string) => void;
  onToggleExpand: (assignmentId: string) => void;
  onMove: (index: number, direction: 'up' | 'down') => void;
  onSetCountChange: (assignment: RoutineExercise, nextCountRaw: number) => void;
  onFieldChange: <K extends keyof RoutineExercise>(
    assignmentId: string,
    field: K,
    value: RoutineExercise[K]
  ) => void;
  onRestTextChange: (assignmentId: string, raw: string) => void;
  onToggleCustomizeSets: (assignment: RoutineExercise) => void;
  onToggleShowPrescriptions: (assignmentId: string) => void;
  onToggleShowAlternatives: (assignmentId: string) => void;
  onUngroupSuperset: (assignmentId: string) => void;
  onUpdatePrescription: (
    assignment: RoutineExercise,
    spId: string,
    patch: Partial<SetPrescription>
  ) => void;
  onToggleTag: (assignment: RoutineExercise, tag: 'priority' | 'daily') => void;
  onOpenExerciseEditor: (assignment: RoutineExercise, resolved: ResolvedRoutineExercise) => void;
  onRemove: (assignment: RoutineExercise, exName: string) => void;
}

export const RoutineAssignmentCard: React.FC<RoutineAssignmentCardProps> = ({
  assignment,
  index,
  resolvedEx,
  exerciseDefinitions,
  isExpanded,
  isFirst,
  isLast,
  isSelectedForSuperset,
  supersetLabel,
  showPrescriptions,
  showAlternatives,
  restValue,
  unitSystem,
  distanceUnit,
  weightUnitLabel,
  shouldReduceMotion,
  onToggleSupersetSelect,
  onToggleExpand,
  onMove,
  onSetCountChange,
  onFieldChange,
  onRestTextChange,
  onToggleCustomizeSets,
  onToggleShowPrescriptions,
  onToggleShowAlternatives,
  onUngroupSuperset,
  onUpdatePrescription,
  onToggleTag,
  onOpenExerciseEditor,
  onRemove,
}) => {
  const exPanelId = `workout-ex-panel-${assignment.id}`;
  const isPriority = (assignment.tags || []).includes('priority');
  const isDaily = (assignment.tags || []).includes('daily');
  const hasCustomPrescriptions = Boolean(
    assignment.setPrescriptions && assignment.setPrescriptions.length > 0
  );
  const altCount = assignment.alternativeExerciseDefinitionIds?.length ?? 0;

  return (
    <div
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
            checked={isSelectedForSuperset}
            onChange={() => onToggleSupersetSelect(assignment.id)}
          />

          <button
            type="button"
            onClick={() => onToggleExpand(assignment.id)}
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
            onClick={() => onMove(index, 'up')}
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
            onClick={() => onMove(index, 'down')}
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
            onClick={() => onToggleExpand(assignment.id)}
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
                      onSetCountChange(assignment, assignment.prescribedSets - 1)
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
                      onSetCountChange(assignment, assignment.prescribedSets + 1)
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
                  onFieldChange(assignment.id, 'prescribedReps', e.target.value)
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
                onChange={(e) => onRestTextChange(assignment.id, e.target.value)}
              />
            </Grid>

            <Input
              size="sm"
              label="Execution Cues & Notes"
              value={assignment.note || ''}
              placeholder="e.g. 45° elbow tuck; pause 1s at stretch."
              onChange={(e) =>
                onFieldChange(assignment.id, 'note', e.target.value)
              }
            />

            {/* Progressive Disclosure: Per-Set Prescriptions & Alternatives & Superset */}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={hasCustomPrescriptions ? 'secondary' : 'outline'}
                size="sm"
                icon={<Layers size={12} />}
                onClick={() => onToggleCustomizeSets(assignment)}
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
                  onClick={() => onToggleShowPrescriptions(assignment.id)}
                  className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
                >
                  {showPrescriptions ? 'Hide Set Table' : 'Show Set Table'}
                </Button>
              )}

              <Button
                variant={altCount > 0 ? 'secondary' : 'outline'}
                size="sm"
                icon={<Shuffle size={12} />}
                onClick={() => onToggleShowAlternatives(assignment.id)}
                className={cn(CONTROL_HEIGHT.touchTarget, 'sm:min-h-[32px] sm:min-w-0')}
              >
                Alternatives{altCount > 0 ? ` (${altCount})` : ''}
              </Button>

              {assignment.supersetGroupId && (
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<Unlink size={12} />}
                  onClick={() => onUngroupSuperset(assignment.id)}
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
                                onUpdatePrescription(assignment, sp.id, { type: val })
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
                              onUpdatePrescription(assignment, sp.id, {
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
                                  onUpdatePrescription(assignment, sp.id, {
                                    targetDurationSeconds: undefined,
                                  });
                                  return;
                                }
                                const val = Number(raw);
                                if (Number.isFinite(val) && val >= 0) {
                                  onUpdatePrescription(assignment, sp.id, {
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
                                  onUpdatePrescription(assignment, sp.id, {
                                    targetDistanceMeters: undefined,
                                  });
                                  return;
                                }
                                const val = Number(raw);
                                if (Number.isFinite(val) && val >= 0) {
                                  onUpdatePrescription(assignment, sp.id, {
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
                                  onUpdatePrescription(assignment, sp.id, {
                                    targetWeightKg: undefined,
                                  });
                                  return;
                                }
                                const val = Number(raw);
                                if (Number.isFinite(val)) {
                                  onUpdatePrescription(assignment, sp.id, {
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
                              onUpdatePrescription(assignment, sp.id, {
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
                              onUpdatePrescription(assignment, sp.id, {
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
                              onUpdatePrescription(assignment, sp.id, {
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
                  onFieldChange(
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
                  onClick={() => onToggleTag(assignment, 'priority')}
                >
                  {isPriority ? '★ Priority Item' : '+ Mark Priority'}
                </ToggleChip>
                <ToggleChip
                  selected={isDaily}
                  color="amber"
                  onClick={() => onToggleTag(assignment, 'daily')}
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
                  onClick={() => onRemove(assignment, resolvedEx.name)}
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
};
