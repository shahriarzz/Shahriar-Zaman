import React, { useState, useEffect, useCallback, useRef, Suspense } from 'react';
import { Capacitor, PluginListenerHandle } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { StatusBar, Style } from '@capacitor/status-bar';
import { FitnessProvider, useFitness } from './context/FitnessContext';
import { useActiveSessionMeta } from './context/ActiveSessionContext';
import { parseDeepLinkUrl } from './utils/deepLinking';
import { ConfirmProvider, useConfirm } from './context/ConfirmContext';
import { Layout, ActiveTab } from './components/Layout';
import { Dashboard } from './components/Dashboard';
import { ToastContainer } from './components/ui';
import { CANVAS_HEX } from './styles/tokens';
import { lazyWithRetry } from './components/lazyWithRetry';
import {
  HistoryTabState,
  AnalyticsTabState,
  HistoryNavigationTarget,
  AnalyticsFocusSection,
  DEFAULT_HISTORY_TAB_STATE,
  DEFAULT_ANALYTICS_TAB_STATE
} from './types/tabViewState';

// Lazy-load secondary views with automatic retry & safe prewarm to reduce initial bundle size while keeping Dashboard static
const { Component: SessionView, prewarm: prewarmSessionView } = lazyWithRetry(
  () => import('./components/SessionView'),
  (m) => m.SessionView,
  { devModuleUrl: '/src/components/SessionView.tsx' }
);
const { Component: HistoryView, prewarm: prewarmHistoryView } = lazyWithRetry(
  () => import('./components/HistoryView'),
  (m) => m.HistoryView,
  { devModuleUrl: '/src/components/HistoryView.tsx' }
);
const { Component: AnalyticsView, prewarm: prewarmAnalyticsView } = lazyWithRetry(
  () => import('./components/AnalyticsView'),
  (m) => m.AnalyticsView,
  { devModuleUrl: '/src/components/AnalyticsView.tsx' }
);
const { Component: ManageView, prewarm: prewarmManageView } = lazyWithRetry(
  () => import('./components/ManageView'),
  (m) => m.ManageView,
  { devModuleUrl: '/src/components/ManageView.tsx' }
);

import {
  initialNavigationState,
  navigationTransition,
  getActiveTabFromRoute,
  getSelectedRoutineId
} from './state/app/navigationMachine';

function AppContent() {
  const { routines, activeProgram } = useFitness();
  const { activeSession, clearActiveSession } = useActiveSessionMeta();
  const { confirm } = useConfirm();
  const [navState, dispatchNav] = React.useReducer(navigationTransition, initialNavigationState);
  const activeTab = getActiveTabFromRoute(navState);
  const selectedRoutineId = getSelectedRoutineId(navState);
  const [historyNavTarget, setHistoryNavTarget] = useState<HistoryNavigationTarget | null>(null);
  const [analyticsFocusSection, setAnalyticsFocusSection] = useState<AnalyticsFocusSection | null>(null);

  // Tab view state preservation across unmounts
  const [historyTabState, setHistoryTabState] = useState<HistoryTabState>(DEFAULT_HISTORY_TAB_STATE);
  const [analyticsTabState, setAnalyticsTabState] = useState<AnalyticsTabState>(DEFAULT_ANALYTICS_TAB_STATE);

  // Prewarm chunks on pointer-down without triggering unhandled rejections
  const prewarmTab = useCallback((tab: ActiveTab) => {
    switch (tab) {
      case 'session':
        prewarmSessionView();
        break;
      case 'history':
        prewarmHistoryView();
        break;
      case 'analytics':
        prewarmAnalyticsView();
        break;
      case 'manage':
        prewarmManageView();
        break;
      default:
        break;
    }
  }, []);

  // Set up native status bar style and background color on launch
  useEffect(() => {
    if (Capacitor.isNativePlatform()) {
      StatusBar.setStyle({ style: Style.Dark }).catch(err => {
        console.warn('Error setting StatusBar style:', err);
      });
      StatusBar.setBackgroundColor({ color: CANVAS_HEX }).catch(err => {
        console.warn('Error setting StatusBar background color:', err);
      });
    }
  }, []);

  // Dynamically hide the native splash screen with loading completion & safety timeout
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    // Small timeout to allow browser to paint ready state before hiding splash
    const timer = setTimeout(() => {
      SplashScreen.hide().catch(err => {
        console.warn('Error hiding splash screen:', err);
      });
    }, 100);

    return () => clearTimeout(timer);
  }, []);

  // Current-state refs to maintain a stable Android back handler without re-registration cycles
  const activeTabRef = useRef<ActiveTab>(activeTab);
  activeTabRef.current = activeTab;

  const activeSessionRef = useRef(activeSession);
  activeSessionRef.current = activeSession;

  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;

  const clearActiveSessionRef = useRef(clearActiveSession);
  clearActiveSessionRef.current = clearActiveSession;

  const isLeavingRef = useRef(false);

  // Stable session exit/abandon flow using latest refs and unique request IDs
  const leaveSession = useCallback(async (destination: ActiveTab): Promise<boolean> => {
    if (activeSessionRef.current) {
      if (isLeavingRef.current) {
        // Reject or safely serialize concurrent exit attempts
        return false;
      }
      isLeavingRef.current = true;
      const requestId = `leave_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      dispatchNav({ type: 'REQUEST_LEAVE_SESSION', requestId, destination });

      try {
        const confirmExit = await confirmRef.current({
          title: 'Abandon Active Session?',
          message: 'Your current training progress is in-flight. Exiting now will discard or clear this active protocol. Are you sure you want to abort?',
          isDanger: true
        });
        if (confirmExit) {
          clearActiveSessionRef.current();
          dispatchNav({ type: 'CONFIRM_LEAVE_SESSION', requestId });
          return true;
        }
        dispatchNav({ type: 'CANCEL_LEAVE_SESSION', requestId });
        return false;
      } finally {
        isLeavingRef.current = false;
      }
    } else {
      dispatchNav({ type: 'NAVIGATE', to: destination });
      return true;
    }
  }, []);

  const leaveSessionRef = useRef(leaveSession);
  leaveSessionRef.current = leaveSession;

  // Set up safe native hardware back button support on Android with stable registration and lifecycle cleanup protection
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let isCleanedUp = false;
    let sub: PluginListenerHandle | null = null;

    const initBackButton = async () => {
      try {
        const handle = await CapApp.addListener('backButton', async () => {
          const currentTab = activeTabRef.current;
          if (currentTab === 'session') {
            if (isLeavingRef.current) return;
            await leaveSessionRef.current('dashboard');
          } else if (currentTab !== 'dashboard') {
            dispatchNav({ type: 'ANDROID_BACK' });
          } else {
            CapApp.minimizeApp();
          }
        });

        if (isCleanedUp) {
          // If effect was unmounted while addListener was in-flight (e.g. Strict Mode), immediately remove it!
          await handle.remove().catch(err => console.warn("Failed removing in-flight back listener:", err));
        } else {
          sub = handle;
        }
      } catch (err) {
        console.warn("Failed to register native back button listener:", err);
      }
    };

    initBackButton();

    return () => {
      isCleanedUp = true;
      if (sub && typeof sub.remove === 'function') {
        const handleToRemove = sub;
        sub = null;
        handleToRemove.remove().catch(err => console.warn("Failed removing back listener on unmount:", err));
      }
    };
  }, []);

  const activeProgramRef = useRef(activeProgram);
  activeProgramRef.current = activeProgram;

  const handleStartSession = useCallback(async (routineId: string) => {
    const active = activeSessionRef.current;
    if (active && active.routineId !== routineId) {
      const confirmed = await confirmRef.current({
        title: 'Discard Unfinished Session?',
        message: 'All unsubmitted progress and logged sets in this active session will be lost.',
        confirmText: 'Discard Session',
        isDanger: true,
      });
      if (!confirmed) {
        return;
      }
      clearActiveSessionRef.current();
    }
    dispatchNav({
      type: 'START_SESSION',
      routineId,
      programId: active?.routineId === routineId ? active.programId : activeProgramRef.current?.id,
    });
  }, []);

  const routinesRef = useRef(routines);
  routinesRef.current = routines;

  const handleStartSessionRef = useRef(handleStartSession);
  handleStartSessionRef.current = handleStartSession;

  const handleDeepLink = useCallback(async (rawUrl: string | null | undefined): Promise<boolean> => {
    const action = parseDeepLinkUrl(rawUrl);
    if (!action) {
      return false;
    }

    if (action.tab === 'session') {
      const targetExists = routinesRef.current.some((r) => r.id === action.routineId);
      if (!targetExists) {
        return false;
      }
      prewarmTab('session');
      if (activeSessionRef.current?.routineId === action.routineId) {
        dispatchNav({
          type: 'RESUME_SESSION',
          routineId: action.routineId,
          programId: activeSessionRef.current.programId ?? activeProgramRef.current?.id,
        });
        return true;
      }
      await handleStartSessionRef.current(action.routineId);
      return true;
    }

    if (activeTabRef.current === 'session' && activeSessionRef.current) {
      const canLeave = await leaveSessionRef.current(action.tab);
      if (!canLeave) {
        return false;
      }
    } else {
      dispatchNav({ type: 'NAVIGATE', to: action.tab });
    }

    if (action.tab === 'history') {
      prewarmTab('history');
      setHistoryNavTarget(action.target);
    } else if (action.tab === 'analytics') {
      prewarmTab('analytics');
      setAnalyticsFocusSection(action.focusSection);
    } else if (action.tab === 'manage') {
      prewarmTab('manage');
    }

    return true;
  }, [prewarmTab]);

  const handleDeepLinkRef = useRef(handleDeepLink);
  handleDeepLinkRef.current = handleDeepLink;

  // Handle native Android deep links on cold launch (getLaunchUrl) and warm resume (appUrlOpen)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;

    let isCleanedUp = false;
    let sawAppUrlOpen = false;
    let urlOpenSub: PluginListenerHandle | null = null;

    const initDeepLinking = async () => {
      try {
        const handle = await CapApp.addListener('appUrlOpen', (event) => {
          if (isCleanedUp) return;
          sawAppUrlOpen = true;
          handleDeepLinkRef.current(event?.url).catch((err) => {
            console.warn('Failed to handle appUrlOpen deep link:', err);
          });
        });

        if (isCleanedUp) {
          await handle.remove().catch((err) => {
            console.warn('Failed removing in-flight appUrlOpen listener:', err);
          });
          return;
        }
        urlOpenSub = handle;
      } catch (err) {
        console.warn('Failed to register native appUrlOpen listener:', err);
      }

      try {
        const launch = await CapApp.getLaunchUrl();
        if (!isCleanedUp && !sawAppUrlOpen && launch?.url) {
          await handleDeepLinkRef.current(launch.url);
        }
      } catch (err) {
        console.warn('Failed to inspect native launch URL:', err);
      }
    };

    initDeepLinking();

    return () => {
      isCleanedUp = true;
      if (urlOpenSub && typeof urlOpenSub.remove === 'function') {
        const handleToRemove = urlOpenSub;
        urlOpenSub = null;
        handleToRemove.remove().catch((err) => {
          console.warn('Failed removing appUrlOpen listener on unmount:', err);
        });
      }
    };
  }, []);

  const handleTabChange = async (tab: string) => {
    if (activeTab === 'session' && tab !== 'session') {
      await leaveSession(tab as ActiveTab);
    } else if (tab === 'session') {
      if (activeSession) {
        dispatchNav({
          type: 'RESUME_SESSION',
          routineId: activeSession.routineId,
          programId: activeSession.programId,
        });
      }
    } else {
      dispatchNav({ type: 'NAVIGATE', to: tab as ActiveTab });
    }
  };

  return (
    <>
      <ToastContainer />
      <Layout activeTab={activeTab} onTabChange={handleTabChange} onPrewarm={prewarmTab}>
        <Suspense
          fallback={
            <div
              className="w-full min-h-[40vh] py-12 flex items-center justify-center"
              aria-busy="true"
            >
              <div className="w-6 h-6 border-2 border-zinc-800 border-t-orange-500 rounded-full motion-safe:animate-spin [animation-duration:1s]" />
            </div>
          }
        >
          {activeTab === 'session' ? (
            <SessionView
              routineId={selectedRoutineId}
              onExit={() => {
                dispatchNav({ type: 'SESSION_COMPLETED' });
              }}
            />
          ) : (
            <>
              {activeTab === 'dashboard' && (
                <Dashboard 
                  onStartWorkout={handleStartSession} 
                  onPrewarmSession={() => prewarmTab('session')}
                  onNavigateToHistory={(target) => {
                    prewarmTab('history');
                    const normalized = typeof target === 'string' ? { date: target } : (target ?? null);
                    setHistoryNavTarget(normalized);
                    dispatchNav({ type: 'NAVIGATE', to: 'history' });
                  }}
                  onNavigateToAnalytics={(section) => {
                    prewarmTab('analytics');
                    setAnalyticsFocusSection(section);
                    dispatchNav({ type: 'NAVIGATE', to: 'analytics' });
                  }}
                  onNavigateToManage={() => {
                    prewarmTab('manage');
                    dispatchNav({ type: 'NAVIGATE', to: 'manage' });
                  }}
                />
              )}

              {activeTab === 'history' && (
                <HistoryView 
                  initialTarget={historyNavTarget}
                  onClearInitialDate={() => setHistoryNavTarget(null)} 
                  savedState={historyTabState}
                  onSaveState={setHistoryTabState}
                />
              )}

              {activeTab === 'analytics' && (
                <AnalyticsView 
                  savedState={analyticsTabState}
                  onSaveState={setAnalyticsTabState}
                  focusSection={analyticsFocusSection}
                  onClearFocusSection={() => setAnalyticsFocusSection(null)}
                />
              )}

              {activeTab === 'manage' && (
                <ManageView />
              )}
            </>
          )}
        </Suspense>
      </Layout>
    </>
  );
}

export default function App() {
  return (
    <FitnessProvider>
      <ConfirmProvider>
        <AppContent />
      </ConfirmProvider>
    </FitnessProvider>
  );
}
