import { expect, test, type Page } from '@playwright/test';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { waitForMap } from './helpers';
import { mockTransit, openDepartures, PLACE } from './transitFixture';

/** What the service route puts on the map, by kind. */
const drawn = (page: Page) =>
  page.evaluate(() => {
    const map = (window as unknown as { __atlasMap: MapLibreMap }).__atlasMap;
    if (!map.getSource('atlas-service')) return [];
    const kinds = map.querySourceFeatures('atlas-service').map((f) => String(f.properties['kind']));
    return [...new Set(kinds)].sort();
  });

const camera = (page: Page) =>
  page.evaluate(() => {
    const map = (window as unknown as { __atlasMap: MapLibreMap }).__atlasMap;
    const { lat, lng } = map.getCenter();
    return `${lat.toFixed(4)} ${lng.toFixed(4)} ${map.getZoom().toFixed(1)}`;
  });

test('the place card shows a few services by stop and direction, and a notice on demand', async ({
  page,
}) => {
  const asked = await mockTransit(page);
  await openDepartures(page);
  const board = page.getByTestId('nearby-departures');
  await expect(board.locator('.transit-row')).toHaveCount(5);
  await expect(board).toContainText('3 min walk');
  // One line both ways is two rows, each with its own platform and later times.
  await expect(board.getByRole('button', { name: /Ljabru/ })).toContainText('Platform A');
  await expect(board.getByRole('button', { name: /Øraker/ })).toContainText('Platform B');
  await expect(board).not.toContainText('Board on the other side');
  await board.getByRole('button', { name: 'Service notice for line 21' }).first().click();
  await expect(board).toContainText('Board on the other side of the road.');
  // Around the place, not the user.
  expect(asked[0]?.searchParams.get('lat')).toBe(String(PLACE.lat));
  expect(asked[0]?.searchParams.get('lon')).toBe(String(PLACE.lng));
});

test('a service is followed on the map, and Back returns to the list, then the card', async ({
  page,
}) => {
  await mockTransit(page);
  await openDepartures(page);
  await waitForMap(page);
  await page.getByRole('button', { name: 'View all departures' }).click();
  const list = page.getByRole('dialog', { name: 'Departures nearby' });
  await expect(list.locator('.transit-stop')).toHaveCount(2);
  await list.getByRole('button', { name: 'Show more stops' }).click();
  await expect(list.locator('.transit-stop')).toHaveCount(3);
  const body = list.locator('.transit-sheet-body');
  await body.evaluate((element) => (element.scrollTop = 60));
  const before = await camera(page);

  await list.getByRole('button', { name: /Øraker/ }).click();
  const route = page.getByRole('dialog', { name: 'Øraker' });
  await expect(route.locator('.transit-call')).toHaveCount(3);
  await expect(route).toContainText('Board here, platform B');
  await expect.poll(() => drawn(page)).toEqual(expect.arrayContaining(['board', 'ride', 'stop']));
  await route.getByRole('button', { name: /Skarpsno/ }).click();
  await expect(route.getByRole('button', { name: /Skarpsno/ })).toHaveAttribute(
    'aria-pressed',
    'true',
  );

  await page.keyboard.press('Escape');
  await expect(route).toHaveCount(0);
  expect(await body.evaluate((element) => element.scrollTop)).toBe(60);
  await expect.poll(() => drawn(page)).toEqual([]);
  await expect.poll(() => camera(page)).toBe(before);

  await page.keyboard.press('Escape');
  await expect(list).toHaveCount(0);
  await expect(page.getByTestId('nearby-departures').locator('.transit-row')).toHaveCount(5);
});

test('a route nobody has published is said so, never drawn as straight lines', async ({ page }) => {
  await mockTransit(page, { shapes: false });
  await openDepartures(page);
  await waitForMap(page);
  await page.getByRole('button', { name: /Øraker/ }).click();
  await expect(page.getByRole('dialog', { name: 'Øraker' })).toContainText(
    'has not published this route’s line',
  );
  await expect.poll(() => drawn(page)).toContain('stop');
  expect(await drawn(page)).not.toContain('ride');
});
