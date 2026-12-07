import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { cn } from '../../lib/utils';
import { SURFACE, BORDER, RADIUS, SHADOW, TYPOGRAPHY } from '../../styles/tokens';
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

export const ToastContainer: React.FC = () => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = React.useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  useEffect(() => {
    const handleToast = (item: ToastItem) => {
      if (timersRef.current.has(item.id)) {
        clearTimeout(timersRef.current.get(item.id)!);
        timersRef.current.delete(item.id);
      }

      setToasts((prev) => {
        const updated = [...prev, item];
        if (updated.length > MAX_VISIBLE_TOASTS) {
          const evicted = updated.slice(0, updated.length - MAX_VISIBLE_TOASTS);
          evicted.forEach((e) => {
            if (timersRef.current.has(e.id)) {
              clearTimeout(timersRef.current.get(e.id)!);
              timersRef.current.delete(e.id);
            }
          });
          return updated.slice(-MAX_VISIBLE_TOASTS);
        }
        return updated;
      });

      const tone = item.tone || 'info';
      const isPersistent =
        item.persistent === true ||
        item.duration === 0 ||
        (tone === 'error' && item.duration === undefined);

      if (!isPersistent) {
        const timer = setTimeout(() => {
          setToasts((prev) => prev.filter((t) => t.id !== item.id));
          timersRef.current.delete(item.id);
        }, item.duration ?? DEFAULT_TOAST_DURATION_MS);

        timersRef.current.set(item.id, timer);
      }
    };

    const unsubscribe = subscribeToasts(handleToast);
    return () => {
      unsubscribe();
      timersRef.current.forEach((t) => clearTimeout(t));
      timersRef.current.clear();
    };
  }, []);

  const removeToast = (id: string) => {
    if (timersRef.current.has(id)) {
      clearTimeout(timersRef.current.get(id)!);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <div
      role="region"
      aria-live="polite"
      aria-label="System notifications"
      className="fixed bottom-24 left-4 right-4 md:left-auto md:right-4 md:bottom-auto md:top-4 md:w-full md:max-w-sm z-50 flex flex-col gap-2 pointer-events-none select-none"
    >
      {toasts.map((toast) => {
        const tone = toast.tone || 'info';
        const config = TONE_CONFIG[tone];
        const Icon = config.icon;

        return (
          <div
            key={toast.id}
            className={cn(
              SURFACE.panel,
              BORDER.standard,
              RADIUS.card,
              SHADOW.panel,
              config.borderColor,
              "animate-stat-reveal pointer-events-auto border px-4 py-3 flex items-center justify-between gap-3"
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
          </div>
        );
      })}
    </div>
  );
};
