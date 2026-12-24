import React, { useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { LayoutDashboard, History, BarChart3, Settings, Dumbbell } from 'lucide-react';
import { haptics } from '../utils/haptics';
import { cn, prefersReducedMotion } from '../lib/utils';
import { useFitness } from '../context/FitnessContext';
import { useActiveSessionMeta } from '../context/ActiveSessionContext';
import { TYPOGRAPHY, BORDER, INTERACTIVE, SURFACE, RADIUS, NAV, GAP, SHADOW, TRANSITION, FOCUS, DURATION, CONTROL_HEIGHT, MOTION_CONFIG } from '../styles/tokens';
import { Banner, Button } from './ui';

import { ActiveTab } from '../types/navigation';
export type { ActiveTab };

const NavigationActiveIndicator: React.FC = () => {
  return (
    <div
      data-testid="navigation-active-indicator"
      className="absolute bottom-0 left-2 right-2 h-0.5 bg-orange-500 rounded-full"
    />
  );
};

interface NavItemProps {
  id: ActiveTab;
  label: string;
  icon: React.ReactNode;
  active: boolean;
  onClick: () => void;
  onPointerDown?: () => void;
  isMobile?: boolean;
}

const NavigationItem: React.FC<NavItemProps> = ({ id, label, icon, active, onClick, onPointerDown, isMobile = false }) => {
  const handleClick = () => {
    haptics.selection();
    onClick();
  };

  if (!isMobile) {
    return (
      <button
        id={`nav-item-${id}`}
        type="button"
        onClick={handleClick}
        onPointerDown={onPointerDown}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        className={cn(
          "flex flex-col items-center justify-center relative group select-none",
          CONTROL_HEIGHT.touchTarget,
          FOCUS.visible,
          TRANSITION.button,
          NAV.item,
          NAV.itemGap,
          active ? "text-orange-500" : "text-zinc-400 hover:text-zinc-200",
          INTERACTIVE.active
        )}
      >
        <div className={TRANSITION.transform}>
          {icon}
        </div>
        <span className={cn(TYPOGRAPHY.navLabel, "leading-none")}>{label}</span>
        {active && <NavigationActiveIndicator />}
      </button>
    );
  }

  return (
    <button
      id={`mobile-nav-item-${id}`}
      type="button"
      onClick={handleClick}
      onPointerDown={onPointerDown}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      className={cn(
        CONTROL_HEIGHT.touchTarget,
        "flex items-center justify-center relative select-none rounded-full h-12",
        !active && "w-12",
        TRANSITION.button,
        FOCUS.visible,
        INTERACTIVE.active
      )}
    >
      <div
        className={cn(
          "flex items-center justify-center rounded-full",
          TRANSITION.interactive,
          active
            ? "bg-zinc-900/90 border border-orange-500/40 text-orange-500 px-3 py-1.5"
            : "text-zinc-400 hover:text-zinc-200 p-2 border border-transparent"
        )}
      >
        <div className={cn("shrink-0 flex items-center justify-center", active ? "text-orange-500" : "text-zinc-400")}>
          {icon}
        </div>

        {active && (
          <span
            className={cn(
              TYPOGRAPHY.navLabel,
              TRANSITION.opacity,
              "whitespace-nowrap text-orange-500 font-bold pl-1.5 leading-none uppercase tracking-wider"
            )}
            aria-hidden="true"
          >
            {label}
          </span>
        )}
      </div>
    </button>
  );
};

interface LayoutProps {
  activeTab: ActiveTab;
  onTabChange: (id: ActiveTab) => void;
  onPrewarm?: (id: ActiveTab) => void;
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({ activeTab, onTabChange, onPrewarm, children }) => {
  const {
    user,
    syncStatus,
    syncError,
    accountResetStatus,
    accountResetError,
    retryAccountReset,
    databaseLifecycleState,
    retryStorageCommit
  } = useFitness();
  const {
    persistenceError: activeSessionPersistenceError,
    flushActiveSession
  } = useActiveSessionMeta();
  const [showTooltip, setShowTooltip] = useState(false);
  const syncTriggerRef = React.useRef<HTMLButtonElement | null>(null);
  const motionReduced = useReducedMotion();
  const shouldReduceMotion = Boolean(motionReduced) || prefersReducedMotion();

  React.useEffect(() => {
    if (!showTooltip) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setShowTooltip(false);
        syncTriggerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showTooltip]);

  // Scroll preservation policy:
  // - Track continuous scroll position passively
  // - Save scroll position before old content is removed, or continuously track it
  // - Restore immediately and post-commit for divergent content heights
  // - Preserve first-visit top-reset behavior
  const tabScrollPositionsRef = React.useRef<Partial<Record<ActiveTab, number>>>({});
  const currentScrollRef = React.useRef<number>(0);
  const prevTabRef = React.useRef<ActiveTab>(activeTab);
  const pendingNavScrollSavedTabRef = React.useRef<ActiveTab | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    const onScroll = () => {
      currentScrollRef.current = window.scrollY;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleNavClick = (id: ActiveTab) => {
    if (typeof window !== 'undefined') {
      const scrollPos = window.scrollY || currentScrollRef.current;
      tabScrollPositionsRef.current[activeTab] = scrollPos;
      pendingNavScrollSavedTabRef.current = activeTab;
    }
    onTabChange(id);
  };

  React.useEffect(() => {
    const currentTab = activeTab;
    const prevTab = prevTabRef.current;

    if (prevTab !== currentTab) {
      if (pendingNavScrollSavedTabRef.current === prevTab) {
        pendingNavScrollSavedTabRef.current = null;
      } else if (typeof window !== 'undefined') {
        const scrollPos = currentScrollRef.current || window.scrollY;
        if (tabScrollPositionsRef.current[prevTab] === undefined || scrollPos > 0) {
          tabScrollPositionsRef.current[prevTab] = scrollPos;
        }
      }
      prevTabRef.current = currentTab;
      if (typeof window !== 'undefined') {
        const targetScroll = tabScrollPositionsRef.current[currentTab] ?? 0;
        // Synchronous restoration
        window.scrollTo(0, targetScroll);
        currentScrollRef.current = targetScroll;

        // Restore after destination content commits in case destination has divergent or pending layout height
        if (targetScroll > 0) {
          requestAnimationFrame(() => {
            window.scrollTo(0, targetScroll);
            currentScrollRef.current = targetScroll;
          });
        }
      }
    }
  }, [activeTab]);

  const getSyncColorClass = () => {
    switch (syncStatus) {
      case 'syncing': return 'bg-amber-500';
      case 'synced': return 'bg-emerald-500';
      case 'offline': return 'bg-zinc-400';
      case 'failed': return 'bg-red-500';
      default: return 'bg-zinc-600';
    }
  };

  const getSyncTooltip = () => {
    switch (syncStatus) {
      case 'syncing': return 'Syncing training data...';
      case 'synced': return 'Training data fully synced';
      case 'offline': return 'Operating offline (local-first storage active)';
      case 'failed': return `Sync issue: ${syncError || 'Timeout'}`;
      default: return 'Local storage active';
    }
  };

  const navConfig = [
    { id: 'dashboard' as ActiveTab, label: 'Dash', icon: (size: number) => <LayoutDashboard size={size} /> },
    { id: 'history' as ActiveTab, label: 'History', icon: (size: number) => <History size={size} /> },
    { id: 'analytics' as ActiveTab, label: 'Analytics', icon: (size: number) => <BarChart3 size={size} /> },
    { id: 'manage' as ActiveTab, label: 'Manage', icon: (size: number) => <Settings size={size} /> },
  ];

  return (
    <div className={cn(
      "min-h-screen text-zinc-200 font-sans selection:bg-orange-500/30",
      SURFACE.canvas,
      activeTab === 'session' && "session-active"
    )}>
      {/* Top Banner / Nav */}
      <nav className={cn("sticky top-0 z-50 border-b px-4 flex items-center justify-between pt-safe h-[calc(3.5rem+env(safe-area-inset-top,0px))]", BORDER.standard, SURFACE.canvasHeader)}>
        <div className="flex items-center gap-2">
          <div className={cn("w-8 h-8 bg-orange-500 flex items-center justify-center", RADIUS.badge)}>
            <Dumbbell size={18} className="text-black stroke-[3px]" />
          </div>
          <span className="font-display text-xl tracking-widest font-black uppercase">
            Gain<span className="text-orange-500">Log</span>
          </span>
        </div>

        <div className={cn("hidden md:flex items-center", GAP.xs)}>
          {navConfig.map(item => (
            <NavigationItem
              key={item.id}
              id={item.id}
              label={item.label}
              icon={item.icon(18)}
              active={activeTab === item.id}
              onClick={() => handleNavClick(item.id)}
              onPointerDown={() => onPrewarm?.(item.id)}
            />
          ))}
        </div>

        <div className="flex items-center gap-2">
          {/* Subtle user status avatar with integrated sync indicator */}
          <div className="relative">
            <button
              ref={syncTriggerRef}
              type="button"
              className={cn(
                CONTROL_HEIGHT.touchTarget,
                "group/sync cursor-pointer select-none flex items-center justify-center relative h-12 w-12",
                FOCUS.visible,
                RADIUS.button
              )} 
              title={user ? getSyncTooltip() : 'Offline database mode'}
              aria-label={user ? getSyncTooltip() : 'Offline database mode'}
              aria-expanded={showTooltip}
              aria-controls={showTooltip ? "cloud-status-popover" : undefined}
              onClick={() => setShowTooltip(!showTooltip)}
              onKeyDown={(e) => {
                if (e.key === 'Escape' && showTooltip) {
                  e.stopPropagation();
                  setShowTooltip(false);
                  syncTriggerRef.current?.focus();
                }
              }}
            >
              {user?.photoURL ? (
                <img 
                  src={user.photoURL} 
                  alt={user.displayName || "User"} 
                  referrerPolicy="no-referrer" 
                  className={cn("w-8 h-8 object-cover border", RADIUS.pill, BORDER.standard)} 
                />
              ) : user ? (
                <div className={cn("w-8 h-8 flex items-center justify-center text-xs font-mono font-bold text-zinc-300 border", RADIUS.pill, SURFACE.subtle, BORDER.strong)}>
                  {user.displayName ? user.displayName.charAt(0).toUpperCase() : (user.email ? user.email.charAt(0).toUpperCase() : '?')}
                </div>
              ) : (
                <div className={cn("w-8 h-8 flex items-center justify-center border", RADIUS.pill, SURFACE.recessed, BORDER.standard)}>
                  <span className="w-1.5 h-1.5 rounded-full bg-zinc-700" />
                </div>
              )}

              {user && (
                <span 
                  className={cn(
                    "absolute bottom-1 right-1 w-[9px] h-[9px] rounded-full border",
                    BORDER.canvasHalo,
                    getSyncColorClass()
                  )} 
                />
              )}
            </button>

            {/* Dynamic visual touch/mobile tooltip popover */}
            <AnimatePresence>
              {showTooltip && (
                <>
                  {/* Backdrop to dismiss on tapping anywhere outside */}
                  <div 
                    className="fixed inset-0 z-40 bg-transparent" 
                    onClick={(e) => {
                      e.stopPropagation();
                      setShowTooltip(false);
                    }}
                  />
                  <motion.div
                    id="cloud-status-popover"
                    role="status"
                    initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                    animate={shouldReduceMotion ? { opacity: 1 } : { opacity: 1, y: 0 }}
                    exit={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 4 }}
                    transition={{ duration: shouldReduceMotion ? 0 : DURATION.fast / 1000, ease: 'easeOut' }}
                    className={cn(
                      "absolute right-0 top-12 z-50 w-52 p-4 text-left pointer-events-auto border",
                      SURFACE.overlay,
                      BORDER.standard,
                      RADIUS.card,
                      SHADOW.panel
                    )}
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div className="flex items-center gap-1.5 mb-1.5">
                      <span className={cn("w-1.5 h-1.5 rounded-full", getSyncColorClass())} />
                      <p className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400 leading-none")}>Cloud Protocol</p>
                    </div>
                    <p className={cn(TYPOGRAPHY.caption, "text-zinc-200 leading-normal")}>
                      {user ? getSyncTooltip() : 'Local client database active.'}
                    </p>
                  </motion.div>
                </>
              )}
            </AnimatePresence>
          </div>
        </div>
      </nav>

      <main className="pb-[calc(6rem+env(safe-area-inset-bottom,0px))] max-w-5xl mx-auto px-4 md:px-6">
        {accountResetStatus === 'failed' && (
          <div className="pt-4">
            <Banner
              variant="destructive"
              size="compact"
              title="Account switch paused — backup cleanup failed"
              description={accountResetError || "Retry account isolation reset before syncing the new account."}
              action={
                retryAccountReset ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void retryAccountReset()}
                    className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                  >
                    Retry Reset
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}
        {databaseLifecycleState?.phase === 'storage_error' && (
          <div className="pt-4">
            <Banner
              variant="destructive"
              size="compact"
              title="Local storage commit error"
              description={databaseLifecycleState.error}
              action={
                retryStorageCommit ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => retryStorageCommit()}
                    className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                  >
                    Retry Save
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}
        {activeTab !== 'session' && activeSessionPersistenceError && (
          <div className="pt-4">
            <Banner
              variant="warning"
              size="compact"
              badge="DRAFT STORAGE ISSUE"
              title="Unable to sync or read active workout draft locally"
              description={activeSessionPersistenceError}
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => flushActiveSession()}
                  className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
                >
                  Retry
                </Button>
              }
            />
          </div>
        )}
        <AnimatePresence initial={false}>
          {activeTab === 'session' ? (
            children
          ) : (
            <motion.div
              key={activeTab}
              data-testid="tab-content-transition"
              data-tab={activeTab}
              initial={shouldReduceMotion ? false : MOTION_CONFIG.tabContent.initial}
              animate={MOTION_CONFIG.tabContent.animate}
              transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.tabContent.transition}
            >
              {children}
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Mobile Bottom Bar */}
      <div className={cn("md:hidden fixed bottom-0 left-0 right-0 z-50 border-t pb-safe h-[calc(4rem+env(safe-area-inset-bottom,0px))] px-3", BORDER.standard, SURFACE.canvasHeader)}>
        <div className="w-full max-w-md mx-auto flex items-center justify-between min-[360px]:grid min-[360px]:grid-cols-4 h-full">
          {navConfig.map(item => (
            <div key={item.id} className="min-[360px]:w-full h-full flex items-center justify-center">
              <NavigationItem
                id={item.id}
                label={item.label}
                icon={item.icon(20)}
                active={activeTab === item.id}
                onClick={() => handleNavClick(item.id)}
                onPointerDown={() => onPrewarm?.(item.id)}
                isMobile
              />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
