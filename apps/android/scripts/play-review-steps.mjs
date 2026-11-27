// Native React Native interaction helpers. Read ../e2e/README.md before driving a device.
import { spawnSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

export const APP = 'io.gjessing.atlas';
export const SIZES = {
  'phone-small': { size: '720x1280', density: 320 },
  phone: { size: '720x1600', density: 280 },
  'phone-large': { size: '1008x2244', density: 360 },
  tablet: { size: '1600x2560', density: 320 },
};

export function nodes(xml) {
  return [...xml.matchAll(/<node\b[^>]*>/g)].map(([tag]) => {
    const attrs = Object.fromEntries(
      [...tag.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]),
    );
    const box = attrs.bounds?.match(/\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]/);
    return { ...attrs, box: box ? box.slice(1).map(Number) : null };
  });
}

export function createDevice(serial) {
  const executable =
    process.env.ADB ??
    join(process.env.ANDROID_HOME ?? join(homedir(), 'android-sdk'), 'platform-tools/adb');
  let interrupted = false;
  let startingReviewSession = process.env.ATLAS_REVIEW_READ_ONLY === '1';
  const cleanup = [];
  let closeNavigation = false;
  let reviewGps = false;
  function check() {
    if (interrupted) throw new Error('Review interrupted');
  }
  function adb(...args) {
    const result = spawnSync(executable, ['-s', serial, ...args], {
      timeout: 30_000,
      maxBuffer: 48 * 1024 * 1024,
    });
    if (result.error || result.status !== 0) {
      throw new Error(
        `adb ${args.join(' ')}: ${result.error?.message ?? result.stderr?.toString().trim() ?? result.status}`,
      );
    }
    return result.stdout;
  }
  const shell = (...args) =>
    adb('shell', ...args)
      .toString()
      .trim();
  function updateReviewLocation() {
    if (reviewGps) adb('emu', 'geo', 'fix', '10.7522', '59.9138', '25');
  }
  // Reuse the warm reader supplied by an Ally-X session; local ADB needs no server.
  let server = process.env.UIAUTOMATOR2_URL;
  let session;
  function request(method, path, body) {
    const result = spawnSync(
      'curl',
      [
        '--silent',
        '--show-error',
        '--fail',
        '--max-time',
        '30',
        '-X',
        method,
        ...(body ? ['-H', 'content-type: application/json', '--data', JSON.stringify(body)] : []),
        `${server}${path}`,
      ],
      { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
    );
    if (result.error || result.status !== 0)
      throw new Error(result.error?.message ?? result.stderr);
    return result.stdout ? JSON.parse(result.stdout) : null;
  }
  function close() {
    if (server && session) {
      try {
        request('DELETE', `/wd/hub/session/${session}`);
      } catch {
        /* wrapper also stops its server */
      }
      session = undefined;
    }
  }
  function hierarchy({ requireApp = true, checkInterrupt = true } = {}) {
    if (checkInterrupt) check();
    let xml;
    if (server) {
      try {
        if (!session) {
          session = request('POST', '/wd/hub/session', {
            capabilities: { alwaysMatch: { platformName: 'Android' } },
          }).sessionId;
          request('POST', `/wd/hub/session/${session}/appium/settings`, {
            settings: { waitForIdleTimeout: 10_000 },
          });
        }
        xml = request('GET', `/wd/hub/session/${session}/source`)
          .value.replace(/<\/(?!hierarchy>)[\w.$-]+>/g, '</node>')
          .replace(/<(?![?/]|hierarchy\b)[\w.$-]+((?:\s+[\w-]+="[^"]*")*)\s*(\/?)>/g, '<node$1$2>');
      } catch (error) {
        close();
        server = undefined;
        console.warn(`Warm UiAutomator unavailable: ${error.message}; using adb dump`);
      }
    }
    if (!xml) {
      shell('uiautomator', 'dump', '/sdcard/atlas-review-window.xml');
      xml = adb('exec-out', 'cat', '/sdcard/atlas-review-window.xml').toString();
    }
    if (requireApp && !xml.includes(`package="${APP}"`))
      throw new Error(
        'Atlas is not the visible app; inspect the failure screenshot for a system dialog or crash',
      );
    return xml;
  }
  function isVisible(node) {
    return (
      node.enabled !== 'false' &&
      node.box &&
      node.box[2] - node.box[0] > 8 &&
      node.box[3] - node.box[1] > 8
    );
  }
  function visible(xml, id) {
    return nodes(xml).find((node) => node['resource-id'] === id && isVisible(node));
  }
  async function waitFor(target, timeout = 25_000) {
    const id = typeof target === 'string' ? target : null;
    const description = id ?? `text containing “${target.text}”`;
    const deadline = Date.now() + timeout;
    let previous;
    let atlasVisible = false;
    do {
      // The emulator can drop a one-off fix while Android has no GPS listener.
      updateReviewLocation();
      const xml = hierarchy({ requireApp: false });
      atlasVisible = xml.includes(`package="${APP}"`);
      // The active window can briefly change while a sheet opens or the OS
      // hands location back to Atlas. Allow those transitions to settle.
      let node;
      if (atlasVisible) {
        node = id
          ? visible(xml, id)
          : nodes(xml).find((entry) => isVisible(entry) && entry.text?.includes(target.text));
      }
      // Reading twice prevents tapping the old position of an animating bottom sheet.
      if (node && JSON.stringify(node.box) === previous) return node;
      previous = node ? JSON.stringify(node.box) : undefined;
      await delay(350);
    } while (Date.now() < deadline);
    if (!atlasVisible)
      throw new Error(`Atlas is not the visible app while waiting for ${description}`);
    throw new Error(`Timed out waiting for ${description} to be visible and settled`);
  }
  function tapBox([left, top, right, bottom]) {
    shell(
      'input',
      'tap',
      String(Math.round((left + right) / 2)),
      String(Math.round((top + bottom) / 2)),
    );
  }
  async function tap(id) {
    tapBox((await waitFor(id)).box);
  }
  function swipeUp([left, top, right, bottom]) {
    const x = String(Math.round((left + right) / 2));
    shell(
      'input',
      'swipe',
      x,
      String(Math.round(top + (bottom - top) * 0.78)),
      x,
      String(Math.round(top + (bottom - top) * 0.2)),
      '400',
    );
  }
  async function scrollTo(id, container) {
    for (let i = 0; i < 9; i++) {
      const xml = hierarchy();
      if (visible(xml, id)) return tap(id);
      const node = visible(xml, container);
      if (!node) {
        await delay(500);
        continue;
      }
      // Keep the swipe clear of a sheet's handle and sticky footer.
      swipeUp(node.box);
      await delay(400);
    }
    throw new Error(`Cannot reach ${id} inside ${container}`);
  }
  /** Swipe the quick menu's rows (its ScrollView has no ID) until `find` answers. */
  async function scrollQuickMenu(find, limit = 14) {
    for (let i = 0; i < limit; i++) {
      const xml = hierarchy();
      const found = find(xml);
      if (found) return found;
      const rows = nodes(xml).filter(
        (node) =>
          node['resource-id']?.startsWith('layer-quick-') &&
          !['layer-quick-toggle', 'layer-quick-backdrop', 'layer-quick-close'].includes(
            node['resource-id'],
          ) &&
          !node['resource-id'].startsWith('layer-quick-search') &&
          isVisible(node),
      );
      if (!rows.length) return null;
      swipeUp([
        rows[0].box[0],
        Math.min(...rows.map((r) => r.box[1])),
        rows[0].box[2],
        Math.max(...rows.map((r) => r.box[3])),
      ]);
      await delay(400);
    }
    return null;
  }
  // Since v0.278.0 a layer's row lives behind its category: look under Active
  // first, then open each category in turn and come back.
  async function quickLayer(id) {
    const activeId = `layer-quick-active-${id}`;
    const availableId = `layer-quick-${id}`;
    await waitFor('layer-quick-search');
    const groups = new Set();
    await scrollQuickMenu((xml) => {
      for (const node of nodes(xml)) {
        if (node['resource-id']?.startsWith('layer-quick-group-') && isVisible(node)) {
          groups.add(node['resource-id']);
        }
      }
      if (visible(xml, activeId)) return true;
      return visible(xml, 'layer-quick-basemap') ? 'end' : null;
    });
    if (visible(hierarchy(), activeId)) return { id: activeId, on: true };
    for (const group of groups) {
      // Reopen the menu so its list starts from the top again: the swipes
      // only ever move down.
      await tap('layer-quick-close');
      await tap('layer-quick-toggle');
      await waitFor('layer-quick-search');
      await scrollQuickMenu((xml) => visible(xml, group));
      await tap(group);
      await waitFor('layer-quick-back');
      if (await scrollQuickMenu((xml) => visible(xml, availableId))) {
        return { id: availableId, on: false };
      }
    }
    throw new Error(`Cannot find ${id} in the layer quick switcher`);
  }
  async function pickFirst({ pickFirst: prefix, excludePrefix, preferred }) {
    const xml = hierarchy();
    const row =
      (preferred && visible(xml, preferred)) ??
      nodes(xml).find(
        (node) =>
          node['resource-id']?.startsWith(prefix) &&
          (!excludePrefix || !node['resource-id'].startsWith(excludePrefix)) &&
          isVisible(node),
      );
    if (!row) throw new Error(`No visible library row with ID starting ${prefix}`);
    await tap(row['resource-id']);
  }
  async function pickerNode(match, description) {
    const deadline = Date.now() + 16_000;
    do {
      const node = nodes(hierarchy({ requireApp: false })).find(
        (entry) => entry.package?.endsWith('.documentsui') && isVisible(entry) && match(entry),
      );
      if (node) return node;
      await delay(400);
    } while (Date.now() < deadline);
    throw new Error(`Android file picker did not show ${description}`);
  }
  async function seedLibrary(file, name) {
    await launch();
    await tap('open-menu');
    await tap('open-settings');
    await tap('settings-sheet-handle');
    await scrollTo('settings-open-account', 'settings-sheet');
    await waitFor('settings-back');
    const deadline = Date.now() + 12_000;
    let signedOut = false;
    do {
      const xml = hierarchy();
      if (visible(xml, 'sync-now')) break;
      signedOut = Boolean(visible(xml, 'account-signin'));
      if (!signedOut) await delay(500);
    } while (!signedOut && Date.now() < deadline);
    if (!signedOut) return 'Using the existing library';

    adb('push', file, `/sdcard/Download/${name}`);
    await launch();
    await tap('open-menu');
    await tap('open-favorites');
    await tap('favorites-sheet-handle');
    await tap('collections-more');
    await tap('favorites-import');
    await tap('tracks-import');
    const roots = await pickerNode((n) => n['content-desc'] === 'Show roots', 'the locations menu');
    tapBox(roots.box);
    const downloads = await pickerNode((n) => n.text === 'Downloads', 'Downloads');
    tapBox(downloads.box);
    const backup = await pickerNode((n) => n.text === name, name);
    tapBox(backup.box);
    await delay(1200);
    await waitFor('tracks-import');
    await tap('collections-more');
    await tap('favorites-import');
    await tap('collections-view-activities');
    await waitFor('track-review-river-activity');
    return 'Sample backup imported into the signed-out review session';
  }
  async function openMapLink(view, pin) {
    const link = `atlas://review/#map=${view}${pin ? `&pin=${view.split('/').slice(1).join('/')}` : ''}`;
    shell('am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-p', APP, '-d', `'${link}'`);
    if (pin) return waitFor('destination-sheet');
    await delay(1100);
  }
  async function finishScreen() {
    reviewGps = false;
    const actions = cleanup.splice(0).reverse();
    const finishNavigation = closeNavigation;
    closeNavigation = false;
    if (!actions.length && !finishNavigation) return;
    // Start with unoccluded controls even if the screenshot failed in a sheet.
    const wasInterrupted = interrupted;
    interrupted = false;
    try {
      if (finishNavigation) {
        const xml = hierarchy({ requireApp: false });
        const control = ['stop-nav', 'preview-cancel'].find((id) => visible(xml, id));
        if (control) await tap(control);
      }
      if (actions.length) {
        await launch();
        for (const action of actions) await action();
      }
    } finally {
      interrupted ||= wasInterrupted;
    }
  }
  async function launch() {
    check();
    shell('am', 'force-stop', APP);
    shell('am', 'start', '-W', '-n', `${APP}/.MainActivity`);
    const deadline = Date.now() + 60_000;
    let dismissedDraft = false;
    while (Date.now() < deadline) {
      const xml = hierarchy({ requireApp: false });
      if (xml.includes('resource-id="android:id/aerr_wait"')) {
        const close = visible(xml, 'android:id/aerr_close');
        const systemUi = nodes(xml).some((node) => node.text?.startsWith('System UI isn'));
        if (startingReviewSession && close && systemUi) {
          startingReviewSession = false;
          console.warn('Restarting System UI after a cold-boot stall in the review session');
          tapBox(close.box);
          await delay(3000);
          shell('am', 'start', '-W', '-n', `${APP}/.MainActivity`);
          continue;
        }
        throw new Error('Android showed an app or system not responding dialog');
      }
      // Atlas restores unfinished plans across cold launches. Close the draft through
      // its normal UI so the next recipe can reach the idle map controls.
      if (!dismissedDraft && visible(xml, 'route-close')) {
        await tap('route-close');
        dismissedDraft = true;
      } else if (visible(xml, 'open-menu')) {
        await waitFor('open-menu');
        startingReviewSession = false;
        // The native map may load after React has drawn its controls.
        await delay(2000);
        return;
      }
      await delay(500);
    }
    throw new Error('Timed out waiting for the idle map after closing a restored planner');
  }
  async function runStep(step) {
    check();
    if (step.tap) return tap(step.tap);
    if (step.wait) return waitFor(step.wait);
    if (step.waitText) return waitFor({ text: step.waitText });
    if (step.scrollTo) return scrollTo(step.scrollTo, step.within);
    if (step.pickFirst) return pickFirst(step);
    if (step.openPoint) return openMapLink(step.openPoint, true);
    if (step.setView) return openMapLink(step.setView, false);
    if (step.profile) {
      const current = (await waitFor('map-profile-toggle'))['content-desc'];
      await tap('map-profile-toggle');
      const first = await waitFor(`map-profile-${step.profile}`);
      if (`Map profile: ${first['content-desc']}` !== current) {
        const previous = nodes(hierarchy()).find(
          (node) =>
            node['resource-id']?.startsWith('map-profile-') &&
            `Map profile: ${node['content-desc']}` === current &&
            isVisible(node),
        );
        if (!previous) throw new Error(`Cannot restore ${current} after the review capture`);
        cleanup.push(async () => {
          await tap('map-profile-toggle');
          await tap(previous['resource-id']);
        });
      }
      return tap(`map-profile-${step.profile}`);
    }
    if (step.enableLayer) {
      await tap('layer-quick-toggle');
      const layer = await quickLayer(step.enableLayer);
      if (!layer.on) {
        cleanup.push(async () => {
          await tap('layer-quick-toggle');
          const current = await quickLayer(step.enableLayer);
          if (current.on) await tap(current.id);
          await tap('layer-quick-toggle');
        });
        await tap(layer.id);
      }
      await tap('layer-quick-toggle');
      if (step.showActive) {
        await tap('layer-quick-toggle');
        await waitFor(`layer-quick-active-${step.enableLayer}`);
      }
      return;
    }
    if (step.gps) {
      reviewGps = true;
      updateReviewLocation();
      return;
    }
    if (step.stopNavigationAfter) {
      closeNavigation = true;
      return;
    }
    if (step.addRouteStart) {
      const {
        box: [left, top, right],
      } = await waitFor('route-sheet');
      const stopRows = (xml) =>
        nodes(xml).filter((node) => node['resource-id']?.startsWith('route-wp-edit-'));
      let xml = hierarchy();
      const deadline = Date.now() + 12_000;
      while (xml.includes('Getting location') && Date.now() < deadline) {
        await delay(500);
        xml = hierarchy();
      }
      const stops = stopRows(xml);
      if (stops.length < 2)
        shell(
          'input',
          'tap',
          String(Math.round(left + (right - left) * 0.25)),
          String(Math.round(top * 0.45)),
        );
      return;
    }
    if (step.mapPoint) {
      const {
        box: [left, top, right],
      } = await waitFor('open-menu');
      const x = String(Math.round((left + right) / 2 + 100));
      const y = String(Math.round(top * 0.35));
      shell('input', 'swipe', x, y, x, y, '900');
      return waitFor('destination-sheet');
    }
    throw new Error(`Unknown review step: ${JSON.stringify(step)}`);
  }
  async function stableScreenshot() {
    let png = adb('exec-out', 'screencap', '-p');
    let matches = 0;
    for (let attempt = 0; attempt < 12; attempt++) {
      check();
      updateReviewLocation();
      await delay(700);
      const next = adb('exec-out', 'screencap', '-p');
      matches = next.equals(png) ? matches + 1 : 0;
      png = next;
      if (matches === 2) return { png, settled: true };
    }
    return { png, settled: false };
  }
  function snapshot() {
    const setting = (key) => shell('settings', 'get', 'system', key);
    return {
      size: shell('wm', 'size').match(/Override size: (\S+)/)?.[1] ?? 'reset',
      density: shell('wm', 'density').match(/Override density: (\S+)/)?.[1] ?? 'reset',
      accelerometer_rotation: setting('accelerometer_rotation'),
      user_rotation: setting('user_rotation'),
    };
  }
  function configure(profile, landscape) {
    shell('wm', 'size', profile.size);
    shell('wm', 'density', String(profile.density));
    shell('settings', 'put', 'system', 'accelerometer_rotation', '0');
    shell('settings', 'put', 'system', 'user_rotation', landscape ? '1' : '0');
  }
  function restore(original) {
    const errors = [];
    const attempt = (fn) => {
      try {
        fn();
      } catch (error) {
        errors.push(error.message);
      }
    };
    attempt(() => shell('am', 'force-stop', APP));
    for (const key of ['size', 'density']) attempt(() => shell('wm', key, original[key]));
    for (const key of ['accelerometer_rotation', 'user_rotation']) {
      attempt(() =>
        original[key] === 'null'
          ? shell('settings', 'delete', 'system', key)
          : shell('settings', 'put', 'system', key, original[key]),
      );
    }
    return errors;
  }
  return {
    adb,
    shell,
    hierarchy,
    launch,
    runStep,
    seedLibrary,
    finishScreen,
    stableScreenshot,
    snapshot,
    configure,
    restore,
    close,
    interrupt: () => {
      interrupted = true;
    },
    check,
  };
}
