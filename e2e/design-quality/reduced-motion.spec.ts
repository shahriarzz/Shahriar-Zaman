import { test, expect } from '@playwright/test';
import { gotoCleanApp, navigateToTab } from '../helpers/emulatorE2E';
import { installFrozenClock, seedDeterministicTrainingHistory, waitForAnimationsToSettle } from './fixtures';
import { clickPrimaryTab, completeAllSetsInActiveSession } from './helpers';

test.describe('@design-quality Reduced Motion & Motion Transitions', () => {
  test.beforeEach(async ({ page }) => {
    await installFrozenClock(page);
    await gotoCleanApp(page);
    await waitForAnimationsToSettle(page);
  });

  test('verifies live reduced-motion Session compliance and StatCard reveal suppression', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });

    await navigateToTab(page, 'dashboard');
    await page.getByRole('button', { name: 'Start Session' }).click();
    await completeAllSetsInActiveSession(page);

    const finishBtn = page.getByTestId('session-finish-button');
    await expect(finishBtn).toHaveAttribute('data-finish-ready', 'true');
    await expect(finishBtn).toHaveAttribute('data-finish-animating', 'false');
    await expect(finishBtn).toHaveAttribute('data-finish-animation-count', '0');

    await page.getByRole('button', { name: 'Exit session' }).click();
    await page.getByRole('button', { name: 'EXECUTE' }).click();

    await seedDeterministicTrainingHistory(page);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Stay Aggressive' })).toBeVisible();
    expect(await page.locator('.animate-stat-reveal').count()).toBe(0);
  });

  test('verifies opt-in CSS StatCard value transitions and rapid tab responsiveness', async ({ page }) => {
    await seedDeterministicTrainingHistory(page);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Stay Aggressive' })).toBeVisible();

    const kpiTransitionLabels = await page.evaluate(() => {
      const labels: string[] = [];
      document.querySelectorAll('[data-stat-transition="opacity"]').forEach((el) => {
        const cardText = el.closest('[class*="border"]')?.textContent || el.parentElement?.textContent || '';
        for (const lbl of ['Scheduled Streak', 'Training Frequency', 'Adherence', 'Strength Progress']) {
          if (cardText.includes(lbl)) labels.push(lbl);
        }
      });
      return labels;
    });

    expect(kpiTransitionLabels).toContain('Scheduled Streak');
    expect(kpiTransitionLabels).toContain('Strength Progress');
    expect(kpiTransitionLabels).not.toContain('Training Frequency');
    expect(kpiTransitionLabels).not.toContain('Adherence');
    await waitForAnimationsToSettle(page);

    for (const tab of ['history', 'analytics', 'manage', 'dashboard'] as const) {
      await clickPrimaryTab(page, tab);
      if (tab === 'history' || tab === 'analytics') {
        expect(await page.locator('[data-stat-transition="opacity"]').count()).toBe(0);
      }
    }

    await page.locator('#nav-item-history').click();
    await page.locator('#nav-item-analytics').click();
    await page.locator('#nav-item-manage').click();
    await page.locator('#nav-item-dashboard').click();
    await expect(page.getByRole('heading', { level: 1, name: 'Stay Aggressive' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start Session' })).toBeEnabled();
  });

  test('verifies no initial load entrance, tab transitions settle cleanly, Session is unwrapped, and Toast entry/exit works across 360px, 390px, and desktop', async ({
    page,
  }) => {
    await seedDeterministicTrainingHistory(page);

    for (const viewport of [
      { width: 360, height: 844, label: '360px' },
      { width: 390, height: 844, label: '390px' },
      { width: 1280, height: 900, label: 'desktop' },
    ]) {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: 'Stay Aggressive' })).toBeVisible();

      // Initial load must not trigger a page-entrance animation on the tab content wrapper
      const initialMetrics = await page.evaluate(() => {
        const wrapper = document.querySelector('[data-testid="tab-content-transition"]') as HTMLElement | null;
        if (!wrapper) return null;
        const style = window.getComputedStyle(wrapper);
        const animCount = wrapper.getAnimations({ subtree: false }).length;
        return { opacity: style.opacity, transform: style.transform, animCount, tab: wrapper.getAttribute('data-tab') };
      });
      expect(initialMetrics, `Initial wrapper missing @ ${viewport.label}`).not.toBeNull();
      expect(initialMetrics!.tab).toBe('dashboard');
      expect(initialMetrics!.opacity).toBe('1');
      expect(initialMetrics!.animCount).toBe(0);

      // Switching tabs updates synchronously and settles to opacity:1 / transform:none with zero overflow
      await clickPrimaryTab(page, 'history');
      await expect(page.locator('[data-testid="tab-content-transition"]')).toHaveAttribute('data-tab', 'history');
      await waitForAnimationsToSettle(page);
      const settledHistory = await page.evaluate(() => {
        const wrapper = document.querySelector('[data-testid="tab-content-transition"]') as HTMLElement | null;
        const style = wrapper ? window.getComputedStyle(wrapper) : null;
        return {
          opacity: style?.opacity,
          transform: style?.transform,
          overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        };
      });
      expect(settledHistory.opacity).toBe('1');
      expect(settledHistory.transform).toBe('none');
      expect(settledHistory.overflow).toBe(false);

      await clickPrimaryTab(page, 'analytics');
      await expect(page.locator('[data-testid="tab-content-transition"]')).toHaveAttribute('data-tab', 'analytics');
      await waitForAnimationsToSettle(page);

      // Real Toast entry & exit via Manage → Training Preferences save & dismiss
      await clickPrimaryTab(page, 'manage');
      await expect(page.locator('[data-testid="tab-content-transition"]')).toHaveAttribute('data-tab', 'manage');
      await waitForAnimationsToSettle(page);
      await page.getByTestId('manage-area-preferences_data').click();
      await expect(page.getByRole('button', { name: 'Save Preferences' })).toBeVisible();

      const milesBtn = page.getByRole('button', { name: 'Miles (mi)' });
      const kmBtn = page.getByRole('button', { name: 'Kilometers (km)' });
      const milesPressed = await milesBtn.getAttribute('aria-pressed');
      await (milesPressed === 'true' ? kmBtn : milesBtn).click();
      await page.getByRole('button', { name: 'Save Preferences' }).click();

      const toast = page.getByTestId('toast-item').first();
      await expect(toast).toBeVisible();
      await expect(toast).toContainText('Training preferences updated');
      await waitForAnimationsToSettle(page);
      const toastSettled = await toast.evaluate((el) => {
        const style = window.getComputedStyle(el);
        return { opacity: style.opacity, transform: style.transform };
      });
      expect(toastSettled.opacity).toBe('1');
      expect(toastSettled.transform).toBe('none');

      await toast.getByRole('button', { name: 'Dismiss notification' }).click();
      await expect(page.getByTestId('toast-item')).toHaveCount(0);
    }

    // Session view must render without the tab-content motion wrapper
    await page.setViewportSize({ width: 390, height: 844 });
    await clickPrimaryTab(page, 'dashboard');
    await page.getByRole('button', { name: 'Start Session' }).click();
    await expect(page.getByTestId('session-finish-button')).toBeVisible();
    expect(await page.locator('[data-testid="tab-content-transition"]').count()).toBe(0);
    await page.getByRole('button', { name: 'Exit session' }).click();
    await page.getByRole('button', { name: 'EXECUTE' }).click();
  });

  test('verifies reduced-motion disables tab transitions, toast exit delay, and set-completion icon transition', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 390, height: 844 });
    await seedDeterministicTrainingHistory(page);

    await clickPrimaryTab(page, 'history');
    const rmTabState = await page.evaluate(() => {
      const wrapper = document.querySelector('[data-testid="tab-content-transition"]') as HTMLElement | null;
      const style = wrapper ? window.getComputedStyle(wrapper) : null;
      return {
        tab: wrapper?.getAttribute('data-tab'),
        opacity: style?.opacity,
        transform: style?.transform,
        animCount: wrapper ? wrapper.getAnimations({ subtree: false }).length : -1,
      };
    });
    expect(rmTabState.tab).toBe('history');
    expect(rmTabState.opacity).toBe('1');
    expect(rmTabState.transform).toBe('none');
    expect(rmTabState.animCount).toBe(0);

    await clickPrimaryTab(page, 'manage');
    await page.getByTestId('manage-area-preferences_data').click();
    await expect(page.getByRole('button', { name: 'Save Preferences' })).toBeVisible();
    await page.getByRole('button', { name: 'Miles (mi)' }).click();
    await page.getByRole('button', { name: 'Save Preferences' }).click();
    const toast = page.getByTestId('toast-item').first();
    await expect(toast).toBeVisible();
    const rmToastAnimCount = await toast.evaluate((el) => el.getAnimations().length);
    expect(rmToastAnimCount).toBe(0);
    await toast.getByRole('button', { name: 'Dismiss notification' }).click();
    await expect(page.getByTestId('toast-item')).toHaveCount(0);

    await clickPrimaryTab(page, 'dashboard');
    await page.getByRole('button', { name: 'Start Session' }).click();
    const firstDoneBtn = page.getByRole('button', { name: 'Mark set complete' }).first();
    await expect(firstDoneBtn).toBeVisible();

    const incompleteIconStyle = await firstDoneBtn.evaluate((btn) => {
      const svg = btn.querySelector('svg');
      const s = svg ? window.getComputedStyle(svg) : null;
      return { transitionProperty: s?.transitionProperty, transitionDuration: s?.transitionDuration, opacity: s?.opacity };
    });
    expect(incompleteIconStyle.transitionDuration === '0s' || incompleteIconStyle.transitionProperty === 'none').toBe(true);
    expect(Number(incompleteIconStyle.opacity)).toBeCloseTo(0.75, 2);

    await firstDoneBtn.click();
    const completeBtn = page.getByRole('button', { name: 'Mark set incomplete' }).first();
    await expect(completeBtn).toBeVisible();
    const completeIconStyle = await completeBtn.evaluate((btn) => {
      const svg = btn.querySelector('svg');
      const s = svg ? window.getComputedStyle(svg) : null;
      return {
        btnBg: window.getComputedStyle(btn).backgroundColor,
        opacity: s?.opacity,
        transitionProperty: s?.transitionProperty,
        transitionDuration: s?.transitionDuration,
      };
    });
    expect(completeIconStyle.transitionDuration === '0s' || completeIconStyle.transitionProperty === 'none').toBe(true);
    expect(Number(completeIconStyle.opacity)).toBe(1);
    expect(completeIconStyle.btnBg).not.toBe('rgba(0, 0, 0, 0)');
  });
});
