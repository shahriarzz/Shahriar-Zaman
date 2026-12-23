import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { ChevronRight, Clock, Dumbbell, Edit2, Search, Trash2, Trophy } from 'lucide-react';
import { DistanceUnit, Routine, SessionLog, UnitSystem, WorkoutType } from '../../types/fitness';
import { ResolvedExerciseMeta } from '../../utils/exerciseResolver';
import { getCompletedSets, isCompletedSession } from '../../utils/fitnessCalculations';
import {
  ExerciseIndexEntry,
  LifetimeStats,
  selectSessionExternalVolume,
} from '../../utils/fitnessDerivedSelectors';
import { PartitionedPREvents, getSessionPREvents } from '../../utils/historySelectors';
import { convertWeightForDisplay, formatCompactTonnage } from '../../utils/unitConversion';
import { cn } from '../../lib/utils';
import { haptics } from '../../utils/haptics';
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Section,
  BORDER,
  CONTROL_HEIGHT,
  FOCUS,
  MOTION_CONFIG,
  RADIUS,
  SEMANTIC_COLORS,
  SURFACE,
  TRANSITION,
  TYPOGRAPHY,
  getAccentColor,
} from '../ui';
import { HistorySessionDetail } from './HistorySessionDetail';
import { HistorySessionEditForm } from './HistorySessionEditForm';
import { HistoryEditableSetField } from './useHistorySessionEditor';

export interface HistorySessionsListData {
  sortedLogs: SessionLog[];
  filteredSessions: SessionLog[];
  visibleSessions: SessionLog[];
  isSearchingSessions: boolean;
  search: string;
  showAllSessions: boolean;
  loading: boolean;
  lifetimeStats: LifetimeStats;
  routineMap: Map<string, Routine>;
  exerciseMetaById: Map<string, ResolvedExerciseMeta>;
  exerciseIndex: Map<string, ExerciseIndexEntry>;
  partitionedPRs: PartitionedPREvents;
}

export interface HistorySessionsNavigationProps {
  expandedDate: string | null;
  selectedExKey: string | null;
  onToggleShowAllSessions: () => void;
  onClearFilter: () => void;
  onToggleExpandSession: (sessionId: string, isExpanded: boolean) => void;
  onStartEditSession: (session: SessionLog) => void;
  onDeleteSession: (sessionId: string) => void;
  onSelectExKey: (exKey: string | null) => void;
  onOpenExerciseFromSession: (normId: string) => void;
}

export interface HistorySessionsEditState {
  editingLogId: string | null;
  editSessionState: SessionLog | null;
  editWeightInputs: Record<string, string>;
  editDurationInputs: Record<string, string>;
  editDistanceInputs: Record<string, string>;
  editVerified: boolean;
  editVerifyCheckboxId: string;
  editSaveError: string | null;
  isSavingEdit: boolean;
}

export interface HistorySessionsEditActions {
  onEditDurationChange: (rawVal: string) => void;
  onEditFieldChange: (
    exId: string,
    setIndex: number,
    field: HistoryEditableSetField,
    rawVal: string
  ) => void;
  onEditAddSet: (exId: string) => void;
  onEditRemoveSet: (exId: string, setIndex: number) => void;
  onEditVerificationChange: (verified: boolean) => void;
  onSaveEdit: () => void;
  onDiscardEdit: () => void;
}

export interface HistorySessionsDisplayPreferences {
  unitSystem: UnitSystem;
  distanceUnit: DistanceUnit;
  unitLabel: string;
  shouldReduceMotion: boolean | null;
}

export interface HistorySessionsSectionProps {
  list: HistorySessionsListData;
  navigation: HistorySessionsNavigationProps;
  editState: HistorySessionsEditState;
  editActions: HistorySessionsEditActions;
  preferences: HistorySessionsDisplayPreferences;
}

export const HistorySessionsSection: React.FC<HistorySessionsSectionProps> = ({
  list: {
    sortedLogs,
    filteredSessions,
    visibleSessions,
    isSearchingSessions,
    search,
    showAllSessions,
    loading,
    lifetimeStats,
    routineMap,
    exerciseMetaById,
    exerciseIndex,
    partitionedPRs,
  },
  navigation: {
    expandedDate,
    selectedExKey,
    onToggleShowAllSessions,
    onClearFilter,
    onToggleExpandSession,
    onStartEditSession,
    onDeleteSession,
    onSelectExKey,
    onOpenExerciseFromSession,
  },
  editState: {
    editingLogId,
    editSessionState,
    editWeightInputs,
    editDurationInputs,
    editDistanceInputs,
    editVerified,
    editVerifyCheckboxId,
    editSaveError,
    isSavingEdit,
  },
  editActions: {
    onEditDurationChange,
    onEditFieldChange,
    onEditAddSet,
    onEditRemoveSet,
    onEditVerificationChange,
    onSaveEdit,
    onDiscardEdit,
  },
  preferences: {
    unitSystem,
    distanceUnit,
    unitLabel,
    shouldReduceMotion,
  },
}) => {
  return (
    <Section
      eyebrow="Chronological Archive"
      eyebrowColor="zinc"
      title="Training Sessions"
      action={
        !isSearchingSessions && filteredSessions.length > 2 ? (
          <Button
            variant="secondary"
            size="sm"
            data-testid="history-view-all-sessions"
            aria-expanded={showAllSessions}
            onClick={() => {
              haptics.selection();
              onToggleShowAllSessions();
            }}
            className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0 whitespace-nowrap")}
          >
            {showAllSessions ? 'Show Recent (2)' : `View All (${filteredSessions.length})`}
          </Button>
        ) : undefined
      }
      padding="none"
    >
      {/* Canonical Lifetime Summary Strip */}
      {sortedLogs.length > 0 && (
        <div
          data-testid="history-lifetime-summary"
          className={cn(
            "border p-3.5 sm:p-4 mb-4 grid grid-cols-3 gap-3 sm:gap-6 tabular-nums",
            SURFACE.recessed,
            BORDER.standard,
            RADIUS.card
          )}
        >
          <div>
            <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>Completed Sessions</span>
            <span className="font-mono text-sm sm:text-base font-bold text-white">
              {lifetimeStats.totalSessions}
            </span>
          </div>
          <div>
            <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>Last Completed</span>
            <span className="font-mono text-sm sm:text-base font-bold text-zinc-200">
              {lifetimeStats.lastSessionDate || '—'}
            </span>
          </div>
          <div>
            <span className={cn(TYPOGRAPHY.micro, "text-zinc-400 block")}>Lifetime Volume</span>
            <span className="font-mono text-sm sm:text-base font-bold text-emerald-400">
              {formatCompactTonnage(lifetimeStats.totalVolume, unitSystem)}
              <span className="text-xs font-normal text-zinc-400 ml-0.5">{unitLabel}</span>
            </span>
          </div>
        </div>
      )}

      {filteredSessions.length === 0 ? (
        sortedLogs.length === 0 ? (
          loading ? (
            <div
              data-testid="history-sessions-loading"
              role="status"
              aria-busy="true"
              className={cn(
                "border p-6 flex flex-col items-center justify-center gap-3 text-center min-h-[140px]",
                SURFACE.recessed,
                BORDER.subtle,
                RADIUS.card
              )}
            >
              <div className="w-5 h-5 border-2 border-zinc-800 border-t-orange-500 rounded-full motion-safe:animate-spin [animation-duration:1s]" />
              <p className={TYPOGRAPHY.bodySecondary}>Loading training history…</p>
            </div>
          ) : (
            <EmptyState
              icon={Dumbbell}
              title="No Workouts Logged Yet"
              description="Complete a training session from the Dashboard to start building your training logbook."
            />
          )
        ) : (
          <EmptyState
            icon={Search}
            title="No Matching Sessions"
            description={`No logged workouts match "${search.trim()}". Try clearing filters or searching another exercise or date.`}
            action={{ label: 'Clear Filters', onClick: onClearFilter }}
          />
        )
      ) : (
        <div className="space-y-3">
          {visibleSessions.map((session, sIdx) => {
            const rId = session.routineId || (session as { workoutId?: string }).workoutId || '';
            const workout = routineMap?.get(rId);
            const snapName = session.routineSnapshot?.name?.trim();
            const routineName =
              snapName && snapName !== 'Archived / Removed Routine'
                ? snapName
                : (workout?.name || 'Custom Protocol');
            const routineType = session.routineSnapshot?.type || workout?.type;
            const sessionComplete = isCompletedSession(session);
            const completedSets = getCompletedSets(session);
            const allLoggedSetRows = Object.values(session.sets || {}).reduce<number>(
              (acc, rows) => acc + (Array.isArray(rows) ? rows.length : 0),
              0
            );
            const totalSets = completedSets.length;
            const vol = selectSessionExternalVolume(session, exerciseMetaById);
            const color =
              (routineType && getAccentColor(routineType as WorkoutType)) ||
              getAccentColor('zinc') ||
              SEMANTIC_COLORS.zinc;
            const isExpanded = expandedDate === session.id;
            const sessionPRs = getSessionPREvents(partitionedPRs, session);
            const detailPanelId = `history-session-panel-${session.id || sIdx}`;

            return (
              <Card
                key={session.id ? `session-${session.id}-${sIdx}` : `session-${sIdx}`}
                data-history-log-id={session.id}
                variant="standard"
                surface={isExpanded ? "subtle" : undefined}
                accent={isExpanded ? "orange" : undefined}
                accentVariant={isExpanded ? "left" : undefined}
                padding="none"
                className="overflow-hidden"
              >
                {/* Native expandable summary trigger + sibling Edit/Purge controls */}
                <div className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      haptics.light();
                      onToggleExpandSession(session.id, isExpanded);
                    }}
                    aria-expanded={isExpanded}
                    aria-controls={detailPanelId}
                    className={cn(
                      "flex-1 min-w-0 text-left flex items-center justify-between gap-3 p-1.5 -m-1.5 hover:bg-zinc-800/30",
                      CONTROL_HEIGHT.touchTarget,
                      RADIUS.button,
                      TRANSITION.colors,
                      FOCUS.visible
                    )}
                  >
                    <div className="space-y-1.5 min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <div className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: color }} />
                        <span className={cn(TYPOGRAPHY.label, "text-zinc-400 font-bold tabular-nums")}>
                          {session.date}
                        </span>
                        {!sessionComplete && (
                          <Badge label="PARTIAL" tone="warning" size="sm" dot={false} />
                        )}
                      </div>
                      <h3 className={cn(TYPOGRAPHY.titleSubsection, "text-white break-words")}>
                        {routineName}
                      </h3>
                      <div className={cn(TYPOGRAPHY.metadata, "flex flex-wrap items-center gap-x-2.5 gap-y-1 text-zinc-400 normal-case tabular-nums")}>
                        <div className="flex items-center gap-1">
                          <Clock size={13} className="text-zinc-500 shrink-0" /> {session.durationMinutes || 0} min
                        </div>
                        <span aria-hidden="true">·</span>
                        <div className="flex items-center gap-1">
                          <Dumbbell size={13} className="text-zinc-500 shrink-0" />{' '}
                          {sessionComplete
                            ? `${totalSets} sets`
                            : `${totalSets}/${allLoggedSetRows} sets`}
                        </div>
                        {vol > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <div>
                              {sessionComplete ? 'Volume:' : 'Recorded Vol (Partial):'}{' '}
                              <span className={cn("font-bold", sessionComplete ? "text-emerald-400" : "text-amber-400")}>
                                {Math.round(convertWeightForDisplay(vol, unitSystem)).toLocaleString()}{unitLabel}
                              </span>
                            </div>
                          </>
                        )}
                        {sessionPRs.length > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <div className="flex items-center gap-1 text-orange-400 font-bold">
                              <Trophy size={12} className="shrink-0 text-orange-400" />
                              <span>{sessionPRs.length} PR{sessionPRs.length > 1 ? 's' : ''}</span>
                            </div>
                          </>
                        )}
                      </div>
                    </div>

                    <span
                      aria-hidden="true"
                      className={cn("w-8 h-8 rounded-full border flex items-center justify-center text-zinc-400 shrink-0", SURFACE.recessed, BORDER.standard)}
                    >
                      <ChevronRight
                        size={16}
                        className={cn(TRANSITION.transform, isExpanded && "rotate-90 text-orange-500")}
                      />
                    </span>
                  </button>

                  <div className={cn("flex items-center justify-end gap-2 shrink-0 border-t sm:border-t-0 pt-3 sm:pt-0", BORDER.subtle)}>
                    <Button
                      variant={editingLogId === session.id ? "primary" : "secondary"}
                      size="icon"
                      icon={<Edit2 size={14} />}
                      onClick={() => onStartEditSession(session)}
                      className="relative after:content-[''] after:absolute after:-inset-1"
                      title="Edit session logs"
                      aria-label="Edit session logs"
                    />

                    <Button
                      variant="ghost"
                      size="icon"
                      icon={<Trash2 size={14} />}
                      onClick={() => onDeleteSession(session.id)}
                      title="Purge session"
                      aria-label="Purge session"
                      className="relative after:content-[''] after:absolute after:-inset-0.5 hover:text-red-400"
                    />
                  </div>
                </div>

                {/* Expanded Session Details: Inline Editor OR Session-Only Set Breakdown */}
                <AnimatePresence>
                  {isExpanded && (
                    <motion.div
                      id={detailPanelId}
                      initial={shouldReduceMotion ? false : MOTION_CONFIG.collapse.initial}
                      animate={shouldReduceMotion ? { opacity: 1 } : MOTION_CONFIG.collapse.animate}
                      exit={shouldReduceMotion ? { opacity: 0 } : MOTION_CONFIG.collapse.exit}
                      transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.collapse.transition}
                      className={cn("border-t p-4 sm:p-6 space-y-4", BORDER.standard, SURFACE.recessed)}
                    >
                      {editingLogId === session.id && editSessionState ? (
                        <HistorySessionEditForm
                          editSessionState={editSessionState}
                          editWeightInputs={editWeightInputs}
                          editDurationInputs={editDurationInputs}
                          editDistanceInputs={editDistanceInputs}
                          editVerified={editVerified}
                          editVerifyCheckboxId={editVerifyCheckboxId}
                          saveError={editSaveError}
                          isSaving={isSavingEdit}
                          exerciseMetaById={exerciseMetaById}
                          unitSystem={unitSystem}
                          distanceUnit={distanceUnit}
                          unitLabel={unitLabel}
                          onDurationChange={onEditDurationChange}
                          onFieldChange={onEditFieldChange}
                          onAddSet={onEditAddSet}
                          onRemoveSet={onEditRemoveSet}
                          onVerificationChange={onEditVerificationChange}
                          onSaveEdit={onSaveEdit}
                          onDiscard={onDiscardEdit}
                        />
                      ) : (
                        <HistorySessionDetail
                          session={session}
                          sessionIndex={sIdx}
                          sessionComplete={sessionComplete}
                          routineType={routineType}
                          sessionPRs={sessionPRs}
                          selectedExKey={selectedExKey}
                          exerciseMetaById={exerciseMetaById}
                          exerciseIndex={exerciseIndex}
                          unitSystem={unitSystem}
                          distanceUnit={distanceUnit}
                          shouldReduceMotion={shouldReduceMotion}
                          onSelectExKey={onSelectExKey}
                          onOpenExerciseFromSession={onOpenExerciseFromSession}
                        />
                      )}
                    </motion.div>
                  )}
                </AnimatePresence>
              </Card>
            );
          })}
        </div>
      )}
    </Section>
  );
};
