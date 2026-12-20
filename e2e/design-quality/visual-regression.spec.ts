import { test, expect } from '@playwright/test';
import { gotoCleanApp, waitForAppReady } from '../helpers/emulatorE2E';
import { installFrozenClock, seedDeterministicTrainingHistory, waitForAnimationsToSettle } from './fixtures';
import {
  clickPrimaryTab,
  completeAllSetsInActiveSession,
  scrollElementBelowStickyNav,
  waitForDialogReady,
} from './helpers';

const SNAP_OPTS = {
  fullPage: false,
  animations: 'disabled' as const,
  maxDiffPixelRatio: 0.002,
};

test.describe('@design-quality Visual Regression Baselines', () => {
  test.beforeEach(async ({ page }) => {
    await installFrozenClock(page);
    await gotoCleanApp(page);
    await waitForAnimationsToSettle(page);
  });

  test('clean desktop & mobile baselines: Dashboard, Analytics & Manage', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('dashboard-desktop.png', SNAP_OPTS);

    await clickPrimaryTab(page, 'analytics');
    await expect(page).toHaveScreenshot('analytics-desktop.png', SNAP_OPTS);

    await clickPrimaryTab(page, 'manage');
    await expect(page).toHaveScreenshot('manage-desktop.png', SNAP_OPTS);

    await page.getByTestId('manage-area-preferences_data').click();
    await expect(page.getByRole('heading', { name: 'Cloud Account' })).toBeVisible();
    await scrollElementBelowStickyNav(page, 'h2', 'Cloud Account');
    await expect(page).toHaveScreenshot('manage-account-signed-out-desktop.png', SNAP_OPTS);

    await expect(page.getByText('No restore points available.')).toBeVisible();
    await scrollElementBelowStickyNav(page, 'h2', 'Data & Maintenance');
    await expect(page).toHaveScreenshot('manage-data-maintenance-empty-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Back to Manage' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Manage' })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-mobile.png', SNAP_OPTS);

    await page.getByTestId('manage-area-preferences_data').click();
    await expect(page.getByRole('heading', { name: 'Cloud Account' })).toBeVisible();
    await scrollElementBelowStickyNav(page, 'h2', 'Cloud Account');
    await expect(page).toHaveScreenshot('manage-account-signed-out-mobile.png', SNAP_OPTS);

    await scrollElementBelowStickyNav(page, 'h2', 'Data & Maintenance');
    await expect(page).toHaveScreenshot('manage-data-maintenance-empty-mobile.png', SNAP_OPTS);

    await clickPrimaryTab(page, 'analytics');
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('analytics-mobile.png', SNAP_OPTS);

    await clickPrimaryTab(page, 'dashboard');
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('dashboard-mobile.png', SNAP_OPTS);
  });

  test('seeded Calendar & Analytics scrolled baselines (desktop & mobile)', async ({ page }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await seedDeterministicTrainingHistory(page);

    await scrollElementBelowStickyNav(page, 'h2,h3', 'Calendar');
    await expect(page).toHaveScreenshot('calendar-states-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await scrollElementBelowStickyNav(page, 'h2,h3', 'Calendar');
    await expect(page).toHaveScreenshot('calendar-states-mobile.png', SNAP_OPTS);

    await page.setViewportSize({ width: 1280, height: 900 });
    await clickPrimaryTab(page, 'analytics');
    await scrollElementBelowStickyNav(page, 'h2', 'Monthly Intensity Heatmap');
    await expect(page).toHaveScreenshot('analytics-heatmap-desktop.png', SNAP_OPTS);

    await scrollElementBelowStickyNav(page, 'p', '02 · Training Distribution & Anatomical Load');
    await expect(page.getByRole('heading', { name: 'Muscle Group Targeting' })).toBeVisible();
    await scrollElementBelowStickyNav(page, 'h2', 'Muscle Stimulus & Workload');
    await expect(page).toHaveScreenshot('analytics-muscle-balance-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await scrollElementBelowStickyNav(page, 'h2', 'Monthly Intensity Heatmap');
    await expect(page).toHaveScreenshot('analytics-heatmap-mobile.png', SNAP_OPTS);

    await scrollElementBelowStickyNav(page, 'p', '02 · Training Distribution & Anatomical Load');
    await expect(page.getByRole('heading', { name: 'Muscle Group Targeting' })).toBeVisible();
    await scrollElementBelowStickyNav(page, 'h2', 'Muscle Stimulus & Workload');
    await expect(page).toHaveScreenshot('analytics-muscle-balance-mobile.png', SNAP_OPTS);
  });

  test('seeded History Sessions, Monthly Reports & Exercises baselines (desktop & mobile)', async ({ page }) => {
    test.setTimeout(60_000);
    await seedDeterministicTrainingHistory(page);

    await page.setViewportSize({ width: 1280, height: 900 });
    await clickPrimaryTab(page, 'history');
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page.getByTestId('latest-month-preview')).toBeVisible();
    await expect(page).toHaveScreenshot('history-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page.getByTestId('latest-month-preview')).toBeVisible();
    await expect(page).toHaveScreenshot('history-mobile.png', SNAP_OPTS);

    await page.getByRole('button', { name: /Monthly Reports/i }).click();
    const selectedMonthCard = page.locator('[aria-pressed]', { hasText: 'Completed Runs' }).first();
    await selectedMonthCard.click();
    await expect(selectedMonthCard).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Window Volume')).toBeVisible();
    await selectedMonthCard.hover();
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('history-reports-expanded-mobile.png', SNAP_OPTS);

    await page.setViewportSize({ width: 1280, height: 900 });
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('history-reports-expanded-desktop.png', SNAP_OPTS);

    await page.getByRole('button', { name: 'Exercises', exact: true }).click();
    await expect(page.getByTestId('history-exercise-list')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('history-exercises-browser-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('history-exercises-browser-mobile.png', SNAP_OPTS);

    await page.locator('[data-history-exercise-item="e1"]').click();
    await expect(page.getByRole('heading', { name: 'Progression Chart' })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('history-exercise-detail-mobile.png', SNAP_OPTS);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('history-exercise-detail-desktop.png', SNAP_OPTS);
  });

  test('authenticated Manage & pending cloud sync banner baselines (desktop & mobile)', async ({ page }) => {
    await seedDeterministicTrainingHistory(page);
    await page.evaluate(() => {
      window.sessionStorage.setItem(
        '__GAINLOG_E2E_UI_STATE__',
        JSON.stringify({
          user: { uid: 'e2e-user-1', email: 'athlete@gainlog.app', displayName: 'Alex Lifter', photoURL: null },
          syncStatus: 'synced',
          hasPendingCloudSync: true,
          pendingCloudSyncError: 'Local backup restored; retry cloud reconciliation when online.',
        })
      );
    });
    try {
      await page.reload();
      await waitForAppReady(page);
      await page.setViewportSize({ width: 1280, height: 900 });
      await clickPrimaryTab(page, 'manage');
      await page.getByTestId('manage-area-preferences_data').click();
      await expect(page.getByRole('heading', { name: 'Cloud Account' })).toBeVisible();
      await scrollElementBelowStickyNav(page, 'h2', 'Cloud Account');
      await expect(page.getByText('athlete@gainlog.app')).toBeVisible();
      await expect(page).toHaveScreenshot('manage-account-authenticated-desktop.png', SNAP_OPTS);

      await scrollElementBelowStickyNav(page, 'h2', 'Data & Maintenance');
      await expect(page.getByText('Cloud restore reconciliation pending')).toBeVisible();
      await expect(page).toHaveScreenshot('manage-data-maintenance-pending-sync-desktop.png', SNAP_OPTS);

      await page.setViewportSize({ width: 390, height: 844 });
      await scrollElementBelowStickyNav(page, 'h2', 'Cloud Account');
      await expect(page).toHaveScreenshot('manage-account-authenticated-mobile.png', SNAP_OPTS);

      await scrollElementBelowStickyNav(page, 'h2', 'Data & Maintenance');
      await expect(page).toHaveScreenshot('manage-data-maintenance-pending-sync-mobile.png', SNAP_OPTS);
    } finally {
      await page.evaluate(() => {
        window.sessionStorage.removeItem('__GAINLOG_E2E_UI_STATE__');
      });
    }
  });

  test('PrivacyPolicyModal & Manage program/library/routine/exercise editor baselines (desktop & mobile)', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 1280, height: 900 });
    await clickPrimaryTab(page, 'manage');
    await page.getByRole('button', { name: /Privacy Policy & Data Safety/i }).click();
    await waitForDialogReady(page);
    await expect(page).toHaveScreenshot('privacy-modal-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await waitForDialogReady(page);
    await expect(page).toHaveScreenshot('privacy-modal-mobile.png', SNAP_OPTS);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('button', { name: 'Edit Program' }).click();
    await expect(page.getByTestId('cycle-list')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-cycle-editor-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-cycle-editor-mobile.png', SNAP_OPTS);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.getByRole('button', { name: 'Exercises', exact: true }).click();
    await expect(page.getByRole('heading', { name: /Exercise Library/i })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-exercise-library-populated-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-exercise-library-populated-mobile.png', SNAP_OPTS);

    const librarySearch = page.getByPlaceholder('Search by name, alias, muscle, equipment, or tag...');
    await librarySearch.fill('zzzznonexistent');
    await expect(page.getByText('No exercises match your filters')).toBeVisible();
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-exercise-library-empty-mobile.png', SNAP_OPTS);

    await page.setViewportSize({ width: 1280, height: 900 });
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-exercise-library-empty-desktop.png', SNAP_OPTS);
    await librarySearch.fill('');

    await page.getByRole('button', { name: 'Setup', exact: true }).click();
    await page.getByTestId('cycle-slot-1').getByRole('button', { name: 'Open Routine' }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-editor-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-editor-mobile.png', SNAP_OPTS);

    await page.locator('button[aria-controls^="workout-ex-panel-"]').first().click();
    await page.getByRole('button', { name: /Edit Prescription/i }).first().click();
    await expect(page.getByRole('button', { name: 'Save Changes' })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-exercise-editor-mobile.png', SNAP_OPTS);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('manage-exercise-editor-desktop.png', SNAP_OPTS);
  });

  test('SessionView incomplete, ready, and strict summary baselines (desktop & mobile)', async ({ page }) => {
    await seedDeterministicTrainingHistory(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await clickPrimaryTab(page, 'dashboard');
    await page.getByRole('button', { name: 'Start Session' }).click();
    await expect(page.getByTestId('session-finish-button')).toHaveAttribute('data-finish-ready', 'false');
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('session-incomplete-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('session-incomplete-mobile.png', SNAP_OPTS);

    await completeAllSetsInActiveSession(page);
    const finishBtn = page.getByTestId('session-finish-button');
    await expect(finishBtn).toHaveAttribute('data-finish-ready', 'true');
    await expect(finishBtn).toHaveAttribute('data-finish-animating', 'false', { timeout: 2000 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('session-ready-mobile.png', SNAP_OPTS);

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.evaluate(() => window.scrollTo(0, 0));
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('session-ready-desktop.png', SNAP_OPTS);

    await finishBtn.click();
    await expect(page.getByText('Session Cleared')).toBeVisible();
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('session-summary-desktop.png', SNAP_OPTS);

    await page.setViewportSize({ width: 390, height: 844 });
    await waitForAnimationsToSettle(page);
    await expect(page).toHaveScreenshot('session-summary-mobile.png', SNAP_OPTS);
  });
});
