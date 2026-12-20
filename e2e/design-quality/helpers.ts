import { expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { getContrastRatio, RgbTuple } from '../../src/utils/colorContrast';
import { waitForAnimationsToSettle } from './fixtures';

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

export async function assertZeroAxeViolations(page: Page, contextLabel: string): Promise<void> {
  await waitForAnimationsToSettle(page);
  const results = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
    .analyze();

  expect(
    results.violations,
    `Axe WCAG A/AA violations on ${contextLabel}: ${JSON.stringify(
      results.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        description: v.description,
        targets: v.nodes.map((n) => n.target),
      })),
      null,
      2
    )}`
  ).toEqual([]);
}

export async function assertNoHorizontalOverflow(page: Page, label: string): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(
    metrics.scrollWidth,
    `Horizontal overflow detected on ${label}: scrollWidth=${metrics.scrollWidth} > clientWidth=${metrics.clientWidth}`
  ).toBeLessThanOrEqual(metrics.clientWidth);
}

export async function assertMinTouchTarget(
  page: Page,
  selectorOrTestId: string,
  label: string,
  minSize = 44
): Promise<void> {
  const loc = page.locator(selectorOrTestId).first();
  await expect(loc, `${label} should be visible`).toBeVisible();
  const box = await loc.boundingBox();
  expect(box, `${label} boundingBox missing`).toBeTruthy();
  expect(box!.height, `${label} height (${box!.height}px) < ${minSize}px`).toBeGreaterThanOrEqual(minSize);
  expect(box!.width, `${label} width (${box!.width}px) < ${minSize}px`).toBeGreaterThanOrEqual(minSize);
}

export async function assertSingleRowSessionHeader(page: Page, widthLabel: string): Promise<void> {
  const finishBtn = page.getByTestId('session-finish-button');
  await expect(finishBtn).toBeVisible();
  const finishBox = await finishBtn.boundingBox();
  expect(finishBox, `Finish button boundingBox missing at ${widthLabel}`).toBeTruthy();
  expect(
    finishBox!.height,
    `Finish button height (${finishBox!.height}px) < 44px at ${widthLabel}`
  ).toBeGreaterThanOrEqual(44);

  const layout = await page.evaluate(() => {
    const controls = document.querySelector('[data-testid="session-header-controls"]') as HTMLElement | null;
    if (!controls) return null;
    const controlsRect = controls.getBoundingClientRect();
    const children = Array.from(controls.children) as HTMLElement[];
    const childBoxes = children.map((c) => {
      const r = c.getBoundingClientRect();
      return {
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        height: r.height,
        width: r.width,
        centerY: r.top + r.height / 2,
      };
    });
    return {
      controlsRect: {
        left: controlsRect.left,
        right: controlsRect.right,
        height: controlsRect.height,
        scrollWidth: controls.scrollWidth,
        clientWidth: controls.clientWidth,
      },
      viewportWidth: document.documentElement.clientWidth,
      childBoxes,
    };
  });

  expect(layout, `Session header controls missing at ${widthLabel}`).toBeTruthy();
  expect(layout!.childBoxes.length).toBe(3);
  expect(
    layout!.controlsRect.scrollWidth,
    `Session header controls horizontal overflow at ${widthLabel}`
  ).toBeLessThanOrEqual(layout!.controlsRect.clientWidth + 1);
  expect(layout!.controlsRect.right).toBeLessThanOrEqual(layout!.viewportWidth + 1);
  expect(
    layout!.controlsRect.height,
    `Session header controls wrapped onto multiple lines (height=${layout!.controlsRect.height}) at ${widthLabel}`
  ).toBeLessThanOrEqual(52);

  const [timerBox, setsBox, finishWrapBox] = layout!.childBoxes;
  expect(Math.abs(timerBox.centerY - finishWrapBox.centerY)).toBeLessThanOrEqual(3);
  expect(Math.abs(setsBox.centerY - finishWrapBox.centerY)).toBeLessThanOrEqual(3);
  expect(timerBox.right).toBeLessThanOrEqual(setsBox.left + 1);
  expect(setsBox.right).toBeLessThanOrEqual(finishWrapBox.left + 1);
}

export async function completeAllSetsInActiveSession(page: Page): Promise<void> {
  const accordions = page.locator('button[aria-controls^="exercise-panel-"]');
  await expect(accordions.first()).toBeVisible();
  const exCount = await accordions.count();
  for (let i = 0; i < exCount; i++) {
    const acc = accordions.nth(i);
    if ((await acc.getAttribute('aria-expanded')) !== 'true') {
      await acc.click();
      await expect(acc).toHaveAttribute('aria-expanded', 'true');
      await waitForAnimationsToSettle(page);
    }
    while ((await page.getByRole('button', { name: 'Mark set complete' }).count()) > 0) {
      await page.getByRole('button', { name: 'Mark set complete' }).first().click();
    }
  }
}

export async function clickPrimaryTab(
  page: Page,
  tab: 'dashboard' | 'history' | 'analytics' | 'manage'
): Promise<void> {
  const isMobile = (page.viewportSize()?.width ?? 1280) < 768;
  const selector = isMobile ? `#mobile-nav-item-${tab}` : `#nav-item-${tab}`;
  await page.locator(selector).click();
  const expectedHeading: Record<'dashboard' | 'history' | 'analytics' | 'manage', string> = {
    dashboard: 'Stay Aggressive',
    history: 'History',
    analytics: 'Analytics',
    manage: 'Manage',
  };
  await expect(page.getByRole('heading', { level: 1, name: expectedHeading[tab] })).toBeVisible();
  await waitForAnimationsToSettle(page);
}

export async function measurePlaceholderAndTextContrast(page: Page, selector: string) {
  const colors = await page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLInputElement | HTMLTextAreaElement | null;
    if (!el) return null;

    const createCompositeCanvas = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#09090e';
      ctx.fillRect(0, 0, 1, 1);
      return ctx;
    };
    const readPixel = (ctx: CanvasRenderingContext2D): [number, number, number] => {
      const d = ctx.getImageData(0, 0, 1, 1).data;
      return [d[0], d[1], d[2]];
    };

    const chain: HTMLElement[] = [];
    let cur: HTMLElement | null = el;
    while (cur) {
      chain.unshift(cur);
      cur = cur.parentElement;
    }
    const bgCtx = createCompositeCanvas();
    for (const node of chain) {
      bgCtx.fillStyle = window.getComputedStyle(node).backgroundColor;
      bgCtx.fillRect(0, 0, 1, 1);
    }
    const bgRgb = readPixel(bgCtx);

    const phCtx = createCompositeCanvas();
    phCtx.fillStyle = `rgb(${bgRgb[0]}, ${bgRgb[1]}, ${bgRgb[2]})`;
    phCtx.fillRect(0, 0, 1, 1);
    const phColorStr = window.getComputedStyle(el, '::placeholder').color;
    phCtx.fillStyle = phColorStr;
    phCtx.fillRect(0, 0, 1, 1);
    const phRgb = readPixel(phCtx);

    const textCtx = createCompositeCanvas();
    textCtx.fillStyle = `rgb(${bgRgb[0]}, ${bgRgb[1]}, ${bgRgb[2]})`;
    textCtx.fillRect(0, 0, 1, 1);
    const textColorStr = window.getComputedStyle(el).color;
    textCtx.fillStyle = textColorStr;
    textCtx.fillRect(0, 0, 1, 1);
    const textRgb = readPixel(textCtx);

    return {
      phColorStr,
      bgRgb: bgRgb as RgbTuple,
      phRgb: phRgb as RgbTuple,
      textRgb: textRgb as RgbTuple,
    };
  }, selector);

  if (!colors) return null;
  return {
    phColorStr: colors.phColorStr,
    phContrast: getContrastRatio(colors.bgRgb, colors.phRgb),
    textContrast: getContrastRatio(colors.bgRgb, colors.textRgb),
  };
}

export interface MobileControlViolation {
  desc: string;
  reason: string;
  visualW: number;
  visualH: number;
  hitW: number;
  hitH: number;
  tag: string;
}

export interface SurfaceMobileAuditFailure {
  surface: string;
  width: number;
  violations: MobileControlViolation[];
}

export interface MobileControlAuditOptions {
  rootSelector?: string;
  autoScrollDocument?: boolean;
}

/**
 * Evaluates interactive mobile controls without scroll-clipping compensation:
 * - Intersects the interactive hit region against every clipping ancestor
 *   (overflow / overflow-x / overflow-y in hidden|scroll|auto|clip) AND viewport bounds.
 * - Fails controls clipped to <= 1px or below minimum visible hit dimensions.
 * - Checks real occlusion and same-layer overlap via elementFromPoint / elementsFromPoint.
 */
export async function evaluateMobileInteractiveControls(
  page: Page,
  surfaceLabel: string,
  width: number,
  options: MobileControlAuditOptions = {}
): Promise<MobileControlViolation[]> {
  const { rootSelector, autoScrollDocument = true } = options;

  return page.evaluate(
    async ({ vw, label, rootSel, scrollDoc }) => {
      const CLIP_OVERFLOWS = new Set(['hidden', 'scroll', 'auto', 'clip']);
      const explicitRoot = rootSel ? (document.querySelector(rootSel) as HTMLElement | null) : null;
      const openDialog = !explicitRoot ? (document.querySelector('[role="dialog"]') as HTMLElement | null) : null;
      const scopeRoot: ParentNode = explicitRoot || openDialog || document;

      const candidates = Array.from(
        scopeRoot.querySelectorAll(
          'button, a[href], [role="button"], input:not([type="hidden"]), textarea, select'
        )
      ) as HTMLElement[];

      const results: MobileControlViolation[] = [];
      const trackedHitBoxes: Array<{
        el: HTMLElement;
        desc: string;
        layer: string;
        hitLeft: number;
        hitRight: number;
        hitTop: number;
        hitBottom: number;
      }> = [];

      const getElementLabel = (el: HTMLElement): string => {
        const testId = el.getAttribute('data-testid') || '';
        const ariaLabel = el.getAttribute('aria-label') || '';
        return (
          ariaLabel ||
          testId ||
          el.getAttribute('placeholder') ||
          el.textContent?.trim() ||
          el.id ||
          el.tagName
        )
          .replace(/\s+/g, ' ')
          .slice(0, 60);
      };

      const computeClippedHitBox = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        const bl = parseFloat(cs.borderLeftWidth) || 0;
        const br = parseFloat(cs.borderRightWidth) || 0;
        const bt = parseFloat(cs.borderTopWidth) || 0;
        const bb = parseFloat(cs.borderBottomWidth) || 0;
        const afterCs = window.getComputedStyle(el, '::after');
        const hasAfter = afterCs.content && afterCs.content !== 'none';
        const aTop = hasAfter ? parseFloat(afterCs.top) || 0 : 0;
        const aBottom = hasAfter ? parseFloat(afterCs.bottom) || 0 : 0;
        const aLeft = hasAfter ? parseFloat(afterCs.left) || 0 : 0;
        const aRight = hasAfter ? parseFloat(afterCs.right) || 0 : 0;

        const rawLeft = Math.min(r.left, r.left + bl + aLeft);
        const rawRight = Math.max(r.right, r.right - br - aRight);
        const rawTop = Math.min(r.top, r.top + bt + aTop);
        const rawBottom = Math.max(r.bottom, r.bottom - bb - aBottom);

        // Intersect with viewport bounds first
        const viewW = window.innerWidth || document.documentElement.clientWidth;
        const viewH = window.innerHeight || document.documentElement.clientHeight;
        let visLeft = Math.max(rawLeft, 0);
        let visRight = Math.min(rawRight, viewW);
        let visTop = Math.max(rawTop, 0);
        let visBottom = Math.min(rawBottom, viewH);

        let clippedByAncestor = false;
        let ancestor = el.parentElement;
        while (ancestor && ancestor !== document.body && ancestor !== document.documentElement) {
          const acs = window.getComputedStyle(ancestor);
          const clipsX = CLIP_OVERFLOWS.has(acs.overflowX) || CLIP_OVERFLOWS.has(acs.overflow);
          const clipsY = CLIP_OVERFLOWS.has(acs.overflowY) || CLIP_OVERFLOWS.has(acs.overflow);
          if (clipsX || clipsY) {
            const ar = ancestor.getBoundingClientRect();
            if (clipsX) {
              const nextLeft = Math.max(visLeft, ar.left);
              const nextRight = Math.min(visRight, ar.right);
              if (nextLeft > rawLeft + 0.5 || nextRight < rawRight - 0.5) {
                clippedByAncestor = true;
              }
              visLeft = nextLeft;
              visRight = nextRight;
            }
            if (clipsY) {
              const nextTop = Math.max(visTop, ar.top);
              const nextBottom = Math.min(visBottom, ar.bottom);
              if (nextTop > rawTop + 0.5 || nextBottom < rawBottom - 0.5) {
                clippedByAncestor = true;
              }
              visTop = nextTop;
              visBottom = nextBottom;
            }
          }
          ancestor = ancestor.parentElement;
        }

        const hitW = Math.max(0, visRight - visLeft);
        const hitH = Math.max(0, visBottom - visTop);
        return {
          r,
          rawLeft,
          rawRight,
          rawTop,
          rawBottom,
          visLeft,
          visRight,
          visTop,
          visBottom,
          hitW,
          hitH,
          clippedByAncestor,
        };
      };

      const isDescendantOrSelf = (root: HTMLElement, hit: Element | null): boolean => {
        if (!hit) return false;
        return root === hit || root.contains(hit);
      };

      const getClearDocumentBand = (): { top: number; bottom: number } => {
        const viewH = window.innerHeight || document.documentElement.clientHeight;
        let top = 0;
        let bottom = viewH;
        const nav = document.querySelector('nav') as HTMLElement | null;
        if (nav) {
          const ncs = window.getComputedStyle(nav);
          if (ncs.display !== 'none' && (ncs.position === 'sticky' || ncs.position === 'fixed')) {
            top = Math.max(top, nav.getBoundingClientRect().bottom);
          }
        }
        const botNav = document.querySelector('.fixed.bottom-0') as HTMLElement | null;
        if (botNav) {
          const bcs = window.getComputedStyle(botNav);
          if (bcs.display !== 'none') {
            bottom = Math.min(bottom, botNav.getBoundingClientRect().top);
          }
        }
        return { top, bottom };
      };

      const initialScrollY = window.scrollY;
      const savedContainerScrolls = new Map<HTMLElement, { top: number; left: number }>();

      const scrollReachableAncestorsForEl = (el: HTMLElement) => {
        let anc = el.parentElement;
        while (anc && anc !== document.body && anc !== document.documentElement) {
          const acs = window.getComputedStyle(anc);
          const canScrollY =
            (acs.overflowY === 'auto' || acs.overflowY === 'scroll') &&
            anc.scrollHeight > anc.clientHeight + 1;
          const canScrollX =
            (acs.overflowX === 'auto' || acs.overflowX === 'scroll') &&
            anc.scrollWidth > anc.clientWidth + 1;
          if (canScrollY || canScrollX) {
            if (!savedContainerScrolls.has(anc)) {
              savedContainerScrolls.set(anc, { top: anc.scrollTop, left: anc.scrollLeft });
            }
            const ar = anc.getBoundingClientRect();
            const er = el.getBoundingClientRect();
            if (canScrollY && (er.top < ar.top + 1 || er.bottom > ar.bottom - 1)) {
              const deltaY = er.top + er.height / 2 - (ar.top + ar.height / 2);
              anc.scrollTop += deltaY;
            }
            if (canScrollX && (er.left < ar.left + 1 || er.right > ar.right - 1)) {
              const deltaX = er.left + er.width / 2 - (ar.left + ar.width / 2);
              anc.scrollLeft += deltaX;
            }
          }
          anc = anc.parentElement;
        }
      };

      for (const el of candidates) {
        if ((el as HTMLButtonElement).disabled) continue;
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') continue;
        const r0 = el.getBoundingClientRect();
        if (r0.width === 0 || r0.height === 0) continue;

        const testId = el.getAttribute('data-testid') || '';
        const ariaLabel = el.getAttribute('aria-label') || '';
        const labelText = getElementLabel(el);

        // Approved exception 1: Narrow 7-column Calendar day cells below 340px
        if (!explicitRoot && vw < 340 && testId.startsWith('calendar-day-')) continue;

        const layer = el.closest('[role="dialog"]')
          ? 'dialog'
          : el.closest('nav')
            ? 'top-nav'
            : el.id.startsWith('mobile-nav-item-')
              ? 'bottom-nav'
              : 'main';

        // If auditing a full document page, scroll reachable scroll containers and main document
        // so scrolled-away controls can be inspected cleanly in view, while still catching
        // undersized scrollports, overflow:hidden/clip clipping, and horizontal overflow.
        if (scrollDoc) {
          scrollReachableAncestorsForEl(el);
          if (layer === 'main') {
            const band = getClearDocumentBand();
            const rCurr = el.getBoundingClientRect();
            if (rCurr.top < band.top + 4 || rCurr.bottom > band.bottom - 4) {
              const bandCenter = (band.top + band.bottom) / 2;
              const docCenter = rCurr.top + window.scrollY + rCurr.height / 2;
              const nextScrollY = Math.max(0, Math.round(docCenter - bandCenter));
              if (Math.abs(nextScrollY - window.scrollY) > 1) {
                window.scrollTo({ top: nextScrollY, left: 0, behavior: 'instant' as ScrollBehavior });
              }
            }
          }
        }

        const box = computeClippedHitBox(el);

        // Fail explicitly when clipped to zero (<= 1px visible width or height)
        if (box.hitW <= 1 || box.hitH <= 1) {
          results.push({
            desc: labelText,
            reason: `clipped-to-zero visible region (${Math.round(box.hitW * 10) / 10}x${Math.round(box.hitH * 10) / 10}px <= 1px${box.clippedByAncestor ? ', ancestor-clipped' : ', viewport-clipped'})`,
            visualW: Math.round(box.r.width * 10) / 10,
            visualH: Math.round(box.r.height * 10) / 10,
            hitW: Math.round(box.hitW * 10) / 10,
            hitH: Math.round(box.hitH * 10) / 10,
            tag: el.tagName.toLowerCase(),
          });
          continue;
        }

        if (!scrollDoc || layer !== 'main') {
          trackedHitBoxes.push({
            el,
            desc: labelText,
            layer,
            hitLeft: box.visLeft,
            hitRight: box.visRight,
            hitTop: box.visTop,
            hitBottom: box.visBottom,
          });
        }

        const tag = el.tagName.toLowerCase();
        const inputType = el.getAttribute('type') || 'text';
        const isTextEntry =
          tag === 'textarea' ||
          (tag === 'input' && inputType !== 'checkbox' && inputType !== 'radio');
        const minRequiredH = isTextEntry ? (label === 'SessionView' ? 47.5 : 39.5) : 43.5;

        const isExplainException = ariaLabel.startsWith('Explain ');
        if (box.hitW < 43.5 || box.hitH < (isExplainException ? 43.5 : minRequiredH)) {
          results.push({
            desc: labelText,
            reason: `hit-box ${Math.round(box.hitW * 10) / 10}x${Math.round(box.hitH * 10) / 10} < 44x${isExplainException ? 44 : minRequiredH}`,
            visualW: Math.round(box.r.width * 10) / 10,
            visualH: Math.round(box.r.height * 10) / 10,
            hitW: Math.round(box.hitW * 10) / 10,
            hitH: Math.round(box.hitH * 10) / 10,
            tag,
          });
        }

        // Check real occlusion / hit-target coverage via elementFromPoint / elementsFromPoint.
        // Adjust corner insets to stay inside actual CSS border-radius (both self rounded-full and
        // flush rounded overflow:hidden parent Cards such as ManageView configuration list).
        const viewW = window.innerWidth || document.documentElement.clientWidth;
        const viewH = window.innerHeight || document.documentElement.clientHeight;
        let cornerRadius = parseFloat(cs.borderTopLeftRadius) || 0;
        let radAnc = el.parentElement;
        while (radAnc && radAnc !== document.body && radAnc !== document.documentElement) {
          const racs = window.getComputedStyle(radAnc);
          const isClip =
            CLIP_OVERFLOWS.has(racs.overflow) ||
            CLIP_OVERFLOWS.has(racs.overflowX) ||
            CLIP_OVERFLOWS.has(racs.overflowY);
          if (isClip) {
            const rar = radAnc.getBoundingClientRect();
            const touchesTopOrBottom =
              Math.abs(box.visTop - rar.top) <= 3 || Math.abs(box.visBottom - rar.bottom) <= 3;
            const touchesLeftOrRight =
              Math.abs(box.visLeft - rar.left) <= 3 || Math.abs(box.visRight - rar.right) <= 3;
            if (touchesTopOrBottom && touchesLeftOrRight) {
              cornerRadius = Math.max(
                cornerRadius,
                parseFloat(racs.borderTopLeftRadius) || 0,
                parseFloat(racs.borderBottomLeftRadius) || 0
              );
            }
          }
          radAnc = radAnc.parentElement;
        }
        cornerRadius = Math.min(cornerRadius, box.r.width / 2, box.r.height / 2);
        const cornerPad = cornerRadius > 4 ? Math.ceil(cornerRadius * (1 - Math.SQRT1_2)) + 3 : 3;
        const insetX = Math.min(box.hitW * 0.35, Math.max(2, cornerPad));
        const insetY = Math.min(box.hitH * 0.35, Math.max(2, cornerPad));
        const cardInsetX = Math.min(4, Math.max(1, box.hitW * 0.15));
        const cardInsetY = Math.min(4, Math.max(1, box.hitH * 0.15));

        const cx = Math.min(viewW - 1, Math.max(0, (box.visLeft + box.visRight) / 2));
        const cy = Math.min(viewH - 1, Math.max(0, (box.visTop + box.visBottom) / 2));
        const x1 = Math.min(viewW - 1, Math.max(0, box.visLeft + insetX));
        const x2 = Math.min(viewW - 1, Math.max(0, box.visRight - insetX));
        const y1 = Math.min(viewH - 1, Math.max(0, box.visTop + insetY));
        const y2 = Math.min(viewH - 1, Math.max(0, box.visBottom - insetY));

        const samplePoints: Array<[number, number]> = [
          [cx, cy],
          [cx, Math.min(viewH - 1, Math.max(0, box.visTop + cardInsetY))],
          [cx, Math.min(viewH - 1, Math.max(0, box.visBottom - cardInsetY))],
          [Math.min(viewW - 1, Math.max(0, box.visLeft + cardInsetX)), cy],
          [Math.min(viewW - 1, Math.max(0, box.visRight - cardInsetX)), cy],
          [x1, y1],
          [x2, y1],
          [x1, y2],
          [x2, y2],
        ];

        for (const [px, py] of samplePoints) {
          const topHit = document.elementFromPoint(px, py);
          const stack = document.elementsFromPoint(px, py);
          if (!isDescendantOrSelf(el, topHit)) {
            const topHtmlEl = topHit as HTMLElement | null;
            const blockerDesc = topHtmlEl
              ? getElementLabel(topHtmlEl) || topHtmlEl.tagName.toLowerCase()
              : 'null';
            const inStack = stack.some((node) => isDescendantOrSelf(el, node));
            results.push({
              desc: labelText,
              reason: `occluded at (${Math.round(px)}, ${Math.round(py)}) by ${blockerDesc}${inStack ? ' (behind foreground element)' : ' (element absent from hit stack)'}`,
              visualW: Math.round(box.r.width * 10) / 10,
              visualH: Math.round(box.r.height * 10) / 10,
              hitW: Math.round(box.hitW * 10) / 10,
              hitH: Math.round(box.hitH * 10) / 10,
              tag: 'occlusion',
            });
            break;
          }
        }
      }

      if (scrollDoc) {
        for (const [anc, pos] of savedContainerScrolls.entries()) {
          anc.scrollTop = pos.top;
          anc.scrollLeft = pos.left;
        }
        if (Math.abs(window.scrollY - initialScrollY) > 1) {
          window.scrollTo({ top: initialScrollY, left: 0, behavior: 'instant' as ScrollBehavior });
        }
      }

      // Check same-layer overlapping hit regions without scrolling drift (measure all controls at rest position)
      const restBoxes: Array<{
        el: HTMLElement;
        desc: string;
        layer: string;
        hitLeft: number;
        hitRight: number;
        hitTop: number;
        hitBottom: number;
      }> = [];
      for (const el of candidates) {
        if ((el as HTMLButtonElement).disabled) continue;
        const cs = window.getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const testId = el.getAttribute('data-testid') || '';
        if (!explicitRoot && vw < 340 && testId.startsWith('calendar-day-')) continue;
        const layer = el.closest('[role="dialog"]')
          ? 'dialog'
          : el.closest('nav')
            ? 'top-nav'
            : el.id.startsWith('mobile-nav-item-')
              ? 'bottom-nav'
              : 'main';
        if (!scrollDoc && layer !== 'main') continue;

        const bl = parseFloat(cs.borderLeftWidth) || 0;
        const br = parseFloat(cs.borderRightWidth) || 0;
        const bt = parseFloat(cs.borderTopWidth) || 0;
        const bb = parseFloat(cs.borderBottomWidth) || 0;
        const afterCs = window.getComputedStyle(el, '::after');
        const hasAfter = afterCs.content && afterCs.content !== 'none';
        const aTop = hasAfter ? parseFloat(afterCs.top) || 0 : 0;
        const aBottom = hasAfter ? parseFloat(afterCs.bottom) || 0 : 0;
        const aLeft = hasAfter ? parseFloat(afterCs.left) || 0 : 0;
        const aRight = hasAfter ? parseFloat(afterCs.right) || 0 : 0;

        let left = Math.min(r.left, r.left + bl + aLeft);
        let right = Math.max(r.right, r.right - br - aRight);
        let top = Math.min(r.top, r.top + bt + aTop);
        let bottom = Math.max(r.bottom, r.bottom - bb - aBottom);

        let anc = el.parentElement;
        while (anc && anc !== document.body && anc !== document.documentElement) {
          const acs = window.getComputedStyle(anc);
          const clipsX = CLIP_OVERFLOWS.has(acs.overflowX) || CLIP_OVERFLOWS.has(acs.overflow);
          const clipsY = CLIP_OVERFLOWS.has(acs.overflowY) || CLIP_OVERFLOWS.has(acs.overflow);
          if (clipsX || clipsY) {
            const ar = anc.getBoundingClientRect();
            if (clipsX) {
              left = Math.max(left, ar.left);
              right = Math.min(right, ar.right);
            }
            if (clipsY) {
              top = Math.max(top, ar.top);
              bottom = Math.min(bottom, ar.bottom);
            }
          }
          anc = anc.parentElement;
        }
        if (right - left <= 1 || bottom - top <= 1) continue;
        restBoxes.push({
          el,
          desc: getElementLabel(el),
          layer,
          hitLeft: left,
          hitRight: right,
          hitTop: top,
          hitBottom: bottom,
        });
      }

      const pairSource = scrollDoc ? restBoxes : trackedHitBoxes;
      for (let i = 0; i < pairSource.length; i++) {
        const a = pairSource[i];
        for (let j = i + 1; j < pairSource.length; j++) {
          const b = pairSource[j];
          if (a.layer !== b.layer) continue;
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
          const overlapX = Math.min(a.hitRight, b.hitRight) - Math.max(a.hitLeft, b.hitLeft);
          const overlapY = Math.min(a.hitBottom, b.hitBottom) - Math.max(a.hitTop, b.hitTop);
          if (overlapX > 1 && overlapY > 1) {
            results.push({
              desc: `${a.desc} <-> ${b.desc}`,
              reason: `hit-overlap ${Math.round(overlapX * 10) / 10}x${Math.round(overlapY * 10) / 10}px`,
              visualW: Math.round(overlapX * 10) / 10,
              visualH: Math.round(overlapY * 10) / 10,
              hitW: Math.round(overlapX * 10) / 10,
              hitH: Math.round(overlapY * 10) / 10,
              tag: 'overlap',
            });
          }
        }
      }

      return results;
    },
    {
      vw: width,
      label: surfaceLabel,
      rootSel: rootSelector ?? null,
      scrollDoc: autoScrollDocument,
    }
  );
}

export async function auditMobileInteractiveControls(
  page: Page,
  surfaceLabel: string,
  width: number,
  failures: SurfaceMobileAuditFailure[],
  options: MobileControlAuditOptions = {}
): Promise<void> {
  const violations = await evaluateMobileInteractiveControls(page, surfaceLabel, width, options);
  if (violations.length > 0) {
    failures.push({ surface: surfaceLabel, width, violations });
  }
}
