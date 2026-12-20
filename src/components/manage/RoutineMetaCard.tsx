import React from 'react';
import { Edit3 } from 'lucide-react';
import { Routine, WorkoutType } from '../../types/fitness';
import {
  Badge,
  Button,
  Card,
  DropdownSelect,
  DropdownSelectOption,
  Grid,
  Input,
  Textarea,
  WorkoutColorIndicator,
} from '../ui';
import { CONTROL_HEIGHT, TYPOGRAPHY } from '../../styles/tokens';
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

export interface RoutineMetaCardProps {
  draftRoutine: Routine;
  isRest: boolean;
  isEditingMeta: boolean;
  showCardioEditor: boolean;
  onSetEditingMeta: (editing: boolean) => void;
  onSetShowCardioEditor: React.Dispatch<React.SetStateAction<boolean>>;
  onUpdateRoutine: React.Dispatch<React.SetStateAction<Routine>>;
}

export const RoutineMetaCard: React.FC<RoutineMetaCardProps> = ({
  draftRoutine,
  isRest,
  isEditingMeta,
  showCardioEditor,
  onSetEditingMeta,
  onSetShowCardioEditor,
  onUpdateRoutine,
}) => (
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
                    onUpdateRoutine((prev) => ({ ...prev, name: e.target.value }))
                  }
                  placeholder="Routine Name"
                />
                <Input
                  size="sm"
                  label="Badge"
                  value={draftRoutine.badge || ''}
                  onChange={(e) =>
                    onUpdateRoutine((prev) => ({ ...prev, badge: e.target.value }))
                  }
                  placeholder="e.g. PUSH A"
                />
                <div className="space-y-1">
                  <label className={cn(TYPOGRAPHY.label, 'block')}>Workout Type</label>
                  <DropdownSelect<WorkoutType>
                    ariaLabel="Routine type"
                    value={draftRoutine.type}
                    options={ROUTINE_TYPE_OPTIONS}
                    onChange={(t) => onUpdateRoutine((prev) => ({ ...prev, type: t }))}
                  />
                </div>
              </Grid>

              <Textarea
                label="Description"
                value={draftRoutine.description || ''}
                onChange={(e) =>
                  onUpdateRoutine((prev) => ({ ...prev, description: e.target.value }))
                }
                rows={2}
                placeholder="Optional notes about focus or pacing..."
              />

              <div className="flex items-center justify-between gap-2 flex-wrap">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => {
                    onSetShowCardioEditor((v) => !v);
                    if (!draftRoutine.cardio && !showCardioEditor) {
                      onUpdateRoutine((prev) => ({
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
                  onClick={() => onSetEditingMeta(false)}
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
                        onUpdateRoutine((prev) => ({ ...prev, cardio: null }));
                        onSetShowCardioEditor(false);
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
                        onUpdateRoutine((prev) => ({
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
                        onUpdateRoutine((prev) => ({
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
                        onUpdateRoutine((prev) => ({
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
                  onClick={() => onSetEditingMeta(true)}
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
);
