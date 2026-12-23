/**
 * The emulator as the regression sees it: adb, window reads, gestures and waits, and the state a
 * scenario starts from. Nothing here knows what is being tested; that is `scenarios.mjs`.
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';

const sdkRoot = process.env.ANDROID_HOME ?? join(homedir(), 'android-sdk');
export const ARTIFACTS_ROOT = resolve(import.meta.dirname, 'artifacts');
/** Where screenshots and failure files go now: the running scenario's own folder. */
let artifactsDir = ARTIFACTS_ROOT;

export const PACKAGE = 'io.gjessing.atlas';

export const EXPECTED_AVD = 'atlas_test';

export const adb = process.env.ADB ?? join(sdkRoot, 'platform-tools', 'adb');

export function command(args, options = {}) {
  const encoding = Object.hasOwn(options, 'encoding') ? options.encoding : 'utf8';
  const result = spawnSync(adb, args, {
    encoding,
    timeout: options.timeout ?? 30_000,
    maxBuffer: options.maxBuffer ?? 32 * 1024 * 1024,
    stdio: options.stdio ?? 'pipe',
  });
  if (result.error || result.status !== 0) {
    const stderr = typeof result.stderr === 'string' ? result.stderr.trim() : result.stderr;
    const detail = result.error?.message ?? stderr ?? `exit ${result.status}`;
    throw new Error(`adb ${args.join(' ')} failed: ${detail}`);
  }
  return typeof result.stdout === 'string' ? result.stdout.trim() : result.stdout;
}

export function shell(...args) {
  return command(['shell', ...args]);
}

export const delay = (ms) => new Promise((done) => setTimeout(done, ms));

export async function waitFor(label, read, accept, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  let value;
  while (Date.now() < deadline) {
    // Awaited, so the same helper can poll the fixture server as well as the
    // device: a sync read is unaffected.
    value = await read();
    if (accept(value)) return value;
    await delay(750);
  }
  // A window is kept whole in the artifacts; here, the controls it holds say more than its XML.
  const seen =
    typeof value === 'string' && value.includes('<hierarchy')
      ? `on screen: ${nodeIds(value)
          .filter((id) => !id.includes(':id/'))
          .join(', ')}`
      : `last value was ${JSON.stringify(value)}`;
  throw new Error(`Timed out waiting for ${label}; ${seen}`);
}

/**
 * The warm UiAutomator server, when the session started one (the Ally-X worker's
 * `--uiautomator2`): it holds one UiAutomation connection for the whole run, so a read costs
 * ~0.3 s. `uiautomator dump` starts a fresh app_process JVM per read (~2.8 s), and every wait
 * polls a read, so this sets the pace of the whole run.
 */
const uiautomator2 = { url: process.env.UIAUTOMATOR2_URL || null, session: null };

/** Per reader, how many window reads the run made and their total time — printed at the end. */
export const windowReads = new Map();

function uiautomator2Request(method, path, body) {
  const args = ['--silent', '--show-error', '--fail', '--max-time', '30', '-X', method];
  if (body) args.push('-H', 'content-type: application/json', '--data', JSON.stringify(body));
  const result = spawnSync('curl', [...args, `${uiautomator2.url}${path}`], {
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    throw new Error(
      `uiautomator2 ${method} ${path}: ${result.error?.message ?? result.stderr.trim()}`,
    );
  }
  return JSON.parse(result.stdout);
}

// The attributes `uiautomator dump` writes. Everything below parses that shape with regexes,
// so the server's extras (`text-entry-key`, `window-id`, …) are dropped rather than risk a
// pattern matching inside one.
const DUMP_ATTRIBUTES = new Set(
  'index text resource-id class package content-desc checkable checked clickable enabled focusable focused scrollable long-clickable password selected bounds drawing-order hint'.split(
    ' ',
  ),
);

/** The server's page source in `uiautomator dump`'s shape: `<node>` tags, its attributes. */
function dumpShaped(source) {
  return source
    .replace(/<hierarchy\b[^>]*?\brotation="(\d+)"[^>]*>/, '<hierarchy rotation="$1">')
    .replace(/<\/(?!hierarchy>)[\w.$-]+>/g, '</node>')
    .replace(
      /<(?![?/]|hierarchy\b)[\w.$-]+((?:\s+[\w-]+="[^"]*")*)\s*(\/?)>/g,
      (_, attributes, close) => {
        const kept = [...attributes.matchAll(/([\w-]+)="[^"]*"/g)]
          .filter((match) => DUMP_ATTRIBUTES.has(match[1]))
          .map((match) => ` ${match[0]}`)
          .join('');
        return `<node${kept}${close}>`;
      },
    );
}

function readWindowFromServer() {
  if (!uiautomator2.session) {
    uiautomator2.session = uiautomator2Request('POST', '/wd/hub/session', {
      capabilities: { alwaysMatch: { platformName: 'Android' } },
    }).sessionId;
    // Wait for a quiet UI before each read, as `uiautomator dump` does (it waits for 1 s of
    // quiet, capped at 10 s). The scenarios rely on that: many read once right after a tap and
    // expect the result already rendered. With no idle wait, the first worker run failed on a
    // POI pill read 0 ms after its tap, though the failure artifact showed it selected.
    uiautomator2Request('POST', `/wd/hub/session/${uiautomator2.session}/appium/settings`, {
      settings: { waitForIdleTimeout: 10_000 },
    });
  }
  return dumpShaped(
    uiautomator2Request('GET', `/wd/hub/session/${uiautomator2.session}/source`).value,
  );
}

export function readWindow() {
  const started = Date.now();
  const reader = uiautomator2.url ? 'uiautomator2 server' : 'uiautomator dump';
  try {
    return readWindowOnce();
  } finally {
    const reads = windowReads.get(reader) ?? { count: 0, ms: 0 };
    windowReads.set(reader, { count: reads.count + 1, ms: reads.ms + Date.now() - started });
  }
}

function readWindowOnce() {
  if (uiautomator2.url) {
    try {
      return readWindowFromServer();
    } catch (error) {
      // A dead server has released UiAutomation, so dump works again from here on.
      console.log(
        `Android regression: ${error.message}; reading windows with uiautomator dump from now on`,
      );
      uiautomator2.url = null;
    }
  }
  shell('uiautomator', 'dump', '/sdcard/atlas-regression-window.xml');
  return command(['exec-out', 'cat', '/sdcard/atlas-regression-window.xml']);
}

function nodeForText(xml, text) {
  return xml.match(new RegExp(`<node[^>]*text="${escapeRegex(text)}"[^>]*/?>`))?.[0] ?? null;
}

/**
 * The window the scenario is asking about — with Play Services' interruptions
 * taken off it first.
 *
 * Play Services asks for "Location Accuracy" consent the first time something
 * wants a fine fix. That dialog belongs to com.google.android.gms and covers
 * the app, so every wait after it reads the wrong window and times out on a
 * screen Atlas had rendered correctly underneath — which is exactly how it
 * presents: a route that is drawn and progressing, reported as a missing
 * sheet. It cannot be pre-answered from our side (`pm clear` reaches only our
 * own package, and the `network_location_opt_in` secure setting does not gate
 * it on this image), so it is answered where it appears.
 *
 * Always **"Turn on"**, never "No thanks". This dialog is not about our
 * permissions — those are granted directly in setup — it is Play Services'
 * `checkLocationSettings` resolution, and declining it leaves the device
 * settings unsatisfied for the fix Atlas asks for. The app then correctly
 * reports "Location request failed due to unsatisfied device settings" and
 * navigation never starts, so dismissing this politely fails the run just as
 * surely as ignoring it.
 */
export function hierarchy() {
  const xml = readWindow();
  if (xml.includes('package="com.google.android.gms"') && !xml.includes(`package="${PACKAGE}"`)) {
    for (const label of ['Turn on', 'TURN ON', 'Yes', 'OK']) {
      const bounds = boundsForNode(nodeForText(xml, label));
      if (!bounds) continue;
      console.log(`Android regression: answering a Play Services dialog ("${label}")`);
      tapBounds(bounds);
      return readWindow();
    }
  }
  // "Process system isn't responding". The software-rendered AVD surfaces a
  // system_server ANR whenever the host is busy, and it covers whatever Atlas
  // had rendered underneath — so every wait after it reads the wrong window and
  // times out on a screen that was correct. Answered here rather than only
  // during startup, because host load does not confine itself to the first
  // minute of a run. Always **Wait**: closing it kills the shell the rest of the
  // scenario needs, turning host contention into a false app regression.
  const wait = boundsForNode(nodeForId(xml, 'android:id/aerr_wait'));
  if (wait) {
    console.log('Android regression: waiting out a system ANR dialog');
    tapBounds(wait);
    return readWindow();
  }
  return xml;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function nodeForId(xml, id) {
  return xml.match(new RegExp(`<node[^>]*resource-id="${escapeRegex(id)}"[^>]*/?>`))?.[0] ?? null;
}

/**
 * Every node whose resource-id starts with `prefix`, each with its descendants:
 * the XML from its opening tag to the matching `</node>`. Containment by
 * hierarchy, where `textsWithin` is containment by screen rectangle.
 */
export function subtreesForIdPrefix(xml, prefix) {
  const open = new RegExp(`<node[^>]*resource-id="${escapeRegex(prefix)}[^"]*"[^>]*?(/?)>`, 'g');
  const trees = [];
  for (const match of xml.matchAll(open)) {
    if (match[1] === '/') {
      trees.push(match[0]);
      continue;
    }
    const tag = /<node\b[^>]*?(\/?)>|<\/node>/g;
    tag.lastIndex = match.index + match[0].length;
    let depth = 1;
    let end = xml.length;
    for (let next = tag.exec(xml); next; next = tag.exec(xml)) {
      if (next[0] === '</node>') depth -= 1;
      else if (next[1] !== '/') depth += 1;
      if (depth === 0) {
        end = next.index + next[0].length;
        break;
      }
    }
    trees.push(xml.slice(match.index, end));
  }
  return trees;
}

export function nodeIds(xml) {
  return [...xml.matchAll(/resource-id="([^"]+)"/g)].map((match) => match[1]);
}

export function boundsForNode(node) {
  const match = node?.match(/bounds="\[(\d+),(\d+)]\[(\d+),(\d+)]"/);
  if (!match) return null;
  const [, left, top, right, bottom] = match.map(Number);
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

/** Every node fully inside `bounds`, so an assertion can scope itself to one list. */
export function textsWithin(xml, bounds) {
  return [...xml.matchAll(/<node[^>]*\/?>/g)]
    .map((match) => match[0])
    .filter((node) => {
      const box = boundsForNode(node);
      return (
        box &&
        box.left >= bounds.left &&
        box.right <= bounds.right &&
        box.top >= bounds.top &&
        box.bottom <= bounds.bottom
      );
    })
    .map((node) => node.match(/text="([^"]*)"/)?.[1] ?? '')
    .filter(Boolean);
}

export function visibleNode(xml, id) {
  const node = nodeForId(xml, id);
  const bounds = boundsForNode(node);
  // React Native still exposes a node whose layout is almost entirely clipped
  // at a ScrollView edge (for example five pixels above the navigation bar).
  // That is present, but not a usable touch target.
  return node && bounds && bounds.width > 8 && bounds.height > 8 ? { node, bounds } : null;
}

export async function waitForId(id, present = true, timeoutMs) {
  return waitFor(
    `${id} to be ${present ? 'visible' : 'absent'}`,
    hierarchy,
    (xml) => Boolean(visibleNode(xml, id)) === present,
    timeoutMs,
  );
}

export async function waitForAppReady(timeoutMs = 90_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const xml = hierarchy();
    if (visibleNode(xml, 'open-menu')) return xml;
    // The software-rendered test AVD can surface a transient SystemUI ANR when
    // the host is busy compiling. Waiting is the safe OS action; closing it
    // would kill the shell Atlas needs and turn host contention into a false
    // app regression.
    const wait = visibleNode(xml, 'android:id/aerr_wait');
    if (wait) {
      tapBounds(wait.bounds);
      await delay(1_000);
      continue;
    }
    await delay(750);
  }
  throw new Error('Timed out waiting for Atlas to become ready');
}

export function tapBounds(bounds) {
  shell(
    'input',
    'tap',
    String(Math.round((bounds.left + bounds.right) / 2)),
    String(Math.round((bounds.top + bounds.bottom) / 2)),
  );
}

export function tapId(xml, id) {
  const found = visibleNode(xml, id);
  if (!found) throw new Error(`Cannot tap missing or off-screen node ${id}`);
  tapBounds(found.bounds);
}

export async function tap(id, timeoutMs = 45_000) {
  const xml = await waitForId(id, true, timeoutMs);
  tapId(xml, id);
}

export function swipeWithin(bounds, direction) {
  const x = Math.round((bounds.left + bounds.right) / 2);
  const high = Math.round(bounds.top + bounds.height * 0.28);
  const low = Math.round(bounds.top + bounds.height * 0.76);
  shell(
    'input',
    'swipe',
    String(x),
    String(direction === 'up' ? low : high),
    String(x),
    String(direction === 'up' ? high : low),
    '350',
  );
}

/**
 * The scroller to swipe, waiting for it when this read missed it: a menu tapped
 * just before (a row's long-press Edit) can still own the window for a read
 * after it closes, and the warm UiAutomator server reads fast enough to see it.
 */
async function scrollerIn(xml, scrollerId) {
  return (
    visibleNode(xml, scrollerId) ??
    visibleNode(await waitForId(scrollerId, true, 10_000), scrollerId)
  );
}

export async function tapAfterScroll(id, scrollerId, direction = 'up') {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const xml = hierarchy();
    const target = visibleNode(xml, id);
    if (target) {
      tapBounds(target.bounds);
      return;
    }
    const scroller = await scrollerIn(xml, scrollerId);
    swipeWithin(scroller.bounds, direction);
    await delay(400);
  }
  throw new Error(`Could not bring ${id} into view inside ${scrollerId}`);
}

/**
 * Wait for a node that lives *below* the sheet's clipped edge, scrolling to look
 * for it between polls.
 *
 * `waitForId` alone cannot see one: React Native does not lay out a
 * ScrollView's off-screen children, so "not in the visible tree" and "not
 * rendered yet" are the same observation from UiAutomator — which is why the
 * route-landed signal used to be a control near the top of the sheet. Since
 * v0.174.0 the result and its toolbar sit below the stops, where the answer
 * belongs, so proving the road result arrived means scrolling to it.
 */
export async function waitForIdAfterScroll(id, scrollerId, direction = 'up', timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let last = '';
  while (Date.now() < deadline) {
    last = hierarchy();
    if (visibleNode(last, id)) return last;
    const scroller = visibleNode(last, scrollerId);
    if (scroller) swipeWithin(scroller.bounds, direction);
    await delay(500);
  }
  throw new Error(
    `Timed out waiting for ${id} to scroll into view inside ${scrollerId}; saw ${nodeIds(last).join(', ')}`,
  );
}

export async function focusAfterScroll(id, scrollerId, direction = 'up') {
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const xml = hierarchy();
    const node = nodeForId(xml, id);
    const bounds = boundsForNode(node);
    if (node && bounds && bounds.width > 0 && bounds.height > 0) {
      tapBounds(bounds);
      return;
    }
    const scroller = await scrollerIn(xml, scrollerId);
    swipeWithin(scroller.bounds, direction);
    await delay(400);
  }
  throw new Error(`Could not focus ${id} inside ${scrollerId}`);
}

export function expectIds(xml, ids) {
  const missing = ids.filter((id) => !nodeForId(xml, id));
  if (missing.length > 0) throw new Error(`Missing UI controls: ${missing.join(', ')}`);
}

export function rotation() {
  return Number(hierarchy().match(/<hierarchy rotation="(\d+)"/)?.[1] ?? -1);
}

export function keyboardShown() {
  const state = shell('dumpsys', 'input_method');
  return /mInputShown=true/.test(state) || /mImeWindowVis=0x[13]/.test(state);
}

export async function dismissKeyboard() {
  if (!keyboardShown()) return;
  shell('input', 'keyevent', 'KEYCODE_BACK');
  await waitFor('software keyboard to close', keyboardShown, (shown) => !shown, 10_000);
}

export async function replaceText(id, text, expectedText = text) {
  // React-controlled TextInputs can lose the first part of one fast `adb input
  // text` event while JS is reconciling it. Key characters individually so the
  // value observed by the app is the value the scenario asked for.
  const holds = (next) => {
    const value = nodeForId(next, id)?.match(/text="([^"]*)"/)?.[1] ?? '';
    return value.toLocaleLowerCase().includes(expectedText.toLocaleLowerCase());
  };
  const type = async () => {
    for (const character of text) {
      if (character === ' ') shell('input', 'keyevent', 'KEYCODE_SPACE');
      else shell('input', 'text', character);
      await delay(80);
    }
  };
  // The soft keyboard can keep what was typed as *composing* text: it stands in
  // the IME's suggestion strip while the field the app reads is still empty, so
  // closing it is part of each attempt. Dismissing an IME may also drop the
  // input connection altogether on a loaded emulator, so every retry
  // re-establishes focus when needed instead of assuming it survived.
  // An auto-focused field can be clipped by the keyboard and a sticky sheet
  // footer while still retaining focus; typing into it needs no second tap.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const xml = await waitFor(
      `${id} to be visible or focused`,
      hierarchy,
      (next) => Boolean(visibleNode(next, id)) || /focused="true"/.test(nodeForId(next, id) ?? ''),
      10_000,
    );
    if (!/focused="true"/.test(nodeForId(xml, id) ?? '')) tapId(xml, id);
    await waitFor(
      `${id} to take focus`,
      hierarchy,
      (next) => /focused="true"/.test(nodeForId(next, id) ?? ''),
      10_000,
    );
    const current = nodeForId(hierarchy(), id)?.match(/text="([^"]*)"/)?.[1] ?? '';
    if (current.length > 0) {
      shell('input', 'keyevent', 'KEYCODE_MOVE_END');
      shell(
        'input',
        'keyevent',
        ...Array.from({ length: [...current].length }, () => 'KEYCODE_DEL'),
      );
    }
    await delay(300);
    await type();
    if (holds(hierarchy())) return;
    await dismissKeyboard();
    if (holds(hierarchy())) return;
  }
  await waitFor(`${id} to contain ${expectedText}`, hierarchy, holds);
}

/**
 * Wait for a node to hold still across two reads, and return that read. A
 * sheet animates after its handle is tapped, and a tap read before it settles
 * lands where its target *was*: on whatever slid under that spot (a folder
 * row, which opens), or on nothing. A fresh runtime's sheet travels all the
 * way from peek, long enough for the warm UiAutomator server to read
 * mid-flight (2026-11-01).
 */
export async function waitForSettled(id) {
  let last = null;
  return waitFor(`${id} to settle`, hierarchy, (xml) => {
    const bounds = JSON.stringify(visibleNode(xml, id)?.bounds ?? null);
    const settled = bounds !== 'null' && bounds === last;
    last = bounds;
    return settled;
  });
}

/** Hold a row until its long-press fires: Collections keeps row actions there. */
export async function longPress(id) {
  const xml = await waitForId(id);
  const { bounds } = visibleNode(xml, id);
  const x = String(Math.round((bounds.left + bounds.right) / 2));
  const y = String(Math.round((bounds.top + bounds.bottom) / 2));
  shell('input', 'swipe', x, y, x, y, '900');
}

export const pressBack = () => shell('input', 'keyevent', 'KEYCODE_BACK');

/** Save a screenshot on a passing run, for layouts a window dump cannot judge. */
export function keepScreenshot(name) {
  try {
    mkdirSync(artifactsDir, { recursive: true });
    writeFileSync(
      join(artifactsDir, name),
      command(['exec-out', 'screencap', '-p'], { encoding: null }),
    );
  } catch {
    // A missing picture is not a failed regression.
  }
}

export function isChecked(node) {
  return Boolean(node?.includes('checked="true"') || node?.includes('selected="true"'));
}

/** Every string a window paints or announces, unescaped — see {@link xmlAttr}. */
export function windowStrings(xml) {
  return [...xml.matchAll(/(?:text|content-desc)="([^"]*)"/g)].map((match) =>
    match[1]
      .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
      .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
      .replace(/&quot;/g, '"')
      .replace(/&gt;/g, '>')
      .replace(/&lt;/g, '<')
      .replace(/&amp;/g, '&'),
  );
}

/** What says an app or system crash in logcat, among everything else a failure leaves there. */
const CRASH_LINE = /FATAL EXCEPTION|Fatal signal|libc\+\+abi|ANR in|ReactNativeJS: .*Error/;

/**
 * Write the failure's evidence into the scenario's folder. Returns the crash lines logcat holds
 * since the scenario began, so the summary can say "the app died" rather than "a node is missing".
 */
export function saveArtifacts(error, since) {
  mkdirSync(artifactsDir, { recursive: true });
  const save = (file, read) => {
    try {
      const content = read();
      writeFileSync(join(artifactsDir, file), content);
      return content;
    } catch (artifactError) {
      writeFileSync(join(artifactsDir, `${file}.error`), String(artifactError));
      return '';
    }
  };
  // First, before anything that takes time: the screen is what the error is about.
  save('failure.png', () => command(['exec-out', 'screencap', '-p'], { encoding: null }));
  save('window.xml', readWindow);
  const logcat = save('logcat.txt', () =>
    command(['logcat', '-d', ...(since ? ['-T', since] : ['-t', '1200'])]),
  );
  save('activity.txt', () => shell('dumpsys', 'activity', 'activities'));
  save('package.txt', () => shell('dumpsys', 'package', PACKAGE));
  const crashes = logcat.split('\n').filter((line) => CRASH_LINE.test(line));
  writeFileSync(
    join(artifactsDir, 'failure.txt'),
    [error.stack ?? String(error), ...crashes].join('\n') + '\n',
  );
  return crashes;
}

/** Check that this is the test AVD, then the settings every scenario shares. Once per run. */
export async function prepareDevice() {
  command(['wait-for-device'], { timeout: 120_000 });
  await waitFor(
    'Android boot completion',
    () => shell('getprop', 'sys.boot_completed'),
    (value) => value === '1',
    120_000,
  );
  // Everything below clears and overwrites app data, so never on another device.
  const avd = shell('getprop', 'ro.boot.qemu.avd_name');
  if (avd !== EXPECTED_AVD) {
    throw new Error(
      `Refusing to test ${avd || 'an unidentified device'}; expected ${EXPECTED_AVD}`,
    );
  }
  if (!shell('pm', 'list', 'packages', PACKAGE).includes(`package:${PACKAGE}`)) {
    throw new Error(`${PACKAGE} is not installed on ${EXPECTED_AVD}`);
  }
  shell('settings', 'put', 'system', 'accelerometer_rotation', '0');
  // Keep the same 411×914 dp phone viewport with one third as many pixels for
  // SwiftShader to draw. This AVD has no GPU; the original 1080×2400 frame
  // competes with the app and IME on the same four host cores.
  shell('wm', 'size', '720x1600');
  shell('wm', 'density', '280');
  for (const scale of [
    'window_animation_scale',
    'transition_animation_scale',
    'animator_duration_scale',
  ]) {
    shell('settings', 'put', 'global', scale, '0');
  }
  // High accuracy (gps + network). This is what Play Services' location-settings
  // check wants; satisfying it up front usually keeps its consent dialog off the
  // screen entirely, and `hierarchy()` answers the dialog if it appears anyway.
  shell('settings', 'put', 'secure', 'location_mode', '3');
}

/**
 * Put a prepared database where the app opens its own, as the app's own file.
 *
 * Through `su`, which this AVD's image has: the release APK is not debuggable, so `run-as` is
 * refused, and `adb root` would restart adbd and take the warm UiAutomator server with it. Owner
 * and SELinux label are copied from the app's data folder, which `pm clear` has just emptied.
 */
function installDatabase(file) {
  const staged = '/data/local/tmp/atlas-regression.db';
  const home = `/data/data/${PACKAGE}`;
  const target = `${home}/files/SQLite`;
  command(['push', file, staged]);
  shell(
    `su 0 sh -c 'set -e; mkdir -p ${target}; cp ${staged} ${target}/atlas.db; ` +
      `chown -R $(stat -c %u:%g ${home}) ${home}/files; ` +
      `chcon -R $(stat -c %C ${home}) ${home}/files; ` +
      `chmod 700 ${target}; chmod 600 ${target}/atlas.db'`,
  );
}

/**
 * Give a scenario its own fresh app: no data but `database`, permissions granted, portrait, the
 * emulator at `position`, artifacts in its own folder. Returns the device time it began.
 */
export async function startScenario({ name, database, position }) {
  artifactsDir = join(ARTIFACTS_ROOT, name);
  const since = shell("date '+%m-%d %H:%M:%S.000'");
  shell('settings', 'put', 'system', 'user_rotation', '0');
  shell('input', 'keyevent', 'KEYCODE_WAKEUP');
  shell('wm', 'dismiss-keyguard');
  shell('pm', 'clear', PACKAGE);
  for (const permission of [
    'android.permission.ACCESS_COARSE_LOCATION',
    'android.permission.ACCESS_FINE_LOCATION',
    'android.permission.ACCESS_BACKGROUND_LOCATION',
    'android.permission.POST_NOTIFICATIONS',
  ]) {
    const grant = spawnSync(adb, ['shell', 'pm', 'grant', PACKAGE, permission], {
      encoding: 'utf8',
      timeout: 10_000,
    });
    if (grant.status !== 0 && !grant.stderr.includes('not a changeable permission type')) {
      throw new Error(`Could not grant ${permission}: ${grant.stderr.trim()}`);
    }
  }
  installDatabase(database);
  command(['emu', 'geo', 'fix', String(position.lng), String(position.lat)]);
  await launchApp();
  return since;
}

export async function launchApp() {
  shell('am', 'start', '-W', '-n', `${PACKAGE}/.MainActivity`);
  await waitForAppReady();
}

/** A process restart: what the app shows afterwards, it had written to its file. */
export async function restartApp() {
  shell('am', 'force-stop', PACKAGE);
  await launchApp();
}
