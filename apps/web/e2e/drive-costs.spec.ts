import { expect, test } from '@playwright/test';
import { mockRouting, pickProfile, project, switchQuickLayer, waitForMap } from './helpers';

/** Two Oslo-ring stations in one hour group, as `/api/route/tolls` answers. */
const station = (id: number, name: string, small: number) => ({
  id,
  name,
  scheme: 'Fjellinjen AS',
  lat: 59.915,
  lng: 10.7,
  bearingDeg: null,
  axisDeg: 90,
  rates: { small, smallEv: null, large: 161, rushSmall: null, rushSmallEv: null, rushLarge: null },
  rush: [],
  hourRule: 'first',
  hourRuleMinutes: 60,
  group: 230301,
});

test('a driving plan shows its toll total, and a registration lookup re-prices it', async ({
  page,
}) => {
  await mockRouting(page);
  await page.route('**/api/route/tolls', (route) =>
    route.fulfill({
      json: {
        passages: [
          { atM: 1200, station: station(1, 'E18 Bygdøylokket', 40) },
          { atM: 1800, station: station(2, 'E18 Maritim', 42) },
        ],
      },
    }),
  );
  await page.route('**/api/vehicle/lookup**', (route) =>
    route.fulfill({
      json: {
        vehicle: {
          plate: 'EV 12345',
          name: 'VOLKSWAGEN GOLF',
          euClass: 'M1',
          fuelLabel: 'Elektrisk',
          heightM: 1.45,
          widthM: 1.799,
          lengthM: 4.27,
          totalWeightKg: 2020,
          maxSpeedKph: 150,
          deregistered: false,
          toll: { size: 'small', fuel: 'electric', autopass: true },
        },
      },
    }),
  );

  await page.goto('/#map=13/59.915/10.7&route=car/59.92,10.66/59.91,10.75');
  await waitForMap(page);

  // A tagged petrol car by default: 40 kr − 20 %, the second station free
  // inside the first one's hour.
  const tolls = page.getByTestId('route-tolls');
  await expect(tolls).toContainText('Tolls ≈ 32 kr · 2 toll stations');
  await tolls.locator('summary').click();
  await expect(tolls).toContainText('Small vehicle, petrol/diesel · AutoPASS agreement −20 %');
  await expect(tolls).toContainText('E18 Maritim');
  await expect(tolls).toContainText('free · within the hour');

  // The registration fills the toll vehicle; an ordinary car gets no routing
  // profile, so no speed cap sneaks into the plan.
  await tolls.getByRole('button', { name: 'Change vehicle' }).click();
  await page.getByTestId('vehicle-plate').fill('ev 12345');
  await page.getByTestId('vehicle-lookup').click();
  const result = page.getByTestId('vehicle-lookup-result');
  await expect(result).toContainText('VOLKSWAGEN GOLF · Elektrisk · 1.45 m tall · 2020 kg');
  await expect(result).toContainText('Routing stays an ordinary car.');
  await expect(page.getByRole('radio', { name: 'Electric / hydrogen' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await expect(page.getByRole('radio', { name: 'Ordinary car' })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  await page.getByRole('button', { name: 'Close panel' }).click();

  // Re-priced without a reroute, and honest that no EV rate was published.
  await expect(tolls).toContainText('Small vehicle, electric');
  await expect(tolls).toContainText('No EV rate is published for 1 of these stations');
});

test('Drive draws height restrictions and a tap reads the clearance', async ({ page }) => {
  await page.route('**/api/layers**', (route) =>
    route.fulfill({
      json: {
        layers: [
          {
            id: 'height-restrictions',
            rev: 1,
            title: 'Height restrictions',
            description: 'Bridges, tunnels and gantries with their clearance',
            group: 'Driving',
            attribution: '© Statens vegvesen (NVDB)',
            maxzoom: 18,
            defaultOpacity: 1,
            identify: false,
            profiles: ['driving'],
            vector: true,
          },
        ],
      },
    }),
  );
  await page.route('**/api/overlay/height-restrictions/features**', (route) =>
    route.fulfill({
      json: {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [10, 60] },
            properties: {
              heightM: 3.2,
              signed: true,
              label: '3.2 m',
              kind: 'Bridge or underpass',
              road: 'E18',
              measuredM: 3.41,
            },
          },
        ],
      },
    }),
  );

  await page.goto('/#map=13/60/10');
  await waitForMap(page);
  await pickProfile(page, 'Drive');
  await switchQuickLayer(page, 'Height restrictions');
  await page.keyboard.press('Escape');

  const marker = await project(page, 60, 10);
  await expect
    .poll(() =>
      page.evaluate(
        ([x, y]) =>
          window.__atlasMap!.queryRenderedFeatures(
            [
              [x! - 10, y! - 10],
              [x! + 10, y! + 10],
            ],
            { layers: ['atlas-height-restrictions-disc'] },
          ).length,
        marker,
      ),
    )
    .toBe(1);
  const canvas = (await page.locator('canvas').first().boundingBox())!;
  await page.mouse.click(canvas.x + marker[0], canvas.y + marker[1]);
  const identify = page.getByTestId('place-card-identify');
  await expect(identify).toContainText('Height restriction');
  await expect(identify).toContainText('3.2 m');
  await expect(identify).toContainText('3.41 m');
  await expect(identify).toContainText('Bridge or underpass');
});
