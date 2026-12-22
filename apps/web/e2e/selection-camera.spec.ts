import { centerWithPointAt } from '@atlas/core';
import { expect, test, type Page } from '@playwright/test';
import { cameraState, mockSearch, project, waitForMap } from './helpers.js';

const HOME = { lat: 59.93, lng: 10.78 };
const stamp = { createdAt: 1, updatedAt: 1 };
const START = '/#map=14/59.91/10.75';

async function openWithHome(page: Page): Promise<void> {
  await mockSearch(page);
  await page.goto(START);
  await waitForMap(page);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'New folder', exact: true }).waitFor();
  await page.locator('.sidebar input[type=file][multiple]').setInputFiles({
    name: 'library.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        exportedAt: 10,
        collections: [],
        places: [
          {
            ...stamp,
            ...HOME,
            id: 'home',
            name: 'Hjem',
            address: 'Storgata 1',
            collectionId: null,
            notes: '',
            tags: [],
            icon: '📍',
            color: '#1967d2',
            visible: true,
            sortIndex: 0,
          },
        ],
        tracks: [],
        settings: {},
      }),
    ),
  });
  await expect(page.locator('.sidebar')).toContainText('Restored');
  await page.getByRole('button', { name: 'Close panel' }).click();
}

async function pickHome(page: Page): Promise<void> {
  const box = page.getByRole('combobox', { name: 'Search places' });
  await box.fill('hjem');
  await page.getByRole('option', { name: /Hjem/ }).first().click();
  await expect(page.locator('.place-card')).toBeVisible();
}

async function settle(page: Page): Promise<void> {
  await page.waitForTimeout(150);
  await page.waitForFunction(() => !window.__atlasMap!.isMoving());
}

/** Middle of the map between the top bar and the card, for a pin 40 px tall. */
async function openMiddle(page: Page): Promise<number> {
  const bar = (await page.locator('.topbar').boundingBox())!;
  const card = (await page.locator('.place-card').boundingBox())!;
  return (bar.y + bar.height + card.y) / 2 + 20;
}

const setCardHeight = (page: Page, height: string) =>
  page.locator('.place-card').evaluate((card: HTMLElement, value) => {
    card.style.boxSizing = 'border-box';
    card.style.height = value;
    card.style.maxHeight = value;
  }, height);

test.describe('phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('a saved place lands between the search bar and the card, at the same zoom', async ({
    page,
  }) => {
    await openWithHome(page);
    await page.evaluate(() => window.__atlasMap!.jumpTo({ zoom: 15.5 }));
    await pickHome(page);
    await settle(page);
    // The card may grow by a line as facts arrive; that alone must not move the map.
    const [x, y] = await project(page, HOME.lat, HOME.lng);
    expect(Math.abs(x - 195)).toBeLessThan(3);
    expect(Math.abs(y - (await openMiddle(page)))).toBeLessThan(40);
    expect((await cameraState(page)).zoom).toBeCloseTo(15.5, 3);
  });

  test('a card that grows over the pin moves it; a map the user panned stays put', async ({
    page,
  }) => {
    await openWithHome(page);
    await pickHome(page);
    await settle(page);
    await setCardHeight(page, '560px');
    await settle(page);
    const [, y] = await project(page, HOME.lat, HOME.lng);
    expect(Math.abs(y - (await openMiddle(page)))).toBeLessThan(3);

    // Shrinking leaves the pin visible, so the map stays.
    const placed = await cameraState(page);
    await setCardHeight(page, '300px');
    await settle(page);
    expect(await cameraState(page)).toEqual(placed);

    await page.mouse.move(200, 300);
    await page.mouse.down();
    await page.mouse.move(200, 440, { steps: 8 });
    await page.waitForTimeout(200);
    await page.mouse.up();
    await settle(page);
    const panned = await cameraState(page);
    expect(panned.lat).not.toBeCloseTo(placed.lat, 4);
    await setCardHeight(page, '600px');
    await settle(page);
    expect(await cameraState(page)).toEqual(panned);
  });

  test('turning the phone keeps the pin in the open map', async ({ page }) => {
    await openWithHome(page);
    await pickHome(page);
    await settle(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await settle(page);
    await settle(page);
    const [x, y] = await project(page, HOME.lat, HOME.lng);
    const card = (await page.locator('.place-card').boundingBox())!;
    expect(x).toBeGreaterThan(card.x + card.width);
    expect(y).toBeGreaterThan(40);
    expect(y).toBeLessThan(390);
  });

  test('a linked pin comes out from under its card', async ({ page }) => {
    await page.goto('/#map=14/59.91/10.75&pin=59.905/10.75');
    await waitForMap(page);
    await expect(page.locator('.place-card')).toBeVisible();
    await settle(page);
    const [, y] = await project(page, 59.905, 10.75);
    const card = (await page.locator('.place-card').boundingBox())!;
    expect(y).toBeLessThan(card.y);
  });
});

test('on a desktop the pin is centred beside the card, and a visible tap moves nothing', async ({
  page,
}) => {
  await openWithHome(page);
  await pickHome(page);
  await settle(page);
  const [x] = await project(page, HOME.lat, HOME.lng);
  const card = (await page.locator('.place-card').boundingBox())!;
  const width = page.viewportSize()!.width;
  expect(Math.abs(x - (card.x + card.width + width) / 2)).toBeLessThan(3);

  const before = await cameraState(page);
  await page.mouse.click(width - 300, 300, { button: 'right' });
  await expect(page.getByRole('button', { name: 'Remove pin' })).toBeVisible();
  await settle(page);
  expect(await cameraState(page)).toEqual(before);

  // Above a short card is open map too; under it is not.
  const pinCard = (await page.locator('.place-card').boundingBox())!;
  await page.mouse.click(200, pinCard.y - 60, { button: 'right' });
  await settle(page);
  expect(await cameraState(page)).toEqual(before);
  await page.locator('.place-card').getByRole('button', { name: 'Close' }).click();
  await page.mouse.click(200, pinCard.y + 60, { button: 'right' });
  await settle(page);
  expect(await cameraState(page)).not.toEqual(before);
});

test('the shared camera maths agrees with MapLibre when turned and tilted', async ({ page }) => {
  await page.goto(START);
  await waitForMap(page);
  const { width, height } = page.viewportSize()!;
  const view = { zoom: 14, bearing: 40, pitch: 50 };
  const offset = { x: 90, y: -120 };
  const center = centerWithPointAt(HOME, offset, view, { width, height });
  await page.evaluate((to) => window.__atlasMap!.jumpTo(to), { ...view, center });
  const [x, y] = await project(page, HOME.lat, HOME.lng);
  expect(x - width / 2).toBeCloseTo(offset.x, 0);
  expect(y - height / 2).toBeCloseTo(offset.y, 0);
});
