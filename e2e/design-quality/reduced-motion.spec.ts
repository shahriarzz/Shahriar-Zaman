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
});
