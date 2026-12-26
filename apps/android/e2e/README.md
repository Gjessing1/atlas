# Android e2e: the device regression and the test emulator

`run-regression.sh` installs a release-candidate APK on the `atlas_test` AVD, starts the fixture
backend on port 3199 (`fixture-server.mjs`) and runs every scenario against the app
(`regression.mjs`; [Scenarios](#scenarios)). The ordinary OTA and APK publish scripts run it first. Native
releases use `publish-native.sh`, which tests one signed APK once, then publishes the APK and its
OTA baseline together. A failed regression publishes neither artifact:

```sh
infrastructure/packs/publish-update.sh           # OTA: builds the candidate APK, then tests it
infrastructure/packs/publish-native.sh apps/android/android/app/build/outputs/apk/release/app-release.apk 34 0.239.0
# Reuse an APK already built from this exact source (saves ~10 min per retry):
ATLAS_ANDROID_REGRESSION_APK=$PWD/apps/android/android/app/build/outputs/apk/release/app-release.apk \
  infrastructure/packs/publish-update.sh
# Optionally offload the CPU-heavy candidate build to Ally-X; it is signed here:
scripts/build-apk-ally-x.sh
ATLAS_ANDROID_BACKEND=ally-x \
  ATLAS_ANDROID_REGRESSION_APK=$PWD/apps/android/android/app/build/outputs/apk/release/app-release-x86_64.apk \
  infrastructure/packs/publish-update.sh
```

**`run-regression.sh` takes the APK as `--apk <path>`; it ignores `ATLAS_ANDROID_REGRESSION_APK`**,
which only the publish scripts read. Without `--apk` it builds locally, and its prebuild first wipes
`apps/android/android/`, the worker-built APK included (2026-12-23). Keep a copy outside that folder.

Budget ~12 min for a full regression on the Ally-X worker (2026-12-23: 9.6 min of scenarios, the rest
boot and install), plus ~10 min when it has to build the APK itself. A full pass takes ~1.5 min more
than the single sequence it replaced, because each scenario starts the app afresh. A failure costs far
less: `--only tracks,saved-search,collections` took under 5 min with boot. This host's AVD took ~13 min
for the old sequence and has not been measured since. The native script requires a clean committed worktree and
the same commit deployed at `/api/health`; it checks the APK's package and version before
starting the device. **When a run fails and you change only the files in this folder, reuse the APK**: the app has
not changed, so rebuilding it buys nothing. On 2026-09-17 three retries that each fixed only the
script rebuilt an identical APK, 10 min apiece.

**A full pass counts once more, for a day.** After a run in which every scenario passed, `device-pass.mjs`
records the APK's SHA-256 and the committed source. A publish script given that same APK from that same source
then skips the run and says so; so a regression can run while CI builds. A partial or failed run, uncommitted
files, `ATLAS_ANDROID_STRICT_SEARCH_IME=0` or any change since means the regression runs as always.

## Scenarios

The regression is a list of independent scenarios (`run-regression.sh --list`). Each starts from a
cleared app holding only the records it asks for, runs to its own verdict, and leaves its files in
`artifacts/<scenario>/`. One failure therefore hides nothing: the run goes on and ends with a table
of every scenario, the first line of each error, and any crash line logcat holds from that scenario.

```sh
apps/android/e2e/run-regression.sh --apk <apk>                      # all of them, as a publish does
apps/android/e2e/run-regression.sh --apk <apk> --only road,transit  # look into a failure
```

- **A publish needs every scenario to pass in one run.** `--only` is an argument, not an environment
  variable, so a publish script cannot be made to accept a partial run.
- **Only a scenario that never got its app started stops the run.** The rest are then `not run`: an
  app or device that does not start would fail each of them the same way, 90 s at a time.
- **The files:** `scenarios.mjs` (what is checked), `seed.mjs` (the data), `device.mjs` (adb, window
  reads, gestures, a scenario's fresh start), `select.mjs` (`--only`), `regression.mjs` (the run and
  its report). `seed.test.mjs` is in the gate.
- **Data comes from the seed, not from tapping it in.** `seedLibrary` writes a database through
  `@atlas/storage` itself, and `installDatabase` puts it in the cleared app before its first start,
  with `su 0`: a release APK refuses `run-as`, and `adb root` restarts adbd, which kills the warm
  UiAutomator server. The seed has the schema of this worktree, so test an older APK from its own
  commit.
- **Type only where typing is what is tested** (`search`, `saved-search`, the folder name in
  `collections`, the address in `server`). See _Text input can drop even after the retries_.
- **An APK that is already released updates itself mid-run.** Reused after its OTA was published, it
  downloads that OTA ("Update ready" on the map), and a scenario's restart then runs the published
  bundle, not the APK's. A candidate is newer than what is published, so a release run never does
  this. It matters only when the harness is tested against an old APK (2026-12-23).
- **`chart` needs its own address** (`/sea`) on the fixture, as `shore` does (`/coast`). Its first chart copy is
  dated 23 days back, the refreshed one today; the archive is 477 bytes of stripes, z6–12 over the Oslofjord.
- **`poi` and `server` are the two that start on the live backend.** The rest use the fixture.

## Where the emulator runs: the Ally-X worker, then this host

`run-regression.sh` (and so every publish script) first offers the run to the **Ally-X worker**.
That is a Windows 11 handheld on the LAN with 8 cores, WHPX and a real GPU, shared by every
project on this host through `~/projects/tooling/sysadmin/ally-x-worker` (its README covers setup,
design and troubleshooting). Only the emulator runs there. `regression.mjs` and the fixture
server stay here and drive it through SSH forwards. Adb, `adb emu` and `10.0.2.2:3199` behave
as with a local AVD, so the scenario code does not know which backend it got.

| `ATLAS_ANDROID_BACKEND` | behaviour                                                                    |
| ----------------------- | ---------------------------------------------------------------------------- |
| `auto` (default)        | the worker if it is healthy; otherwise this host's `atlas_test`, said loudly |
| `ally-x`                | the worker or fail — for comparing backends, or when this host is busy       |
| `local`                 | this host only, never touching the worker                                    |

- **A fallback happens only before anything ran on the worker.** The worker is unreachable, is
  unhealthy (on battery, < 6 GB RAM, CPU > 40 % because someone is gaming on it, toolchain
  missing), is busy with another project's session, or fails to boot. Its client exits 75 then,
  and only then does the run move here. Once `regression.mjs` has started on the worker, a red
  run is a red run. Every run ends with `Android regression backend: <ally-x|local> — passed/failed after N s`.
- **On the worker this host's state doesn't matter.** CI, swap and load checks guard the
  _local_ AVD only, so a regression can run on the worker while CI builds here.
- **The local AVD needs a quiet host, and the script never waits for one.** Before a local
  run, it refuses at once if Forgejo CI is running or the 1-minute load is above 3
  (`ATLAS_ANDROID_MAX_LOCAL_LOAD`), naming the busiest processes, e.g. a video encode or the
  candidate's own Gradle build. Then the swap check below runs. The worker either takes the
  run or it doesn't. A busy fallback is a refusal, not a 10-minute wait (removed 2026-10-06), so
  a `local` run straight after the APK build usually refuses. Rerun it with
  `ATLAS_ANDROID_REGRESSION_APK` once `uptime` has fallen.
- **Results:** a worker run also writes `artifacts/ally-x/`: `logcat.txt` for the whole session,
  `emulator.log`, and `session.txt` with boot, install, command and total seconds. These are
  written on success too. The usual failure artifacts (`failure.png`, `window.xml`, …) are
  written by `regression.mjs` as before.
- **On the worker, window reads go through a warm UiAutomator server.** `run-regression.sh`
  asks for `--uiautomator2`, and `readWindow()` then fetches the hierarchy from it over HTTP
  instead of running `uiautomator dump` (worker README: "Warm UiAutomator server"). The run
  ends by printing `N window reads by <reader>, … s each`, so compare that line across runs.
  `dumpShaped()` rewrites the server's XML into dump's `<node>` shape with dump's attributes, so
  every regex in the scenarios works unchanged. Each read still waits for a quiet UI first, as
  dump does, because the scenarios read once right after a tap and expect the result already
  rendered. The first worker run had no idle wait (`waitForIdleTimeout` 0) and failed on a
  correct app. If the server fails to start or dies, the run logs it and continues with
  `uiautomator dump`. The local AVD always uses dump.
- **The server leaves out nodes clipped entirely below a scroll edge, and dump does not.** Dump
  lists them with inverted bounds (`[54,1595][666,1537]`), which is why `visibleNode()` exists.
  `planTransitJourney` used to wait for `transit-trip-0` under the half sheet's edge without
  scrolling, and passed only on that quirk. A step that proves something below the fold must
  scroll to it (`waitForIdAfterScroll`). Never use a bare `waitForId`/`nodeForId` there.
- **The worker's AVD renders with the Radeon iGPU**, not SwiftShader. A symbol-layer screenshot
  from it can therefore differ from one taken here; see the next sections for this host's AVD.

## The emulator fails for reasons that are not the app

The AVD is software-rendered (`swiftshader_indirect`) on a host that also runs CI, Forgejo and
other services. Most red runs are the host, not Atlas. **Read the failure before re-running, and
never re-run blind more than once.**

### A busy host fails the first text field

The AVD's `system_server` stops answering while the host is loaded, and the regression then taps
**Wait** on "Process system isn't responding" over and over (`waiting out a system ANR dialog` in
the log). Taps and key events are lost meanwhile. The first victim is usually
`configureFixtureServer`: `Timed out waiting for server-origin to take focus`.

- **Don't start a regression while CI is running on this host.** A push to `main` starts a
  Forgejo job container (`docker ps | grep FORGEJO-ACTIONS-TASK`). Wait until it is gone. On
  2026-09-16 a regression started during CI's image build ANR'd nine times and failed, with a
  1-minute load average of 9–12.
- Check `uptime` first. Below ~3 has been reliable; a 15-minute average still near 8 has not.
- **The publish scripts heat the host themselves.** Building the candidate APK runs two Gradle
  JVMs and a parallel `clang++` over the native modules — load ~16 on this 4-core host
  (2026-09-17) — and the regression starts the moment it finishes. For a retry, build once, wait
  for `uptime` to fall, then run with `ATLAS_ANDROID_REGRESSION_APK`.

- **A cold boot straight after the APK build can fail the install itself.** With no
  `default_boot` snapshot the AVD cold-boots, and on 2026-09-19 (1-minute load 10.5 from the
  Gradle build) `adb install` died with `Failure calling service package: Broken pipe (32)` —
  `sys.boot_completed` had already read 1. `run-regression.sh` now waits for `pm path android`
  and retries the install; if it still fails, the APK is fine — rerun with
  `ATLAS_ANDROID_REGRESSION_APK` once the load falls.

### A full host swap wedges the AVD even with an idle CPU

On 2026-09-25 three runs of one APK failed identically at the very first text field
(`layer-quick-search to take focus`, in the POI step before the fixture), the third on a host at
load 0.5. Driven by hand, the AVD answered "Process system isn't responding" in a loop — `am_anr`
for SystemUI's KeyguardService at boot, then `Input dispatching timed out … Waited 5011ms for
FocusEvent` — so no field could take focus in any app. The host's swap was 100 % full (4095/4095 MB)
with ~2 GB available beside the 3 GB guest (qemu RSS 4.2 GB). The same step had passed the night
before on the same code.

- **Check `free -m` as well as `uptime` before a run.** A quiet CPU is not a quiet host: with swap
  full, the guest stalls in ways the load average does not show.
- **The harness checks host state before boot.** It refuses to overlap Forgejo CI and, when at
  least 1 GB of swap is used, clears it only if no Android device is running and available RAM
  exceeds the used swap by 2 GB. This host's `sudo` needs a password, so it uses the locally
  cached `alpine:3` image in a short-lived privileged Docker container as a fallback. It does
  not pull an image during a release. If the image is absent or RAM is insufficient, it stops
  before the emulator starts and says what to fix.
- **A phone on wireless debugging reconnects by itself, mid-run.** On 2026-11-29 an S24 that had
  been `adb disconnect`ed came back over mDNS ~20 min into a local run. Every unpinned adb call
  then failed with `more than one device/emulator` (the run died at a window read in
  `createFolderAndReadPlace`, a correct app), and the cleanup's `emu kill` failed the same way, so
  the script hung waiting on the emulator. `run-regression.sh` now finds the `atlas_test`
  emulator's serial and exports `ANDROID_SERIAL` before boot completes, so other devices can stay
  connected. The swap guard counts emulators only, since a phone holds no host RAM.
- **"An Android device is running" can be another project's emulator.** On 2026-10-30 a
  `glance_s24u` AVD left up for 21 h (`adb devices` → `emulator-5554`) blocked the swap clear with
  3.7 GB of swap used and 19 GB free. Ask before stopping it (`adb -s emulator-5554 emu kill`);
  the next run cleared swap itself and passed.
- **It is a host flake, not the app — but not one load predicts.** That day six runs of the same
  code: four failed this way (one at a 1-minute load of 0.5), two passed (at 2.5 and 1.8), both with
  a reused APK on a host that had cooled after its own Gradle build. Don't change the app over it;
  rerun with `ATLAS_ANDROID_REGRESSION_APK` once the build's heat has gone, and read `failure.png`
  each time — the Layers menu with an unfocused `Search layers` box is this shape.
- **Its second shape: the keyboard never closes after a search pick.** On 2026-09-28 (swap
  4095/4095 MB), three runs of one v0.238.0 APK, the last two reused at 1-minute loads of
  1.7, failed identically at `search result selection to hide the keyboard`. The destination sheet
  was open, the IME still showed over a blank map, and logcat had no ANR, no JS error and no IME
  timeout. The same step had passed about two hours earlier for v0.237.0, and the only app change
  between them was one line in `useStandBoard`. Three reruns do not clear this; free the swap
  first (a root `swapoff -a && swapon -a` once enough RAM is free), or wait for a quieter host.
  **Correction (2026-11-23, v0.268.0):** this was an app race that load only made likelier. A
  real phone showed the same stuck IME, sometimes with the picked pin missing: `SearchBar`
  unmounted its input in the same frame as `blur()`, and the native blur then found no view.
  The pick now waits for `keyboardDidHide` (400 ms cap) before the sheet closes, and the
  regression requires the dismissal by default. If this step fails again, suspect the app first.
- **The guest has 4 GB since 2026-09-29** (`start-emulator.sh`, `ATLAS_EMULATOR_MEMORY_MB`), up from
  3 GB after that failure. qemu's RSS runs about 1.2 GB above the guest size, so a run wants ~5 GB
  of host RAM available _after_ the swap has been freed — `swapoff` pulls every swapped page back
  into RAM first, and needs `available` in `free -m` to exceed swap `used` before it can finish.
  A 3 GB retry on 2026-09-29 produced repeated system ANRs before the first search control, so
  reducing guest RAM is not a useful response to host swap pressure. The harness now cold-boots
  without loading or saving snapshots and renders at 720×1600/280 dpi: the same 411×914 dp phone
  viewport with fewer SwiftShader pixels.

### Text input can drop even after the retries

`replaceText` types one key at a time and retries four times, re-focusing the field on each pass
(see `2c65eb8`). Under residual load (1-minute load 3–7 just after CI finished) all four passes
still arrived empty: `Timed out waiting for search-input to contain saved`. Logcat had **no ANR
and no JavaScript error**, and the field in `failure.png` still showed its placeholder, so the
keys never reached the IME. The same APK passed that step ten minutes later on a quieter host.
Since 2026-09-29 it deletes only the characters actually in a field before typing; injecting 100
Delete events into every empty field was needless load on `system_server`. The release baseline
reaches the POI categories by scrolling. Set `ATLAS_ANDROID_CHECK_LAYER_SEARCH=1` when changing
the Layers search interaction to also exercise its keyboard open/close. A destination card that
opened correctly must also have lost its IME — a stuck keyboard after a search pick fails the
run (since v0.268.0; see the correction above). `ATLAS_ANDROID_STRICT_SEARCH_IME=0` restores the
old log-and-recover-with-Back behaviour, for diagnosing a host only.

If a text step fails, look at `artifacts/logcat.txt` (`ReactNativeJS`, `FATAL`, `ANR in`) and
`artifacts/failure.png` before touching the app. A placeholder in the field plus a clean logcat
means the host dropped the input.

It has a second shape: **the field shows the text and the app never saw it.** On 2026-09-17
`route-stop-search` read `destination` in the dump, yet no result row and no status line rendered
(the next control sat directly under the box), with a clean logcat — the IME held the text without
delivering `onChangeText`. The same day dropped keys on three different fields
(`search-input`, `commute-search-to`, `route-stop-search`) across four runs, on hosts with a
1-minute load of 2–3.

So **don't add typing to a scenario that can avoid it.** Reach state through the seed, or by a tap
where one exists (a map tap adds a planner stop; a saved place's row or Quick access tile opens its card) and keep typing for the steps
that are _about_ search. Every typed step is another chance to lose the run.

### Location: the AVD rarely delivers a fix

`emu geo fix` sets a position and the permissions are granted, but `getCurrentPositionAsync`
usually times out here (8 s) and last-known is empty after `pm clear`. Anything that plans _from
my location_ then lacks its start: Directions on a place card opens the planner holding only the
destination and explicitly asks for a start. The next searched or map-tapped stop is inserted
before that destination. Also:

- **A saved place's row or Quick access tile opens its card, not the planner** — tap
  `destination-navigate` next. There is no Go button since v0.259.0.
- **Collections row actions are a long-press** (`longPress(id)` in `regression.mjs`: an
  `input swipe` in place for 900 ms), and holding a row drags it only after Reorder — outside
  Reorder the same hold opens the row's menu instead.
- **Wait out the lookup before acting on the plan**, or a late fix and your own edit race: the fix
  only ever fills a one-stop plan, so adding the second stop yourself retires it.
  `openRouteFromSavedPlace` does both, adding the stop with a map tap above the sheet. The fixture
  routes and plans transit between any two points, so where the tap lands does not matter.
- **Count `route-wp-edit-*` rows to read the plan's state — never the stop box.** The AVD does
  sometimes deliver a fix, and then the plan already has both ends; adding a stop anyway makes it a
  3-point query, and Valhalla offers alternates for 2-point queries only
  (`packages/routing/src/valhalla.ts`), so the navigation preview comes up with `route-choice-0`
  alone and `expectIds` fails on `route-choice-1` — 20 minutes in, nowhere near the tap that caused
  it. The box used to vanish for a complete plan and stood in for this check; since v0.223.0 it
  stays visible so a third stop is one tap away, which made that guard silently dead.

### The rest of the traps

- **`setsid` does not wait.** `setsid ./build-apk.sh; echo done` prints `done` at once while
  Gradle keeps running. Prebuild has already deleted the previous APK by then, so it looks as if
  the build produced nothing. Wrap the whole thing and wait for a marker line:
  `setsid bash -c './build-apk.sh; echo "exit=$?"' > log 2>&1 &`.
- **Long jobs need `setsid` anyway.** Under memory pressure (a Gradle build holds ~2 GB) the
  agent harness kills its background tasks, but a `setsid` process survives. Watch it with a
  cheap polling loop, not a blocking one.
- **`TypeError: fetch failed` from a fixture read is a stale keep-alive socket, not a dead
  server.** `regression.mjs` drives adb through synchronous child processes, so its event loop
  can stay blocked past the fixture server's 5 s keep-alive timeout; the next `fetch` then reuses
  a socket the server already closed (`UND_ERR_SOCKET other side closed`). v0.243.0's stop-widget
  step failed this way twice, identically. `fixture-server.log` held only its startup line and the
  port stayed up throughout, so it looked like an OOM kill and was first rerun as a host flake.
  The `/api/e2e/*` reads answer `connection: close`; give any new test-only endpoint the same.
- **A stop widget can paint a previously served board after a fixture refresh.** The stop fixture
  advances departures on a 12-minute timetable grid. In v0.246.0, the launcher visibly showed
  a correct first departure while the regression compared it with the fixture's newer board and
  timed out. The fixture now keeps recent served boards and the check matches the visible row to
  one of them before asserting its time and line. The set of served boards must also be fetched
  on each launcher poll: in v0.246.2 the widget again visibly showed a correct row, but refreshed
  after the test's one-time fixture read, so the test timed out against a stale snapshot. Read
  `failure.png` and `window.xml` before treating this timeout as a widget bug.
- **Never `pkill -f 'node backend/dist/index.js'`.** The production container's backend matches
  too, and the kill is refused ("Operation not permitted"). Worse, the calling shell's own
  command line contains the pattern, so pkill kills the script itself (exit 144) along with
  your server. Kill your own server by its saved PID.
- **An ad-hoc script must pin portrait itself.** `accelerometer_rotation 0` alone left the AVD in
  landscape (2026-09-18), where the settings sheet shows two rows and `tapAfterScroll` gives up.
  Set `user_rotation 0` too, as `regression.mjs` does.
- **Offline behaviour is tested by stopping the server, not by a network switch.** Point the app
  at a throwaway backend (`PORT=… ATLAS_DATA_DIR=<scratch> node backend/dist/index.js`, with a pack
  under `<scratch>/packs/<id>/` — the `/packs/` route is only registered if that directory exists
  at startup), download what you need, then kill that backend by PID. Overlay and basemap tiles
  then fail exactly as they do with no signal; `pm clear` first so no streamed tile is cached.
- **An ad-hoc script must `am force-stop` the app first.** A run that dies with a menu or sheet
  open leaves its backdrop up, and the next run's first tap lands on it instead of the button.
- **`adb install -r` keeps app data.** The saved server origin, layer state and profile from the
  last run are still there. The regression starts with `pm clear`; an ad-hoc check can use that
  to skip reconfiguring.
- **Scrolling lists only dump what is on screen.** The layer quick menu's rows below the fold
  (the Weather group, Points of interest, Base map) are absent from `uiautomator dump`. Use
  `tapQuickLayer(id)` in `regression.mjs`, which scrolls within the visible `layer-quick-*`
  rows' bounds; a plain `tap()` of a foot row times out (v0.229.0's first POI run).
- **System Settings starts with updates and source health.** The server-origin field can be below
  the sheet's visible area even with healthy sources collapsed. Scroll to `server-origin` before
  entering a fixture URL; `waitForId` alone will time out on an off-screen field. After typing,
  dismiss the keyboard before tapping Save: the sticky Back button can cover Save while the
  keyboard is open, even though UiAutomator still reports Save in the view tree.
- **Tapping a backdrop "by id" taps its centre**, which is under the menu it backs, so it hits a
  menu row or header. Dismiss by tapping near the top of the screen — `closeQuickLayerMenu()`.
- **The Layers button does not exist after `configureFixtureServer()`.** (`shore` alone starts on
  `<fixture>/coast`, the same backend with one derived layer in its catalog.) The fixture answers
  `/api/layers` with `[]`, and Android renders `layer-quick-toggle` only while the overlay catalog
  is non-empty — so the built-in Points-of-interest and Base map switches live _behind_ it and are
  out of reach. A scenario that needs the quick layer menu is therefore marked `live` and reads the
  **live** backend: the POI list filled with 94 real
  Oslo groceries and their real opening hours (2026-09-20), so assert the shapes the app owns — a
  row's category line, a formatted distance, a card that can show hours it parsed — never a name.
- **A `mode="map"` sheet swallows hardware Back** (`onClose`, return true). A sheet that is
  visible for as long as its layer is on therefore has to decline the press: `onBack` returning
  false hands Back back to the app, which is how the POI list avoids trapping the map (v0.233.0).
- **A search reveal can contaminate a later Collections check.** The v0.245.0 candidate found a
  folder and track correctly, but left the track name in the Collections filter after closing it.
  The later saved-place commute marker was therefore hidden, and the scroll helper could never
  reach it. A search reveal now expands and scrolls to the row without retaining a filter; the
  regression asserts the filter is empty immediately after each pick. On this AVD, UiAutomator
  reports an empty `TextInput`'s placeholder as its `text` attribute, so the assertion accepts
  either empty text or the filter placeholder (the first candidate retry's strict `text=""`
  assertion failed on a correct app).
- **A floating bottom menu must follow the IME's screen boundary.** Edge-to-edge Android did not
  resize the React window consistently when the quick-layer search took focus, so a menu positioned
  only from the bottom control rows disappeared behind the keyboard—including the button needed to
  close that search. Use `window.height - keyboard.endCoordinates.screenY` as an overlap (zero on
  devices that already resized) and lift the menu above the larger boundary (v0.234.0).
- **At half height one swipe can carry a settings row straight past the sheet.** Raise the sheet to full
  before scrolling to a row, as the `language` scenario does.
- **Don't use `tapAfterScroll` for a control the tap before it reveals.** It swipes on the first read that
  lacks the control, which can be before it is drawn, and it only searches one way (2026-12-24,
  `language-restart`). Wait for the choice to show as made, then `tap` the control.
- **The screenshot tour finds some controls by their English text.** Run in Norwegian, it reports failures
  for the planner, navigation and layer steps that say nothing about the app: read the pictures.
- **A sheet handle only ever expands.** `cycleSnap` runs peek → half → full → half, so tapping
  `…-sheet-handle` can never put a sheet back at peek; only a downward drag does. The POI list is
  reached by one tap on `poi-list-sheet-handle`, and the regression gets the map controls back by
  opening a place card (which unmounts the sheet) and closing it, so it remounts at peek.
- **The default AVD renderer draws no MapLibre symbol text.** Place names, wind arrows and
  temperature numbers are invisible with `swiftshader_indirect`. Rasters, fills, circles and
  ordinary React Native views render and screenshot normally. For documentation screenshots,
  start the emulator with `apps/android/e2e/start-emulator.sh -gpu swangle`: the later GPU flag
  overrides the default, and this renderer showed street and place labels on 2026-10-28. Wait for
  the app and map to finish loading before capturing. The regression keeps its default renderer;
  verify other symbol layers on a real device or through a temporary `circle` layer on the same
  source. **Symbol _icons_ are invisible too** — saved-place pins (a symbol layer since v0.271.0)
  and even the red `destination-pin` ViewAnnotation (a SymbolManager symbol). So the regression's
  `saved-place-pin*.png` show an empty map on a local run and the real pin only from the worker's
  GPU. For an ad-hoc look, boot with `-gpu swangle`, open Collections and tap the saved place's
  row (`favorite-<id>`): its card opens framed on the selected pin (verified 2026-11-24).
- **The tree can freeze while the app runs on.** `Timed out waiting for boat-mob-end-yes to be absent` on
  2026-12-26: `failure.png` showed the question answered and the man overboard clock at 2:15, while
  `window.xml`, written 13 s later, still held the question and 1:21. When the picture and the tree disagree,
  compare something that ticks; an older time in the tree means the read was stale and the app is fine. Rerun
  that scenario alone first.
- **MapLibre ViewAnnotations are visible in screenshots but absent from UiAutomator's tree.** The
  v0.255.0 release candidate showed its route point and line correctly, yet neither
  `route-map-point-*` testID appeared in the worker's window dump. Do not wait for or tap those IDs
  in `regression.mjs`. The device regression checks a map tap, point-list actions and undo; the
  web `planner.spec.ts` checks line insertion and dragging until an Android driver can locate
  native annotations without UiAutomator.
- **A map-layer bug kills the app natively, with no JavaScript error.** v0.257–0.258 closed the
  app on Explore (and on whatever sheet opened while its results stayed drawn) with
  `libc++abi: terminating due to uncaught exception of type mapbox::util::bad_variant_access`
  and `Fatal signal 6` on a `Worker` thread: a LineString had been put into a _clustered_
  GeoJSON source, and MapLibre Native's clustering reads every feature as a point. Grep logcat
  for `libc++abi|Fatal signal` when the app vanishes, not only for `ReactNativeJS`. It needed two
  Explore results within 12 m — routine against the live POIs on a real phone, absent from the
  fixture — so the regression never hit it; a clustered source must hold Points only.
- **Check the clock.** A restored snapshot has come back 17 hours behind, which breaks every
  countdown and "N min ago". Compare `adb shell date` with the host's before judging anything with
  a time in it.
- **The route sheet's Start sits below `route-scroll`, not inside it** (it is a sticky footer since
  v0.222.0). `tapAfterScroll('route-navigate', 'route-scroll', …)` still works because it taps a
  node that is already visible before scrolling; a helper that only scrolls would not find it.
- **An auto-focused text field may be clipped after the keyboard opens.** The route sheet's inline
  Save track form can leave `route-save-name` focused while its bounds shrink to 3 pixels behind
  the sticky Start footer. `replaceText` must type into that focused field without waiting for a
  tappable box or tapping it again. The 2026-09-28 regression failed at "route-save-name to be
  visible" with the field focused and present in `window.xml`; its screenshot showed Track name
  above the footer and the input below it. This was a harness visibility assumption, not a route
  or keyboard data error.
- **A menu that just closed can hide the sheet under it for a read.** On 2026-11-01 the worker's
  first run of v0.263.0 failed at `Cannot scroll missing collections-scroll`, right after
  tapping Edit in a place row's long-press menu. The failure's own `window.xml` held
  `collections-scroll` with normal bounds, the editor was open in `failure.png`, and logcat was
  clean. The read straight after the tap still saw the closing menu.
  The warm UiAutomator server reads in 0.6 s, where dump took 2.6 s, so the worker exposes races
  that the local AVD never did. `tapAfterScroll` now waits up to 10 s for a
  missing scroller before it gives up.
- **A tap read mid-animation lands where the target was.** Twice on 2026-11-01, both in a fresh
  runtime whose Collections sheet travels from peek when its handle is tapped: after the update
  relaunch, the Places-tab tap hit the folder row that slid under the tab's old spot (Collections
  then sat _inside_ the folder), and after `verifyPersistence`'s cold start the folder tap hit
  nothing. The data was intact both times. `waitForSettled(id)` waits for a node's bounds to hold
  still across two reads. Use it after any handle tap that a tap inside the sheet follows.
  `openCollectionsAtRoot` also asserts the top level (`collections-back` absent).
- **"the POI list to collapse on Back" timing out with the list collapsed in `failure.png` was the script**
  (2026-12-24, 0.310.1). It took the expanded height while the sheet was still rising, so the collapsed one
  was never much smaller. A height that a later step compares with needs `waitForSettled` first.
- **A word nobody typed in an auto-focused field is a tap on the keyboard's suggestions.** 0.311.0's first
  run (2026-12-24) read "Planned route by" in `route-save-name`: the field was tapped where it had been
  before the keyboard rose. Wait for `focused="true"` on such a field; do not tap it.
- **Anything the live backend fills in asynchronously must be polled, never read once.** On
  2026-11-29 (v0.282.0) two worker runs of one APK failed before the fixture, each on a correct
  app. First, `configureFixtureServer` tapped `server-origin` just as System's live status block
  finished loading: the block (one degraded source) landed above the field, the tap hit **Show
  other 75 data sources**, and the expanded list put the field out of reach. Second, the startup
  `expectIds` read `layer-quick-toggle` once, before the overlay catalog had arrived; the
  failure's own `window.xml` had the button. Both steps now wait (status loaded and settled; all
  startup ids present). The warm reader's 0.4 s reads are what expose these, so a new check of
  live-backend UI needs `waitFor`, not one `hierarchy()`.
- **Settings can open on System instead of its section list.** Since v0.285.0 a live status alert
  (a source failing twice, a finding such as stale POI data, a nearly spent quota) badges the menu,
  and Settings then opens straight on System. The first v0.285.0 run failed at
  `Could not bring settings-open-system into view` on a correct app: the live backend was raising
  "POI data is 85 days old". Open Settings through `openSettingsSection(id)`, which steps back to the
  list when it lands inside a section; never tap `settings-open-*` right after `open-settings`.
- **A source that is down lengthens System.** Its warning pushed `status-check` below the sheet's edge, so
  0.319.0's first run timed out at "the system status to finish loading" with the status plainly loaded
  (2026-12-25, ship traffic unreachable). The step now waits for the summary beside Refresh.
- **A pulled-up sheet does not unmount the map chrome under it.** UiAutomator still lists the
  scale bar and the bottom-right controls beneath the POI list, inside the list's bounds. v0.287.0's
  first run failed `POI row showed an unformatted distance: 100 m, 3D` on a correct app: the new
  3D switch's label starts with a digit, and a 44 dp button fits inside one row's rectangle, so
  filtering by row bounds failed the same way. Read a list's content from its rows' XML subtrees
  (`subtreesForIdPrefix(xml, 'poi-result-')`), never from what lies inside a rectangle.
- **Wait for a category pill's selected state after tapping it.** The v0.292.0 worker run found
  the Groceries pill immediately after the tap and still read its previous state. The failure
  screenshot and fresh dump both showed Groceries selected. Poll `selected="true"` on the pill,
  then proceed to the list.
- **Something else can hold the fixture server's port open.** On 2026-11-01 a finished worker run
  sat in `run-regression.sh`'s cleanup for minutes: VS Code Remote's automatic port forwarding had
  a dozen connections open to 127.0.0.1:3199 (`ss -tnp | grep 3199` names the holder), and
  `server.close()` waits for every one. The fixture server now drops its connections when it
  stops. If a run still hangs after `WORKER DONE`, kill the fixture server by its PID.
- **The update relaunch is driven by Settings → System → Restart app** (`app-restart`). It takes
  `relaunchIntoUpdate`, the same path as the update pill, without a downloaded update, since the
  APK cannot be pointed at a test update server. `Updates.reloadAsync()` keeps the process, so the
  step waits for `settings-sheet` to disappear (a fresh runtime opens no sheet) and then watches for
  `write-error-banner`. The theme write after it is the relaunched runtime's first, and
  `verifyPersistence`'s cold start is what proves it reached the file.
- **Search opens, then rises with its keyboard.** A control under the search field read right after
  `search-open` is tapped where it was, on the map or a key, and nothing happens (v0.299.0's preview:
  the shortcut editor never opened). Wait for `keyboardShown`, then `waitForSettled` on the control.
- **Looking at a JS-only change needs no Gradle build.** Copy the last release APK, replace
  `assets/index.android.bundle` with the `.hbc` from `npx expo export --platform android`, drop its
  signature files, `zipalign -p 4` and debug-sign it (~1 min). Uninstall the app first (other key), and
  again afterwards, or the regression's install fails with `INSTALL_FAILED_UPDATE_INCOMPATIBLE`.
  The app then offers the published OTA; don't tap it. For looking only, never for the release run.
  **Look at everything in that first launch:** the OTA downloads by itself, so a force-stop and
  relaunch shows the published version instead of yours (v0.301.0's second look was at 0.300.0).
  To look again, uninstall and install again: `install -r` keeps the downloaded OTA.
  Better, set `commitTime` in the APK's `assets/app.manifest` a month ahead (epoch ms) while repacking:
  expo-updates then keeps the embedded bundle as the newest, and relaunches stay on yours (v0.302.0).
  Export with `--clear` after a temporary edit, because Metro can reuse the previous entry file, and
  check that the bundle holds your change. `apksigner` needs `JAVA_HOME=/home/gjessing/android-sdk/jdk`.
- **The top of a tall sheet missing, with the map in the hole, was the app** (every build before
  v0.304.0; this note used to blame `-gpu swangle`). UiAutomator reports the right bounds. The map is
  a surface behind the window, Android skips drawing the window where it last saw nothing above that
  surface, and React Native never makes it look again. `mapVeil` in `App.tsx` covers the map for that
  reason. If the hole returns, check that the veil is still mounted.
- **Map-mode sheets can screenshot blank on a loaded host.** On 2026-12-23 (1-minute load above 10)
  Collections and the place card came out as an empty white box under `swiftshader_indirect`, while
  UiAutomator saw and tapped their contents. The same build drew them once the load was below 2.
- **React Native's keyboard height leaves out the navigation bar** (`ime - systemBars`), so a sheet
  that must clear the keyboard adds the bottom inset. Until v0.303.0 every sheet's last 24-48 dp sat
  under the keyboard, and UiAutomator still reported a Save button there as fully visible: compare
  its bounds with `dumpsys window InputMethod` (`touchable region`) before believing it can be tapped.
- **The place editor is a sheet of its own** (`item-edit-sheet`, v0.303.0) with a page per choice:
  `favorite-icon-<id>` then `icon-picker-<icon>`, `favorite-folder-<id>` then `…-none`. Picking an
  icon or folder returns to the summary; Save (`favorite-save-<id>`) needs no scrolling.
- **"the chosen icon in the summary" timing out with another icon chosen is the script** (2026-12-23:
  Tent tree for Heart). The icon grid slides as it opens, so settle the icon before tapping it.
- **The place card opens on its header, icons and one heading.** Anything lower (facts, contact,
  Explore chips) is in `destination-body`, which scrolls: raise the sheet by its handle first.
- **Pointing the app at a local backend:** Settings → Server → `http://10.0.2.2:<port>` (the host
  from inside the emulator). Plain HTTP is allowed (`usesCleartextTraffic`).

- **A link to an app Android reclaimed in the background is its own case.** The task survives, so
  the intent arrives through `onNewIntent` before React has a context, and React Native drops it.
  Force-stop does not reproduce it (that is a plain cold start, which always worked), nor does Home
  alone. Press Home, `am kill io.gjessing.atlas`, then fire the link **once**. `withLaunchLink.js`
  fixes it; `verifyAddressLinkAfterReclaim` covers it. The link then _is_ the launch intent, which
  outlives an in-app restart: the first v0.298.0 candidate reopened the search after Restart app and
  timed out in `waitForAppReady` with `search-sheet` on screen. `forgetLaunchLink` clears it.
- **"System UI isn't responding" can cover a working app** and make a passing check look failed. Look
  at the screenshot before believing a missing node; `settings put global hide_error_dialogs 1`
  keeps the dialog away in ad-hoc scripts.

## TalkBack spot check

Names, roles and sizes are tested (`accessibility.test.ts`, `touchTarget.test.ts`); how they sound
is not. After changing a sheet's structure, turn TalkBack on on a phone and check that:

1. Swiping across the idle map reads Search, Menu, the profile, Layers, 3D and My location, each
   followed by "button".
2. Opening the menu and then a destination moves focus into the new sheet, and Back returns to the
   map in one press.
3. In search, each result reads its name before its address.
4. In the planner, a stop's handle reads "Reorder …, Position 2 of 3", the actions menu offers Move
   up / Move down, and the new position is spoken after a move. The same in Collections → Reorder.
5. A folder row, its eye and its ⋯ are three separate stops with different names.
6. During guidance the next turn is read once, and Pause and End can be found without exploring by
   touch.

## Looking at the Garmin screens without a Garmin account

`ATLAS_E2E_GARMIN=1 node apps/android/e2e/fixture-server.mjs` adds a signed-in account to the
fixture: any email and password signs in, sync accepts pushes and returns nothing, and
`/api/garmin/*` serves 12 courses, two watches and 205 GPS activities in the sport and year mix of
a real account (mostly running, a tail of ten other sports, 2022–2026). Point the app at it
(Settings → System → `http://10.0.2.2:3199`), sign in under Account & data, and Collections fills
in: the course library lists under Routes, the import card (its ↻ imports everything) sits atop
Activities, and the Explore-locations import under Places. There is no Garmin tab since v0.254.0. The release regression does
not set the variable — it runs signed out, and the health check reports sync as unavailable.

## Artifacts

Every run writes `apps/android/e2e/artifacts/results.json`, and a folder per scenario with the
screenshots it keeps. A failed scenario adds `failure.txt` (the error, then any crash lines),
`failure.png`, `window.xml`, `logcat.txt` (from that scenario's start), `activity.txt` and
`package.txt` to its folder. `fixture-server.log` and, from this host's AVD, `emulator.log` are
beside the folders. The directory is wiped at the start of the next run, so copy anything you
need first.

## Screenshot review tour (native Android)

The Iris-style review harness lives in `apps/android/scripts/play-review*.mjs`: runner,
independent screen definitions, native interaction helpers and report adapter. Atlas is React
Native, so it uses existing `testID` controls through ADB/UiAutomator instead of WebView DevTools.
It drives an **already running `atlas_test` emulator with Atlas installed**; it never boots an
AVD, builds/installs an APK, clears app data or changes the saved server/account/theme. Existing
library data and live services appear in captures. Use a disposable review emulator/library;
the normal release regression is separate and clears its app data.

```sh
node apps/android/scripts/play-review.mjs --list
node apps/android/scripts/play-review.mjs --tour --size phone --out /tmp/atlas-review
node apps/android/scripts/play-review.mjs --tour --size phone,tablet --out /tmp/atlas-review-wide
node apps/android/scripts/play-review.mjs --tour --only Collections,Settings --size tablet --landscape --out /tmp/atlas-review-settings
node apps/android/scripts/play-review.mjs --screen Map/place --probe --out /tmp/atlas-review-probe
```

Read this runbook before driving the device. Follow the quiet-host/swap advice above and prefer
`swangle` for map labels. Do not share the emulator with Iris, regression, manual ADB or another
review run. The runner rejects known competing Node Android drivers, pins the selected serial
(`--serial`, default `ANDROID_SERIAL` or `emulator-5554`), checks the AVD name, and takes
`/tmp/atlas-review-<serial>.lock`. A stale lock names its PID: confirm the process is gone before
removing that lock. This is a review-runner lock, not a universal device reservation.

Profiles: `phone-small` 360×640 dp, `phone` about 411×914 dp, `phone-large` 448×997 dp,
`tablet` 800×1280 dp. `--size all` captures all four. The default is `phone`; `--landscape`
captures the selected recipes in landscape. Size/density overrides and rotation settings are
saved before changes and restored on normal exit, failures, SIGINT and SIGTERM; SIGKILL or a
lost emulator cannot be cleaned up. `manifest.json.originalDisplay` records recovery values.
The app is force-stopped on exit. Screen recipes cold-launch it independently to avoid leaving
a backdrop or sheet from the previous capture. They open surfaces and tabs without saving edits.

Every run requires a new/empty output folder to prevent stale captures masquerading as current
ones. It produces PNGs and UI hierarchy XML by area, `manifest.json` (recipes, dimensions,
SHA-256, capture times, installed APK version, harness checkout, gaps), an offline `index.html`
gallery with search/size filters, and `REVIEW.md` with context, limits and per-area review prompts.
The APK version can differ from an installed OTA; the report does not claim they match. Each
capture waits for controls to hold their bounds and for three identical frames, bounded to
12 retries. Moving content is retained with `settled: false`, visibly flagged in the gallery.
This is not a network-completion assertion or a pixel comparison.

A failed recipe writes `<screen>.failed.png`, `<screen>.failed.xml` where possible and
`failure.txt`, returns nonzero, and retains a partial report (including not-reached screens).
Read these against the failure shapes above before changing code or rerunning. A read-only
session can restart System UI once if it stalls during the first launch. Other system dialogs
remain visible in the failure artifacts. Do not confuse a missing map
symbol under SwiftShader with an absent React Native control.

The tour covers the idle map/menu, pin details and sharing, search with keyboard, Collections'
three views and item details, Explore results and their place card, planner and navigation, the
layer quick switcher and catalog, representative map overlays, the activity profile switcher
and Settings. Live routing and an emulator location fix are needed for guidance. The runner
restores the profile and layers it changes after each capture. `--compare <previous Android review>` labels captures changed/new/unchanged
by PNG SHA-256, as the web runner does (`apps/web/e2e/README.md`). Web has the matching runner documented in
`apps/web/e2e/README.md`.

`apps/android/scripts/review-tour.sh --out <new folder> [--compare <previous review>]` is the
unattended form: it cold-boots a read-only session of `atlas_test` (`--avd`) with SwANGLE,
checks Atlas is installed, runs the tour at `--sizes` (default phone,tablet) and stops the
emulator. The session discards its local writes on exit. It grants location and imports a
synthetic backup through Collections when Atlas shows the signed-out account form. The manifest
records whether the sample was loaded. Direct runs on an existing emulator use its library.
The wrapper **refuses if any emulator is already running** and uses the installed app and
saved server. Exit 0 = clean, 1 = finished with failed screens, 2 = setup failed.
It freezes the status bar to the clock (10:00, SystemUI demo mode) and a full battery, and hides
every other status icon with `settings put secure icon_blacklist …` (deleted again after the
tour): `--compare` hashes the whole PNG, status bar included, and the Iris tour on the same AVD
found 0 of 233 screens unchanged while the clock was live. Don't use demo mode's `network`
command instead: on this Android 36 image it showed one, two or no Wi-Fi icons per boot, and
`wifi hide` put up a satellite icon.
<https://reviews.gjessing.io> (`~/projects/tooling/uiux-reviews`) runs it from the browser, one
review at a time across Iris and Atlas, after any Forgejo CI job finishes.

Review setup trap (2026-11-13): a regression-used AVD still pointed at `10.0.2.2:3199`
when another app had taken that port. React Native controls and an old saved route drew over
an otherwise blank map. Before a visual review, check Settings → System → Server and reset
it to the intended live Atlas server; also check that the basemap layer is enabled. Settled
pixels alone cannot distinguish a loaded map from an unavailable service. The review runner
preserves that choice instead of silently repointing the app.

Shared-port trap (2026-11-13): port 3199 belonged to Nodecal, not an Atlas test server.
Do not stop it to publish Atlas. The regression now carries the fixture server's existing
`ATLAS_E2E_PORT` setting through its readiness checks, emulator origin and worker forwards:
`ATLAS_E2E_PORT=3198 ATLAS_ANDROID_BACKEND=ally-x infrastructure/packs/publish-update.sh`.
The default remains 3199; the selected port must be free. Check for a listener first.

Worker APK (2026-12-22): the remote build died at three things in turn, all fixed. The Valhalla
module always built arm64 too (it now follows `reactNativeArchitectures`); the worker holds no
Valhalla prebuilts (`scripts/build-apk-ally-x.sh` sends the x86_64 ones with the source); and Metro
found no `@atlas/*` `dist/` in a clean copy (`build-apk.sh` now builds the packages). The first
complete run on the worker took 8 min 50 s with transfers and signing (Gradle itself 6 min 49 s),
and left this host free. Its APK is `app-release-x86_64.apk`, for an emulator only.

The worker builds **tracked files only** (`git ls-files`): `git add` new files first, or the build runs
without them. Stopping `build-apk-ally-x.sh` halfway leaves its Gradle running on the worker for a few
minutes, which then reports busy. CI uses the worker too, so a build started right after a push can
answer `WORKER BUSY` although `ally-x-job --check` just said it was free: wait and start it again
(2026-12-23). It goes the other way too, and then the deploy is what fails: a regression started right after
the push of 0.319.0 took the worker, and CI stopped with `Ally-X build failed` after 38 s (2026-12-25).
After a push, leave the worker alone until `/api/health` shows the new commit.

An ad-hoc session on the worker finds the app as the last one left it: the AVD keeps its data, so the
server, layers and view are still set, and a script that taps a layer's switch turns it off. Read the
state first, or `pm clear`. A throwaway backend also needs the real `assets/` in its data folder:
without the fonts, MapLibre Native draws nothing of a source that has a text layer, circles included
(2026-12-23).

To tap something MapLibre draws, have the app centre it first: pressing a stop's name in the departures
list puts its marker in the middle of the map above the sheet (`pickStopOnMap`).

The review helpers also accept `UIAUTOMATOR2_URL` from the existing Ally-X session wrapper,
using its warm hierarchy reader and releasing that session on exit; a failed server falls back
to ADB dumps. Local runs need no server. To capture on the worker with its real GPU:

```sh
~/projects/tooling/sysadmin/ally-x-worker/bin/ally-x-android session \
  --avd atlas_test --uiautomator2 --results /tmp/atlas-review-worker-logs -- \
  node apps/android/scripts/play-review.mjs --tour --size phone,tablet --out /tmp/atlas-worker-review
```

Use the installed review app or the wrapper's `--apk` option, and configure that emulator's
server before the tour as on a local AVD. Do not start another driver in the same session.

Warm-reader lifecycle trap (2026-11-13): deleting its Appium session can stop the instrumentation
server. A setup script that uses the review helpers and closes that session must not then expect
a second helper instance to reuse the same URL. Do setup in a separate worker session, or use
ADB dumps for setup and reserve the warm reader for the tour. The tour itself uses one helper
instance throughout; it falls back to dumps if a supplied server has already stopped.

Planner persistence trap (2026-11-13): cold launch restores an unfinished route plan, so it does
not guarantee an idle map. After the planner capture, later recipes timed out on `open-menu`
while a correct restored Route sheet covered it. Launch preparation now closes `route-close`
through the UI before waiting for the map controls. This dismisses a pre-existing unsaved draft
on the dedicated review AVD too; use a disposable review state. Opening/closing panels and
moving the map can persist normal UI state even though no library records or account/theme/
server settings are edited during a direct run.
