import { expect, Page } from '@playwright/test';

export interface AnimationDiagnostic {
  name: string;
  target: string;
  playState: string;
  currentTime: number | null;
  duration: number | string | null;
  iterations: number | null;
}

export interface WaitForAnimationsOptions {
  rootSelector?: string;
  timeoutMs?: number;
}

/**
 * Waits for finite Web Animations (including Framer Motion entrance/layout transitions)
 * to finish within a bounded timeout, failing with actionable diagnostics for paused
 * or stuck finite animations instead of hanging indefinitely.
 */
export async function waitForAnimationsToSettle(
  page: Page,
  rootSelectorOrOptions?: string | WaitForAnimationsOptions,
  timeoutMsOverride?: number
): Promise<void> {
  const rootSelector =
    typeof rootSelectorOrOptions === 'string'
      ? rootSelectorOrOptions
      : rootSelectorOrOptions?.rootSelector;
  const timeoutMs =
    typeof rootSelectorOrOptions === 'object' && rootSelectorOrOptions?.timeoutMs !== undefined
      ? rootSelectorOrOptions.timeoutMs
      : (timeoutMsOverride ?? 4000);

  const outcome = await page.evaluate(
    async ({ sel, timeout }) => {
      const describeTarget = (node: Node | null | undefined): string => {
        if (!node || !(node instanceof Element)) return 'unknown';
        const id = node.id ? `#${node.id}` : '';
        const testId = node.getAttribute('data-testid');
        const cls =
          typeof node.className === 'string' && node.className.trim()
            ? `.${node.className.trim().split(/\s+/).slice(0, 2).join('.')}`
            : '';
        return `${node.tagName.toLowerCase()}${id}${testId ? `[data-testid="${testId}"]` : ''}${cls}`;
      };

      const describeAnim = (anim: Animation) => {
        const computed = anim.effect?.getComputedTiming();
        const effect = anim.effect as KeyframeEffect | null;
        const cssAnim = anim as CSSAnimation;
        const name = cssAnim.animationName || anim.id || 'unnamed-animation';
        return {
          name,
          target: describeTarget(effect?.target),
          playState: anim.playState,
          currentTime: typeof anim.currentTime === 'number' ? Math.round(anim.currentTime) : null,
          duration: computed?.duration ?? null,
          iterations: typeof computed?.iterations === 'number' ? computed.iterations : null,
        };
      };

      const scopeEl = sel ? document.querySelector(sel) : document;
      const finiteAnims: Animation[] = [];
      const pausedFinite: ReturnType<typeof describeAnim>[] = [];

      if (typeof document.getAnimations === 'function') {
        const animations = document.getAnimations();
        for (const anim of animations) {
          if (scopeEl && scopeEl !== document) {
            const target = (anim.effect as KeyframeEffect | null)?.target as Node | null;
            if (target && !scopeEl.contains(target)) {
              continue;
            }
          }
          const computed = anim.effect?.getComputedTiming();
          const iterations = computed?.iterations ?? 1;
          if (!Number.isFinite(iterations) || iterations === Infinity) {
            continue;
          }
          if (anim.playState === 'finished' || anim.playState === 'idle') {
            continue;
          }
          if (anim.playState === 'paused') {
            pausedFinite.push(describeAnim(anim));
            continue;
          }
          finiteAnims.push(anim);
        }
      }

      if (pausedFinite.length > 0) {
        return {
          ok: false as const,
          reason: 'paused-finite-animation',
          diagnostics: pausedFinite,
        };
      }

      if (finiteAnims.length > 0) {
        let timerId: ReturnType<typeof setTimeout> | null = null;
        const timedOut = await Promise.race([
          Promise.allSettled(finiteAnims.map((a) => a.finished.catch(() => {}))).then(() => false),
          new Promise<boolean>((resolve) => {
            timerId = setTimeout(() => resolve(true), timeout);
          }),
        ]);
        if (timerId !== null) clearTimeout(timerId);

        if (timedOut) {
          const pending = finiteAnims
            .filter((a) => a.playState !== 'finished' && a.playState !== 'idle')
            .map(describeAnim);
          return {
            ok: false as const,
            reason: `timeout-after-${timeout}ms`,
            diagnostics: pending,
          };
        }
      }

      await new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      });
      return { ok: true as const };
    },
    { sel: rootSelector ?? null, timeout: timeoutMs }
  );

  if (!outcome.ok) {
    throw new Error(
      `waitForAnimationsToSettle failed (${outcome.reason}) for scope "${rootSelector ?? 'document'}": ` +
        JSON.stringify(outcome.diagnostics)
    );
  }
}

export async function waitForDialogReady(page: Page): Promise<void> {
  const dialog = page.getByRole('dialog');
  await expect(dialog).toBeVisible();

  await expect
    .poll(async () =>
      page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]') as HTMLElement | null;
        if (!dlg) return false;
        const container = dlg.parentElement;
        const backdrop = container?.querySelector('[aria-hidden="true"]') as HTMLElement | null;
        const dlgStyle = window.getComputedStyle(dlg);
        const bgStyle = backdrop ? window.getComputedStyle(backdrop) : null;
        return dlgStyle.opacity === '1' && (!bgStyle || bgStyle.opacity === '1');
      })
    )
    .toBe(true);

  await waitForAnimationsToSettle(page, '[role="dialog"]');
}

export interface ScrollBelowStickyNavResult {
  scrollY: number;
  navBottom: number;
  targetTopBefore: number;
  targetTopAfter: number;
  stableFrames: number;
}

/**
 * Waits for layout/motion stabilization using consecutive identical bounding rect frames
 * (ignoring static transform: none attributes), dynamically measures sticky <nav> clearance,
 * scrolls the target cleanly below <nav>, and asserts post-scroll visibility clearance.
 */
export async function scrollElementBelowStickyNav(
  page: Page,
  locatorSelector: string,
  textFilter?: string,
  timeoutMs = 2000
): Promise<ScrollBelowStickyNavResult> {
  await waitForAnimationsToSettle(page);

  const result = await page.evaluate(
    async ({ sel, text, timeout }) => {
      const findTarget = (): HTMLElement | null => {
        const candidates = Array.from(document.querySelectorAll(sel)) as HTMLElement[];
        return (
          (text ? candidates.find((el) => (el.textContent || '').includes(text)) : candidates[0]) ??
          null
        );
      };

      const target = findTarget();
      if (!target) {
        throw new Error(`Could not find scroll target: ${sel} (${text || 'any'})`);
      }

      const getAncestorTransforms = (el: HTMLElement): string => {
        const transforms: string[] = [];
        let cur: HTMLElement | null = el;
        while (cur && cur !== document.documentElement) {
          const tf = window.getComputedStyle(cur).transform;
          if (tf && tf !== 'none' && tf !== 'matrix(1, 0, 0, 1, 0, 0)') {
            transforms.push(tf);
          }
          cur = cur.parentElement;
        }
        return transforms.join('|');
      };

      const deadline = performance.now() + timeout;
      let prevRect = target.getBoundingClientRect();
      let prevTransforms = getAncestorTransforms(target);
      let stableFrames = 0;
      let lastDeltaTop = 0;
      let lastDeltaLeft = 0;

      while (performance.now() < deadline) {
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
        const nextRect = target.getBoundingClientRect();
        const nextTransforms = getAncestorTransforms(target);
        lastDeltaTop = Math.abs(nextRect.top - prevRect.top);
        lastDeltaLeft = Math.abs(nextRect.left - prevRect.left);
        const transformsUnchanged = nextTransforms === prevTransforms;

        if (lastDeltaTop < 0.1 && lastDeltaLeft < 0.1 && transformsUnchanged) {
          stableFrames += 1;
          if (stableFrames >= 3) break;
        } else {
          stableFrames = 0;
        }

        prevRect = nextRect;
        prevTransforms = nextTransforms;
      }

      if (stableFrames < 3) {
        throw new Error(
          `scrollElementBelowStickyNav timeout after ${timeout}ms for ${sel} (${text || 'any'}): ` +
            `lastDeltaTop=${lastDeltaTop.toFixed(3)}, lastDeltaLeft=${lastDeltaLeft.toFixed(3)}, ` +
            `transforms=${prevTransforms || 'none'}`
        );
      }

      const measureNavBottom = (): number => {
        const navs = Array.from(document.querySelectorAll('nav')) as HTMLElement[];
        let maxStickyBottom = 0;
        for (const nav of navs) {
          const cs = window.getComputedStyle(nav);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          if (cs.position !== 'sticky' && cs.position !== 'fixed') continue;
          const nr = nav.getBoundingClientRect();
          if (nr.height <= 0 || nr.top > 120) continue;
          maxStickyBottom = Math.max(maxStickyBottom, nr.bottom);
        }
        return maxStickyBottom;
      };

      const targetRectBefore = target.getBoundingClientRect();
      const navBottomBefore = measureNavBottom();
      const clearanceOffset = Math.round(navBottomBefore + 20);
      const targetScrollY = Math.max(0, Math.round(targetRectBefore.top + window.scrollY - clearanceOffset));
      window.scrollTo({ top: targetScrollY, left: 0, behavior: 'instant' as ScrollBehavior });

      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      );

      const targetRectAfter = target.getBoundingClientRect();
      const navBottomAfter = measureNavBottom();

      if (navBottomAfter > 0 && targetRectAfter.top < navBottomAfter - 0.5) {
        throw new Error(
          `Target ${sel} (${text || 'any'}) remains obscured by sticky <nav>: ` +
            `targetTopAfter=${targetRectAfter.top.toFixed(2)}, navBottom=${navBottomAfter.toFixed(2)}, ` +
            `scrollY=${window.scrollY}`
        );
      }

      return {
        scrollY: window.scrollY,
        navBottom: navBottomAfter,
        targetTopBefore: targetRectBefore.top,
        targetTopAfter: targetRectAfter.top,
        stableFrames,
      };
    },
    { sel: locatorSelector, text: textFilter ?? null, timeout: timeoutMs }
  );

  await waitForAnimationsToSettle(page);
  return result;
}
