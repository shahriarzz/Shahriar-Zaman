import { expect, Page } from '@playwright/test';
import { waitForAnimationsToSettle } from './stabilization';

export async function clickPrimaryTab(
  page: Page,
  tab: 'dashboard' | 'history' | 'analytics' | 'manage'
): Promise<void> {
  const isMobile = (page.viewportSize()?.width ?? 1280) < 768;
  const selector = isMobile ? `#mobile-nav-item-${tab}` : `#nav-item-${tab}`;
  await page.locator(selector).click();
  const expectedHeading: Record<'dashboard' | 'history' | 'analytics' | 'manage', string> = {
    dashboard: 'Stay Aggressive',
    history: 'History',
    analytics: 'Analytics',
    manage: 'Manage',
  };
  await expect(page.getByRole('heading', { level: 1, name: expectedHeading[tab] })).toBeVisible();
  await waitForAnimationsToSettle(page);
}
