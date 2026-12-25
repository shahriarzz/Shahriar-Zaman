import React, { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { Check, ChevronLeft, Clock } from 'lucide-react';
import { Routine } from '../../types/fitness';
import { WORKOUT_COLORS } from '../../utils/fitnessHelpers';
import { cn, resolveReducedMotion } from '../../lib/utils';
import { Badge, Button, ProgressBar } from '../ui';
import {
  BORDER,
  CONTROL_HEIGHT,
  DURATION,
  RADIUS,
  SURFACE,
  TRANSITION,
  TYPOGRAPHY,
} from '../../styles/tokens';

const SessionClock: React.FC<{ startTime: number | null }> = React.memo(({ startTime }) => {
  const [elapsed, setElapsed] = useState(() => {
    return startTime ? Math.floor((Date.now() - startTime) / 1000) : 0;
  });

  useEffect(() => {
    if (!startTime) return;
    setElapsed(Math.floor((Date.now() - startTime) / 1000));
    const interval = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);
    return () => clearInterval(interval);
  }, [startTime]);

  const m = Math.floor(elapsed / 60);
  const s = elapsed % 60;
  return (
    <span className="text-sm sm:text-base font-bold tabular-nums text-white">
      {`${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`}
    </span>
  );
});

export interface SessionHeaderBarProps {
  routine: Routine;
  startTime: number | null;
  completedLoggedSets: number;
  totalLoggedSets: number;
  allExercisesDone: boolean;
  isFinishAnimating: boolean;
  finishAnimationCount: number;
  isSubmitting: boolean;
  isFinishing: boolean;
  onExitAttempt: () => void;
  onFinishClick: () => void;
}

export const SessionHeaderBar: React.FC<SessionHeaderBarProps> = ({
  routine,
  startTime,
  completedLoggedSets,
  totalLoggedSets,
  allExercisesDone,
  isFinishAnimating,
  finishAnimationCount,
  isSubmitting,
  isFinishing,
  onExitAttempt,
  onFinishClick,
}) => {
  const shouldReduceMotion = resolveReducedMotion(useReducedMotion());

  return (
    <div
      className={cn(
        "sticky top-[calc(3.5rem+env(safe-area-inset-top,0px))] z-40 -mx-4 mb-4 sm:mb-6 session-sticky-header",
        SURFACE.canvasHeader
      )}
    >
      <header
        data-testid="session-sticky-header"
        className={cn(
          "py-3 sm:py-4 flex flex-col md:flex-row md:items-center justify-between gap-2.5 sm:gap-4 px-4",
          TRANSITION.colors
        )}
        style={{
          borderTop: `1px solid ${WORKOUT_COLORS[routine.type]}40`,
        }}
      >
        <div className="flex items-center gap-2.5 sm:gap-4 min-w-0">
          <Button
            variant="ghost"
            size="icon"
            onClick={onExitAttempt}
            icon={<ChevronLeft size={20} />}
            aria-label="Exit session"
            title="Exit session"
            className="relative after:content-[''] after:absolute after:-inset-0.5 shrink-0"
          />
          <div className="space-y-1 min-w-0">
            <Badge
              label={routine.type.toUpperCase()}
              colorOverride={WORKOUT_COLORS[routine.type]}
              variant="subtle"
            />
            <h2 className={cn(TYPOGRAPHY.titlePage, "text-2xl sm:text-3xl break-words")}>{routine.name}</h2>
          </div>
        </div>

        <div
          data-testid="session-header-controls"
          className="flex flex-nowrap items-center justify-between md:justify-end gap-1.5 sm:gap-3 w-full md:w-auto shrink-0"
        >
          <div className={cn("h-11 flex items-center gap-1.5 font-mono px-2 sm:px-2.5 border text-zinc-300 whitespace-nowrap shrink-0", RADIUS.button, SURFACE.default, BORDER.standard)}>
            <Clock size={14} className="text-zinc-400 shrink-0" />
            <SessionClock startTime={startTime} />
          </div>

          <Badge
            label={`${completedLoggedSets}/${totalLoggedSets} LOGGED`}
            color={allExercisesDone ? 'emerald' : 'zinc'}
            variant="subtle"
            dot={false}
            className="h-11 px-2 sm:px-2.5 font-mono text-xs whitespace-nowrap shrink-0"
          />

          <div className="relative inline-flex items-center shrink-0">
            {isFinishAnimating && !shouldReduceMotion && (
              <motion.span
                key={`finish-ring-${finishAnimationCount}`}
                aria-hidden="true"
                initial={{ opacity: 0.75, scale: 0.98 }}
                animate={{ opacity: 0, scale: 1.08 }}
                transition={{ duration: DURATION.completion / 1000, ease: 'easeOut' }}
                className={cn(
                  "pointer-events-none absolute inset-0 border border-orange-400/50",
                  RADIUS.button
                )}
              />
            )}
            <motion.div
              key={finishAnimationCount > 0 && !shouldReduceMotion ? `finish-btn-${finishAnimationCount}` : 'finish-btn-idle'}
              initial={false}
              animate={
                isFinishAnimating && !shouldReduceMotion
                  ? { scale: [1, 1.025, 1] }
                  : { scale: 1 }
              }
              transition={
                shouldReduceMotion
                  ? { duration: 0 }
                  : { duration: DURATION.completion / 1000, ease: 'easeOut' }
              }
            >
              <Button
                data-testid="session-finish-button"
                data-finish-ready={allExercisesDone ? 'true' : 'false'}
                data-finish-animating={isFinishAnimating && !shouldReduceMotion ? 'true' : 'false'}
                data-finish-animation-count={String(finishAnimationCount)}
                variant={allExercisesDone ? 'primary' : 'secondary'}
                size="md"
                icon={!isSubmitting && allExercisesDone ? <Check size={15} /> : undefined}
                loading={isSubmitting}
                disabled={isSubmitting || isFinishing}
                onClick={onFinishClick}
                aria-label={isSubmitting ? 'Syncing session' : 'Finish Session'}
                className={cn(
                  CONTROL_HEIGHT.touchTarget,
                  "relative after:content-[''] after:absolute after:-inset-y-1 after:inset-x-0 h-11 px-3 sm:px-4 whitespace-nowrap shrink-0"
                )}
              >
                {isSubmitting ? 'Syncing...' : 'Finish'}
              </Button>
            </motion.div>
          </div>
        </div>
      </header>

      <ProgressBar
        value={completedLoggedSets}
        max={Math.max(1, totalLoggedSets)}
        color={allExercisesDone ? 'emerald' : 'orange'}
        size="sm"
        aria-label="Logged set progress"
        className="h-1 rounded-none border-x-0 border-t-0"
        fillClassName="rounded-none"
      />
    </div>
  );
};
