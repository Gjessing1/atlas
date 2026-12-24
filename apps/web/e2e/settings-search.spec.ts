import { expect, test, type Page } from '@playwright/test';
import { quietStatus, waitForMap } from './helpers';

/** The search field in Settings: one list over every section, and the way from a hit to its control. */

test.beforeEach(({ page }) => quietStatus(page));

async function openSettings(page: Page) {
  await page.goto('/');
  await waitForMap(page);
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  const settings = page.locator('.settings-panel');
  return { settings, search: settings.getByRole('searchbox', { name: 'Search settings' }) };
}

for (const [size, viewport] of [
  ['a desktop', { width: 1280, height: 720 }],
  ['a phone', { width: 390, height: 844 }],
] as const) {
  test(`a hit opens its section with the control in view on ${size}`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const { settings, search } = await openSettings(page);
    await search.fill('readouts');
    await page.screenshot({ path: test.info().outputPath('hits.png') });
    await settings.getByRole('button', { name: /^Navigation widgets/ }).click();

    // The last control of the longest section: in view only if the page was scrolled to it.
    const widgets = settings.getByRole('group', { name: 'Navigation widgets' });
    await expect(widgets).toBeInViewport({ ratio: 0.9 });
    await expect(widgets).toBeFocused();
    await expect(widgets).toHaveAttribute('data-setting-found', '');
    await page.screenshot({ path: test.info().outputPath('found.png') });
    await expect(widgets).not.toHaveAttribute('data-setting-found', '');
    await expect(settings.getByRole('tab', { name: 'Navigation' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    await expect(search).toHaveValue('');
  });
}

test('an overlay is found by name, and a synonym finds what it means', async ({ page }) => {
  const { settings, search } = await openSettings(page);
  await search.fill('hillshade');
  await search.press('Enter');
  const row = settings.locator('[data-setting="layer:hillshade"]');
  await expect(row).toBeInViewport();
  await expect(row.getByRole('checkbox', { name: 'Hillshade' })).toBeVisible();

  // Far down the longest page only the page may scroll, never the panel with the search field.
  const places = await settings.evaluate((panel) =>
    [...panel.querySelectorAll<HTMLElement>('[data-setting^="layer:"]')].map(
      (element) => element.dataset.setting!,
    ),
  );
  const last = settings.locator(`[data-setting="${places.at(-1)}"]`);
  await search.fill((await last.locator('.layer-name').innerText()).trim());
  await settings.locator('.settings-hit').first().click();
  await expect(last).toBeInViewport();
  await expect(search).toBeInViewport({ ratio: 1 });
  await last.getByRole('checkbox').focus();
  await expect(search).toBeInViewport({ ratio: 1 });

  await search.fill('dark mode');
  await expect(settings.locator('.settings-hit').first()).toContainText('Theme');
  await search.fill('qwxz');
  await expect(settings.getByRole('status')).toHaveText('No settings match “qwxz”.');
});

test('Escape clears the search before it closes Settings, and a section ends it', async ({
  page,
}) => {
  const { settings, search } = await openSettings(page);
  await search.fill('tolls');
  await expect(settings.locator('.settings-hit')).not.toHaveCount(0);
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(settings.getByRole('tabpanel')).toContainText('Theme');

  await search.fill('tolls');
  await settings.getByRole('tab', { name: 'Account & data' }).click();
  await expect(search).toHaveValue('');
  await expect(settings.getByRole('tabpanel')).toContainText('Your data');
  await page.keyboard.press('Escape');
  await expect(settings).toHaveCount(0);
});
