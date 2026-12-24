import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { REVIEW_LIBRARY } from '../../../scripts/review-library.mjs';
import {
  addTags,
  mockRouting,
  mockSearch,
  openRoutePlannerAt,
  pickProfile,
  waitForMap,
} from './helpers.js';
import { mockTransit, showDepartures } from './transitFixture.js';

/**
 * The accessibility baseline: axe finds nothing, every control is big enough for
 * a finger on a phone, and the things a mouse does by dragging or clicking have
 * a keyboard form. Android's half is `apps/android/src/ui/accessibility.test.ts`.
 */

const START = '/#map=13/59.91/10.75';
const PHONE = { width: 390, height: 844 };

async function open(page: Page): Promise<void> {
  await mockSearch(page);
  await mockRouting(page);
  await page.goto(START);
  await waitForMap(page);
}

async function importLibrary(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'New folder', exact: true }).waitFor();
  await page.locator('.sidebar input[type=file][multiple]').setInputFiles({
    name: 'library.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(REVIEW_LIBRARY)),
  });
  await page.getByRole('button', { name: 'Oslo outings', exact: true }).click();
}

/** Point the first search shortcut at a saved place, leaving its summary open. */
async function fillShortcut(page: Page): Promise<void> {
  await importLibrary(page);
  await page.getByRole('combobox', { name: 'Search places' }).click();
  await page.getByRole('button', { name: 'Add a shortcut' }).first().click();
  await page.getByRole('group', { name: 'Saved places' }).getByRole('button').first().click();
}

const settings = (tab: string) => async (page: Page) => {
  await page.getByRole('button', { name: /^Settings/ }).click();
  await page.getByRole('tab', { name: tab, exact: true }).click();
};

async function editNewPlace(page: Page): Promise<void> {
  await page.mouse.click(195, 260, { button: 'right' });
  await page.locator('.place-card').getByRole('button', { name: 'Save', exact: true }).click();
  await page.locator('.place-edit-dialog').waitFor();
  await addTags(page.locator('.place-edit-dialog'), 'cabin');
}

async function openBoat(page: Page): Promise<void> {
  await pickProfile(page, 'Boat');
  await page.getByRole('button', { name: 'Open the boat screen' }).click();
  await page.getByTestId('boat-screen').waitFor({ state: 'attached' });
}

const SCREENS: Record<string, (page: Page) => Promise<void>> = {
  'a boat plan': async (page) => {
    await pickProfile(page, 'Boat');
    await page.getByRole('button', { name: 'Plan a boat route' }).click();
    await page.mouse.click(195, 160);
    await page.getByRole('button', { name: 'Change Point 1' }).waitFor();
    // The sheet grew with the point and is put back in place on the next frame, a
    // quarter of a second here: until then it lies over the map.
    await page.waitForFunction(() =>
      document.elementFromPoint(260, 260)?.closest('.maplibregl-map'),
    );
    await page.mouse.click(260, 260);
    await page.getByRole('group', { name: /^Leg to/ }).waitFor();
  },
  'the boat screen': openBoat,
  'man overboard': async (page) => {
    await openBoat(page);
    await page.getByRole('button', { name: 'Man overboard', exact: true }).click();
    await page.getByText('VHF 16').waitFor();
  },
  'the idle map': async () => {},
  'search results': async (page) => {
    await page.getByRole('combobox', { name: 'Search places' }).fill('Preike');
    await page.getByRole('option', { name: /Preikestolen/ }).waitFor();
  },
  'the shortcut icon picker': async (page) => {
    await fillShortcut(page);
    await page.getByRole('button', { name: /^Icon/ }).click();
  },
  'search shortcuts being edited': async (page) => {
    await fillShortcut(page);
    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.getByRole('button', { name: 'Edit shortcuts' }).click();
  },
  'a place card with its share options': async (page) => {
    await page.mouse.click(195, 260, { button: 'right' });
    await page.getByRole('button', { name: 'Share', exact: true }).click();
  },
  'a place card with departures': async (page) => {
    await mockTransit(page);
    await page.mouse.click(195, 260, { button: 'right' });
    await showDepartures(page);
  },
  'all departures nearby': async (page) => {
    await mockTransit(page);
    await page.mouse.click(195, 260, { button: 'right' });
    await showDepartures(page);
    await page.getByRole('button', { name: 'View all departures' }).click();
  },
  'a service route': async (page) => {
    await mockTransit(page);
    await page.mouse.click(195, 260, { button: 'right' });
    await showDepartures(page);
    await page.getByRole('button', { name: /Øraker/ }).click();
    await page.locator('.transit-calls').waitFor();
  },
  'a place being edited': editNewPlace,
  'the tags of a place': async (page) => {
    await editNewPlace(page);
    await addTags(page.locator('.place-edit-dialog'), 'cabin, family');
    await page.getByRole('button', { name: 'Add tags' }).click();
  },
  'a filled library': importLibrary,
  'Explore categories': async (page) => {
    await page.getByRole('button', { name: 'Explore nearby places' }).click();
    await page.getByRole('button', { name: 'More…' }).click();
  },
  'the route planner': (page) => openRoutePlannerAt(page, 59.912, 10.75),
  'the layer switcher': (page) => page.getByRole('button', { name: /^Map layers/ }).click(),
  'the profile switcher': (page) => page.getByRole('button', { name: /^Map profile/ }).click(),
  'Settings › search results': async (page) => {
    await page.getByRole('button', { name: /^Settings/ }).click();
    await page.getByRole('searchbox', { name: 'Search settings' }).fill('transfer');
    await page.getByRole('button', { name: /^Maximum transfers/ }).waitFor();
  },
  'Settings › Appearance': settings('Appearance'),
  'Settings › Activity profiles': settings('Activity profiles'),
  'Settings › Navigation': settings('Navigation'),
  'Settings › Map layers': settings('Map layers'),
  'Settings › Account & data': settings('Account & data'),
};

/** Controls under 44 px, as "width×height name". Sliders and checkboxes count their label. */
function smallControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const selector =
      'button, input, select, textarea, summary, [role="button"], [role="switch"], [role="slider"]';
    return [...document.querySelectorAll<HTMLElement>(selector)].flatMap((el) => {
      // Map pins scale with the zoom; the place is also reachable from its list.
      if (el.closest('.maplibregl-marker') || !el.checkVisibility({ visibilityProperty: true }))
        return [];
      const boxes = [el, el.closest('label')].flatMap((node) =>
        node ? [node.getBoundingClientRect()] : [],
      );
      const width = Math.max(...boxes.map((box) => box.width));
      const height = Math.max(...boxes.map((box) => box.height));
      if (width === 0 || height === 0 || (width >= 43.5 && height >= 43.5)) return [];
      const name = el.ariaLabel ?? el.textContent?.trim() ?? '';
      return [`${Math.round(width)}×${Math.round(height)} ${name} (${el.className || el.tagName})`];
    });
  });
}

test.describe('on a phone', () => {
  test.use({ viewport: PHONE, hasTouch: true });
  for (const [name, show] of Object.entries(SCREENS)) {
    test(`${name}: no axe violations, and finger-sized controls`, async ({ page }) => {
      await open(page);
      await show(page);
      const { violations } = await new AxeBuilder({ page })
        // Rows are named by their title and described by the figures beside it, so
        // a list is quick to step through; this rule wants the figures in the name.
        .disableRules(['label-content-name-mismatch'])
        // A line's badge wears the operator's own colours, as on the vehicle; the row's
        // name says the line as well.
        .exclude('.transit-badge')
        .analyze();
      const found = violations.flatMap(({ id, nodes }) =>
        nodes.map((node) => `${id}: ${node.target.join(' ')} — ${node.failureSummary}`),
      );
      expect.soft(found).toEqual([]);
      expect(await smallControls(page)).toEqual([]);
    });
  }
});

test('search is driven from the keyboard, and says which result is highlighted', async ({
  page,
}) => {
  await open(page);
  const box = page.getByRole('combobox', { name: 'Search places' });
  await expect(box).toHaveAttribute('aria-expanded', 'false');
  await box.fill('Preike');
  const option = page.getByRole('option', { name: /Preikestolen/ });
  await expect(option).toHaveAttribute('aria-selected', 'true');
  await expect(box).toHaveAttribute('aria-activedescendant', (await option.getAttribute('id'))!);
  await box.press('Enter');
  await expect(page.getByRole('dialog', { name: 'Preikestolen' })).toBeVisible();
});

test('a route stop is found, picked and reordered without a mouse', async ({ page }) => {
  await open(page);
  await openRoutePlannerAt(page, 59.925, 10.75);
  const start = page.getByRole('combobox', { name: 'Search for a start' });
  await start.fill('Preike');
  await page.getByRole('option', { name: /Preikestolen/ }).waitFor();
  await start.press('Enter');
  const names = page.locator('.route-wp-tap');
  await expect(names).toHaveCount(2);
  await expect(names.first()).toHaveText('Preikestolen');

  const grip = page.getByRole('button', { name: /^Reorder Preikestolen/ });
  await grip.focus();
  await grip.press('ArrowDown');
  await expect(names.nth(1)).toHaveText('Preikestolen');
  await expect(grip).toBeFocused();
  await expect(grip).toHaveAccessibleName(/position 2 of 2/);
  // Past the end is a no-op, not a wrap.
  await grip.press('ArrowDown');
  await expect(names.nth(1)).toHaveText('Preikestolen');

  // The same move for a finger, which cannot start an HTML drag.
  await page.getByRole('button', { name: 'Point 2 actions' }).click();
  await page.getByRole('button', { name: 'Move earlier' }).click();
  await expect(names.first()).toHaveText('Preikestolen');
});

test('a library row is reordered from the keyboard', async ({ page }) => {
  await open(page);
  await importLibrary(page);
  await page.getByRole('button', { name: 'More actions for Collections' }).click();
  await page.getByRole('button', { name: 'Reorder', exact: true }).click();
  const grips = page.getByRole('button', { name: /^Reorder .*Use the up and down/ });
  const label = (await grips.first().getAttribute('aria-label'))!;
  const name = /^Reorder (.*), position 1 of/.exec(label)![1]!;
  await grips.first().focus();
  await grips.first().press('ArrowDown');
  await expect(page.getByRole('button', { name: `Reorder ${name}, position 2` })).toBeFocused();
});

test('a dialog keeps Tab inside and gives focus back', async ({ page }) => {
  await open(page);
  await importLibrary(page);
  const menu = page.getByRole('button', { name: 'More actions for Oslo outings' });
  await menu.click();
  await page.getByRole('button', { name: 'Delete Oslo outings' }).click();
  const dialog = page.getByRole('alertdialog');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('Tab');
    await expect(dialog.locator(':focus')).toHaveCount(1);
  }
  await page.keyboard.press('Shift+Tab');
  await expect(dialog.locator(':focus')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(menu).toBeFocused();
});

for (const [name, viewport] of Object.entries({
  desktop: { width: 1280, height: 800 },
  phone: PHONE,
})) {
  test(`map credits start folded in a free top-right corner (${name})`, async ({ page }) => {
    await page.setViewportSize(viewport);
    // The suite has no tile archive, and so no credits: bring one the way the
    // basemap does, with the style that replaces the empty starting one.
    const data = { type: 'FeatureCollection', features: [] };
    await page.route('**/assets/styles/liberty.json', (route) =>
      route.fulfill({
        json: {
          version: 8,
          name: 'Credited',
          sources: { credited: { type: 'geojson', data, attribution: '© Test credit' } },
          layers: [
            { id: 'background', type: 'background', paint: { 'background-color': '#fff' } },
            { id: 'road', type: 'line', source: 'credited' },
          ],
        },
      }),
    );
    await open(page);
    const credits = page.locator('.maplibregl-ctrl-attrib');
    const text = credits.locator('.maplibregl-ctrl-attrib-inner');
    const toggle = credits.locator('summary');
    // MapLibre credits a source once it has been drawn, on the next change.
    await expect(async () => {
      await page.evaluate(() =>
        window.__atlasMap!.setPaintProperty('background', 'background-opacity', Math.random()),
      );
      await expect(toggle).toBeVisible({ timeout: 500 });
    }).toPass({ timeout: 20_000 });
    await expect(text).toBeHidden();
    await expect(credits).not.toHaveAttribute('open');
    const box = (await toggle.boundingBox())!;
    expect(box.x + box.width).toBeGreaterThan(viewport.width - 40);
    expect(box.y).toBeLessThan(130);
    // Nothing of ours is on top of it: the click itself would fail if so.
    await toggle.click();
    await expect(text).toBeVisible();
    await expect(text).toContainText('© Test credit');
    await toggle.click();
    await expect(text).toBeHidden();
  });
}
