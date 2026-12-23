import { expect, test, type Page } from '@playwright/test';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { waitForMap } from './helpers';
import { mockTransit, openDepartures, PLACE, STOPS } from './transitFixture';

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

/** Where a stop is on the page, and what the map has drawn as its marker. */
const marker = (page: Page, name: keyof typeof STOPS) =>
  page.evaluate(({ lat, lng }) => {
    const map = (window as unknown as { __atlasMap: MapLibreMap }).__atlasMap;
    const { x, y } = map.project([lng, lat]);
    const view = map.getContainer().getBoundingClientRect();
    const drawn = map.getLayer('atlas-nearby-stops-dots')
      ? map.queryRenderedFeatures([x, y], { layers: ['atlas-nearby-stops-dots'] })
      : [];
    return { x: x + view.left, y: y + view.top, selected: drawn[0]?.properties['selected'] };
  }, STOPS[name]);
const still = (page: Page) =>
  page.waitForFunction(
    () => !(window as unknown as { __atlasMap: MapLibreMap }).__atlasMap.isMoving(),
  );

test('the place card shows a few services by stop and direction, and a notice on demand', async ({
  page,
}) => {
  const asked = await mockTransit(page);
  await openDepartures(page);
  const board = page.getByTestId('nearby-departures');
  await expect(board.locator('.transit-row')).toHaveCount(5);
  await expect(board).toContainText('3 min walk');
  // One line both ways is two rows, each with its own platform and later times.
  const inbound = board.getByRole('button', { name: /Ljabru/ });
  const outbound = board.getByRole('button', { name: /Øraker/ });
  await expect(inbound).toContainText('Via Nationaltheatret, Jernbanetorget · Platform A');
  await expect(outbound).toContainText('Via Skøyen · Platform B');
  await expect(inbound.locator('[data-heading]')).toHaveAttribute('data-heading', '90');
  await expect(outbound.locator('[data-heading]')).toHaveAttribute('data-heading', '225');
  await expect(inbound.locator('.transit-row-times')).toContainText(/3 min\s*13 min/);
  // A route nobody knows gets no arrow and no via, but keeps its platform.
  const unknown = board.getByRole('button', { name: /Helsfyr/ });
  await expect(unknown).toContainText('Platform A');
  await expect(unknown).not.toContainText('Via');
  await expect(unknown.locator('[data-heading]')).toHaveCount(0);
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
  // The longer list is framed anew; what counts is the view that ends in.
  await still(page);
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

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the list leaves half the map, with its stops on it to tap', async ({ page }) => {
    await mockTransit(page);
    await openDepartures(page);
    await waitForMap(page);
    const before = await camera(page);
    await page.getByRole('button', { name: 'View all departures' }).click();
    const list = page.getByRole('dialog', { name: 'Departures nearby' });
    const top = async () => (await list.boundingBox())!.y;
    await expect.poll(top).toBeCloseTo(422, 0);

    // Everything listed is in the part of the map left open, clear of the search bar.
    // Solli may be marked already: the list opens under the pointer.
    await expect.poll(async () => typeof (await marker(page, 'Solli')).selected).toBe('boolean');
    await still(page);
    const bar = (await page.locator('.topbar').boundingBox())!;
    for (const name of ['Solli', 'Niels Juels gate'] as const) {
      const { x, y } = await marker(page, name);
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(390);
      expect(y).toBeGreaterThan(bar.y + bar.height);
      expect(y).toBeLessThan(422);
    }

    // A tap on the map marks the stop and scrolls to it, however far down it is.
    const second = await marker(page, 'Niels Juels gate');
    await page.mouse.click(second.x, second.y);
    await expect.poll(async () => (await marker(page, 'Niels Juels gate')).selected).toBe(true);
    const section = list.getByRole('region', { name: 'Niels Juels gate' });
    await expect(section).toHaveAttribute('data-highlighted', 'true');
    await expect
      .poll(async () => (await section.boundingBox())!.y + (await section.boundingBox())!.height)
      .toBeLessThan(845);
    const moved = await camera(page);

    // Touching the other stop's departures marks that one, and leaves the map where it is.
    await list
      .getByRole('region', { name: 'Solli' })
      .locator('.transit-notice-button')
      .first()
      .click();
    await expect.poll(async () => (await marker(page, 'Solli')).selected).toBe(true);
    expect((await marker(page, 'Niels Juels gate')).selected).toBe(false);
    expect(await camera(page)).toBe(moved);

    // Up to full height for reading, and back down to be shown a stop.
    await list.locator('.sheet-grabber').click();
    await expect.poll(top).toBeLessThan(110);
    await list.getByRole('button', { name: /^Solli/ }).click();
    await expect.poll(top).toBeCloseTo(422, 0);

    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
    await expect.poll(() => camera(page)).toBe(before);
  });
});
