import { expect, test } from '@playwright/test';

import { quietStatus, waitForMap } from './helpers';

test('choosing Norwegian restarts the app in Norwegian, and English brings it back', async ({
  page,
}) => {
  await quietStatus(page);
  await page.goto('/#map=12/59.91/10.75');
  await waitForMap(page);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');

  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('radio', { name: 'Norsk' }).click();
  await page.getByRole('button', { name: 'Reload Atlas to change language' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'nb');
  await waitForMap(page);
  await expect(page.getByRole('button', { name: 'Samlinger', exact: true })).toBeVisible();
  // The map library's own controls too.
  await expect(page.locator('.maplibregl-canvas')).toHaveAttribute('aria-label', 'Kart');

  await page.getByRole('button', { name: 'Innstillinger', exact: true }).click();
  await page.getByRole('radio', { name: 'English' }).click();
  await page.getByRole('button', { name: 'Last Atlas på nytt for å bytte språk' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('button', { name: 'Collections', exact: true })).toBeVisible();
});

test.describe('on a Norwegian device', () => {
  test.use({ locale: 'nb-NO' });
  test('System starts in Norwegian', async ({ page }) => {
    await page.goto('/#map=12/59.91/10.75');
    await expect(page.locator('html')).toHaveAttribute('lang', 'nb');
    await expect(page.getByRole('button', { name: 'Samlinger', exact: true })).toBeVisible();
  });
});
