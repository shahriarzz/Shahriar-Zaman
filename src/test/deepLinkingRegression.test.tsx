// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { parseDeepLinkUrl } from '../utils/deepLinking';

const {
  mockIsNativePlatform,
  mockGetLaunchUrl,
  mockAddListener,
  mockMinimizeApp,
  mockStatusBarStyle,
  mockStatusBarBg,
  mockSplashHide,
  listenerRemoveFns,
  registeredListeners,
} = vi.hoisted(() => {
  const listenerRemoveFns: ReturnType<typeof vi.fn>[] = [];
  const registeredListeners: Record<string, ((event: any) => void)[]> = {};
  return {
    mockIsNativePlatform: vi.fn(() => true),
    mockGetLaunchUrl: vi.fn<() => Promise<{ url: string } | undefined>>(),
    mockAddListener: vi.fn((eventName: string, cb: (event: any) => void) => {
      if (!registeredListeners[eventName]) {
        registeredListeners[eventName] = [];
      }
      registeredListeners[eventName].push(cb);
      const remove = vi.fn().mockResolvedValue(undefined);
      listenerRemoveFns.push(remove);
      return Promise.resolve({ remove });
    }),
    mockMinimizeApp: vi.fn(),
    mockStatusBarStyle: vi.fn().mockResolvedValue(undefined),
    mockStatusBarBg: vi.fn().mockResolvedValue(undefined),
    mockSplashHide: vi.fn().mockResolvedValue(undefined),
    listenerRemoveFns,
    registeredListeners,
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: mockIsNativePlatform,
  },
}));

vi.mock('@capacitor/app', () => ({
  App: {
    addListener: mockAddListener,
    getLaunchUrl: mockGetLaunchUrl,
    minimizeApp: mockMinimizeApp,
  },
}));

vi.mock('@capacitor/status-bar', () => ({
  StatusBar: {
    setStyle: mockStatusBarStyle,
    setBackgroundColor: mockStatusBarBg,
  },
  Style: { Dark: 'DARK' },
}));

vi.mock('@capacitor/splash-screen', () => ({
  SplashScreen: {
    hide: mockSplashHide,
  },
}));

vi.mock('../utils/haptics', () => ({
  haptics: {
    light: vi.fn(),
    medium: vi.fn(),
    selection: vi.fn(),
    selectionChanged: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    destructive: vi.fn(),
    vibrate: vi.fn(),
  },
}));

const dashboardNavPropsSpy = vi.fn();
const historyPropsSpy = vi.fn();
const analyticsPropsSpy = vi.fn();
const sessionPropsSpy = vi.fn();

vi.mock('../components/Dashboard', () => ({
  Dashboard: (props: any) => {
    dashboardNavPropsSpy(props);
    return <div data-testid="mock-dashboard">Dashboard</div>;
  },
}));

vi.mock('../components/HistoryView', () => ({
  HistoryView: (props: any) => {
    historyPropsSpy(props);
    return (
      <div data-testid="mock-history" data-date={props.initialTarget?.date || ''} data-log={props.initialTarget?.logId || ''}>
        HistoryView
      </div>
    );
  },
}));

vi.mock('../components/AnalyticsView', () => ({
  AnalyticsView: (props: any) => {
    analyticsPropsSpy(props);
    return (
      <div data-testid="mock-analytics" data-focus={props.focusSection || ''}>
        AnalyticsView
      </div>
    );
  },
}));

vi.mock('../components/ManageView', () => ({
  ManageView: () => <div data-testid="mock-manage">ManageView</div>,
}));

vi.mock('../components/SessionView', () => ({
  SessionView: (props: any) => {
    sessionPropsSpy(props);
    return <div data-testid="mock-session" data-workout={props.routineId ?? props.workoutId}>SessionView</div>;
  },
}));

import App from '../App';
import { INITIAL_ROUTINES } from '../types/initialData';

describe('Issue #4 — Android Deep Linking', () => {
  let container: HTMLDivElement;
  let root: Root | null = null;

  beforeEach(() => {
    localStorage.clear();
    vi.clearAllMocks();
    listenerRemoveFns.length = 0;
    for (const key of Object.keys(registeredListeners)) {
      delete registeredListeners[key];
    }
    mockIsNativePlatform.mockReturnValue(true);
    mockGetLaunchUrl.mockResolvedValue(undefined);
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

  describe('parseDeepLinkUrl', () => {
    it('parses https://gainlog.app App Links across all supported screens and parameters', () => {
      expect(parseDeepLinkUrl('https://gainlog.app')).toEqual({ tab: 'dashboard' });
      expect(parseDeepLinkUrl('https://gainlog.app/dashboard')).toEqual({ tab: 'dashboard' });
      expect(parseDeepLinkUrl('https://gainlog.app/manage')).toEqual({ tab: 'manage' });
      expect(parseDeepLinkUrl('https://gainlog.app/analytics?section=strength')).toEqual({
        tab: 'analytics',
        focusSection: 'strength',
      });
      expect(parseDeepLinkUrl('https://gainlog.app/analytics/consistency')).toEqual({
        tab: 'analytics',
        focusSection: 'consistency',
      });
      expect(parseDeepLinkUrl('https://gainlog.app/analytics/weekly-trends')).toEqual({
        tab: 'analytics',
        focusSection: 'weekly-trends',
      });
      expect(parseDeepLinkUrl('https://gainlog.app/analytics?section=insights')).toEqual({
        tab: 'analytics',
        focusSection: 'insights',
      });
      expect(
        parseDeepLinkUrl('https://gainlog.app/history?date=2026-10-12&logId=log_42&exerciseDefinitionId=e1')
      ).toEqual({
        tab: 'history',
        target: {
          date: '2026-10-12',
          logId: 'log_42',
          exerciseDefinitionId: 'e1',
        },
      });
      expect(parseDeepLinkUrl('https://gainlog.app/session/push_a')).toEqual({
        tab: 'session',
        routineId: 'push_a',
        workoutId: 'push_a',
      });
      expect(parseDeepLinkUrl('https://gainlog.app/session?workoutId=pull_a')).toEqual({
        tab: 'session',
        routineId: 'pull_a',
        workoutId: 'pull_a',
      });
      expect(parseDeepLinkUrl('http://gainlog.app/history?date=2026-10-12')).toEqual({
        tab: 'history',
        target: { date: '2026-10-12' },
      });
      expect(parseDeepLinkUrl('http://gainlog.app/analytics?section=frequency')).toEqual({
        tab: 'analytics',
        focusSection: 'frequency',
      });
    });

    it('declares both http and https App Links for gainlog.app in AndroidManifest.xml with autoVerify', async () => {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const manifest = fs.readFileSync(
        path.resolve(process.cwd(), 'android/app/src/main/AndroidManifest.xml'),
        'utf8'
      );
      expect(manifest).toContain('android:autoVerify="true"');
      expect(manifest).toContain('<data android:scheme="http" />');
      expect(manifest).toContain('<data android:scheme="https" />');
      expect(manifest).toContain('<data android:host="gainlog.app" />');
      expect(manifest).toContain('<data android:scheme="com.gainlog.app" />');
    });

    it('parses com.gainlog.app custom scheme links cleanly', () => {
      expect(parseDeepLinkUrl('com.gainlog.app://dashboard')).toEqual({ tab: 'dashboard' });
      expect(parseDeepLinkUrl('com.gainlog.app://history?date=2026-10-15')).toEqual({
        tab: 'history',
        target: { date: '2026-10-15' },
      });
      expect(parseDeepLinkUrl('com.gainlog.app:///analytics?focus=frequency')).toEqual({
        tab: 'analytics',
        focusSection: 'frequency',
      });
      expect(parseDeepLinkUrl('com.gainlog.app://open/manage')).toEqual({ tab: 'manage' });
      expect(parseDeepLinkUrl('com.gainlog.app://session/push_a')).toEqual({
        tab: 'session',
        routineId: 'push_a',
        workoutId: 'push_a',
      });
    });

    it('rejects malformed, untrusted, unknown, or missing-workoutId links without throwing', () => {
      expect(parseDeepLinkUrl(null)).toBeNull();
      expect(parseDeepLinkUrl(undefined)).toBeNull();
      expect(parseDeepLinkUrl('')).toBeNull();
      expect(parseDeepLinkUrl('not a url')).toBeNull();
      expect(parseDeepLinkUrl('http://evil.com/history')).toBeNull();
      expect(parseDeepLinkUrl('http://gainlog.app:8080/history')).toBeNull();
      expect(parseDeepLinkUrl('https://evil.com/history')).toBeNull();
      expect(parseDeepLinkUrl('https://gainlog.app.evil.com/history')).toBeNull();
      expect(parseDeepLinkUrl('https://user:pass@gainlog.app/manage')).toBeNull();
      expect(parseDeepLinkUrl('javascript:alert(1)')).toBeNull();
      expect(parseDeepLinkUrl('https://gainlog.app/unknown-tab')).toBeNull();
      expect(parseDeepLinkUrl('com.gainlog.app://unknown')).toBeNull();
      expect(parseDeepLinkUrl('https://gainlog.app/session')).toBeNull();
      expect(parseDeepLinkUrl('com.gainlog.app://session')).toBeNull();
      expect(parseDeepLinkUrl('https://gainlog.app/analytics/bogus')).toBeNull();

      // Invalid calendar date in history is stripped safely rather than breaking Calendar/History
      expect(parseDeepLinkUrl('https://gainlog.app/history?date=2026-02-31')).toEqual({
        tab: 'history',
        target: null,
      });
    });
  });

  describe('Cold-start launch, warm appUrlOpen, and listener cleanup in App', () => {
    it('routes cold-start launch URL via CapApp.getLaunchUrl() and warm resume via appUrlOpen', async () => {
      mockGetLaunchUrl.mockResolvedValue({
        url: 'https://gainlog.app/history?date=2026-10-12&logId=log_99',
      });

      root = createRoot(container);
      await act(async () => {
        root!.render(<App />);
      });

      // Wait for async lazy chunk + getLaunchUrl resolution
      await act(async () => {
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 30));
      });

      const historyEl = container.querySelector('[data-testid="mock-history"]');
      expect(historyEl).not.toBeNull();
      expect(historyEl?.getAttribute('data-date')).toBe('2026-10-12');
      expect(historyEl?.getAttribute('data-log')).toBe('log_99');

      // Warm resume with custom scheme -> Analytics
      const urlHandlers = registeredListeners['appUrlOpen'] || [];
      expect(urlHandlers.length).toBe(1);

      await act(async () => {
        urlHandlers[0]({ url: 'com.gainlog.app://analytics?section=strength' });
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 30));
      });

      const analyticsEl = container.querySelector('[data-testid="mock-analytics"]');
      expect(analyticsEl).not.toBeNull();
      expect(analyticsEl?.getAttribute('data-focus')).toBe('strength');

      // Warm resume to a valid workout session
      const firstRoutineId = INITIAL_ROUTINES[0].id;
      await act(async () => {
        urlHandlers[0]({ url: `com.gainlog.app://session/${firstRoutineId}` });
        await Promise.resolve();
        await new Promise((r) => setTimeout(r, 30));
      });

      const sessionEl = container.querySelector('[data-testid="mock-session"]');
      expect(sessionEl).not.toBeNull();
      expect(sessionEl?.getAttribute('data-workout')).toBe(firstRoutineId);
    });

    it('safely ignores malformed URLs and unknown workout IDs on appUrlOpen', async () => {
      root = createRoot(container);
      await act(async () => {
        root!.render(<App />);
      });
      await act(async () => {
        await Promise.resolve();
      });

      expect(container.querySelector('[data-testid="mock-dashboard"]')).not.toBeNull();

      const urlHandlers = registeredListeners['appUrlOpen'] || [];
      expect(urlHandlers.length).toBe(1);

      await act(async () => {
        urlHandlers[0]({ url: 'javascript:alert(1)' });
        urlHandlers[0]({ url: 'https://gainlog.app/session/nonexistent_workout_xyz' });
        urlHandlers[0]({ url: 'com.gainlog.app://nonexistent' });
        await Promise.resolve();
      });

      expect(container.querySelector('[data-testid="mock-dashboard"]')).not.toBeNull();
    });

    it('cleans up appUrlOpen and backButton listeners on unmount, including in-flight registration', async () => {
      const delayedRemove = vi.fn().mockResolvedValue(undefined);
      let resolveDelayedAdd: ((handle: { remove: typeof delayedRemove }) => void) | null = null;

      mockAddListener.mockImplementation((eventName: string, _cb: (event: any) => void) => {
        if (eventName === 'appUrlOpen') {
          return new Promise<{ remove: typeof delayedRemove }>((resolve) => {
            resolveDelayedAdd = resolve;
          });
        }
        const remove = vi.fn().mockResolvedValue(undefined);
        listenerRemoveFns.push(remove);
        return Promise.resolve({ remove });
      });

      root = createRoot(container);
      await act(async () => {
        root!.render(<App />);
      });

      // Unmount BEFORE appUrlOpen addListener finishes resolving
      await act(async () => {
        root!.unmount();
        root = null;
      });

      // Back button handle removed on unmount
      expect(listenerRemoveFns.length).toBe(1);
      expect(listenerRemoveFns[0]).toHaveBeenCalledTimes(1);

      // In-flight appUrlOpen resolves post-unmount -> immediately removed
      await act(async () => {
        resolveDelayedAdd?.({ remove: delayedRemove });
        await Promise.resolve();
      });

      expect(delayedRemove).toHaveBeenCalledTimes(1);
    });
  });
});
