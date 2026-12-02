import { expect, test, type Page } from '@playwright/test';

import { pickProfile, project, switchQuickLayer, waitForMap } from './helpers';

/**
 * The two Vegvesen Drive layers: road cameras (a still on tap) and the parking
 * register (counts on tap). The e2e server has no DATEX credentials and must
 * not depend on Vegvesen, so the catalog rows and the feeds are stubbed; what
 * runs for real is everything between a click and the card.
 */

const CAMERA = { lat: 59.84023, lng: 6.982517 };
const PARKING = { lat: 59.9208, lng: 10.75088 };

// 1×1 white JPEG.
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AVN//2Q==',
  'base64',
);

const meta = (id: string, title: string, extra: Record<string, unknown> = {}) => ({
  id,
  rev: 1,
  title,
  description: title,
  group: 'Driving',
  attribution: '© Statens vegvesen (NLOD)',
  minzoom: 6,
  maxzoom: 18,
  defaultOpacity: 1,
  identify: false,
  profiles: ['driving'],
  vector: true,
  ...extra,
});

async function stubDriveLayers(page: Page): Promise<{ stills: string[] }> {
  const stills: string[] = [];
  await page.route('**/api/layers', async (route) => {
    const res = await route.fetch();
    const body = (await res.json()) as { layers: { id: string }[] };
    const extra = [
      meta('road-cameras', 'Road cameras'),
      meta('parking-areas', 'Parking', { minzoom: 12, identify: true }),
    ].filter((row) => !body.layers.some((layer) => layer.id === row.id));
    await route.fulfill({ response: res, json: { ...body, layers: [...body.layers, ...extra] } });
  });
  await page.route('**/api/overlay/road-cameras/features*', (route) =>
    route.fulfill({
      json: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [CAMERA.lng, CAMERA.lat] },
            properties: {
              id: '1229047_1',
              name: 'Haukeli',
              towards: 'Røldal',
              roadNumber: 'E134',
              available: true,
              imageAt: '2026-12-02T09:32:58+01:00',
            },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [CAMERA.lng, CAMERA.lat] },
            properties: {
              id: '1229047_3',
              name: 'Haukeli',
              towards: 'Skredområdet',
              available: false,
            },
          },
        ],
      },
    }),
  );
  await page.route('**/api/overlay/road-cameras/images/**', (route) => {
    stills.push(new URL(route.request().url()).pathname);
    return route.fulfill({ body: JPEG, contentType: 'image/jpeg' });
  });
  await page.route('**/api/overlay/parking-areas/features*', (route) =>
    route.fulfill({
      json: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [PARKING.lng, PARKING.lat] },
            properties: { id: 32771 },
          },
        ],
      },
    }),
  );
  await page.route('**/api/overlay/parking-areas/identify*', (route) =>
    route.fulfill({
      json: {
        results: [
          {
            Name: 'Maridalsveien 10',
            Address: 'Maridalsveien 10, 0178 Oslo',
            Type: 'On-street',
            Spaces: '7 paid, 3 free',
            Operator: 'P-NORGE AS',
          },
        ],
        distancesM: [0],
      },
    }),
  );
  return { stills };
}

async function flyTo(page: Page, at: { lat: number; lng: number }, zoom: number) {
  await page.evaluate(
    ([lat, lng, z]) => window.__atlasMap!.jumpTo({ center: { lat: lat!, lng: lng! }, zoom: z! }),
    [at.lat, at.lng, zoom],
  );
  await page.evaluate(
    () => new Promise<void>((resolve) => window.__atlasMap!.once('idle', () => resolve())),
  );
}

/** Wait until a GeoJSON layer has drawn something at the point, then click it. */
async function clickDrawn(page: Page, layer: string, at: { lat: number; lng: number }) {
  await expect
    .poll(async () => {
      const [x, y] = await project(page, at.lat, at.lng);
      return page.evaluate(
        ([px, py, id]) =>
          window.__atlasMap!.getLayer(id as string)
            ? window.__atlasMap!.queryRenderedFeatures(
                [
                  [(px as number) - 6, (py as number) - 6],
                  [(px as number) + 6, (py as number) + 6],
                ],
                { layers: [id as string] },
              ).length
            : 0,
        [x, y, layer],
      );
    })
    .toBeGreaterThan(0);
  const [x, y] = await project(page, at.lat, at.lng);
  await page.mouse.click(x, y);
}

test('a road camera shows its latest still, and an out-of-order one says so', async ({ page }) => {
  const { stills } = await stubDriveLayers(page);
  await page.goto('/');
  await waitForMap(page);
  await pickProfile(page, 'Drive');
  await switchQuickLayer(page, 'Road cameras');
  await page.keyboard.press('Escape');
  await flyTo(page, CAMERA, 13);
  await clickDrawn(page, 'atlas-road-cameras-body', CAMERA);

  const identify = page.getByTestId('place-card-identify');
  await expect(identify).toContainText('Røldal');
  await expect(identify).toContainText('Out of order — no current image');
  const still = page.locator('.place-card-identify-image img');
  await expect(still).toHaveAttribute('alt', 'Road camera at Haukeli, looking towards Røldal');
  await expect(page.locator('.place-card-identify-image')).toContainText('Haukeli → Røldal');
  // Loaded through the backend proxy, for the working camera only.
  await expect.poll(() => still.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(1);
  expect(stills).toEqual(['/api/overlay/road-cameras/images/1229047_1']);
});

test('a registered parking area answers with its spaces', async ({ page }) => {
  await stubDriveLayers(page);
  await page.goto('/');
  await waitForMap(page);
  await pickProfile(page, 'Drive');
  await switchQuickLayer(page, 'Parking');
  await page.keyboard.press('Escape');
  await flyTo(page, PARKING, 17);
  await clickDrawn(page, 'atlas-parking-areas-dot', PARKING);

  const identify = page.getByTestId('place-card-identify');
  await expect(identify).toContainText('Parking');
  await expect(identify).toContainText('7 paid, 3 free');
  await expect(identify).toContainText('On-street');
  await expect(page.locator('.place-card-identify-image')).toHaveCount(0);
});
