import React from 'react';
import { Check } from 'lucide-react';
import { cn } from '../../lib/utils';
import { BORDER, CONTROL_HEIGHT, RADIUS, SURFACE, TRANSITION } from '../../styles/tokens';

export interface CheckboxProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | 'size'> {
  label?: React.ReactNode;
  containerClassName?: string;
}

export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ id, label, disabled, className, containerClassName, ...props }, ref) => {
    const generatedId = React.useId();
    const resolvedId = id || (label ? `checkbox-${generatedId.replace(/:/g, '')}` : undefined);

    const box = (
      <span
        className={cn(
          'relative inline-flex items-center justify-center shrink-0',
          label ? 'w-5 h-5' : CONTROL_HEIGHT.touchTarget,
          className
        )}
      >
        <input
          ref={ref}
          id={resolvedId}
          type="checkbox"
          disabled={disabled}
          className="peer absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed m-0 z-10"
          {...props}
        />
        <span
          aria-hidden="true"
          className={cn(
            'w-5 h-5 border flex items-center justify-center pointer-events-none',
            SURFACE.recessed,
            BORDER.strong,
            RADIUS.badge,
            TRANSITION.colors,
            'peer-hover:border-zinc-500',
            'peer-checked:bg-orange-500 peer-checked:border-orange-500',
            'peer-focus-visible:ring-2 peer-focus-visible:ring-orange-500 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-zinc-950',
            'peer-disabled:opacity-40'
          )}
        />
        <Check
          size={13}
          strokeWidth={3}
          aria-hidden="true"
          className={cn(
            'pointer-events-none absolute text-black opacity-0 peer-checked:opacity-100',
            TRANSITION.opacity
          )}
        />
      </span>
    );

    if (!label) {
      return box;
    }

    return (
      <label
        htmlFor={resolvedId}
        className={cn(
          'inline-flex items-center gap-3 text-xs select-none',
          CONTROL_HEIGHT.touchTarget,
          disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer',
          containerClassName
        )}
      >
        {box}
        <span>{label}</span>
      </label>
    );
  }
);

Checkbox.displayName = 'Checkbox';
