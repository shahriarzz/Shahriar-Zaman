import React, { useEffect, useId, useRef, useState } from 'react';
import { cn } from '../../lib/utils';
import { BORDER, RADIUS, SHADOW, SURFACE, TYPOGRAPHY, TRANSITION } from '../../styles/tokens';

export interface TooltipProps {
  content: React.ReactNode;
  children: React.ReactElement<React.HTMLAttributes<HTMLElement>>;
  placement?: 'top' | 'bottom';
  delayMs?: number;
  disabled?: boolean;
  className?: string;
}

export const Tooltip: React.FC<TooltipProps> = ({
  content,
  children,
  placement = 'bottom',
  delayMs = 200,
  disabled = false,
  className,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const generatedId = useId();
  const tooltipId = `tooltip-${generatedId.replace(/:/g, '')}`;

  const clearDelayTimer = React.useCallback(() => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearDelayTimer();
    };
  }, [clearDelayTimer]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        clearDelayTimer();
        setIsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, clearDelayTimer]);

  if (disabled || !content) {
    return children;
  }

  const openDelayed = () => {
    clearDelayTimer();
    if (delayMs <= 0) {
      setIsOpen(true);
      return;
    }
    timerRef.current = setTimeout(() => {
      setIsOpen(true);
      timerRef.current = null;
    }, delayMs);
  };

  const openImmediate = () => {
    clearDelayTimer();
    setIsOpen(true);
  };

  const closeImmediate = () => {
    clearDelayTimer();
    setIsOpen(false);
  };

  const existingDescribedBy = children.props['aria-describedby'];
  const mergedDescribedBy = isOpen
    ? [existingDescribedBy, tooltipId].filter(Boolean).join(' ')
    : existingDescribedBy;

  const trigger = React.cloneElement(children, {
    'aria-describedby': mergedDescribedBy || undefined,
    onMouseEnter: (e: React.MouseEvent<HTMLElement>) => {
      children.props.onMouseEnter?.(e);
      openDelayed();
    },
    onMouseLeave: (e: React.MouseEvent<HTMLElement>) => {
      children.props.onMouseLeave?.(e);
      closeImmediate();
    },
    onFocus: (e: React.FocusEvent<HTMLElement>) => {
      children.props.onFocus?.(e);
      openImmediate();
    },
    onBlur: (e: React.FocusEvent<HTMLElement>) => {
      children.props.onBlur?.(e);
      closeImmediate();
    },
    onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => {
      children.props.onKeyDown?.(e);
      if (e.key === 'Escape' && isOpen) {
        closeImmediate();
      }
    },
  });

  return (
    <span className="relative inline-flex items-center">
      {trigger}
      <span
        id={tooltipId}
        role="tooltip"
        aria-hidden={!isOpen}
        className={cn(
          'pointer-events-none absolute left-1/2 -translate-x-1/2 z-50 w-max max-w-xs border px-2.5 py-1.5 whitespace-normal',
          SURFACE.elevated,
          BORDER.strong,
          RADIUS.badge,
          SHADOW.elevation,
          TYPOGRAPHY.caption,
          'text-zinc-200 normal-case',
          TRANSITION.statReveal,
          placement === 'top' ? 'bottom-full mb-2' : 'top-full mt-2',
          isOpen ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-0.5',
          className
        )}
      >
        {content}
      </span>
    </span>
  );
};
