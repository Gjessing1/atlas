import { expect, test, type Page } from '@playwright/test';
import { mockSearch, waitForMap } from './helpers.js';

const START = '/#map=13/59.91/10.75';
const stamp = { createdAt: 1, updatedAt: 1 };
const place = (id: string, name: string, address: string) => ({
  ...stamp,
  id,
  name,
  address,
  lat: 59.91,
  lng: id === 'home' ? 10.75 : 10.76,
  collectionId: null,
  notes: '',
  tags: [],
  icon: '📍',
  color: '#1967d2',
  visible: true,
  sortIndex: 0,
});

async function importPlaces(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Collections', exact: true }).click();
  await page.getByRole('button', { name: 'New folder', exact: true }).waitFor();
  await page.locator('.sidebar input[type=file][multiple]').setInputFiles({
    name: 'library.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify({
        exportedAt: 10,
        collections: [],
        places: [place('home', 'Hjem', 'Storgata 1'), place('cabin', 'Hytta', 'Norefjell')],
        tracks: [],
        settings: {},
      }),
    ),
  });
  await expect(page.locator('.sidebar')).toContainText('Restored');
}

const box = (page: Page) => page.getByRole('combobox', { name: 'Search places' });
const slots = (page: Page) => page.locator('.search-shortcut');
const editor = (page: Page) => page.getByTestId('search-shortcut-editor');

test('a search shortcut is filled, given an icon, reordered, kept, opened and removed', async ({
  page,
}) => {
  await mockSearch(page);
  await page.goto(START);
  await waitForMap(page);
  await importPlaces(page);

  // An empty slot asks where it goes, then shows the summary with a suggested icon.
  await box(page).click();
  await expect(slots(page)).toHaveCount(4);
  await expect(page.getByRole('button', { name: 'Edit shortcuts' })).toHaveCount(0);
  await slots(page).first().click();
  await expect(editor(page).getByLabel('Search saved places')).toBeFocused();
  await editor(page).getByLabel('Search saved places').fill('storg');
  await expect(
    editor(page).getByRole('group', { name: 'Saved places' }).getByRole('button'),
  ).toHaveCount(1);
  await editor(page).getByRole('button', { name: /Hjem/ }).click();
  await expect(editor(page)).toContainText('IconHome');
  await editor(page).getByRole('button', { name: /^Icon/ }).click();
  await editor(page).getByLabel('Search icons').fill('heart');
  await editor(page).getByRole('button', { name: 'Heart', exact: true }).click();
  await expect(editor(page)).toContainText('IconHeart');
  // Escape leaves a page first, then the editor, and the search box stays open behind it.
  await editor(page)
    .getByRole('button', { name: /^Destination/ })
    .click();
  await page.keyboard.press('Escape');
  await expect(editor(page)).toContainText('Edit shortcut');
  await page.keyboard.press('Escape');
  await expect(editor(page)).toHaveCount(0);
  await expect(slots(page).first()).toHaveAccessibleName('Show Hjem on the map');
  await expect(slots(page).first()).toBeFocused();

  // Dragged two places along; the drop is not also a click on the slot.
  await page.getByRole('button', { name: 'Edit shortcuts' }).click();
  const from = (await slots(page).nth(0).boundingBox())!;
  const to = (await slots(page).nth(2).boundingBox())!;
  const y = from.y + from.height / 2;
  await page.mouse.move(from.x + from.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, y, { steps: 8 });
  await page.mouse.up();
  await expect(slots(page).nth(2)).toHaveAccessibleName(/^Edit the Hjem shortcut, position 3/);
  await expect(editor(page)).toHaveCount(0);
  // The same move from the keyboard keeps focus on the shortcut.
  await slots(page).nth(2).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(slots(page).nth(1)).toHaveAccessibleName(/^Edit the Hjem shortcut, position 2/);
  await expect(slots(page).nth(1)).toBeFocused();
  // Escape ends editing before it closes the box, and leaves the drawer alone.
  await page.keyboard.press('Escape');
  await expect(slots(page).nth(1)).toHaveAccessibleName('Show Hjem on the map');
  await page.keyboard.press('Escape');
  await expect(slots(page)).toHaveCount(0);
  await expect(page.locator('.sidebar')).toBeVisible();

  await page.reload();
  await waitForMap(page);
  await box(page).click();
  await expect(slots(page).nth(1)).toHaveAccessibleName('Show Hjem on the map');
  await slots(page).nth(1).click();
  await expect(page.locator('.place-card-titles > strong')).toHaveText('Hjem');
  await expect(slots(page)).toHaveCount(0);
  // The box is still empty, so the next shortcut is as close as the first.
  await expect(box(page)).toHaveValue('');

  await box(page).click();
  await page.getByRole('button', { name: 'Edit shortcuts' }).click();
  await slots(page).nth(1).click();
  await editor(page).getByRole('button', { name: 'Remove shortcut' }).click();
  await expect(slots(page).nth(1)).toHaveAccessibleName('Add a shortcut');

  // The row makes way for results as soon as there is a query.
  await box(page).fill('Preike');
  await expect(slots(page)).toHaveCount(0);
});

test('a place with a shortcut is not listed again under Recent', async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem(
      'atlas.search.recent',
      JSON.stringify([
        { name: 'Storgata 1', label: 'Oslo', kind: 'house', position: { lat: 59.91, lng: 10.75 } },
        { name: 'Oslo S', label: 'Oslo', kind: 'station', position: { lat: 59.911, lng: 10.753 } },
      ]),
    ),
  );
  await page.goto(START);
  await waitForMap(page);
  await importPlaces(page);
  await box(page).click();
  const recents = page.locator('.searchbox-results .result-name');
  await expect(recents).toHaveText(['Storgata 1', 'Oslo S']);
  await slots(page).first().click();
  await editor(page).getByRole('button', { name: /Hjem/ }).click();
  await editor(page).getByRole('button', { name: 'Done', exact: true }).click();
  await expect(recents).toHaveText(['Oslo S']);
});

test('recent searches start short and expand in place', async ({ page }) => {
  await page.addInitScript(() => {
    const names = Array.from({ length: 12 }, (_, i) => `Place ${i + 1}`);
    localStorage.setItem(
      'atlas.search.recent',
      JSON.stringify(
        names.map((name, i) => ({ name, label: '', position: { lat: 59 + i / 100, lng: 10 } })),
      ),
    );
  });
  await page.goto(START);
  await waitForMap(page);
  await box(page).click();
  const recents = page.locator('.searchbox-results .result-name');
  const more = page.getByRole('button', { name: 'Show more' });
  await expect(recents).toHaveCount(5);
  await more.click();
  await expect(recents).toHaveCount(12);
  await expect(more).toHaveCount(0);
  // The arrows reach what was just revealed, so the field must still have focus.
  await expect(box(page)).toBeFocused();

  // Taking focus is what opens the list, so leave the field before coming back.
  await page.keyboard.press('Escape');
  await box(page).blur();
  await box(page).focus();
  await expect(recents).toHaveCount(5);
  await page.getByRole('button', { name: 'Clear recent' }).click();
  await box(page).blur();
  await box(page).focus();
  await expect(slots(page).first()).toBeVisible();
  await expect(recents).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('atlas.search.recent'))).toBe('[]');
});
