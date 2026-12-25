/**
 * What the device regression checks: one independent scenario per part of the app. Each starts
 * from a cleared app holding only the records it asks for (`seed.mjs`), so any of them runs alone
 * and a failure says nothing about the others.
 *
 * Reach a state through the seed or a tap. Type only where typing is what the scenario tests:
 * injected keys are this emulator's least reliable input.
 */
import { spawnSync } from 'node:child_process';

import {
  adb,
  boundsForNode,
  delay,
  dismissKeyboard,
  expectIds,
  hierarchy,
  isChecked,
  keepScreenshot,
  keyboardShown,
  longPress,
  nodeForId,
  nodeIds,
  PACKAGE,
  pressBack,
  readWindow,
  replaceText,
  restartApp,
  rotation,
  shell,
  subtreesForIdPrefix,
  swipeWithin,
  tap,
  tapAfterScroll,
  tapBounds,
  tapId,
  textsWithin,
  visibleNode,
  waitFor,
  waitForAppReady,
  waitForId,
  waitForIdAfterScroll,
  waitForSettled,
  windowStrings,
} from './device.mjs';

const fixturePort = Number(process.env.ATLAS_E2E_PORT ?? 3199);
if (!Number.isInteger(fixturePort) || fixturePort < 1 || fixturePort > 65535) {
  throw new Error('ATLAS_E2E_PORT must be an integer from 1 to 65535');
}
/** The fixture backend as the emulator reaches it. */
export const FIXTURE_ORIGIN = `http://10.0.2.2:${fixturePort}`;
const ORIGIN_LAT = 59.8337;
const ORIGIN_LNG = 10.4348;
/** Where the emulator reports it is, when it reports anything. */
export const ORIGIN = { lat: ORIGIN_LAT, lng: ORIGIN_LNG };

// The quick menu's ScrollView carries no testID, and a dump lists only rows on
// screen: Points of interest and Base map sit at its foot, below the catalog
// groups. Swipe inside the visible rows' own bounds until the target shows.
const QUICK_MENU_CHROME = new Set([
  'layer-quick-toggle',
  'layer-quick-backdrop',
  'layer-quick-close',
  'layer-quick-search',
  'layer-quick-search-clear',
]);

async function tapQuickLayer(id) {
  await waitForId('layer-quick-backdrop');
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const xml = hierarchy();
    const target = visibleNode(xml, id);
    if (target) {
      tapBounds(target.bounds);
      return;
    }
    const rows = nodeIds(xml)
      .filter((rowId) => rowId.startsWith('layer-quick-') && !QUICK_MENU_CHROME.has(rowId))
      .map((rowId) => visibleNode(xml, rowId)?.bounds)
      .filter(Boolean);
    if (rows.length === 0) throw new Error(`Quick layer menu shows no rows to scroll toward ${id}`);
    const top = Math.min(...rows.map((b) => b.top));
    const bottom = Math.max(...rows.map((b) => b.bottom));
    swipeWithin(
      { left: rows[0].left, right: rows[0].right, top, bottom, height: bottom - top },
      'up',
    );
    await delay(400);
  }
  throw new Error(`Could not bring ${id} into view in the quick layer menu`);
}

// Tapping the backdrop by id taps its centre, which a full menu covers with its
// own header. Dismiss from near the top of the screen, above the menu and the
// bottom dock.
async function closeQuickLayerMenu() {
  const xml = await waitForId('layer-quick-backdrop');
  const { bounds } = visibleNode(xml, 'layer-quick-backdrop');
  const y = bounds.top + 200;
  tapBounds({ left: bounds.left, right: bounds.right, top: y, bottom: y });
  await waitForId('layer-quick-backdrop', false);
}

/**
 * Another app's "show on map": a `geo:` URI, resolved the way Android resolves
 * it. Restricted to this package (`-p`) but not to a component, so it is still
 * the manifest's intent filter that has to match — `am start` exits 0 either
 * way and says so only in its output. Fired at the running app, which is the
 * common case for a default map app and goes through `onNewIntent`.
 */
async function verifyGeoHandOff() {
  const started = shell(
    'am',
    'start',
    '-W',
    '-a',
    'android.intent.action.VIEW',
    '-p',
    PACKAGE,
    '-d',
    `'geo:0,0?q=${ORIGIN_LAT},${ORIGIN_LNG}(Hytta)'`,
  );
  if (/Error|unable to resolve/i.test(started)) {
    throw new Error(`Atlas does not accept geo: links: ${started}`);
  }
  const xml = await waitFor(
    'the geo: link to open its place card',
    readWindow,
    (value) => Boolean(nodeForId(value, 'destination-sheet')) && value.includes('text="Hytta"'),
  );
  if (!xml.includes(`package="${PACKAGE}"`)) throw new Error('geo: link left Atlas');
  await tap('destination-cancel');
  await waitForId('destination-sheet', false);
}

/** Every primary surface: how the menu opens it, and the sheet that must then be alone. */
const PRIMARY_SURFACES = {
  'open-explore': 'explore-sheet',
  'open-favorites': 'favorites-sheet',
  'open-layers': 'layers-sheet',
  'open-weather': 'weather-sheet',
  'open-settings': 'settings-sheet',
};

const PRIMARY_SHEETS = ['main-menu-sheet', 'search-sheet', ...Object.values(PRIMARY_SURFACES)];

async function expectOnlySurface(sheet) {
  await waitFor(
    `${sheet} to be the only primary surface`,
    hierarchy,
    (xml) => PRIMARY_SHEETS.filter((id) => nodeForId(xml, id)).join() === sheet,
  );
}

function openAddressLink(address) {
  const query = encodeURIComponent(address);
  shell(
    ...['am', 'start', '-W', '-a', 'android.intent.action.VIEW'],
    ...['-p', PACKAGE, '-d', `'geo:0,0?q=${query}'`],
  );
}

/** Back from an open Settings: a section steps to the list before anything closes. */
async function backToSettingsList() {
  await waitFor('Settings to open on its list or a section', hierarchy, (xml) =>
    Boolean(visibleNode(xml, 'settings-back') || visibleNode(xml, 'settings-open-appearance')),
  );
  // A live status alert opens Settings straight on System.
  if (!visibleNode(hierarchy(), 'settings-back')) await tap('settings-open-appearance');
  await waitForId('settings-back');
  pressBack();
  await waitForId('settings-open-appearance');
}

/**
 * The menu leaves for each surface and Back returns to it, and an address link
 * replaces whichever one is open: the ways a second sheet could end up on top of
 * the first.
 */
async function verifyOnePrimarySurface() {
  await openMenuItem('open-measure');
  await waitForId('measure-sheet');
  pressBack();
  await expectOnlySurface('main-menu-sheet');
  await waitForId('measure-sheet', false);
  pressBack();
  await waitForId('main-menu-sheet', false);
  for (const [entry, sheet] of Object.entries(PRIMARY_SURFACES)) {
    await openMenuItem(entry);
    await expectOnlySurface(sheet);
    if (entry === 'open-settings') await backToSettingsList();
    pressBack();
    await expectOnlySurface('main-menu-sheet');
    await tap(entry);
    await expectOnlySurface(sheet);
    openAddressLink(`Storgata ${Object.keys(PRIMARY_SURFACES).indexOf(entry) + 1}`);
    await expectOnlySurface('search-sheet');
    await dismissKeyboard();
    await tap('search-close');
    await waitForId('search-sheet', false);
  }
  // The map's own menus are plain views: Back has to close them, not the app.
  await tap('map-profile-toggle');
  await waitForId('map-profile-boat');
  pressBack();
  await waitForId('map-profile-boat', false);
  await waitForId('map-profile-toggle');
}

/**
 * An address shared to Atlas after Android has reclaimed its process in the
 * background. The task is still there, so the link arrives as a new intent
 * before React has started — which used to drop it, and only a second tap
 * searched. `am kill` reclaims a process the way low memory does; force-stop
 * would clear the task as well and test the plain cold start instead.
 */
async function verifyAddressLinkAfterReclaim() {
  shell('input', 'keyevent', 'KEYCODE_HOME');
  await waitFor(
    'Android to reclaim Atlas in the background',
    () => {
      shell('am', 'kill', PACKAGE);
      return spawnSync(adb, ['shell', 'pidof', PACKAGE], { encoding: 'utf8' }).stdout.trim();
    },
    (pid) => pid === '',
  );
  openAddressLink('Karl Johans gate 1');
  await waitFor(
    'the first tap on an address link to search for it',
    hierarchy,
    (xml) => Boolean(nodeForId(xml, 'search-sheet')) && xml.includes('text="Karl Johans gate 1"'),
    90_000,
  );
  await dismissKeyboard();
  await tap('search-close');
  await waitForId('search-sheet', false);
}

async function verifyPoiCategoryDock() {
  await tap('layer-quick-toggle');
  // Search and its IME are a separate, opt-in check. This scenario is about
  // POI categories; typing first made every release depend on the AVD's
  // least reliable input path before it reached the categories at all.
  if (process.env.ATLAS_ANDROID_CHECK_LAYER_SEARCH === '1') {
    await tap('layer-quick-search');
    await replaceText('layer-quick-search', 'nothingmatches');
    await waitFor('the layer search keyboard to open', keyboardShown, (shown) => shown);
    await waitFor('empty layer search results to remain above the keyboard', hierarchy, (xml) =>
      windowStrings(xml).includes('No layers match.'),
    );
    await tap('layer-quick-search-clear');
    await waitForId('layer-quick-search-clear', false);
    await waitFor('clearing layer search to hide the keyboard', keyboardShown, (shown) => !shown);
  }
  await tapQuickLayer('layer-quick-points-of-interest');
  const xml = await waitForId('poi-category-all');
  if (!nodeForId(xml, 'poi-category-groceries')) {
    throw new Error('POI layer did not expose the practical category pills');
  }
  if (nodeForId(xml, 'poi-results-list')) {
    throw new Error('Collapsed POI selector exposed the places-in-view list');
  }
  await closeQuickLayerMenu();
  await tap('poi-category-groceries');
  await waitFor('the Groceries POI pill to become selected', hierarchy, (value) =>
    nodeForId(value, 'poi-category-groceries')?.includes('selected="true"'),
  );

  // The selector *is* the sheet's handle: tapping it snaps past peek into the
  // places-in-view list, the same public interaction as dragging it.
  await tap('poi-list-sheet-handle');
  const listXml = await waitFor('the places-in-view list to fill', hierarchy, (xml) => {
    const bounds = boundsForNode(nodeForId(xml, 'poi-results-list'));
    return Boolean(bounds && textsWithin(xml, bounds).some((t) => t.startsWith('Groceries')));
  });
  // Only what the rows themselves hold — their XML subtrees, not their screen
  // rectangles. Map chrome stays mounted under the pulled-up sheet (the scale
  // bar's "100 m", the 3D switch's "3D"), fits inside a row's rectangle, and
  // "3D" starting with a digit read as a malformed distance (v0.287.0).
  const rowTexts = subtreesForIdPrefix(listXml, 'poi-result-').flatMap((tree) =>
    [...tree.matchAll(/\stext="([^"]*)"/g)].map((match) => match[1]).filter(Boolean),
  );
  // No position fix is the normal outcome on this AVD, not an error: the row
  // keeps its name and category and simply leaves the distance out. A fix does
  // sometimes arrive here (see README, "Location"), so a distance is allowed —
  // it just has to read as one and not as a raw metre count.
  const distances = rowTexts.filter((text) => /^\d/.test(text));
  if (distances.some((text) => !/^\d+(?:[.,]\d+)? (?:m|km)$/.test(text))) {
    throw new Error(`POI row showed an unformatted distance: ${distances.join(', ')}`);
  }

  // Back collapses a pulled-up list and is not swallowed at peek: this sheet *is*
  // the selector and never closes, so consuming Back would leave the map with no
  // way back at all (v0.233.0).
  // The rows are there while the sheet is still rising, so its height waits until it has stopped.
  const expandedSheet = visibleNode(
    await waitForSettled('poi-list-sheet'),
    'poi-list-sheet',
  )?.bounds;
  shell('input', 'keyevent', 'KEYCODE_BACK');
  await waitFor('the POI list to collapse on Back', hierarchy, (xml) => {
    const next = boundsForNode(nodeForId(xml, 'poi-list-sheet'));
    return Boolean(expandedSheet && next && next.height < expandedSheet.height - 60);
  });

  // A row whose own line carries an opening status is a place whose hours the
  // shared parser read, so its card must be able to show them — which keeps this
  // assertion honest on whatever the live backend happens to hold here.
  await tap('poi-list-sheet-handle');
  const rowsXml = await waitFor('a POI row with a read opening status', hierarchy, (xml) =>
    nodeIds(xml).some((id) => {
      if (!id.startsWith('poi-result-')) return false;
      const bounds = boundsForNode(nodeForId(xml, id));
      return Boolean(bounds && textsWithin(xml, bounds).some((t) => / · (?:Open|Closed)/.test(t)));
    }),
  );
  const rowId = nodeIds(rowsXml).find((id) => {
    if (!id.startsWith('poi-result-')) return false;
    const bounds = boundsForNode(nodeForId(rowsXml, id));
    return Boolean(
      bounds && textsWithin(rowsXml, bounds).some((t) => / · (?:Open|Closed)/.test(t)),
    );
  });
  tapId(rowsXml, rowId);
  const cardXml = await waitForId('destination-opening-hours');
  const cardTexts = [...cardXml.matchAll(/text="([^"]*)"/g)].map((match) => match[1]);
  if (!cardTexts.some((text) => /\d{2}:\d{2}–\d{2}:\d{2}|^Closed$|^Open 24 hours$/.test(text))) {
    throw new Error(`The place card showed no parsed opening hours: ${cardTexts.join(' | ')}`);
  }
  // A website, when this place has one, is the domain and never a raw URL.
  const website = cardTexts.find(
    (text) => text.endsWith(' ↗') && !text.startsWith('OpenStreetMap'),
  );
  if (website && /:\/\/|^www\./i.test(website)) {
    throw new Error(`The place card did not shorten the website: ${website}`);
  }
  await tap('destination-cancel');
  // Closing the card brings the selector back at peek, so the map controls
  // below it are reachable again.
  await waitForId('poi-category-all');

  // Restore the opt-in layer to off so the dock cannot cover unrelated map
  // controls later in this long scenario. Its focused category may persist.
  await tap('layer-quick-toggle');
  await tapQuickLayer('layer-quick-points-of-interest');
  await waitForId('poi-category-all', false);
  await closeQuickLayerMenu();
}

// Every stop in a plan renders its own edit control, so counting them is how
// the scenario knows whether the plan already has both ends.
function stopCount(xml) {
  return new Set([...xml.matchAll(/resource-id="route-wp-edit-([^"]+)"/g)].map((m) => m[1])).size;
}

async function openMenuItem(id) {
  await tap('open-menu');
  await waitForId('main-menu-sheet');
  await tap(id);
}

/**
 * Open Settings on its section list. While the backend raises a status alert, the
 * menu badge points at System and Settings opens straight on it; otherwise it
 * opens on the section list. Before the fixture this reads the live backend,
 * whose alerts come and go, so reach the list from either.
 */
async function openSettingsList() {
  await openMenuItem('open-settings');
  const xml = await waitFor('Settings to open on its list or a section', hierarchy, (value) =>
    Boolean(visibleNode(value, 'settings-back') || visibleNode(value, 'settings-open-appearance')),
  );
  if (visibleNode(xml, 'settings-back')) {
    await tap('settings-back');
    await waitForId('settings-back', false);
  }
}

async function openSettingsSection(section) {
  await openSettingsList();
  await tapAfterScroll(`settings-open-${section}`, 'settings-sheet');
}

// Collections remembers the folder it was left in (a run tapped from a folder
// closes the sheet, and the next one is picked from the same place), so a step
// that wants the top level goes there explicitly: the Places tab opens at it.
async function openCollectionsAtRoot() {
  await openMenuItem('open-favorites');
  await waitForId('favorites-sheet');
  await tap('favorites-sheet-handle');
  await waitForSettled('collections-view-folders');
  await tap('collections-view-folders');
  await waitForId('collections-back', false);
}

async function closeSettings() {
  let xml = hierarchy();
  if (visibleNode(xml, 'settings-back')) {
    tapId(xml, 'settings-back');
    xml = await waitFor(
      'settings section menu',
      hierarchy,
      (value) => !nodeForId(value, 'settings-back') && Boolean(nodeForId(value, 'settings-close')),
    );
  }
  tapId(xml, 'settings-close');
  await waitForId('settings-sheet', false);
}

async function configureFixtureServer() {
  await openSettingsSection('system');
  // System now starts with the frequent update action and any unhealthy
  // sources. Server is below them; scroll inside the sheet to reach its field.
  // Let the live status finish loading first: its "Needs attention" block
  // lands above the field, and on 2026-11-29 it arrived between the read and
  // the tap, so the tap hit "Show other 75 data sources" and the expanded list
  // pushed the field out of reach.
  await waitFor(
    'the system status to finish loading',
    hierarchy,
    // The summary beside Refresh, not the button under it: a source that is down puts its warning
    // above them, and then that button is below the sheet's edge.
    (value) => windowStrings(value).some((text) => text.startsWith('Atlas is ')),
    30_000,
  );
  await waitForSettled('status-refresh');
  await tapAfterScroll('server-origin', 'settings-sheet');
  await replaceText('server-origin', FIXTURE_ORIGIN);
  // The keyboard can clip Save behind the sheet's sticky Back button.
  await dismissKeyboard();
  await tapAfterScroll('server-save', 'settings-sheet');
  await waitFor(
    'the fixture server to become the saved origin',
    hierarchy,
    (xml) => nodeForId(xml, 'server-origin')?.includes(`text="${FIXTURE_ORIGIN}"`) ?? false,
  );
  await closeSettings();
}

async function searchAndSavePlace() {
  await tap('search-open');
  await replaceText('search-input', 'saved');
  await waitForId('search-result-0', true, 20_000);
  await tap('search-result-0');
  await waitForId('destination-sheet');
  // The keyboard left on screen after a pick was filed here as an emulator
  // flake, but phones showed it too: SearchBar unmounted the input in the same
  // frame as its blur. It now waits for the IME to go before closing, so the
  // dismissal is required by default; ATLAS_ANDROID_STRICT_SEARCH_IME=0 brings
  // back the Back-key recovery for a host that drops IME events.
  if (process.env.ATLAS_ANDROID_STRICT_SEARCH_IME !== '0') {
    await waitFor('search result selection to hide the keyboard', keyboardShown, (shown) => !shown);
  } else if (keyboardShown()) {
    await delay(1500);
    if (keyboardShown()) {
      console.log('Android regression: recovering a stuck emulator keyboard after search pick');
      await dismissKeyboard();
      await waitForId('destination-sheet');
    }
  }

  // Dragging the place card down should expose more map and retain the search result.
  const before = await waitForSettled('destination-sheet');
  const { bounds: sheet } = visibleNode(before, 'destination-sheet');
  const { bounds: handle } = visibleNode(before, 'destination-sheet-handle');
  const x = Math.round((handle.left + handle.right) / 2);
  const y = Math.round((handle.top + handle.bottom) / 2);
  shell(
    'input',
    'swipe',
    String(x),
    String(y),
    String(x),
    String(Math.round((y + sheet.bottom) / 2)),
    '380',
  );
  await waitFor('the search result in the collapsed place card', hierarchy, (xml) => {
    const card = visibleNode(xml, 'destination-sheet');
    return (
      card?.bounds.top > y &&
      visibleNode(xml, 'destination-cancel') &&
      xml.includes('text="E2E Saved Place"') &&
      !visibleNode(xml, 'destination-save')
    );
  });
  keepScreenshot('destination-compact.png');
  await tap('destination-sheet-handle');
  await waitForSettled('destination-save');
  await tap('destination-save');
  await waitForId('destination-edit');
  // Saved-place pins are a symbol layer (pinImages.ts): the window dump cannot
  // see them, so keep the picture — selected while the card is open, plain after.
  keepScreenshot('saved-place-pin-selected.png');
  await tap('destination-cancel');
  await waitForId('destination-sheet', false);
  keepScreenshot('saved-place-pin.png');
}

async function verifyCollectionBrowsing({ placeId, folderId }) {
  let xml = hierarchy();
  if (nodeForId(xml, `drag-${placeId}`) || nodeForId(xml, `drag-${folderId}`))
    throw new Error('Drag handles must start hidden');
  // A row's actions are a long-press away; pinning makes a Quick access tile.
  await longPress(`favorite-${placeId}`);
  await tap(`favorite-quick-${placeId}`);
  await waitForId(`quick-place-${placeId}`);
  // Moving and reordering are management: only in Reorder does holding drag.
  await tap('collections-more');
  await tap('collections-reorder');
  await waitForId(`drag-${folderId}`);
  xml = await waitForId(`favorite-${placeId}`);
  const from = visibleNode(xml, `favorite-${placeId}`).bounds;
  const to = visibleNode(xml, `folder-row-${folderId}`).bounds;
  const x = Math.round((from.left + from.right) / 2);
  const y = Math.round((from.top + from.bottom) / 2);
  const targetY = Math.round((to.top + to.bottom) / 2);
  shell('input', 'motionevent', 'DOWN', String(x), String(y));
  await delay(600);
  for (let step = 1; step <= 8; step++) {
    shell(
      'input',
      'motionevent',
      'MOVE',
      String(x),
      String(Math.round(y + ((targetY - y) * step) / 8)),
    );
    await delay(35);
  }
  shell('input', 'motionevent', 'UP', String(x), String(targetY));
  await tap('collections-reorder-done');
  await waitForId(`drag-${folderId}`, false);
  await tap(`folder-open-${folderId}`);
  await waitForId(`favorite-${placeId}`);
  keepScreenshot('collections-held-place.png');
  // Restore its folder through the normal editor so later scenarios keep their fixture.
  await longPress(`favorite-${placeId}`);
  await tap(`favorite-edit-${placeId}`);
  // Each row opens a page of choices and picking one returns; Save is always on screen.
  await waitForSettled(`favorite-save-${placeId}`);
  await tap(`favorite-icon-${placeId}`);
  await waitForId('icon-picker-house');
  keepScreenshot('place-editor-icons.png');
  await tap('icon-picker-house');
  await waitFor('the chosen icon in the editor', hierarchy, (xml) =>
    xml.includes('content-desc="Icon: Home"'),
  );
  await tap(`favorite-folder-${placeId}`);
  await tap(`favorite-folder-${placeId}-none`);
  await waitFor('the chosen folder in the editor', hierarchy, (xml) =>
    xml.includes('content-desc="Collections: No folder"'),
  );
  keepScreenshot('place-editor.png');
  await tap(`favorite-save-${placeId}`);
  await waitForId('item-edit-sheet', false);
  await tap('collections-back');
  await waitForId(`favorite-${placeId}`);
  keepScreenshot('collections-places.png');
  // All places is a destination after the folders, with its own sort and back.
  await tapAfterScroll('collections-view-places', 'collections-scroll');
  await tap('places-sort');
  await tap('places-sort-option-recent');
  await waitForId(`favorite-${placeId}`);
  // Nearby measures from the map centre; the list must still render every place.
  await tap('places-sort');
  await tap('places-sort-option-nearby');
  await waitForId(`favorite-${placeId}`);
  await tap('collections-places-back');
  await waitForId(`folder-row-${folderId}`);
}

// Planning starts where a user starts it: a Quick access tile opens the place's
// card, and its Directions plans from a GPS fix to the place — a fix this AVD
// often never delivers, even with a `geo fix` set.
// So wait out the lookup (8 s, then last-known), and if the plan still has
// only the place, give it a second stop with a map tap, which a plan takes as
// a stop. Not through the stop box: injected keys are this AVD's least
// reliable input (a focused field has dropped them on three different screens),
// and the fixture routes any two points. The added stop also retires a fix
// that lands later (it only ever fills a one-stop plan), so what follows never
// depends on GPS timing.
async function openRouteFromSavedPlace(placeId) {
  await openCollectionsAtRoot();
  await tap(`quick-place-${placeId}`);
  await tap('destination-navigate');
  await waitForId('route-sheet');
  const settled = await waitFor(
    'the Directions origin lookup to settle',
    hierarchy,
    (xml) => !xml.includes('text="Getting location…"'),
    30_000,
  );
  // Count the stops, never the stop box: the box stays on screen even for a
  // complete plan (a third stop is always one tap away), so its presence says
  // nothing about whether this plan still needs one. A plan that already has
  // both ends is routed and holds its alternatives, and a third stop would
  // retire them — Valhalla offers alternates for 2-point queries only
  // (packages/routing/src/valhalla.ts), which the navigation preview below
  // asserts. So tap only to supply a start this AVD's GPS did not.
  // The origin can land a beat after the lookup settles, so let the plan show
  // what it has before deciding it is short a stop.
  let planned = settled;
  const decideBy = Date.now() + 5_000;
  while (stopCount(planned) < 2 && Date.now() < decideBy) {
    await delay(500);
    planned = hierarchy();
  }
  if (stopCount(planned) >= 2) return;
  const sheet = visibleNode(planned, 'route-sheet')?.bounds;
  if (!sheet) throw new Error('Route sheet has no measurable bounds');
  // Left of centre and halfway down the map left above the sheet: clear of the
  // place's own pin, which the camera centres, and of the status bar.
  shell(
    'input',
    'tap',
    String(Math.round(sheet.left + sheet.width * 0.25)),
    String(Math.round(sheet.top * 0.5)),
  );
  // Two stops make a plan. The stop rows are what proves the tap was taken:
  // nothing disappears from the sheet to mark it any more.
  await waitFor(
    'the map-tapped stop to join the plan',
    hierarchy,
    (xml) => stopCount(xml) >= 2,
    20_000,
  );
}

/** Exercise the map editor before the ordinary two-stop navigation hand-off. */
async function editRouteOnMap() {
  // MapLibre draws ViewAnnotations, but UiAutomator cannot see their testIDs.
  // Exercise the map tap itself, then use the accessible list for point actions.
  const sheet = visibleNode(hierarchy(), 'route-sheet')?.bounds;
  if (!sheet) throw new Error('Route sheet is missing during map editing');
  // Add in open map space, remove that point from the list, then undo both edits.
  shell(
    'input',
    'tap',
    String(Math.round(sheet.left + sheet.width * 0.16)),
    String(Math.round(sheet.top * 0.22)),
  );
  const added = await waitFor(
    'map tap to add a stop',
    hierarchy,
    (window) => stopCount(window) === 3,
  );
  const actions = nodeIds(added).filter((id) => id.startsWith('route-wp-actions-'));
  if (actions.length !== 3) throw new Error('The three route stops have no list actions');
  await tapAfterScroll(actions[2], 'route-scroll');
  await tapAfterScroll('route-list-point-remove', 'route-scroll');
  await waitFor('point menu to remove a stop', hierarchy, (window) => stopCount(window) === 2);
  await tapAfterScroll('route-undo', 'route-scroll', 'down');
  await waitFor('undo to restore the added stop', hierarchy, (window) => stopCount(window) === 3);
  await tapAfterScroll('route-undo', 'route-scroll', 'down');
  const restored = await waitFor(
    'undo to restore two stops',
    hierarchy,
    (window) => stopCount(window) === 2,
  );
  const firstActions = nodeIds(restored).find((id) => id.startsWith('route-wp-actions-'));
  if (!firstActions) throw new Error('The first route stop has no list actions');
  await tapAfterScroll(firstActions, 'route-scroll');
  await tapAfterScroll('route-list-point-straight', 'route-scroll');
  await waitForId('route-navigate', false);
  await tapAfterScroll('route-undo', 'route-scroll', 'down');
  await waitForId('route-navigate');
}

/**
 * A place another app hands over while a plan is open: search, or the place's
 * card, takes the planner's place, and closing it brings the plan back whole.
 */
async function openLinksOverPlan() {
  const planIsBack = (what) =>
    waitFor(
      `the plan to come back after ${what}`,
      hierarchy,
      (xml) => Boolean(visibleNode(xml, 'route-sheet')) && stopCount(xml) === 2,
    );
  openAddressLink('Storgata 9');
  await waitForId('search-sheet');
  await waitForId('route-sheet', false);
  await dismissKeyboard();
  await tap('search-close');
  await planIsBack('an address link');

  shell(
    ...['am', 'start', '-W', '-a', 'android.intent.action.VIEW'],
    ...['-p', PACKAGE, '-d', `'geo:0,0?q=${ORIGIN_LAT},${ORIGIN_LNG}(Hytta)'`],
  );
  await waitForId('destination-sheet');
  await waitForId('route-sheet', false);
  await tap('destination-cancel');
  await planIsBack('a place link');
}

async function planTransitJourney(placeId) {
  await openRouteFromSavedPlace(placeId);
  await tap('route-profile-transit');
  // The journeys list below the stops and the time controls, under the half sheet's
  // edge. `uiautomator dump` still listed the first row there (clipped to inverted bounds),
  // and this step once passed on that alone; the warm UiAutomator server drops nodes clipped
  // away entirely, so prove the result by scrolling to it.
  await waitForIdAfterScroll('transit-trip-0', 'route-scroll', 'up', 30_000);
  // `useTransitPlan` opens the best journey by default; scroll to its action.
  // Tapping the already-selected summary would collapse it.
  await tapAfterScroll('transit-start-0', 'route-scroll');
  await waitForId('transit-guidance');
  await tap('transit-guidance-end');
  await waitForId('transit-guidance', false);
}

/**
 * Tap a stop's marker and see the list scroll to its departures. Pressing a stop's name
 * centres it in the map above the sheet, which is how the marker can be found: the map's
 * own drawing is not in the window dump.
 */
async function pickStopOnMap(name, firstName) {
  await tap(`transit-stop-${name}`);
  await delay(1_000); // the camera's half second
  await waitForIdAfterScroll(`transit-stop-${firstName}`, 'transit-all-scroll', 'down');
  const sheet = visibleNode(await waitForSettled('transit-all-sheet'), 'transit-all-sheet').bounds;
  const statusBar = Math.round((sheet.right - sheet.left) * 0.06);
  keepScreenshot('transit-stop-marker.png');
  shell(
    'input',
    'tap',
    String(Math.round((sheet.left + sheet.right) / 2)),
    String(Math.round((statusBar + sheet.top) / 2)),
  );
  await waitFor(
    `the list to scroll to ${name}`,
    hierarchy,
    (xml) =>
      !visibleNode(xml, `transit-stop-${firstName}`) && visibleNode(xml, `transit-stop-${name}`),
  );
}

/** Place card → a service's route → the full list → back to the same card. */
async function followNearbyDeparture(placeId) {
  await openCollectionsAtRoot();
  await tap(`quick-place-${placeId}`);
  await tap('destination-departures');
  await waitForId('nearby-service-21-Sentrum');
  await tap('nearby-service-21-Sentrum');
  await waitForId('transit-call-2');
  await waitForSettled('transit-route-sheet');
  keepScreenshot('transit-route.png');
  await tap('transit-run-1');
  await tap('transit-call-1');
  pressBack();
  await waitForId('transit-route-sheet', false);
  await waitForId('nearby-service-21-Sentrum');
  await tapAfterScroll('nearby-view-all', 'destination-body');
  await waitForId('transit-service-21-Fjellet');
  await waitForSettled('transit-all-sheet');
  // Half the screen, so that the map above it shows where the stops are.
  await tap('transit-stop-Nearest E2E');
  await waitForSettled('transit-all-sheet');
  keepScreenshot('transit-all.png');
  await tapAfterScroll('transit-more-stops', 'transit-all-scroll');
  await tapAfterScroll('transit-service-45-Sentrum', 'transit-all-scroll');
  await waitForId('transit-call-2');
  await tap('transit-route-back');
  // Still scrolled to the stop that was loaded last.
  await waitForId('transit-service-45-Sentrum');
  await pickStopOnMap('Farther E2E', 'Nearest E2E');
  pressBack();
  await waitForId('transit-all-sheet', false);
  await waitForId('nearby-departures');
  await tap('destination-cancel');
  await waitForId('destination-sheet', false);
}

/**
 * A failed settings write shows `write-error-banner` for 8 s. Watch for it a
 * little past the moment a write could still be landing.
 */
async function expectNoWriteError(label, watchMs = 6_000) {
  const deadline = Date.now() + watchMs;
  do {
    const xml = hierarchy();
    const banner = nodeForId(xml, 'write-error-banner');
    if (banner || xml.includes('Saving setting failed')) {
      const shown = banner
        ? textsWithin(xml, boundsForNode(banner)).join(' ')
        : 'Saving setting failed';
      throw new Error(`${label}: ${shown}`);
    }
    await delay(1_000);
  } while (Date.now() < deadline);
}

/**
 * Restart through relaunchIntoUpdate, the path the update pill and Settings
 * take, and leave the new runtime freshly started for the writes that follow.
 * Its first writes used to lose to the old runtime's open connection with
 * `database is locked` ("Saving setting failed"). The APK cannot be pointed at
 * a test update server, so Settings' Restart app stands in for a staged update.
 */
async function restartThroughUpdateRelaunch() {
  await openSettingsSection('system');
  await tapAfterScroll('app-restart', 'settings-sheet');
  // The new runtime starts with no sheet open; a reload that never came would
  // leave this one up.
  await waitForId('settings-sheet', false, 30_000);
  await waitForAppReady();
  await expectNoWriteError('Startup after the update relaunch failed a write');
}

/**
 * In view follows the map behind the sheet: the camera was left framing this track, so it is
 * listed, and panning the strip above the half-height sheet until it is gone empties the list.
 * Collections is a map sheet for exactly this, so the pan also proves the map takes gestures.
 */
async function verifyRoutesInView(trackId) {
  await tap('library-in-view');
  await waitForId(`track-${trackId}`);
  // Full → half, which uncovers the map.
  await tap('favorites-sheet-handle');
  await waitForSettled('favorites-sheet-handle');
  keepScreenshot('collections-in-view.png');
  const gone = () => !nodeForId(hierarchy(), `track-${trackId}`);
  for (let attempt = 0; attempt < 8 && !gone(); attempt++) {
    const sheet = visibleNode(hierarchy(), 'favorites-sheet')?.bounds;
    if (!sheet) throw new Error('Collections closed when the map behind it was panned');
    const y = String(Math.round(sheet.top * 0.6));
    const right = String(Math.round(sheet.left + sheet.width * 0.9));
    const left = String(Math.round(sheet.left + sheet.width * 0.1));
    shell('input', 'swipe', right, y, left, y, '400');
    await delay(1_500);
  }
  if (!gone()) throw new Error('A track panned out of the map stayed listed as in view');
  await tap('library-in-view');
  await waitForId(`track-${trackId}`);
}

/** The saved-place row under the empty search box: fill a slot by tapping, then open it. */
async function verifySearchShortcuts(placeId) {
  // The keyboard lifts the sheet as it opens; a tap read before that lands on the map.
  const openWithKeyboard = async (slot) => {
    await tap('search-open');
    await waitFor('the search keyboard to open', keyboardShown, (shown) => shown);
    await waitForSettled(slot);
  };
  await openWithKeyboard('search-shortcut-0');
  // An empty slot asks for its place first, then shows the compact summary.
  await tap('search-shortcut-0');
  await tap(`search-shortcut-place-${placeId}`);
  await waitForSettled('search-shortcut-remove');
  await tap('search-shortcut-icon');
  // The picker slides as it opens; a tap read before it stops lands on another icon.
  await waitForSettled('icon-picker-heart');
  await tap('icon-picker-heart');
  await waitFor('the chosen icon in the summary', hierarchy, (xml) =>
    xml.includes('content-desc="Icon: Heart"'),
  );
  await waitForSettled('search-shortcut-done');
  keepScreenshot('search-shortcut-editor.png');
  await tap('search-shortcut-done');
  await waitForId('search-shortcut-editor', false);
  // A long press edits the row; dragging there needs no further hold.
  await waitForSettled('search-shortcut-0');
  await longPress('search-shortcut-0');
  const xml = await waitForSettled('search-shortcuts-done');
  const from = visibleNode(xml, 'search-shortcut-0').bounds;
  const to = visibleNode(xml, 'search-shortcut-1').bounds;
  const [x, y, toX] = [from.left + from.right, from.top + from.bottom, to.left + to.right].map(
    (sum) => Math.round(sum / 2),
  );
  shell('input', 'swipe', String(x), String(y), String(toX), String(y), '600');
  await waitFor('the shortcut to be dragged to the second slot', hierarchy, (value) =>
    nodeForId(value, 'search-shortcut-1')?.includes('content-desc="Edit the E2E Saved Place'),
  );
  keepScreenshot('search-shortcuts.png');
  await tap('search-shortcuts-done');
  await tap('search-close');
  // Reopened with the keyboard up, as a user meets it: one tap opens the place
  // and takes the keyboard with it.
  await openWithKeyboard('search-shortcut-1');
  await tap('search-shortcut-1');
  await waitForId('destination-sheet');
  await waitFor('the shortcut to hide the keyboard', keyboardShown, (shown) => !shown);
  await tap('destination-cancel');
  await waitForId('destination-sheet', false);
}

/** The slot survived a process restart; edit mode opens it, and Remove empties it. */
async function verifySearchShortcutPersistence() {
  await tap('search-open');
  await waitFor('the saved shortcut after a restart', hierarchy, (xml) =>
    nodeForId(xml, 'search-shortcut-1')?.includes('content-desc="Show E2E Saved Place on the map"'),
  );
  await waitForSettled('search-shortcut-1');
  await longPress('search-shortcut-1');
  await waitForSettled('search-shortcuts-done');
  await tap('search-shortcut-1');
  await waitForSettled('search-shortcut-remove');
  await tap('search-shortcut-remove');
  await waitFor('the removed shortcut to leave an empty slot', hierarchy, (xml) =>
    nodeForId(xml, 'search-shortcut-1')?.includes('content-desc="Add a shortcut'),
  );
  await tap('search-close');
  await waitForId('search-sheet', false);
}

async function verifySavedCollectionSearch({ folderId, trackId }) {
  for (const [query, rowId] of [
    ['folder', `folder-row-${folderId}`],
    ['track', `track-${trackId}`],
  ]) {
    await tap('search-open');
    await replaceText('search-input', query);
    if (rowId === `track-${trackId}`) {
      await tap('search-kind');
      await tap('search-kind-option-track');
      await tap('search-sport');
      await tap('search-sport-option-Driving');
    }
    await waitForId('search-result-0', true, 20_000);
    await tap('search-result-0');
    await waitForId('favorites-sheet');
    await waitForId(rowId);
    await waitFor('search reveal to leave Collections unfiltered', hierarchy, (xml) => {
      const field = nodeForId(xml, 'collections-filter');
      // UiAutomator reports a blank TextInput's placeholder as its text.
      return Boolean(field && /text="(?:|Search saved places)"/.test(field));
    });
    await tap('favorites-close');
  }
  // From the map: Search, Follow track beside the match, Start at the preview.
  await tap('search-open');
  await replaceText('search-input', 'track');
  await tap(`search-follow-${trackId}`);
  await waitForId('route-preview-sheet', true, 60_000);
  await tap('preview-go');
  await waitForId('stop-nav', true, 60_000);
  await tap('stop-nav');
  await waitForId('stop-nav', false);
}

/** The folder's own page: its contents, header and action chips. */
async function openFolder(folderId) {
  await tap(`folder-open-${folderId}`);
  await waitForId('collections-back');
}

const isFolderRow = (id) => /^folder-row-[0-9a-f-]+$/i.test(id);
const isPlaceRow = (id) => /^favorite-(?!style-|visible-|edit-|nav-)[0-9a-f-]+$/i.test(id);
const isTrackRow = (id) => /^track-(?!visible-|edit-|plan-|export-)[0-9a-f-]+$/i.test(id);

/** Search by typing, save the place found, and see it kept through a restart. */
async function searchAndSave() {
  await searchAndSavePlace();
  await restartApp();
  await openCollectionsAtRoot();
  await waitFor('the saved place after a restart', hierarchy, (xml) =>
    nodeIds(xml).some(isPlaceRow),
  );
}

/** Make a folder, switch its pin labels on, and return its id. */
async function createFolder() {
  // The name field is folded behind "＋ New folder" and takes focus as it opens.
  await tap('folder-new');
  await replaceText('folder-new-name', 'trips');
  // Submit from the field itself. On Android a tap immediately after `input
  // text` can be consumed by the IME dismissal even though the button's
  // accessibility bounds are already back in place.
  shell('input', 'keyevent', 'KEYCODE_ENTER');
  const xml = await waitFor('the new folder row', hierarchy, (value) =>
    nodeIds(value).some(isFolderRow),
  );
  const folderId = nodeIds(xml).find(isFolderRow).slice('folder-row-'.length);
  await openFolder(folderId);
  await tap(`folder-more-${folderId}`);
  await tap(`folder-labels-${folderId}`);
  await tap(`folder-more-${folderId}`);
  await waitFor('folder pin labels switched on', hierarchy, (value) =>
    isChecked(nodeForId(value, `folder-labels-${folderId}`)),
  );
  pressBack();
  await tap('collections-back');
  await waitForId(`folder-row-${folderId}`);
  return folderId;
}

/** A folder made by hand, everything Collections does with it, and all of it after a restart. */
async function manageCollections({ placeId }) {
  await openCollectionsAtRoot();
  await waitForId(`favorite-${placeId}`);
  const folderId = await createFolder();
  await verifyCollectionBrowsing({ placeId, folderId });
  await restartApp();
  // A restart starts Collections at the top level: the place, its tile and the
  // folder are there, and the folder's label switch is inside it.
  await openMenuItem('open-favorites');
  await tap('favorites-sheet-handle');
  expectIds(await waitForSettled(`folder-open-${folderId}`), [
    `quick-place-${placeId}`,
    `favorite-${placeId}`,
  ]);
  await openFolder(folderId);
  await tap(`folder-more-${folderId}`);
  const labels = nodeForId(
    await waitForId(`folder-labels-${folderId}`),
    `folder-labels-${folderId}`,
  );
  if (!isChecked(labels)) throw new Error(`Folder pin labels did not persist: ${labels}`);
}

/** Fill, edit, move and open a search shortcut; it survives a restart and can be removed. */
async function useSearchShortcuts({ placeId }) {
  await verifySearchShortcuts(placeId);
  await restartApp();
  await verifySearchShortcutPersistence();
}

/** A saved track in its folder, its profile, and the Routes tab with what the map shows. */
async function browseTracks({ folderId, trackId }) {
  await openCollectionsAtRoot();
  await openFolder(folderId);
  await waitForId(`track-${trackId}`);
  // The open folder's header and action chips are a layout, not text.
  keepScreenshot('collections-folder.png');
  // Opening a track closes Collections and leaves the camera on it, which In view needs.
  await openTrackProfile(trackId);
  await openCollectionsAtRoot();
  // Routes draws each track's shape through react-native-svg, from a digest the device computes
  // from the GPX the first time a track tab opens (the folder view never asks for one).
  await tap('collections-view-courses');
  await waitForId(`track-thumb-${trackId}`, true, 30_000);
  keepScreenshot('collections-routes.png');
  await verifyRoutesInView(trackId);
}

async function openTrackProfile(trackId) {
  await tap(`track-${trackId}`);
  const profile = await waitForId('track-profile-distance');
  if (!windowStrings(profile).some((value) => /^Total distance: [\d.]+ (?:m|km)$/.test(value))) {
    throw new Error('Saved track profile did not show its total distance');
  }
  await tap('track-profile-close');
}

/** Plan a drive, edit it on the map, save it as a track, and navigate it. */
async function planRoadRoute({ placeId, folderId }) {
  await openRouteFromSavedPlace(placeId);
  await editRouteOnMap();
  await openLinksOverPlan();
  await snapRouteSheet();
  await saveRouteAsTrack(folderId);
  await navigateAlternative();
  await restartApp();
  await openCollectionsAtRoot();
  await openFolder(folderId);
  const xml = await waitFor('the saved route in its folder after a restart', hierarchy, (value) =>
    nodeIds(value).some(isTrackRow),
  );
  await openTrackProfile(nodeIds(xml).find(isTrackRow).slice('track-'.length));
}

async function snapRouteSheet() {
  // This route-only control is the first stable signal that the detailed road
  // result has landed; the alternatives are asserted later in the navigation
  // preview, where both choices are shown. It needs a computed path to exist,
  // and driving is the mode that keeps it in the visible toolbar rather than
  // under "More" (`routeActionsFor`) — so finding it also proves the
  // mode-dependent toolbar rendered. It sits below the stops with the rest of
  // the result, past the half-sheet's clipped edge, hence the scroll.
  await waitForIdAfterScroll('route-action-alongRoute', 'route-scroll', 'up', 45_000);

  const initial = boundsForNode(nodeForId(hierarchy(), 'route-sheet'));
  await tap('route-sheet-handle');
  const expandedXml = await waitFor('route sheet to expand', hierarchy, (xml) => {
    const next = boundsForNode(nodeForId(xml, 'route-sheet'));
    return Boolean(initial && next && next.height > initial.height + 100);
  });
  const expanded = boundsForNode(nodeForId(expandedXml, 'route-sheet'));
  if (!initial || !expanded) {
    throw new Error('Route sheet did not expose measurable bounds');
  }
  // Tapping the handle is the same public snap interaction as dragging it,
  // and is deterministic through UiAutomator: full explicitly cycles to half.
  tapId(expandedXml, 'route-sheet-handle');
  await waitFor('route sheet to respond to a downward snap gesture', hierarchy, (xml) => {
    const next = boundsForNode(nodeForId(xml, 'route-sheet'));
    return Boolean(next && next.height < expanded.height - 80);
  });
}

async function saveRouteAsTrack(folderId) {
  // Saving a *drive* as a track is a real capability but not a driver's first
  // reach, so the driving toolbar folds it under "More" (`routeActionsFor`).
  await tapAfterScroll('route-more', 'route-scroll');
  await tapAfterScroll('route-action-saveTrack', 'route-scroll');
  // The name field takes focus and comes filled in, so there is nothing to type, nor
  // to tap: the keyboard rises over the place where the field was just read.
  await waitFor('the suggested track name, in focus', hierarchy, (xml) => {
    const field = nodeForId(xml, 'route-save-name');
    return field?.includes('text="Planned route"') && field.includes('focused="true"');
  });
  await dismissKeyboard();
  await tapAfterScroll('route-save-folder-toggle', 'route-scroll');
  await tapAfterScroll(`route-save-folder-${folderId}`, 'route-scroll');
  await tapAfterScroll('route-save-confirm', 'route-scroll');
  await waitForId('route-save-confirm', false);
}

async function navigateAlternative() {
  await tapAfterScroll('route-navigate', 'route-scroll', 'down');
  let xml = await waitForId('route-preview-sheet', true, 60_000);
  expectIds(xml, ['route-choice-0', 'route-choice-1', 'preview-go', 'preview-cancel']);
  tapId(xml, 'route-choice-1');
  await tap('preview-go');
  xml = await waitForId('stop-nav', true, 60_000);
  expectIds(xml, ['toggle-mute', 'toggle-orientation', 'toggle-overview']);
  tapId(xml, 'stop-nav');
  await waitForId('stop-nav', false);
}

/** Relaunch as an update does, write a setting straight after it, and find it after a restart. */
async function relaunchThenWrite() {
  await restartThroughUpdateRelaunch();
  // The first write of the relaunched runtime; the cold start proves it reached the file.
  await openSettingsSection('appearance');
  await tap('theme-dark');
  await closeSettings();
  await expectNoWriteError('Saving the theme after the update relaunch failed');
  await restartApp();
  await openSettingsSection('appearance');
  const theme = nodeForId(await waitForId('theme-dark'), 'theme-dark');
  if (!isChecked(theme)) throw new Error(`Dark theme did not persist: ${theme}`);
}

/**
 * Find a setting by a word and land on its control. The diagnostics switch is at the foot of the
 * longest section, so it is on screen only if the page was scrolled to it.
 */
async function findSetting() {
  // The list is longer than the half sheet; Back returns to where it was left.
  await openSettingsSection('system');
  await waitForId('settings-back');
  pressBack();
  await waitForId('settings-open-system');
  await closeSettings();

  await openSettingsList();
  await replaceText('settings-search', 'diagnostics');
  await waitForSettled('settings-hit-nav-diagnostics');
  keepScreenshot('settings-hits.png');
  await tap('settings-hit-nav-diagnostics');
  await waitForSettled('nav-diagnostics');
  keepScreenshot('settings-found.png');
  if (keyboardShown()) throw new Error('The keyboard stayed up over the setting that was found');

  // Back leads to the other hits, then to the sections, and only then out of Settings.
  pressBack();
  await waitForId('settings-hit-nav-diagnostics');
  pressBack();
  await waitForId('settings-open-appearance');
  pressBack();
  await waitForId('settings-sheet', false);
}

/** Choose Norwegian, restart into it, find it kept by a cold start, and go back to English. */
async function switchLanguage() {
  const menuReads = async (word) => {
    const xml = await waitForId('search-open');
    if (!nodeForId(xml, 'search-open')?.includes(`content-desc="${word}"`)) {
      throw new Error(
        `The Search button is not called "${word}": ${nodeForId(xml, 'search-open')}`,
      );
    }
  };
  const choose = async (language) => {
    await openSettingsSection('appearance');
    const row = `language-${language}`;
    const { top } = visibleNode(await waitForSettled(row), row).bounds;
    // At full height the restart button is in view under the row, so nothing here scrolls: a swipe
    // made before the button was drawn carried it out of sight for good.
    await tap('settings-sheet-handle');
    await waitFor(
      'the settings sheet to rise',
      hierarchy,
      (xml) => (visibleNode(xml, row)?.bounds.top ?? top) < top,
    );
    await waitForSettled(row);
    await tap(row);
    await waitFor(`${row} to be chosen`, hierarchy, (xml) => isChecked(nodeForId(xml, row) ?? ''));
    await tap('language-restart');
    await waitForId('settings-sheet', false, 30_000);
    await waitForAppReady();
  };
  await menuReads('Search');
  await choose('nb');
  await menuReads('Søk');
  await restartApp();
  await menuReads('Søk');
  await openSettingsSection('appearance');
  keepScreenshot('norwegian-settings.png');
  await closeSettings();
  await choose('en');
  await menuReads('Search');
}

/**
 * The nautical chart's three switches, and an area of it kept offline: the first copy the fixture
 * hands out is 23 days old, so the map says so and one tap replaces it.
 */
async function useNauticalChart() {
  await tap('layer-quick-toggle');
  await tapQuickLayer('layer-quick-group-water-depth');
  await tapQuickLayer('layer-quick-nautical-chart');
  await tapQuickLayer('layer-quick-anchorages');
  await closeQuickLayerMenu();
  keepScreenshot('chart-on.png');

  const tapMap = async () => {
    const [width, height] = shell('wm', 'size')
      .match(/(\d+)x(\d+)/)
      .slice(1)
      .map(Number);
    shell('input', 'tap', String(Math.round(width / 2)), String(Math.round(height * 0.4)));
  };
  await tapMap();
  await waitFor('the card to split the chart from Atlas’s words', hierarchy, (xml) => {
    const texts = windowStrings(xml);
    return (
      texts.some((text) => text.includes('Wed 22:21 · 162 cm')) &&
      texts.some((text) => /atlas explanations/i.test(text)) &&
      texts.some((text) => text.includes('Source: E2E fixture'))
    );
  });
  keepScreenshot('chart-card.png');
  await tap('destination-cancel');
  await waitForId('destination-sheet', false);

  // The switches live in the layer switcher, not on the map.
  await tap('layer-quick-toggle');
  await tapQuickLayer('chart-switch-layers');
  await tap('chart-switch-explanations');
  await waitFor('two of the three switches to be off', hierarchy, (xml) =>
    ['layers', 'explanations'].every(
      (part) => !isChecked(nodeForId(xml, `chart-switch-${part}`) ?? 'checked="true"'),
    ),
  );
  keepScreenshot('chart-switches.png');
  await closeQuickLayerMenu();
  await tapMap();
  await delay(2_500);
  if (nodeForId(hierarchy(), 'destination-sheet')) {
    throw new Error('A tap on the chart alone still opened a card');
  }
  keepScreenshot('chart-official.png');
  await tap('layer-quick-toggle');
  await tapQuickLayer('chart-switch-layers');
  await tap('chart-switch-explanations');
  await closeQuickLayerMenu();

  await openMenuItem('open-layers');
  await waitForId('layers-sheet');
  await tap('layers-sheet-handle');
  await waitForSettled('layers-sheet');
  await tapAfterScroll('chart-keep-offline', 'layers-sheet');
  await tap('prompt-confirm');
  await waitForId('settings-sheet');
  await waitForIdAfterScroll(
    'chart-refresh-custom-00000000-0000-4000-8000-000000000000',
    'settings-sheet',
  );
  await waitFor('the kept chart to say it is old', hierarchy, (xml) =>
    windowStrings(xml).some((text) => /older than 14 days/.test(text)),
  );
  keepScreenshot('chart-settings.png');
  pressBack();
  // Settings opened on this section, so its list has not been scrolled and starts at the top.
  await waitForId('settings-open-appearance');
  pressBack();
  await waitFor('the way back to the map', hierarchy, (xml) => {
    if (windowStrings(xml).some((text) => /^Map layers.*kept chart is old/.test(text))) return true;
    pressBack();
    return false;
  });
  await tap('layer-quick-toggle');
  await waitForId('chart-old');
  keepScreenshot('chart-old.png');
  await tap('chart-old');
  await waitForId('chart-old', false);
  keepScreenshot('chart-refreshed.png');
}

/** One tap from the lake surface to the shore's, with its shortlist, tides and rules link. */
async function findShoreFishing() {
  await tap('map-profile-toggle');
  await tap('map-profile-fishhunt');
  await tap('quarry-toggle');
  await tap('shore-button');
  await waitForId('spots-sheet');
  await waitFor('shore tide predictions', hierarchy, (value) => {
    const labels = windowStrings(value);
    return (
      labels.some((label) => /^Low .*45 cm$/.test(label)) &&
      labels.some((label) => /^High .*80 cm$/.test(label)) &&
      labels.includes('Fishing rules')
    );
  });
  await waitForId('spot-0');
  pressBack();
  await waitForId('spots-sheet', false);
  // The surface is drawn now, so its menu no longer offers the way to it.
  await tap('quarry-toggle');
  await waitForId('potential-opacity');
  await waitForId('shore-button', false);
  keepScreenshot('fishing-menu.png');
  pressBack();
  await waitForId('potential-opacity', false);
}

/** The words in the node with this testID, or of what lies inside its bounds. */
function wordsOf(xml, id) {
  const node = visibleNode(xml, id);
  return node ? textsWithin(xml, node.bounds).join(' ') : '';
}

/**
 * The boat on the water: a plan of straight legs, the boat screen, a man-overboard mark that
 * outlives the app, and the anchor watch in its native service.
 *
 * The emulator may never deliver a position. Nothing here needs one: the anchor point is tapped
 * on the map, and a mark without a position says so, which is a promise of its own.
 */
async function sailABoat() {
  await tap('map-profile-toggle');
  await tap('map-profile-boat');
  await tap('open-menu');
  await tap('open-boat-route');
  const planner = await waitForId('route-sheet');
  const sheet = visibleNode(planner, 'route-sheet').bounds;
  const points = [
    [0.25, 0.7],
    [0.5, 0.45],
    [0.72, 0.7],
  ];
  for (const [i, [x, y]] of points.entries()) {
    shell(
      'input',
      'tap',
      String(Math.round(sheet.left + sheet.width * x)),
      String(Math.round(sheet.top * y)),
    );
    await waitFor(`boat point ${i + 1}`, hierarchy, (xml) => stopCount(xml) === i + 1, 20_000);
  }
  await waitForIdAfterScroll('boat-leg-1', 'route-scroll');
  const legs = hierarchy();
  const leg = nodeForId(legs, 'boat-leg-1') ?? '';
  if (!/to Point 3: \d{3} degrees, [\d.]+ (nautical miles|metres), /.test(leg)) {
    throw new Error(`A boat leg does not give its bearing and distance: ${leg}`);
  }
  await waitForIdAfterScroll('boat-cruise-up', 'route-scroll');
  await tap('boat-cruise-up');
  // In the plan's own line: the figure between the buttons may be under the sheet's edge.
  await waitFor('the cruising speed to rise', hierarchy, (xml) =>
    windowStrings(xml).some((text) => text.includes('6.5 kn')),
  );
  keepScreenshot('boat-plan.png');

  await tap('route-navigate');
  let xml = await waitForId('boat-panel');
  expectIds(xml, ['boat-speed', 'boat-course', 'boat-next-point', 'boat-orientation', 'boat-mob']);
  // One of three, or two of three where a position arrived and the first is behind the boat.
  if (!/of 3/.test(wordsOf(xml, 'boat-next-point'))) {
    throw new Error(`No next point on the boat screen: ${wordsOf(xml, 'boat-next-point')}`);
  }
  await waitForId('open-menu', false);
  keepScreenshot('boat-screen.png');

  await tap('boat-mob');
  await waitForId('boat-mob-panel');
  keepScreenshot('boat-overboard.png');
  // On its side the panel holds far less, and the call must not be what scrolls away.
  shell('settings', 'put', 'system', 'user_rotation', '1');
  await waitFor('landscape rotation', rotation, (value) => value === 1, 20_000);
  const wide = await waitForSettled('boat-mob-call');
  const call = visibleNode(wide, 'boat-mob-call').bounds;
  if (call.height < 80) throw new Error(`Call 120 is cut off in landscape: ${call.height} px`);
  keepScreenshot('boat-overboard-landscape.png');
  shell('settings', 'put', 'system', 'user_rotation', '0');
  await waitFor('portrait rotation', rotation, (value) => value === 0, 20_000);
  // The mark was stored the moment it was made: the app comes back to it, not to the map.
  shell('am', 'force-stop', PACKAGE);
  shell('am', 'start', '-W', '-n', `${PACKAGE}/.MainActivity`);
  await waitForId('boat-mob-panel', true, 90_000);
  pressBack();
  await delay(500);
  await waitForId('boat-mob-panel');
  await tap('boat-mob-end');
  await tap('boat-mob-end-no');
  await waitForId('boat-mob-end-yes', false);
  await tap('boat-mob-end');
  await tap('boat-mob-end-yes');
  await waitForId('boat-mob-panel', false);

  await tap('boat-anchor');
  xml = await waitForId('anchor-panel');
  const panel = visibleNode(xml, 'anchor-panel').bounds;
  shell(
    'input',
    'tap',
    String(Math.round(panel.left + panel.width / 2)),
    String(Math.round(panel.top * 0.6)),
  );
  await tapAfterScroll('anchor-radius-up', 'anchor-panel-scroll');
  await waitFor('a wider circle', hierarchy, (value) => windowStrings(value).includes('55 m'));
  keepScreenshot('boat-anchor-setup.png');
  await tap('anchor-start');
  // The panel now shows what the service itself reports back.
  await waitForId('anchor-stop');
  keepScreenshot('boat-anchor-watch.png');
  if (!/anchorwatch/i.test(shell('dumpsys', 'activity', 'services', PACKAGE))) {
    throw new Error('The anchor watch runs in no native service');
  }
  // The watch outlives the boat screen, and the idle map says it is on.
  await tap('anchor-close');
  await tap('boat-end');
  await tap('boat-end-yes');
  await waitForAppReady();
  await waitForId('anchor-chip');
  keepScreenshot('boat-anchor-chip.png');
  await tap('anchor-chip');
  await tap('anchor-stop');
  await tap('anchor-stop-yes');
  await waitForId('anchor-panel', false);
  await waitForId('anchor-chip', false);
}

async function searchInLandscape() {
  await tap('search-open');
  await waitForId('search-sheet');
  shell('settings', 'put', 'system', 'user_rotation', '1');
  await waitFor('landscape rotation', rotation, (value) => value === 1, 20_000);
  const xml = await waitForId('search-input');
  if (!nodeForId(xml, 'search-sheet') || !xml.includes(`package="${PACKAGE}"`)) {
    throw new Error('Search did not remain inside Atlas in landscape');
  }
  await tap('search-close');
}

/** The live backend's overlay catalog: it arrives a moment after the first controls. */
async function waitForLiveCatalog() {
  // Polled, not read once: `layer-quick-toggle` renders only after the live
  // overlay catalog has loaded, and the worker's warm reader (0.4 s a read)
  // reached this line before it on 2026-11-29 — the next dump had the button.
  const startupIds = ['search-open', 'map-profile-toggle', 'layer-quick-toggle', 'locate'];
  await waitFor(
    'the startup map controls, the layer catalog included',
    hierarchy,
    (value) => startupIds.every((id) => nodeForId(value, id)),
    30_000,
  );
}

/** Point the app at another server in Settings, and see it answer from there. */
async function changeServer() {
  await waitForLiveCatalog();
  await configureFixtureServer();
  // The fixture serves an empty catalog, and the Layers button exists only while there is one.
  await waitForId('layer-quick-toggle', false);
}

async function browsePois() {
  await waitForLiveCatalog();
  await verifyPoiCategoryDock();
}

/**
 * `seed` is what the app already holds (see `seedLibrary`); `run` gets the ids of it. `live`
 * leaves the app on the production backend: Points of interest needs its layer catalog and
 * places, and changing the server needs one to change from. Everything else is served by
 * `fixture-server.mjs`.
 */
export const SCENARIOS = [
  {
    name: 'links',
    about: 'geo: and address links from another app, also after Android reclaimed the process',
    run: async () => {
      await verifyGeoHandOff();
      await verifyAddressLinkAfterReclaim();
    },
  },
  {
    name: 'surfaces',
    about: 'one primary surface at a time, and Back returns to the menu',
    run: verifyOnePrimarySurface,
  },
  { name: 'search', about: 'typed search, the place card, saving a place', run: searchAndSave },
  {
    name: 'collections',
    about: 'folders, Quick access, reordering, the place editor, sorting',
    seed: { place: true },
    run: manageCollections,
  },
  {
    name: 'shortcuts',
    about: 'search shortcuts: fill, edit, move, open, remove',
    seed: { place: true, quickAccess: true },
    run: useSearchShortcuts,
  },
  {
    name: 'tracks',
    about: 'a saved track, its profile, Routes and In view',
    seed: { folder: true, track: true },
    run: browseTracks,
  },
  {
    name: 'saved-search',
    about: 'typed search over saved folders and tracks, and Follow track',
    seed: { folder: true, track: true },
    run: verifySavedCollectionSearch,
  },
  {
    name: 'road',
    about: 'road planning, map edits, saving the route, navigation hand-off',
    seed: { place: true, quickAccess: true, folder: true },
    run: planRoadRoute,
  },
  {
    name: 'transit',
    about: 'transit planning and guidance hand-off',
    seed: { place: true, quickAccess: true },
    run: ({ placeId }) => planTransitJourney(placeId),
  },
  {
    name: 'departures',
    about: 'nearby departures and a followed service',
    seed: { place: true, quickAccess: true },
    run: ({ placeId }) => followNearbyDeparture(placeId),
  },
  {
    name: 'relaunch',
    about: 'the update relaunch, and a setting written straight after it',
    seed: { place: true },
    run: relaunchThenWrite,
  },
  {
    name: 'settings-search',
    about: 'typed search in Settings, the control it leads to, and Back',
    run: findSetting,
  },
  {
    name: 'language',
    about: 'Norwegian and back to English, kept by a cold start',
    run: switchLanguage,
  },
  {
    name: 'shore',
    about: 'shore fishing shortlist and tide predictions',
    // The fixture's plain catalog is empty; this address serves the same backend with one layer.
    server: `${FIXTURE_ORIGIN}/coast`,
    seed: { camera: { lat: 59.4, lng: 10.6, zoom: 13 } },
    run: findShoreFishing,
  },
  {
    name: 'chart',
    about: 'the nautical chart’s switches, and an area of it kept and refreshed',
    server: `${FIXTURE_ORIGIN}/sea`,
    seed: { camera: { lat: 59.4, lng: 10.6, zoom: 12 } },
    run: useNauticalChart,
  },
  {
    name: 'boat',
    about: 'a boat plan, the boat screen, man overboard after a restart, the anchor watch',
    seed: { camera: { lat: 59.4, lng: 10.6, zoom: 12 } },
    run: sailABoat,
  },
  { name: 'landscape', about: 'search stays inside Atlas when rotated', run: searchInLandscape },
  { name: 'server', about: 'changing the server in Settings', live: true, run: changeServer },
  {
    name: 'poi',
    about: 'POI layer, category pills and places in view',
    live: true,
    run: browsePois,
  },
];
