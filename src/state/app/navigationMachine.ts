import { ActiveTab } from '../../types/navigation';

export interface LeaveSessionRequest {
  readonly id: string;
  readonly destination: ActiveTab;
}

export type NavigationState =
  | { readonly route: 'dashboard' }
  | { readonly route: 'history' }
  | { readonly route: 'analytics' }
  | { readonly route: 'manage' }
  | {
      readonly route: 'session';
      readonly routineId: string;
      readonly workoutId: string;
      readonly programId?: string;
      readonly pendingLeaveRequest?: LeaveSessionRequest;
    };

export type NavigationEvent =
  | { readonly type: 'NAVIGATE'; readonly to: ActiveTab }
  | { readonly type: 'START_SESSION'; readonly routineId?: string; readonly workoutId?: string; readonly programId?: string }
  | { readonly type: 'RESUME_SESSION'; readonly routineId?: string; readonly workoutId?: string; readonly programId?: string }
  | { readonly type: 'REQUEST_LEAVE_SESSION'; readonly requestId: string; readonly destination: ActiveTab }
  | { readonly type: 'CONFIRM_LEAVE_SESSION'; readonly requestId: string }
  | { readonly type: 'CANCEL_LEAVE_SESSION'; readonly requestId: string }
  | { readonly type: 'SESSION_COMPLETED' }
  | { readonly type: 'SESSION_ABANDONED' }
  | { readonly type: 'ANDROID_BACK'; readonly requestId?: string };

export const initialNavigationState: NavigationState = { route: 'dashboard' };

/**
 * Pure state machine transition function for top-level application navigation.
 * Guarantees no invalid combination of route and routine ID.
 * Safely serializes leave requests with unique IDs to prevent race conditions.
 */
export function navigationTransition(state: NavigationState, event: NavigationEvent): NavigationState {
  switch (event.type) {
    case 'NAVIGATE': {
      if (state.route === 'session') {
        return state;
      }
      if (event.to === 'session') {
        return state;
      }
      return { route: event.to };
    }

    case 'START_SESSION':
    case 'RESUME_SESSION': {
      const targetId = event.routineId || event.workoutId;
      if (!targetId) return state;
      return {
        route: 'session',
        routineId: targetId,
        workoutId: targetId,
        ...(event.programId ? { programId: event.programId } : {}),
      };
    }

    case 'REQUEST_LEAVE_SESSION': {
      if (state.route !== 'session') return state;
      if (state.pendingLeaveRequest) return state;
      return {
        route: 'session',
        routineId: state.routineId,
        workoutId: state.workoutId,
        ...(state.programId ? { programId: state.programId } : {}),
        pendingLeaveRequest: {
          id: event.requestId,
          destination: event.destination
        }
      };
    }

    case 'CONFIRM_LEAVE_SESSION': {
      if (state.route !== 'session') return state;
      if (!state.pendingLeaveRequest || state.pendingLeaveRequest.id !== event.requestId) {
        return state;
      }
      const target = state.pendingLeaveRequest.destination;
      if (!target || target === 'session') {
        return { route: 'dashboard' };
      }
      return { route: target };
    }

    case 'CANCEL_LEAVE_SESSION': {
      if (state.route !== 'session') return state;
      if (!state.pendingLeaveRequest || state.pendingLeaveRequest.id !== event.requestId) {
        return state;
      }
      return {
        route: 'session',
        routineId: state.routineId,
        workoutId: state.workoutId,
        ...(state.programId ? { programId: state.programId } : {}),
      };
    }

    case 'SESSION_COMPLETED':
    case 'SESSION_ABANDONED': {
      return { route: 'dashboard' };
    }

    case 'ANDROID_BACK': {
      if (state.route === 'session') {
        if (state.pendingLeaveRequest) return state;
        if (event.requestId) {
          return {
            route: 'session',
            routineId: state.routineId,
            workoutId: state.workoutId,
            ...(state.programId ? { programId: state.programId } : {}),
            pendingLeaveRequest: {
              id: event.requestId,
              destination: 'dashboard'
            }
          };
        }
        return state;
      }
      if (state.route !== 'dashboard') {
        return { route: 'dashboard' };
      }
      return state;
    }

    default:
      return state;
  }
}

export function getActiveTabFromRoute(state: NavigationState): ActiveTab {
  return state.route;
}

export function getSelectedRoutineId(state: NavigationState): string | null {
  return state.route === 'session' ? state.routineId : null;
}

export const getSelectedWorkoutId = getSelectedRoutineId;

