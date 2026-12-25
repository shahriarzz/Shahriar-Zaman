import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { cn, prefersReducedMotion } from '../../lib/utils';
import { RADIUS, BORDER, SURFACE, SHADOW, SPACING, TYPOGRAPHY, MOTION_CONFIG, DURATION } from '../../styles/tokens';

export interface DialogContextValue {
  titleId: string;
  registerTitle: (id: string) => void;
  unregisterTitle: (id: string) => void;
}

const DialogContext = React.createContext<DialogContextValue>({
  titleId: '',
  registerTitle: () => {},
  unregisterTitle: () => {},
});

export interface DialogProps {
  isOpen: boolean;
  onClose?: () => void;
  children: React.ReactNode;
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | 'full';
  className?: string;
  closeOnEscape?: boolean;
  closeOnBackdropClick?: boolean;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  /** Optional identity key to return focus to the first dialog control when queued content replaces the active modal view. */
  initialFocusKey?: string | number;
}

export const Dialog: React.FC<DialogProps> = ({
  isOpen,
  onClose,
  children,
  size = 'md',
  className,
  closeOnEscape = true,
  closeOnBackdropClick = true,
  ariaLabel,
  ariaLabelledBy,
  initialFocusKey,
}) => {
  const generatedId = React.useId();
  const defaultTitleId = `dialog-title-${generatedId.replace(/:/g, '')}`;
  const [renderedTitleId, setRenderedTitleId] = React.useState<string | null>(null);

  const registerTitle = React.useCallback((id: string) => {
    setRenderedTitleId(id);
  }, []);

  const unregisterTitle = React.useCallback((id: string) => {
    setRenderedTitleId((prev) => (prev === id ? null : prev));
  }, []);

  const effectiveTitleId = ariaLabelledBy || defaultTitleId;

  let dialogAriaLabel: string | undefined = undefined;
  let dialogAriaLabelledBy: string | undefined = undefined;

  if (ariaLabel) {
    dialogAriaLabel = ariaLabel;
  } else if (ariaLabelledBy) {
    dialogAriaLabelledBy = ariaLabelledBy;
  } else if (renderedTitleId) {
    dialogAriaLabelledBy = renderedTitleId;
  } else {
    dialogAriaLabel = 'Dialog';
  }

  const dialogRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const previousOverflowRef = useRef<string | null>(null);
  const isLockedRef = useRef(false);
  const isOpenRef = useRef(isOpen);
  isOpenRef.current = isOpen;

  const [isRendered, setIsRendered] = useState(isOpen);
  const motionReduced = useReducedMotion();
  const shouldReduceMotion = motionReduced ?? prefersReducedMotion();
  const isActive = isOpen || isRendered;

  const releaseLockAndRestoreFocus = useCallback(() => {
    if (!isLockedRef.current) return;
    isLockedRef.current = false;
    document.body.style.overflow = previousOverflowRef.current ?? '';
    previousOverflowRef.current = null;
    const opener = openerRef.current;
    openerRef.current = null;
    if (opener && typeof opener.focus === 'function') {
      opener.focus();
    }
  }, []);

  const handleExitComplete = useCallback(() => {
    if (!isOpenRef.current) {
      setIsRendered(false);
      releaseLockAndRestoreFocus();
    }
  }, [releaseLockAndRestoreFocus]);

  // Preserve and restore the body's previous inline "overflow" value and opener focus
  // only after AnimatePresence completes its exit animation (or immediately under reduced motion).
  useEffect(() => {
    if (isOpen) {
      setIsRendered(true);
      if (!isLockedRef.current) {
        openerRef.current = document.activeElement as HTMLElement | null;
        previousOverflowRef.current = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        isLockedRef.current = true;
      }
      return;
    }

    if (shouldReduceMotion) {
      setIsRendered(false);
      releaseLockAndRestoreFocus();
    }
  }, [isOpen, shouldReduceMotion, releaseLockAndRestoreFocus]);

  // Guarantee cleanup if the Dialog component itself unmounts while open or exiting.
  useEffect(() => {
    return () => {
      releaseLockAndRestoreFocus();
    };
  }, [releaseLockAndRestoreFocus]);

  // Initial focus runs on open (and when queued modal content replaces the active request).
  // Focus trap and scroll lock stay active continuously until AnimatePresence exit completes.
  useEffect(() => {
    if (!isOpen) return;

    const timer = setTimeout(() => {
      if (dialogRef.current) {
        const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
          'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])'
        );
        if (focusable.length > 0) {
          focusable[0].focus();
        } else {
          dialogRef.current.focus();
        }
      }
    }, 50);

    return () => {
      clearTimeout(timer);
    };
  }, [isOpen, initialFocusKey]);

  useEffect(() => {
    if (!isActive) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && closeOnEscape) {
        if (isOpenRef.current && onClose) {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        }
        return;
      }

      if (e.key === 'Tab' && dialogRef.current) {
        const focusable: HTMLElement[] = Array.from(
          dialogRef.current.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
          )
        );
        const visibleFocusable = focusable.filter((el) => el.offsetParent !== null);

        if (visibleFocusable.length === 0) {
          e.preventDefault();
          return;
        }

        const first = visibleFocusable[0];
        const last = visibleFocusable[visibleFocusable.length - 1];

        if (e.shiftKey) {
          if (document.activeElement === first || !dialogRef.current.contains(document.activeElement)) {
            e.preventDefault();
            last?.focus();
          }
        } else {
          if (document.activeElement === last || !dialogRef.current.contains(document.activeElement)) {
            e.preventDefault();
            first?.focus();
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isActive, closeOnEscape, onClose]);

  const sizeClasses = {
    sm: 'max-w-sm',
    md: 'max-w-md',
    lg: 'max-w-lg',
    xl: 'max-w-xl',
    '2xl': 'max-w-2xl',
    full: 'max-w-full',
  };

  const dialogContent = (
    <AnimatePresence onExitComplete={handleExitComplete}>
      {isOpen && (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
          {/* Canonical Backdrop */}
          <motion.div
            initial={shouldReduceMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={shouldReduceMotion ? undefined : { opacity: 0 }}
            transition={shouldReduceMotion ? { duration: 0 } : { duration: DURATION.standard / 1000, ease: 'easeOut' }}
            onClick={() => {
              if (closeOnBackdropClick && onClose) {
                onClose();
              }
            }}
            className={cn("absolute inset-0", SURFACE.backdrop)}
            aria-hidden="true"
          />

          {/* Canonical Dialog Surface */}
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            initial={shouldReduceMotion ? false : MOTION_CONFIG.dialogSurface.initial}
            animate={MOTION_CONFIG.dialogSurface.animate}
            exit={shouldReduceMotion ? undefined : MOTION_CONFIG.dialogSurface.exit}
            transition={shouldReduceMotion ? { duration: 0 } : MOTION_CONFIG.dialogSurface.transition}
            role="dialog"
            aria-modal="true"
            aria-label={dialogAriaLabel}
            aria-labelledby={dialogAriaLabelledBy}
            className={cn(
              "relative w-full min-w-0 max-w-full max-h-[90vh] overflow-y-auto custom-scrollbar text-zinc-200 focus:outline-none",
              SURFACE.panel,
              BORDER.standard,
              RADIUS.panel,
              SHADOW.modal,
              SPACING.section,
              "border",
              sizeClasses[size],
              className
            )}
          >
            <DialogContext.Provider value={{ titleId: effectiveTitleId, registerTitle, unregisterTitle }}>
              {children}
            </DialogContext.Provider>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );

  if (typeof document === 'undefined') {
    return dialogContent;
  }

  return createPortal(dialogContent, document.body);
};

export interface DialogHeaderProps extends React.HTMLAttributes<HTMLDivElement> {
  eyebrow?: string;
  title?: string;
  description?: string;
  icon?: React.ReactNode;
  action?: React.ReactNode;
  isDanger?: boolean;
}

export const DialogHeader: React.FC<DialogHeaderProps> = ({
  eyebrow,
  title,
  description,
  icon,
  action,
  isDanger,
  children,
  className,
  id,
  ...props
}) => {
  const { titleId, registerTitle, unregisterTitle } = React.useContext(DialogContext);
  const headerId = id || titleId;

  React.useLayoutEffect(() => {
    if (title) {
      registerTitle(headerId);
      return () => unregisterTitle(headerId);
    }
  }, [title, headerId, registerTitle, unregisterTitle]);

  return (
    <div className={cn("flex items-start justify-between gap-4", className)} {...props}>
      <div className="flex items-start gap-3 min-w-0 flex-1">
        {icon && (
          <div
            className={cn(
              "p-2.5 flex-shrink-0 border",
              RADIUS.card,
              isDanger
                ? "bg-red-500/10 text-red-500 border-red-500/20"
                : "bg-orange-500/10 text-orange-500 border-orange-500/20"
            )}
          >
            {icon}
          </div>
        )}
        <div className="flex-1 space-y-1.5 min-w-0">
          {eyebrow && (
            <p className={TYPOGRAPHY.eyebrow}>
              {eyebrow}
            </p>
          )}
          {title && (
            <h2
              id={headerId}
              className={cn(
                "text-base font-sans font-semibold tracking-tight",
                isDanger ? "text-red-400" : "text-zinc-100"
              )}
            >
              {title}
            </h2>
          )}
          {description && (
            <div className="text-xs text-zinc-400 font-mono leading-relaxed uppercase tracking-wider whitespace-pre-wrap">
              {description}
            </div>
          )}
          {children}
        </div>
      </div>
      {action && (
        <div className="shrink-0 flex items-center">
          {action}
        </div>
      )}
    </div>
  );
};

export interface DialogBodyProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export const DialogBody: React.FC<DialogBodyProps> = ({
  children,
  className,
  ...props
}) => {
  return (
    <div className={cn("my-6 min-w-0", className)} {...props}>
      {children}
    </div>
  );
};

export interface DialogFooterProps extends React.HTMLAttributes<HTMLDivElement> {
  children: React.ReactNode;
}

export const DialogFooter: React.FC<DialogFooterProps> = ({
  children,
  className,
  ...props
}) => {
  return (
    <div
      className={cn(
        "mt-8 flex items-center justify-end gap-3",
        TYPOGRAPHY.dialogFooter,
        className
      )}
      {...props}
    >
      {children}
    </div>
  );
};
