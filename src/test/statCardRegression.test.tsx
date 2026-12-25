// @vitest-environment jsdom
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { StatCard } from '../components/ui/StatCard';
import { Grid } from '../components/ui/Grid';
import { formatCompactWeight } from '../utils/fitnessHelpers';
import { Banner } from '../components/ui/Banner';

let mockUseReducedMotionValue: boolean | null = null;
vi.mock('motion/react', async () => {
  const actual = await vi.importActual<typeof import('motion/react')>('motion/react');
  return {
    ...actual,
    useReducedMotion: () => mockUseReducedMotionValue,
  };
});

describe('StatCard Architecture & Display Regression Suite', () => {
  describe('formatCompactWeight helper', () => {
    it('formats numbers below 1,000 as standard integers without suffix', () => {
      expect(formatCompactWeight(0)).toBe('0');
      expect(formatCompactWeight(846)).toBe('846');
      expect(formatCompactWeight(999)).toBe('999');
    });

    it('formats thousands with k suffix and 1 decimal place when needed', () => {
      expect(formatCompactWeight(1000)).toBe('1k');
      expect(formatCompactWeight(1200)).toBe('1.2k');
      expect(formatCompactWeight(124600)).toBe('124.6k');
    });

    it('formats millions with M suffix', () => {
      expect(formatCompactWeight(1300000)).toBe('1.3M');
      expect(formatCompactWeight(2500000)).toBe('2.5M');
    });

    it('handles negative or invalid values gracefully', () => {
      expect(formatCompactWeight(-100)).toBe('0');
      expect(formatCompactWeight(NaN)).toBe('0');
    });
  });

  describe('StatCard Rendering & Typography Constraints', () => {
    it('renders value and unit separately without concatenated strings', () => {
      const html = renderToString(
        <StatCard
          label="Total Volume"
          value={formatCompactWeight(124600)}
          unit="kg"
        />
      );

      expect(html).toContain('124.6k');
      expect(html).toContain('kg');
      // Unit is in its own span with proper styling
      expect(html).toMatch(/<span[^>]*>kg<\/span>/);
    });

    it('hides the unit when value is a dash or placeholder', () => {
      const html = renderToString(
        <StatCard
          label="Strength Trend"
          value="—"
          unit="%"
        />
      );

      expect(html).toContain('—');
      expect(html).not.toContain('%');
    });

    it('hides the unit when isUnavailable is true', () => {
      const html = renderToString(
        <StatCard
          label="Strength Trend"
          value={15}
          unit="%"
          isUnavailable={true}
        />
      );

      // Dash is displayed instead of 15
      expect(html).toContain('—');
      expect(html).not.toContain('%');
    });

    it('applies tabular-nums to numeric values for alignment and legibility', () => {
      const html = renderToString(
        <StatCard
          label="Duration"
          value={45}
          unit="min"
        />
      );

      expect(html).toContain('tabular-nums');
      expect(html).toContain('45');
    });

    it('allows long labels without truncate or horizontal overflow', () => {
      const html = renderToString(
        <StatCard
          label="Very Long Descriptive Section Label That Should Not Clip"
          value={100}
        />
      );

      expect(html).toContain('Very Long Descriptive Section Label That Should Not Clip');
      expect(html).not.toContain('truncate');
      expect(html).toContain('break-words');
    });

    it('allows long sublabels to wrap without truncation', () => {
      const html = renderToString(
        <StatCard
          label="Sessions"
          value={12}
          sublabel="Comparing current cycle cadence with previous 28-day baseline period"
        />
      );

      expect(html).toContain('Comparing current cycle cadence with previous 28-day baseline period');
      expect(html).toContain('break-words');
      expect(html).not.toContain('truncate');
    });

    it('renders status badge cleanly in the metadata slot', () => {
      const html = renderToString(
        <StatCard
          label="Performance Score"
          value={84}
          statusIndicator={{ label: 'STRONG', color: 'emerald' }}
          sublabel="28-day evaluation"
        />
      );

      expect(html).toContain('STRONG');
      expect(html).toContain('28-day evaluation');
    });

    it('renders trend indicator when provided', () => {
      const html = renderToString(
        <StatCard
          label="Window Volume"
          value="42.6k"
          unit="kg"
          trend="+8.4%"
          trendDirection="positive"
        />
      );

      expect(html).toContain('+8.4%');
      expect(html).toContain('text-emerald-400');
    });

    it('renders fallback unavailable label when unavailable and sublabel not provided', () => {
      const html = renderToString(
        <StatCard
          label="Performance Score"
          value="—"
          isUnavailable={true}
          unavailableLabel="Building baseline"
        />
      );

      expect(html).toContain('Building baseline');
      expect(html).toContain('text-zinc-500');
    });

    it('forces neutral zinc accent and suppresses misleading trend/status when unavailable', () => {
      const html = renderToString(
        <StatCard
          label="Strength Trend"
          value="—"
          accent="emerald"
          colorOverride="#10b981"
          trend="+15%"
          trendDirection="positive"
          statusIndicator={{ label: 'STRONG', color: 'emerald' }}
          isUnavailable={true}
          unavailableLabel="Building baseline"
        />
      );

      // Value is placeholder
      expect(html).toContain('—');
      // Unavailable copy is present
      expect(html).toContain('Building baseline');
      // Misleading trend or status badge is suppressed
      expect(html).not.toContain('+15%');
      expect(html).not.toContain('STRONG');
      // Color override does not survive into unavailable state
      expect(html).not.toContain('rgb(16, 185, 129)');
      expect(html).not.toContain('#10b981');
    });

    it('applies strengthened width constraint classes for long monthly values and labels', () => {
      const html = renderToString(
        <StatCard
          label="Monthly Aggregate Tonnage Volume"
          value="1,452.8k"
          unit="kg"
          trend="+18.5% vs previous month"
          trendDirection="positive"
          sublabel="Confidence: High · 8 comparable exercises compared"
          statusIndicator={{ label: 'RECORD HIGH VOLUME', color: 'emerald' }}
        />
      );

      // Verify root container constraints
      expect(html).toContain('w-full min-w-0 max-w-full flex-col');
      // Verify label wrapping
      expect(html).toContain('min-w-0 max-w-full break-words whitespace-normal');
      // Verify value wrapping
      expect(html).toContain('1,452.8k');
      // Verify sublabel wrapping
      expect(html).toContain('Confidence: High · 8 comparable exercises compared');
      // Verify badge retains shrink-0 and max-w-full
      expect(html).toContain('shrink-0 max-w-full');
    });

    it('renders edge case monthly sublabels cleanly without overflow', () => {
      const firstMonthHtml = renderToString(
        <StatCard
          label="Strength Trend"
          value="—"
          isUnavailable={true}
          unavailableLabel="No Overlap"
          sublabel="First recorded month"
        />
      );
      expect(firstMonthHtml).toContain('First recorded month');
      expect(firstMonthHtml).toContain('w-full min-w-0 max-w-full');

      const noMatchHtml = renderToString(
        <StatCard
          label="Strength Trend"
          value="—"
          isUnavailable={true}
          unavailableLabel="No Overlap"
          sublabel="No matching lifts vs prev"
        />
      );
      expect(noMatchHtml).toContain('No matching lifts vs prev');
      expect(noMatchHtml).toContain('w-full min-w-0 max-w-full');
    });

    it('renders the monthly report grid structure with width-constrained items and extreme values', () => {
      const gridHtml = renderToString(
        <Grid cols={2} gap="md">
          <StatCard
            label="Sessions"
            value={42}
            accent="zinc"
            trend="+6 vs previous month"
            trendDirection="positive"
            sublabel="Completed 100% of cycle target"
          />
          <StatCard
            label="Volume"
            value="2,450.8k"
            unit="kg"
            accent="emerald"
            trend="+18.4% (All-time high volume window)"
            trendDirection="positive"
          />
          <StatCard
            label="PRs"
            value={19}
            accent="amber"
            trend="+4 new records"
            trendDirection="positive"
            sublabel="Barbell Incline Close-Grip Bench Press with Pauses"
            statusIndicator={{ label: 'RECORD SURGE', color: 'amber' }}
          />
          <StatCard
            label="Strength Trend"
            value="—"
            accent="indigo"
            isUnavailable={true}
            unavailableLabel="No Overlap"
            sublabel="First recorded month"
          />
        </Grid>
      );

      // Verify grid constraints and children shrink safety rule
      expect(gridHtml).toContain('grid-cols-2');
      expect(gridHtml).toContain('[&amp;&gt;*]:min-w-0');
      // Verify no card lacks width constraint classes
      const cardMatches = gridHtml.match(/w-full min-w-0 max-w-full flex-col/g);
      expect(cardMatches?.length).toBe(4);
      // Verify value, sublabels and badges render safely
      expect(gridHtml).toContain('2,450.8k');
      expect(gridHtml).toContain('First recorded month');
      expect(gridHtml).toContain('Barbell Incline Close-Grip Bench Press with Pauses');
    });
  });

  describe('StatCard Animation & Formatting Regression', () => {
    it('renders formatted numeric strings with suffix preserved', () => {
      const html = renderToString(
        <StatCard
          label="Total Volume"
          value="124.6k"
          unit="kg"
        />
      );

      expect(html).toContain('124.6k');
      expect(html).toContain('kg');
    });

    it('supports custom formatValue function', () => {
      const html = renderToString(
        <StatCard
          label="Custom Formatted"
          value={8500}
          formatValue={(val) => `$${Math.round(val).toLocaleString()}`}
        />
      );

      expect(html).toContain('$8,500');
    });

    it('respects disableAnimation prop', () => {
      const html = renderToString(
        <StatCard
          label="Static Metric"
          value={42}
          disableAnimation={true}
        />
      );

      expect(html).toContain('42');
    });

    it('renders placeholder dash when unavailable, ignoring animation', () => {
      const html = renderToString(
        <StatCard
          label="Pending Metric"
          value={100}
          isUnavailable={true}
          unavailableLabel="Awaiting logs"
        />
      );

      expect(html).toContain('—');
      expect(html).toContain('Awaiting logs');
      expect(html).not.toContain('100');
    });

    it('maintains deterministic min-height layout for headers and footers', () => {
      const cardWithoutFooter = renderToString(
        <StatCard
          label="Streak"
          value={5}
        />
      );
      const cardWithFooter = renderToString(
        <StatCard
          label="Streak"
          value={5}
          sublabel="Current active streak"
          trend="+1 day"
          trendDirection="positive"
        />
      );

      // Both should share deterministic header height
      expect(cardWithoutFooter).toContain('min-h-[36px]');
      expect(cardWithFooter).toContain('min-h-[36px]');
      // The one with footer has deterministic footer container
      expect(cardWithFooter).toContain('min-h-[32px]');
    });
  });

  describe('StatCard Animation Pipeline Regression Suite', () => {
    let container: HTMLDivElement | null = null;
    let root: ReturnType<typeof createRoot> | null = null;

    beforeEach(() => {
      mockUseReducedMotionValue = null;
      vi.useFakeTimers();
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      if (root) {
        act(() => {
          root?.unmount();
        });
      }
      if (container) {
        container.remove();
      }
      vi.useRealTimers();
      vi.restoreAllMocks();
    });

    it('renders final numeric value immediately by default without scheduling RAF loops or reveal class', () => {
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame');
      let renderCount = 0;
      act(() => {
        root!.render(
          <React.Profiler id="default-stat" onRender={() => { renderCount += 1; }}>
            <StatCard label="Volume" value={100} animationDuration={800} />
          </React.Profiler>
        );
      });
      expect(container!.textContent).toContain('100');
      expect(container!.querySelector('[data-stat-transition="opacity"]')).toBeNull();
      expect(container!.querySelector('.animate-stat-reveal')).toBeNull();
      expect(rafSpy).not.toHaveBeenCalled();
      expect(renderCount).toBe(1);
    });

    it('animates numeric count-up via MotionValue with zero per-frame React renders and stable sr-only final value', () => {
      let renderCount = 0;
      mockUseReducedMotionValue = false;
      act(() => {
        root!.render(
          <React.Profiler id="countup-stat" onRender={() => { renderCount += 1; }}>
            <StatCard label="Volume" value={100} animateValue />
          </React.Profiler>
        );
      });
      expect(container!.querySelector('[data-stat-transition="opacity"]')).not.toBeNull();
      expect(container!.querySelector('.animate-stat-reveal')).not.toBeNull();

      const srOnly = container!.querySelector('.sr-only');
      const ticking = container!.querySelector('[data-stat-countup="true"]') as HTMLElement | null;
      expect(srOnly?.textContent).toBe('100');
      expect(ticking).not.toBeNull();
      expect(ticking?.getAttribute('aria-hidden')).toBe('true');

      const rendersAfterMount = renderCount;
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(renderCount).toBe(rendersAfterMount);
      expect(ticking?.textContent).toBe('100');
    });

    it('preserves prefixes, suffixes, commas, and decimals during count-up', () => {
      mockUseReducedMotionValue = false;
      act(() => {
        root!.render(<StatCard label="Delta" value="+1,250.5k" unit="kg" animateValue />);
      });
      const srOnly = container!.querySelector('.sr-only');
      const ticking = container!.querySelector('[data-stat-countup="true"]') as HTMLElement | null;
      expect(srOnly?.textContent).toBe('+1,250.5k');
      expect(ticking?.textContent).toMatch(/^\+[\d,]+\.\dk$/);

      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(ticking?.textContent).toBe('+1,250.5k');
      expect(container!.textContent).toContain('kg');
    });

    it('decimal value renders immediately in sr-only and settles on final formatted value when animateValue is enabled', () => {
      mockUseReducedMotionValue = false;
      act(() => {
        root!.render(<StatCard label="Frequency" value={4.2} animateValue />);
      });
      expect(container!.querySelector('.sr-only')?.textContent).toBe('4.2');
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')?.textContent).toBe('4.2');
    });

    it('formatted numeric value renders immediately in sr-only and settles on final string when animateValue is enabled', () => {
      mockUseReducedMotionValue = false;
      act(() => {
        root!.render(<StatCard label="Volume" value="124.6k" unit="kg" animateValue />);
      });
      expect(container!.querySelector('.sr-only')?.textContent).toBe('124.6k');
      expect(container!.textContent).toContain('kg');
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')?.textContent).toBe('124.6k');
    });

    it('paints zero on first visual frame before effect runs for eligible initial value (no final-value flash)', () => {
      mockUseReducedMotionValue = false;
      const html = renderToString(<StatCard label="Streak" value={12} animateValue />);
      expect(html).toContain('class="sr-only">12<');
      expect(html).toMatch(/data-stat-countup="true"[^>]*>0<\/span>/);
    });

    it('counts up once on initial eligible value and does not restart 420ms count-up on subsequent updates', () => {
      mockUseReducedMotionValue = false;
      act(() => {
        root!.render(<StatCard label="Streak" value={10} animateValue />);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')).not.toBeNull();
      // Initial count-up must not run 160ms settle concurrently
      expect(container!.querySelector('.opacity-50')).toBeNull();

      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')?.textContent).toBe('10');

      // Subsequent update settles over 160ms without restarting 420ms count-up
      act(() => {
        root!.render(<StatCard label="Streak" value={25} animateValue />);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')).toBeNull();
      expect(container!.querySelector('.opacity-50')).not.toBeNull();
      expect(container!.textContent).toContain('25');

      act(() => {
        vi.advanceTimersByTime(160);
      });
      expect(container!.querySelector('.opacity-50')).toBeNull();
      expect(container!.textContent).toContain('25');
    });

    it('cancels in-flight count-up cleanly when value changes mid-animation and settles to new final value', () => {
      mockUseReducedMotionValue = false;
      act(() => {
        root!.render(<StatCard label="Volume" value={100} animateValue />);
      });
      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')).not.toBeNull();

      act(() => {
        root!.render(<StatCard label="Volume" value={250} animateValue />);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')).toBeNull();
      expect(container!.querySelector('.opacity-50')).not.toBeNull();
      expect(container!.textContent).toContain('250');

      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(container!.querySelector('.opacity-50')).toBeNull();
      expect(container!.textContent).toContain('250');
    });

    it('counts up once when first eligible non-zero value arrives after initial unavailable or zero render without concurrent settle', () => {
      mockUseReducedMotionValue = false;
      act(() => {
        root!.render(<StatCard label="Strength" value={null} isUnavailable animateValue />);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')).toBeNull();

      act(() => {
        root!.render(<StatCard label="Strength" value={0} animateValue />);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')).toBeNull();

      // First eligible non-zero value triggers initial count-up with NO concurrent 160ms settle
      act(() => {
        root!.render(<StatCard label="Strength" value={15} animateValue />);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')).not.toBeNull();
      expect(container!.querySelector('.opacity-50')).toBeNull();
      expect(container!.querySelector('.sr-only')?.textContent).toBe('15');

      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')?.textContent).toBe('15');
    });

    it('preserves negative sign for string values without flashing -0.0 or final value', () => {
      mockUseReducedMotionValue = false;
      const html = renderToString(<StatCard label="Delta" value="-12.5" unit="%" animateValue />);
      expect(html).toContain('class="sr-only">-12.5<');
      expect(html).toMatch(/data-stat-countup="true"[^>]*>0\.0<\/span>/);

      act(() => {
        root!.render(<StatCard label="Delta" value="-12.5" unit="%" animateValue />);
      });
      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')?.textContent).toBe('-12.5');
    });

    it('normalizes signed zero on intermediate frames for negative values with Dashboard Strength Progress custom formatter', () => {
      mockUseReducedMotionValue = false;
      const strengthFormatter = (val: number) => `${val >= 0 ? '+' : ''}${val.toFixed(1)}`;
      const observedFrames: string[] = [];

      const html = renderToString(
        <StatCard
          label="Strength Progress"
          value={-4.2}
          formatValue={strengthFormatter}
          unit="%"
          animateValue
        />
      );
      expect(html).toContain('class="sr-only">-4.2<');
      expect(html).toMatch(/data-stat-countup="true"[^>]*>0\.0<\/span>/);
      expect(html).not.toMatch(/data-stat-countup="true"[^>]*>[+-]0\.0<\/span>/);

      act(() => {
        root!.render(
          <StatCard
            label="Strength Progress"
            value={-4.2}
            formatValue={strengthFormatter}
            unit="%"
            animateValue
          />
        );
      });

      const ticking = container!.querySelector('[data-stat-countup="true"]') as HTMLElement;
      expect(ticking).not.toBeNull();
      observedFrames.push(ticking.textContent || '');

      for (const stepMs of [16, 16, 32, 64, 128, 250]) {
        act(() => {
          vi.advanceTimersByTime(stepMs);
        });
        observedFrames.push(ticking.textContent || '');
      }

      expect(observedFrames.some((txt) => txt === '-0.0' || txt === '+0.0')).toBe(false);
      expect(ticking.textContent).toBe('-4.2');
      expect(container!.querySelector('.sr-only')?.textContent).toBe('-4.2');
    });

    it('skips count-up for zero, non-numeric, NaN, Infinity, and unavailable values', () => {
      mockUseReducedMotionValue = false;
      const cases: Array<string | number | null | undefined> = [0, '4/6', 'N/A', NaN, Infinity, null, undefined, '—'];
      for (const val of cases) {
        act(() => {
          root!.render(<StatCard label="Test" value={val} animateValue />);
        });
        expect(container!.querySelector('[data-stat-countup="true"]')).toBeNull();
      }
    });

    it('formatValue receives final target for sr-only and ticks visually from 0 without restarting on inline formatValue identity changes', () => {
      const receivedValues: number[] = [];
      mockUseReducedMotionValue = false;
      act(() => {
        root!.render(
          <StatCard
            label="Tonnage"
            value={500}
            animateValue
            formatValue={(val) => {
              receivedValues.push(val);
              return `${Math.round(val)}kg`;
            }}
          />
        );
      });
      expect(receivedValues[0]).toBe(500);
      expect(receivedValues[1]).toBe(0);
      expect(container!.querySelector('.sr-only')?.textContent).toBe('500kg');

      act(() => {
        vi.advanceTimersByTime(500);
      });
      expect(container!.querySelector('[data-stat-countup="true"]')?.textContent).toBe('500kg');

      // Re-render with a new inline formatValue arrow function for the same numeric target
      const callsBeforeRerender = receivedValues.length;
      act(() => {
        root!.render(
          <StatCard
            label="Tonnage"
            value={500}
            animateValue
            formatValue={(val) => {
              receivedValues.push(val);
              return `${Math.round(val)}kg`;
            }}
          />
        );
      });
      expect(receivedValues.slice(callsBeforeRerender)).toEqual([500]);
      expect(container!.querySelector('[data-stat-countup="true"]')?.textContent).toBe('500kg');
    });

    it('disableAnimation overrides animateValue and omits CSS reveal class', () => {
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame');
      act(() => {
        root!.render(<StatCard label="Volume" value={750} animateValue disableAnimation={true} />);
      });
      expect(container!.textContent).toContain('750');
      expect(container!.querySelector('.animate-stat-reveal')).toBeNull();
      expect(rafSpy).not.toHaveBeenCalled();
    });

    it('clears value-change settle timer cleanly on unmount', () => {
      const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
      act(() => {
        root!.render(<StatCard label="Volume" value={500} animateValue />);
      });
      act(() => {
        root!.render(<StatCard label="Volume" value={600} animateValue />);
      });
      expect(container!.querySelector('.opacity-50')).not.toBeNull();

      const clearsBeforeUnmount = clearTimeoutSpy.mock.calls.length;
      act(() => {
        root!.unmount();
      });
      root = null;
      expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThan(clearsBeforeUnmount);
    });

    it('unavailable value renders —', () => {
      act(() => {
        root!.render(<StatCard label="Progress" value="—" />);
      });
      expect(container!.textContent).toContain('—');
      expect(container!.textContent).not.toContain('0');

      act(() => {
        root!.render(<StatCard label="Progress" value={null} />);
      });
      expect(container!.textContent).toContain('—');

      act(() => {
        root!.render(<StatCard label="Progress" value={undefined} />);
      });
      expect(container!.textContent).toContain('—');

      act(() => {
        root!.render(<StatCard label="Progress" value="" />);
      });
      expect(container!.textContent).toContain('—');

      act(() => {
        root!.render(<StatCard label="Progress" value={100} isUnavailable={true} />);
      });
      expect(container!.textContent).toContain('—');
      expect(container!.textContent).not.toContain('100');
    });

    it('zero renders 0', () => {
      act(() => {
        root!.render(<StatCard label="Streak" value={0} />);
      });
      expect(container!.textContent).toContain('0');
      expect(container!.textContent).not.toContain('—');
    });

    it('target change updates value immediately', () => {
      act(() => {
        root!.render(<StatCard label="Streak" value={10} animateValue />);
      });
      expect(container!.textContent).toContain('10');

      // Update target to 15
      act(() => {
        root!.render(<StatCard label="Streak" value={15} animateValue />);
      });
      expect(container!.textContent).toContain('15');
    });

    it('uses 160ms DURATION.standard settle window on value updates when animateValue is enabled', () => {
      act(() => {
        root!.render(<StatCard label="Streak" value={100} animateValue />);
      });
      expect(container!.querySelector('[data-stat-transition="opacity"]')).not.toBeNull();

      act(() => {
        root!.render(<StatCard label="Streak" value={120} animateValue />);
      });
      expect(container!.querySelector('.opacity-50')).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(100);
      });
      expect(container!.querySelector('.opacity-50')).not.toBeNull();

      act(() => {
        vi.advanceTimersByTime(60);
      });
      expect(container!.textContent).toContain('120');
      expect(container!.querySelector('.opacity-50')).toBeNull();
    });

    it('uses useReducedMotion() directly when boolean without calling matchMedia fallback', () => {
      const originalMatchMedia = window.matchMedia;
      const matchMediaSpy = vi.fn();
      window.matchMedia = matchMediaSpy;
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame');

      try {
        mockUseReducedMotionValue = true;
        act(() => {
          root!.render(<StatCard label="Reduced Hook" value={88} animateValue />);
        });
        expect(container!.textContent).toContain('88');
        expect(container!.querySelector('.animate-stat-reveal')).toBeNull();
        expect(rafSpy).not.toHaveBeenCalled();
        expect(matchMediaSpy).not.toHaveBeenCalled();

        mockUseReducedMotionValue = false;
        act(() => {
          root!.render(<StatCard label="Normal Hook" value={77} animateValue />);
        });
        expect(matchMediaSpy).not.toHaveBeenCalled();
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it('falls back to matchMedia once when useReducedMotion() returns null and omits reveal class under reduced motion', () => {
      const originalMatchMedia = window.matchMedia;
      const matchMediaSpy = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      } as any));
      window.matchMedia = matchMediaSpy;
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame');

      try {
        mockUseReducedMotionValue = null;
        act(() => {
          root!.render(<StatCard label="Reduced" value={99} animateValue />);
        });
        expect(container!.textContent).toContain('99');
        expect(container!.querySelector('.animate-stat-reveal')).toBeNull();
        expect(rafSpy).not.toHaveBeenCalled();
        expect(matchMediaSpy).toHaveBeenCalledTimes(1);
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it('never triggers mount reveal, value-update settle classes, or timers when animateValue is false or isUnavailable is true', () => {
      const setTimeoutSpy = vi.spyOn(window, 'setTimeout');

      act(() => {
        root!.render(<StatCard label="Adherence" value={80} animateValue={false} />);
      });
      expect(container!.querySelector('.animate-stat-reveal')).toBeNull();
      expect(container!.querySelector('[data-stat-transition]')).toBeNull();
      expect(container!.querySelector('.opacity-80')).toBeNull();

      act(() => {
        root!.render(<StatCard label="Adherence" value={90} animateValue={false} />);
      });
      expect(container!.textContent).toContain('90');
      expect(container!.querySelector('.animate-stat-reveal')).toBeNull();
      expect(container!.querySelector('.opacity-80')).toBeNull();
      expect(setTimeoutSpy).not.toHaveBeenCalled();

      // When animateValue=true transitions to isUnavailable=true, animations must stay suppressed
      act(() => {
        root!.render(<StatCard label="Strength" value="—" isUnavailable animateValue />);
      });
      expect(container!.querySelector('.animate-stat-reveal')).toBeNull();
      expect(container!.querySelector('[data-stat-transition]')).toBeNull();
      expect(container!.querySelector('.opacity-80')).toBeNull();
      expect(setTimeoutSpy).not.toHaveBeenCalled();
    });

    it('renders accurately in React.StrictMode without getting stuck at 0', () => {
      act(() => {
        root!.render(
          <React.StrictMode>
            <StatCard label="Total Volume" value="12,500" unit="kg" animateValue />
          </React.StrictMode>
        );
      });

      expect(container!.textContent).toContain('12,500');
      expect(container!.textContent).toContain('kg');
    });

    it('handles pure numeric value with isUnavailable explicitly without preformatted strings', () => {
      // When unavailable with raw number
      act(() => {
        root!.render(
          <StatCard
            label="Average Session Length"
            value={0}
            unit="min"
            isUnavailable={true}
          />
        );
      });
      expect(container!.textContent).toContain('—');
      expect(container!.textContent).not.toContain('min');

      // When available with raw number
      act(() => {
        root!.render(
          <StatCard
            label="Average Session Length"
            value={45}
            unit="min"
            isUnavailable={false}
            animateValue
          />
        );
      });
      expect(container!.textContent).toContain('45');
      expect(container!.textContent).toContain('min');
    });

    it('initial render is not dimmed (does not apply opacity-50)', () => {
      act(() => {
        root!.render(<StatCard label="Streak" value={10} animateValue />);
      });
      const dimmedEl = container!.querySelector('.opacity-50');
      expect(dimmedEl).toBeNull();
    });

    it('stable target change triggers subtle opacity+translate settle and clears after 160ms', () => {
      act(() => {
        root!.render(<StatCard label="Streak" value={10} animateValue />);
      });
      expect(container!.querySelector('.opacity-50')).toBeNull();

      // Change target value
      act(() => {
        root!.render(<StatCard label="Streak" value={20} animateValue />);
      });
      const settlingEl = container!.querySelector('.opacity-50');
      expect(settlingEl).not.toBeNull();
      expect(settlingEl?.className).toContain('translate-y-0.5');

      // After 160ms (DURATION.standard), opacity-50 is cleared
      act(() => {
        vi.advanceTimersByTime(160);
      });
      expect(container!.querySelector('.opacity-50')).toBeNull();
    });

    it('non-animated value updates (animateValue=false) update immediately without opacity settle, timers, or RAF loops', () => {
      const rafSpy = vi.spyOn(window, 'requestAnimationFrame');
      const setTimeoutSpy = vi.spyOn(window, 'setTimeout');
      act(() => {
        root!.render(<StatCard label="Volume" value={100} />);
      });

      act(() => {
        root!.render(<StatCard label="Volume" value={500} />);
      });
      expect(container!.querySelector('.opacity-50')).toBeNull();
      expect(container!.querySelector('.translate-y-0\\.5')).toBeNull();
      expect(rafSpy).not.toHaveBeenCalled();
      expect(setTimeoutSpy).not.toHaveBeenCalled();
      expect(container!.textContent).toContain('500');
    });

    it('reduced-motion mode skips the value-fade effect entirely even when animateValue is enabled', () => {
      const originalMatchMedia = window.matchMedia;
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      } as any));

      try {
        act(() => {
          root!.render(<StatCard label="Tonnage" value={100} animateValue />);
        });
        expect(container!.querySelector('.opacity-50')).toBeNull();

        // Update target in reduced motion mode
        act(() => {
          root!.render(<StatCard label="Tonnage" value={200} animateValue />);
        });
        // Must skip opacity-50 completely
        expect(container!.querySelector('.opacity-50')).toBeNull();
      } finally {
        window.matchMedia = originalMatchMedia;
      }
    });

    it('unavailable and nonnumeric values render correctly during target transitions', () => {
      act(() => {
        root!.render(<StatCard label="Top Set" value="Bench 100kg" />);
      });
      expect(container!.textContent).toContain('Bench 100kg');

      // Update non-numeric value
      act(() => {
        root!.render(<StatCard label="Top Set" value="Squat 140kg" />);
      });
      expect(container!.textContent).toContain('Squat 140kg');

      // Transition to unavailable
      act(() => {
        root!.render(<StatCard label="Top Set" value="—" isUnavailable={true} unavailableLabel="No PR logged" />);
      });
      expect(container!.textContent).toContain('—');
      expect(container!.textContent).toContain('No PR logged');
    });
  });

  describe('Compact Banner Typography & Hierarchy', () => {
    it('renders compact typography and subtle badge when size="compact"', () => {
      const html = renderToString(
        <Banner
          variant="achievement"
          size="compact"
          badge="COACH TIP"
          title="Progressive overload achieved on bench press."
        />
      );

      // Does not use large titleSection h3
      expect(html).not.toContain('<h3');
      // Uses paragraph with compact font-mono styling
      expect(html).toContain('<p');
      expect(html).toContain('COACH TIP');
      expect(html).toContain('Progressive overload achieved on bench press.');
    });

    it('renders standard titleSection when size="default" (preserving other banners)', () => {
      const html = renderToString(
        <Banner
          variant="achievement"
          badge="ALL-TIME MILESTONE"
          title="New All-Time High"
        />
      );

      // Uses large titleSection h3
      expect(html).toContain('<h3');
      expect(html).toContain('New All-Time High');
    });
  });

  describe('StatCard Info Dialog & Sibling Detail Action Regression', () => {
    let container: HTMLDivElement | null = null;
    let root: ReturnType<typeof createRoot> | null = null;

    beforeEach(() => {
      mockUseReducedMotionValue = true;
      container = document.createElement('div');
      document.body.appendChild(container);
      root = createRoot(container);
    });

    afterEach(() => {
      if (root) {
        act(() => {
          root?.unmount();
        });
      }
      if (container) {
        container.remove();
      }
      vi.restoreAllMocks();
    });

    it('opens accessible metric info dialog with formula breakdown and restores focus on Escape', () => {
      const detailClickSpy = vi.fn();

      act(() => {
        root!.render(
          <StatCard
            label="Strength Progress"
            value="+3.5"
            unit="%"
            info={{
              title: 'Strength Progress',
              measures: 'Median e1RM change.',
              calculation: 'Epley e1RM delta.',
              period: 'Last 28 days vs preceding 28 days.',
              excludes: 'Unpaired lifts.',
              limitations: 'Reflects paired lift count only.'
            }}
            detailAction={{
              label: 'View Strength Progress chart in Analytics',
              onClick: detailClickSpy
            }}
          />
        );
      });

      const resolveAccessibleName = (btn: Element | null): string => {
        if (!btn) return '';
        const labelledBy = btn.getAttribute('aria-labelledby');
        if (labelledBy) {
          return labelledBy
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent || '')
            .join(' ')
            .replace(/\s+/g, ' ')
            .trim();
        }
        return (btn.getAttribute('aria-label') || btn.textContent || '').replace(/\s+/g, ' ').trim();
      };

      const infoBtn = container!.querySelector('button[aria-label="Explain Strength Progress"]') as HTMLButtonElement;
      const detailBtn = Array.from(container!.querySelectorAll('button')).find((b) =>
        resolveAccessibleName(b).includes('View Strength Progress chart in Analytics')
      ) as HTMLButtonElement;

      expect(infoBtn).toBeTruthy();
      expect(detailBtn).toBeTruthy();
      expect(detailBtn.hasAttribute('aria-label')).toBe(false);
      expect(detailBtn.getAttribute('aria-labelledby')).toBeTruthy();
      expect(detailBtn.className).toContain('after:-inset-y-2');
      expect(detailBtn.className).toContain('after:-inset-x-1');
      expect(resolveAccessibleName(detailBtn)).toContain('+3.5 %');
      expect(infoBtn.getAttribute('aria-haspopup')).toBe('dialog');
      expect(infoBtn.getAttribute('aria-expanded')).toBe('false');
      // Never nest interactive buttons inside each other
      expect(infoBtn.contains(detailBtn)).toBe(false);
      expect(detailBtn.contains(infoBtn)).toBe(false);

      // Clicking sibling detail button triggers Analytics callback without opening dialog
      act(() => {
        detailBtn.click();
      });
      expect(detailClickSpy).toHaveBeenCalledTimes(1);
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();

      // Focusing and opening info button launches dialog cleanly
      act(() => {
        infoBtn.focus();
        infoBtn.click();
      });
      expect(infoBtn.getAttribute('aria-expanded')).toBe('true');

      const dialog = document.body.querySelector('[role="dialog"]');
      expect(dialog).toBeTruthy();
      expect(dialog!.textContent).toContain('Median e1RM change.');
      expect(dialog!.textContent).toContain('Epley e1RM delta.');
      expect(dialog!.textContent).toContain('Last 28 days vs preceding 28 days.');
      expect(dialog!.textContent).toContain('Unpaired lifts.');
      expect(dialog!.textContent).toContain('Reflects paired lift count only.');

      // Clicking Open Analytics inside dialog closes dialog and navigates
      const openAnalyticsBtn = Array.from(dialog!.querySelectorAll('button')).find(
        (b) => b.textContent?.trim() === 'Open Analytics'
      ) as HTMLButtonElement;
      expect(openAnalyticsBtn).toBeTruthy();
      act(() => {
        openAnalyticsBtn.click();
      });
      expect(detailClickSpy).toHaveBeenCalledTimes(2);
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();

      // Re-open and close with Escape -> restores focus to trigger button
      act(() => {
        infoBtn.focus();
        infoBtn.click();
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeTruthy();

      act(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      });
      expect(document.body.querySelector('[role="dialog"]')).toBeNull();
      expect(infoBtn.getAttribute('aria-expanded')).toBe('false');
      expect(document.activeElement).toBe(infoBtn);
    });

    it('includes visible numeric value and unit in detailAction button accessible name (WCAG 2.5.3)', () => {
      const resolveAccessibleName = (btn: Element): string => {
        const labelledBy = btn.getAttribute('aria-labelledby');
        if (!labelledBy) return btn.getAttribute('aria-label') || '';
        return labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent || '')
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim();
      };

      act(() => {
        root!.render(
          <div>
            <StatCard
              label="Scheduled Streak"
              value={3}
              unit="sessions"
              detailAction={{
                label: 'View Scheduled Streak consistency in Analytics',
                onClick: vi.fn(),
              }}
            />
            <StatCard
              label="Training Frequency"
              value={2.5}
              formatValue={(v) => v.toFixed(1)}
              unit="/ week"
              detailAction={{
                label: 'View Training Frequency cadence in Analytics',
                onClick: vi.fn(),
              }}
            />
          </div>
        );
      });

      const buttons = Array.from(container!.querySelectorAll('button'));
      expect(buttons).toHaveLength(2);

      const streakName = resolveAccessibleName(buttons[0]);
      expect(streakName).toContain('3 sessions');
      expect(streakName).toContain('View Scheduled Streak consistency in Analytics');

      const freqName = resolveAccessibleName(buttons[1]);
      expect(freqName).toContain('2.5 / week');
      expect(freqName).toContain('View Training Frequency cadence in Analytics');
    });
  });
});
