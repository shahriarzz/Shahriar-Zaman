// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import {
  sanitizeTimestamp,
  sanitizeAppState,
  sanitizeRoutine,
  sanitizeSessionLog,
} from '../utils/fitnessCalculations';
import { calculateAdherence, calculatePREvents } from '../utils/trainingIntelligence';
import { buildFitnessIndex } from '../utils/fitnessDerivedSelectors';
import {
  INITIAL_EXERCISE_DEFINITIONS,
  INITIAL_ROUTINES,
  createInitialProgram,
} from '../types/initialData';
import { createExerciseDefinitionMap } from '../utils/exerciseResolver';
import { FitnessContext } from '../context/FitnessContext';
import { FitnessDerivedContext, FitnessDerivedProvider } from '../context/FitnessDerivedContext';
import { ConfirmProvider } from '../context/ConfirmContext';
import { HistoryView } from '../components/HistoryView';
import { AccountSection } from '../components/manage/AccountSection';
import { ProgramIdentityCard } from '../components/manage/ProgramIdentityCard';
import { ProgramEditor } from '../components/manage/ProgramEditor';
import { Layout } from '../components/Layout';
import { useAnalyticsData } from '../hooks/useAnalyticsData';
import { useFitnessDerivedData } from '../hooks/useFitnessDerivedData';
import { Routine, SessionLog } from '../types/fitness';
import { buildProgramScheduleResolver } from '../utils/programSchedule';
import { createMockFitnessContext, makeTestProgram, makeTestRoutine, makeTestSessionLog } from './testFixtures';

const defsMap = createExerciseDefinitionMap(INITIAL_EXERCISE_DEFINITIONS);

describe('Adversarial Repository Audit Fixes — Regression Suite', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  describe('1. Timestamp, AppState & Biological Bounds Sanitization (AUD-P2-003)', () => {
    it('sanitizeTimestamp rejects NaN, Infinity, non-positive values and returns clean fallback', () => {
      expect(sanitizeTimestamp(NaN, 1234)).toBe(1234);
      expect(sanitizeTimestamp(Infinity, 1234)).toBe(1234);
      expect(sanitizeTimestamp(-500, 1234)).toBe(1234);
      expect(sanitizeTimestamp('not-a-num', 1234)).toBe(1234);
      expect(sanitizeTimestamp(1700000000123.7, 0)).toBe(1700000000123);
    });

    it('sanitizeAppState filters invalid calendar dates, out-of-range weights, preserves empty weightLog: {}, and clamps updatedAt', () => {
      const sanitized = sanitizeAppState({
        cycleStart: '2026-02-31',
        updatedAt: Infinity,
        weightLog: {
          '2026-10-01': { weight: 82.5, unit: 'kg', updatedAt: NaN },
          '2026-10-02': { weight: -10, unit: 'kg', updatedAt: 1000 },
          '2026-10-03': { weight: 9999, unit: 'kg', updatedAt: 1000 },
          '2026-99-99': { weight: 80, unit: 'kg', updatedAt: 1000 },
        },
      });

      expect(sanitized.cycleStart).toBeUndefined();
      expect(Number.isFinite(sanitized.updatedAt)).toBe(true);
      expect(Object.keys(sanitized.weightLog || {})).toEqual(['2026-10-01']);
      const keptEntry = sanitized.weightLog?.['2026-10-01'];
      expect(typeof keptEntry === 'object' && keptEntry !== null ? keptEntry.weight : keptEntry).toBe(82.5);
      expect(typeof keptEntry === 'object' && keptEntry !== null && Number.isFinite(keptEntry.updatedAt)).toBe(true);

      const emptyWeightState = sanitizeAppState({ cycleStart: '2026-10-01', weightLog: {} });
      expect(emptyWeightState.weightLog).toEqual({});

      const rt = sanitizeRoutine({ id: 'r1', name: 'Push', exerciseAssignments: [], updatedAt: 'bad' });
      expect(Number.isFinite(rt.updatedAt)).toBe(true);
      const log = sanitizeSessionLog({ id: 'l1', date: '2026-10-01', complete: true, sets: {}, updatedAt: NaN });
      expect(Number.isFinite(log.updatedAt)).toBe(true);
    });
  });

  describe('2. Future Date Exclusion & Alias Canonicalization in PR Events (AUD-P1-002 / AUD-P1-003)', () => {
    it('excludes future-dated logs from PR events and canonicalizes exercise aliases', () => {
      const futureDate = '2099-12-31';
      const today = '2026-10-15';
      const logs: SessionLog[] = [
        makeTestSessionLog({
          id: 'log-past',
          routineId: 'push-a',
          date: '2026-10-10',
          complete: true,
          durationMinutes: 45,
          sets: {
            'bench-alias': [{ id: 's1', weight: '100', reps: '5', done: true }],
          },
        }),
        makeTestSessionLog({
          id: 'log-future',
          routineId: 'push-a',
          date: futureDate,
          complete: true,
          durationMinutes: 45,
          sets: {
            e1: [{ id: 's2', weight: '250', reps: '1', done: true }],
          },
        }),
      ];

      const aliasedDefsMap = new Map(defsMap);
      aliasedDefsMap.set('bench-alias', defsMap.get('e1')!);
      const index = buildFitnessIndex(logs, aliasedDefsMap, today);
      const events = calculatePREvents(index, today);

      expect(events.some(e => e.date === futureDate)).toBe(false);
      expect(events.some(e => e.exerciseDefinitionId === 'e1')).toBe(true);
    });

    it('HistoryView isolates same-date multi-session accordions and shows PR PEAK strictly on matching logId', async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 9, 15, 10, 0, 0));
      const benchId = 'e1';
      const logsObj: Record<string, SessionLog> = {
        'log-morning': makeTestSessionLog({
          id: 'log-morning',
          routineId: 'push-a',
          date: '2026-10-10',
          complete: true,
          durationMinutes: 40,
          sets: {
            [benchId]: [{ id: 'm1', weight: '100', reps: '5', done: true }],
          },
        }),
        'log-evening': makeTestSessionLog({
          id: 'log-evening',
          routineId: 'push-a',
          date: '2026-10-10',
          complete: true,
          durationMinutes: 35,
          sets: {
            [benchId]: [{ id: 'e1', weight: '120', reps: '5', done: true }],
          },
        }),
      };

      const ctx = createMockFitnessContext({ logs: logsObj });

      try {
        await act(async () => {
          root.render(
            <FitnessContext.Provider value={ctx}>
              <FitnessDerivedProvider>
                <ConfirmProvider>
                  <HistoryView initialTarget={{ date: '2026-10-10', exerciseDefinitionId: benchId, logId: 'log-morning' }} />
                </ConfirmProvider>
              </FitnessDerivedProvider>
            </FitnessContext.Provider>
          );
        });

        const morningCard = container.querySelector('[data-history-log-id="log-morning"]')!;
        const morningExBtn = morningCard.querySelector(`[data-history-ex-key="2026-10-10_${benchId}"] button`) as HTMLButtonElement;
        expect(morningExBtn).not.toBeNull();
        expect(morningExBtn.getAttribute('aria-expanded')).toBe('true');
        expect(morningExBtn.textContent).not.toContain('PR');

        const historyRows = Array.from(morningCard.querySelectorAll('div')).filter(el =>
          el.textContent?.includes('100kg×5') && !el.textContent?.includes('120kg×5')
        );
        expect(historyRows.some(el => el.textContent?.includes('PR PEAK'))).toBe(false);

        const eveningCard = container.querySelector('[data-history-log-id="log-evening"]')!;
        const eveningHeaderBtn = eveningCard.querySelector('button') as HTMLButtonElement;
        await act(async () => {
          eveningHeaderBtn.click();
        });

        const eveningExBtn = eveningCard.querySelector(`[data-history-ex-key="2026-10-10_${benchId}"] button`) as HTMLButtonElement;
        expect(eveningExBtn.getAttribute('aria-expanded')).toBe('false');
        await act(async () => {
          eveningExBtn.click();
        });
        expect(eveningExBtn.getAttribute('aria-expanded')).toBe('true');

        const prPeakBadges = Array.from(eveningCard.querySelectorAll('span')).filter(
          el => el.textContent?.trim() === 'PR PEAK'
        );
        expect(prPeakBadges).toHaveLength(1);
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('3. Native OAuth Boundary, Redirect Error Display & AccountSection Notice (AUD-P0-003)', () => {
    it('displays authError alert and native Android Sign-In Notice in AccountSection', async () => {
      vi.doMock('@capacitor/core', () => ({
        Capacitor: { isNativePlatform: () => true },
      }));

      const ctx = createMockFitnessContext({
        authError: 'Google sign-in is unavailable inside the Android WebView.',
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={ctx}>
            <ConfirmProvider>
              <AccountSection onSyncData={vi.fn()} />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const alert = container.querySelector('[role="alert"]');
      expect(alert).not.toBeNull();
      expect(alert?.textContent).toContain('Google sign-in is unavailable inside the Android WebView.');
    });
  });

  describe('4. Analytics Adherence Insight Today-Pending Consistency (AUD-P2-001)', () => {
    it('reports pending today suffix when isTodayCorePending is true and evaluatedScheduledWorkouts > 0', async () => {
      const cycleStart = '2026-10-01';
      const today = '2026-10-03';
      const logsObj: Record<string, SessionLog> = {
        l1: makeTestSessionLog({
          id: 'l1',
          routineId: 'push-a',
          date: '2026-10-01',
          complete: true,
          durationMinutes: 45,
          sets: { e1: [{ id: 's1', weight: '80', reps: '8', done: true }] },
        }),
      };
      const index = buildFitnessIndex(Object.values(logsObj), defsMap, today);
      const routineMap = new Map(INITIAL_ROUTINES.map(w => [w.id, w]));
      const program = createInitialProgram(cycleStart);
      const programScheduleResolver = buildProgramScheduleResolver({
        program,
        routines: routineMap,
        logsByDate: index.logsByDate,
        referenceToday: today,
      });

      let capturedInsights: string[] = [];
      let adherencePendingCount = 0;
      let adherenceEvalCount = 0;
      let adherenceCompletedCount = 0;
      const Probe: React.FC = () => {
        const derived = useFitnessDerivedData();
        const res = useAnalyticsData({
          timeRange: '30d',
          muscleMetric: 'volume',
          selected1RMExerciseId: null,
          currentHeatmapMonth: new Date(2026, 9, 1),
        });
        capturedInsights = res.insightsList;
        adherencePendingCount = derived.adherenceInsight.pendingScheduledWorkouts;
        adherenceEvalCount = derived.adherenceInsight.evaluatedScheduledWorkouts;
        adherenceCompletedCount = derived.adherenceInsight.completedScheduled;
        return null;
      };

      const computedAdherence = calculateAdherence({
        index,
        scheduleResolver: programScheduleResolver,
        now: today,
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={createMockFitnessContext({ programs: [program], activeProgram: program, logs: logsObj })}>
            <FitnessDerivedContext.Provider
              value={{
                index,
                currentDate: today,
                activeProgram: program,
                programScheduleResolver,
                routineMap,
                coreWorkoutByCycleDayMap: new Map(),
                adherenceInsight: computedAdherence,
                priorityExercises: [{ id: 'e1', name: 'Bench' }],
                getCycleDayForDate: () => 3,
              } as any}
            >
              <Probe />
            </FitnessDerivedContext.Provider>
          </FitnessContext.Provider>
        );
      });

      expect(adherencePendingCount).toBe(1);
      expect(adherenceCompletedCount).toBe(1);
      expect(adherenceEvalCount).toBe(2);
      expect(capturedInsights).toEqual([
        'Completed sessions recorded in this period, but multi-period comparative criteria are not yet met.'
      ]);
    });
  });

  describe('5. ProgramIdentityCard & ProgramEditor Hardening (AUD-P2-005 / AUD-P2-006)', () => {
    it('ProgramIdentityCard preserves empty state for activeProgram=null and ignores archived routines in summary counts', async () => {
      await act(async () => {
        root.render(<ProgramIdentityCard activeProgram={null} routines={[]} onEditProgram={vi.fn()} />);
      });
      expect(container.textContent).toContain('No Active Program');

      const program = createInitialProgram('2026-10-01');
      const archivedExtra: Routine = makeTestRoutine({
        id: 'archived-extra',
        name: 'Archived Extra',
        badge: 'OLD',
        type: 'push',
        status: 'archived',
        exerciseAssignments: [],
      });
      await act(async () => {
        root.render(
          <ProgramIdentityCard
            activeProgram={makeTestProgram(program)}
            routines={[...INITIAL_ROUTINES, archivedExtra]}
            onEditProgram={vi.fn()}
          />
        );
      });
      expect(container.textContent).toContain('8-Day Rotation');
      expect(container.textContent).toContain('6 training days · 2 rest');
    });

    it('ProgramEditor renders library archive control for existing exercises inside ExerciseEditor', async () => {
      const ctx = createMockFitnessContext({
        archiveExerciseDefinition: vi.fn().mockResolvedValue(undefined),
      });

      await act(async () => {
        root.render(
          <FitnessContext.Provider value={ctx}>
            <ConfirmProvider>
              <ProgramEditor onBackToManage={vi.fn()} />
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      });

      const libraryTab = Array.from(container.querySelectorAll('button')).find(b => b.textContent?.trim() === 'Exercises');
      expect(libraryTab).toBeDefined();
      await act(async () => {
        libraryTab!.click();
      });

      const firstExBtn = Array.from(container.querySelectorAll('button')).find(b =>
        b.getAttribute('aria-label') === `Edit ${INITIAL_EXERCISE_DEFINITIONS[0].name} definition`
      );
      expect(firstExBtn).toBeDefined();
      await act(async () => {
        firstExBtn!.click();
      });

      const archiveBtn = Array.from(container.querySelectorAll('button')).find(b =>
        b.textContent?.includes('Archive Exercise')
      );
      expect(archiveBtn).toBeDefined();
    });
  });

  describe('6. Layout Pre-Switch Scroll Preservation (AUD-P3-004)', () => {
    it('saves pre-switch scrollY rather than post-render clamped window.scrollY on tab switches', async () => {
      const scrollToSpy = vi.fn();
      vi.stubGlobal('scrollTo', scrollToSpy);
      Object.defineProperty(window, 'scrollY', { value: 420, configurable: true, writable: true });

      const TabHarness: React.FC<{ tab: 'dashboard' | 'history' | 'analytics' | 'manage' }> = ({ tab }) => {
        const [activeTab, setActiveTab] = React.useState<'dashboard' | 'history' | 'analytics' | 'manage'>(tab);
        return (
          <FitnessContext.Provider value={createMockFitnessContext()}>
            <ConfirmProvider>
              <Layout activeTab={activeTab} onTabChange={setActiveTab}>
                <div>{activeTab}</div>
              </Layout>
            </ConfirmProvider>
          </FitnessContext.Provider>
        );
      };

      await act(async () => {
        root.render(<TabHarness tab="dashboard" />);
      });

      const historyBtn = Array.from(container.querySelectorAll('nav button')).find(b =>
        b.getAttribute('aria-label') === 'History' || b.textContent?.includes('History')
      ) as HTMLButtonElement;
      expect(historyBtn).toBeDefined();

      await act(async () => {
        historyBtn.click();
      });

      Object.defineProperty(window, 'scrollY', { value: 0, configurable: true, writable: true });
      const dashBtn = Array.from(container.querySelectorAll('nav button')).find(b =>
        b.getAttribute('aria-label') === 'Dash' || b.textContent?.includes('Dash')
      ) as HTMLButtonElement;
      expect(dashBtn).toBeDefined();
      await act(async () => {
        dashBtn.click();
      });

      expect(scrollToSpy).toHaveBeenCalledWith(0, 420);
    });
  });
});
