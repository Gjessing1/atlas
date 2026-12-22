import { expect, test } from '@playwright/test';
import { pickProfile, waitForMap } from './helpers';

test('shore pilot offers ranked casts, chart gaps, walk estimates and tides from Asker', async ({
  page,
}) => {
  const now = new Date('2026-12-08T12:00:00Z');
  await page.clock.setFixedTime(now);
  await page.route('**/api/potential/shore/conditions', (route) =>
    route.fulfill({
      json: {
        tides: {
          station: 'Viker',
          events: [
            { kind: 'high', at: now.getTime() - 60_000, heightCm: 70 },
            { kind: 'low', at: now.getTime() + 60_000, heightCm: 45 },
            { kind: 'high', at: now.getTime() + 600_000, heightCm: 80 },
          ],
        },
        walks: {
          tollstranda: { durationS: 180, approximate: true },
          asgardstrand: { durationS: 120, approximate: false },
          klokkertangen: null,
        },
      },
    }),
  );
  await page.goto('/#map=11/59.83/10.43');
  await waitForMap(page);
  await pickProfile(page, 'Fish & Hunt');
  await page.getByRole('button', { name: 'Shore fishing', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Shore fishing' });
  await expect(panel).toContainText('The inner Oslofjord is closed to fishing.');
  await expect(panel.getByRole('status')).toContainText('45 cm');
  await expect(panel.getByRole('status')).toContainText('80 cm');
  await expect(panel.getByRole('status')).not.toContainText('70 cm');
  await expect(panel).toContainText('straight-line estimate');
  await expect(panel.getByRole('listitem').last()).toContainText('cannot resolve the slope');
  await panel.getByRole('button', { name: /Tollstranda/ }).click();
  await expect(page.locator('.place-card-titles > strong')).toHaveText('Tollstranda, Larkollen');
  // The spot comes to the middle of the map beside its card (a pin is 40 px tall).
  const { height } = page.viewportSize()!;
  await expect
    .poll(() => page.evaluate(() => window.__atlasMap!.project([10.6667, 59.33312]).y))
    .toBeCloseTo(height / 2 + 20, 0);
  await panel.getByRole('button', { name: 'Close', exact: true }).click();
  await expect(panel).toHaveCount(0);
});

test('the surveyed shore shortlist remains visible when live conditions fail', async ({ page }) => {
  await page.route('**/api/potential/shore/conditions', (route) => route.abort());
  await page.goto('/#map=11/59.83/10.43');
  await waitForMap(page);
  await pickProfile(page, 'Fish & Hunt');
  await page.getByRole('button', { name: 'Shore fishing', exact: true }).click();
  const panel = page.getByRole('complementary', { name: 'Shore fishing' });
  await expect(panel).toContainText('Tide predictions are unavailable.');
  await expect(panel.getByRole('button', { name: /Tollstranda/ })).toContainText(
    'Walk-in unavailable',
  );
});
