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

      // 6. Padding-box clipping: ancestor border-box is 54px high with 10px top/bottom borders -> 34px padding-box
      const paddingBoxViolations = await runScenario(
        'padding-box-clip',
        '<div style="overflow:hidden;box-sizing:border-box;border:10px solid #444;height:54px;width:160px;">' +
          '<button type="button" style="width:120px;height:48px;">Border Clip</button>' +
          '</div>'
      );
      expect(paddingBoxViolations.some((v) => v.desc === 'Border Clip' && v.hitH <= 34.5)).toBe(true);

      // 7. position:fixed descendant inside non-containing overflow:hidden ancestor is NOT falsely clipped
      const fixedDescendantViolations = await runScenario(
        'fixed-descendant',
        '<div style="overflow:hidden;width:10px;height:10px;">' +
          '<button type="button" style="position:fixed;top:160px;left:40px;width:64px;height:48px;">Fixed Escape</button>' +
          '</div>'
      );
      expect(fixedDescendantViolations).toEqual([]);

      // 8. ::after with pointer-events:none does NOT artificially inflate a small button to 44px
      const inertPseudoViolations = await runScenario(
        'inert-pseudo',
        '<style>.inert-btn{position:relative;width:24px;height:24px;}.inert-btn::after{content:"";position:absolute;inset:-14px;pointer-events:none;}</style>' +
          '<div style="padding:24px;"><button type="button" class="inert-btn">Tiny</button></div>'
      );
      expect(inertPseudoViolations.some((v) => v.desc === 'Tiny' && v.hitW <= 24.5 && v.hitH <= 24.5)).toBe(true);

      // 9. ::after receiving pointer events expands hit region to >=44x44
      const activePseudoViolations = await runScenario(
        'active-pseudo',
        '<style>.hit-btn{position:relative;width:24px;height:24px;}.hit-btn::after{content:"";position:absolute;inset:-12px;pointer-events:auto;}</style>' +
          '<div style="padding:24px;"><button type="button" class="hit-btn">Expanded</button></div>'
      );
      expect(activePseudoViolations).toEqual([]);

      // 10. Nested overflow clipping intersects every clipping ancestor
      const nestedClipViolations = await runScenario(
        'nested-clip',
        '<div style="overflow:hidden;width:200px;height:80px;">' +
          '<div style="overflow:auto;width:200px;height:30px;">' +
          '<button type="button" style="width:120px;height:48px;">Nested Clip</button>' +
          '</div></div>'
      );
      expect(nestedClipViolations.some((v) => v.desc === 'Nested Clip' && v.hitH <= 30.5)).toBe(true);

      // 11. Body-level overflow clipping is respected when auditing a control outside body height
      await page.evaluate(() => {
        document.getElementById('mobile-audit-test-root')?.remove();
        document.body.setAttribute('data-prev-overflow', document.body.style.overflow);
        document.body.setAttribute('data-prev-height', document.body.style.height);
        document.body.style.overflow = 'hidden';
        document.body.style.height = '180px';
        const wrap = document.createElement('div');
        wrap.id = 'mobile-audit-body-clip-root';
        wrap.style.position = 'absolute';
        wrap.style.top = '260px';
        wrap.style.left = '20px';
        wrap.innerHTML = '<button type="button" style="width:120px;height:48px;">Body Clipped</button>';
        document.body.appendChild(wrap);
      });
      const bodyClipViolations = await evaluateMobileInteractiveControls(
        page,
        'Fixture:body-clip',
        390,
        { rootSelector: '#mobile-audit-body-clip-root', autoScrollDocument: false }
      );
      await page.evaluate(() => {
        document.getElementById('mobile-audit-body-clip-root')?.remove();
        document.body.style.overflow = document.body.getAttribute('data-prev-overflow') || '';
        document.body.style.height = document.body.getAttribute('data-prev-height') || '';
        document.body.removeAttribute('data-prev-overflow');
        document.body.removeAttribute('data-prev-height');
      });
      expect(
        bodyClipViolations.some((v) => v.desc === 'Body Clipped' && v.reason.includes('clipped-to-zero'))
      ).toBe(true);

      // 12. position:fixed pseudo-element is measured relative to viewport, NOT parent padding box
      // Button sits at top:160px inside a 10x10 overflow:hidden box; its fixed ::after covers a 60x60 viewport box
      const fixedPseudoViolations = await runScenario(
        'fixed-pseudo-viewport',
        '<style>' +
          '.fp-btn{position:relative;width:24px;height:24px;margin:0;}' +
          '.fp-btn::after{content:"";position:fixed;top:160px;left:40px;width:60px;height:60px;pointer-events:auto;}' +
          '</style>' +
          '<div style="overflow:hidden;width:12px;height:12px;position:absolute;top:40px;left:40px;">' +
          '<button type="button" class="fp-btn">FixedPseudo</button>' +
          '</div>'
      );
      expect(fixedPseudoViolations.some((v) => v.tag === 'unsupported-pseudo-geometry')).toBe(false);
      // Button base box is clipped to 12x12, while fixed ::after covers 60x60 relative to viewport
      expect(fixedPseudoViolations.some((v) => v.desc === 'FixedPseudo' && v.reason.includes('hit-box'))).toBe(false);

      // 13. Percentage pseudo-element dimensions resolve accurately relative to containing box (200% of 24px = 48px)
      const pctPseudoViolations = await runScenario(
        'pct-pseudo-dimensions',
        '<style>' +
          '.pct-btn{position:relative;width:24px;height:24px;padding:0;border:0;}' +
          '.pct-btn::after{content:"";position:absolute;top:-50%;left:-50%;width:200%;height:200%;pointer-events:auto;}' +
          '</style>' +
          '<div style="padding:32px;"><button type="button" class="pct-btn">PctPseudo</button></div>'
      );
      expect(pctPseudoViolations).toEqual([]);

      // 14. Unsupported calc() / non-px non-% pseudo-element geometry is excluded with explicit diagnostic
      const calcPseudoResult = await page.evaluate(() => {
        const existing = document.getElementById('mobile-audit-test-root');
        if (existing) existing.remove();
        const root = document.createElement('div');
        root.id = 'mobile-audit-test-root';
        root.style.position = 'fixed';
        root.style.top = '120px';
        root.style.left = '0px';
        root.style.width = '390px';
        root.style.height = '400px';
        root.style.zIndex = '99999';
        root.style.background = '#09090e';
        root.innerHTML =
          '<style>' +
          '.calc-btn{position:relative;width:24px;height:24px;padding:0;border:0;}' +
          '.calc-btn::after{content:"";position:absolute;top:0;left:0;width:calc(100% + 24px);height:calc(100% + 24px);pointer-events:auto;}' +
          '</style>' +
          '<div style="padding:24px;"><button type="button" class="calc-btn">CalcPseudo</button></div>';
        document.body.appendChild(root);
        // Simulate a browser exposing unresolved calc() in computed style for deterministic unit verification
        const origGetComputedStyle = window.getComputedStyle.bind(window);
        (window as unknown as { __origGCS?: typeof getComputedStyle }).__origGCS = origGetComputedStyle;
        window.getComputedStyle = ((el: Element, pseudo?: string | null) => {
          const style = origGetComputedStyle(el, pseudo);
          if (pseudo === '::after' && (el as HTMLElement).classList?.contains('calc-btn')) {
            return new Proxy(style, {
              get(target, prop) {
                if (prop === 'width') return 'calc(100% + 24px)';
                if (prop === 'height') return 'calc(100% + 24px)';
                const value = Reflect.get(target, prop, target);
                return typeof value === 'function' ? value.bind(target) : value;
              },
            });
          }
          return style;
        }) as typeof getComputedStyle;
        return true;
      });
      expect(calcPseudoResult).toBe(true);
      const calcPseudoViolations = await evaluateMobileInteractiveControls(
        page,
        'Fixture:calc-pseudo',
        390,
        { rootSelector: '#mobile-audit-test-root', autoScrollDocument: false }
      );
      await page.evaluate(() => {
        const w = window as unknown as { __origGCS?: typeof getComputedStyle };
        if (w.__origGCS) {
          window.getComputedStyle = w.__origGCS;
          delete w.__origGCS;
        }
      });
      expect(
        calcPseudoViolations.some(
          (v) =>
            v.desc === 'CalcPseudo' &&
            v.tag === 'unsupported-pseudo-geometry' &&
            v.reason.includes('calc(100% + 24px)')
        )
      ).toBe(true);
      // Unsupported pseudo-element must NOT inflate the 24x24 hit-box
      expect(
        calcPseudoViolations.some(
          (v) => v.desc === 'CalcPseudo' && v.reason.includes('hit-box') && v.hitW <= 24.5 && v.hitH <= 24.5
        )
      ).toBe(true);
    } finally {
      await page.evaluate(() => {
        const w = window as unknown as { __origGCS?: typeof getComputedStyle };
        if (w.__origGCS) {
          window.getComputedStyle = w.__origGCS;
          delete w.__origGCS;
        }
        document.getElementById('mobile-audit-test-root')?.remove();
        document.getElementById('mobile-audit-body-clip-root')?.remove();
      });
    }
  });

  test('waitForAnimationsToSettle fails deterministically with diagnostics on paused finite animations', async ({
    page,
  }) => {
    await page.evaluate(() => {
      const el = document.createElement('div');
      el.id = 'paused-anim-probe';
      el.style.width = '20px';
      el.style.height = '20px';
      document.body.appendChild(el);
      const anim = el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1000, iterations: 1 });
      anim.pause();
    });

    try {
      await expect(waitForAnimationsToSettle(page, '#paused-anim-probe')).rejects.toThrow(
        /paused-finite-animation.*#paused-anim-probe.*paused/
      );
    } finally {
      await page.evaluate(() => {
        document.getElementById('paused-anim-probe')?.remove();
      });
    }
  });
});
