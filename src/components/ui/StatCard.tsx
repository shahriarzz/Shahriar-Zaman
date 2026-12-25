import React, { useContext, useEffect, useId, useMemo, useRef, useState } from 'react';
import { MotionConfigContext, animate, useMotionValue, useReducedMotion } from 'motion/react';
import { Info, ArrowUpRight } from 'lucide-react';
import { Card, CardProps } from './Card';
import { Badge } from './Badge';
import { Button } from './Button';
import { Dialog, DialogHeader, DialogBody, DialogFooter } from './Dialog';
import { cn, prefersReducedMotion } from '../../lib/utils';
import {
  SemanticColor,
  SEMANTIC_COLORS,
  getAccentColor,
  TYPOGRAPHY,
  TRANSITION,
  DURATION,
  BORDER,
  RADIUS,
  SURFACE,
  CONTROL_HEIGHT
} from '../../styles/tokens';
import { renderIcon, IconProp } from './renderIcon';

export interface StatCardInfo {
  title: string;
  measures: string;
  calculation: string;
  period: string;
  excludes: string;
  limitations?: string;
  details?: React.ReactNode;
}

export interface StatCardDetailAction {
  label: string;
  onClick: () => void;
  actionText?: string;
}

export interface StatCardProps {
  label: string;
  value: string | number | null | undefined;
  unit?: string;
  formatValue?: (val: number) => string;
  animateValue?: boolean;
  disableAnimation?: boolean;
  /** Optional override for count-up duration in ms (defaults to DURATION.countUp / 420ms). */
  animationDuration?: number;
  icon?: IconProp;
  accent?: SemanticColor;
  colorOverride?: string;
  accentVariant?: CardProps['accentVariant'];
  sublabel?: string;
  trend?: React.ReactNode;
  trendDirection?: 'positive' | 'negative' | 'neutral';
  isUnavailable?: boolean;
  unavailableLabel?: string;
  statusIndicator?: {
    label: string;
    color?: SemanticColor;
  };
  info?: StatCardInfo;
  detailAction?: StatCardDetailAction;
  size?: 'standard' | 'hero';
  className?: string;
}

const STAT_NUMBER_VARIANTS = {
  standard: TYPOGRAPHY.statValue,
  hero: TYPOGRAPHY.statValueHero,
} as const;

interface ParsedStatValue {
  isNumeric: boolean;
  target: number;
  prefix: string;
  suffix: string;
  decimals: number;
  hasCommas: boolean;
  formatFn?: (val: number) => string;
}

function parseStatValue(
  value: string | number | null | undefined,
  formatValue?: (val: number) => string
): ParsedStatValue {
  if (value === null || value === undefined) {
    return { isNumeric: false, target: 0, prefix: '', suffix: '', decimals: 0, hasCommas: false };
  }

  if (typeof value === 'number') {
    if (isNaN(value) || !isFinite(value)) {
      return { isNumeric: false, target: 0, prefix: '', suffix: '', decimals: 0, hasCommas: false };
    }
    const valStr = value.toString();
    const decimals = valStr.includes('.') ? (valStr.split('.')[1] || '').length : 0;
    return {
      isNumeric: true,
      target: value,
      prefix: '',
      suffix: '',
      decimals,
      hasCommas: false,
      formatFn: formatValue,
    };
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '—' || trimmed === '-' || !trimmed) {
      return { isNumeric: false, target: 0, prefix: '', suffix: '', decimals: 0, hasCommas: false };
    }

    // Match numbers, decimals, +/- signs, commas, and optional suffix (k, M, etc.)
    const match = trimmed.match(/^([+-]?)([\d,]+(?:\.\d+)?)\s*([kKmMbB]?)$/);
    if (!match) {
      return { isNumeric: false, target: 0, prefix: '', suffix: '', decimals: 0, hasCommas: false };
    }

    const sign = match[1] || '';
    const prefix = sign === '+' ? '+' : '';
    const numStr = match[2];
    const suffix = match[3] || '';
    const cleaned = numStr.replace(/,/g, '');
    const rawTarget = parseFloat(cleaned);

    if (isNaN(rawTarget) || !isFinite(rawTarget)) {
      return { isNumeric: false, target: 0, prefix: '', suffix: '', decimals: 0, hasCommas: false };
    }

    const target = sign === '-' ? -rawTarget : rawTarget;
    const hasDecimals = numStr.includes('.');
    const decimals = hasDecimals ? (numStr.split('.')[1] || '').length : 0;
    const hasCommas = numStr.includes(',');

    return {
      isNumeric: true,
      target,
      prefix,
      suffix,
      decimals,
      hasCommas,
      formatFn: formatValue,
    };
  }

  return { isNumeric: false, target: 0, prefix: '', suffix: '', decimals: 0, hasCommas: false };
}

function normalizeFormattedZero(formatted: string): string {
  const match = formatted.match(/^([+-])([\d,]+(?:\.\d+)?)(.*)$/);
  if (match && parseFloat(match[2].replace(/,/g, '')) === 0) {
    return `${match[2]}${match[3]}`;
  }
  return formatted;
}

function formatAnimatedValue(
  current: number,
  parsed: ParsedStatValue,
  isIntermediate = false
): string {
  const safeCurrent = Object.is(current, -0) ? 0 : current;
  if (parsed.formatFn) {
    const formatted = parsed.formatFn(safeCurrent);
    return isIntermediate ? normalizeFormattedZero(formatted) : formatted;
  }

  let formattedNum = '';
  if (parsed.decimals > 0) {
    formattedNum = safeCurrent.toFixed(parsed.decimals);
  } else {
    formattedNum = Math.round(safeCurrent).toString();
  }

  if (formattedNum.startsWith('-') && parseFloat(formattedNum) === 0) {
    formattedNum = formattedNum.slice(1);
  }

  if (parsed.hasCommas) {
    const parts = formattedNum.split('.');
    const intPart = parseInt(parts[0], 10);
    parts[0] = isNaN(intPart) ? parts[0] : intPart.toLocaleString('en-US');
    formattedNum = parts.join('.');
  }

  return `${parsed.prefix}${formattedNum}${parsed.suffix}`;
}

export const StatCard: React.FC<StatCardProps> = ({
  label,
  value,
  unit,
  formatValue,
  animateValue = false,
  disableAnimation = false,
  animationDuration = DURATION.countUp,
  icon,
  accent = 'zinc',
  colorOverride,
  accentVariant,
  sublabel,
  trend,
  trendDirection,
  isUnavailable = false,
  unavailableLabel,
  statusIndicator,
  info,
  detailAction,
  size = 'standard',
  className
}) => {
  const [isInfoOpen, setIsInfoOpen] = useState(false);
  const valueGroupId = useId();
  const detailHintId = useId();

  const effectiveUnavailable =
    isUnavailable ||
    value === '—' ||
    value === '-' ||
    value === null ||
    value === undefined ||
    value === '';
  const effectiveAccent = effectiveUnavailable ? 'zinc' : accent;
  const effectiveColorOverride = effectiveUnavailable ? undefined : colorOverride;
  const accentHex = effectiveColorOverride || (effectiveUnavailable ? SEMANTIC_COLORS.zinc : (getAccentColor(effectiveAccent as SemanticColor) || SEMANTIC_COLORS.zinc));

  const parsed = useMemo(() => parseStatValue(value, formatValue), [value, formatValue]);

  const motionConfig = useContext(MotionConfigContext);
  const motionReduced = useReducedMotion();
  const shouldReduceMotion = motionConfig?.reducedMotion === 'always' || (motionReduced ?? prefersReducedMotion());
  const shouldAnimate = Boolean(animateValue) && !disableAnimation && !shouldReduceMotion && !effectiveUnavailable;
  const isEligibleForCountUp = shouldAnimate && parsed.isNumeric && parsed.target !== 0;

  const displayString = useMemo(() => {
    if (effectiveUnavailable) return '—';
    if (!parsed.isNumeric) return String(value ?? '—');
    return formatAnimatedValue(parsed.target, parsed);
  }, [effectiveUnavailable, parsed, value]);

  const parsedRef = useRef(parsed);
  parsedRef.current = parsed;
  const displayStringRef = useRef(displayString);
  displayStringRef.current = displayString;
  const countUpSpanRef = useRef<HTMLSpanElement | null>(null);
  const countMotionValue = useMotionValue(0);
  const activeControlsRef = useRef<{ stop: () => void } | null>(null);
  const hasStartedCountUpRef = useRef(false);
  const hasCompletedInitialRef = useRef(false);
  const hasSupersededInitialRef = useRef(false);
  const initialTargetRef = useRef<number | null>(null);

  const canRunInitialCountUp =
    isEligibleForCountUp &&
    !hasSupersededInitialRef.current &&
    (!hasStartedCountUpRef.current || initialTargetRef.current === parsed.target);

  const prevTargetRef = useRef<string | number | null | undefined>(null);
  const isFirstMountRef = useRef(true);
  const [isValueChanging, setIsValueChanging] = useState(false);

  useEffect(() => {
    if (isFirstMountRef.current) {
      isFirstMountRef.current = false;
      prevTargetRef.current = value;
      return;
    }
    if (!shouldAnimate) {
      prevTargetRef.current = value;
      setIsValueChanging(false);
      return;
    }
    if (prevTargetRef.current !== value) {
      prevTargetRef.current = value;
      // Do not run the 160ms settle concurrently with the initial 420ms count-up.
      if (canRunInitialCountUp && !hasCompletedInitialRef.current) {
        setIsValueChanging(false);
        return;
      }
      setIsValueChanging(true);
      const timer = setTimeout(() => setIsValueChanging(false), DURATION.standard);
      return () => clearTimeout(timer);
    }
  }, [value, shouldAnimate, canRunInitialCountUp]);

  useEffect(() => {
    const el = countUpSpanRef.current;

    if (!canRunInitialCountUp || !el) {
      if (activeControlsRef.current) {
        activeControlsRef.current.stop();
        activeControlsRef.current = null;
      }
      if (hasStartedCountUpRef.current && (!isEligibleForCountUp || initialTargetRef.current !== parsed.target)) {
        hasSupersededInitialRef.current = true;
      }
      countMotionValue.set(parsedRef.current.isNumeric ? parsedRef.current.target : 0);
      return;
    }

    if (hasCompletedInitialRef.current) {
      el.textContent = displayStringRef.current;
      countMotionValue.set(parsed.target);
      return;
    }

    if (activeControlsRef.current) {
      activeControlsRef.current.stop();
      activeControlsRef.current = null;
    }

    hasStartedCountUpRef.current = true;
    initialTargetRef.current = parsed.target;
    countMotionValue.set(0);

    let cancelled = false;
    el.textContent = formatAnimatedValue(0, parsedRef.current, true);
    const controls = animate(countMotionValue, parsed.target, {
      duration: Math.max(0, animationDuration) / 1000,
      ease: 'easeOut',
      onUpdate: (latest) => {
        if (!cancelled && countUpSpanRef.current) {
          countUpSpanRef.current.textContent = formatAnimatedValue(latest, parsedRef.current, true);
        }
      },
      onComplete: () => {
        if (cancelled) return;
        hasCompletedInitialRef.current = true;
        if (activeControlsRef.current === controls) {
          activeControlsRef.current = null;
        }
        if (countUpSpanRef.current) {
          countUpSpanRef.current.textContent = displayStringRef.current;
        }
      },
    });
    activeControlsRef.current = controls;

    return () => {
      cancelled = true;
      controls.stop();
      if (activeControlsRef.current === controls) {
        activeControlsRef.current = null;
      }
    };
  }, [canRunInitialCountUp, isEligibleForCountUp, parsed.isNumeric, parsed.target, effectiveUnavailable, animationDuration, countMotionValue]);

  const trendColorClass = trendDirection === 'positive'
    ? 'text-emerald-400'
    : trendDirection === 'negative'
      ? 'text-red-400'
      : trendDirection === 'neutral'
        ? 'text-zinc-400'
        : '';

  // Determine what to show in the meta slot (suppressed when unavailable to avoid misleading trend/status)
  const metaBadge = !effectiveUnavailable ? (statusIndicator ? (
    <Badge
      label={statusIndicator.label}
      color={statusIndicator.color || 'zinc'}
      size="sm"
      dot={false}
      className="shrink-0 max-w-full"
    />
  ) : trend ? (
    <div className={cn("shrink-0 max-w-full font-mono text-xs tabular-nums", trendColorClass)}>
      {trend}
    </div>
  ) : null) : null;

  const effectiveSublabel = effectiveUnavailable
    ? (sublabel || unavailableLabel || 'Building baseline')
    : sublabel;

  const valueContent = (
    <>
      <span
        data-stat-transition={shouldAnimate ? 'opacity' : undefined}
        className={cn(
          STAT_NUMBER_VARIANTS[size],
          "inline-block min-w-0 max-w-full break-words whitespace-normal",
          TRANSITION.statReveal,
          shouldAnimate && "animate-stat-reveal",
          isValueChanging && shouldAnimate && "opacity-50 translate-y-0.5",
          effectiveUnavailable && "text-zinc-500 font-mono tracking-normal"
        )}
      >
        {canRunInitialCountUp ? (
          <>
            <span className="sr-only">{displayString}</span>
            <span ref={countUpSpanRef} data-stat-countup="true" aria-hidden="true">
              {hasStartedCountUpRef.current || hasCompletedInitialRef.current
                ? displayString
                : formatAnimatedValue(0, parsed, true)}
            </span>
          </>
        ) : (
          displayString
        )}
      </span>
      {unit && !effectiveUnavailable && (
        <>
          {' '}
          <span className={cn(TYPOGRAPHY.unit, "shrink-0")}>
            {unit}
          </span>
        </>
      )}
    </>
  );

  return (
    <Card
      variant="standard"
      accent={effectiveUnavailable ? 'zinc' : accent}
      colorOverride={effectiveUnavailable ? undefined : colorOverride}
      accentVariant={accentVariant}
      padding={size === 'hero' ? 'section' : 'standard'}
      className={cn(
        "flex h-full w-full min-w-0 max-w-full flex-col justify-between",
        className
      )}
    >
      <div className="min-w-0 max-w-full flex flex-col">
        {/* Header: Icon + Label (deterministic vertical center & consistent height) */}
        <div className="flex min-w-0 max-w-full items-center justify-between gap-1.5 mb-2 min-h-[36px]">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {icon && (
              <span
                className="shrink-0 flex items-center"
                style={{
                  color: effectiveUnavailable ? SEMANTIC_COLORS.zinc : accentHex
                }}
              >
                {renderIcon(icon, {
                  size: 16,
                  style: {
                    color: effectiveUnavailable ? SEMANTIC_COLORS.zinc : accentHex
                  }
                })}
              </span>
            )}

            <span className={cn(TYPOGRAPHY.label, "min-w-0 max-w-full break-words whitespace-normal leading-tight")}>
              {label}
            </span>
          </div>

          {info && (
            <button
              type="button"
              onClick={() => setIsInfoOpen(true)}
              aria-label={`Explain ${label}`}
              aria-haspopup="dialog"
              aria-expanded={isInfoOpen}
              className={cn(
                "relative z-10 shrink-0 w-7 h-7 flex items-center justify-center text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500",
                "after:content-[''] after:absolute after:-inset-2",
                RADIUS.badge,
                TRANSITION.colors
              )}
            >
              <Info size={14} aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Primary Value + Unit (anchored baseline alignment; optional sibling Analytics drill-down trigger) */}
        {detailAction ? (
          <>
            <button
              type="button"
              onClick={detailAction.onClick}
              aria-labelledby={`${valueGroupId} ${detailHintId}`}
              className={cn(
                "group/kpi relative flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5 gap-y-0.5 mt-1 text-left cursor-pointer",
                "hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500",
                "after:content-[''] after:absolute after:-inset-y-2 after:-inset-x-1",
                RADIUS.button
              )}
            >
              <span
                id={valueGroupId}
                className="inline-flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5 gap-y-0.5"
              >
                {valueContent}
              </span>
            </button>
            <span id={detailHintId} className="sr-only">
              , {detailAction.label}
            </span>
          </>
        ) : (
          <div className="flex min-w-0 max-w-full flex-wrap items-baseline gap-x-1.5 gap-y-0.5 mt-1">
            {valueContent}
          </div>
        )}
      </div>

      {/* Simplified Footer: sublabel on left, status/trend on right, anchored to bottom */}
      {(effectiveSublabel || metaBadge) && (
        <div className="mt-auto pt-2.5 min-w-0 max-w-full min-h-[32px] flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          {effectiveSublabel ? (
            <p className={cn(TYPOGRAPHY.metadata, "min-w-0 max-w-full flex-1 basis-[110px] break-words whitespace-normal leading-tight tabular-nums")}>
              {effectiveSublabel}
            </p>
          ) : (
            <span />
          )}

          {metaBadge}
        </div>
      )}

      {info && (
        <Dialog
          isOpen={isInfoOpen}
          onClose={() => setIsInfoOpen(false)}
          size="sm"
        >
          <DialogHeader
            eyebrow="Metric Definition"
            title={info.title}
          />
          <DialogBody className="my-4">
            <dl className={cn("border divide-y text-xs", BORDER.subtle, RADIUS.card, SURFACE.recessed)}>
              <div className="p-3 space-y-1">
                <dt className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Measures</dt>
                <dd className="text-zinc-200 leading-relaxed">{info.measures}</dd>
              </div>
              <div className="p-3 space-y-1">
                <dt className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Calculation</dt>
                <dd className="text-zinc-200 leading-relaxed">{info.calculation}</dd>
              </div>
              <div className="p-3 space-y-1">
                <dt className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Period</dt>
                <dd className="text-zinc-200 leading-relaxed">{info.period}</dd>
              </div>
              <div className="p-3 space-y-1">
                <dt className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Excludes</dt>
                <dd className="text-zinc-200 leading-relaxed">{info.excludes}</dd>
              </div>
              {info.limitations && (
                <div className="p-3 space-y-1">
                  <dt className={cn(TYPOGRAPHY.eyebrow, "text-zinc-400")}>Notes & Limits</dt>
                  <dd className="text-zinc-300 leading-relaxed">{info.limitations}</dd>
                </div>
              )}
            </dl>
            {info.details && <div className="mt-4">{info.details}</div>}
          </DialogBody>
          <DialogFooter className="mt-4">
            {detailAction && (
              <Button
                variant="secondary"
                size="sm"
                icon={<ArrowUpRight size={14} />}
                iconPosition="right"
                onClick={() => {
                  setIsInfoOpen(false);
                  detailAction.onClick();
                }}
                className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
              >
                {detailAction.actionText || 'Open Analytics'}
              </Button>
            )}
            <Button
              variant="primary"
              size="sm"
              onClick={() => setIsInfoOpen(false)}
              className={cn(CONTROL_HEIGHT.touchTarget, "sm:min-h-[32px] sm:min-w-0")}
            >
              Close
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </Card>
  );
};
