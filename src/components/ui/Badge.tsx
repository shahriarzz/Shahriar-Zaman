import React from 'react';
import { cn } from '../../lib/utils';
import {
  SemanticColor,
  SEMANTIC_PALETTE,
  getAccentColor,
  RADIUS,
  TYPOGRAPHY,
  SURFACE,
  BORDER,
  SPACING,
  GAP,
  TRANSITION,
} from '../../styles/tokens';
import { renderIcon, IconProp } from './renderIcon';

export type BadgeTone = 'achievement' | 'success' | 'warning' | 'destructive' | 'info' | 'neutral';

export interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
  label: React.ReactNode;
  tone?: BadgeTone;
  color?: SemanticColor;
  colorOverride?: string;
  variant?: 'solid' | 'subtle' | 'outline';
  size?: 'sm' | 'md';
  dot?: boolean;
  icon?: IconProp;
  className?: string;
}

const TONE_PRESETS: Record<BadgeTone, { color: SemanticColor; variant: 'solid' | 'subtle' | 'outline' }> = {
  achievement: { color: 'orange', variant: 'subtle' },
  success: { color: 'emerald', variant: 'subtle' },
  warning: { color: 'amber', variant: 'subtle' },
  destructive: { color: 'red', variant: 'subtle' },
  info: { color: 'zinc', variant: 'subtle' },
  neutral: { color: 'zinc', variant: 'subtle' },
};

function parseHexRgb(hex?: string): [number, number, number] | null {
  if (!hex) return null;
  const cleaned = hex.replace('#', '');
  if (cleaned.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(cleaned)) return null;
  return [
    parseInt(cleaned.substring(0, 2), 16),
    parseInt(cleaned.substring(2, 4), 16),
    parseInt(cleaned.substring(4, 6), 16),
  ];
}

function getRelativeLuminance(r: number, g: number, b: number): number {
  const linear = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function getContrastTextColor(hex?: string): string {
  const rgb = parseHexRgb(hex);
  if (rgb) {
    const [r, g, b] = rgb;
    const luminance = getRelativeLuminance(r, g, b);
    const blackContrast = (luminance + 0.05) / 0.05;
    const whiteContrast = 1.05 / (luminance + 0.05);
    return blackContrast >= whiteContrast ? '#000000' : '#ffffff';
  }
  return '#ffffff';
}

function getAccessibleSubtleTextColor(hex: string, variant: 'subtle' | 'outline'): string {
  const rgb = parseHexRgb(hex);
  if (!rgb) return hex;
  const [r, g, b] = rgb;
  // Approximate dark subtle chip background (alpha 0x22 over elevated dark surface) vs transparent
  const bgRgb: [number, number, number] =
    variant === 'subtle'
      ? [
          Math.round(r * (0x22 / 255) + 20 * (1 - 0x22 / 255)),
          Math.round(g * (0x22 / 255) + 20 * (1 - 0x22 / 255)),
          Math.round(b * (0x22 / 255) + 27 * (1 - 0x22 / 255)),
        ]
      : [20, 20, 27];
  const bgLum = getRelativeLuminance(bgRgb[0], bgRgb[1], bgRgb[2]);
  const fgLum = getRelativeLuminance(r, g, b);
  const contrast = (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);
  if (contrast >= 4.6) {
    return hex;
  }
  // Lighten toward white until contrast >= 4.8:1
  for (let t = 0.15; t <= 1.0; t += 0.05) {
    const nr = Math.round(r + (255 - r) * t);
    const ng = Math.round(g + (255 - g) * t);
    const nb = Math.round(b + (255 - b) * t);
    const lum = getRelativeLuminance(nr, ng, nb);
    if ((lum + 0.05) / (bgLum + 0.05) >= 4.8) {
      return `#${[nr, ng, nb].map((c) => c.toString(16).padStart(2, '0')).join('')}`;
    }
  }
  return '#ffffff';
}

export const Badge: React.FC<BadgeProps> = ({
  label,
  tone,
  color,
  colorOverride,
  variant,
  size = 'sm',
  dot = true,
  icon,
  className,
  style: userStyle,
  ...restProps
}) => {
  const tonePreset = tone ? TONE_PRESETS[tone] : undefined;
  const effectiveColor = color || tonePreset?.color;
  const effectiveVariant = variant || tonePreset?.variant || 'subtle';

  const resolvedColor = colorOverride || getAccentColor(effectiveColor);
  const subtleAccessibleClasses: Record<string, string> = {
    zinc: SEMANTIC_PALETTE.zinc.textLight,
    indigo: SEMANTIC_PALETTE.indigo.textLight,
    red: SEMANTIC_PALETTE.red.textLight,
    hybrid: 'text-fuchsia-400',
  };
  const semanticTextLightClass =
    !colorOverride &&
    effectiveColor &&
    (effectiveVariant === 'subtle' || effectiveVariant === 'outline')
      ? subtleAccessibleClasses[effectiveColor]
      : undefined;

  let style: React.CSSProperties = {};

  if (resolvedColor) {
    if (effectiveVariant === 'subtle') {
      style = {
        backgroundColor: `${resolvedColor}22`,
        ...(semanticTextLightClass
          ? {}
          : { color: getAccessibleSubtleTextColor(resolvedColor, 'subtle') }),
        borderColor: `${resolvedColor}55`,
      };
    } else if (effectiveVariant === 'solid') {
      style = {
        backgroundColor: resolvedColor,
        color: getContrastTextColor(resolvedColor),
        borderColor: resolvedColor,
      };
    } else if (effectiveVariant === 'outline') {
      style = {
        backgroundColor: 'transparent',
        ...(semanticTextLightClass
          ? {}
          : { color: getAccessibleSubtleTextColor(resolvedColor, 'outline') }),
        borderColor: `${resolvedColor}66`,
      };
    }
  }

  // Mutually exclusive: If icon is present, do not render dot
  const hasDot = dot && !icon;

  return (
    <div
      className={cn(
        "inline-flex items-center border select-none shrink-0",
        TRANSITION.colors,
        RADIUS.badge,
        size === 'sm'
          ? cn(GAP.micro, SPACING.badgeSm, TYPOGRAPHY.badgeSm)
          : cn(GAP.xs, SPACING.badgeMd, TYPOGRAPHY.badgeMd),
        semanticTextLightClass,
        !resolvedColor && effectiveVariant === 'subtle' && cn(SURFACE.subtle, "text-zinc-300", BORDER.subtle),
        !resolvedColor && effectiveVariant === 'outline' && cn("bg-transparent text-zinc-400", BORDER.standard),
        className
      )}
      style={{ ...style, ...userStyle }}
      {...restProps}
    >
      {hasDot && (
        <span
          className="w-1.5 h-1.5 rounded-full shrink-0"
          style={{ backgroundColor: resolvedColor || 'currentColor' }}
        />
      )}
      {icon && (
        <span className="shrink-0 flex items-center">
          {renderIcon(icon, { size: size === 'sm' ? 12 : 14 })}
        </span>
      )}
      <span className="whitespace-nowrap">{label}</span>
    </div>
  );
};
