// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React, { act, useReducer } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { useSessionFocusManager } from '../components/session/useSessionFocusManager';
import { useSessionCoaching } from '../components/session/useSessionCoaching';
import { coachingTransition, initialCoachingState, CoachingMap } from '../state/session/coachingMachine';
import type { SetLog } from '../types/fitness';
import type { ExerciseCardInput } from '../components/session/SessionExerciseCard';

vi.mock('../utils/apiConfig', () => ({
  buildApiUrl: vi.fn((path: string) => `http://localhost:3000${path}`),
}));

describe('Session extracted hooks (useSessionFocusManager & useSessionCoaching)', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => root!.unmount());
      root = null;
    }
    container.remove();
    vi.restoreAllMocks();
  });

  describe('useSessionFocusManager', () => {
    it('restores pending focus after expanding target exercise, drops deleted targets, and cancels on routine switch', () => {
      let api!: ReturnType<typeof useSessionFocusManager>;

      const Harness: React.FC<{
        expandedExId: string | null;
        sessionSets: Record<string, SetLog[]>;
        activeRoutineId: string | undefined;
        setExpandedExId: (id: string | null) => void;
      }> = ({ expandedExId, sessionSets, activeRoutineId, setExpandedExId }) => {
        api = useSessionFocusManager({ expandedExId, setExpandedExId, sessionSets, activeRoutineId });
        return (
          <div>
            {expandedExId === 'a2' && (sessionSets.a2 || []).map((s, idx) => {
              const setKey = s.id || String(idx);
              return (
                <input
                  key={setKey}
                  data-testid={`input-${setKey}`}
                  ref={(el) => api.registerInput('a2', setKey, 'weight', el)}
                />
              );
            })}
          </div>
        );
      };

      const setExpandedExId = vi.fn();
      const baseSets: Record<string, SetLog[]> = {
        a2: [{ id: 's2', weight: '80', reps: '8', done: false }],
      };

      root = createRoot(container);
      act(() => {
        root!.render(
          <Harness expandedExId="a1" sessionSets={baseSets} activeRoutineId="rt_1" setExpandedExId={setExpandedExId} />
        );
      });

      // Request focus on collapsed exercise -> schedules expansion + pending focus
      act(() => {
        api.requestFocus({ assignmentKey: 'a2', setKey: 's2', field: 'weight' });
      });
      expect(setExpandedExId).toHaveBeenCalledWith('a2');

      // Re-render expanded -> input receives focus
      act(() => {
        root!.render(
          <Harness expandedExId="a2" sessionSets={baseSets} activeRoutineId="rt_1" setExpandedExId={setExpandedExId} />
        );
      });
      const input = container.querySelector('[data-testid="input-s2"]') as HTMLInputElement;
      expect(document.activeElement).toBe(input);

      // Deleted target: collapse, request focus on missing set, delete set before expand -> does not crash or focus anything
      input.blur();
      act(() => {
        root!.render(
          <Harness expandedExId="a1" sessionSets={baseSets} activeRoutineId="rt_1" setExpandedExId={setExpandedExId} />
        );
      });
      act(() => {
        api.requestFocus({ assignmentKey: 'a2', setKey: 's_deleted', field: 'weight' });
      });
      act(() => {
        root!.render(
          <Harness expandedExId="a2" sessionSets={{ a2: [{ id: 's_other', weight: '60', reps: '10', done: false }] }} activeRoutineId="rt_1" setExpandedExId={setExpandedExId} />
        );
      });
      expect(document.activeElement).not.toBe(container.querySelector('[data-testid="input-s_other"]'));

      // Routine switch cancels pending focus
      act(() => {
        root!.render(
          <Harness expandedExId="a1" sessionSets={baseSets} activeRoutineId="rt_1" setExpandedExId={setExpandedExId} />
        );
      });
      act(() => {
        api.requestFocus({ assignmentKey: 'a2', setKey: 's2', field: 'weight' });
      });
      act(() => {
        root!.render(
          <Harness expandedExId="a1" sessionSets={baseSets} activeRoutineId="rt_2" setExpandedExId={setExpandedExId} />
        );
      });
      act(() => {
        root!.render(
          <Harness expandedExId="a2" sessionSets={baseSets} activeRoutineId="rt_2" setExpandedExId={setExpandedExId} />
        );
      });
      expect(document.activeElement).not.toBe(container.querySelector('[data-testid="input-s2"]'));
    });
  });

  describe('useSessionCoaching', () => {
    const sampleExercise = {
      id: 'ex_bench',
      routineExerciseId: 'a1',
      exerciseDefinitionId: 'ex_bench',
      name: 'Barbell Bench Press',
      prescribedReps: '6-8',
    } as ExerciseCardInput;

    it('aborts superseded requests, protects against stale responses, and cancels in-flight fetch on unmount', async () => {
      const resolvers: Array<(res: Response) => void> = [];
      const signals: AbortSignal[] = [];

      vi.spyOn(globalThis, 'fetch').mockImplementation((_url, init) => {
        signals.push(init?.signal as AbortSignal);
        return new Promise<Response>((resolve, reject) => {
          const signal = init?.signal as AbortSignal;
          const onAbort = () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          };
          signal?.addEventListener('abort', onAbort, { once: true });
          resolvers.push((res) => {
            signal?.removeEventListener('abort', onAbort);
            resolve(res);
          });
        });
      });

      let latestState: CoachingMap = initialCoachingState;
      let getAiAdvice!: (ex: ExerciseCardInput) => Promise<void>;
      const cancelPendingFocus = vi.fn();

      const Harness: React.FC = () => {
        const [state, dispatch] = useReducer(coachingTransition, initialCoachingState);
        latestState = state;
        const { getAiAdvice: fn } = useSessionCoaching({
          user: null,
          getHistoryForExercise: () => [],
          cancelPendingFocus,
          dispatchCoaching: dispatch,
        });
        getAiAdvice = fn;
        return null;
      };

      root = createRoot(container);
      act(() => {
        root!.render(<Harness />);
      });

      // Start request 1 then immediately start request 2 for same exercise
      let p1!: Promise<void>;
      let p2!: Promise<void>;
      act(() => {
        p1 = getAiAdvice(sampleExercise);
        p2 = getAiAdvice(sampleExercise);
      });

      expect(signals).toHaveLength(2);
      expect(signals[0].aborted).toBe(true);
      expect(signals[1].aborted).toBe(false);
      expect(cancelPendingFocus).toHaveBeenCalledTimes(2);

      // Even if request 1 finishes late (stale), coachingMachine ignores it; request 2 wins
      await act(async () => {
        resolvers[1](
          new Response(JSON.stringify({ suggestion: 'Fresh advice #2' }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          })
        );
        await Promise.all([p1, p2]);
      });

      expect(latestState.a1?.status).toBe('success');
      expect(latestState.a1?.advice).toBe('Fresh advice #2');

      // Start request 3 and unmount -> must abort controller
      act(() => {
        void getAiAdvice(sampleExercise);
      });
      expect(signals).toHaveLength(3);
      expect(signals[2].aborted).toBe(false);

      act(() => {
        root!.unmount();
        root = null;
      });
      expect(signals[2].aborted).toBe(true);
    });

    it('drops stale success responses dispatched out of order in coachingTransition', () => {
      const s1 = coachingTransition(initialCoachingState, {
        type: 'REQUEST_STARTED',
        exerciseId: 'a1',
        requestId: 'req_1',
      });
      const s2 = coachingTransition(s1, {
        type: 'REQUEST_STARTED',
        exerciseId: 'a1',
        requestId: 'req_2',
      });
      const afterStaleSuccess = coachingTransition(s2, {
        type: 'REQUEST_SUCCEEDED',
        exerciseId: 'a1',
        requestId: 'req_1',
        advice: 'Stale',
      });
      expect(afterStaleSuccess.a1.status).toBe('loading');
      expect(afterStaleSuccess.a1.activeRequestId).toBe('req_2');
      expect(afterStaleSuccess.a1.advice).toBeUndefined();
    });

    it('sends minimal exercise payload, ignores HTML gateway errors, and never leaks GEMINI_API_KEY details', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response('<html><body>502 Bad Gateway</body></html>', {
            status: 502,
            headers: { 'content-type': 'text/html' },
          })
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: 'GEMINI_API_KEY is not configured.' }), {
            status: 500,
            headers: { 'content-type': 'application/json' },
          })
        );

      let latestState: CoachingMap = initialCoachingState;
      let getAiAdvice!: (ex: ExerciseCardInput) => Promise<void>;

      const Harness: React.FC = () => {
        const [state, dispatch] = useReducer(coachingTransition, initialCoachingState);
        latestState = state;
        const { getAiAdvice: fn } = useSessionCoaching({
          user: null,
          getHistoryForExercise: () => [],
          cancelPendingFocus: vi.fn(),
          dispatchCoaching: dispatch,
        });
        getAiAdvice = fn;
        return null;
      };

      root = createRoot(container);
      act(() => {
        root!.render(<Harness />);
      });

      const richExercise = {
        ...sampleExercise,
        note: 'Private coaching note',
      } as ExerciseCardInput;

      await act(async () => {
        await getAiAdvice(richExercise);
      });

      const sentBody = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
      expect(sentBody.exercise).toEqual({ name: 'Barbell Bench Press', reps: '6-8' });
      expect(latestState.a1?.status).toBe('fallback');
      expect(latestState.a1?.advice).toContain('[Offline Coach]');
      expect(latestState.a1?.advice).not.toContain('<html>');
      expect(latestState.a1?.advice).not.toContain('502 Bad Gateway');

      await act(async () => {
        await getAiAdvice(richExercise);
      });

      expect(latestState.a1?.status).toBe('fallback');
      expect(latestState.a1?.advice).toContain('[Offline Coach]');
      expect(latestState.a1?.advice).not.toContain('GEMINI_API_KEY');
    });
  });
});
