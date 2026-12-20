import { expect, Page } from '@playwright/test';
import { waitForAnimationsToSettle } from './stabilization';

export async function assertSingleRowSessionHeader(page: Page, widthLabel: string): Promise<void> {
  const finishBtn = page.getByTestId('session-finish-button');
  await expect(finishBtn).toBeVisible();
  const finishBox = await finishBtn.boundingBox();
  expect(finishBox, `Finish button boundingBox missing at ${widthLabel}`).toBeTruthy();
  expect(
    finishBox!.height,
    `Finish button height (${finishBox!.height}px) < 44px at ${widthLabel}`
  ).toBeGreaterThanOrEqual(44);

  const layout = await page.evaluate(() => {
    const controls = document.querySelector('[data-testid="session-header-controls"]') as HTMLElement | null;
    if (!controls) return null;
    const controlsRect = controls.getBoundingClientRect();
    const children = Array.from(controls.children) as HTMLElement[];
    const childBoxes = children.map((c) => {
      const r = c.getBoundingClientRect();
      return {
        top: r.top,
        bottom: r.bottom,
        left: r.left,
        right: r.right,
        height: r.height,
        width: r.width,
        centerY: r.top + r.height / 2,
      };
    });
    return {
      controlsRect: {
        left: controlsRect.left,
        right: controlsRect.right,
        height: controlsRect.height,
        scrollWidth: controls.scrollWidth,
        clientWidth: controls.clientWidth,
      },
      viewportWidth: document.documentElement.clientWidth,
      childBoxes,
    };
  });

  expect(layout, `Session header controls missing at ${widthLabel}`).toBeTruthy();
  expect(layout!.childBoxes.length).toBe(3);
  expect(
    layout!.controlsRect.scrollWidth,
    `Session header controls horizontal overflow at ${widthLabel}`
  ).toBeLessThanOrEqual(layout!.controlsRect.clientWidth + 1);
  expect(layout!.controlsRect.right).toBeLessThanOrEqual(layout!.viewportWidth + 1);
  expect(
    layout!.controlsRect.height,
    `Session header controls wrapped onto multiple lines (height=${layout!.controlsRect.height}) at ${widthLabel}`
  ).toBeLessThanOrEqual(52);

  const [timerBox, setsBox, finishWrapBox] = layout!.childBoxes;
  expect(Math.abs(timerBox.centerY - finishWrapBox.centerY)).toBeLessThanOrEqual(3);
  expect(Math.abs(setsBox.centerY - finishWrapBox.centerY)).toBeLessThanOrEqual(3);
  expect(timerBox.right).toBeLessThanOrEqual(setsBox.left + 1);
  expect(setsBox.right).toBeLessThanOrEqual(finishWrapBox.left + 1);
}

export async function completeAllSetsInActiveSession(page: Page): Promise<void> {
  const accordions = page.locator('button[aria-controls^="exercise-panel-"]');
  await expect(accordions.first()).toBeVisible();
  const exCount = await accordions.count();
  for (let i = 0; i < exCount; i++) {
    const acc = accordions.nth(i);
    if ((await acc.getAttribute('aria-expanded')) !== 'true') {
      await acc.click();
      await expect(acc).toHaveAttribute('aria-expanded', 'true');
      await waitForAnimationsToSettle(page);
    }
    while ((await page.getByRole('button', { name: 'Mark set complete' }).count()) > 0) {
      await page.getByRole('button', { name: 'Mark set complete' }).first().click();
    }
  }
}
