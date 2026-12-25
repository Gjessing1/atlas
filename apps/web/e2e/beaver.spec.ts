import { expect, test } from '@playwright/test';
import { pickProfile, waitForMap } from './helpers';

/** The habitat vocabulary end to end: no stands, no fishing window, its own words. */
test('beaver habitat lists reaches without a stand plan or a bite window', async ({ page }) => {
  const position = { lat: 59.86, lng: 10.42 };
  let weather = 0;
  await page.route('**/api/weather?**', (route) => {
    weather++;
    return route.fulfill({ json: { series: [] } });
  });
  await page.route('**/api/potential/prepare', (route) =>
    route.fulfill({ json: { cells: [], ready: 0, working: 0, outsideCoverage: false } }),
  );
  await page.route('**/api/potential/beaver/demning/spots?**', (route) =>
    route.fulfill({
      json: {
        layer: 'beaver',
        target: 'demning',
        vocabulary: 'habitat',
        mode: 'habitat',
        spots: [
          {
            id: 'reach-0',
            position,
            cell: '11/1083/596',
            rank: 0.99,
            cellRank: 0.99,
            score: 99,
            band: 'prime',
            bandLabel: 'Best habitat here',
            reason: 'Mostly deciduous stands within about 30 m of the water',
            factors: [],
            access: null,
            stand: null,
          },
        ],
        pending: 0,
        flat: 0,
        accessAvailable: true,
        note: null,
      },
    }),
  );
  await page.goto('/');
  await waitForMap(page);
  await pickProfile(page, 'Fish & Hunt');
  await page.evaluate(() => window.__atlasMap!.jumpTo({ center: [10.42, 59.86], zoom: 13 }));

  await page.getByRole('button', { name: /^Fish & game/ }).click();
  await page.getByRole('radio', { name: 'Beaver ▸ dams' }).click();
  await expect(
    page.getByRole('button', { name: 'Fish & game: Beaver ▸ dams, Beaver habitat' }),
  ).toBeVisible();
  await page.getByRole('button', { name: /^Fish & game/ }).click();
  await expect(page.getByRole('button', { name: 'Plan stands in view' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Best habitat in view' }).click();
  const panel = page.locator('.spots-panel');
  await expect(panel).toContainText('Best habitat here');
  await expect(panel).toContainText('Mostly deciduous stands');
  await expect(panel.locator('.spots-window, .spots-window-note, .spots-days')).toHaveCount(0);
  await expect(panel.locator('.spots-save')).toHaveAttribute('title', /Beaver ▸ dams spot 1/);
  expect(weather).toBe(0);
});
