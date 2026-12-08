import React from 'react';
import { cn } from '../../lib/utils';
import { RADIUS, TYPOGRAPHY, BORDER, SURFACE, FOCUS, TRANSITION, CONTROL_HEIGHT } from '../../styles/tokens';
import { renderIcon, IconProp } from './renderIcon';

export interface InputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label?: string;
  helperText?: string;
  error?: string | boolean;
  success?: string | boolean;
  unit?: string;
  suffix?: React.ReactNode;
  icon?: IconProp;
  leftIcon?: IconProp;
  rightIcon?: IconProp;
  variant?: 'standard' | 'filled' | 'flush';
  size?: 'sm' | 'md' | 'lg';
  fullWidth?: boolean;
}

export const Input = React.forwardRef<HTMLInputElement, InputProps>(({
  label,
  helperText,
  error,
  success,
  unit,
  suffix,
  icon,
  leftIcon,
  rightIcon,
  variant = 'standard',
  size = 'md',
  fullWidth = true,
  className,
  id,
  disabled,
  'aria-describedby': callerDescribedBy,
  ...props
}, ref) => {
  const generatedId = React.useId();
  const baseId = id || `input-${generatedId.replace(/:/g, '')}`;
  const inputId = id || (label ? generatedId : undefined);
  const errorId = `${baseId}-error`;
  const helperId = `${baseId}-helper`;
  const successId = `${baseId}-success`;
  const effectiveLeftIcon = leftIcon || icon;
  const effectiveUnit = unit || suffix;

  const isError = Boolean(error);
  const isSuccess = Boolean(success) && !isError;
  const hasErrorText = typeof error === 'string' && error.length > 0;
  const hasSuccessText = isSuccess && typeof success === 'string' && success.length > 0;
  const hasHelperText = Boolean(helperText) && !isError && !isSuccess;

  const describedByTokens = [
    ...(callerDescribedBy ? callerDescribedBy.split(/\s+/).filter(Boolean) : []),
    ...(hasErrorText ? [errorId] : []),
    ...(hasHelperText ? [helperId] : []),
    ...(hasSuccessText ? [successId] : []),
  ];
  const describedBy =
    describedByTokens.length > 0 ? Array.from(new Set(describedByTokens)).join(' ') : undefined;

  const sizeClasses: Record<'sm' | 'md' | 'lg', { input: string; icon: number; text: string }> = {
    sm: { input: cn(CONTROL_HEIGHT.sm, 'px-2.5 text-xs'), icon: 13, text: 'text-xs' },
    md: { input: cn(CONTROL_HEIGHT.md, 'px-3 text-sm'), icon: 14, text: 'text-sm' },
    lg: { input: cn(CONTROL_HEIGHT.lg, 'px-4 text-base'), icon: 16, text: 'text-base' },
  };

  const currentSize = sizeClasses[size] || sizeClasses.md;

  return (
    <div className={cn("flex flex-col gap-1.5", fullWidth && "w-full")}>
      {label && (
        <label
          htmlFor={inputId}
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

      <div className="relative flex items-center w-full">
        {effectiveLeftIcon && (
          <span className="absolute left-3 text-zinc-500 flex items-center pointer-events-none z-10">
            {renderIcon(effectiveLeftIcon, { size: currentSize.icon })}
          </span>
        )}

        <input
          ref={ref}
          id={inputId}
          disabled={disabled}
          aria-invalid={isError || undefined}
          aria-describedby={describedBy}
          className={cn(
            "w-full font-mono text-white placeholder-zinc-400 outline-none",
            TRANSITION.colors,
            RADIUS.button,
            currentSize.input,
            effectiveLeftIcon ? "pl-9" : "",
            effectiveUnit || rightIcon ? "pr-12" : "",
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
            isSuccess && "border-emerald-500/70 focus:border-emerald-500 focus:ring-emerald-500/40 text-emerald-200",
            disabled && cn("opacity-40 cursor-not-allowed", SURFACE.subtle),
            className
          )}
          {...props}
        />

        {effectiveUnit && (
          <div className={cn("absolute right-3 flex items-center pointer-events-none select-none", TYPOGRAPHY.unit)}>
            {effectiveUnit}
          </div>
        )}

        {!effectiveUnit && rightIcon && (
          <span className="absolute right-3 text-zinc-500 flex items-center pointer-events-none z-10">
            {renderIcon(rightIcon, { size: currentSize.icon })}
          </span>
        )}
      </div>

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
      {hasSuccessText && (
        <p id={successId} className={TYPOGRAPHY.successText}>
          {success}
        </p>
      )}
    </div>
  );
});

Input.displayName = 'Input';
