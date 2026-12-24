import React, { useEffect, useState } from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn, prefersReducedMotion } from '../../lib/utils';
import { SURFACE, BORDER, RADIUS, SHADOW, TYPOGRAPHY, MOTION_CONFIG } from '../../styles/tokens';
import { ToastTone, ToastItem, showToast, subscribeToasts } from '../../lib/toastBus';
import { Button } from './Button';

export type { ToastTone, ToastItem };
export { showToast };

const MAX_VISIBLE_TOASTS = 3;
const DEFAULT_TOAST_DURATION_MS = 4000;

const TONE_CONFIG: Record<ToastTone, {
  borderColor: string;
  textColor: string;
  icon: React.FC<{ size?: number; className?: string }>;
}> = {
  error: {
    borderColor: 'border-red-500/30',
    textColor: 'text-red-200',
    icon: AlertTriangle,
  },
  warning: {
    borderColor: 'border-amber-500/30',
    textColor: 'text-amber-200',
    icon: AlertTriangle,
  },
  success: {
    borderColor: 'border-emerald-500/30',
    textColor: 'text-emerald-200',
    icon: CheckCircle2,
  },
  info: {
    borderColor: 'border-orange-500/30',
    textColor: 'text-orange-200',
    icon: Info,
  },
};

const isPersistentToast = (item: ToastItem): boolean => {
  const tone = item.tone || 'info';
  return (
    item.persistent === true ||
    item.duration === 0 ||
    (tone === 'error' && item.duration === undefined)
  );
};

export const ToastContainer: React.FC = () => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const motionReduced = useReducedMotion();
  const shouldReduceMotion = Boolean(motionReduced) || prefersReducedMotion();
  const timersRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const visibleRef = React.useRef<ToastItem[]>([]);
  const pendingQueueRef = React.useRef<ToastItem[]>([]);

  const clearToastTimer = React.useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const dismissToast = React.useCallback(
    (id: string) => {
      clearToastTimer(id);
      visibleRef.current = visibleRef.current.filter((t) => t.id !== id);
      pendingQueueRef.current = pendingQueueRef.current.filter((t) => t.id !== id);

      while (
        visibleRef.current.length < MAX_VISIBLE_TOASTS &&
        pendingQueueRef.current.length > 0
      ) {
        const nextToast = pendingQueueRef.current.shift()!;
        visibleRef.current = [...visibleRef.current, nextToast];
        if (!isPersistentToast(nextToast)) {
          clearToastTimer(nextToast.id);
          const timer = setTimeout(() => {
            dismissToast(nextToast.id);
          }, nextToast.duration ?? DEFAULT_TOAST_DURATION_MS);
          timersRef.current.set(nextToast.id, timer);
        }
      }

      setToasts([...visibleRef.current]);
    },
    [clearToastTimer]
  );

  const scheduleToastTimer = React.useCallback(
    (item: ToastItem) => {
      clearToastTimer(item.id);
      if (!isPersistentToast(item)) {
        const timer = setTimeout(() => {
          dismissToast(item.id);
        }, item.duration ?? DEFAULT_TOAST_DURATION_MS);
        timersRef.current.set(item.id, timer);
      }
    },
    [clearToastTimer, dismissToast]
  );

  useEffect(() => {
    const handleToast = (item: ToastItem) => {
      const visibleIdx = visibleRef.current.findIndex((t) => t.id === item.id);
      if (visibleIdx >= 0) {
        const nextVisible = [...visibleRef.current];
        nextVisible[visibleIdx] = item;
        visibleRef.current = nextVisible;
        scheduleToastTimer(item);
        setToasts(nextVisible);
        return;
      }

      const pendingIdx = pendingQueueRef.current.findIndex((t) => t.id === item.id);
      if (pendingIdx >= 0) {
        const nextPending = [...pendingQueueRef.current];
        nextPending[pendingIdx] = item;
        pendingQueueRef.current = nextPending;
        return;
      }

      if (visibleRef.current.length < MAX_VISIBLE_TOASTS) {
        visibleRef.current = [...visibleRef.current, item];
        scheduleToastTimer(item);
        setToasts([...visibleRef.current]);
      } else {
        pendingQueueRef.current = [...pendingQueueRef.current, item];
      }
    };

    const unsubscribe = subscribeToasts(handleToast);
    return () => {
      unsubscribe();
      timersRef.current.forEach((t) => clearTimeout(t));
      timersRef.current.clear();
      visibleRef.current = [];
      pendingQueueRef.current = [];
    };
  }, [scheduleToastTimer]);

  const removeToast = (id: string) => {
    dismissToast(id);
  };

  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="System notifications"
      className="fixed bottom-24 left-4 right-4 md:left-auto md:right-4 md:bottom-auto md:top-4 md:w-full md:max-w-sm z-[60] flex flex-col gap-2 pointer-events-none select-none"
    >
      <AnimatePresence>
        {toasts.map((toast) => {
          const tone = toast.tone || 'info';
          const config = TONE_CONFIG[tone];
          const Icon = config.icon;

          return (
            <motion.div
              key={toast.id}
              data-testid="toast-item"
              initial={shouldReduceMotion ? false : MOTION_CONFIG.toast.initial}
              animate={
                shouldReduceMotion
                  ? { opacity: 1, y: 0, transition: { duration: 0 } }
                  : MOTION_CONFIG.toast.animate
              }
              exit={shouldReduceMotion ? undefined : MOTION_CONFIG.toast.exit}
              className={cn(
                SURFACE.panel,
                BORDER.standard,
                RADIUS.card,
                SHADOW.panel,
                config.borderColor,
                "pointer-events-auto border px-4 py-3 flex items-center justify-between gap-3"
              )}
            >
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <Icon size={14} className={cn("shrink-0", config.textColor)} aria-hidden="true" />
                <span className={cn(TYPOGRAPHY.metadata, config.textColor, "break-words")}>
                  {toast.message}
                </span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                haptic="none"
                onClick={() => removeToast(toast.id)}
                className="text-zinc-500 hover:text-zinc-300 shrink-0"
                aria-label="Dismiss notification"
                icon={<X size={14} />}
              />
            </motion.div>
          );
        })}
      </AnimatePresence>
    </div>
  );
};
