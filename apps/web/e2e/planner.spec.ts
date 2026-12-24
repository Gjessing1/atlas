import { expect, test, type Page } from '@playwright/test';
import { mockRouting, project, waitForMap } from './helpers';

/** Every edit frames the route anew: let the map stop before pressing something that moves with it. */
async function mapAtRest(page: Page) {
  const places = () =>
    page
      .locator('.route-waypoint-marker')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().toJSON() as DOMRect));
  let last = '';
  let still = 0;
  await expect
    .poll(
      async () => {
        const now = JSON.stringify(await places());
        still = now === last ? still + 1 : 0;
        last = now;
        return still;
      },
      { intervals: [200] },
    )
    .toBeGreaterThanOrEqual(3);
}

test('map planner adds, inserts, drags, removes and undoes points', async ({ page }) => {
  await mockRouting(page);
  await page.goto('/#map=14/59.91/10.75&route=hike/59.905,10.745/59.913,10.752');
  await waitForMap(page);
  await expect(page.locator('.route-waypoint-marker')).toHaveCount(2);
  await expect(page.locator('.route-stats')).toBeVisible();

  // Empty map space appends; the routed line inserts into its own leg.
  await page.mouse.click(500, 170);
  await expect(page.locator('.route-waypoint-marker')).toHaveCount(3);
  await expect(page.locator('.route-stats')).toBeVisible();
  await mapAtRest(page);
  const [x, y] = await project(page, 59.909, 10.7485);
  await page.mouse.click(x, y);
  await expect(page.locator('.route-waypoint-marker')).toHaveCount(4);

  await mapAtRest(page);
  const marker = page.locator('.route-waypoint-marker').nth(3);
  const box = await marker.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 40, box!.y + box!.height / 2 - 30, { steps: 8 });
  await page.mouse.up();
  await expect(page.getByRole('button', { name: 'Undo point edit' })).toBeEnabled();

  await mapAtRest(page);
  await page.locator('.route-waypoint-marker').nth(3).click();
  await page.locator('.route-point-actions').getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.route-waypoint-marker')).toHaveCount(3);
  await page.getByRole('button', { name: 'Undo point edit' }).click();
  await expect(page.locator('.route-waypoint-marker')).toHaveCount(4);

  // Undo may frame the first marker under the elevation panel. Close that
  // surface just as a user would before choosing a map point.
  const profileClose = page.getByRole('button', { name: 'Close profile', exact: true });
  if (await profileClose.isVisible()) await profileClose.click();
  await page.locator('.route-waypoint-marker').first().click();
  await page
    .locator('.route-point-actions')
    .getByRole('button', { name: 'Straight line to next' })
    .click();
  await expect(page.getByRole('button', { name: 'Start navigation' })).toBeDisabled();
  await expect(page.locator('.route-leg-tag')).toHaveCount(1);
});

test('the planner stays put while the elevation chart loads', async ({ page }) => {
  await mockRouting(page);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/ElevationProfile-*.js', async (route) => {
    await held;
    await route.continue();
  });
  const chartRequested = page.waitForRequest('**/ElevationProfile-*.js');
  await page.goto('/#map=14/59.91/10.75&route=hike/59.905,10.745/59.913,10.752');
  await waitForMap(page);
  await chartRequested;
  await expect(page.locator('.route-stats')).toBeVisible();
  await expect(page.locator('.route-panel')).toBeVisible();
  await expect(page.locator('.elevation-panel')).toHaveCount(0);
  release();
  await expect(page.locator('.elevation-panel')).toBeVisible();
  await expect(page.locator('.route-panel')).toBeVisible();
});

test('a 390 px map builds and trims a ten-point plan', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await mockRouting(page);
  await page.goto('/#map=14/59.91/10.75&route=hike/59.905,10.745/59.913,10.752');
  await waitForMap(page);
  await expect(page.locator('.route-waypoint-marker')).toHaveCount(2);
  for (let i = 0; i < 8; i++) {
    await page.mouse.click(115 + (i % 3) * 70, 165 + Math.floor(i / 3) * 65);
    await expect(page.locator('.route-waypoint-marker')).toHaveCount(i + 3);
  }
  const exposedPoint = await page.evaluate(() => {
    const panelTop = document.querySelector('.route-panel')!.getBoundingClientRect().top;
    return [...document.querySelectorAll('.route-waypoint-marker')].findIndex(
      (marker) => marker.getBoundingClientRect().bottom < panelTop - 8,
    );
  });
  expect(exposedPoint).toBeGreaterThanOrEqual(0);
  await page.locator('.route-waypoint-marker').nth(exposedPoint).click();
  await page.locator('.route-point-actions').getByRole('button', { name: 'Remove' }).click();
  await expect(page.locator('.route-waypoint-marker')).toHaveCount(9);
  await page.getByRole('button', { name: 'Undo point edit' }).click();
  await expect(page.locator('.route-waypoint-marker')).toHaveCount(10);
});
