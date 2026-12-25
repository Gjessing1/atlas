import { expect, test } from '@playwright/test';
import { pickProfile, switchQuickLayer, waitForMap } from './helpers';

test('a stand card keeps the original list, shows wind and saves the plan', async ({ page }) => {
  const now = new Date('2026-08-10T10:00:00Z');
  await page.clock.setFixedTime(now);
  const positions = [
    { lat: 59.86, lng: 10.42 },
    { lat: 59.87, lng: 10.43 },
  ];
  const spots = positions.map((position, i) => ({
    id: `stand-${i}`,
    position,
    cell: '11/1083/596',
    rank: 0.99,
    cellRank: 0.99,
    score: 99,
    band: 'prime',
    bandLabel: 'Calling stand',
    reason: `Stand reason ${i + 1}`,
    factors: [],
    access: { durationS: 360, distanceM: 400, approximate: false, from: position },
    stand: {
      maxRangeM: 150,
      vantageM: i + 2,
      lanes: [{ key: 'e', label: 'E', bearing: 90, rangeM: 100 }],
      aim: {
        label: 'E',
        bearing: 90,
        distanceM: 100,
        position: { ...position, lng: position.lng + 0.002 },
      },
      warning: 'Modelled visibility',
      protection: i
        ? []
        : [
            {
              name: 'Fixture nature reserve',
              kind: 'Naturreservat',
              regulationUrl: 'https://example.org/reserve',
            },
          ],
    },
  }));
  let requests = 0;
  await page.route('**/api/potential/hunt/*/spots?**', (route) => {
    requests++;
    return route.fulfill({
      json: {
        layer: 'hunt',
        target: 'radyr',
        vocabulary: 'hunt',
        mode: 'stands',
        spots,
        pending: 0,
        flat: 0,
        accessAvailable: true,
        note: null,
      },
    });
  });
  await page.route('**/api/potential/prepare', (route) =>
    route.fulfill({
      json: { cells: [], ready: 0, working: 0, outsideCoverage: false },
    }),
  );
  await page.route('**/api/weather?**', (route) =>
    route.fulfill({
      json: { series: [{ time: now.toISOString(), windFromDir: 90 }] },
    }),
  );
  await page.goto('/');
  await waitForMap(page);
  await pickProfile(page, 'Fish & Hunt');
  await page.evaluate(() => window.__atlasMap!.jumpTo({ center: [10.42, 59.86], zoom: 13 }));
  await switchQuickLayer(page, 'Hunt potential');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^Fish & game/ }).click();
  await page.getByRole('button', { name: 'Plan stands in view' }).click();
  const phase = page.locator('.spots-phase');
  await expect(phase).toContainText('Late rut');
  await expect(phase).toContainText('10 August to 23 December where locally open');
  await expect(phase.getByRole('link')).toHaveCount(0);
  await page.locator('.spots-row').first().click();
  const block = page.getByTestId('place-card-stand');
  await expect(block).toContainText('Fixture nature reserve');
  await expect(block.getByRole('link', { name: 'Read regulations' })).toHaveAttribute(
    'href',
    'https://example.org/reserve',
  );
  await expect(block.getByTestId('stand-wind')).toContainText('Wind clean');
  await expect(block).toContainText('6 min from the nearest road');
  const before = requests;
  await page.getByRole('button', { name: 'Next stand' }).click();
  await expect(block).toContainText('+3 m');
  await expect(block).toContainText('No registered protected area');
  await page.getByRole('button', { name: 'Previous stand' }).click();
  await expect(block).toContainText('Fixture nature reserve');
  expect(requests).toBe(before);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Edit', exact: true })).toBeVisible();
});

test('the quarry menu lists each surface’s animals under their kind', async ({ page }) => {
  await page.route('**/api/potential/prepare', (route) =>
    route.fulfill({ json: { cells: [], ready: 0, working: 0, outsideCoverage: false } }),
  );
  await page.goto('/');
  await waitForMap(page);
  await pickProfile(page, 'Fish & Hunt');
  await page.getByRole('button', { name: /^Fish & game/ }).click();

  const deer = page.getByRole('group', { name: 'Hunt potential: Deer' });
  const grouse = page.getByRole('group', { name: 'Hunt potential: Forest grouse' });
  const otherFish = page.getByRole('group', { name: 'Lake fishing potential: Other freshwater' });
  await expect(deer.getByRole('radio', { name: 'Wild reindeer' })).toBeVisible();
  await expect(grouse.getByRole('radio', { name: 'Hazel grouse' })).toBeVisible();
  await expect(otherFish.getByRole('radio', { name: 'Zander' })).toBeVisible();
  // The first rows of a long list are on the screen, not above it.
  const lakes = page.getByRole('group', { name: 'Lake fishing potential: Salmonids' });
  expect((await lakes.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  // A heading is a label, never a choice: it must not be offered as a radio.
  await expect(page.getByRole('radio', { name: 'Forest grouse' })).toHaveCount(0);

  await deer.getByRole('radio', { name: 'Wild reindeer' }).click();
  await expect(
    page.getByRole('button', { name: 'Fish & game: Wild reindeer, Hunt potential' }),
  ).toBeVisible();
});
