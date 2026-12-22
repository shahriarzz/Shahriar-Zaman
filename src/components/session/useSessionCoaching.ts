import { Dispatch, useCallback, useEffect, useRef } from 'react';
import { buildApiUrl } from '../../utils/apiConfig';
import { generateClientCoachingFallback } from '../../utils/aiAdviceFallback';
import type { CoachingEvent } from '../../state/session/coachingMachine';
import { ExerciseCardInput } from './SessionExerciseCard';

interface CoachingUser {
  getIdToken?: () => Promise<string>;
}

interface UseSessionCoachingOptions {
  user: CoachingUser | null | undefined;
  getHistoryForExercise: (exerciseDefId: string) => unknown[];
  cancelPendingFocus: () => void;
  dispatchCoaching: Dispatch<CoachingEvent>;
}

export function useSessionCoaching({
  user,
  getHistoryForExercise,
  cancelPendingFocus,
  dispatchCoaching,
}: UseSessionCoachingOptions) {
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());

  const userRef = useRef(user);
  userRef.current = user;

  const getHistoryForExerciseRef = useRef(getHistoryForExercise);
  getHistoryForExerciseRef.current = getHistoryForExercise;

  useEffect(() => {
    const controllers = abortControllersRef.current;
    return () => {
      cancelPendingFocus();
      controllers.forEach((controller) => controller.abort());
    };
  }, [cancelPendingFocus]);

  const getAiAdvice = useCallback(
    async (ex: ExerciseCardInput) => {
      cancelPendingFocus();
      const assignmentKey = ex.routineExerciseId || ex.id;
      const performedDefId = ex.exerciseDefinitionId || ex.id;

      if (abortControllersRef.current.has(assignmentKey)) {
        abortControllersRef.current.get(assignmentKey)?.abort();
      }

      const requestId = `advice_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const controller = new AbortController();
      abortControllersRef.current.set(assignmentKey, controller);

      dispatchCoaching({ type: 'REQUEST_STARTED', exerciseId: assignmentKey, requestId });
      let history: unknown[] = [];
      try {
        history = getHistoryForExerciseRef.current(performedDefId).slice(0, 3);

        let idToken = '';
        const currentUser = userRef.current;
        if (currentUser && typeof currentUser.getIdToken === 'function') {
          try {
            idToken = await currentUser.getIdToken();
          } catch (tokenErr) {
            console.warn('Could not retrieve Firebase ID token:', tokenErr);
          }
        }

        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (idToken) {
          headers['Authorization'] = `Bearer ${idToken}`;
        }

        const targetApiUrl = buildApiUrl('/api/fitness/advice');
        const repsLabel = ex.prescribedReps || ('reps' in ex ? ex.reps : undefined) || '';
        if (!targetApiUrl) {
          const clientAdvice = generateClientCoachingFallback(
            ex.name,
            repsLabel,
            history as Parameters<typeof generateClientCoachingFallback>[2]
          );
          dispatchCoaching({ type: 'REQUEST_FALLBACK', exerciseId: assignmentKey, requestId, advice: clientAdvice });
          return;
        }

        const response = await fetch(targetApiUrl, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            exercise: ex,
            history,
          }),
          signal: controller.signal,
        });

        const contentType = response.headers.get('content-type') || '';
        const isJson = contentType.includes('application/json');

        if (!response.ok) {
          let serverErrorMsg = `Server error (${response.status})`;
          if (isJson) {
            const errData = await response.json().catch(() => null);
            if (errData && errData.error) {
              serverErrorMsg = errData.error;
            }
          } else {
            const textData = await response.text().catch(() => '');
            if (textData) {
              serverErrorMsg = textData.substring(0, 150);
            }
          }
          throw new Error(serverErrorMsg);
        }

        if (!isJson) {
          throw new Error('Server returned an invalid response format.');
        }

        const data = await response.json();
        dispatchCoaching({
          type: 'REQUEST_SUCCEEDED',
          exerciseId: assignmentKey,
          requestId,
          advice: data.suggestion || 'No advice provided. Stick to the program!',
        });
      } catch (error: unknown) {
        if (error instanceof Error && error.name === 'AbortError') {
          dispatchCoaching({ type: 'REQUEST_CANCELLED', exerciseId: assignmentKey, requestId });
          return;
        }
        const errorMessage = error instanceof Error ? error.message : String(error);
        console.error('AI Coaching advice service notice:', errorMessage);

        let humanMsg = generateClientCoachingFallback(
          ex.name,
          ex.prescribedReps || ('reps' in ex ? ex.reps : undefined) || '',
          history as Parameters<typeof generateClientCoachingFallback>[2]
        );
        if (error instanceof Error) {
          const msg = error.message;
          if (msg.includes('GEMINI_API_KEY') || msg.includes('api key') || msg.includes('API key')) {
            humanMsg =
              'Coaching engine requires a configured GEMINI_API_KEY environment variable. Please make sure it is added inside the project Settings.';
          } else if (msg.includes('Too many advice requests') || msg.includes('rate-limit') || msg.includes('cooldown')) {
            humanMsg = 'Coaching engine cooldown: ' + msg;
          } else if (msg && !msg.toLowerCase().includes('fetch') && !msg.includes('Server error') && !msg.includes('invalid response')) {
            humanMsg = msg;
          }
        }

        dispatchCoaching({
          type: 'REQUEST_FALLBACK',
          exerciseId: assignmentKey,
          requestId,
          advice: humanMsg,
        });
      } finally {
        if (abortControllersRef.current.get(assignmentKey) === controller) {
          abortControllersRef.current.delete(assignmentKey);
        }
      }
    },
    [cancelPendingFocus, dispatchCoaching]
  );

  return {
    getAiAdvice,
  };
}
