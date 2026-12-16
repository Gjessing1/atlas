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

- **Android bug:** Tapping a `geo:` link in another app launches Atlas, but the location search
  only runs after tapping the link a second time. Run the search on the first tap, including
  when Atlas starts from a closed state.

- Web map attribution: move MapLibre's attribution control to the top-right corner and start it
  collapsed (just the ⓘ toggle). MapLibre 5's `compact` mode opens expanded on load and only
  collapses on the first drag, and the stock control starts with an empty style, so it needs an
  explicit collapse once the real style's attribution arrives. Check it against App's top-right
  button grid in Playwright (desktop and ≤640 px).

- Waterway flow chevrons trust OSM line direction blindly; a stream digitised upstream draws
  backwards arrows. Terrain already decides direction for the river model (`orientDownstream`
  on Elvenett) — check OSM waterways the same way (DTM at both ends) in the tile build, or at
  least report the mismatches.
- Submarine landslides: NGU MarinGeofarerWMS publishes an *Undersjøiske skred* group (slides and
  slide scarps on and under the seabed, Ov/Reg/Det scale bands) that no catalog row draws — a
  Curiosities row of its own, found by the 2026-11 register audit (DATA-SOURCES.md).

---

## Fish & Hunt — shore and freshwater field checks (N6)

*Ships as:* field validation first. The coastal pilot covers a few Outer Oslofjord shores.

- [ ] **Walk the coastal pilot sites.** Check the casting positions and actual approaches at
      Tollstranda, Åsgårdstrand and Klokkertangen. Compare current speed and direction at
      Larkollsundet with local observations before using currents in ranking.
- [ ] **Field-check the lake and river shortlists near Oslo and Asker.** Use Semsvannet
      (digital contours) and Dikemark's Verkensvannet (shore model, scanned survey only) as
      the lake comparison. Choose a locally fishable river reach and compare the mapped
      picks with fishable banks and actual walk-ins.

---

## B11. Fish & Hunt — beaver along rivers (N5)

*Why together:* one model. E9 (the ten added rows) shipped in v0.296.0 without it, because E10
turned out to need a new surface kind rather than a new row. *Ships as:* backend + OTA, with a
`--slow` gate.

- [ ] **E10 — Model beaver dam habitat along rivers, not as an area-hunt surface.** Decided
      2026-12-16: **dam habitat is the first mode.** Bank dens would need NGU loose-mass data at a
      4×4/16-request cell cost for a signal (the 10 m feeding band) below the raster's
      resolution; revisit only after dam mode has been checked in the field.

      - **The blocker found while starting it:** every `hunt`-vocabulary surface is routed into
        stand planning (sight lines, wind, the stand board, `mode: 'stands'` in `index.ts` and
        `useBestSpots`). A beaver layer is neither a fishing surface nor a stand plan, so it needs
        a third, habitat-only vocabulary (legend words, spot mode, both clients' panels) or an
        explicit "no stands" flag on the model — decide that first, then build the model.
      - Model: rank channel reaches from the river corridor (reuse `buildChannels` /
        `paintDischarge` from `backend/src/potential/river.ts`), with SR16 tree species added to
        `RiverInputs`; BRAT-style terms — deciduous share in 30 m and 100 m buffers, a dam-capable
        gradient band with a **hard stop above 23 %**, and a stream-size band (large rivers hold
        bank dens, not dams). Say plainly that the 10 m feeding band is below resolution.
      - Gate presence per cell with Artskart (`Castor fiber`, taxon **31052**); the existing
        loader already rejects records coarser than 100 m and parses `dd.MM.yyyy`.
      - SSB 14380 code **`18`** (bever), p90 **30** over 71 kommuner (2024-25), as a coarse
        presence/opening proxy only — never proof of current permission; kommune rules have no
        national machine-readable list.
      - Report occupied **bank length** (km of dam-capable channel), not area pixels.

---

## Fish & Hunt — ground-level stand visibility (N5)

*Ships as:* field validation first. Any model correction can ship with a potential-model release.

- [ ] Check the model at eye level through forest edges and narrow gaps, including low vegetation
      and trunks beneath canopy. Record false-open and false-closed observations separately.
      The aerial footprint comparison is recorded in [FISH-HUNT-ENGINE.md](./FISH-HUNT-ENGINE.md).

---

## B12. Android surfaces and accessibility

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

## B13. Large imports off the UI thread (DR5)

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

## B14. The Ally-X worker takes the heavy jobs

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

## B15. Marine — shoreline fishing (N6)

*Why together:* extend the Outer Oslofjord pilot to the coast after its field checks.
*Ships as:* backend + OTA + offline packs.

- [ ] **Add shoreline fishing as a fourth potential surface.** Fish & Hunt must distinguish
      “not modelled here” from “nothing promising” at the coast. Cover at least torsk, sei, lyr,
      kveite and saltwater sjøørret; keep skarv as a later target on the same marine inputs.

      - Verify coast-wide depth and tide coverage and the resolution of any current source
        used for ranking. Check the depth data chosen for offline packs.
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
