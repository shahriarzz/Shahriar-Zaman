import { expect, Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { getContrastRatio, RgbTuple } from '../../src/utils/colorContrast';
import { waitForAnimationsToSettle } from './stabilization';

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
    const phStyle = window.getComputedStyle(el, '::placeholder');
    const phColorStr = phStyle.color;
    const rawPhOpacity = Number.parseFloat(phStyle.opacity);
    const phOpacity = Number.isFinite(rawPhOpacity)
      ? Math.min(1, Math.max(0, rawPhOpacity))
      : 1;
    phCtx.globalAlpha = phOpacity;
    phCtx.fillStyle = phColorStr;
    phCtx.fillRect(0, 0, 1, 1);
    phCtx.globalAlpha = 1;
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
      phOpacity,
      bgRgb: bgRgb as RgbTuple,
      phRgb: phRgb as RgbTuple,
      textRgb: textRgb as RgbTuple,
    };
  }, selector);

  if (!colors) return null;
  return {
    phColorStr: colors.phColorStr,
    phOpacity: colors.phOpacity,
    bgRgb: colors.bgRgb,
    phRgb: colors.phRgb,
    phContrast: getContrastRatio(colors.bgRgb, colors.phRgb),
    textContrast: getContrastRatio(colors.bgRgb, colors.textRgb),
  };
}
