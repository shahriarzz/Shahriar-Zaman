import React from 'react';
import { Search } from 'lucide-react';
import { ExerciseDefinition, RoutineExercise } from '../../types/fitness';
import { formatEquipmentSummary, formatMuscleSummary } from '../../utils/exerciseResolver';
import { cn } from '../../lib/utils';
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  DialogHeader,
  Input,
} from '../ui';
import { BORDER, CONTROL_HEIGHT, RADIUS, SURFACE, TYPOGRAPHY } from '../../styles/tokens';

export interface SwapExerciseDialogProps {
  swapAssignment: RoutineExercise | null;
  currentPerformedDef: ExerciseDefinition | undefined;
  plannedDef: ExerciseDefinition | undefined;
  hasSessionSubstitution: boolean;
  alternativeDefs: ExerciseDefinition[];
  libraryCandidates: ExerciseDefinition[];
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onClose: () => void;
  onSessionOnlySwap: (def: ExerciseDefinition) => void;
  onPermanentRoutineSwap: (def: ExerciseDefinition) => Promise<void> | void;
}

export const SwapExerciseDialog: React.FC<SwapExerciseDialogProps> = ({
  swapAssignment,
  currentPerformedDef,
  plannedDef,
  hasSessionSubstitution,
  alternativeDefs,
  libraryCandidates,
  searchQuery,
  onSearchChange,
  onClose,
  onSessionOnlySwap,
  onPermanentRoutineSwap,
}) => (
  <Dialog
    isOpen={Boolean(swapAssignment)}
    onClose={onClose}
    size="md"
  >
    <DialogHeader
      eyebrow="Exercise Substitution"
      title={swapAssignment ? `Swap ${currentPerformedDef?.name || 'Exercise'}` : 'Swap Exercise'}
    />
    <DialogBody className="my-4 space-y-4">
      {swapAssignment && hasSessionSubstitution && (
        <div className={cn("p-3 border flex items-center justify-between gap-2", SURFACE.recessed, BORDER.subtle, RADIUS.card)}>
          <div className="min-w-0">
            <div className={cn(TYPOGRAPHY.caption, "text-zinc-400")}>Originally planned</div>
            <div className="text-sm font-bold text-white truncate">
              {plannedDef?.name || 'Original Exercise'}
            </div>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => {
              if (plannedDef) onSessionOnlySwap(plannedDef);
            }}
          >
            Revert to Planned
          </Button>
        </div>
      )}

      {alternativeDefs.length > 0 && (
        <div className="space-y-2">
          <div className={cn(TYPOGRAPHY.eyebrow, "text-orange-400")}>Configured Alternatives</div>
          <div className="space-y-1.5">
            {alternativeDefs.map((def) => (
              <div
                key={`alt-${def.id}`}
                className={cn("p-2.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-2", SURFACE.recessed, BORDER.standard, RADIUS.button)}
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white break-words">{def.name}</div>
                  <div className={cn(TYPOGRAPHY.caption, "text-zinc-400")}>
                    {formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, def.target)}
                    {def.equipment?.length ? ` · ${formatEquipmentSummary(def.equipment, def.customEquipment)}` : ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button variant="primary" size="sm" onClick={() => onSessionOnlySwap(def)}>
                    This Session
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void onPermanentRoutineSwap(def)}>
                    Update Routine
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>All Active Exercises</div>
        <Input
          size="sm"
          value={searchQuery}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Search exercises by name, muscle, or equipment..."
          leftIcon={<Search size={13} className="text-zinc-500" />}
          aria-label="Search exercises to swap"
        />
        <div className="max-h-60 overflow-y-auto custom-scrollbar space-y-1.5 pr-1">
          {libraryCandidates.length === 0 ? (
            <p className={cn(TYPOGRAPHY.bodySecondary, "text-center py-4 text-zinc-400")}>
              No matching active exercises found.
            </p>
          ) : (
            libraryCandidates.map((def) => (
              <div
                key={`lib-swap-${def.id}`}
                className={cn("p-2.5 border flex flex-col sm:flex-row sm:items-center justify-between gap-2", SURFACE.subtle, BORDER.subtle, RADIUS.button)}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-white break-words">{def.name}</div>
                  <div className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                    {formatMuscleSummary(def.primaryMuscles, def.secondaryMuscles, def.target)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <Button variant="secondary" size="sm" onClick={() => onSessionOnlySwap(def)}>
                    This Session
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void onPermanentRoutineSwap(def)}>
                    Update Routine
                  </Button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </DialogBody>
    <DialogFooter className="mt-4">
      <Button variant="outline" size="md" onClick={onClose}>
        Close
      </Button>
    </DialogFooter>
  </Dialog>
);

export interface IncompleteSessionDialogProps {
  isOpen: boolean;
  completedProgrammedSets: number;
  totalProgrammedSets: number;
  remainingProgrammedSets: number;
  isSubmitting: boolean;
  isFinishing: boolean;
  onClose: () => void;
  onConfirmFinish: () => void;
}

export const IncompleteSessionDialog: React.FC<IncompleteSessionDialogProps> = ({
  isOpen,
  completedProgrammedSets,
  totalProgrammedSets,
  remainingProgrammedSets,
  isSubmitting,
  isFinishing,
  onClose,
  onConfirmFinish,
}) => (
  <Dialog
    isOpen={isOpen}
    onClose={onClose}
    size="sm"
  >
    <DialogHeader
      eyebrow="Incomplete Session"
      title="Finish Workout Early?"
    />
    <DialogBody className="my-4 space-y-3">
      <div className={cn("grid grid-cols-2 gap-3 p-3 border text-center", SURFACE.recessed, BORDER.subtle, RADIUS.card)}>
        <div>
          <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block mb-1")}>Completed</span>
          <span className="text-base font-bold font-mono tabular-nums text-white">
            {completedProgrammedSets}/{totalProgrammedSets}
          </span>
        </div>
        <div>
          <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block mb-1")}>Remaining</span>
          <span className="text-base font-bold font-mono tabular-nums text-amber-400">
            {remainingProgrammedSets}
          </span>
        </div>
      </div>
      <p className={TYPOGRAPHY.bodySecondary}>
        Your completed sets and logged numbers will still be saved to history.
      </p>
    </DialogBody>
    <DialogFooter className="mt-4">
      <Button
        variant="secondary"
        size="md"
        onClick={onClose}
        className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
      >
        Return to Session
      </Button>
      <Button
        variant="primary"
        size="md"
        disabled={isSubmitting || isFinishing}
        loading={isSubmitting}
        onClick={onConfirmFinish}
        className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
      >
        Finish Anyway
      </Button>
    </DialogFooter>
  </Dialog>
);
