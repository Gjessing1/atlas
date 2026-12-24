import { expect, test, type Page } from '@playwright/test';
import { cameraState, project, waitForMap, quietStatus } from './helpers';

/** Drop a pin with a right-click at a screen point; returns where it landed. */
async function dropPinAt(page: Page, x: number, y: number): Promise<{ lat: number; lng: number }> {
  const at = await page.evaluate(([px, py]) => window.__atlasMap!.unproject([px!, py!]), [x, y]);
  await page.locator('.maplibregl-canvas').click({ button: 'right', position: { x, y } });
  await expect(page.locator('.place-card')).toBeVisible();
  return { lat: at.lat, lng: at.lng };
}

test.beforeEach(({ page }) => quietStatus(page));

test('Layers opens beside its desktop button with a fixed header while filtering', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await waitForMap(page);
  const toggle = page.getByRole('button', { name: /^Map layers/ });
  const menu = page.getByRole('group', { name: 'Map layers' });
  const search = menu.getByRole('searchbox', { name: 'Search layers' });
  await toggle.click();
  await expect(menu.getByText('All layers')).toBeVisible();
  const trigger = (await toggle.boundingBox())!;
  await expect
    .poll(async () => Math.abs((await menu.boundingBox())!.y - trigger.y))
    .toBeLessThan(1);
  const before = (await menu.boundingBox())!;
  const searchTop = (await search.boundingBox())!.y;
  expect(before.x + before.width).toBeLessThan(trigger.x);
  expect(before.y + before.height).toBeLessThanOrEqual(720);

  await search.fill('nothing-matches-this');
  await expect(menu.getByText('No layers match.')).toBeVisible();
  const filtered = (await menu.boundingBox())!;
  expect(filtered.y).toBeCloseTo(before.y, 1);
  expect((await search.boundingBox())!.y).toBeCloseTo(searchTop, 1);
  expect(filtered.height).toBeLessThan(before.height);
  await search.clear();
  await expect(menu.getByText('All layers')).toBeVisible();
  await menu.getByRole('button', { name: 'Close layers' }).click();
  await expect(toggle).toBeFocused();
});

test('Layers remains reachable above the toolbar on a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  await waitForMap(page);
  const toggle = page.getByRole('button', { name: /^Map layers/ });
  await toggle.click();
  const menu = page.getByRole('group', { name: 'Map layers' });
  const bounds = (await menu.boundingBox())!;
  expect(bounds.x).toBeGreaterThanOrEqual(0);
  expect(bounds.y).toBeGreaterThanOrEqual(0);
  expect(bounds.y + bounds.height).toBeLessThan((await toggle.boundingBox())!.y);
  await menu.getByRole('searchbox', { name: 'Search layers' }).fill('nothing-matches-this');
  await expect(menu.getByText('No layers match.')).toBeVisible();
  await menu.getByRole('switch', { name: 'Base map' }).scrollIntoViewIfNeeded();
  await expect(menu.getByRole('button', { name: 'Close layers' })).toBeInViewport();
});

test('Escape closes a quick switcher first, then the drawer behind it', async ({ page }) => {
  await page.goto('/');
  await waitForMap(page);

  // Collections opens on the left, clear of the control column on the right.
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  const sidebar = page.locator('.sidebar');
  await expect(sidebar).toBeVisible();

  await page.getByRole('button', { name: /^Map profile/ }).click();
  const menu = page.getByRole('radiogroup', { name: 'Map profile' });
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(sidebar).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(sidebar).toHaveCount(0);

  // Settings closes the same way, and at desktop width its categories are a
  // vertical list beside the page.
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.locator('.settings-panel');
  await expect(settings.getByRole('tablist')).toHaveAttribute('aria-orientation', 'vertical');
  await expect(settings.getByRole('tabpanel')).toContainText('Theme');
  await settings.getByRole('tab', { name: 'Navigation' }).click();
  await expect(settings.getByRole('tabpanel')).toContainText('Public transport');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
});

test('the profile switcher opens on the current profile and picks by keyboard', async ({
  page,
}) => {
  await page.goto('/');
  await waitForMap(page);

  const trigger = page.getByRole('button', { name: /^Map profile/ });
  await expect(trigger).toHaveAttribute('aria-label', 'Map profile: Explore');
  await trigger.click();
  await expect(page.getByRole('radio', { name: 'Explore' })).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('radio', { name: 'Drive' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('radiogroup', { name: 'Map profile' })).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-label', 'Map profile: Drive');
  await expect(trigger).toBeFocused();
});

test('opening a drawer moves the map only when it would cover the selected place', async ({
  page,
}) => {
  await page.goto('/');
  await waitForMap(page);
  const viewport = page.viewportSize()!;

  // A pin well clear of the right-hand drawer: Settings leaves the map alone.
  const clear = await dropPinAt(page, 200, viewport.height / 2 - 80);
  const before = await cameraState(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.locator('.settings-panel');
  await expect(settings).toBeVisible();
  await page.waitForTimeout(400);
  expect(await cameraState(page)).toEqual(before);
  expect((await project(page, clear.lat, clear.lng))[0]).toBeCloseTo(200, 0);
  await settings.getByRole('button', { name: 'Close panel' }).click();

  // A pin where the drawer opens: it is panned into the map still in view.
  const covered = await dropPinAt(page, viewport.width - 200, viewport.height / 2 - 80);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await expect(settings).toBeVisible();
  const drawerLeft = (await settings.boundingBox())!.x;
  await expect
    .poll(async () => (await project(page, covered.lat, covered.lng))[0])
    .toBeLessThan(drawerLeft - 40);
});

test('Customise profiles reorders, hides and adds profiles in the switcher', async ({ page }) => {
  await page.goto('/');
  await waitForMap(page);

  const trigger = page.getByRole('button', { name: /^Map profile/ });
  await trigger.click();
  await expect(page.locator('.profile-switch-menu')).toContainText('Map profiles');
  await page.getByRole('button', { name: 'Customise profiles' }).click();
  const settings = page.locator('.settings-panel');
  await expect(settings.getByRole('tab', { name: 'Activity profiles' })).toHaveAttribute(
    'aria-selected',
    'true',
  );

  // Move Ski above Hike & Run, and hide Drive.
  await settings.getByRole('button', { name: 'Move Ski up' }).click();
  await settings
    .getByRole('region', { name: 'Drive' })
    .getByRole('checkbox', { name: 'Quick switcher' })
    .uncheck();

  // A profile of one's own, working like Hike & Run.
  await settings.getByRole('button', { name: 'New profile' }).click();
  const form = settings.getByRole('region', { name: 'New profile' });
  await form.getByLabel('Name').fill('Trail run');
  await form.getByLabel('Works like').selectOption('hike');
  await form.getByRole('button', { name: 'Icon: run' }).click();
  await form.getByRole('button', { name: 'Create profile' }).click();
  const custom = settings.getByRole('region', { name: 'Trail run' });
  await expect(custom).toContainText('Like Hike & Run');

  await page.keyboard.press('Escape');
  await trigger.click();
  const radios = page.getByRole('radiogroup', { name: 'Map profile' }).getByRole('radio');
  await expect(radios).toHaveText([
    'Explore',
    'Cycle',
    'Ski',
    'Hike & Run',
    'Trail run',
    'Boat',
    'Fish & Hunt',
    'Curiosities',
  ]);
  await page.getByRole('radio', { name: 'Trail run' }).click();
  await expect(trigger).toHaveAttribute('aria-label', 'Map profile: Trail run');

  // Deleting the active custom profile falls back to the profile it worked like.
  await trigger.click();
  await page.getByRole('button', { name: 'Customise profiles' }).click();
  page.once('dialog', (dialog) => void dialog.accept());
  await settings
    .getByRole('region', { name: 'Trail run' })
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(settings.getByRole('region', { name: 'Trail run' })).toHaveCount(0);
  await expect(trigger).toHaveAttribute('aria-label', 'Map profile: Hike & Run');
});

test('a source raising an alert badges Settings, which opens on System and lists it', async ({
  page,
}) => {
  // The real status, with exactly one source alerting as the backend would after
  // two failures in a row.
  await page.route('**/api/status', async (route) => {
    const res = await route.fetch();
    const data = await res.json();
    for (const source of data.sources) source.alert = null;
    data.sources[0] = {
      ...data.sources[0],
      health: 'down',
      alert: 'failed twice in a row: HTTP 503',
    };
    await route.fulfill({ response: res, json: data });
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/');
  await waitForMap(page);
  const toggle = page.getByTestId('settings-toggle');
  await expect(page.getByTestId('status-alert-badge')).toHaveText('1');
  await expect(toggle).toHaveAccessibleName('Settings — 1 data source needs attention');

  await toggle.click();
  await expect(page.getByRole('tab', { name: /System/ })).toHaveAttribute('aria-selected', 'true');
  const alerts = page.getByTestId('status-alerts');
  await expect(alerts).toContainText('1 data source needs attention');
  await expect(alerts).toContainText('failed twice in a row: HTTP 503');
});
