# Roadmap
What is still to do, grouped into **batches that ship together**. **Remove an item when it
ships:** shipped work lives in git, anything data-source-shaped is recorded in
[DATA-SOURCES.md](./DATA-SOURCES.md), and a rule the code must keep obeying moves to a design doc
first — [ARCHITECTURE.md](./ARCHITECTURE.md), [TRANSIT.md](./TRANSIT.md),
[NAVIGATION.md](./NAVIGATION.md), [FISH-HUNT-ENGINE.md](./FISH-HUNT-ENGINE.md).
[VISION.md](./VISION.md) has the product features.

**How to read this file**
- `[ ]` open · `[~]` partly shipped, with only the remainder described.
- **A batch is one release.** Work through its items in order, then run one gate, one push and
  one OTA/APK for the lot. A release costs ~20–25 min of fixed overhead (gate, CI, device
  regression), so shipping item by item is what made progress slow. Items are grouped because
  they touch the same surface, share a data source or a dependency, or need the same kind of
  verification — the *Why together* line says which.
- Batches run in priority order. If one item turns out much bigger than the rest, move it to the
  next batch (or a new one) and ship what is done — never hold a batch hostage to one item.
- *Ships as* names the release path: **OTA** (JS only), **native** (APK + runtime bump),
  **backend** (push/CI deploy only), **host** (work on this host or the worker, no app release).
- **Nothing cites this file's numbers.** They change whenever a batch ships or moves. Code never
  cites the roadmap at all; a design doc may name an item, or a stable label — `N5`, `E7`, `DR6` —
  which is never reused (N1 shipped, N4 retired; DATA-SOURCES.md and FISH-HUNT-ENGINE.md cite
  these by name).
- Each item states the outcome, constraints that affect scope, and what remains. Investigation
  logs, shipped chronology and endpoint details belong in the linked design/source documents.
- **This file is committed to git** (the rest of `docs/` is local), so its history is the record
  of what was planned, shipped or dropped.
- New ideas land in **Inbox** as one-liners; triage each into a batch (with outcome and scope)
  before starting work on it. Other docs: [README.md](./README.md).

## Inbox — untriaged

(empty)

---

## B1. Finish the library — and the layers panel follow-up

*Why together:* both are the panels a user opens from the map, both are UI-only and verified by
the same Playwright specs plus the device regression. *Ships as:* OTA.

Atlas should be the place a trip is planned, kept and sent from: draw a route quickly, find it
again months later, and put it on the watch without opening Garmin Connect. Every item is judged
by how few taps and how little guessing a real trip takes, on a phone outdoors as much as on a
desk. Garmin's course library, sport-filed activity import (v0.249.0), map-first waypoint editing
and Garmin course editing (v0.254.0) are shipped.

- [ ] **Desktop Layers panel sits beside the toolbar, anchored at the top.** The quick switcher
      (v0.278.0) currently stacks above the toolbar, and its header moves while searching. Place
      the panel beside the Layers button with its top edge fixed, so only the bottom edge grows
      and shrinks as the list filters. Check the mobile behaviour at the same time (untested).

- [~] **Browse everything saved as one library, by kind, sport and place — not only by folder.**
      Shipped: Places / Routes & courses / Activities views on both clients, Quick access, sort
      and sport/year filters, rows that answer the question, the list following the map
      (v0.274.0), one shared row-action set (v0.275.0) and *Follow track* (v0.276.0,
      ARCHITECTURE.md → *Following a saved line*). Remaining:

      - **Search** keeps finding records and folders (main search already does) and gains the
        sport/kind filters.
      - Run the done-check: the library, not Settings, is where a Garmin course or activity is
        found and acted on, and a user test of "find X and start navigating to it" takes ≤ 3
        taps from the map.

      Constraints: works offline from local SQLite (rule 3); no new sync entity — views are
      derived from existing place/track/collection records and their tags.

---

## B2. Release safety net

*Why together:* all three are backend routes and CI steps; none needs an OTA, and together they
make every later batch cheaper to ship and harder to get silently wrong. *Ships as:* backend.

- [ ] **Make a failed CI build impossible to miss.** Add a loud post-deploy smoke step that checks
      the container's `/api/health` `gitSha` against the pushed commit and calls every route added by
      the release on the deployed origin. Keep route dependencies in the parity checklist so a
      renamed or deleted backend capability fails before deployment too.

- [ ] **Run the real Postgres sync store in CI.** The normal quality gate skips all seven
      `backend/src/pg.test.ts` cases, so production SQL, advisory locking, sequence cursors and
      transaction semantics are not exercised by the memory-store suite. Add a disposable
      PostGIS service to CI and make those integration tests required; keep memory tests for the
      fast path.

- [ ] **Give Atlas the same stable APK download URL as the other apps.** Add
      `/api/app/download`, serving the APK named by `/data/app/version.json` with the Android APK
      content type and download filename, and make `/api/app/version` advertise that stable URL
      instead of `/app/atlas-<version>.apk`. Cover both routes and missing/invalid releases with
      backend tests. After the updated backend is deployed, change the Homepage **Atlas APK** tile
      from its version-pinned URL to `https://atlas.gjessing.io/api/app/download` and verify the
      link downloads the currently published APK.

---

## B3. Drive — what a route costs your vehicle

*Why together:* one vehicle profile feeds all three — the registration lookup fills dimensions and
fuel type, the toll price needs the vehicle class, and bridge clearances need the height.
*Ships as:* backend + OTA; the API key goes into the host `.env` before the push.

Statens vegvesen sources, Norway-only under ARCHITECTURE.md's *Norway-only data* rule. Record what
each API actually returns in [DATA-SOURCES.md](./DATA-SOURCES.md) once probed.

- [ ] **Vehicle lookup from Vegvesen's *kjøretøyopplysninger* API** — key
      `8fc8a67a-61c9-4a7f-9315-ee5f2797f502`. Probe which dimensions, weights and fuel type it
      returns for a registration number, and whether that can fill the vehicle profile (and the
      toll price's vehicle class) instead of typing it. The key goes in a backend env var, never
      to clients; record it here only until it moves to the host `.env`.

- [ ] **Show what the toll roads on a driving route will cost.** Use the toll API to price a
      planned route and show the total with the route summary. `avoidTolls` is only a preference
      (Norway's urban toll rings are unavoidable), so the price is what makes that choice
      legible. Norwegian rates vary by vehicle class, fuel type and time of day — say which
      assumptions the figure uses.

- [ ] **Bridge-height layer for the Drive profile, off by default.** Draw signed height
      restrictions with their clearance. NVDB counts 4841 of them for Norway against ~2772 usable
      OSM `maxheight` tags (measured for the vehicle profile in `packages/routing`), so NVDB is
      the source.

---

## B4. Field cartography — and one pack rebuild for all of it

*Why together:* all are appearance rules in the Hike / Fish & Hunt profiles, verified on both
clients against the same map views. Start by checking which tags the basemap already carries:
anything that needs a tile-schema change is collected into **one** Planetiler rebuild, which also
republishes the Norway packs with DR7 manifests and is the moment to fix how pack rectangles
cover the border. *Ships as:* OTA (+ basemap/pack rebuild if the schema changes).

- [ ] **A tuft pattern for marshes (myr), in Hike and Fish & Hunt**, so wet ground reads at a
      glance: a small repeating SVG `fill-pattern`. Wetland is only a colour today — the appearance
      code strips the base style's fill patterns.

- [ ] **Clear-cuts and forest edges.** Distinguish clear-cuts (`natural=clearcut` /
      `landuse=logging` in the original sketch — OSM coverage unmeasured) from dense conifer and open
      deciduous forest: edges dictate animal movement and shooting sightlines.

- [ ] **Shooting ranges** (`leisure=pitch` + `sport=shooting`), for sighting in a rifle before the
      hunt.

- [ ] **River flow direction.** Arrows along streams and rivers. The NVE Elvenett WMS cannot draw
      them (a `GraphicStroke` silently renders a plain line — DATA-SOURCES.md), so this needs OSM
      waterway geometry, drawn in way direction.

- [ ] **Stream tiles through uncovered parts of an installed offline area's rectangle.** Region
      packs use square bounds while country data follows the real border; currently the pack's
      bounding box claims those outside-border cells and they render blank. Treat a missing
      offline tile as a cache miss and fall back to the online basemap when connected, rather
      than letting rectangular pack coverage suppress streaming.

- [~] **DR7 — Norway packs carry pre-DR7 manifests.** The code is shipped (committed specs,
      pinned tool digests, pre-flight validation, smoke checks, `compat`/`provenance` manifests,
      Android declining an incompatible pack). All six published Norway packs, Oslo included,
      still lack `compat` and `provenance` until they are next rebuilt — do it in this batch's
      rebuild. (The Scotland pack is in B15.)

---

## B5. Curiosities — show everything the registers publish

*Why together:* one profile, one catalogue, one set of probes; the satellite card reuses the
place-card presentation this batch already has open. *Ships as:* OTA.

The register profile answers "what is out here that I would never have known to look for?"

- [ ] **Audit what every Curiosities register publishes versus what Atlas surfaces.** For each
      row, compare live GetFeatureInfo/GetCapabilities fields and sub-layers with the catalog's
      allow-list. Drilled well depth is the named missing example; also guard against union layers
      silently omitting a subtype.

- [ ] **Scale bands are a per-layer measurement, and nothing verifies them but a human.** Every
      `minzoom` comes from the service's `MaxScaleDenominator`, but probes test only one zoom. Add
      “draws at minzoom and minzoom+2” checks so a wrongly derived band is caught as well as one
      that later moves.

- [ ] **Tapping a satellite should say what it is, not just where it is.** A drawn pass currently
      answers "where and when"; a space station, telescope or weather satellite is exactly the
      object a reader wants a paragraph about, and Atlas already renders Wikipedia summaries for
      places (`place-content-api`, `PlaceCard`). Reuse the presentation, not the lookup: the
      existing path is a *geosearch* around a lat/lon, which is meaningless for something in
      orbit. Resolve the article from the catalogue identity instead — `NORAD_CAT_ID` via Wikidata
      P377, or `OBJECT_ID` (COSPAR) via P247 — never by fuzzy-matching `OBJECT_NAME`, because the
      catalogue writes "ISS (ZARYA)" and "CSS (TIANHE)" and no such article exists. Reuse
      `wikiLanguageChain` for language. Most tracked objects have no article at all, so *no card*
      is the correct and common outcome: show the orbital facts alone rather than a near-miss
      article, and keep the pass/altitude/illumination detail readable with no network.

---

## B6. Upstream proxies — one client, a quota meter, alerts (N7)

*Why together:* all three live in the backend's upstream layer and Settings' status rows: the
audit records each provider's limits, the quota meter reads them, and the alert fires from the
same health sweep. B7's new proxies are then built on the finished client. *Ships as:* backend +
OTA. If the proxy list runs long, ship after the first half and carry the rest to the next batch.

- [~] **Audit every upstream proxy for request storms, and give them one well-behaved client.**
      The POI layer's Overpass proxy (2026-09-19) sent a fresh upstream query for every settled
      pan, keyed its cache on the exact bbox so nothing ever hit, never aborted the upstream call
      when the client gave up, and kept firing through 429s. Overpass allows 2 slots per IP; we
      ran 5–8 at once, got 429/504, and then overpass-api.de refused this host's IPv4 outright.
      Done: POI (Overpass), and weather (met.no point forecast, audited 2026-09-28; findings
      in DATA-SOURCES.md). The shared parts (`LruMap`, `SingleFlight`, `UpstreamGate` with
      pacing, rest and fail-fast 503, `restAfterFailure`) now live in `backend/src/upstream.ts`.
      Use them rather than copying. Remaining, in this order: weather-maps/archive, traffic,
      transit (Entur), tiles/overlay tiles, satellites, terrain/elevation, place-content,
      explore, iNatur, ice observations, overlay identify/features/labels, potential
      inputs/spots, and the Photon calls in `app.ts`. For each, answer:
      - Is the cache key a stable unit (tile, grid cell, snapped bbox, rounded coordinate), or the
        raw request? Is the TTL right for how fast the source changes, and is memory bounded?
      - Do identical in-flight requests share one upstream call? Is an upstream call aborted, or
        dropped from a queue, when every client waiting on it has disconnected?
      - Is upstream concurrency capped at what the provider allows, with pacing between calls?
      - On 429/503/refused, do we back off (honouring `Retry-After`), fail fast to our own
        clients with a 503 + `Retry-After` instead of queueing more, and use a fallback where one
        exists? Is a partial or error answer ever cached as "no data"?
      - Does the client debounce settled-view changes, keep what it shows while refetching, and
        ask only for what it does not already hold?
      Record each provider's published rate limit in DATA-SOURCES.md, and have the proxy's
      status row say when it is backing off (weather writes `…; backing off N s`).

- [ ] **Show how close each quota-limited source is to its limit.** Where a provider caps tile or
      API requests per month or week (recorded by the audit above), count our upstream calls per
      period and show used / limit on the source's status row, warning before it runs out.

- [ ] **Alert rather than wait to be asked.** The sweep now finds a dead upstream within 6 h, but
      only Settings exposes it. After two consecutive failures, send an Android notification or
      show a persistent Settings badge. Include the `potential-cells` census warning from
      `backend/src/potential/health.ts` in the same path, and a quota about to run out.

---

## B7. Drive — Vegvesen live layers

*Why together:* two new Drive layers from Statens vegvesen, each a new backend proxy built on
B6's upstream client, verified with the same layer-switcher checks. *Ships as:* backend + OTA.

- [ ] **DATEX road-camera photos as a layer.** The existing DATEX credentials already reach the
      CCTV publications that nothing uses yet (DATA-SOURCES.md → *Corridor travel times*): show
      camera sites on the map, with the latest image on tap.

- [ ] **Parking from Vegvesen's *parkeringsregisteret*** (open API, documented with Swagger).
      Probe what it publishes and show parking facilities as a Drive layer.

---

## B8. Explore — buildings in 3D, the sun across the map

*Why together:* both are Explore-profile rendering on the same map style and need the same
dense-city performance pass on both clients. *Ships as:* OTA.

- [ ] **Proper 3D buildings, not the generic extrusion already in Liberty.** The fetched Liberty
      extrusion path exists, but a central-Oslo sample mostly used the stock 4 m fallback. Measure
      real height/storey coverage, preserve tagged OSM values, and keep unknown buildings visually
      restrained. Add an explicit 2D/3D control and camera behaviour, then verify dense-city
      performance and navigation-label occlusion on both clients. Consider a Norwegian height
      source only if OSM coverage proves insufficient. (If tagged heights need a tile-schema
      change, fold it into B4's rebuild instead of a second one.)

- [ ] **Sun illumination layer — day, night and twilight, now and over the next 24 h.** Draw the
      terminator and twilight bands computed on the client (no upstream needed), with the same
      kind of timeline the animated weather has, so the shadow can be played forward around the
      world.

---

## B9. Fish & Hunt in the field — stands that work offline (N5)

*Why together:* E7 and E8 are the same shortlist, stand selection and place card; finishing
them together avoids reworking that surface twice. *Ships as:* OTA.

The Norway-only ranked surfaces and their visible reasoning are specified in
[FISH-HUNT-ENGINE.md](./FISH-HUNT-ENGINE.md); measured source facts are in
[DATA-SOURCES.md](./DATA-SOURCES.md).

- [~] **E7 — Make Fish & Hunt discovery work offline and across zooms, or say plainly why not.**
      On Android, kept areas and derived cells render from disk; web remains online-only by
      design. Remaining:

      - Reproduce why “read the ground” and “plan stands” refuse, and explain the connection or
        zoom requirement at the point of refusal.
      - Give explain cards and ranked spots an offline representation; until then they say
        clearly that they need a connection.
      - Keep the map visible beside the shortlist, and keep (and page through) the other
        candidates when one stand is selected.

- [~] **E8 — Finish stand planning as a hunter-side surface.** Habitat answers where an animal may
      be; stand planning pairs that habitat with a reachable vantage, visibility bearings, canopy,
      wind and an approach route. The first field-ready and quiet-approach slices are shipped.
      Remaining:

      - Rank directly inside complex saved-area polygons instead of ranking a bounding box and
        filtering afterwards.
      - Run the protected-area polygon check for each proposed stand.
      - Validate the eight-bearing canopy approximation against field or orthophoto observations.
      - Put the full stand reasoning and current wind verdict on the selected place card.

---

## B10. Fish & Hunt by the lake (N2, N5)

*Why together:* both start from a tapped lake — its depth soundings and its ranked shore — and
share the lake-register lookup. *Ships as:* backend + OTA (slow tests run: potential models).

- [ ] **Lake depth v2: vector soundings, not a low-res raster.** Replace the blurry NVE WMS
      with `DybdePunkt` and `DybdeKurve` from its ArcGIS REST service through the existing
      `arcgis-vector` path. Cache GeoJSON and render crisp data-driven labels and contours.
      Whole-coverage loading is practical because only 607 lakes are surveyed; the depth-free
      shore model remains the priority for the other ~266,000. Use lake-register
      `dybdekart='J'` to detect surveys instead of counting soundings.

- [ ] **Answer fishing potential per lake, not per framed area.** Keep all lakes visible, but let
      a tapped waterbody define the polygon whose shore spots are ranked and highlighted. Name
      the selected lake and retain the framed-view list as an “anything nearby” fallback.

---

## B11. Fish & Hunt — dates you can trust (N5)

*Why together:* the biological calendar and the legal calendar are shown side by side and must
stay separate; doing both at once settles that split, and E9 (B12) depends on the dated-rule
policy. *Ships as:* OTA (slow tests run).

- [ ] **Recalibrate the roe-rut calendar for Norway.** The current Central-European baseline puts
      peak rut on 24 July and late rut on 6 August, while the latitude adjustment can move it by
      at most a week. Re-anchor it in Norwegian observations and derive credible latitude and
      altitude shifts; keep this biological model separate from legal rules.

- [ ] **Replace generic legal disclaimers with useful, dated rules.** Surface tactical facts such
      as the 10 August rut-hunt opening and rifle-only constraint, then the later general season
      and shotgun allowance. Retire the no-dates test/guard as needed. Every quoted rule keeps an
      `asOf` date and source link so changes are visible.

---

## B12. Fish & Hunt — more species (N5)

*Why together:* E9 and E10 both extend the engine's target data and run the slow raster tests;
one `--slow` gate covers both. If E10's bank-den decision drags, ship E9 alone. *Ships as:*
backend + OTA.

- [ ] **E9 — Add five fish and five quarries as calibrated data rows.** The engine must continue to
      express targets as weights and bands rather than species-specific code. Add grouping to the
      target picker before expanding its current flat list.

      - Fish: harr, sjørøye, lake, sik and gjørs. Gjørs requires the Artskart presence gate; sik
        needs an honest coarse-model caption.
      - Quarry: jerpe, rugde, rødrev, ringdue and villrein. Villrein must be gated to the 24
        management areas; ringdue must not imply crop knowledge AR5 does not provide.
      - Calibrate each row with golden tests and follow the dated-rule/source-link policy (B11)
        rather than duplicating legal prose in model data.
      - Marine targets remain in N6 because they require a fourth surface, bathymetry and tides.

- [ ] **E10 — Model beaver along rivers, not as an area-hunt surface.** Rank bank kilometres using
      the river corridor, gradient and riparian vegetation; add SR16 tree species to `RiverInputs`.
      Start with dam suitability and published BRAT-style thresholds: 30/100 m vegetation buffers,
      a hard stop above 23% channel slope, and explicit acknowledgement that the 10 m feeding band
      is below the raster's resolution.

      - Decide whether bank-den habitat justifies NGU loose-mass data and its 4×4/16-request cell
        cost; otherwise ship dam habitat as the first honest mode.
      - Gate presence per cell with Artskart, parsing `CollectedDate` as `dd.MM.yyyy` and rejecting
        imprecise kommune-centre records (roughly >100 m precision).
      - Treat recent SSB harvest only as a coarse presence/opening proxy, never proof of current
        permission; kommune rules are not available as a national machine-readable list.
      - Keep the output in occupied bank length/colony terms rather than area pixels. Detailed
        engine and source rationale belongs in [FISH-HUNT-ENGINE.md](./FISH-HUNT-ENGINE.md) and
        [DATA-SOURCES.md](./DATA-SOURCES.md).

---

## B13. Android surfaces and accessibility

*Why together:* DR6 restructures every primary Android sheet, and the accessibility baseline
touches the same sheets' semantics and hit areas — doing them apart means visiting each sheet
twice and running two full regressions. Do not combine with DR2. *Ships as:* OTA.
`DR` labels come from the [2026-08-31 architectural review](./reviews/2026-08-31-dan-abramov.md);
what it found must be preserved is in ARCHITECTURE.md → *What stays as it is*.

- [ ] **DR6 — Give Android one primary-surface state instead of independent sheet booleans.**
      Define a platform-specific `PrimarySurface` union with payload-bearing variants for menu,
      search, Explore, Collections, Layers, Settings, and other mutually exclusive
      idle-map destinations. Keep navigation, transient prompts, and cards separate where they may
      genuinely coexist.

      - [ ] No mutually exclusive primary sheet has its own `*Open` boolean.
      - [ ] Deep links and async completions open surfaces through the same coordinator as taps.
      - [ ] Settings section and focused-record identities live on the relevant union variants.
      - [ ] Android regression coverage proves switching between every primary surface leaves
            exactly one visible.

- [ ] **Set an interaction-accessibility baseline for both web and Android.** At 390×844, most web
      controls are below comfortable touch sizes. Standardise 44 CSS px / 48 dp hit areas,
      visible keyboard focus and accessible names/state. Complete combobox and dialog semantics,
      add keyboard/touch alternatives to drag-only reordering, and cover the baseline with axe,
      keyboard tests and a TalkBack spot-check list. Route stops became drag-only on Android in
      v0.222.0 (the ▲/▼ buttons gave way to a handle, matching web), so the planner's stop list
      is now the most-used place without a non-drag alternative — give `ReorderableList` rows
      TalkBack move-up/move-down `accessibilityActions` and the web rows a keyboard equivalent.

---

## B14. Large imports off the UI thread (DR5)

*Why together:* one seam, its checklist is the batch. *Ships as:* OTA, or native if Android
gets a native background path.

- [ ] **DR5 — Move large library transfers behind a bounded asynchronous background seam.** Move
      GPX/KML/KMZ parsing, statistics, backup recognition, archive expansion/construction, and
      compression out of React orchestration and off the UI/JS thread where the platform permits.
      Keep file picking/saving platform-specific and return domain import operations to storage.
      Make Android's track cache persist across track-array changes and invalidate by content
      version.

      - [ ] Add realistic large and high-expansion-ratio fixtures before choosing limits.
      - [ ] Bound input bytes, expanded archive bytes, entry count, and per-entry size.
      - [ ] Report progress and support cancellation without leaving partial records or empty
            destination folders.
      - [ ] Keep web interaction responsive during the large-file fixture; give Android an
            equivalent background/native path or a measured cooperative fallback.
      - [ ] Simplify display geometry where profiling shows it is needed.
      - [ ] Remove synchronous zip primitives and file-format parsing from `useUserData`.
      - [ ] Change coarse full-list refreshes only where profiling proves they are material.

---

## B15. The Ally-X worker takes the heavy jobs

*Why together:* all three put work on the same worker behind one health gate and one-session
lock; the Great Britain basemap is the tile-job mode's first customer and finishes DR7's
Scotland pack. *Ships as:* host (+ CI workflow change).

- [ ] **Align the Ally-X APK build's Valhalla ABIs with its x86_64 candidate.** The worker
      requests x86_64, but the Valhalla library module still builds ARM64 too and fails on its
      missing `valhalla-arm64-v8a/lib/libvalhalla.a`. Respect the candidate ABI selection or
      provision the matching prebuilts; keep release signing on this host. Until then, use the
      local APK builder. Failure details are in `apps/android/e2e/README.md`.

- [ ] **Run CPU-bound batch jobs on the Ally-X worker — first-time and refresh tile builds.**
      The Windows worker (`~/projects/tooling/sysadmin/ally-x-worker`, 8 cores / 16 threads, WHPX)
      already takes the Android regression from SOYO, behind a health check, a one-session lock
      and a "fall back only before anything ran" rule. Planetiler is the next customer:
      `build-basemap.sh` caps it at 2 of SOYO's 4 cores and 6 GB, so a first build (Great
      Britain for the Scotland pack; any new region) takes hours. Add a `job` mode to the worker
      client that copies inputs to `C:\soyo\work`, runs one command under the same lock and health
      gate, and copies outputs back, then let the tile scripts use it when the worker is healthy
      and fall back to the local container otherwise — including scheduled night refreshes, which
      must not wait on a sleeping or busy handheld.

      - Provenance must survive the move: the tile archive records the tiler by the
        digest pinned in `infrastructure/tools.json`, so the worker needs the matching Planetiler
        jar pinned the same way (it already has a pinned JDK 21), not "whatever is newest".
      - Memory is the constraint there, not CPU: the Ally-X has 16 GB with ~7 GB free, so size
        `-Xmx`/threads from its health report, and refuse a Europe-scale area it cannot hold.
      - SOYO keeps the authoritative outputs; the worker's copy is disposable, like its AVDs.
      - **First job — DR7's Scotland pack:** it needs `tiles/great-britain.pmtiles`
        (`build-basemap.sh great-britain`). Routing is ready: the graph rebuilt 2026-09-08, with
        `admins.sqlite` back in place, covers the British Isles (Edinburgh→Glasgow routes).
        Measure this build on both hosts before switching the default.

- [ ] **Run CI's build-and-test job on the Ally-X.** Every push spends CI time on SOYO's 4-core
      N150 (`npm ci`, `test:all`, image build), and the load it causes is behind most local-AVD
      flakes. Time one run on the worker before committing to it. Shape:

      - forgejo-runner + Docker inside WSL2 on the worker, under its own runner label.
      - Split `.forgejo/workflows`: build, test and push the image to the Forgejo registry on the
        worker; a small deploy job stays on SOYO (`docker compose up` must run here).
      - Fallback is the hard part: Forgejo has no "prefer this runner", and the handheld may be
        asleep, on battery or gaming. A push must still deploy when it is away, e.g. a SOYO job
        that takes over when the worker's job has not started within a few minutes, or a health
        check before the job is offered — never a push that stalls until the handheld wakes.
      - Share the worker's health gate and one-session lock with the Android regression and the
        tile-build `job` mode above, so CI, emulator and Planetiler never fight over its 16 GB.
      - Candidate after tiles: release APK builds (Gradle + clang, load ~16 on SOYO), which
        would need Node, the NDK and the signing keystore on the worker — weigh that secret's
        placement before doing it.

---

## B16. Marine — shoreline fishing (N6)

*Why together:* one new potential surface, scoped as a whole. Starts only once the two data
questions below are answered. *Ships as:* backend + OTA + offline packs.

- [ ] **Add shoreline fishing as a fourth potential surface.** Fish & Hunt must distinguish
      “not modelled here” from “nothing promising” at the coast. Cover at least torsk, sei, lyr,
      kveite and saltwater sjøørret; keep skarv as a later target on the same marine inputs.

      - First prove Dybdedata2 redistribution and identify a nationwide tide/current source.
      - Model bathymetry, drop-offs, points, skerries, sund and current seams; tide makes this the
        first potential surface where timing can dominate structure.
      - Scope tiles, ranking, explanations and Android offline packs together. Nautical charts,
        harbours and tide/current may also ship as independent catalog layers.
      - Calibration notes remain in [shore-fishing-saltwater.md](./notes/shore-fishing-saltwater.md).

---

## Waiting on someone else

Not in a batch until the blocker clears; when it does, triage the item into one.

- [ ] **Live grooming status — blocked on data access.** Colour `piste:type=nordic` tracks by
      time since grooming (for example under 2 h, under 24 h). Checked 2026-11-23: Skisporet is
      now Sporet, whose grooming reports sit behind a private, undocumented API with no open
      licence (DATA-SOURCES.md). Needs a data agreement with Sporet (Skiforeningen) first.
      Season-bound: worth it only before April.

- [ ] **Live traffic from NPRA's successor travel-time service.** v0.256.0 removed the Traffic
      flow layer and the "+N min traffic" ETA correction because `TravelTimeData` and
      `PredefinedTravelTimeLocations` are phased out from November 2026 (DATA-SOURCES.md →
      *Corridor travel times*). When Statens vegvesen publishes the replacement, probe its
      coverage and shape, then decide whether either feature comes back; the old implementation
      is in git history.

- [ ] **Garmin courses on the watch, not just in Connect.** Garmin exposes no per-device course
      list we have found; the live Epix bridge returns its device entry, but its device-message
      list currently has only software updates. Atlas remembers successful sends and flags later
      edits, while watch inventory remains unverified. Investigate a readable device inventory
      before promising "on your watch" badges. Watch-saved locations remain unavailable through
      the Connect bridge; Garmin Explore GPX import is manual until a readable sync path is
      proven. Replacement/sync findings (v0.255.0) are in [ARCHITECTURE.md](./ARCHITECTURE.md).

## Later

- [ ] i18n (English + Norwegian). DATEX message texts may not be translated under NLOD, so some
      strings remain Norwegian; see [DATA-SOURCES.md](./DATA-SOURCES.md).
