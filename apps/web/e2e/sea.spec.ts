import { expect, test, type Page } from '@playwright/test';
import { settingWritten, switchQuickLayer, trackSettingWrites, waitForMap } from './helpers';

const row = (id: string, title: string, extra: object = {}) => ({
  id,
  rev: 1,
  title,
  description: title,
  group: 'Water & depth',
  attribution: '© Kartverket',
  maxzoom: 18,
  defaultOpacity: 1,
  identify: false,
  ...extra,
});

const LAYERS = [
  row('anchorages', 'Anchorages', { identify: true }),
  row('nautical-chart', 'Nautical chart', {
    covers: true,
    coversLabels: true,
    identify: true,
    coverageNote: 'Tides are predictions for the coast.',
  }),
  row('sea-speed-limits', 'Boat speed limits'),
];

async function openSea(page: Page) {
  await page.route('**/api/layers**', (route) => route.fulfill({ json: { layers: LAYERS } }));
  await page.route('**/api/overlay/*/*/*/*.png**', (route) => route.abort());
  await page.route('**/api/overlay/nautical-chart/identify**', (route) =>
    route.fulfill({
      json: {
        results: [{ Tide: 'Rising until 22:21', 'Next high water': 'Wed 22:21 · 162 cm' }],
        atlasRows: [['Tide']],
      },
    }),
  );
  await page.route('**/api/overlay/anchorages/identify**', (route) =>
    route.fulfill({ json: { results: [{ Status: 'Public' }] } }),
  );
  await page.goto('/#map=13/60.3990/5.3000');
  await waitForMap(page);
}

/** The overlays on the map, bottom first. */
const drawn = (page: Page) =>
  page.evaluate(() =>
    window
      .__atlasMap!.getStyle()
      .layers.map((layer) => layer.id)
      .filter((id) => id.startsWith('atlas-overlay-')),
  );

const turnOn = async (page: Page, ...titles: string[]) => {
  for (const title of titles) {
    await switchQuickLayer(page, title);
    await page.keyboard.press('Escape');
  }
};

const tap = async (page: Page) => {
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
};

test('a whole map switched on last goes under the overlays, and over the basemap’s labels', async ({
  page,
}) => {
  await openSea(page);
  await turnOn(page, 'Anchorages', 'Boat speed limits');
  await expect
    .poll(() => drawn(page))
    .toEqual(['atlas-overlay-anchorages', 'atlas-overlay-sea-speed-limits']);
  await turnOn(page, 'Nautical chart');
  const order = [
    'atlas-overlay-nautical-chart',
    'atlas-overlay-anchorages',
    'atlas-overlay-sea-speed-limits',
  ];
  await expect.poll(() => drawn(page)).toEqual(order);
  // They used to trade places every time the map came to rest.
  const moves = await page.evaluate(async () => {
    const map = window.__atlasMap!;
    let count = 0;
    const move = map.moveLayer.bind(map);
    map.moveLayer = (id, before) => {
      count++;
      return move(id, before);
    };
    for (let i = 0; i < 6; i++) {
      map.fire('idle');
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    map.moveLayer = move;
    return count;
  });
  expect(moves).toBe(0);
  expect(await drawn(page)).toEqual(order);
  const basemapOver = () =>
    page.evaluate(() => {
      const layers = window.__atlasMap!.getStyle().layers;
      const chart = layers.findIndex((layer) => layer.id === 'atlas-overlay-nautical-chart');
      return layers.slice(chart + 1).filter((layer) => 'source-layer' in layer).length;
    });
  expect(await basemapOver()).toBe(0);
  // Off again, the marks go back under the names.
  await turnOn(page, 'Nautical chart');
  await expect.poll(() => drawn(page)).toEqual(order.slice(1));
  expect(
    await page.evaluate(() =>
      window.__atlasMap!.getStyle().layers.some((layer) => layer.id === 'atlas-cover-top'),
    ),
  ).toBe(false);
});

test('the chart’s three switches clear it and bring the same set back', async ({ page }) => {
  await trackSettingWrites(page);
  await openSea(page);
  const layersButton = page.getByRole('button', { name: /^Map layers/ });
  await turnOn(page, 'Anchorages', 'Nautical chart');
  const switches = page.getByRole('group', { name: 'Nautical chart shows' });
  const identify = page.locator('.place-card').getByTestId('place-card-identify');

  await tap(page);
  await expect(identify.locator('section')).toHaveCount(3);
  await expect(identify.locator('section').nth(0)).toContainText('Public');
  await expect(identify.locator('section').nth(1)).toContainText('Wed 22:21 · 162 cm');
  await expect(identify.locator('section').nth(1)).toContainText('Source: © Kartverket');
  await expect(identify.locator('section').nth(1)).not.toContainText('Rising');
  await expect(identify.locator('section').nth(2)).toContainText('Atlas explanations');
  await expect(identify.locator('section').nth(2)).toContainText('Rising until 22:21');
  await page.locator('.place-card').getByRole('button', { name: 'Close', exact: true }).click();

  await expect(switches).toHaveCount(0);
  await layersButton.click();
  await switches.getByRole('switch', { name: 'Layers' }).click();
  await switches.getByRole('switch', { name: 'Atlas explanations' }).click();
  await expect.poll(() => drawn(page)).toEqual(['atlas-overlay-nautical-chart']);
  let asked = 0;
  page.on('request', (request) => {
    if (request.url().includes('/identify')) asked++;
  });
  await tap(page);
  await page.waitForTimeout(500);
  await expect(page.locator('.place-card')).toHaveCount(0);
  expect(asked).toBe(0);
  // They live in the layer switcher, never on the map.
  await expect(switches).toHaveCount(0);

  await layersButton.click();
  await switches.getByRole('switch', { name: 'Layers' }).click();
  await expect
    .poll(() => drawn(page))
    .toEqual(['atlas-overlay-nautical-chart', 'atlas-overlay-anchorages']);
  await tap(page);
  await expect(identify).toContainText('Wed 22:21 · 162 cm');
  await expect(identify).not.toContainText('Rising');
  await page.locator('.place-card').getByRole('button', { name: 'Close', exact: true }).click();

  await layersButton.click();
  await switches.getByRole('switch', { name: 'Kartverket official' }).click();
  await expect.poll(() => drawn(page)).toEqual(['atlas-overlay-anchorages']);
  await settingWritten(page, 'local.layers.state');
  await page.waitForTimeout(500);
  await page.reload();
  await waitForMap(page);
  await layersButton.click();
  await expect(switches.getByRole('switch', { name: 'Kartverket official' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  await expect(switches.getByRole('switch', { name: 'Layers' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(switches.getByRole('switch', { name: 'Atlas explanations' })).toHaveAttribute(
    'aria-checked',
    'false',
  );
});
