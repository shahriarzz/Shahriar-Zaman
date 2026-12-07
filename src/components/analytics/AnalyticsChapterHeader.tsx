import React from 'react';
import { cn } from '../../lib/utils';
import { BORDER, TYPOGRAPHY } from '../ui';

export interface AnalyticsChapterHeaderProps {
  title: string;
  id?: string;
  dataAnalyticsSection?: string;
  className?: string;
}

export const AnalyticsChapterHeader: React.FC<AnalyticsChapterHeaderProps> = ({
  title,
  id,
  dataAnalyticsSection,
  className
}) => {
  return (
    <div
      id={id}
      data-analytics-section={dataAnalyticsSection}
      className={cn('pt-2 border-t', BORDER.subtle, className)}
    >
      <p className={cn(TYPOGRAPHY.eyebrow, 'text-zinc-400')}>{title}</p>
    </div>
  );
};
