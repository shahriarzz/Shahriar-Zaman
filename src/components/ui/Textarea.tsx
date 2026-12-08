import React from 'react';
import { cn } from '../../lib/utils';
import { RADIUS, TYPOGRAPHY, BORDER, SURFACE, FOCUS, TRANSITION } from '../../styles/tokens';

export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: string;
  helperText?: string;
  error?: string | boolean;
  variant?: 'standard' | 'filled' | 'flush';
  fullWidth?: boolean;
}

export const Textarea = React.forwardRef<HTMLTextAreaElement, TextareaProps>(({
  label,
  helperText,
  error,
  variant = 'standard',
  fullWidth = true,
  className,
  id,
  disabled,
  'aria-describedby': callerDescribedBy,
  ...props
}, ref) => {
  const generatedId = React.useId();
  const baseId = id || `textarea-${generatedId.replace(/:/g, '')}`;
  const textareaId = id || (label ? generatedId : undefined);
  const errorId = `${baseId}-error`;
  const helperId = `${baseId}-helper`;
  const isError = Boolean(error);
  const hasErrorText = typeof error === 'string' && error.length > 0;
  const hasHelperText = Boolean(helperText) && !isError;

  const describedByTokens = [
    ...(callerDescribedBy ? callerDescribedBy.split(/\s+/).filter(Boolean) : []),
    ...(hasErrorText ? [errorId] : []),
    ...(hasHelperText ? [helperId] : []),
  ];
  const describedBy =
    describedByTokens.length > 0 ? Array.from(new Set(describedByTokens)).join(' ') : undefined;

  return (
    <div className={cn("flex flex-col gap-1.5", fullWidth && "w-full")}>
      {label && (
        <label
          htmlFor={textareaId}
          className={cn(TYPOGRAPHY.label, "select-none flex items-center justify-between")}
        >
          <span>{label}</span>
          {hasErrorText && (
            <span id={errorId} role="alert" className={cn(TYPOGRAPHY.errorText, "normal-case font-normal")}>
              {error}
            </span>
          )}
        </label>
      )}

      <textarea
        ref={ref}
        id={textareaId}
        disabled={disabled}
        aria-invalid={isError || undefined}
        aria-describedby={describedBy}
        className={cn(
          "w-full font-mono text-xs text-zinc-200 placeholder-zinc-400 outline-none p-3 resize-none",
          TRANSITION.colors,
          RADIUS.button,
          variant === 'standard' && cn(
            SURFACE.recessed,
            BORDER.standard,
            "border",
            FOCUS.ring
          ),
          variant === 'filled' && cn(
            SURFACE.subtle,
            "border border-transparent",
            BORDER.hover,
            FOCUS.ring
          ),
          variant === 'flush' && cn("bg-transparent border-b rounded-none", BORDER.standard, FOCUS.ring),
          isError && "border-red-500/70 focus:border-red-500 focus:ring-red-500/40 text-red-200",
          disabled && cn("opacity-40 cursor-not-allowed", SURFACE.subtle),
          className
        )}
        {...props}
      />

      {hasHelperText && (
        <p id={helperId} className={TYPOGRAPHY.helperText}>
          {helperText}
        </p>
      )}
      {hasErrorText && !label && (
        <p id={errorId} role="alert" className={TYPOGRAPHY.errorText}>
          {error}
        </p>
      )}
    </div>
  );
});

Textarea.displayName = 'Textarea';
