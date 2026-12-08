import React from 'react';
import { cn } from '../../lib/utils';
import { RADIUS, TYPOGRAPHY, BORDER, SURFACE, SPACING, GAP, STACK_SPACING, CONTROL_HEIGHT } from '../../styles/tokens';
import { renderIcon, IconProp } from './renderIcon';
import { Button } from './Button';

export interface EmptyStateProps {
  icon?: IconProp;
  title: string;
  description?: string;
  action?: { label: string; onClick: () => void };
  size?: 'compact' | 'default' | 'hero';
  className?: string;
}

export const EmptyState: React.FC<EmptyStateProps> = ({
  icon,
  title,
  description,
  action,
  size = 'default',
  className
}) => {
  if (size === 'compact') {
    return (
      <div
        className={cn(
          "flex items-center justify-center text-center text-zinc-400 border border-dashed",
          SPACING.compact,
          GAP.xs,
          BORDER.standard,
          TYPOGRAPHY.metadata,
          RADIUS.card,
          className
        )}
      >
        {icon && <span className="shrink-0 text-zinc-400 flex items-center">{renderIcon(icon, { size: 14 })}</span>}
        <span className="text-zinc-300">{title}</span>
        {description && <span className="text-zinc-400">· {description}</span>}
      </div>
    );
  }

  if (size === 'hero') {
    return (
      <div
        className={cn(
          "border border-dashed flex flex-col items-center justify-center text-center",
          SPACING.hero,
          STACK_SPACING.sm,
          SURFACE.subtle,
          BORDER.subtle,
          RADIUS.panel,
          className
        )}
      >
        {icon && (
          <div className={cn("p-4 text-zinc-500 mb-1 flex items-center justify-center", SURFACE.subtle, RADIUS.card)}>
            {renderIcon(icon, { size: 36 })}
          </div>
        )}
        <p className={TYPOGRAPHY.emptyTitle}>
          {title}
        </p>
        {description && (
          <p className={cn(TYPOGRAPHY.bodySecondary, "max-w-[280px] leading-relaxed")}>
            {description}
          </p>
        )}
        {action && (
          <Button
            size="md"
            variant="secondary"
            onClick={action.onClick}
            className={cn("mt-3", CONTROL_HEIGHT.touchTarget, "sm:min-h-[40px] sm:h-10 sm:min-w-0")}
          >
            {action.label}
          </Button>
        )}
      </div>
    );
  }

  // Default size
  return (
    <div
      className={cn(
        "border border-dashed flex flex-col items-center justify-center text-center",
        SPACING.section,
        STACK_SPACING.xs,
        SURFACE.subtle,
        BORDER.standard,
        RADIUS.card,
        className
      )}
    >
      {icon && (
        <div className="text-zinc-500 mb-1 flex items-center justify-center">
          {renderIcon(icon, { size: 24 })}
        </div>
      )}
      <p className={TYPOGRAPHY.emptyTitle}>
        {title}
      </p>
      {description && (
        <p className={cn(TYPOGRAPHY.bodySecondary, "max-w-[280px] leading-relaxed")}>
          {description}
        </p>
      )}
      {action && (
        <Button
          size="sm"
          variant="secondary"
          onClick={action.onClick}
          className={cn("mt-2", CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:h-8 sm:min-w-0")}
        >
          {action.label}
        </Button>
      )}
    </div>
  );
};

