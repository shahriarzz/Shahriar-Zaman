// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ActiveSessionProvider, useActiveSessionContext } from '../context/ActiveSessionContext';
import { FitnessContext } from '../context/FitnessContext';
import { FitnessDerivedProvider } from '../context/FitnessDerivedContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { SessionView } from '../components/SessionView';
import { INITIAL_EXERCISE_DEFINITIONS, INITIAL_WORKOUTS } from '../types/initialData';

function createMockFitnessValue(overrides: Record<string, any> = {}) {
  return {
    workouts: INITIAL_WORKOUTS.slice(0, 1),
    exerciseDefinitions: INITIAL_EXERCISE_DEFINITIONS,
    logs: {},
    appState: { cycleStart: '2026-10-01', weightLog: {} },
    user: null,
    syncStatus: 'idle',
    syncError: null,
    addLog: vi.fn().mockResolvedValue({
      success: true,
      localPersisted: true,
      cloudPersisted: false,
      cloudAttempted: false
    }),
    updateCycleStart: vi.fn().mockResolvedValue(undefined),
    ...overrides
  } as any;
}

describe('Issues #8 & #9 — Active Session Durability & Debounce Flush Lifecycle', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    container = document.createElement('div');
    document.body.appendChild(container);
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root?.unmount();
      });
      root = null;
    }
    container.remove();
  });

  it('Issue #8a: surfaces corrupt gl_active_session on boot and does NOT overwrite/delete it on visibilitychange or unmount', () => {
    const corruptPayload = '{bad_json_not_recoverable';
    localStorage.setItem('gl_active_session', corruptPayload);
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem');

    let latestCtx: ReturnType<typeof useActiveSessionContext> | null = null;
    function Inspector() {
      latestCtx = useActiveSessionContext();
      return <div data-testid="err">{latestCtx.persistenceError || ''}</div>;
    }

    root = createRoot(container);
    act(() => {
      root!.render(
        <ActiveSessionProvider>
          <Inspector />
        </ActiveSessionProvider>
      );
    });

    expect(latestCtx?.activeSession).toBeNull();
    expect(latestCtx?.persistenceError).toContain('corrupted');

    // Backgrounding or unmounting must NOT wipe corrupt storage silently
    act(() => {
      Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pagehide'));
    });

    act(() => {
      root!.unmount();
      root = null;
    });

    expect(removeSpy.mock.calls.filter(c => c[0] === 'gl_active_session')).toHaveLength(0);
    expect(localStorage.getItem('gl_active_session')).toBe(corruptPayload);
  });

  it('Issue #8b: exposes persistenceError banner inside SessionView on localStorage read failure and write failure, and clears on Retry Save', () => {
    const mockFitness = createMockFitnessValue();
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key: string) => {
      if (key === 'gl_active_session') {
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
      }
    });

    root = createRoot(container);
    act(() => {
      root!.render(
        <FitnessContext.Provider value={mockFitness}>
          <FitnessDerivedProvider>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView workoutId={INITIAL_WORKOUTS[0].id} onExit={vi.fn()} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    });

    expect(container.textContent).toContain('DRAFT SAVE ISSUE');
    expect(container.textContent).toContain('Quota exceeded');

    // Restore storage writability and click Retry Save
    setItemSpy.mockRestore();
    const retryBtn = Array.from(container.querySelectorAll('button')).find(
      b => b.textContent?.includes('Retry Save')
    ) as HTMLButtonElement;
    expect(retryBtn).toBeTruthy();

    act(() => {
      retryBtn.click();
    });

    expect(container.textContent).not.toContain('DRAFT SAVE ISSUE');
    expect(localStorage.getItem('gl_active_session')).toContain(INITIAL_WORKOUTS[0].id);
  });

  it('Issue #8c: surfaces DRAFT CLEAR FAILED banner instead of clean confirmation if clearing gl_active_session fails on finishSession', async () => {
    const mockFitness = createMockFitnessValue();
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation((key: string) => {
      if (key === 'gl_active_session') {
        throw new Error('Storage locked on remove');
      }
    });

    root = createRoot(container);
    act(() => {
      root!.render(
        <FitnessContext.Provider value={mockFitness}>
          <FitnessDerivedProvider>
            <ActiveSessionProvider>
              <ConfirmProvider>
                <SessionView workoutId={INITIAL_WORKOUTS[0].id} onExit={vi.fn()} />
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    });

    const finishBtn = container.querySelector('[data-testid="session-finish-button"]') as HTMLButtonElement;
    expect(finishBtn).toBeTruthy();

    await act(async () => {
      finishBtn.click();
      await Promise.resolve();
    });

    const finishAnywayBtn = Array.from(document.body.querySelectorAll('button')).find(
      b => b.textContent?.includes('Finish Anyway')
    ) as HTMLButtonElement;
    expect(finishAnywayBtn).toBeTruthy();

    await act(async () => {
      finishAnywayBtn.click();
      await Promise.resolve();
    });

    expect(container.textContent).toContain('Session Cleared');
    expect(container.textContent).toContain('Active Draft Clear Pending');
    expect(container.textContent).toContain('DRAFT CLEAR FAILED');
    expect(container.textContent).toContain('Storage locked on remove');

    // Restore removeItem and verify Retry Clear succeeds
    removeSpy.mockRestore();
    const retryClearBtn = Array.from(container.querySelectorAll('button')).find(
      b => b.textContent?.includes('Retry Clear')
    ) as HTMLButtonElement;
    expect(retryClearBtn).toBeTruthy();

    act(() => {
      retryClearBtn.click();
    });

    expect(container.textContent).not.toContain('DRAFT CLEAR FAILED');
    expect(container.textContent).toContain('Partial Session · Stats Synchronized');
    expect(localStorage.getItem('gl_active_session')).toBeNull();
  });

  it('Issue #9: flushes pending 250ms debounced set edits synchronously on SessionView unmount and on discrete done toggle', () => {
    const mockFitness = createMockFitnessValue();
    let showSession = true;

    function Wrapper({ show }: { show: boolean }) {
      return (
        <FitnessContext.Provider value={mockFitness}>
          <FitnessDerivedProvider>
            <ActiveSessionProvider>
              <ConfirmProvider>
                {show ? <SessionView workoutId={INITIAL_WORKOUTS[0].id} onExit={vi.fn()} /> : <div>Left Session</div>}
              </ConfirmProvider>
            </ActiveSessionProvider>
          </FitnessDerivedProvider>
        </FitnessContext.Provider>
      );
    }

    root = createRoot(container);
    act(() => {
      root!.render(<Wrapper show={showSession} />);
    });

    const inputs = container.querySelectorAll('input');
    const firstWeightInput = inputs[0] as HTMLInputElement;
    const nativeSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;

    // Type without waiting 250ms, then immediately navigate away (unmounting SessionView)
    act(() => {
      nativeSetter?.call(firstWeightInput, '142.5');
      firstWeightInput.dispatchEvent(new Event('input', { bubbles: true }));
    });

    // Unmount SessionView ONLY (ActiveSessionProvider stays mounted)
    act(() => {
      root!.render(<Wrapper show={false} />);
    });

    const savedAfterUnmount = JSON.parse(localStorage.getItem('gl_active_session')!);
    const firstExId = INITIAL_WORKOUTS[0].exercises[0].exerciseDefinitionId;
    expect(savedAfterUnmount.sessionSets[firstExId][0].weight).toBe('142.5');

    // Remount SessionView, toggle discrete done checkbox, and verify immediate synchronous persistence without waiting 250ms
    act(() => {
      root!.render(<Wrapper show={true} />);
    });

    const doneBtn = container.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
    act(() => {
      doneBtn.click();
    });
    const afterCheck = JSON.parse(localStorage.getItem('gl_active_session')!);
    expect(afterCheck.sessionSets[firstExId][0].done).toBe(true);

    // Uncheck discrete done checkbox and verify immediate synchronous persistence as well
    const undoBtn = container.querySelector('button[aria-label="Mark set incomplete"]') as HTMLButtonElement;
    act(() => {
      undoBtn.click();
    });
    const afterUncheck = JSON.parse(localStorage.getItem('gl_active_session')!);
    expect(afterUncheck.sessionSets[firstExId][0].done).toBe(false);
  });
});
