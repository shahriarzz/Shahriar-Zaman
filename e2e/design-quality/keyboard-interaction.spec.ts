import { test, expect } from '@playwright/test';
import { gotoCleanApp, navigateToTab, readCanonicalSnapshot } from '../helpers/emulatorE2E';
import { installFrozenClock, seedDeterministicTrainingHistory, waitForAnimationsToSettle } from './fixtures';
import { clickPrimaryTab, scrollElementBelowStickyNav, waitForDialogReady } from './helpers';

test.describe('@design-quality Keyboard Interaction, Focus Management & Scroll Stability', () => {
  test.beforeEach(async ({ page }) => {
    await installFrozenClock(page);
    await gotoCleanApp(page);
    await waitForAnimationsToSettle(page);
  });

  test('verifies Tab/Shift+Tab focus containment in PrivacyPolicyModal, Escape focus restoration, and corrupt snapshot recovery', async ({
    page,
  }) => {
    const statusTrigger = page.locator('button.group\\/sync');
    await statusTrigger.focus();
    await statusTrigger.click();
    await expect(page.locator('#cloud-status-popover')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#cloud-status-popover')).toHaveCount(0);
    await expect(statusTrigger).toBeFocused();

    await navigateToTab(page, 'manage');
    const privacyBtn = page.getByRole('button', { name: /Privacy Policy & Data Safety/i });
    await privacyBtn.focus();
    await privacyBtn.click();
    const dialog = page.getByRole('dialog');
    await waitForDialogReady(page);

    await expect
      .poll(async () =>
        page.evaluate(() => {
          const dlg = document.querySelector('[role="dialog"]');
          return Boolean(dlg && dlg.contains(document.activeElement));
        })
      )
      .toBe(true);

    const focusableLabels: string[] = [];
    for (let step = 0; step < 6; step++) {
      await page.keyboard.press('Tab');
      const state = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        const active = document.activeElement as HTMLElement | null;
        return {
          insideDialog: Boolean(dlg && active && dlg.contains(active)),
          label: active?.getAttribute('aria-label') || active?.textContent?.trim().slice(0, 24) || active?.tagName || '',
        };
      });
      expect(state.insideDialog, `Tab step ${step} escaped dialog onto ${state.label}`).toBe(true);
      focusableLabels.push(state.label);
    }
    expect(focusableLabels.length).toBeGreaterThanOrEqual(3);

    for (let step = 0; step < 4; step++) {
      await page.keyboard.press('Shift+Tab');
      const inside = await page.evaluate(() => {
        const dlg = document.querySelector('[role="dialog"]');
        return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
      });
      expect(inside, `Shift+Tab step ${step} escaped dialog`).toBe(true);
    }

    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(privacyBtn).toBeFocused();

    await page.evaluate(() => {
      window.localStorage.setItem('gl_database_snapshot', '{CORRUPT_JSON_PAYLOAD');
    });
    await page.reload();
    await waitForAnimationsToSettle(page);
    const repairedSnap = await readCanonicalSnapshot(page);
    expect(repairedSnap?.schemaVersion).toBeGreaterThanOrEqual(3);
  });

  test('scrollElementBelowStickyNav settles immediately with static transform: none, adapts to sticky nav height, and fails loudly on unstable transforms', async ({
    page,
  }) => {
    await seedDeterministicTrainingHistory(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await clickPrimaryTab(page, 'manage');
    await page.getByTestId('manage-area-preferences_data').click();
    await expect(page.getByRole('heading', { name: 'Cloud Account' })).toBeVisible();

    // Even when a wrapper keeps static style="transform: none", settling completes in 3 stable frames
    const scrollMeta = await scrollElementBelowStickyNav(page, 'h2', 'Cloud Account');
    expect(scrollMeta.stableFrames).toBeGreaterThanOrEqual(3);
    expect(scrollMeta.navBottom).toBeGreaterThan(0);
    expect(scrollMeta.targetTopAfter).toBeGreaterThanOrEqual(scrollMeta.navBottom);

    // Unstable animating transform must reject cleanly with diagnostic timeout rather than proceeding blindly
    await page.evaluate(() => {
      const target = document.createElement('h2');
      target.id = 'unstable-scroll-probe';
      target.textContent = 'Unstable Probe';
      target.style.marginTop = '1200px';
      document.body.appendChild(target);
      let frame = 0;
      const tick = () => {
        if (!document.getElementById('unstable-scroll-probe')) return;
        frame += 1;
        target.style.transform = `translateY(${(frame % 2) * 8}px)`;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });

    await expect(
      scrollElementBelowStickyNav(page, '#unstable-scroll-probe', 'Unstable Probe', 200)
    ).rejects.toThrow(/scrollElementBelowStickyNav timeout/i);

    await page.evaluate(() => {
      document.getElementById('unstable-scroll-probe')?.remove();
    });
  });
});
