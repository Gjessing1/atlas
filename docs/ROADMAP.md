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

- Waterway flow chevrons trust OSM line direction blindly; a stream digitised upstream draws
  backwards arrows. Terrain already decides direction for the river model (`orientDownstream`
  on Elvenett) — check OSM waterways the same way (DTM at both ends) in the tile build, or at
  least report the mismatches.
- Artskart publishes no precision for about 77 % of gjørs records (2,531 of 3,276, 2026-12-21).
  The loader now keeps that as unknown, but the gjørs lake gate still accepts such records as
  precise. Decide whether they are good enough to say a lake holds gjørs; rejecting them would
  blank most gjørs lakes.
- Submarine landslides: NGU MarinGeofarerWMS publishes an *Undersjøiske skred* group (slides and
  slide scarps on and under the seabed, Ov/Reg/Det scale bands) that no catalog row draws — a
  Curiosities row of its own, found by the 2026-11 register audit (DATA-SOURCES.md).
- A web page restored from the back/forward cache once showed no Collections content for 30 s after
  the other window closed (`persistence.spec.ts` "a BFCache page hands storage over", 2026-12-22,
  one failure in about 40 runs of v0.301.1, none in 8 of v0.301.0). Not reproduced; save the page
  snapshot when it recurs.
- At 1280 × 720 the web planner's half-height panel covers the elevation chart's ✕, so the chart cannot
  be closed there. `planner.spec.ts` "map planner adds, inserts, drags…" fails on it every time, in
  v0.301.1 too (2026-12-23).
- Ice observations should show the report's pictures. They are often part of it: 37 of the 60 newest
  ice reports had some (2026-12-23). Regobs sends them in the search answer we already fetch
  (`Attachments`: thumbnail to original, caption, copyright); the backend drops them today. Web and
  Android: thumbnails in the card, full size on tap, with the photographer credited.

---

## B20. Nearby public transport, by stop and direction

*Why together:* one new data shape (stops → line and direction → departures) feeds the place card,
the full sheet and the route view.
*Ships as:* backend + OTA.

The aim is to show where to board, which way a service goes, when the next one leaves and where it
ends up, without filling the place card with a timetable. Android and web both.

- [ ] **Nearby stops.** Several relevant stops around the *selected place*, never the phone's
      position. Platforms are grouped under their stop, with name, distance and estimated walking
      time, and more stops can be loaded.
- [ ] **Departures grouped by stop, line and direction.** Opposite directions stay separate, and a
      line number alone never decides a group. Each entry has the line badge in the operator's
      colours, headsign, platform, next departure as relative time (“Now”, “4 min”) and the following
      ones as small text. No operator names or live labels on every row; a subtle mark tells live
      from scheduled; a disruption is a small icon that opens the full message.
- [ ] **Compact place card.** At most five entries, the relevant nearby ones first, no scrolling
      inside the card, and “View all departures” opens a dedicated sheet.
- [ ] **Route view.** Tapping an entry opens a route sheet and draws on the map: the exact boarding
      platform, the walk there from the place, the service's real geometry onwards with its direction
      of travel, and selectable stops. The sheet has later departures, the stop sequence and
      disruptions. The camera allows for the sheet, and Back returns to the place card as it was.
- [ ] **Data rules.** Entur stop, quay, service-journey and journey-pattern ids; never straight lines
      between stops as if they were the route; missing live times, platforms or geometry degrade
      quietly; refresh while open without moving the scroll or the navigation.

---

## B18. Faster, clearer test failures

*Why together:* one safety net, wanted before B19 moves code around.
*Ships as:* host.

- [ ] **Split the device regression into independent scenarios.** It is one long sequence, so an
      early failure hides everything after it and costs a full rerun. Give each scenario its own
      preloaded data, a way to run it alone and its own result, and keep typing only where typing
      is what is tested. A publish still requires every scenario to pass.
- [ ] **Component tests in the gate.** The web app has no unit tests, and its browser tests run
      only by hand. Start with the place editor, the folder picker, search and the Back order.
      Text that is laid out but not drawn, like the blank folders, still needs a device or a
      screenshot check.

---

## B19. Split the app shells

*Why together:* the same kind of change with no new behaviour, so one regression covers it.
*Ships as:* OTA.

- [ ] **Split both `App.tsx` files by feature.** Android's main component is about 2,350 lines and
      its file changed in 98 of the 300 commits before 2026-12-22; web's changed in 89. Give
      navigation, satellites, transit and place selection their own modules that own their state,
      with shared logic in `app-hooks`. One feature at a time, behaviour unchanged.
- [ ] **Split `apps/web/src/index.css`** (10,200 lines) into a file per surface, beside its
      component. Keep the cascade order, and compare screenshots in light and dark.

---

## B15. Marine — shoreline fishing (N6)

*Why together:* extend the Outer Oslofjord pilot to the rest of the coast.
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
