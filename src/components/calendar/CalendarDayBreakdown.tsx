import React from 'react';
import { Calendar as CalendarIcon, AlertCircle } from 'lucide-react';
import { WORKOUT_COLORS } from '../../utils/fitnessHelpers';
import { parseStrictWeight } from '../../utils/fitnessCalculations';
import {
  formatDistance,
  formatDurationSeconds,
  formatWeight,
} from '../../utils/unitConversion';
import {
  DistanceUnit,
  Routine,
  RoutineExercise,
  SessionLog,
  SetLog,
  UnitSystem,
} from '../../types/fitness';
import { ResolvedExerciseMeta } from '../../utils/exerciseResolver';
import { ScheduledDayState } from '../../utils/programSchedule';
import {
  Badge,
  Card,
  Button,
  EmptyState,
  TYPOGRAPHY,
  BORDER,
  SURFACE,
  RADIUS,
  SEMANTIC_COLORS,
  CONTROL_HEIGHT,
} from '../ui';
import { cn } from '../../lib/utils';

interface CalendarDayBreakdownProps {
  selectedLog: SessionLog | null;
  selectedLogIsFuture: boolean;
  isSelectedDateFuture: boolean;
  isSelectedDateToday: boolean;
  isSelectedDatePast: boolean;
  expectedWoForSelected: Routine | null;
  selectedDayState: ScheduledDayState | null;
  isSelectedScheduledRest: boolean;
  assignmentMap: Map<string, RoutineExercise>;
  resolveExerciseMeta: (id: string) => ResolvedExerciseMeta;
  unitSystem: UnitSystem;
  unitLabel: string;
  distanceUnit: DistanceUnit;
  onStartWorkout?: (workoutId: string) => void;
}

export const CalendarDayBreakdown: React.FC<CalendarDayBreakdownProps> = ({
  selectedLog,
  selectedLogIsFuture,
  isSelectedDateFuture,
  isSelectedDateToday,
  isSelectedDatePast,
  expectedWoForSelected,
  selectedDayState,
  isSelectedScheduledRest,
  assignmentMap,
  resolveExerciseMeta,
  unitSystem,
  unitLabel,
  distanceUnit,
  onStartWorkout,
}) => (
  <>
    {/* 1. PRIMARY SECTION: Exercise & Set Breakdown (Logged or Future Planned) */}
    {selectedLog && (
      <div className="space-y-3" data-testid="calendar-exercise-breakdown">
        <div className="flex items-center justify-between">
          <span className={TYPOGRAPHY.label}>
            {selectedLogIsFuture ? 'Planned Exercise Breakdown' : 'Exercise Breakdown'}
          </span>
          <span className={TYPOGRAPHY.metadata}>
            {selectedLogIsFuture
              ? `${Object.keys(selectedLog.sets || {}).length} exercises · planned only`
              : `${Object.keys(selectedLog.sets || {}).length} exercises`}
          </span>
        </div>

        <div className={cn("border divide-y divide-zinc-800/60 overflow-hidden", RADIUS.card, BORDER.subtle, SURFACE.recessed)}>
          {Object.entries(selectedLog.sets || {}).map(([exKey, sets]) => {
            const snap = selectedLog.exerciseSnapshots?.[exKey];
            const assignment = assignmentMap.get(exKey);
            const performedDefId =
              snap?.exerciseDefinitionId ||
              assignment?.exerciseDefinitionId ||
              exKey;
            const meta = resolveExerciseMeta(performedDefId);
            const plannedMeta = snap?.plannedExerciseDefinitionId
              ? resolveExerciseMeta(snap.plannedExerciseDefinitionId)
              : null;
            const setsList = (sets as SetLog[]) || [];
            const doneSets = selectedLogIsFuture ? [] : setsList.filter(s => s && s.done);
            const trackingMode = snap?.trackingMode ?? meta?.trackingMode;

            if (setsList.length === 0) return null;

            return (
              <div
                key={exKey}
                className="p-3 space-y-2"
              >
                <div className="flex justify-between items-start gap-2">
                  <div className="min-w-0">
                    <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-white leading-tight break-words")}>
                      {snap?.name || meta?.name || 'Custom Exercise'}
                    </h5>
                    {snap?.isSubstitution && plannedMeta && !plannedMeta.isUnknown ? (
                      <span className={cn(TYPOGRAPHY.caption, "text-amber-400/90 block")}>
                        Swapped from {plannedMeta.name}
                      </span>
                    ) : (snap?.target || meta?.target) ? (
                      <span className={TYPOGRAPHY.caption}>
                        {snap?.target || meta?.target}
                      </span>
                    ) : null}
                  </div>
                  {selectedLogIsFuture ? (
                    <Badge
                      label={`${setsList.length} planned`}
                      color="zinc"
                      variant="subtle"
                    />
                  ) : (
                    <Badge
                      label={`${doneSets.length} / ${setsList.length} sets`}
                      color={doneSets.length === setsList.length ? 'emerald' : 'zinc'}
                      variant="subtle"
                    />
                  )}
                </div>

                {/* Set Pills */}
                <div className="flex gap-1.5 flex-wrap pt-0.5">
                  {setsList.map((s, idx) => {
                    const parsedW = parseStrictWeight(s.weight, 0.0001, 5000);
                    const primaryText =
                      trackingMode === 'duration' && typeof s.durationSeconds === 'number' && s.durationSeconds > 0
                        ? formatDurationSeconds(s.durationSeconds)
                        : trackingMode === 'distance' && typeof s.distanceMeters === 'number' && s.distanceMeters > 0
                          ? formatDistance(s.distanceMeters, distanceUnit)
                          : parsedW !== null
                            ? `${formatWeight(parsedW, unitSystem)}${unitLabel}`
                            : 'BW';
                    const showReps =
                      trackingMode !== 'duration' && trackingMode !== 'distance';
                    return (
                      <div
                        key={`set-${exKey}-${idx}`}
                        data-testid={selectedLogIsFuture ? 'calendar-future-planned-set' : undefined}
                        className={cn(
                          "border px-2 py-1 flex items-center gap-1.5",
                          RADIUS.badge,
                          TYPOGRAPHY.metadata,
                          selectedLogIsFuture
                            ? cn(SURFACE.recessed, BORDER.subtle, "text-zinc-300")
                            : s.done
                              ? cn(SURFACE.default, BORDER.strong, "text-white")
                              : cn(SURFACE.recessed, BORDER.subtle, "text-zinc-600 line-through")
                        )}
                      >
                        {s.setType && s.setType !== 'working' && (
                          <span className={cn(TYPOGRAPHY.micro, "text-orange-400 uppercase")}>
                            {s.setType === 'warmup' ? 'W' : s.setType === 'drop' ? 'D' : s.setType === 'failure' ? 'F' : 'A'}
                          </span>
                        )}
                        <span className={selectedLogIsFuture ? "font-semibold text-zinc-200" : "font-bold text-white/90"}>{primaryText}</span>
                        {showReps && (
                          <>
                            <span className={cn(TYPOGRAPHY.micro, "text-zinc-500")}>×</span>
                            <span className="text-zinc-300">{s.reps || '0'}</span>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    )}

    {/* 2. PRIMARY SECTION: Scheduled Workout Preview (Today or Future) */}
    {!selectedLog && (isSelectedDateFuture || isSelectedDateToday) && (expectedWoForSelected || isSelectedScheduledRest) && (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className={cn(TYPOGRAPHY.label, "text-orange-400 flex items-center gap-1.5")}>
            <CalendarIcon size={12} />
            {isSelectedDateToday ? "Today's Scheduled Protocol" : "Scheduled Protocol"}
          </span>
          <span className={TYPOGRAPHY.metadata}>
            {isSelectedScheduledRest
              ? 'Rest Day'
              : `${expectedWoForSelected?.exerciseAssignments?.length || 0} Exercises`}
          </span>
        </div>

        {isSelectedScheduledRest ? (
          <Card variant="standard" padding="standard" className="space-y-2.5 border-emerald-500/30 bg-emerald-500/5">
            <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-emerald-300")}>
              {expectedWoForSelected?.name || selectedDayState?.label || 'Rest & Adaptation Protocol'}
            </h5>
            <p className={cn(TYPOGRAPHY.body, "text-xs text-zinc-300 leading-relaxed")}>
              {selectedDayState?.note || expectedWoForSelected?.description || 'Muscle recovery window. Prioritize hydration, sleep quality, and reaching your daily protein targets.'}
            </p>
          </Card>
        ) : expectedWoForSelected ? (
          <div className="space-y-2">
            <Card variant="standard" padding="compact" className="flex items-center justify-between">
              <div>
                <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Workout Routine</p>
                <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-white")}>{expectedWoForSelected.name}</h5>
              </div>
              <Badge
                label={expectedWoForSelected.type.toUpperCase()}
                colorOverride={WORKOUT_COLORS[expectedWoForSelected.type] || SEMANTIC_COLORS.zinc}
                variant="solid"
              />
            </Card>

            {/* List of Planned Exercises as unified divided rows */}
            <div className={cn("border divide-y divide-zinc-800/60 overflow-hidden", RADIUS.card, BORDER.subtle, SURFACE.recessed)}>
              {(expectedWoForSelected.exerciseAssignments || []).map((ex, eIdx) => {
                const exDefId = ex.exerciseDefinitionId || '';
                const meta = resolveExerciseMeta(exDefId);
                return (
                  <div
                    key={`planned-${ex.id || exDefId || eIdx}`}
                    className="p-3 flex items-center justify-between gap-2"
                  >
                    <div className="space-y-0.5 min-w-0">
                      <p className="text-xs font-semibold text-zinc-200 break-words">{meta?.name || 'Exercise'}</p>
                      {meta?.target && (
                        <p className={cn(TYPOGRAPHY.caption, "text-zinc-400")}>{meta.target}</p>
                      )}
                    </div>
                    <div className="text-right shrink-0">
                      <span className={cn("font-mono text-xs font-bold text-zinc-200 bg-zinc-900 border border-zinc-800 px-2 py-0.5 tabular-nums", RADIUS.badge)}>
                        {ex.prescribedSets} × {ex.prescribedReps}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            {isSelectedDateToday && onStartWorkout && (
              <Button
                variant="primary"
                size="md"
                fullWidth
                onClick={() => {
                  onStartWorkout(expectedWoForSelected.id);
                }}
                className={cn("mt-2", CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:min-w-0")}
              >
                Start Scheduled Session
              </Button>
            )}
          </div>
        ) : null}
      </div>
    )}

    {/* 3. PRIMARY SECTION: Missed Past Day Preview */}
    {!selectedLog && isSelectedDatePast && (expectedWoForSelected || isSelectedScheduledRest) && (
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <span className={cn(TYPOGRAPHY.label, isSelectedScheduledRest ? "text-emerald-400" : "text-red-400", "flex items-center gap-1.5")}>
            <AlertCircle size={12} />
            {isSelectedScheduledRest ? 'Rest Day' : 'Missed Session Preview'}
          </span>
        </div>

        {isSelectedScheduledRest ? (
          <Card variant="standard" padding="standard" className="space-y-2 border-emerald-500/30 bg-emerald-500/5">
            <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-emerald-300")}>
              {expectedWoForSelected?.name || selectedDayState?.label || 'Scheduled Rest Day'}
            </h5>
            <p className={cn(TYPOGRAPHY.body, "text-xs text-zinc-300 leading-relaxed")}>
              {selectedDayState?.note || 'This date was a planned recovery day.'}
            </p>
          </Card>
        ) : expectedWoForSelected ? (
          <div className="space-y-2.5">
            <Card variant="standard" padding="standard" className="space-y-1.5 border-red-500/30 bg-red-500/5">
              <div className="flex justify-between items-center">
                <h5 className={cn(TYPOGRAPHY.titleSubsection, "text-sm text-white")}>
                  {expectedWoForSelected.name}
                </h5>
                <Badge label="MISSED" color="red" variant="subtle" />
              </div>
              <p className="text-xs text-zinc-400 font-sans">
                No performance log was submitted for this scheduled routine.
              </p>
            </Card>

            {/* List of exercises that were scheduled */}
            <div className="space-y-1.5">
              <span className={cn(TYPOGRAPHY.caption, "text-zinc-400 block font-bold")}>
                Planned Exercises:
              </span>
              <div className={cn("border divide-y divide-zinc-800/60 overflow-hidden", RADIUS.card, BORDER.subtle, SURFACE.recessed)}>
                {(expectedWoForSelected.exerciseAssignments || []).map((ex, eIdx) => {
                  const exDefId = ex.exerciseDefinitionId || '';
                  const meta = resolveExerciseMeta(exDefId);
                  return (
                    <div
                      key={`missed-${ex.id || exDefId || eIdx}`}
                      className="p-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-sans font-semibold text-zinc-200 break-words">{meta?.name || 'Exercise'}</span>
                        {meta?.target && (
                          <span className={cn(TYPOGRAPHY.caption, "text-zinc-400 ml-2")}>({meta.target})</span>
                        )}
                      </div>
                      <span className={cn(TYPOGRAPHY.metadata, "text-zinc-300 shrink-0 tabular-nums")}>
                        {ex.prescribedSets} × {ex.prescribedReps}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : null}
      </div>
    )}

    {/* 4. Empty / Unscheduled Day fallback */}
    {!selectedLog && !expectedWoForSelected && !isSelectedScheduledRest && (
      <EmptyState
        icon={CalendarIcon}
        title="Off-Protocol Day"
        description="No training session was scheduled or recorded."
        size="compact"
      />
    )}
  </>
);
