import { expect, test } from '@playwright/test';
import { switchQuickLayer, waitForMap } from './helpers';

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

test('a whole map switched on last goes under the overlays, and a tap on it gives the tide', async ({
  page,
}) => {
  await page.route('**/api/layers**', (route) =>
    route.fulfill({
      json: {
        layers: [
          row('anchorages', 'Anchorages'),
          row('nautical-chart', 'Nautical chart', { covers: true, identify: true }),
        ],
      },
    }),
  );
  await page.route('**/api/overlay/*/*/*/*.png**', (route) => route.abort());
  await page.route('**/api/overlay/nautical-chart/identify**', (route) =>
    route.fulfill({
      json: { results: [{ Tide: 'Rising until 22:21', 'Next high water': 'Wed 22:21 · 162 cm' }] },
    }),
  );

  await page.goto('/#map=13/60.3990/5.3000');
  await waitForMap(page);
  const drawn = () =>
    page.evaluate(() =>
      window
        .__atlasMap!.getStyle()
        .layers.map((layer) => layer.id)
        .filter((id) => id.startsWith('atlas-overlay-')),
    );
  await switchQuickLayer(page, 'Anchorages');
  await expect.poll(drawn).toEqual(['atlas-overlay-anchorages']);
  await page.keyboard.press('Escape');
  await switchQuickLayer(page, 'Nautical chart');
  await expect.poll(drawn).toEqual(['atlas-overlay-nautical-chart', 'atlas-overlay-anchorages']);
  await page.keyboard.press('Escape');

  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const identify = page.locator('.place-card').getByTestId('place-card-identify');
  await expect(identify).toContainText('Nautical chart');
  await expect(identify).toContainText('Rising until 22:21');
  await expect(identify).toContainText('Wed 22:21 · 162 cm');
});
