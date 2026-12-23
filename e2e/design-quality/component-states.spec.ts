import { test, expect } from '@playwright/test';
import { gotoCleanApp } from '../helpers/emulatorE2E';
import { installFrozenClock, seedDeterministicTrainingHistory, waitForAnimationsToSettle } from './fixtures';
import {
  assertMinTouchTarget,
  clickPrimaryTab,
  completeAllSetsInActiveSession,
  measurePlaceholderAndTextContrast,
  waitForDialogReady,
} from './helpers';

test.describe('@design-quality Component States, Contrast, Layering & 48dp Hit Targets', () => {
  test.beforeEach(async ({ page }) => {
    await installFrozenClock(page);
    await gotoCleanApp(page);
    await waitForAnimationsToSettle(page);
  });

  test('verifies real-browser Input (standard & filled) and Textarea placeholder contrast (>=4.5:1) and entered-text legibility', async ({
    page,
  }) => {
    await seedDeterministicTrainingHistory(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await clickPrimaryTab(page, 'history');
    const historySearchContrast = await measurePlaceholderAndTextContrast(page, 'input[placeholder*="Search date"]');
    expect(historySearchContrast).toBeTruthy();
    expect(historySearchContrast!.phContrast).toBeGreaterThanOrEqual(4.5);
    expect(historySearchContrast!.textContrast).toBeGreaterThan(historySearchContrast!.phContrast);

    try {
      await page.evaluate(() => {
        (window as any).__GAINLOG_E2E__?.ui?.mountFilledInputProbe('Filled placeholder');
      });
      await expect(page.getByTestId('e2e-filled-input-probe')).toBeVisible();
      const filledInputContrast = await measurePlaceholderAndTextContrast(
        page,
        '[data-testid="e2e-filled-input-probe"]'
      );
      expect(filledInputContrast).toBeTruthy();
      expect(filledInputContrast!.phContrast).toBeGreaterThanOrEqual(4.5);
      expect(filledInputContrast!.textContrast).toBeGreaterThan(filledInputContrast!.phContrast);
    } finally {
      await page.evaluate(() => {
        (window as any).__GAINLOG_E2E__?.ui?.unmountUiProbes();
      });
    }

    await clickPrimaryTab(page, 'manage');
    await page.getByRole('button', { name: 'Edit Program' }).click();
    await page.getByTestId('cycle-slot-1').getByRole('button', { name: 'Open Routine' }).click();
    await page.locator('button[aria-controls^="workout-ex-panel-"]').first().click();
    await page.getByRole('button', { name: /Edit Prescription/i }).first().click();
    const textareaContrast = await measurePlaceholderAndTextContrast(page, 'textarea');
    expect(textareaContrast).toBeTruthy();
    expect(textareaContrast!.phContrast).toBeGreaterThanOrEqual(4.5);
    expect(textareaContrast!.textContrast).toBeGreaterThan(textareaContrast!.phContrast);
  });

  test('detects ::placeholder opacity reduction (50%) as failing WCAG 4.5:1 contrast while default zinc-400 passes', async ({
    page,
  }) => {
    await seedDeterministicTrainingHistory(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await clickPrimaryTab(page, 'history');
    const selector = 'input[placeholder*="Search date"]';
    await expect(page.locator(selector)).toBeVisible();

    const baseline = await measurePlaceholderAndTextContrast(page, selector);
    expect(baseline).toBeTruthy();
    expect(baseline!.phOpacity).toBeCloseTo(1, 2);
    expect(baseline!.phContrast).toBeGreaterThanOrEqual(4.5);

    const styleId = 'e2e-placeholder-opacity-regression';
    try {
      await page.evaluate(
        ({ sel, id }) => {
          const style = document.createElement('style');
          style.id = id;
          style.textContent = `${sel}::placeholder { opacity: 0.5 !important; }`;
          document.head.appendChild(style);
        },
        { sel: selector, id: styleId }
      );

      const dimmed = await measurePlaceholderAndTextContrast(page, selector);
      expect(dimmed).toBeTruthy();
      expect(dimmed!.phOpacity).toBeCloseTo(0.5, 2);
      expect(dimmed!.phContrast).toBeLessThan(baseline!.phContrast);
      expect(dimmed!.phContrast).toBeLessThan(4.5);
    } finally {
      await page.evaluate((id) => {
        document.getElementById(id)?.remove();
      }, styleId);
    }

    const restored = await measurePlaceholderAndTextContrast(page, selector);
    expect(restored).toBeTruthy();
    expect(restored!.phOpacity).toBeCloseTo(1, 2);
    expect(restored!.phContrast).toBeGreaterThanOrEqual(4.5);
  });

  test('verifies overlay/dialog frame-0 z-layering, WorkoutEditor & SessionView 48dp hit expansion, and elementFromPoint separation', async ({
    page,
  }) => {
    await seedDeterministicTrainingHistory(page);
    await page.setViewportSize({ width: 360, height: 844 });
    await clickPrimaryTab(page, 'manage');

    await page.getByRole('button', { name: /Privacy Policy & Data Safety/i }).click();
    const layeringCheck = await page.evaluate(async () => {
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const topEl = document.elementFromPoint(180, 20);
      const botEl = document.elementFromPoint(180, 815);
      return {
        hasDialog: Boolean(document.querySelector('[role="dialog"]')),
        topHitNav: Boolean(topEl?.closest('nav')),
        botHitMobileBar: Boolean(botEl?.closest('.fixed.bottom-0')),
      };
    });
    expect(layeringCheck.hasDialog).toBe(true);
    expect(layeringCheck.topHitNav, 'Dialog backdrop must cover sticky top nav').toBe(false);
    expect(layeringCheck.botHitMobileBar, 'Dialog backdrop must cover mobile bottom bar').toBe(false);
    await waitForDialogReady(page);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.locator('button.group\\/sync').click();
    await expect(page.locator('#cloud-status-popover')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#cloud-status-popover')).toHaveCount(0);

    for (const tab of ['dashboard', 'history', 'analytics', 'manage'] as const) {
      await assertMinTouchTarget(page, `#mobile-nav-item-${tab}`, `Mobile bottom nav ${tab} (48dp)`, 48);
    }
    await assertMinTouchTarget(page, 'button.group\\/sync', 'Header sync trigger (48dp)', 48);

    await page.getByRole('button', { name: 'Edit Program' }).click();
    await expect(page.getByTestId('cycle-list')).toBeVisible();
    await waitForAnimationsToSettle(page);
    await page.getByTestId('cycle-slot-1').getByRole('button', { name: 'Open Routine' }).click();
    await expect(page.locator('button[aria-controls^="workout-ex-panel-"]').first()).toBeVisible();
    await waitForAnimationsToSettle(page);

    const editorHits = await page.evaluate(() => {
      const selectors = [
        'button[aria-label^="Move "][aria-label$=" up"]',
        'button[aria-label^="Move "][aria-label$=" down"]',
        'button[aria-controls^="workout-ex-panel-"]',
      ];
      return selectors.map((sel) => {
        const el = document.querySelector(sel) as HTMLElement | null;
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const afterStyle = window.getComputedStyle(el, '::after');
        const extraTop = parseFloat(afterStyle.top) || 0;
        const extraBottom = parseFloat(afterStyle.bottom) || 0;
        const effectiveHeight = r.height - extraTop - extraBottom;
        return { sel, rectHeight: r.height, effectiveHeight, width: r.width };
      });
    });
    for (const item of editorHits) {
      expect(item).toBeTruthy();
      expect(item!.effectiveHeight, `${item!.sel} effective hit height`).toBeGreaterThanOrEqual(48);
    }

    await clickPrimaryTab(page, 'dashboard');
    await page.getByRole('button', { name: 'Start Session' }).click();
    await expect(page.getByTestId('session-finish-button')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Mark set complete' }).first()).toBeVisible();
    await waitForAnimationsToSettle(page);

    const sessionHits = await page.evaluate(() => {
      const doneBtn = document.querySelector('button[aria-label="Mark set complete"]') as HTMLElement | null;
      const delBtn = document.querySelector('button[aria-label="Delete this set"]') as HTMLElement | null;
      const exitBtn = document.querySelector('button[aria-label="Exit session"]') as HTMLElement | null;
      const finishBtn = document.querySelector('[data-testid="session-finish-button"]') as HTMLElement | null;
      const measure = (el: HTMLElement | null) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        const elCs = window.getComputedStyle(el);
        const bl = parseFloat(elCs.borderLeftWidth) || 0;
        const br = parseFloat(elCs.borderRightWidth) || 0;
        const bt = parseFloat(elCs.borderTopWidth) || 0;
        const bb = parseFloat(elCs.borderBottomWidth) || 0;
        const cs = window.getComputedStyle(el, '::after');
        const top = parseFloat(cs.top) || 0;
        const bottom = parseFloat(cs.bottom) || 0;
        const left = parseFloat(cs.left) || 0;
        const right = parseFloat(cs.right) || 0;
        const hitLeft = Math.min(r.left, r.left + bl + left);
        const hitRight = Math.max(r.right, r.right - br - right);
        const hitTop = Math.min(r.top, r.top + bt + top);
        const hitBottom = Math.max(r.bottom, r.bottom - bb - bottom);
        return {
          rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height },
          hitWidth: hitRight - hitLeft,
          hitHeight: hitBottom - hitTop,
          hitLeft,
          hitRight,
          hitTop,
          hitBottom,
        };
      };
      const done = measure(doneBtn);
      const del = measure(delBtn);
      const exit = measure(exitBtn);
      const finish = measure(finishBtn);
      const doneEdgeHit = done ? document.elementFromPoint(done.hitLeft + 1, (done.hitTop + done.hitBottom) / 2) : null;
      const delEdgeHit = del ? document.elementFromPoint(del.hitRight - 1, (del.hitTop + del.hitBottom) / 2) : null;
      return {
        done,
        del,
        exit,
        finish,
        doneEdgeTag: doneEdgeHit?.outerHTML?.slice(0, 120) || null,
        delEdgeTag: delEdgeHit?.outerHTML?.slice(0, 120) || null,
        doneEdgeBelongsToDone: Boolean(doneBtn && doneEdgeHit && doneBtn.contains(doneEdgeHit)),
        delEdgeBelongsToDel: Boolean(delBtn && delEdgeHit && delBtn.contains(delEdgeHit)),
      };
    });

    expect(sessionHits.exit?.hitHeight).toBeGreaterThanOrEqual(48);
    expect(sessionHits.exit?.hitWidth).toBeGreaterThanOrEqual(48);
    expect(sessionHits.finish?.hitHeight).toBeGreaterThanOrEqual(48);
    expect(sessionHits.done?.hitHeight).toBeGreaterThanOrEqual(48);
    expect(sessionHits.done?.hitWidth).toBeGreaterThanOrEqual(48);
    expect(sessionHits.del?.hitHeight).toBeGreaterThanOrEqual(48);
    expect(sessionHits.del?.hitWidth).toBeGreaterThanOrEqual(48);
    expect(sessionHits.done!.hitRight).toBeLessThanOrEqual(sessionHits.del!.hitLeft);
    expect(sessionHits.doneEdgeBelongsToDone, JSON.stringify({ done: sessionHits.done, doneEdgeTag: sessionHits.doneEdgeTag })).toBe(true);
    expect(sessionHits.delEdgeBelongsToDel, JSON.stringify({ del: sessionHits.del, delEdgeTag: sessionHits.delEdgeTag })).toBe(true);

    await completeAllSetsInActiveSession(page);
    await page.getByTestId('session-finish-button').click();
    await expect(page.getByText('Session Cleared')).toBeVisible();
    await waitForAnimationsToSettle(page);
    await expect(page.getByText('Total Volume')).toBeVisible();
    await page.getByRole('button', { name: /Dismiss Summary/i }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Stay Aggressive' })).toBeVisible();
  });
});
