export type SessionLifecycleState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'running'; readonly routineId: string; readonly workoutId: string; readonly programId?: string; readonly startTime: number }
  | { readonly phase: 'validating'; readonly routineId: string; readonly workoutId: string; readonly programId?: string; readonly startTime: number }
  | { readonly phase: 'committing'; readonly routineId: string; readonly workoutId: string; readonly programId?: string; readonly startTime: number }
  | { readonly phase: 'completed'; readonly routineId: string; readonly workoutId: string; readonly programId?: string; readonly logId: string }
  | { readonly phase: 'error'; readonly routineId: string; readonly workoutId: string; readonly programId?: string; readonly startTime: number; readonly message: string; readonly recoverable: boolean };

export type SessionLifecycleEvent =
  | { readonly type: 'START'; readonly routineId?: string; readonly workoutId?: string; readonly programId?: string; readonly startTime: number }
  | { readonly type: 'RESTORE_DRAFT'; readonly routineId?: string; readonly workoutId?: string; readonly programId?: string; readonly startTime: number }
  | { readonly type: 'REQUEST_FINISH'; readonly routineId?: string; readonly workoutId?: string; readonly programId?: string; readonly startTime: number }
  | { readonly type: 'VALIDATION_PASSED' }
  | { readonly type: 'VALIDATION_FAILED'; readonly reason: string }
  | { readonly type: 'COMMIT_SUCCEEDED'; readonly logId: string }
  | { readonly type: 'COMMIT_FAILED'; readonly error: string }
  | { readonly type: 'RESET' };

export const initialSessionLifecycleState: SessionLifecycleState = { phase: 'idle' };

/**
 * Pure transition function for active workout session lifecycle.
 * Prevents double-completion, enforces validation gates, and keeps drafts safe on failure.
 * Zero environmental reads or side effects.
 */
export function sessionLifecycleTransition(
  state: SessionLifecycleState,
  event: SessionLifecycleEvent
): SessionLifecycleState {
  switch (event.type) {
    case 'START': {
      if (state.phase === 'committing' || state.phase === 'validating') {
        return state;
      }
      const routineId = event.routineId || event.workoutId || '';
      return {
        phase: 'running',
        routineId,
        workoutId: routineId,
        ...(event.programId ? { programId: event.programId } : {}),
        startTime: event.startTime
      };
    }

    case 'RESTORE_DRAFT': {
      if (state.phase === 'committing' || state.phase === 'validating') {
        return state;
      }
      const routineId = event.routineId || event.workoutId || '';
      return {
        phase: 'running',
        routineId,
        workoutId: routineId,
        ...(event.programId ? { programId: event.programId } : {}),
        startTime: event.startTime
      };
    }

    case 'REQUEST_FINISH': {
      if (state.phase !== 'running' && state.phase !== 'error' && state.phase !== 'idle') {
        return state;
      }
      const routineId = state.phase === 'idle' ? (event.routineId || event.workoutId || '') : state.routineId;
      const programId = state.phase === 'idle' ? event.programId : state.programId;
      const startTime = state.phase === 'idle' ? event.startTime : state.startTime;
      return {
        phase: 'validating',
        routineId,
        workoutId: routineId,
        ...(programId ? { programId } : {}),
        startTime
      };
    }

    case 'VALIDATION_PASSED': {
      if (state.phase !== 'validating') return state;
      return {
        phase: 'committing',
        routineId: state.routineId,
        workoutId: state.workoutId,
        ...(state.programId ? { programId: state.programId } : {}),
        startTime: state.startTime
      };
    }

    case 'VALIDATION_FAILED': {
      if (state.phase !== 'validating') return state;
      return {
        phase: 'error',
        routineId: state.routineId,
        workoutId: state.workoutId,
        ...(state.programId ? { programId: state.programId } : {}),
        startTime: state.startTime,
        message: event.reason,
        recoverable: true
      };
    }

    case 'COMMIT_SUCCEEDED': {
      if (state.phase !== 'committing') return state;
      return {
        phase: 'completed',
        routineId: state.routineId,
        workoutId: state.workoutId,
        ...(state.programId ? { programId: state.programId } : {}),
        logId: event.logId
      };
    }

    case 'COMMIT_FAILED': {
      if (state.phase !== 'committing') return state;
      return {
        phase: 'error',
        routineId: state.routineId,
        workoutId: state.workoutId,
        ...(state.programId ? { programId: state.programId } : {}),
        startTime: state.startTime,
        message: event.error,
        recoverable: true
      };
    }

    case 'RESET': {
      return { phase: 'idle' };
    }

    default:
      return state;
  }
}

