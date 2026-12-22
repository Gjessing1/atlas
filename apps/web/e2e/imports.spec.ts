import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { waitForMap } from './helpers';

/** A watch's recording: a point a second with sensor readings, ~240 bytes each. */
function recording(name: string, points: number): Buffer {
  const lines = [`<gpx version="1.1"><trk><name>${name}</name><trkseg>`];
  for (let i = 0; i < points; i++) {
    const lat = (59.9 + i * 1e-6 + Math.sin(i / 90) * 1e-3).toFixed(8);
    const lon = (10.7 + i * 2e-6 + Math.cos(i / 70) * 1e-3).toFixed(8);
    const time = new Date(1.7e12 + i * 1000).toISOString();
    lines.push(
      `<trkpt lat="${lat}" lon="${lon}"><ele>${100 + (i % 50)}</ele><time>${time}</time><extensions><x:TrackPointExtension><x:hr>${120 + (i % 40)}</x:hr><x:cad>80</x:cad></x:TrackPointExtension></extensions></trkpt>`,
    );
  }
  lines.push('</trkseg></trk></gpx>');
  return Buffer.from(lines.join('\n'));
}

async function openImport(page: Page) {
  await page.getByRole('button', { name: 'More actions for Collections', exact: true }).click();
  await page
    .getByRole('group', { name: 'Collections actions', exact: true })
    .getByRole('button', { name: 'Import', exact: true })
    .click();
}

/** Picked from disk, as a user does: a buffer is decoded inside the page, which is itself slow. */
const pick = (page: Page, files: { name: string; buffer: Buffer }[]) =>
  page.locator('input[type=file][multiple]').setInputFiles(
    files.map(({ name, buffer }) => {
      const path = test.info().outputPath(name);
      writeFileSync(path, buffer);
      return path;
    }),
  );

test('a large recording imports without freezing the page', async ({ page }) => {
  await page.goto('/');
  await waitForMap(page);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await openImport(page);
  await page.evaluate(() => {
    const seen: number[] = [];
    (window as unknown as { __longTasks: number[] }).__longTasks = seen;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) seen.push(Math.round(entry.duration));
    }).observe({ type: 'longtask' });
  });
  await pick(page, [{ name: 'long.gpx', buffer: recording('Long ride', 100_000) }]);
  await expect(page.locator('.transfer-progress')).toBeVisible();
  await expect(page.locator('.transfer-progress')).toHaveCount(0, { timeout: 30_000 });
  const tasks = await page.evaluate(
    () => (window as unknown as { __longTasks: number[] }).__longTasks,
  );
  console.log(`IMPORT long tasks: ${tasks.join(', ') || 'none'} ms`);
  // The profile opens on the imported track.
  await expect(page.getByRole('button', { name: 'Close profile' })).toBeVisible();
  // None on a quiet host; parsed on the page this was ~3 s in one block.
  expect(Math.max(0, ...tasks)).toBeLessThan(300);
});

test('cancelling an import saves nothing, and the next one works', async ({ page }) => {
  await page.goto('/');
  await waitForMap(page);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await openImport(page);
  await page.getByLabel('Import into').selectOption('new');
  await page.getByLabel('New import folder name').fill('Cancelled trip');
  await pick(
    page,
    ['one', 'two', 'three'].map((name) => ({
      name: `${name}.gpx`,
      buffer: recording(name, 60_000),
    })),
  );
  await page.locator('.transfer-progress').getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Import cancelled. Nothing was saved.')).toBeVisible();
  await expect(page.locator('.transfer-progress')).toHaveCount(0);
  await expect(page.locator('.folder-row', { hasText: 'Cancelled trip' })).toHaveCount(0);

  await openImport(page);
  await pick(page, [{ name: 'after.gpx', buffer: recording('After', 50) }]);
  await expect(page.getByRole('button', { name: 'Close profile' })).toBeVisible();
});

test('an export restores on an empty device', async ({ page, browser }) => {
  await page.goto('/');
  await waitForMap(page);
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await openImport(page);
  await page.getByLabel('Import into').selectOption('new');
  await page.getByLabel('New import folder name').fill('Autumn');
  await pick(page, [{ name: 'ride.gpx', buffer: recording('Backed up', 200) }]);
  await expect(page.getByRole('button', { name: 'Close profile' })).toBeVisible();

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'More actions for Collections', exact: true }).click();
  await page.getByRole('button', { name: 'Export all', exact: true }).click();
  const path = await (await download).path();

  const other = await browser.newContext();
  const fresh = await other.newPage();
  await fresh.goto('/');
  await waitForMap(fresh);
  await fresh.getByRole('button', { name: 'Collections', exact: true }).click();
  await openImport(fresh);
  await pick(fresh, [{ name: 'atlas.zip', buffer: readFileSync(path) }]);
  await expect(fresh.locator('.sidebar-notice')).toBeVisible();
  await expect(fresh.locator('.folder-row', { hasText: 'Autumn' })).toBeVisible();
  await other.close();
});
