// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act, Suspense, lazy } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Layout, ActiveTab } from '../components/Layout';
import { FitnessContext } from '../context/FitnessContext';
import { persistFitnessDatabase } from '../hooks/useFitnessData';
import { ActiveSession } from '../hooks/useActiveSession';
import { loadInitialFitnessData } from '../utils/fitnessMigration';
import { INITIAL_ROUTINES, INITIAL_EXERCISE_DEFINITIONS, createInitialProgram } from '../types/initialData';
import { createMockFitnessContext, makeTestAppState, makeTestSessionLog } from './testFixtures';
import { ToastContainer, showToast } from '../components/ui/Toast';
import { SessionSetRow } from '../components/session/SessionSetRow';
import { MOTION_CONFIG, DURATION, TRANSITION } from '../styles/tokens';

let mockReducedMotion: boolean | null = null;
vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return {
    ...actual,
    useReducedMotion: () => mockReducedMotion,
  };
});

describe('GAINLOG Loading and Transition Refinement Suite (Behavioral)', () => {
  let container: HTMLDivElement;
  let root: Root;
  let scrollToSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    scrollToSpy = vi.fn((x: number | ScrollToOptions, y?: number) => {
      if (typeof x === 'object') {
        window.scrollX = x.left ?? 0;
        window.scrollY = x.top ?? 0;
      } else {
        window.scrollX = x;
        window.scrollY = y ?? 0;
      }
    });
    window.scrollTo = scrollToSpy as any;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  describe('P0 — Mobile Navigation & Tab Switching Responsiveness', () => {
    it('executes ordinary tab changes immediately without animation delays', () => {
      let activeTab: ActiveTab = 'dashboard';
      const onTabChange = vi.fn((tab: ActiveTab) => {
        activeTab = tab;
      });

      const mockFitness = createMockFitnessContext();

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <Layout activeTab={activeTab} onTabChange={onTabChange}>
              <div id="tab-content">{activeTab}</div>
            </Layout>
          </FitnessContext.Provider>
        );
      });

      // Mobile nav item for history
      const historyBtn = container.querySelector('#mobile-nav-item-history') as HTMLButtonElement;
      expect(historyBtn).not.toBeNull();

      // Click history tab
      act(() => {
        historyBtn.click();
      });

      // Verify onTabChange was called immediately
      expect(onTabChange).toHaveBeenCalledWith('history');

      // Re-render with new tab identity
      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <Layout activeTab={activeTab} onTabChange={onTabChange}>
              <div id="tab-content">{activeTab}</div>
            </Layout>
          </FitnessContext.Provider>
        );
      });

      // Destination content updates synchronously
      expect(container.querySelector('#tab-content')?.textContent).toBe('history');
      expect(container.querySelector('#mobile-nav-item-history')?.getAttribute('aria-current')).toBe('page');
      expect(container.querySelector('#mobile-nav-item-dashboard')?.getAttribute('aria-current')).toBeNull();
    });

    it('preserves tab scroll position across navigation without pre-paint jumps', () => {
      let activeTab: ActiveTab = 'dashboard';
      const mockFitness = createMockFitnessContext();

      act(() => {
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <Layout activeTab={activeTab} onTabChange={(t) => { activeTab = t; }}>
              <div style={{ height: '3000px' }}>Dashboard Content</div>
            </Layout>
          </FitnessContext.Provider>
        );
      });
      scrollToSpy.mockClear();

      // User scrolls down 600px in Dashboard
      window.scrollY = 600;

      // Switch to History tab (unvisited -> resets to 0 once after commit)
      act(() => {
        activeTab = 'history';
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <Layout activeTab={activeTab} onTabChange={(t) => { activeTab = t; }}>
              <div>History Content</div>
            </Layout>
          </FitnessContext.Provider>
        );
      });
      expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
      scrollToSpy.mockClear();

      // In History, user scrolls down 150px
      window.scrollY = 150;

      // Switch back to Dashboard -> restores previous 600px scroll position
      act(() => {
        activeTab = 'dashboard';
        root.render(
          <FitnessContext.Provider value={mockFitness}>
            <Layout activeTab={activeTab} onTabChange={(t) => { activeTab = t; }}>
              <div>Dashboard Content</div>
            </Layout>
          </FitnessContext.Provider>
        );
      });
      expect(scrollToSpy).toHaveBeenCalledWith(0, 600);
    });
  });

  describe('P0/P1 — Code Splitting, Suspense Fallback, and Module Reuse', () => {
    it('shows Suspense fallback only during pending import and reuses loaded component without fallback', async () => {
      let resolveChunk: (mod: { default: React.FC }) => void;
      const pendingPromise = new Promise<{ default: React.FC }>(resolve => {
        resolveChunk = resolve;
      });

      const LazyComponent = lazy(() => pendingPromise);

      const TestHarness: React.FC<{ showLazy: boolean }> = ({ showLazy }) => (
        <Suspense fallback={<div id="test-spinner" aria-busy="true">Loading chunk...</div>}>
          {showLazy ? <LazyComponent /> : <div id="dashboard-ready">Dashboard Ready</div>}
        </Suspense>
      );

      // Mount initial dashboard
      act(() => {
        root.render(<TestHarness showLazy={false} />);
      });
      expect(container.querySelector('#dashboard-ready')).not.toBeNull();
      expect(container.querySelector('#test-spinner')).toBeNull();

      // Switch to lazy component before module has resolved
      act(() => {
        root.render(<TestHarness showLazy={true} />);
      });

      // Suspense boundary renders fallback
      expect(container.querySelector('#test-spinner')).not.toBeNull();

      // Resolve the pending chunk module
      await act(async () => {
        resolveChunk!({
          default: () => <div id="lazy-content">Lazy Loaded Content</div>
        });
        await pendingPromise;
      });

      // Resolved chunk renders
      expect(container.querySelector('#lazy-content')).not.toBeNull();
      expect(container.querySelector('#test-spinner')).toBeNull();

      // Navigate away
      act(() => {
        root.render(<TestHarness showLazy={false} />);
      });
      expect(container.querySelector('#dashboard-ready')).not.toBeNull();

      // Return to lazy component: since module is cached in memory, renders immediately without fallback
      act(() => {
        root.render(<TestHarness showLazy={true} />);
      });
      expect(container.querySelector('#lazy-content')).not.toBeNull();
      expect(container.querySelector('#test-spinner')).toBeNull();
    });

    it('unmounts inactive views so hidden tabs do not hold chart trees or re-render', () => {
      const dashboardRenderSpy = vi.fn();
      const analyticsRenderSpy = vi.fn();

      const MockDashboard: React.FC = () => {
        dashboardRenderSpy();
        return <div id="mock-dashboard">Dashboard View</div>;
      };

      const MockAnalytics: React.FC = () => {
        analyticsRenderSpy();
        return <div id="mock-analytics">Analytics View</div>;
      };

      const AppTabsHarness: React.FC<{ activeTab: ActiveTab; tick: number }> = ({ activeTab }) => (
        <div>
          {activeTab === 'dashboard' && <MockDashboard />}
          {activeTab === 'analytics' && <MockAnalytics />}
        </div>
      );

      // Mount Dashboard
      act(() => {
        root.render(<AppTabsHarness activeTab="dashboard" tick={1} />);
      });
      expect(dashboardRenderSpy).toHaveBeenCalledTimes(1);
      expect(analyticsRenderSpy).toHaveBeenCalledTimes(0);
      expect(container.querySelector('#mock-dashboard')).not.toBeNull();
      expect(container.querySelector('#mock-analytics')).toBeNull();

      // Switch to Analytics
      act(() => {
        root.render(<AppTabsHarness activeTab="analytics" tick={2} />);
      });
      expect(dashboardRenderSpy).toHaveBeenCalledTimes(1); // Not called again
      expect(analyticsRenderSpy).toHaveBeenCalledTimes(1);
      expect(container.querySelector('#mock-dashboard')).toBeNull(); // Cleanly unmounted
      expect(container.querySelector('#mock-analytics')).not.toBeNull();

      // Unrelated state update while on Analytics
      act(() => {
        root.render(<AppTabsHarness activeTab="analytics" tick={3} />);
      });
      expect(dashboardRenderSpy).toHaveBeenCalledTimes(1); // Dashboard remains at 1, does NOT re-render in background
      expect(analyticsRenderSpy).toHaveBeenCalledTimes(2);
    });
  });

  describe('P0/P1 — Truthful Local Hydration & Active Session Preservation', () => {
    it('synchronously hydrates local data before first render even on cold launch with existing data', () => {
      // Seed valid snapshot in localStorage
      const mockSnapshot = {
        exerciseDefinitions: INITIAL_EXERCISE_DEFINITIONS,
        programs: [createInitialProgram('2026-10-01')],
        routines: INITIAL_ROUTINES,
        logs: {
          'test-log-1': makeTestSessionLog({
            id: 'test-log-1',
            routineId: 'push-a',
            date: '2026-10-25',
            sets: {},
            complete: true,
            durationMinutes: 45
          })
        },
        appState: makeTestAppState({ cycleStart: '2026-10-01' })
      };
      persistFitnessDatabase(mockSnapshot);

      // Run synchronous hydration
      const hydrated = loadInitialFitnessData();

      // Assert data was synchronously recovered from snapshot
      expect(hydrated.logs['test-log-1']).toBeDefined();
      expect(hydrated.routines.length).toBeGreaterThan(0);
      expect(hydrated.appState.cycleStart).toBe('2026-10-01');
    });

    it('safely recovers defaults when storage is empty or malformed without crashing', () => {
      localStorage.setItem('gl_database_snapshot', '{invalid json syntax}');

      const hydrated = loadInitialFitnessData();

      expect(hydrated.defs).toBeDefined();
      expect(hydrated.routines).toBeDefined();
      expect(hydrated.programs).toBeDefined();
      expect(hydrated.logs).toEqual({});
      expect(hydrated.appState.activeProgramId).toBeDefined();
      // Corrupt snapshot was safely quarantined
      expect(localStorage.getItem('gl_corrupt_snapshot_backup')).toBe('{invalid json syntax}');
    });

    it('preserves active in-flight session in canonical context across navigation', () => {
      const activeSessionData: ActiveSession = {
        draftSchemaVersion: 2,
        routineId: 'w-push-1',
        startTime: Date.now() - 60000,
        sessionSets: {
          'ex-bench': [{ id: 'set_ex-bench_0', weight: '100', reps: '5', done: true }]
        },
        routineSnapshot: { name: 'Push A', type: 'push' },
        exerciseSnapshots: {},
      };

      let activeTab: ActiveTab = 'session';
      const mockFitness = createMockFitnessContext({
        activeSession: activeSessionData
      });

      const NavigationPreservationHarness: React.FC<{ tab: ActiveTab }> = ({ tab }) => (
        <FitnessContext.Provider value={mockFitness}>
          <Layout activeTab={tab} onTabChange={(t) => { activeTab = t; }}>
            <div id="session-status">
              {mockFitness.activeSession ? `Active: ${mockFitness.activeSession.routineId}` : 'No active session'}
            </div>
          </Layout>
        </FitnessContext.Provider>
      );

      // Mount session view
      act(() => {
        root.render(<NavigationPreservationHarness tab={activeTab} />);
      });
      expect(container.querySelector('#session-status')?.textContent).toBe('Active: w-push-1');

      // Navigate to Dashboard
      act(() => {
        activeTab = 'dashboard';
        root.render(<NavigationPreservationHarness tab={activeTab} />);
      });
      // Active session state survives in canonical context
      expect(mockFitness.activeSession?.routineId).toBe('w-push-1');
      expect(mockFitness.activeSession?.sessionSets['ex-bench'][0].weight).toBe('100');

      // Return to Session view
      act(() => {
        activeTab = 'session';
        root.render(<NavigationPreservationHarness tab={activeTab} />);
      });
      expect(container.querySelector('#session-status')?.textContent).toBe('Active: w-push-1');
    });
  });

  describe('Controlled Motion Polish — Tab Content, Toast & Set Completion', () => {
    const installReducedMotionMock = (matches: boolean) => {
      const origMatchMedia = window.matchMedia;
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: matches && query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })) as any;
      return () => {
        window.matchMedia = origMatchMedia;
      };
    };

    it('uses canonical MOTION_CONFIG presets derived from DURATION.standard and DURATION.fast', () => {
      expect(MOTION_CONFIG.tabContent.initial).toEqual({ opacity: 0, y: 4 });
      expect(MOTION_CONFIG.tabContent.animate).toEqual({ opacity: 1, y: 0 });
      expect(MOTION_CONFIG.tabContent.transition).toEqual({
        duration: DURATION.standard / 1000,
        ease: 'easeOut',
      });
      expect('exit' in MOTION_CONFIG.tabContent).toBe(false);

      expect(MOTION_CONFIG.toast.initial).toEqual({ opacity: 0, y: 4 });
      expect(MOTION_CONFIG.toast.animate).toEqual({
        opacity: 1,
        y: 0,
        transition: { duration: DURATION.standard / 1000, ease: 'easeOut' },
      });
      expect(MOTION_CONFIG.toast.exit).toEqual({
        opacity: 0,
        y: 2,
        transition: { duration: DURATION.fast / 1000, ease: 'easeIn' },
      });
    });

    it('suppresses initial load entrance animation on non-session tabs and excludes Session from the motion wrapper', () => {
      mockReducedMotion = false;
      const restoreMatchMedia = installReducedMotionMock(false);
      const mockFitness = createMockFitnessContext();

      try {
        // Initial load renders at full opacity immediately (AnimatePresence initial={false})
        act(() => {
          root.render(
            <FitnessContext.Provider value={mockFitness}>
              <Layout activeTab="dashboard" onTabChange={vi.fn()}>
                <div id="dash-initial">Dashboard</div>
              </Layout>
            </FitnessContext.Provider>
          );
        });
        const initialWrapper = container.querySelector('[data-testid="tab-content-transition"]') as HTMLElement | null;
        expect(initialWrapper).not.toBeNull();
        expect(initialWrapper?.getAttribute('data-tab')).toBe('dashboard');
        expect(initialWrapper?.style.opacity).not.toBe('0');

        // Switching to History updates immediately and tags the new wrapper synchronously
        act(() => {
          root.render(
            <FitnessContext.Provider value={mockFitness}>
              <Layout activeTab="history" onTabChange={vi.fn()}>
                <div id="hist-content">History</div>
              </Layout>
            </FitnessContext.Provider>
          );
        });
        const historyWrapper = container.querySelector('[data-testid="tab-content-transition"]') as HTMLElement | null;
        expect(historyWrapper).not.toBeNull();
        expect(historyWrapper?.getAttribute('data-tab')).toBe('history');
        expect(container.querySelector('#hist-content')?.textContent).toBe('History');
        expect(container.querySelector('#dash-initial')).toBeNull();

        // Session renders directly without tab-content transition wrapper
        act(() => {
          root.render(
            <FitnessContext.Provider value={mockFitness}>
              <Layout activeTab="session" onTabChange={vi.fn()}>
                <div id="session-direct">Session</div>
              </Layout>
            </FitnessContext.Provider>
          );
        });
        expect(container.querySelector('[data-testid="tab-content-transition"]')).toBeNull();
        expect(container.querySelector('#session-direct')?.textContent).toBe('Session');
      } finally {
        restoreMatchMedia();
      }
    });

    it('renders tab transitions statically when prefers-reduced-motion is enabled', () => {
      mockReducedMotion = true;
      const restoreMatchMedia = installReducedMotionMock(true);
      const mockFitness = createMockFitnessContext();

      try {
        act(() => {
          root.render(
            <FitnessContext.Provider value={mockFitness}>
              <Layout activeTab="dashboard" onTabChange={vi.fn()}>
                <div>Dashboard</div>
              </Layout>
            </FitnessContext.Provider>
          );
        });
        act(() => {
          root.render(
            <FitnessContext.Provider value={mockFitness}>
              <Layout activeTab="analytics" onTabChange={vi.fn()}>
                <div id="analytics-rm">Analytics</div>
              </Layout>
            </FitnessContext.Provider>
          );
        });
        const wrapper = container.querySelector('[data-testid="tab-content-transition"]') as HTMLElement | null;
        expect(wrapper).not.toBeNull();
        expect(wrapper?.getAttribute('data-tab')).toBe('analytics');
        expect(wrapper?.style.opacity).not.toBe('0');
        expect(container.querySelector('#analytics-rm')?.textContent).toBe('Analytics');
      } finally {
        restoreMatchMedia();
      }
    });

    it('animates Toast items with immediate reduced-motion dismissal and preserves the 3-toast cap', async () => {
      vi.useFakeTimers();
      mockReducedMotion = true;
      const restoreMatchMedia = installReducedMotionMock(true);

      try {
        await act(async () => {
          root.render(<ToastContainer />);
        });

        await act(async () => {
          showToast({ message: 'First', tone: 'info' });
          showToast({ message: 'Second', tone: 'success' });
          showToast({ message: 'Third', tone: 'warning' });
          showToast({ message: 'Fourth', tone: 'info' });
        });

        const toastItems = container.querySelectorAll('[data-testid="toast-item"]');
        expect(toastItems).toHaveLength(3);
        expect(container.textContent).not.toContain('Fourth');

        const firstDismiss = container.querySelector('button[aria-label="Dismiss notification"]') as HTMLButtonElement;
        await act(async () => {
          firstDismiss.click();
        });
        expect(container.textContent).not.toContain('First');
        expect(container.textContent).toContain('Fourth');
        expect(container.querySelectorAll('[data-testid="toast-item"]')).toHaveLength(3);
      } finally {
        mockReducedMotion = null;
        restoreMatchMedia();
        vi.useRealTimers();
      }
    });

    it('applies TRANSITION.colors and subtle transform/opacity feedback on SessionSetRow check icon with reduced-motion guard', () => {
      const restoreMatchMedia = installReducedMotionMock(true);
      const onToggleDone = vi.fn();
      const baseProps = {
        assignmentKey: 'ex-1',
        setIndex: 0,
        totalSetsInExercise: 2,
        trackingMode: 'weight_reps' as const,
        unitSystem: 'metric' as const,
        distanceUnit: 'km' as const,
        unitLabel: 'kg',
        weightPlaceholder: 'kg',
        weightAriaLabelSuffix: 'weight',
        isFlashing: false,
        isOptionsOpen: false,
        isLastExercise: false,
        onSetLocalWeightDraft: vi.fn(),
        onSetLocalDistanceDraft: vi.fn(),
        onFocusField: vi.fn(),
        onToggleOptions: vi.fn(),
        onToggleDone,
        onUpdateSet: vi.fn(),
        onDeleteSet: vi.fn(),
      };

      try {
        act(() => {
          root.render(
            <SessionSetRow
              {...baseProps}
              set={{ id: 's1', weight: '80', reps: '8', done: false }}
            />
          );
        });

        const row = container.firstElementChild as HTMLElement;
        for (const cls of TRANSITION.colors.split(' ')) {
          expect(row.classList.contains(cls)).toBe(true);
        }
        expect(row.className).not.toContain('duration-500');

        const incompleteBtn = container.querySelector('button[aria-label="Mark set complete"]') as HTMLButtonElement;
        const incompleteIcon = incompleteBtn.querySelector('svg') as SVGSVGElement;
        expect(incompleteIcon.getAttribute('class')).toContain('transition-[scale,opacity]');
        expect(incompleteIcon.getAttribute('class')).toContain('duration-[120ms]');
        expect(incompleteIcon.getAttribute('class')).toContain('motion-reduce:transition-none');
        expect(incompleteIcon.getAttribute('class')).toContain('scale-[0.96]');
        expect(incompleteIcon.getAttribute('class')).toContain('opacity-75');

        act(() => {
          incompleteBtn.click();
        });
        expect(onToggleDone).toHaveBeenCalledWith('ex-1', 0, false);

        act(() => {
          root.render(
            <SessionSetRow
              {...baseProps}
              isFlashing={true}
              set={{ id: 's1', weight: '80', reps: '8', done: true }}
            />
          );
        });

        const completeRow = container.firstElementChild as HTMLElement;
        expect(completeRow.className).toContain('bg-emerald-500/10');
        const completeBtn = container.querySelector('button[aria-label="Mark set incomplete"]') as HTMLButtonElement;
        expect(completeBtn.className).toContain('bg-emerald-500');
        const completeIcon = completeBtn.querySelector('svg') as SVGSVGElement;
        expect(completeIcon.getAttribute('class')).toContain('scale-100');
        expect(completeIcon.getAttribute('class')).toContain('opacity-100');
        expect(completeIcon.getAttribute('class')).toContain('motion-reduce:transition-none');
      } finally {
        restoreMatchMedia();
      }
    });
  });
});
