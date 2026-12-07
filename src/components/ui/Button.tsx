import React from 'react';
import { Loader2 } from 'lucide-react';
import { cn } from '../../lib/utils';
import { RADIUS, SemanticColor, getAccentColor, BORDER, SURFACE, TYPOGRAPHY, FOCUS, GAP, TRANSITION, CONTROL_HEIGHT, ICON_SIZE, INTERACTIVE } from '../../styles/tokens';
import { renderIcon, IconProp } from './renderIcon';
import { haptics } from '../../utils/haptics';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'outline' | 'destructive' | 'warning' | 'success';
export type ButtonSize = 'sm' | 'md' | 'lg' | 'icon';
export type HapticType = 'light' | 'medium' | 'selection' | 'success' | 'warning' | 'none';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  color?: SemanticColor;
  colorOverride?: string;
  icon?: IconProp;
  iconPosition?: 'left' | 'right';
  leftIcon?: IconProp;
  rightIcon?: IconProp;
  loading?: boolean;
  fullWidth?: boolean;
  haptic?: HapticType;
  children?: React.ReactNode;
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(({
  variant = 'secondary',
  size = 'md',
  color,
  colorOverride,
  icon,
  iconPosition = 'left',
  leftIcon,
  rightIcon,
  loading = false,
  fullWidth = false,
  haptic,
  disabled,
  className,
  children,
  onClick,
  style,
  ...props
}, ref) => {
  const resolvedColor = colorOverride || getAccentColor(color);
  const isDestructive = variant === 'destructive';

  const defaultHaptic = (): void => {
    if (haptic === 'none') return;
    if (haptic && haptic in haptics) {
      haptics[haptic as keyof typeof haptics]();
      return;
    }
    if (isDestructive) {
      haptics.warning();
    } else if (variant === 'primary' || variant === 'success') {
      haptics.medium();
    } else {
      haptics.light();
    }
  };

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>): void => {
    if (disabled || loading) {
      e.preventDefault();
      return;
    }
    defaultHaptic();
    onClick?.(e);
  };

  const variantClasses: Record<string, string> = {
    primary: 'bg-orange-500 hover:bg-orange-400 text-black font-bold border-transparent',
    secondary: cn(SURFACE.default, BORDER.standard, 'border hover:bg-zinc-800 text-zinc-200 font-bold'),
    outline: cn(BORDER.interactive, 'border hover:bg-zinc-800/60 text-zinc-300 font-bold bg-transparent'),
    ghost: 'hover:bg-zinc-800/60 text-zinc-400 hover:text-white font-bold border-transparent bg-transparent',
    destructive: 'bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 font-bold',
    warning: 'bg-amber-500 hover:bg-amber-400 text-black font-bold border-transparent',
    success: 'bg-emerald-500 hover:bg-emerald-400 text-black font-bold border-transparent',
  };

  const sizeClasses: Record<ButtonSize, string> = {
    sm: cn(CONTROL_HEIGHT.sm, 'px-3', GAP.xs, TYPOGRAPHY.buttonSm),
    md: cn(CONTROL_HEIGHT.md, 'px-5 gap-2', TYPOGRAPHY.button),
    lg: cn(CONTROL_HEIGHT.lg, 'px-8', GAP.sm, TYPOGRAPHY.button),
    icon: cn(CONTROL_HEIGHT.touchTarget, 'p-2.5 justify-center'),
  };

  const iconSizes: Record<ButtonSize, number> = {
    sm: ICON_SIZE.sm,
    md: ICON_SIZE.md,
    lg: ICON_SIZE.lg,
    icon: ICON_SIZE.md,
  };

  const effectiveLeftIcon = leftIcon || (iconPosition === 'left' ? icon : undefined);
  const effectiveRightIcon = rightIcon || (iconPosition === 'right' ? icon : undefined);

  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={handleClick}
      style={{
        ...(resolvedColor && (variant === 'primary' || colorOverride) ? { backgroundColor: resolvedColor } : {}),
        ...style
      }}
      className={cn(
        "relative inline-flex items-center justify-center select-none cursor-pointer",
        TRANSITION.button,
        FOCUS.visible,
        RADIUS.button,
        variantClasses[variant] || variantClasses.secondary,
        sizeClasses[size],
        fullWidth && "w-full",
        (disabled || loading) && INTERACTIVE.disabled,
        !disabled && !loading && INTERACTIVE.active,
        className
      )}
      {...props}
    >
      {size === 'icon' ? (
        <>
          {loading ? (
            <Loader2 className="motion-safe:animate-spin shrink-0" size={iconSizes[size]} aria-hidden="true" />
          ) : (
            (effectiveLeftIcon || effectiveRightIcon) && (
              <span className="shrink-0 flex items-center">
                {renderIcon((effectiveLeftIcon || effectiveRightIcon)!, { size: iconSizes[size] })}
              </span>
            )
          )}
          {children && (
            <span className="sr-only">
              {children}
            </span>
          )}
        </>
      ) : (
        <>
          <span
            className={cn(
              "inline-flex items-center justify-center min-w-0",
              size === 'sm' ? GAP.xs : size === 'lg' ? GAP.sm : 'gap-2',
              loading && "invisible"
            )}
          >
            {effectiveLeftIcon && (
              <span className="shrink-0 flex items-center">
                {renderIcon(effectiveLeftIcon, { size: iconSizes[size] })}
              </span>
            )}
            {children && (
              <span>
                {children}
              </span>
            )}
            {effectiveRightIcon && (
              <span className="shrink-0 flex items-center">
                {renderIcon(effectiveRightIcon, { size: iconSizes[size] })}
              </span>
            )}
          </span>
          {loading && (
            <span className="absolute inset-0 flex items-center justify-center" aria-hidden="true">
              <Loader2 className="motion-safe:animate-spin shrink-0" size={iconSizes[size]} />
            </span>
          )}
        </>
      )}
    </button>
  );
});

Button.displayName = 'Button';
