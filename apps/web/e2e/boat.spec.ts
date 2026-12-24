import { expect, test } from '@playwright/test';
import { pickProfile, waitForMap } from './helpers.js';

test.use({
  permissions: ['geolocation'],
  geolocation: { latitude: 59.88, longitude: 10.72, accuracy: 5 },
});

test('the boat screen shows the boat, and a man overboard survives a reload', async ({
  page,
  context,
}) => {
  const routed: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/route')) routed.push(r.url());
  });
  await page.goto('/#map=13/59.88/10.72');
  await waitForMap(page);
  await pickProfile(page, 'Boat');
  await page.getByRole('button', { name: 'Open the boat screen' }).click();
  const screen = page.getByTestId('boat-screen');
  // The wrapper has no box of its own; the control inside it does.
  await expect(screen.getByRole('button', { name: 'Man overboard', exact: true })).toBeVisible();
  // North at about 6 kn: 3 m a second.
  for (let i = 1; i <= 12; i++) {
    await context.setGeolocation({ latitude: 59.88 + i * 0.000027, longitude: 10.72, accuracy: 5 });
    await page.waitForTimeout(1000);
  }
  await expect(screen).toContainText(/\d\.\d\s*kn/);
  await page.screenshot({ path: test.info().outputPath('boat.png') });

  // Some tens of metres by now, and from zero again after the question.
  const trip = screen.getByRole('button', { name: /^Trip: / });
  await expect(trip).toContainText(/Trip\s*[1-9]\d* m$/);
  await trip.click();
  await page.screenshot({ path: test.info().outputPath('trip-question.png') });
  await page.getByRole('button', { name: 'Set to zero', exact: true }).click();
  await expect(trip).toContainText(/Trip\s*0 m$/);
  await expect(trip).toBeFocused();

  await screen.getByRole('button', { name: 'Man overboard', exact: true }).click();
  await expect(screen).toContainText('VHF 16');
  await expect(screen.getByRole('link', { name: /120/ })).toHaveAttribute('href', 'tel:120');
  await page.screenshot({ path: test.info().outputPath('mob.png') });

  await page.reload();
  await expect(page.getByTestId('boat-screen')).toContainText('VHF 16', { timeout: 20_000 });
  // A phone on its side: the call must not be what scrolls away.
  await page.setViewportSize({ width: 780, height: 360 });
  await expect(page.getByRole('link', { name: /120/ })).toBeInViewport({ ratio: 1 });
  await page.screenshot({ path: test.info().outputPath('mob-landscape.png') });
  expect(routed).toEqual([]);
});

test('a sea route is straight legs worked out here, saved in miles and steered', async ({
  page,
}) => {
  const routed: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('/api/route')) routed.push(r.url());
  });
  await page.goto('/#map=12/59.80/10.60');
  await waitForMap(page);
  await pickProfile(page, 'Boat');
  await page.getByRole('button', { name: 'Plan a boat route' }).click();
  const panel = page.locator('.route-panel-boat');
  await expect(panel).toContainText('Click the map where the trip starts');
  const canvas = (await page.locator('.maplibregl-canvas').boundingBox())!;
  const points = [
    [0.55, 0.75],
    [0.45, 0.5],
    [0.55, 0.25],
  ] as const;
  for (const [i, [x, y]] of points.entries()) {
    await page.mouse.click(canvas.x + canvas.width * x, canvas.y + canvas.height * y);
    await expect(panel.locator('.route-waypoints > li')).toHaveCount(i + 1);
  }
  const legs = panel.getByRole('group', { name: /^Leg to/ });
  await expect(legs).toHaveCount(2);
  await expect(legs.first()).toContainText(/\d{3}°.*\d nm/s);
  await expect(panel).toContainText('at 6 kn');
  await expect(panel).not.toContainText(/\bkm\b|Surface|Round trip|toll/i);
  await panel.getByRole('button', { name: 'Faster' }).click();
  await expect(panel).toContainText('at 6.5 kn');
  await page.screenshot({ path: test.info().outputPath('plan.png') });

  await panel.getByRole('button', { name: 'Start navigation' }).click();
  const screen = page.getByTestId('boat-screen');
  await expect(screen).toContainText(/of 3/);
  await expect(screen).toContainText('Arrival');
  await page.screenshot({ path: test.info().outputPath('steer.png') });
  expect(routed).toEqual([]);
});
