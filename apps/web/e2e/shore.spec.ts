import { expect, test, type Page } from '@playwright/test';
import { pickProfile, waitForMap } from './helpers';

const NOW = new Date('2026-12-08T12:00:00Z');
const POSITION = { lat: 59.4, lng: 10.6 };

/** The shore surface over Larkollen, one ranked spot in it, and the tide as given. */
async function shoreFixture(page: Page, tides: object | null, spots = 1) {
  await page.clock.setFixedTime(NOW);
  await page.route('**/api/weather?**', (route) => route.fulfill({ json: { series: [] } }));
  await page.route('**/api/potential/prepare', (route) =>
    route.fulfill({ json: { cells: [], ready: 0, working: 0, outsideCoverage: false } }),
  );
  await page.route('**/api/potential/shore/conditions?**', (route) =>
    route.fulfill({ json: { tides } }),
  );
  await page.route('**/api/potential/shore-fishing/*/spots?**', (route) =>
    route.fulfill({
      json: {
        layer: 'shore-fishing',
        target: 'sjoorret-sjo',
        vocabulary: 'fishing',
        mode: 'habitat',
        spots: Array.from({ length: spots }, (_, i) => ({
          id: `shore-${i}`,
          position: POSITION,
          cell: '11/1084/602',
          rank: 0.99,
          cellRank: 0.99,
          score: 99,
          band: 'prime',
          bandLabel: 'Prime',
          reason: 'Cast west: about 15 m deep within 60 m. A steep drop-off within a cast.',
          factors: [],
          access: null,
          stand: null,
        })),
        pending: 0,
        flat: 0,
        accessAvailable: true,
        note: spots ? null : 'Ytre Hvaler is closed to all fishing.',
      },
    }),
  );
}

async function openShore(page: Page) {
  await page.goto('/#map=13/59.4/10.6');
  await waitForMap(page);
  await pickProfile(page, 'Fish & Hunt');
  await page.getByRole('button', { name: /^Fish & game/ }).click();
  await page.getByRole('button', { name: 'Shore fishing', exact: true }).click();
  return page.locator('.spots-panel');
}

test('one tap ranks the shore in view, with the tide and which way to cast', async ({ page }) => {
  const at = (minutes: number) => NOW.getTime() + minutes * 60_000;
  await shoreFixture(page, {
    station: 'Viker',
    events: [
      { kind: 'high', at: at(-1), heightCm: 70 },
      { kind: 'low', at: at(1), heightCm: 45 },
      { kind: 'high', at: at(10), heightCm: 80 },
    ],
  });
  const panel = await openShore(page);
  await expect(panel).toContainText('Sea trout');
  await expect(panel.locator('.shore-tides')).toContainText('45 cm');
  await expect(panel.locator('.shore-tides')).toContainText('80 cm');
  await expect(panel.locator('.shore-tides')).not.toContainText('70 cm');
  await expect(panel.getByRole('link', { name: 'Fishing rules' })).toBeVisible();
  await expect(panel.getByRole('listitem')).toContainText('Cast west');
  // The surface is on, so the way into it has done its job.
  const menu = page.getByRole('button', { name: /^Fish & game: Sea trout, Shore/ });
  await menu.click();
  await expect(page.getByRole('slider', { name: 'Opacity' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Shore fishing', exact: true })).toHaveCount(0);
});

test('a missing tide and an empty shore both say so, with the rules at hand', async ({ page }) => {
  await shoreFixture(page, null);
  const panel = await openShore(page);
  await expect(panel).toContainText('Tide predictions are unavailable');

  await page.unroute('**/api/potential/shore-fishing/*/spots?**');
  await shoreFixture(page, null, 0);
  await page.evaluate(() => window.__atlasMap!.jumpTo({ center: [10.95, 59.05], zoom: 13 }));
  await expect(panel).toContainText('Ytre Hvaler is closed to all fishing.');
  await expect(panel.getByRole('link', { name: 'Fishing rules' })).toBeVisible();
});

test('a tap on water that is left out says why', async ({ page }) => {
  await shoreFixture(page, null, 0);
  await page.route('**/api/potential/shore-fishing/*/explain?**', (route) =>
    route.fulfill({
      json: {
        score: null,
        band: null,
        bandLabel: 'Closed to fishing',
        factors: [],
        missing: [],
        summary: 'Ytre Hvaler is closed to all fishing, so it is not scored.',
        unscored: { key: 'closed', label: 'Closed to fishing', text: 'Ytre Hvaler is closed.' },
        cell: '11/1084/602',
        layer: 'shore-fishing',
        target: 'sjoorret-sjo',
        vocabulary: 'fishing',
        tier: 'C',
        standout: false,
        contrast: 'No standout water in this area.',
        notes: [],
        inputs: [],
      },
    }),
  );
  await openShore(page);
  await page.locator('canvas.maplibregl-canvas').click({
    button: 'right',
    position: { x: 700, y: 450 },
  });
  const reason = page.locator('.potential-explain');
  await expect(reason).toContainText('Closed to fishing');
  await expect(reason).toContainText('Ytre Hvaler is closed to all fishing, so it is not scored.');
  await expect(reason).not.toContainText('No standout');
});
