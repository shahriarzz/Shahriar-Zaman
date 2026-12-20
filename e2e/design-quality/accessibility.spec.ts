import { test, expect, Page } from '@playwright/test';
import { ensurePageStartupDiagnostics, gotoCleanApp, navigateToTab, readCanonicalSnapshot } from '../helpers/emulatorE2E';
import { installFrozenClock, seedDeterministicTrainingHistory, waitForAnimationsToSettle } from './fixtures';
import {
  assertZeroAxeViolations,
  completeAllSetsInActiveSession,
  scrollElementBelowStickyNav,
  waitForDialogReady,
} from './helpers';

test.describe('@design-quality Accessibility (axe-core WCAG 2.1 AA)', () => {
  test.beforeEach(async ({ page }) => {
    await installFrozenClock(page);
    await gotoCleanApp(page);
    await waitForAnimationsToSettle(page);
  });

  test('axe-core WCAG 2.1 AA: Dashboard', async ({ page }) => {
    const diag = ensurePageStartupDiagnostics(page);
    const h1 = page.locator('h1');
    await expect(h1).toHaveText('Stay Aggressive');
    const kpiGrid = page.getByTestId('dashboard-overview-stats');
    await expect(kpiGrid).toBeVisible();
    await expect(kpiGrid.getByText('Scheduled Streak')).toBeVisible();
    await expect(kpiGrid.getByText('Adherence')).toBeVisible();
    await expect(kpiGrid.getByText('Complete 1 scheduled workout')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Training Volume' })).toBeVisible();
    await expect(page.getByText('Total Volume (Lifetime)')).toHaveCount(0);

    const strengthInfoBtn = page.getByRole('button', { name: 'Explain Strength Progress' });
    await strengthInfoBtn.click();
    await waitForDialogReady(page);
    await expect(page.getByRole('dialog')).toContainText('estimated 1RM');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await assertZeroAxeViolations(page, 'Dashboard');
    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('axe-core WCAG 2.1 AA: Session (incomplete, ready, manual extra set & summary)', async ({ page }) => {
    const diag = ensurePageStartupDiagnostics(page);
    await page.getByRole('button', { name: 'Start Session' }).click();
    await waitForAnimationsToSettle(page);

    const finishBtn = page.getByTestId('session-finish-button');
    const headerControls = page.getByTestId('session-header-controls');
    await expect(finishBtn).toBeVisible();
    await expect(finishBtn).toBeEnabled();
    await expect(finishBtn).toHaveAttribute('data-finish-ready', 'false');
    await expect(finishBtn).toHaveAttribute('data-finish-animation-count', '0');

    await page.getByLabel('Set 1 weight').first().fill('100');
    await page.getByLabel('Set 1 reps').first().fill('8');
    await assertZeroAxeViolations(page, 'SessionView Active (Incomplete)');

    await completeAllSetsInActiveSession(page);
    await expect(finishBtn).toHaveAttribute('data-finish-ready', 'true');
    await expect(finishBtn).toHaveAttribute('data-finish-animation-count', '1');
    await expect(finishBtn).toHaveAttribute('data-finish-animating', 'false', { timeout: 2000 });
    await assertZeroAxeViolations(page, 'SessionView Active (All Sets Complete)');

    const initialRatioText = await headerControls.getByText(/\/\d+\s+LOGGED/).textContent();
    const initialMatch = initialRatioText?.match(/(\d+)\/(\d+)\s+LOGGED/);
    expect(initialMatch, `Expected X/Y LOGGED badge, got ${initialRatioText}`).toBeTruthy();
    const programmedCount = Number(initialMatch![2]);

    await page.getByRole('button', { name: 'Add Additional Set' }).first().click();
    await expect(headerControls.getByText(`${programmedCount}/${programmedCount + 1} LOGGED`)).toBeVisible();
    await expect(finishBtn).toBeEnabled();
    await expect(finishBtn).toHaveAttribute('data-finish-ready', 'true');

    await page.getByRole('button', { name: 'Mark set complete' }).first().click();
    await expect(headerControls.getByText(`${programmedCount + 1}/${programmedCount + 1} LOGGED`)).toBeVisible();
    await expect(finishBtn).toHaveAttribute('data-finish-ready', 'true');
    await expect(finishBtn).toHaveAttribute('data-finish-animation-count', '1');

    await page.getByRole('button', { name: 'Mark set incomplete' }).first().click();
    await expect(finishBtn).toHaveAttribute('data-finish-ready', 'false');
    await page.getByRole('button', { name: 'Mark set complete' }).first().click();
    await expect(finishBtn).toHaveAttribute('data-finish-ready', 'true');
    await expect(finishBtn).toHaveAttribute('data-finish-animation-count', '2');

    await finishBtn.click();
    await expect(page.getByText('Session Cleared')).toBeVisible();
    await assertZeroAxeViolations(page, 'SessionView Summary');
    await page.getByRole('button', { name: 'Dismiss Summary' }).click();

    const postFinishSnap = await readCanonicalSnapshot(page);
    expect(Object.keys(postFinishSnap?.data?.logs || {}).length).toBeGreaterThanOrEqual(1);
    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('axe-core WCAG 2.1 AA: History (Sessions preview, Monthly Reports, Exercises Browser & Exercise Detail)', async ({ page }) => {
    const diag = ensurePageStartupDiagnostics(page);
    await seedDeterministicTrainingHistory(page);
    await navigateToTab(page, 'history');

    const sessionsTabBtn = page.getByRole('button', { name: 'Sessions', exact: true });
    const exercisesTabBtn = page.getByRole('button', { name: 'Exercises', exact: true });
    await expect(sessionsTabBtn).toBeVisible();
    await expect(exercisesTabBtn).toBeVisible();

    const searchInput = page.getByPlaceholder('Search date, routine or exercise…');
    await expect(searchInput).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Monthly Training Analytics' })).toBeVisible();
    await expect(page.getByTestId('latest-month-preview')).toBeVisible();
    await expect(page.getByTestId('history-lifetime-summary')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Training Sessions' })).toBeVisible();

    await expect(page.locator('[data-history-log-id]')).toHaveCount(2);
    await assertZeroAxeViolations(page, 'HistoryView Sessions');

    await page.getByTestId('history-view-all-sessions').click();
    await expect(page.locator('[data-history-log-id]')).toHaveCount(8);
    await expect(page.getByText('PARTIAL').first()).toBeVisible();

    await page.getByRole('button', { name: /Monthly Reports/i }).click();
    await expect(page.getByText(/Completed Runs/i).first()).toBeVisible();
    const firstMonthCard = page.locator('[aria-pressed]', { hasText: 'Completed Runs' }).first();
    const secondMonthCard = page.locator('[aria-pressed]', { hasText: 'Completed Runs' }).nth(1);
    await firstMonthCard.click();
    await expect(firstMonthCard).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Window Volume')).toBeVisible();

    const resolveCardStyle = async (card: ReturnType<Page['locator']>) => {
      return card.evaluate((el) => {
        const cs = window.getComputedStyle(el);
        const createCanvas = () => {
          const c = document.createElement('canvas');
          c.width = 1;
          c.height = 1;
          return c.getContext('2d');
        };
        const parentChain: HTMLElement[] = [];
        let cur: HTMLElement | null = el.parentElement;
        while (cur) {
          parentChain.unshift(cur);
          cur = cur.parentElement;
        }
        const backdropCtx = createCanvas();
        if (!backdropCtx) {
          return {
            borderTopColor: cs.borderTopColor,
            backgroundColor: cs.backgroundColor,
            borderRgb: [0, 0, 0] as [number, number, number],
            bgRgb: [0, 0, 0] as [number, number, number],
          };
        }
        backdropCtx.fillStyle = '#09090e';
        backdropCtx.fillRect(0, 0, 1, 1);
        for (const ancestor of parentChain) {
          backdropCtx.fillStyle = window.getComputedStyle(ancestor).backgroundColor;
          backdropCtx.fillRect(0, 0, 1, 1);
        }
        const bd = backdropCtx.getImageData(0, 0, 1, 1).data;
        const backdropCss = `rgb(${bd[0]}, ${bd[1]}, ${bd[2]})`;

        const resolveOverBackdrop = (cssColor: string): [number, number, number] => {
          const ctx = createCanvas();
          if (!ctx) return [0, 0, 0];
          ctx.fillStyle = backdropCss;
          ctx.fillRect(0, 0, 1, 1);
          ctx.fillStyle = cssColor;
          ctx.fillRect(0, 0, 1, 1);
          const d = ctx.getImageData(0, 0, 1, 1).data;
          return [d[0], d[1], d[2]];
        };
        return {
          borderTopColor: cs.borderTopColor,
          backgroundColor: cs.backgroundColor,
          borderRgb: resolveOverBackdrop(cs.borderTopColor),
          bgRgb: resolveOverBackdrop(cs.backgroundColor),
        };
      });
    };

    const selectedRestStyles = await resolveCardStyle(firstMonthCard);
    await firstMonthCard.hover();
    const selectedHoverStyles = await resolveCardStyle(firstMonthCard);
    expect(selectedHoverStyles.borderTopColor).toBe(selectedRestStyles.borderTopColor);
    expect(selectedHoverStyles.backgroundColor).toBe(selectedRestStyles.backgroundColor);
    expect(selectedHoverStyles.borderRgb[0]).toBeGreaterThanOrEqual(220);
    expect(selectedHoverStyles.borderRgb[1]).toBeGreaterThanOrEqual(80);
    expect(selectedHoverStyles.borderRgb[1]).toBeLessThanOrEqual(160);
    expect(selectedHoverStyles.borderRgb[2]).toBeLessThanOrEqual(50);

    await firstMonthCard.focus();
    const selectedFocusStyles = await resolveCardStyle(firstMonthCard);
    expect(selectedFocusStyles.borderTopColor).toBe(selectedRestStyles.borderTopColor);
    expect(selectedFocusStyles.backgroundColor).toBe(selectedRestStyles.backgroundColor);

    await secondMonthCard.hover();
    const unselectedHoverStyles = await resolveCardStyle(secondMonthCard);
    expect(unselectedHoverStyles.borderTopColor).not.toBe(selectedRestStyles.borderTopColor);
    expect(unselectedHoverStyles.backgroundColor).not.toBe(selectedRestStyles.backgroundColor);
    expect(unselectedHoverStyles.borderRgb[0] - unselectedHoverStyles.borderRgb[2]).toBeLessThan(40);

    await assertZeroAxeViolations(page, 'HistoryView Monthly Reports Expanded');

    await searchInput.fill('zzzznonexistent');
    await expect(page.getByText('No Matching Sessions')).toBeVisible();
    await page.getByRole('button', { name: 'Clear Filters' }).click();
    await expect(page.getByText('No Matching Sessions')).toHaveCount(0);

    await exercisesTabBtn.click();
    await expect(page.getByTestId('history-exercise-list')).toBeVisible();
    await assertZeroAxeViolations(page, 'HistoryView Exercises Browser');

    await page.locator('[data-history-exercise-item="e1"]').click();
    await expect(page.getByRole('heading', { name: 'Progression Chart' })).toBeVisible();
    await expect(page.getByTestId('exercise-all-time-history')).toBeVisible();
    await assertZeroAxeViolations(page, 'HistoryView Exercise Detail');

    await page.getByRole('button', { name: 'Max Weight', exact: true }).click();
    await page.getByRole('button', { name: 'ALL', exact: true }).click();

    await page.getByTestId('exercise-all-time-history').getByRole('button', { name: /2026-09-12/i }).click();
    await expect(page.locator('[data-history-log-id="seed-sep-12"]')).toBeVisible();

    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('axe-core WCAG 2.1 AA: Analytics', async ({ page }) => {
    const diag = ensurePageStartupDiagnostics(page);
    await seedDeterministicTrainingHistory(page);
    await navigateToTab(page, 'analytics');

    await expect(page.getByText('01 · Training Activity & Consistency')).toBeVisible();
    await expect(page.getByText('Daily Training Volume')).toBeVisible();

    const explainScoreBtn = page.getByRole('button', { name: 'Explain Performance Score' });
    await expect(explainScoreBtn).toBeVisible();
    await explainScoreBtn.click();
    const scoreDialog = page.getByRole('dialog');
    await waitForDialogReady(page);
    await expect(scoreDialog.getByText(/Samples:/i).first()).toBeVisible();
    await expect(scoreDialog.getByText(/Custom internal training index/i).first()).toBeVisible();
    await scoreDialog.getByRole('button', { name: 'Close' }).click();
    await expect(scoreDialog).toHaveCount(0);

    await assertZeroAxeViolations(page, 'AnalyticsView (Top)');

    await scrollElementBelowStickyNav(page, 'h2,h3', 'Monthly Intensity Heatmap');
    await assertZeroAxeViolations(page, 'AnalyticsView (Heatmap)');

    await scrollElementBelowStickyNav(page, 'h2', 'Weekly Training Trends');
    await expect(page.getByRole('heading', { name: 'Weekly Training Trends' })).toBeVisible();
    await page.getByRole('button', { name: 'By Muscle Vol.', exact: true }).click();
    await page.getByRole('button', { name: 'Volume', exact: true }).first().click();

    await scrollElementBelowStickyNav(page, 'p', '02 · Training Distribution & Anatomical Load');
    await expect(page.getByRole('heading', { name: 'Muscle Group Targeting' })).toBeVisible();
    await scrollElementBelowStickyNav(page, 'h2', 'Movement Pattern Balance');
    await expect(page.getByRole('heading', { name: 'Movement Pattern Balance' })).toBeVisible();
    await scrollElementBelowStickyNav(page, 'h2', 'Muscle Stimulus & Workload');
    await scrollElementBelowStickyNav(page, 'h3', 'Recent Workload Estimate');
    await assertZeroAxeViolations(page, 'AnalyticsView (Muscle Stimulus & Workload)');

    await scrollElementBelowStickyNav(page, 'p', '03 · Records & Long-Term Progress');
    await expect(page.getByRole('heading', { name: 'Estimated 1RM Progression' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Personal Bests' })).toBeVisible();

    await scrollElementBelowStickyNav(page, 'p', '04 · Training Patterns & Insights');
    await expect(page.getByText('04 · Training Patterns & Insights')).toBeVisible();
    await scrollElementBelowStickyNav(page, 'h2', 'Session Type Distribution');
    await expect(page.getByRole('heading', { name: 'Session Type Distribution' })).toBeVisible();
    await assertZeroAxeViolations(page, 'AnalyticsView (Patterns & Insights)');

    await page.evaluate(() => window.scrollTo(0, 0));
    await page.getByRole('button', { name: 'Previous Month' }).click();
    await page.getByRole('button', { name: 'Next Month' }).click();

    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('axe-core WCAG 2.1 AA: Manage', async ({ page }) => {
    const diag = ensurePageStartupDiagnostics(page);
    await navigateToTab(page, 'manage');
    await assertZeroAxeViolations(page, 'ManageView Landing');
    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('axe-core WCAG 2.1 AA: PrivacyPolicyModal', async ({ page }) => {
    const diag = ensurePageStartupDiagnostics(page);
    await navigateToTab(page, 'manage');
    await page.getByRole('button', { name: /Privacy Policy & Data Safety/i }).click();
    await waitForDialogReady(page);

    await assertZeroAxeViolations(page, 'PrivacyPolicyModal');
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('axe-core WCAG 2.1 AA: CycleEditor', async ({ page }) => {
    const diag = ensurePageStartupDiagnostics(page);
    await navigateToTab(page, 'manage');
    await page.getByRole('button', { name: 'Edit Program' }).click();
    await expect(page.getByTestId('cycle-list')).toBeVisible();
    await assertZeroAxeViolations(page, 'CycleEditor');

    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('axe-core WCAG 2.1 AA: WorkoutEditor', async ({ page }) => {
    const diag = ensurePageStartupDiagnostics(page);
    await navigateToTab(page, 'manage');
    await page.getByRole('button', { name: 'Edit Program' }).click();
    await page.getByTestId('cycle-slot-1').getByRole('button', { name: 'Open Routine' }).click();
    await expect(page.locator('button[aria-controls^="workout-ex-panel-"]').first()).toBeVisible();
    await assertZeroAxeViolations(page, 'WorkoutEditor');

    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });

  test('axe-core WCAG 2.1 AA: ExerciseEditor', async ({ page }) => {
    const diag = ensurePageStartupDiagnostics(page);
    await navigateToTab(page, 'manage');
    await page.getByRole('button', { name: 'Edit Program' }).click();
    await page.getByTestId('cycle-slot-1').getByRole('button', { name: 'Open Routine' }).click();

    const firstExExpand = page.locator('button[aria-controls^="workout-ex-panel-"]').first();
    await firstExExpand.click();
    await page.getByRole('button', { name: /Edit Prescription/i }).first().click();
    await expect(page.getByRole('button', { name: 'Cancel' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Save Changes' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Save Exercise' })).toHaveCount(0);

    await assertZeroAxeViolations(page, 'ExerciseEditor');
    expect(diag.pageErrors).toEqual([]);
    expect(diag.consoleErrors).toEqual([]);
  });
});
