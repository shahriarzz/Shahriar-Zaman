import { expect, Page } from '@playwright/test';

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

/**
 * Evaluates interactive mobile controls without scroll-clipping compensation:
 * - Intersects the interactive hit region against padding-box clipping ancestors
 *   (including body-level overflow clipping when applicable) AND viewport bounds.
 * - Does NOT clip `position: fixed` descendants against non-containing overflow ancestors.
 * - Includes `::before` and `::after` pseudo-elements ONLY when they actually exist
 *   and receive pointer events (`pointerEvents !== 'none'`).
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

      const isFixedContainingBlock = (ancestor: HTMLElement, acs: CSSStyleDeclaration): boolean => {
        if (acs.transform && acs.transform !== 'none') return true;
        if (acs.perspective && acs.perspective !== 'none') return true;
        if (acs.filter && acs.filter !== 'none') return true;
        if (acs.backdropFilter && acs.backdropFilter !== 'none') return true;
        const contain = acs.contain || '';
        if (/\b(layout|paint|strict|content)\b/.test(contain)) return true;
        const willChange = acs.willChange || '';
        if (/\b(transform|perspective|filter|backdrop-filter)\b/.test(willChange)) return true;
        return ancestor === document.documentElement;
      };

      const getPaddingBox = (el: HTMLElement, cs: CSSStyleDeclaration) => {
        const r = el.getBoundingClientRect();
        const bl = parseFloat(cs.borderLeftWidth) || 0;
        const br = parseFloat(cs.borderRightWidth) || 0;
        const bt = parseFloat(cs.borderTopWidth) || 0;
        const bb = parseFloat(cs.borderBottomWidth) || 0;
        return {
          left: r.left + bl,
          right: r.right - br,
          top: r.top + bt,
          bottom: r.bottom - bb,
        };
      };

      const STRICT_PX_RE = /^-?(?:\d+\.?\d*|\.\d+)px$/i;
      const STRICT_PCT_RE = /^(-?(?:\d+\.?\d*|\.\d+))%$/;

      const resolveCssLengthPx = (
        rawValue: string,
        basisPx: number
      ): { ok: boolean; px?: number; raw?: string } => {
        const trimmed = rawValue.trim();
        if (trimmed === '0') return { ok: true, px: 0 };
        if (STRICT_PX_RE.test(trimmed)) {
          return { ok: true, px: parseFloat(trimmed) };
        }
        const pctMatch = STRICT_PCT_RE.exec(trimmed);
        if (pctMatch) {
          return { ok: true, px: (parseFloat(pctMatch[1]) / 100) * basisPx };
        }
        return { ok: false, raw: trimmed };
      };

      const findFixedContainingBlockForPseudo = (
        el: HTMLElement,
        viewW: number,
        viewH: number
      ): {
        box: { left: number; right: number; top: number; bottom: number };
        clipFrom: HTMLElement | null;
      } => {
        let node: HTMLElement | null = el;
        while (node && node !== document.documentElement) {
          const ncs = window.getComputedStyle(node);
          if (isFixedContainingBlock(node, ncs)) {
            return {
              box: getPaddingBox(node, ncs),
              clipFrom: node,
            };
          }
          node = node.parentElement;
        }
        return {
          box: { left: 0, right: viewW, top: 0, bottom: viewH },
          clipFrom: null,
        };
      };

      const applyAncestorClips = (
        rect: { left: number; right: number; top: number; bottom: number },
        startAncestor: HTMLElement | null,
        startInFixedPhase: boolean,
        viewW: number,
        viewH: number
      ) => {
        let visLeft = Math.max(rect.left, 0);
        let visRight = Math.min(rect.right, viewW);
        let visTop = Math.max(rect.top, 0);
        let visBottom = Math.min(rect.bottom, viewH);
        let clippedByAncestor = false;
        let isFixedPhase = startInFixedPhase;
        let ancestor = startAncestor;

        while (ancestor && ancestor !== document.documentElement) {
          const acs = window.getComputedStyle(ancestor);

          if (isFixedPhase) {
            if (!isFixedContainingBlock(ancestor, acs)) {
              ancestor = ancestor.parentElement;
              continue;
            }
            isFixedPhase = false;
          }

          const clipsX = CLIP_OVERFLOWS.has(acs.overflowX) || CLIP_OVERFLOWS.has(acs.overflow);
          const clipsY = CLIP_OVERFLOWS.has(acs.overflowY) || CLIP_OVERFLOWS.has(acs.overflow);
          if (clipsX || clipsY) {
            const clipRect = getPaddingBox(ancestor, acs);
            if (clipsX) {
              const nextLeft = Math.max(visLeft, clipRect.left);
              const nextRight = Math.min(visRight, clipRect.right);
              if (nextLeft > rect.left + 0.5 || nextRight < rect.right - 0.5) {
                clippedByAncestor = true;
              }
              visLeft = nextLeft;
              visRight = nextRight;
            }
            if (clipsY) {
              const nextTop = Math.max(visTop, clipRect.top);
              const nextBottom = Math.min(visBottom, clipRect.bottom);
              if (nextTop > rect.top + 0.5 || nextBottom < rect.bottom - 0.5) {
                clippedByAncestor = true;
              }
              visTop = nextTop;
              visBottom = nextBottom;
            }
          }

          if (acs.position === 'fixed') {
            isFixedPhase = true;
          }
          ancestor = ancestor.parentElement;
        }

        return { visLeft, visRight, visTop, visBottom, clippedByAncestor };
      };

      const resolvePointerPseudoRect = (
        el: HTMLElement,
        pseudo: '::before' | '::after',
        paddingBox: { left: number; right: number; top: number; bottom: number },
        viewW: number,
        viewH: number
      ): {
        rect?: { left: number; right: number; top: number; bottom: number };
        isFixed?: boolean;
        clipFrom?: HTMLElement | null;
        diagnostic?: string;
      } => {
        const pcs = window.getComputedStyle(el, pseudo);
        const content = pcs.content;
        if (!content || content === 'none' || content === 'normal') return {};
        if (pcs.display === 'none' || pcs.visibility === 'hidden' || pcs.pointerEvents === 'none') return {};
        if (pcs.position !== 'absolute' && pcs.position !== 'fixed') return {};

        const isFixed = pcs.position === 'fixed';
        const containing = isFixed
          ? findFixedContainingBlockForPseudo(el, viewW, viewH)
          : { box: paddingBox, clipFrom: el.parentElement };
        const refBox = containing.box;
        const refW = Math.max(0, refBox.right - refBox.left);
        const refH = Math.max(0, refBox.bottom - refBox.top);

        const hasTop = pcs.top !== 'auto' && pcs.top !== '';
        const hasBottom = pcs.bottom !== 'auto' && pcs.bottom !== '';
        const hasLeft = pcs.left !== 'auto' && pcs.left !== '';
        const hasRight = pcs.right !== 'auto' && pcs.right !== '';
        const hasWidth = pcs.width !== 'auto' && pcs.width !== '';
        const hasHeight = pcs.height !== 'auto' && pcs.height !== '';

        const unsupported: string[] = [];
        const resolveProp = (name: string, val: string, basis: number): number | null => {
          const parsed = resolveCssLengthPx(val, basis);
          if (parsed.ok && parsed.px !== undefined) return parsed.px;
          unsupported.push(`${name}=${parsed.raw ?? val}`);
          return null;
        };

        const topOffset = hasTop ? resolveProp('top', pcs.top, refH) : null;
        const bottomOffset = hasBottom ? resolveProp('bottom', pcs.bottom, refH) : null;
        const leftOffset = hasLeft ? resolveProp('left', pcs.left, refW) : null;
        const rightOffset = hasRight ? resolveProp('right', pcs.right, refW) : null;
        const widthPx = hasWidth ? resolveProp('width', pcs.width, refW) : null;
        const heightPx = hasHeight ? resolveProp('height', pcs.height, refH) : null;

        if (unsupported.length > 0) {
          return {
            diagnostic: `excluded ${pseudo} pseudo-element due to unsupported geometry (${unsupported.join(', ')})`,
          };
        }

        const pLeft =
          leftOffset !== null
            ? refBox.left + leftOffset
            : rightOffset !== null && widthPx !== null
              ? refBox.right - rightOffset - widthPx
              : refBox.left;
        const pRight =
          rightOffset !== null
            ? refBox.right - rightOffset
            : leftOffset !== null && widthPx !== null
              ? refBox.left + leftOffset + widthPx
              : widthPx !== null
                ? pLeft + widthPx
                : refBox.right;
        const pTop =
          topOffset !== null
            ? refBox.top + topOffset
            : bottomOffset !== null && heightPx !== null
              ? refBox.bottom - bottomOffset - heightPx
              : refBox.top;
        const pBottom =
          bottomOffset !== null
            ? refBox.bottom - bottomOffset
            : topOffset !== null && heightPx !== null
              ? refBox.top + topOffset + heightPx
              : heightPx !== null
                ? pTop + heightPx
                : refBox.bottom;

        return {
          rect: { left: pLeft, right: pRight, top: pTop, bottom: pBottom },
          isFixed,
          clipFrom: containing.clipFrom,
        };
      };

      const computeClippedHitBox = (el: HTMLElement) => {
        const r = el.getBoundingClientRect();
        const cs = window.getComputedStyle(el);
        const paddingBox = getPaddingBox(el, cs);
        const viewW = window.innerWidth || document.documentElement.clientWidth;
        const viewH = window.innerHeight || document.documentElement.clientHeight;
        const pseudoDiagnostics: string[] = [];

        const baseClipped = applyAncestorClips(
          { left: r.left, right: r.right, top: r.top, bottom: r.bottom },
          el.parentElement,
          cs.position === 'fixed',
          viewW,
          viewH
        );

        let rawLeft = r.left;
        let rawRight = r.right;
        let rawTop = r.top;
        let rawBottom = r.bottom;
        let visLeft = baseClipped.visLeft;
        let visRight = baseClipped.visRight;
        let visTop = baseClipped.visTop;
        let visBottom = baseClipped.visBottom;
        let clippedByAncestor = baseClipped.clippedByAncestor;

        for (const pseudo of ['::before', '::after'] as const) {
          const pseudoResult = resolvePointerPseudoRect(el, pseudo, paddingBox, viewW, viewH);
          if (pseudoResult.diagnostic) {
            pseudoDiagnostics.push(pseudoResult.diagnostic);
            continue;
          }
          if (!pseudoResult.rect) continue;

          rawLeft = Math.min(rawLeft, pseudoResult.rect.left);
          rawRight = Math.max(rawRight, pseudoResult.rect.right);
          rawTop = Math.min(rawTop, pseudoResult.rect.top);
          rawBottom = Math.max(rawBottom, pseudoResult.rect.bottom);

          const pseudoClipped = applyAncestorClips(
            pseudoResult.rect,
            pseudoResult.isFixed ? pseudoResult.clipFrom ?? null : el.parentElement,
            Boolean(pseudoResult.isFixed) ? false : cs.position === 'fixed',
            viewW,
            viewH
          );
          if (pseudoClipped.visRight > pseudoClipped.visLeft && pseudoClipped.visBottom > pseudoClipped.visTop) {
            const baseHasArea = visRight > visLeft && visBottom > visTop;
            if (baseHasArea) {
              visLeft = Math.min(visLeft, pseudoClipped.visLeft);
              visRight = Math.max(visRight, pseudoClipped.visRight);
              visTop = Math.min(visTop, pseudoClipped.visTop);
              visBottom = Math.max(visBottom, pseudoClipped.visBottom);
            } else {
              visLeft = pseudoClipped.visLeft;
              visRight = pseudoClipped.visRight;
              visTop = pseudoClipped.visTop;
              visBottom = pseudoClipped.visBottom;
            }
          }
          clippedByAncestor = clippedByAncestor || pseudoClipped.clippedByAncestor;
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
          pseudoDiagnostics,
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
        if (window.getComputedStyle(el).position === 'fixed') return;
        let anc = el.parentElement;
        while (anc && anc !== document.body && anc !== document.documentElement) {
          const acs = window.getComputedStyle(anc);
          if (acs.position === 'fixed') break;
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
            const ar = getPaddingBox(anc, acs);
            const er = el.getBoundingClientRect();
            if (canScrollY && (er.top < ar.top + 1 || er.bottom > ar.bottom - 1)) {
              const deltaY = er.top + er.height / 2 - (ar.top + (ar.bottom - ar.top) / 2);
              anc.scrollTop += deltaY;
            }
            if (canScrollX && (er.left < ar.left + 1 || er.right > ar.right - 1)) {
              const deltaX = er.left + er.width / 2 - (ar.left + (ar.right - ar.left) / 2);
              anc.scrollLeft += deltaX;
            }
          }
          anc = anc.parentElement;
        }
      };

      const getLayer = (el: HTMLElement): string =>
        el.closest('[role="dialog"]')
          ? 'dialog'
          : el.closest('nav')
            ? 'top-nav'
            : el.id.startsWith('mobile-nav-item-')
              ? 'bottom-nav'
              : 'main';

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

        const layer = getLayer(el);

        if (scrollDoc) {
          scrollReachableAncestorsForEl(el);
          if (layer === 'main' && cs.position !== 'fixed') {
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

        for (const diagnostic of box.pseudoDiagnostics) {
          results.push({
            desc: labelText,
            reason: diagnostic,
            visualW: Math.round(box.r.width * 10) / 10,
            visualH: Math.round(box.r.height * 10) / 10,
            hitW: Math.round(box.hitW * 10) / 10,
            hitH: Math.round(box.hitH * 10) / 10,
            tag: 'unsupported-pseudo-geometry',
          });
        }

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
            const rar = getPaddingBox(radAnc, racs);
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

      // Check same-layer overlapping hit regions reusing computeClippedHitBox() directly
      const restBoxes: Array<{
        el: HTMLElement;
        desc: string;
        layer: string;
        hitLeft: number;
        hitRight: number;
        hitTop: number;
        hitBottom: number;
      }> = [];
      if (scrollDoc) {
        for (const el of candidates) {
          if ((el as HTMLButtonElement).disabled) continue;
          const cs = window.getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden' || cs.pointerEvents === 'none') continue;
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const testId = el.getAttribute('data-testid') || '';
          if (!explicitRoot && vw < 340 && testId.startsWith('calendar-day-')) continue;
          const box = computeClippedHitBox(el);
          if (box.hitW <= 1 || box.hitH <= 1) continue;
          restBoxes.push({
            el,
            desc: getElementLabel(el),
            layer: getLayer(el),
            hitLeft: box.visLeft,
            hitRight: box.visRight,
            hitTop: box.visTop,
            hitBottom: box.visBottom,
          });
        }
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
