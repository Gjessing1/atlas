import { expect, test } from '@playwright/test';
import { mockSearch, pickProfile, waitForMap } from './helpers';

const LAYER = {
  id: 'hillshade',
  rev: 1,
  title: 'Hillshade',
  description: 'Terrain relief shading.',
  group: 'Terrain',
  attribution: '© Kartverket',
  maxzoom: 15,
  defaultOpacity: 0.35,
  identify: false,
};

test('every profile offers every layer and only chooses what starts on', async ({ page }) => {
  // Weakened ice is tagged for Fish & Hunt, Hunting and Ski. It used to vanish
  // from every other profile's switcher — and from its search — without trace.
  const iceWeak = {
    ...LAYER,
    id: 'ice-weak',
    title: 'Weakened ice',
    description: 'Ice weakened by hydropower regulation.',
    group: 'Water & depth',
    defaultOpacity: 0.5,
    profiles: ['fishing', 'hunting', 'ski'],
  };
  await page.route('**/api/layers', (route) =>
    route.fulfill({ json: { layers: [LAYER, iceWeak] } }),
  );
  await page.goto('/');
  await waitForMap(page);

  const menu = page.getByRole('group', { name: 'Map layers' });
  const iceSwitch = menu.getByRole('switch', { name: 'Weakened ice' });
  await page.getByRole('button', { name: /^Map layers/ }).click();
  await expect(menu.locator('.layer-switch-active')).toContainText('None');
  await menu.getByRole('searchbox', { name: 'Search layers' }).fill('weakened');
  await expect(iceSwitch).toHaveAttribute('aria-checked', 'false');
  await menu.getByRole('button', { name: 'Close layers' }).click();

  // The profile that lists it as a default starts it on.
  await pickProfile(page, 'Fish & Hunt');
  await page.getByRole('button', { name: /^Map layers/ }).click();
  await expect(
    menu.locator('.layer-switch-active').getByRole('switch', { name: 'Weakened ice' }),
  ).toHaveAttribute('aria-checked', 'true');
});

test('settings areas own layers and profile layout while map controls stay in one grid', async ({
  page,
}) => {
  await page.route('**/api/layers', (route) => route.fulfill({ json: { layers: [LAYER] } }));
  await page.goto('/');
  await waitForMap(page);

  const grid = page.locator('.map-control-grid');
  await expect(grid).toHaveCSS('display', 'flex');
  await expect(grid.getByRole('group', { name: 'Map tools' })).toBeVisible();
  await expect(grid.getByRole('group', { name: 'My position' })).toBeVisible();
  await expect(grid.getByRole('button', { name: 'Zoom in' })).toBeVisible();
  await expect(grid.getByRole('button', { name: 'Zoom out' })).toBeVisible();
  await expect(grid.getByRole('button', { name: 'Find my location' })).toBeVisible();
  await expect(grid.getByRole('button', { name: 'Map layers' })).toBeVisible();

  await grid.getByRole('button', { name: 'Map layers' }).click();
  const quickLayers = page.getByRole('group', { name: 'Map layers' });
  const active = quickLayers.locator('.layer-switch-active');
  await expect(active).toContainText('None');
  // Layers live behind their category; the first screen is the active list
  // and one row per category.
  await quickLayers.getByRole('button', { name: /^Terrain/ }).click();
  await quickLayers.getByRole('switch', { name: 'Hillshade' }).click();
  await expect(quickLayers.getByRole('switch', { name: 'Hillshade' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await quickLayers.getByRole('button', { name: /^Back to all layers/ }).click();
  await expect(active).toContainText('1 enabled');
  await expect(quickLayers.getByRole('button', { name: 'Terrain, 1 on' })).toBeVisible();
  // An active layer's switch must *look* on, not only say so to a screen reader.
  await expect(active.getByRole('switch', { name: 'Hillshade' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(active.locator('.layer-switch-control-on')).toHaveCount(1);
  await active.getByRole('switch', { name: 'Hillshade' }).click();
  await expect(active.getByRole('switch', { name: 'Hillshade' })).toHaveCount(0);
  // Search reaches a layer without knowing its category.
  await quickLayers.getByRole('searchbox', { name: 'Search layers' }).fill('hillsh');
  await expect(quickLayers.getByRole('switch', { name: 'Hillshade' })).toHaveCount(1);
  await quickLayers.getByRole('button', { name: 'Close layers' }).click();
  await expect(quickLayers).toHaveCount(0);

  const cells = await Promise.all(
    ['.profile-switch', '.layer-switch', '.map-zoom-controls', '.map-locate-control'].map(
      (selector) => grid.locator(selector).boundingBox(),
    ),
  );
  for (let i = 0; i < cells.length; i++) {
    for (let j = i + 1; j < cells.length; j++) {
      const a = cells[i]!;
      const b = cells[j]!;
      const overlaps =
        a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
      expect(overlaps).toBe(false);
    }
  }

  await page.getByRole('button', { name: 'Settings' }).click();
  const settings = page.locator('.settings-panel');
  // The tab names come from the shared settings-section list, so they are also
  // the row names Android shows.
  await expect(settings.getByRole('tab')).toHaveText([
    'Appearance',
    'Map layers',
    'Activity profiles',
    'Navigation',
    'Account & data',
    'System',
  ]);
  await settings.getByRole('tab', { name: 'Map layers' }).click();
  await expect(settings.getByText('Hillshade', { exact: true })).toBeVisible();

  await settings.getByRole('tab', { name: 'Activity profiles' }).click();
  const ski = settings.locator('.profile-settings-card').filter({ hasText: 'Ski' });
  await ski.getByRole('checkbox', { name: 'Quick switcher' }).uncheck();
  await expect(grid.getByRole('radio', { name: 'Ski' })).toHaveCount(0);

  const hike = settings.locator('.profile-settings-card').filter({ hasText: 'Hike' });
  await hike.getByRole('checkbox', { name: 'Hillshade' }).check();
  await expect(hike.getByRole('checkbox', { name: 'Hillshade' })).toBeChecked();

  await settings.getByRole('button', { name: 'Close panel' }).click();
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await expect(page.locator('.sidebar .layers-section')).toHaveCount(0);
});

test('saving a search hit keeps its address on the card and in the editor', async ({ page }) => {
  await mockSearch(page);
  await page.goto('/');
  await waitForMap(page);

  await page.getByPlaceholder('Search places').fill('Preikestolen');
  await page.getByRole('option', { name: /Preikestolen/ }).click();
  const card = page.locator('.place-card');
  await expect(card).toContainText('Preikestolvegen 521, 4105 Jørpeland');
  await card.getByRole('button', { name: 'Save', exact: true }).click();
  // A search hit arrives with a name, so nothing opens by itself; the card's
  // own Edit action is the way into the editor for it.
  await card.getByRole('button', { name: 'Edit', exact: true }).click();

  await expect(page.locator('.place-edit-dialog')).toBeVisible();
  await page.getByRole('button', { name: 'Address: Preikestolvegen 521, 4105 Jørpeland' }).click();
  await expect(page.getByLabel('Address')).toHaveValue('Preikestolvegen 521, 4105 Jørpeland');
});

test('arrow keys pan the map without requiring canvas focus', async ({ page }) => {
  await page.goto('/');
  await waitForMap(page);

  const before = await page.evaluate(() => window.__atlasMap!.getCenter().lng);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press('ArrowRight');

  await expect
    .poll(() => page.evaluate(() => window.__atlasMap!.getCenter().lng))
    .toBeGreaterThan(before);
});
