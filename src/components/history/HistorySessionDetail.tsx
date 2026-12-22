import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { AlertCircle, Check, ChevronRight, TrendingUp, Trophy } from 'lucide-react';
import { DistanceUnit, SessionLog, SetLog, UnitSystem, WorkoutType } from '../../types/fitness';
import { ResolvedExerciseMeta, resolveHistoricalTrackingMode } from '../../utils/exerciseResolver';
import { ExerciseIndexEntry } from '../../utils/fitnessDerivedSelectors';
import { PREvent } from '../../utils/trainingIntelligence';
import { parseStrictReps, parseStrictWeight } from '../../utils/fitnessCalculations';
import { formatDistance, formatDurationSeconds, formatWeight } from '../../utils/unitConversion';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';
import {
  Badge,
  Button,
  BORDER,
  CONTROL_HEIGHT,
  FOCUS,
  MOTION_CONFIG,
  RADIUS,
  SEMANTIC_COLORS,
  SEMANTIC_PALETTE,
  SURFACE,
  TRANSITION,
  TYPOGRAPHY,
  getAccentColor,
} from '../ui';

export interface HistorySessionDetailProps {
  session: SessionLog;
  sessionIndex: number;
  sessionComplete: boolean;
  routineType: WorkoutType | string | undefined;
  sessionPRs: PREvent[];
  selectedExKey: string | null;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  exerciseIndex: Map<string, ExerciseIndexEntry>;
  unitSystem: UnitSystem;
  distanceUnit: DistanceUnit;
  shouldReduceMotion: boolean | null;
  onSelectExKey: (exKey: string | null) => void;
  onOpenExerciseFromSession: (normId: string) => void;
}

export const HistorySessionDetail: React.FC<HistorySessionDetailProps> = ({
  session,
  sessionIndex,
  sessionComplete,
  routineType,
  sessionPRs,
  selectedExKey,
  exerciseMetaById,
  exerciseIndex,
  unitSystem,
  distanceUnit,
  shouldReduceMotion,
  onSelectExKey,
  onOpenExerciseFromSession,
}) => {
  return (
    <>
      {!sessionComplete && (
        <div
          className={cn(
            "p-3 border flex items-start gap-2.5 text-xs",
            RADIUS.card,
            SEMANTIC_PALETTE.amber.compound
          )}
        >
          <AlertCircle size={15} className="shrink-0 mt-0.5 text-amber-400" />
          <div className="space-y-0.5">
            <div className="font-bold uppercase tracking-wide">
              Incomplete / Partial Session
            </div>
            <p className="text-zinc-300 font-sans">
              Recorded work below includes both finished and unfinished sets. Partial
              volume is excluded from completed training analytics and PR records.
            </p>
          </div>
        </div>
      )}

      <div className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
        Session Exercises · Select an exercise to inspect logged sets
      </div>

      <div className="space-y-3">
        {Object.entries(session.sets || {}).map(([exId, rawSets]) => {
          const allSets = Array.isArray(rawSets) ? (rawSets as SetLog[]) : [];
          const doneSets = allSets.filter((s) => s.done);
          const snap = session.exerciseSnapshots?.[exId];
          const performedDefId = snap?.exerciseDefinitionId || exId;
          const meta = exerciseMetaById.get(performedDefId);
          const normId = meta?.id || performedDefId;
          const exerciseName = snap?.name || meta?.name || 'Deleted or Custom Exercise';
          const plannedMeta = snap?.plannedExerciseDefinitionId
            ? exerciseMetaById.get(snap.plannedExerciseDefinitionId)
            : undefined;
          const trackingMode = resolveHistoricalTrackingMode(snap, meta);

          const exKey = `${session.date}_${exId}`;
          const sessionExKey = `${session.id}_${exId}`;
          const isSelected = selectedExKey === sessionExKey;
          const exPanelId = `history-ex-panel-${session.id || sessionIndex}-${exId}`;

          const isSessionPR =
            sessionComplete &&
            sessionPRs.some(
              (pr) =>
                pr.exerciseDefinitionId === normId || pr.exerciseDefinitionId === exId
            );

          let currentMaxWeight = 0;
          let currentMaxReps = 0;
          let currentMaxDuration = 0;
          let currentMaxDistance = 0;
          for (const s of doneSets) {
            const w = parseStrictWeight(s.weight, 0.0001, 5000) ?? 0;
            const r = parseStrictReps(s.reps, 1, 1000) ?? 0;
            if (w > currentMaxWeight) currentMaxWeight = w;
            if (r > currentMaxReps) currentMaxReps = r;
            if (typeof s.durationSeconds === 'number' && s.durationSeconds > currentMaxDuration) {
              currentMaxDuration = s.durationSeconds;
            }
            if (typeof s.distanceMeters === 'number' && s.distanceMeters > currentMaxDistance) {
              currentMaxDistance = s.distanceMeters;
            }
          }

          const exColor =
            (routineType && getAccentColor(routineType as WorkoutType)) ||
            getAccentColor('zinc') ||
            SEMANTIC_COLORS.zinc;
          const hasCompletedHistory = exerciseIndex.has(normId);

          return (
            <div
              key={exId}
              data-history-ex-key={exKey}
              className={cn("border overflow-hidden", BORDER.standard, RADIUS.card, SURFACE.subtle)}
            >
              <button
                type="button"
                aria-expanded={isSelected}
                aria-controls={exPanelId}
                onClick={() => {
                  haptics.selection();
                  onSelectExKey(isSelected ? null : sessionExKey);
                }}
                className={cn(
                  "w-full text-left p-4 pr-12 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-zinc-800/40 cursor-pointer relative",
                  CONTROL_HEIGHT.touchTarget,
                  TRANSITION.colors,
                  FOCUS.visible,
                  isSelected && "bg-zinc-800/30"
                )}
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className="w-1.5 h-1.5 rounded-full shrink-0"
                      style={{ backgroundColor: exColor }}
                    />
                    <h4 className="font-bold text-zinc-200 text-sm tracking-wide break-words">
                      {exerciseName}
                    </h4>
                    {snap?.isSubstitution && plannedMeta && !plannedMeta.isUnknown && (
                      <span className={cn(TYPOGRAPHY.micro, "text-zinc-400")}>
                        Swapped from {plannedMeta.name}
                      </span>
                    )}
                  </div>
                  <div className={cn("flex flex-wrap items-center gap-2", TYPOGRAPHY.label, "text-zinc-400 tabular-nums")}>
                    <span>
                      {doneSets.length === 0
                        ? `0/${allSets.length} sets completed`
                        : doneSets.length === allSets.length
                        ? `${doneSets.length} sets completed`
                        : `${doneSets.length}/${allSets.length} sets completed`}
                    </span>
                    {isSessionPR && (
                      <span className="text-orange-400 font-bold flex items-center gap-1">
                        <Trophy size={10} className="shrink-0" /> PR SET
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-4 self-start sm:self-auto shrink-0">
                  {trackingMode === 'duration' && currentMaxDuration > 0 ? (
                    <div className={cn("px-2.5 py-1 border text-zinc-300 tabular-nums", SURFACE.recessed, BORDER.standard, RADIUS.button, TYPOGRAPHY.metadata)}>
                      Best Set: <span className="text-white font-bold">{formatDurationSeconds(currentMaxDuration)}</span>
                    </div>
                  ) : trackingMode === 'distance' && currentMaxDistance > 0 ? (
                    <div className={cn("px-2.5 py-1 border text-zinc-300 tabular-nums", SURFACE.recessed, BORDER.standard, RADIUS.button, TYPOGRAPHY.metadata)}>
                      Best Set: <span className="text-white font-bold">{formatDistance(currentMaxDistance, distanceUnit)}</span>
                    </div>
                  ) : currentMaxWeight > 0 ? (
                    <div className={cn("px-2.5 py-1 border text-zinc-300 tabular-nums", SURFACE.recessed, BORDER.standard, RADIUS.button, TYPOGRAPHY.metadata)}>
                      Peak Today: <span className="text-white font-bold">{formatWeight(currentMaxWeight, unitSystem)}</span>
                    </div>
                  ) : currentMaxReps > 0 ? (
                    <div className={cn("px-2.5 py-1 border text-zinc-300 tabular-nums", SURFACE.recessed, BORDER.standard, RADIUS.button, TYPOGRAPHY.metadata)}>
                      Best Set: <span className="text-white font-bold">{currentMaxReps} reps</span>
                    </div>
                  ) : null}
                  <ChevronRight
                    size={14}
                    aria-hidden="true"
                    className={cn("text-zinc-500 absolute right-4 top-1/2 -translate-y-1/2", TRANSITION.transform, isSelected && "rotate-90")}
                    style={isSelected ? { color: exColor } : undefined}
                  />
                </div>
              </button>

              {/* Session-Only Logged Set Details (NO nested lifetime chart or all-time history) */}
              <AnimatePresence>
                {isSelected && (
                  <motion.div
                    id={exPanelId}
                    initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
                    animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
                    exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
                    transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
                    className={cn("border-t p-4 sm:p-5 space-y-3", BORDER.standard, SURFACE.recessed)}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>
                          Session Set Breakdown
                        </span>
                        {isSessionPR && (
                          <Badge label="PR PEAK" color="orange" size="sm" dot={false} />
                        )}
                      </div>

                      {hasCompletedHistory && (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={<TrendingUp size={13} />}
                          onClick={() => {
                            haptics.selection();
                            onOpenExerciseFromSession(normId);
                          }}
                          className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0 text-indigo-400")}
                        >
                          Exercise Progression
                        </Button>
                      )}
                    </div>

                    {allSets.length === 0 ? (
                      <div className={cn("p-3 border text-xs text-zinc-400 font-mono", SURFACE.subtle, BORDER.standard, RADIUS.card)}>
                        No set rows logged for this exercise in this session.
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {allSets.map((s, setIdx) => {
                          const weightNum = parseStrictWeight(s.weight, 0.0001, 5000);
                          const hasReps = Boolean(s.reps && String(s.reps).trim() !== '');
                          const perfText =
                            trackingMode === 'duration' && typeof s.durationSeconds === 'number'
                              ? formatDurationSeconds(s.durationSeconds)
                              : trackingMode === 'distance' && typeof s.distanceMeters === 'number'
                              ? formatDistance(s.distanceMeters, distanceUnit)
                              : weightNum !== null
                              ? `${formatWeight(weightNum, unitSystem)} × ${hasReps ? `${s.reps} reps` : '—'}`
                              : hasReps
                              ? `${s.reps} reps`
                              : '—';

                          return (
                            <div
                              key={s.id || `${exId}_set_${setIdx}`}
                              className={cn(
                                "flex items-center justify-between gap-3 px-3 py-2 border text-xs font-mono tabular-nums",
                                RADIUS.button,
                                s.done
                                  ? cn(SURFACE.subtle, BORDER.standard, "text-zinc-200")
                                  : cn(SURFACE.recessed, BORDER.subtle, "text-zinc-400")
                              )}
                            >
                              <div className="flex flex-wrap items-center gap-2 min-w-0">
                                <span className="text-zinc-400 font-bold">
                                  Set {setIdx + 1}
                                </span>
                                <span className={cn("font-bold", s.done ? "text-white" : "text-zinc-400")}>
                                  {perfText}
                                </span>
                                {s.setType && s.setType !== 'working' && (
                                  <Badge label={s.setType} color="zinc" variant="outline" size="sm" dot={false} />
                                )}
                                {typeof s.rpe === 'number' && (
                                  <span className="text-zinc-400">RPE {s.rpe}</span>
                                )}
                                {typeof s.rir === 'number' && (
                                  <span className="text-zinc-400">RIR {s.rir}</span>
                                )}
                              </div>

                              {s.done ? (
                                <span className={cn("inline-flex items-center gap-1 text-emerald-400 shrink-0", TYPOGRAPHY.badgeMd)}>
                                  <Check size={12} aria-hidden="true" />
                                  Completed
                                </span>
                              ) : (
                                <span className={cn("inline-flex items-center gap-1 text-amber-400 shrink-0", TYPOGRAPHY.badgeMd)}>
                                  Unfinished
                                </span>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          );
        })}
      </div>
    </>
  );
};
