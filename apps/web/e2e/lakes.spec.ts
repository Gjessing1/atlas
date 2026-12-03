import { expect, test } from '@playwright/test';
import { pickProfile, switchQuickLayer, waitForMap } from './helpers';

test('Lake depth draws soundings and contours from the GeoJSON overlay', async ({ page }) => {
  await page.route('**/api/layers', (route) =>
    route.fulfill({
      json: {
        layers: [
          {
            id: 'lake-depth',
            rev: 2,
            title: 'Lake depth',
            group: 'Water & depth',
            attribution: 'NVE',
            maxzoom: 15,
            defaultOpacity: 0.8,
            vectorFeatures: true,
          },
        ],
      },
    }),
  );
  let rasterRequests = 0;
  await page.route('**/api/overlay/lake-depth/**.png**', (route) => {
    rasterRequests++;
    return route.abort();
  });
  await page.route('**/api/overlay/lake-depth/features?**', (route) =>
    route.fulfill({
      json: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { dybde_m: -8 },
            geometry: { type: 'Point', coordinates: [10.42, 59.86] },
          },
          {
            type: 'Feature',
            properties: { dybde_m: -10 },
            geometry: {
              type: 'LineString',
              coordinates: [
                [10.415, 59.86],
                [10.425, 59.86],
              ],
            },
          },
        ],
      },
    }),
  );
  await page.goto('/#map=14/59.86/10.42');
  await waitForMap(page);
  await switchQuickLayer(page, 'Lake depth');
  await page.keyboard.press('Escape');
  await expect
    .poll(() =>
      page.evaluate(() => {
        const map = window.__atlasMap!;
        const layers = ['atlas-lake-depth-soundings', 'atlas-lake-depth-contours'];
        return layers.every((id) => map.getLayer(id))
          ? [
              ...new Set(
                map.queryRenderedFeatures({ layers }).map((feature) => feature.properties.dybde_m),
              ),
            ].sort()
          : [];
      }),
    )
    .toEqual([-10, -8]);
  expect(rasterRequests).toBe(0);
});

test('tapping a lake scopes the shortlist and Anything nearby restores the framed ranking', async ({
  page,
}) => {
  const lake = {
    id: 5427,
    name: 'Semsvannet',
    surveyed: true,
    bbox: [10.41, 59.85, 10.43, 59.87],
    polygons: [
      [
        [
          [10.41, 59.85],
          [10.43, 59.85],
          [10.43, 59.87],
          [10.41, 59.87],
          [10.41, 59.85],
        ],
      ],
    ],
  };
  await page.route('**/api/potential/prepare', (route) =>
    route.fulfill({ json: { cells: [], ready: 0, working: 0, outsideCoverage: false } }),
  );
  await page.route('**/api/potential/lake?**', (route) => route.fulfill({ json: { lake } }));
  await page.route('**/api/potential/lake-fishing/*/spots?**', (route) => {
    const body = route.request().postDataJSON();
    if (body) {
      expect(body.lake).toEqual({ name: lake.name, polygons: lake.polygons });
      expect(body.bbox).toEqual(lake.bbox);
    }
    return route.fulfill({
      json: {
        layer: 'lake-fishing',
        target: 'orret',
        vocabulary: 'fishing',
        mode: 'habitat',
        spots: [],
        pending: 0,
        flat: 0,
        accessAvailable: false,
        note: body ? 'No standout fishing spots on Semsvannet.' : 'Framed area shortlist.',
      },
    });
  });
  await page.goto('/#map=13/59.86/10.42');
  await waitForMap(page);
  await pickProfile(page, 'Fish & Hunt');
  await page.evaluate(() => window.__atlasMap!.jumpTo({ center: [10.42, 59.86], zoom: 13 }));
  await switchQuickLayer(page, 'Lake fishing potential');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Best spots in view' }).click();
  const panel = page.getByRole('complementary', { name: 'Best spots in view' });
  await expect(panel).toContainText('Framed area shortlist.');
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(panel).toContainText('No standout fishing spots on Semsvannet.');
  await expect(panel).toContainText('NVE depth survey');
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__atlasMap!.getLayer('atlas-selected-lake'))))
    .toBe(true);
  await panel.getByRole('button', { name: 'Anything nearby' }).click();
  await expect(panel).toContainText('Framed area shortlist.');
  expect(
    await page.evaluate(() => Boolean(window.__atlasMap!.getLayer('atlas-selected-lake'))),
  ).toBe(false);
});
