import React from 'react';
import { Card, CardProps } from './Card';
import { SectionHeader, SectionHeaderProps, SectionSize, HeadingLevel } from './SectionHeader';
import { SemanticColor, SpacingIntent } from '../../styles/tokens';
import { cn } from '../../lib/utils';

export interface SectionProps extends Omit<CardProps, 'size' | 'title'> {
  eyebrow?: string;
  eyebrowColor?: SemanticColor | null;
  colorOverride?: string;
  title?: string;
  description?: string;
  action?: React.ReactNode;
  size?: SectionSize;
  headingLevel?: HeadingLevel;
  headerProps?: Partial<SectionHeaderProps>;
  headerClassName?: string;
  padding?: SpacingIntent;
  children: React.ReactNode;
}

export const Section: React.FC<SectionProps> = ({
  eyebrow,
  eyebrowColor,
  colorOverride,
  title,
  description,
  action,
  size = 'section',
  headingLevel,
  headerProps,
  headerClassName,
  variant = 'standard',
  padding = 'section',
  className,
  children,
  ...cardProps
}) => {
  const headerBottomMargin =
    padding === 'compact'
      ? 'mb-3'
      : padding === 'standard'
        ? 'mb-4'
        : 'mb-6';

  const combinedHeaderProps: SectionHeaderProps = {
    eyebrow,
    eyebrowColor,
    colorOverride: colorOverride || cardProps.colorOverride,
    title,
    description,
    action,
    size,
    headingLevel,
    ...headerProps,
    className: cn(headerBottomMargin, padding === 'none' && "px-6 pt-6", headerClassName, headerProps?.className),
  };

  const hasHeader = Boolean(
    combinedHeaderProps.title ||
    combinedHeaderProps.eyebrow ||
    combinedHeaderProps.action ||
    combinedHeaderProps.description
  );

  return (
    <Card
      variant={variant}
      padding={padding}
      colorOverride={colorOverride}
      className={className}
      {...cardProps}
    >
      {hasHeader && <SectionHeader {...combinedHeaderProps} />}
      {children}
    </Card>
  );
};

