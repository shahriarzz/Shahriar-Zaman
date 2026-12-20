import { test, expect } from '@playwright/test';
import { gotoCleanApp } from '../helpers/emulatorE2E';
import {
  MOBILE_AUDIT_WIDTHS,
  VIEWPORT_WIDTHS,
  installFrozenClock,
  seedDeterministicTrainingHistory,
  waitForAnimationsToSettle,
} from './fixtures';
import {
  SurfaceMobileAuditFailure,
  assertMinTouchTarget,
  assertNoHorizontalOverflow,
  assertSingleRowSessionHeader,
  auditMobileInteractiveControls,
  clickPrimaryTab,
  evaluateMobileInteractiveControls,
  waitForDialogReady,
} from './helpers';

test.describe('@design-quality Responsive Geometry & Mobile Hit-Target Audits', () => {
  test.beforeEach(async ({ page }) => {
    await installFrozenClock(page);
    await gotoCleanApp(page);
    await waitForAnimationsToSettle(page);
  });

  test('verifies responsive geometry, zero horizontal overflow, single-row Session header, and >=44px touch targets across all 7 viewport widths including SessionView', async ({
    page,
  }) => {
    await seedDeterministicTrainingHistory(page);

    for (const width of VIEWPORT_WIDTHS) {
      const height = width < 768 ? 844 : 900;
      await page.setViewportSize({ width, height });

      for (const tab of ['dashboard', 'history', 'analytics', 'manage'] as const) {
        await clickPrimaryTab(page, tab);
        await assertNoHorizontalOverflow(page, `${tab} @ ${width}px`);

        if (width < 768) {
          await assertMinTouchTarget(page, `#mobile-nav-item-${tab}`, `Mobile nav ${tab} @ ${width}px`);

          if (tab === 'dashboard') {
            await assertMinTouchTarget(page, 'button:has-text("Start Session")', `Start Session @ ${width}px`);
          } else if (tab === 'history') {
            await assertMinTouchTarget(page, 'button:has-text("Monthly Reports")', `Monthly Reports toggle @ ${width}px`);
            await assertMinTouchTarget(page, '[data-testid="history-view-all-sessions"]', `View All sessions toggle @ ${width}px`);
          } else if (tab === 'manage') {
            await assertMinTouchTarget(page, 'button:has-text("Edit Program")', `Edit Program @ ${width}px`);
          }
        }
      }
    }

    await page.setViewportSize({ width: 1280, height: 900 });
    await clickPrimaryTab(page, 'dashboard');
    await page.getByRole('button', { name: 'Start Session' }).click();
    await expect(page.getByTestId('session-finish-button')).toBeVisible();
    await waitForAnimationsToSettle(page);

    for (const width of VIEWPORT_WIDTHS) {
      const height = width < 768 ? 844 : 900;
      await page.setViewportSize({ width, height });
      await assertNoHorizontalOverflow(page, `SessionView @ ${width}px`);
      await assertSingleRowSessionHeader(page, `${width}px`);

      if (width < 768) {
        await assertMinTouchTarget(page, 'input[aria-label="Set 1 weight"]', `Set 1 weight @ ${width}px`);
        await assertMinTouchTarget(page, 'input[aria-label="Set 1 reps"]', `Set 1 reps @ ${width}px`);
        await assertMinTouchTarget(page, 'button[aria-label="Mark set complete"]', `Mark set complete @ ${width}px`);
        await assertMinTouchTarget(page, 'button[aria-label="Delete this set"]', `Delete set @ ${width}px`);
      }
    }
  });

  test('verifies EmptyState and PrivacyPolicyModal action touch targets adapt between mobile (>=44px) and desktop (<=34px)', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await clickPrimaryTab(page, 'manage');

    await page.getByRole('button', { name: /Privacy Policy & Data Safety/i }).click();
    await waitForDialogReady(page);
    await assertMinTouchTarget(
      page,
      '[role="dialog"] button:has-text("Got It")',
      'PrivacyPolicyModal Got It mobile @ 390px',
      44
    );
    await page.setViewportSize({ width: 1280, height: 900 });
    const desktopGotItBox = await page.locator('[role="dialog"] button:has-text("Got It")').boundingBox();
    expect(desktopGotItBox!.height).toBeLessThanOrEqual(34);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Edit Program' }).click();
    await page.getByRole('button', { name: 'Exercises', exact: true }).click();
    await page.getByPlaceholder('Search by name, alias, muscle, equipment, or tag...').fill('zzzznonexistent');
    await expect(page.getByText('No exercises match your filters')).toBeVisible();
    const emptyStateActionSelector = 'button:has-text("Reset Filters")';
    await assertMinTouchTarget(page, emptyStateActionSelector, 'EmptyState default action mobile @ 390px', 44);
    await page.setViewportSize({ width: 1280, height: 900 });
    const desktopEmptyBtnBox = await page.locator(emptyStateActionSelector).boundingBox();
    expect(desktopEmptyBtnBox!.height).toBeLessThanOrEqual(34);
  });

  test('verifies mobile control geometry, ancestor/viewport clipping, occlusion, and non-overlapping same-layer hit regions across 320px-428px', async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await seedDeterministicTrainingHistory(page);

    const allMobileViolations: SurfaceMobileAuditFailure[] = [];

    for (const width of MOBILE_AUDIT_WIDTHS) {
      await page.setViewportSize({ width, height: 844 });

      await clickPrimaryTab(page, 'dashboard');
      await auditMobileInteractiveControls(page, 'Dashboard & Calendar', width, allMobileViolations);

      await clickPrimaryTab(page, 'history');
      await page.getByRole('button', { name: 'Sessions', exact: true }).click();
      await auditMobileInteractiveControls(page, 'History Sessions', width, allMobileViolations);
      await page.getByPlaceholder(/Search date/i).fill('zzzznonexistent');
      await expect(page.getByText('No Matching Sessions')).toBeVisible();
      await auditMobileInteractiveControls(page, 'History EmptyState', width, allMobileViolations);
      await page.getByRole('button', { name: 'Clear Filters' }).click();
      await page.getByRole('button', { name: 'Exercises', exact: true }).click();
      await expect(page.getByTestId('history-exercise-list')).toBeVisible();
      await auditMobileInteractiveControls(page, 'History Exercises', width, allMobileViolations);

      await clickPrimaryTab(page, 'analytics');
      await auditMobileInteractiveControls(page, 'Analytics', width, allMobileViolations);

      await clickPrimaryTab(page, 'manage');
      await auditMobileInteractiveControls(page, 'Manage', width, allMobileViolations);

      await page.getByRole('button', { name: /Privacy Policy & Data Safety/i }).click();
      await waitForDialogReady(page);
      await auditMobileInteractiveControls(page, 'PrivacyPolicyModal', width, allMobileViolations);
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);

      await page.getByRole('button', { name: 'Edit Program' }).click();
      await expect(page.getByTestId('cycle-list')).toBeVisible();
      await auditMobileInteractiveControls(page, 'CycleEditor', width, allMobileViolations);

      await page.getByTestId('cycle-slot-1').getByRole('button', { name: 'Open Routine' }).click();
      await expect(page.locator('button[aria-controls^="workout-ex-panel-"]').first()).toBeVisible();
      await auditMobileInteractiveControls(page, 'WorkoutEditor', width, allMobileViolations);

      await page.locator('button[aria-controls^="workout-ex-panel-"]').first().click();
      await page.getByRole('button', { name: /Edit Prescription/i }).first().click();
      await expect(page.getByRole('button', { name: 'Save Changes' })).toBeVisible();
      await auditMobileInteractiveControls(page, 'ExerciseEditor', width, allMobileViolations);

      await clickPrimaryTab(page, 'dashboard');
      await page.getByRole('button', { name: 'Start Session' }).click();
      await expect(page.getByTestId('session-finish-button')).toBeVisible();
      await waitForAnimationsToSettle(page);
      await auditMobileInteractiveControls(page, 'SessionView', width, allMobileViolations);

      await page.getByRole('button', { name: 'Exit session' }).click();
      await waitForDialogReady(page);
      await auditMobileInteractiveControls(page, 'ConfirmationDialog', width, allMobileViolations);
      await page.getByRole('button', { name: 'EXECUTE' }).click();
      await expect(page.getByRole('heading', { level: 1, name: 'Stay Aggressive' })).toBeVisible();
    }

    expect(
      allMobileViolations,
      `Mobile control geometry/clipping/occlusion violations:\n${JSON.stringify(allMobileViolations, null, 2)}`
    ).toEqual([]);
  });

  test('validates evaluateMobileInteractiveControls against visible, partially clipped, completely clipped, overlapping, and adjacent controls', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });

    const runScenario = async (scenarioId: string, html: string) => {
      await page.evaluate(
        ({ id, markup }) => {
          const existing = document.getElementById('mobile-audit-test-root');
          if (existing) existing.remove();
          const root = document.createElement('div');
          root.id = 'mobile-audit-test-root';
          root.setAttribute('data-scenario', id);
          root.style.position = 'fixed';
          root.style.top = '120px';
          root.style.left = '0px';
          root.style.width = '390px';
          root.style.height = '400px';
          root.style.zIndex = '99999';
          root.style.background = '#09090e';
          root.innerHTML = markup;
          document.body.appendChild(root);
        },
        { id: scenarioId, markup: html }
      );
      return evaluateMobileInteractiveControls(page, `Fixture:${scenarioId}`, 390, {
        rootSelector: '#mobile-audit-test-root',
        autoScrollDocument: false,
      });
    };

    try {
      // 1. Fully visible control (>=44x44) passes
      const visibleViolations = await runScenario(
        'fully-visible',
        '<button type="button" style="margin:24px;width:48px;height:48px;">Ok</button>'
      );
      expect(visibleViolations).toEqual([]);

      // 2. Partially clipped by scroll/overflow container fails below minimum visible hit height
      const partialViolations = await runScenario(
        'partially-clipped',
        '<div style="overflow-y:auto;height:28px;width:200px;"><button type="button" style="width:120px;height:48px;">Clipped Button</button></div>'
      );
      expect(partialViolations.some((v) => v.reason.includes('hit-box') && v.hitH <= 28.5)).toBe(true);

      // 3. Completely clipped by overflow ancestor fails explicitly (never skipped)
      const completeClipViolations = await runScenario(
        'completely-clipped',
        '<div style="overflow:hidden;height:48px;width:200px;"><div style="height:80px;"></div><button type="button" style="width:120px;height:48px;">Hidden Action</button></div>'
      );
      expect(
        completeClipViolations.some((v) => v.desc === 'Hidden Action' && v.reason.includes('clipped-to-zero'))
      ).toBe(true);

      // 4. Overlapping controls (occlusion via foreground sibling) fails both overlap and occlusion checks
      const overlappingViolations = await runScenario(
        'overlapping',
        '<div style="position:relative;height:120px;width:240px;">' +
          '<button type="button" style="position:absolute;left:16px;top:16px;width:60px;height:48px;">Under</button>' +
          '<button type="button" style="position:absolute;left:24px;top:16px;width:60px;height:48px;">Over</button>' +
          '</div>'
      );
      expect(overlappingViolations.some((v) => v.tag === 'overlap')).toBe(true);
      expect(overlappingViolations.some((v) => v.tag === 'occlusion')).toBe(true);

      // 5. Adjacent non-overlapping controls (edge-to-edge touching without overlap) pass cleanly
      const adjacentViolations = await runScenario(
        'adjacent',
        '<div style="display:flex;gap:0px;padding:16px;">' +
          '<button type="button" style="width:48px;height:48px;">Left</button>' +
          '<button type="button" style="width:48px;height:48px;">Right</button>' +
          '</div>'
      );
      expect(adjacentViolations).toEqual([]);
    } finally {
      await page.evaluate(() => {
        document.getElementById('mobile-audit-test-root')?.remove();
      });
    }
  });
});
