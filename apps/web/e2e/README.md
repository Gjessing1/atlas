# Web e2e suite

The dev host has no browser libraries, so the tests run through the official
Playwright container (version must match `@playwright/test` in
`apps/web/package.json`). The server is production-shaped: `e2e/serve.sh`
builds everything, serves the web bundle from the backend same-origin, and
uses in-memory auth/sync stores (`DATABASE_URL=memory`) — no Postgres needed.

```sh
# 1. Start the server on the host (or let the container's webServer config do it):
sh apps/web/e2e/serve.sh &          # port 3199, wait for /api/health

# 2. Run the suite in the container (host networking reaches the server):
docker run --rm --network host \
  -v "$PWD":/work -w /work/apps/web \
  -u "$(id -u):$(id -g)" -e HOME=/tmp \
  mcr.microsoft.com/playwright:v1.61.1-noble \
  npx playwright test
```

Constraints (see `playwright.config.ts`): OPFS user storage is single-tab, so
the suite runs with one worker, never in parallel, and persistence tests must
close the first page before opening a second one in the **same** context
(OPFS is per-context in Playwright).

## Running it, and what it does not catch

The suite is **not part of `npm run gate`**, so a UI change can pass the gate and still break it.
The gate does run component tests (`apps/web/src/**/*.test.tsx`, `npm test -w @atlas/web`): the place
editor, the folder picker, search and what Escape closes. They run in jsdom, which does no layout.
Whether something is drawn, on top or reachable is for this suite or a screenshot.
Run the specs a change touches before releasing, e.g.
`npx playwright test e2e/core.spec.ts e2e/nav.spec.ts` (55 tests across seven specs took 4.3 min).
Stop the server afterwards — by its PID from `ss -ltnp 'sport = :3199'` — because
`infrastructure/packs/publish-update.sh` refuses to start while port 3199 is taken.

`a11y.spec.ts` (v0.298.0) opens the main phone screens and fails on any axe violation or any control
under 44 px, then checks the keyboard paths. A new screen worth keeping accessible is one line in
its `SCREENS` table. Three shards of the suite at once is too much for four cores of software
WebGL: tests run out their 60 s on a correct app. Rerun a timeout alone before believing it.

**Restart the server after rebuilding the web app.** It keeps serving the bundle it started with, so
a rebuild alone tests the old code and says nothing about it (2026-12-22: a full run lost). Compare
`curl -s 127.0.0.1:3199/ | grep -o 'index-[^"]*js'` with `apps/web/dist/index.html` before a run.

**Look at who holds the port before starting the server** (`ss -ltnp 'sport = :3199'`). A server left
over from an earlier session answers `/api/health` while yours dies with `EADDRINUSE` in its log, and
the specs then pass or fail on the old one (2026-12-23). `E2E_PORT=3198` for both the server and the
container avoids it.

**The test server probes the real upstreams.** One that is down badges Settings, which renames its
button and opens it on System. `quietStatus(page)` (a `beforeEach` in `core` and `panels`) removes
the alerts; use it in any spec that opens Settings.

Locator traps (v0.222.0):

- **The search field and the planner's stop fields are `combobox`, their matches `option`**
  (v0.298.0; they were `searchbox` and `button`). The layer and library filters are still
  `searchbox`.
- **MapLibre credits a source only after it has been drawn, and on the next change after that.** The
  suite has no tile archive, so a test that needs the credits must add a credited source and then
  change something once the map has rendered.

- **The place editor has pages** (v0.303.0): tags, icon and folder open from their rows, and Address
  and Notes are buttons until clicked. Use `addTags(editor, 'a, b')` from `helpers.ts`; there is no
  `Tags` field or `Folder` combobox. Escape leaves a page first, then the dialog.

- **Layer rows are `role="switch"`**, not buttons: `getByRole('switch', { name: 'Lake depth' })`.
  Since v0.278.0 the quick switcher opens on Active layers plus one **button per category**
  (`getByRole('button', { name: /^Terrain/ })` — its name gains `, N on`); a layer's switch exists
  only inside its open category, under Active, or in search results. The search field is always
  there (`searchbox` named `Search layers`), and a non-empty query replaces the Active list.
- **The place card's icon buttons are named by `aria-label`, not by their visible text.** Two
  chips read "Photos" and "Wikipedia"; their names are "Photos nearby" and "Nearby places". Every
  action above the divider (Directions, Departures, Save, Edit, Share, Add stop, Remove pin) is
  icon-only since v0.301.0, so `toContainText('Remove pin')` on the card finds nothing.
- **There is no Route button.** Open the planner the way a user does, with a right-click on the
  map and Directions on the card: `openRoutePlannerAt(page, lat, lng)` in `helpers.ts`. The
  container has no geolocation, so Directions leaves a one-stop destination and asks for the
  start; the next map click is inserted before that destination.
- **The place card's title is no longer its only `strong`.** `Opening hours`, `Location information`
  and `Explore nearby` are headings in the same card (v0.233.0), so `card.locator('strong')` is a
  strict-mode violation. Use `.place-card-titles > strong`.
- **`Location information` starts open for anything that is not a queried POI, except at phone width (≤ 640 px).** A dropped pin, a
  search hit or a saved place leads with its map facts (`placeLeadsWithMapFacts`), so clicking that
  row _hides_ Elevation and Daylight instead of revealing them. Only a business POI starts folded.
- **Today's opening hours depend on the day the suite runs.** The POI fixture opens `Mo-Sa
08:00-22:00`, so a Sunday run reads `Today Closed` and `● Closed · Opens tomorrow 08:00`. Assert
  the week inside the expanded section, or the status line as a pattern — never a literal time as
  today's.
- **Current speed lives in `.nav-speed-cluster`** (with the limit sign), not in `.nav-widget`.
- **A style-name assertion cannot see a switch between two styles that differ only in `name`.**
  MapLibre's style diff has no operation for `name`, so `setStyle` of an otherwise identical style
  is a no-op and `getStyle().name` keeps the old value. On the one-layer fixture styles Explore and
  Drive are exactly that (v0.227.0's 3D test); assert what the switch changes instead
  (`style.terrain`, the control's label).

- **Activity profiles are a dropdown since 2026-10-06 (`df662f4`), not a radio row.** Their
  `radio` rows exist only while the switcher is open, so `getByRole('radio', { name: 'Hike' })`
  on a closed map waits out the 60 s timeout. Use `pickProfile(page, 'Hike & Run')` from `helpers.ts`.
  Eight `core.spec.ts` tests sat broken this way until v0.261.0 because nobody ran that spec.
- **Settings has a search field** (v0.317.0), a `searchbox` named `Search settings`. While it holds a query
  its hits replace the page: no tab is selected and no section is drawn. A control a hit can lead to
  carries `data-setting="<id>"`.
- **A control in view does not mean the panel around it stayed put.** v0.317.0's first build scrolled the
  whole Settings panel with `scrollIntoView`: the control was in view and the search field was not. A test
  of a jump inside a panel also checks something that must not move.
- **Settings covers the bottom-right control column** (it always has: both are anchored right).
  A test that needs the profile or layer switcher with a drawer open must use Collections, on the
  left — a click through Settings fails with "settings-panel subtree intercepts pointer events".
- **Give `setInputFiles` a path, not a buffer, when the file is large.** A buffer travels as base64 and
  is decoded inside the page: 24 MB blocked it for 2.5 s before the app saw the file, which read as
  an import that freezes (`imports.spec.ts`, v0.301.0).
- **`waitForMap` timing out in a spec that freezes the clock can be the app, not the wait.** Until
  v0.316.0 the whole page crashed when the layer list arrived before the map style, and `shore`, `stands`
  and `lakes` failed only as a 60 s wait. Listen for `pageerror`, and look for a page without buttons,
  before you lengthen a timeout.
- **`route.fetch: Test ended` from `quietStatus` is the test finishing first**, with a status request
  still in flight. It passes when repeated; so does a menu position that is off by a fraction of a pixel.
- **Import `App` before `index.css` in `start.tsx`.** The other way round MapLibre's own styles win, and
  its credits cover the search field.
- **A `goto` that changes only the hash does not reload**, so a `pin=` in it drops nothing on a page
  that is already open (`a11y.spec.ts` opens the map before each screen). Right-click the map
  instead, or put the pin in the first `goto`. Departures are mocked by `transitFixture.ts`.
- **A collapsed track row's actions live in its ⋯ menu** (`More actions for <name>` → the
  `<name> actions` group), not as buttons on the row.

Known flake: `core.spec.ts` "a freshly launched batch is drawn as a purple train" clicks a
satellite dot that keeps orbiting between the projection and the click; it failed once mid-suite
and passed alone on 2026-10-31.

Known flake: `core.spec.ts` "day and night shades the map" reads the shade bands once, right after
the sun marker appears, and found none on 2026-12-22 with another browser running beside it. It
passed alone.

Known flake: `core.spec.ts` "Curiosities draws public toilets" found no card text on 2026-12-24 with a
second container running specs beside it. It passed four times out of four alone, on both builds.

**Never reload on a timer after changing a setting.** The map is usable before the database has
opened, and until v0.301.1 a setting changed in that window was dropped, which read here as a flake
("direction-arrow source", dark mode). It is now saved once the database opens, so a test calls
`trackSettingWrites(page)` before `goto` and `settingWritten(page, key)` before the reload.

`weather.spec.ts` can miss its minimum animation sample count under host load. On 2026-11-29,
both the candidate and deployed v0.278.0 recorded only 38 samples in nine seconds while radar
advanced through four time steps and minimum coverage stayed above 0.88. Compare the logged
`samples`, `frames` and `min` with the deployed build before investigating playback.

`imports.spec.ts` "a large recording imports without freezing the page" can miss its 10 s wait for
the profile when the host is loaded. On 2026-12-23 it failed twice at a load above 20 and passed at 7;
timed side by side, the old and new builds both opened it in 2-5 s.

**Before blaming a change for a failure, run the same test against both builds, alternating, on the same
host.** Two runs of each at different loads pointed at the wrong culprit that day.

`--output` must be a folder _inside_ the mounted one (`--output=/out/results`). Playwright deletes it
at startup and cannot remove a mount point: `EACCES: permission denied, rmdir '/out'`, no test run.

To compare two builds pixel by pixel, open both in one spec, send the new one's `/api`, `/assets` and
`/tiles` to `:3100` with `page.route`, and make the map canvas transparent with `opacity: 0`.
`visibility: hidden` also takes its clicks away, so no card opens and two empty maps compare as equal:
assert that the surface is visible before the screenshot. Differences that remain are usually loading
states ("Opening your data…").

`stands.spec.ts` fixes the browser date to check the August rut phase. Give the mocked forecast
the same timestamp. A fixture timestamp from the host clock can make the forecast unavailable
to the page even when the route fulfilled correctly.

`E2E_PORT=3100` runs a spec against the deployed build, a quick baseline for "did my change do
this?".

The profile switcher is not rendered during guidance, so a test cannot read the trip's profile
from it. To prove the switch happened, reload mid-trip: the resume card comes up with the switcher
showing the trip's profile (`an interrupted drive still knows which profile to return to`).

## Performance measurement (`perf.spec.ts`)

`perf.spec.ts` logs the ARCHITECTURE.md performance numbers (map startup,
FPS during an animated pan+zoom). It has no assertions — under the default
SwiftShader software rendering the numbers are meaningless. For real numbers
pass the host iGPU through:

```sh
docker run --rm --network host \
  --device /dev/dri \
  --group-add "$(getent group render | cut -d: -f3)" \
  --group-add "$(getent group video | cut -d: -f3)" \
  -v "$PWD":/work -w /work/apps/web \
  -u "$(id -u):$(id -g)" -e HOME=/tmp \
  mcr.microsoft.com/playwright:v1.61.1-noble \
  npx playwright test e2e/perf.spec.ts
```

Verified 2026-07-17 (Alder Lake-N iGPU, production build, live Photon +
Valhalla): map startup (nav → first map idle) 1.81–1.87 s, animated
rendering 59–60 FPS, search via `/api/search` 58–80 ms, `/api/route`
27 ms (urban) – 262 ms (Oslo→Bergen), page load event ~120 ms.

Planner geometry trap (2026-10-30): after Undo reframes a route, its first marker can sit beneath
the elevation panel. A timed-out marker click whose call log says the profile SVG intercepts
pointer events is an occluded map target. Close the profile before choosing that point, as a
user must; do not force-click through the panel or change route logic for the test.

## Screenshot review tour (responsive web)

`apps/web/scripts/play-review*.mjs` mirrors the Android review runner, tour, interaction helpers
and report adapter. Both use `scripts/screenshot-review-report.mjs` for the artifact format.
It captures a **running Atlas web app**; it does not start or stop a server. The default origin
is the local deployed backend, `http://127.0.0.1:3100`; `--url` chooses another Atlas origin and
checks `/api/health` before running. To review local source, start the production-shaped server
above on a free port, e.g. `E2E_PORT=3198 sh apps/web/e2e/serve.sh`, and use `--url` for that port.
Never kill an unrelated process using the default test port.

Run in the same matching Playwright container as the suite, with a writable artifact mount:

```sh
node apps/web/scripts/play-review.mjs --list   # no browser needed

docker run --rm --network host \
  -v "$PWD":/work -v /tmp:/reviews -w /work \
  -u "$(id -u):$(id -g)" -e HOME=/tmp \
  mcr.microsoft.com/playwright:v1.61.1-noble \
  node apps/web/scripts/play-review.mjs --tour --size phone,tablet,desktop \
  --out /reviews/atlas-web-review
```

Use a new/empty output folder each time. `--only Collections,Settings` selects tour areas;
`--screen Map/place` selects one recipe. `--size all` includes `phone-small` 360×640,
`phone` 390×844, `tablet` 800×1280 and `desktop` 1440×1000, all CSS pixels at DPR 1.
The default size is desktop. `--landscape` swaps portrait viewport dimensions. This is responsive
Chromium, not a real mobile browser/keyboard. Every recipe gets a fresh browser context with
one page, no account, light theme, en-GB locale and Europe/Oslo timezone. The populated
Collections recipes import a synthetic Atlas backup into that context. Navigation uses a
fixed browser location in Oslo and asks the live backend for routes. The tour never reads a
personal browser profile. Live backend data can vary over time.

Outputs: PNGs by area, offline `index.html` with search/size filters, `manifest.json` with recipes,
viewports, dimensions, SHA-256, capture times, deployed commit, browser version, browser errors
and map readiness, plus `REVIEW.md` with context, limits and review prompts. Fonts and initial
map readiness are awaited with bounded timeouts, then screenshots wait for three identical
frames (caret hidden and finite CSS animations finished). A changing/unfinished screen is
flagged as unsettled, not quietly treated as a complete render. No screenshot proves all APIs
finished or an operation works.

`--compare <previous web review>` labels each capture `changed`, `new`, `unchanged` or
`unavailable` against the screen with the same id, size and orientation there, by the PNG SHA-256
both manifests record (byte-identical PNGs; no image library). The gallery opens with unchanged
screens hidden (a checkbox shows them), and `REVIEW.md` lists the changes. An Android baseline or
the output folder itself is refused before the browser starts. Live tiles and services change
pixels between runs, so expect map screens to read as changed more often than chrome.
`node --test scripts/screenshot-review-report.test.mjs` covers it.

`apps/web/scripts/review-tour.sh --out <new folder> [--compare <previous review>]` wraps the
container command above (phone, tablet and desktop against `:3100`) and mounts both folders at
their host paths. Exit 0 = clean, 1 = finished with failed screens, 2 = setup failed.
<https://reviews.gjessing.io> (`~/projects/tooling/uiux-reviews`) runs it from the browser, with
**Review changes** comparing against the last successful run there.

Failures return nonzero and preserve a partial report, `<screen>.failed.png` where possible and
`failure.txt`; inspect those before retrying. SIGINT/SIGTERM stop at the next boundary, close
the browser and retain the report. The tour covers pin details and sharing, search, empty and
populated Places, Routes and Activities, a folder and saved pin, Explore results and their
place card, planner and navigation, the layer quick switcher and catalog, representative map
overlays, the activity profile switcher and Settings.

Review locator trap (2026-11-13): the search input is `type="search"`, whose implicit role is
`combobox`, not `textbox`. Use its accessible label (`Search places`) in review steps.

The Layers switcher opens beside its button on desktop and above the controls on phone-sized
portrait viewports. The menu scrolls below the title and **Search layers** field. Filtered recipes
fill that field, then clear it before checking the Active list, which a query replaces with results.

**A map test that times out on a busy host may only be slow to draw** (`lakes.spec.ts`, 2026-12-23).
The container has no GPU, so every full-screen layer costs CPU time per frame: Fish & Hunt with the
live catalog took 487 ms a frame against 121 ms in Explore, at a host load of 15 on 4 cores. The symptoms
move around (a click that never lands, a text that never changes), and the deployed build fails the
same way. Filter `**/api/layers` down to the layer under test and use a smaller window before looking
for an app fault.
