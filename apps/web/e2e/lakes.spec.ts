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
  const now = new Date('2026-07-15T04:00:00Z');
  await page.clock.setFixedTime(now);
  let weatherRequests = 0;
  await page.route('**/api/weather?**', (route) => {
    weatherRequests++;
    return route.fulfill({
      json: {
        lat: 59.86,
        lon: 10.42,
        updatedAt: now.toISOString(),
        series: [0, 1, 2, 24, 25, 26].map((hour) => ({
          time: new Date(now.getTime() + hour * 3600_000).toISOString(),
          temp: 12,
          windSpeed: 2,
          windGust: 3,
          windFromDir: 200,
          cloud: 40,
          humidity: 70,
          pressure: 1015,
          precip: 0,
          precipProb: 0,
          symbol: 'partlycloudy_day',
        })),
      },
    });
  });
  const lake = {
    id: 5427,
    name: 'Semsvannet',
    surveyed: true,
    charted: true,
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
  // Without a GPU this profile's live catalog costs half a second a frame, and a busy host
  // spent the test's whole minute drawing it. One layer in a smaller window is a third of that.
  await page.setViewportSize({ width: 900, height: 600 });
  await page.route('**/api/layers', async (route) => {
    const { layers } = (await (await route.fetch()).json()) as { layers: { id: string }[] };
    await route.fulfill({ json: { layers: layers.filter(({ id }) => id === 'lake-fishing') } });
  });
  await page.route('**/api/potential/prepare', (route) =>
    route.fulfill({ json: { cells: [], ready: 0, working: 0, outsideCoverage: false } }),
  );
  await page.route('**/api/potential/lake?**', (route) => route.fulfill({ json: { lake } }));
  await page.route('**/api/potential/lake-fishing/*/explain?**', (route) =>
    route.fulfill({
      json: {
        score: 40,
        band: 'quiet',
        bandLabel: 'Quiet',
        factors: [],
        missing: [],
        summary: '',
        cell: '11/1083/596',
        layer: 'lake-fishing',
        target: 'orret',
        vocabulary: 'fishing',
        tier: 'Ordinary',
        standout: true,
        contrast: '',
        lake: { name: 'Semsvannet', tier: 'Ordinary', basis: 'depth', standout: true },
        depthM: 5,
        better: { lat: 59.862, lng: 10.42 },
        season: 'summer',
        notes: [],
        inputs: [],
      },
    }),
  );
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
        spots: body
          ? []
          : [
              {
                id: 'inlet',
                position: { lat: 59.859, lng: 10.414 },
                cell: '11/1083/596',
                rank: 0.98,
                cellRank: 0.98,
                score: 98,
                band: 'prime',
                bandLabel: 'Prime',
                reason: 'Inflow mouth right here.',
                factors: [],
                access: null,
                stand: null,
              },
            ],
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
  await page.getByRole('button', { name: /^Fish & game/ }).click();
  await page.getByRole('button', { name: 'Best spots in view' }).click();
  const panel = page.getByRole('complementary', { name: 'Best spots in view' });
  await expect(panel).toContainText('Framed area shortlist.');
  const days = panel.getByRole('group', { name: 'Fishing forecast day' });
  const today = days.getByRole('button', { name: 'Today' });
  const tomorrow = days.getByRole('button', { name: 'Tomorrow' });
  await expect(today).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('status')).toContainText('Today: ');
  await tomorrow.click();
  await expect(tomorrow).toHaveAttribute('aria-pressed', 'true');
  await expect(panel.getByRole('status')).toContainText('Tomorrow: ');
  await expect(panel).toContainText('Inflow mouth right here.');
  await today.click();
  await expect(panel.getByRole('status')).toContainText('Today: ');
  expect(weatherRequests).toBe(1);
  const box = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(panel).toContainText('No standout fishing spots on Semsvannet.');
  await expect(panel).toContainText('NVE depth contours');
  await expect
    .poll(() => page.evaluate(() => Boolean(window.__atlasMap!.getLayer('atlas-selected-lake'))))
    .toBe(true);
  await panel.getByRole('button', { name: 'Anything nearby' }).click();
  await expect(panel).toContainText('Framed area shortlist.');
  expect(
    await page.evaluate(() => Boolean(window.__atlasMap!.getLayer('atlas-selected-lake'))),
  ).toBe(false);

  // The same lake, reached from the card of a tapped point.
  await panel.getByRole('button', { name: 'Close' }).click();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: 'right' });
  const card = page.locator('.place-card');
  await expect(card).toContainText('Measured: about 5 m.');
  // Nothing is claimed about fish nobody has recorded.
  await expect(card).toContainText('Not known. We have no record of brown trout here.');
  await card.getByRole('button', { name: /^Stronger spot in the same lake/ }).click();
  await expect(card).toContainText('59.862');
  await card.getByRole('button', { name: 'Best spots in this lake' }).click();
  await expect(panel).toContainText('No standout fishing spots on Semsvannet.');
});
