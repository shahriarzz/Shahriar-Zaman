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

  test('verifies Round 2 computed CSS transitions (scale, translate, opacity), Dialog portal mid-tab-transition stacking, accordion rapid toggling, Dashboard count-up non-replay, and chart animations', async ({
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

      // 1. Computed CSS transitions: button scale, mobile nav scale, StatCard translate+opacity
      const buttonTransition = await page.getByRole('button', { name: 'Start Session' }).evaluate((el) => {
        const s = window.getComputedStyle(el);
        return { transitionProperty: s.transitionProperty, transitionDuration: s.transitionDuration };
      });
      expect(buttonTransition.transitionProperty, `Button transition @ ${viewport.label}`).toContain('scale');
      expect(buttonTransition.transitionDuration).toContain('0.12s');

      if (viewport.width < 1024) {
        const mobileNavTransition = await page.locator('#mobile-nav-item-history').evaluate((el) => {
          const s = window.getComputedStyle(el);
          return { transitionProperty: s.transitionProperty, transitionDuration: s.transitionDuration };
        });
        expect(mobileNavTransition.transitionProperty, `Mobile nav transition @ ${viewport.label}`).toContain('scale');
        expect(mobileNavTransition.transitionDuration).toContain('0.12s');
      }

      const statTransition = await page.locator('[data-stat-transition="opacity"]').first().evaluate((el) => {
        const s = window.getComputedStyle(el);
        return { transitionProperty: s.transitionProperty, transitionDuration: s.transitionDuration };
      });
      expect(statTransition.transitionProperty, `StatCard transition @ ${viewport.label}`).toContain('translate');
      expect(statTransition.transitionProperty).toContain('opacity');
      expect(statTransition.transitionDuration).toContain('0.16s');

      // 2. Dashboard KPI count-up on first load does NOT replay after tab switch away and back
      await waitForAnimationsToSettle(page);
      const firstMountCountUpCount = await page.locator('[data-stat-countup="true"]').count();
      expect(firstMountCountUpCount).toBeGreaterThanOrEqual(1);
      await clickPrimaryTab(page, 'history');
      await expect(page.locator('[data-testid="tab-content-transition"]')).toHaveAttribute('data-tab', 'history');

      // 3. Open StatCard info Dialog immediately after switching back to Dashboard (during the 160ms tab transition)
      await clickPrimaryTab(page, 'dashboard');
      const infoBtn = page.getByRole('button', { name: 'Explain Scheduled Streak' });
      await infoBtn.click();
      const dialog = page.getByRole('dialog');
      await expect(dialog).toBeVisible();

      const portalCheck = await dialog.evaluate((el) => {
        const overlay = el.closest('.fixed');
        return {
          isDirectBodyChild: overlay?.parentElement === document.body,
          overlayZIndex: overlay ? Number(window.getComputedStyle(overlay).zIndex) : 0,
        };
      });
      expect(portalCheck.isDirectBodyChild).toBe(true);
      expect(portalCheck.overlayZIndex).toBeGreaterThanOrEqual(9999);
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();

      // Returning to Dashboard must NOT replay count-up
      expect(await page.locator('[data-stat-countup="true"]').count()).toBe(0);
    }

    // 4. Session check-icon computed scale/opacity transition + completion/reversal + accordion open/close/rapid toggle
    await page.setViewportSize({ width: 390, height: 844 });
    await page.getByRole('button', { name: 'Start Session' }).click();
    await expect(page.getByTestId('session-finish-button')).toBeVisible();

    const firstDoneBtn = page.getByRole('button', { name: 'Mark set complete' }).first();
    const checkIconStyle = await firstDoneBtn.evaluate((btn) => {
      const svg = btn.querySelector('svg');
      const s = svg ? window.getComputedStyle(svg) : null;
      return {
        transitionProperty: s?.transitionProperty,
        transitionDuration: s?.transitionDuration,
        opacity: s?.opacity,
      };
    });
    expect(checkIconStyle.transitionProperty).toContain('scale');
    expect(checkIconStyle.transitionProperty).toContain('opacity');
    expect(checkIconStyle.transitionDuration).toContain('0.12s');
    expect(Number(checkIconStyle.opacity)).toBeCloseTo(0.75, 2);

    // Complete & reverse
    await firstDoneBtn.click();
    const undoBtn = page.getByRole('button', { name: 'Mark set incomplete' }).first();
    await expect(undoBtn).toBeVisible();
    await waitForAnimationsToSettle(page);
    expect(Number(await undoBtn.locator('svg').evaluate((el) => window.getComputedStyle(el).opacity))).toBe(1);
    await undoBtn.click();
    await expect(page.getByRole('button', { name: 'Mark set complete' }).first()).toBeVisible();

    // Preserving unsaved set input & focus across rapid accordion toggling
    const firstWeightInput = page.getByLabel('Set 1 weight').first();
    await firstWeightInput.fill('92.5');
    const toggleButtons = page.locator('button[aria-expanded][aria-controls^="exercise-panel-"]');
    const firstToggle = toggleButtons.first();
    await expect(firstToggle).toHaveAttribute('aria-expanded', 'true');
    const panelId = await firstToggle.getAttribute('aria-controls');

    // Blur input first to avoid the pre-existing src/index.css :has(input:focus) 62px mid-tap layout shift
    await firstWeightInput.blur();
    const states: Array<string | null> = [];
    for (let i = 0; i < 4; i++) {
      await firstToggle.click();
      states.push(await firstToggle.getAttribute('aria-expanded'));
    }
    expect(states).toEqual(['false', 'true', 'false', 'true']);
    await expect(firstToggle).toBeFocused();
    await expect(page.locator(`#${panelId}`)).toBeVisible();
    await expect(page.getByLabel('Set 1 weight').first()).toHaveValue('92.5');

    // Full collapse unmounts panel cleanly after 160ms
    await firstToggle.click();
    await expect(firstToggle).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator(`#${panelId}`)).toBeHidden();

    // Exit session back to Dashboard
    await page.getByRole('button', { name: 'Exit session' }).click();
    await page.getByRole('button', { name: 'EXECUTE' }).click();

    // 5. Chart SVG rendering on Analytics (and instant tooltip/no animation under reduced motion)
    await clickPrimaryTab(page, 'analytics');
    const chapter03 = page.getByText('03 · Records & Long-Term Progress');
    await chapter03.scrollIntoViewIfNeeded();
    const chartImg = page.locator('[role="img"][aria-label*="Estimated 1RM progression chart"]');
    await expect(chartImg).toBeVisible();
    await expect(chartImg.locator('svg.recharts-surface')).toBeVisible();

    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.reload();
    await clickPrimaryTab(page, 'analytics');
    await page.getByText('03 · Records & Long-Term Progress').scrollIntoViewIfNeeded();
    await chartImg.scrollIntoViewIfNeeded();
    await expect(chartImg.locator('svg.recharts-surface')).toBeVisible();
    await expect(chartImg.locator('svg.recharts-surface .recharts-area, svg.recharts-surface .recharts-dot').first()).toBeAttached();
    const activeChartAnims = await chartImg.evaluate((el) => el.getAnimations({ subtree: true }).length);
    expect(activeChartAnims).toBe(0);
  });
});
