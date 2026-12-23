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
- A web page restored from the back/forward cache once showed no Collections content for 30 s after
  the other window closed (`persistence.spec.ts` "a BFCache page hands storage over", 2026-12-22,
  one failure in about 40 runs of v0.301.1, none in 8 of v0.301.0). Not reproduced; save the page
  snapshot when it recurs.
- Let the publish scripts accept a recent full device pass instead of repeating it (about 12 min).
  Only when every scenario passed in one run, on the same APK (SHA-256) and the same source; a
  partial (`--only`) or failed run never counts, and anything else runs the regression as today.
- Skarv as a hunting target on the shore surface's inputs (sea chart, skerries, sounds). It needs its
  own season, permission and protected-area rules, so it is not a row in the fishing table.
- Check the shore fishing weights in the field: a few evenings with catches and blanks noted against
  the ranked spots, for sjøørret and lyr first. Notes in
  [shore-fishing-saltwater.md](./notes/shore-fishing-saltwater.md).

---

## Batch 1 — The chart alone, and offline

*Why together:* all of it is the Nautical chart layer. *Ships as:* backend + OTA; native only if the
offline copy needs it.

Aim of batches 1–4: a strong second screen on a slow boat by summer 2027, beside a plotter or app with
updated charts.

- [ ] **Three switches on the chart**, on the map while it is on and in its layer row. Each works on its
      own and is remembered:
      1. **Kartverket official** — the chart exactly as printed. With the other two off, nothing is
         drawn on it and a tap adds nothing.
      2. **Layers** — other agencies' and Kartverket's own data on top, as published: speed zones,
         anchorages, tide times, later lights and notices. Off and on again brings back the same set.
      3. **Atlas explanations** — everything Atlas makes or writes itself: notes, interpretations such as
         "Rising until", later the depth shading and hazard marks from batch 3.

      Tap cards follow the same split and name the source. A sounding alarm has its own switch, so
      hiding clutter never silences one.
- [ ] **Remove the "Not for navigation" text** from the Nautical chart layer, and add no such warning to
      later boat features (owner's decision). Notes that say what the data does or does not hold stay,
      under Atlas explanations.
- [ ] **Offline chart for a chosen area**, with the date it was fetched, an "older than 14 days" notice
      (Kartverket's update rhythm) and a one-tap refresh. First settle the terms: the catalogue says
      open with no conditions, the WMS itself says "Norge digital"/copyright. Copy an area at a rate the
      service accepts, never the whole coast.

## Batch 2 — Boat mode

*Why together:* one on-the-water screen over the position and route code. *Ships as:* OTA.

- [ ] **Boat screen:** speed in knots, course over ground, distance in nautical miles, a line showing
      where the present course leads, course-up or north-up, screen kept on.
- [ ] **Hand-drawn sea routes** that never snap to roads: legs with bearing and distance, arrival time
      from a set cruising speed, next-point guidance, off-line distance. Saved, synced and exported as GPX
      like other routes.
- [ ] **Anchor alarm:** drop point and radius, sounding with the screen off, and a clear warning when the
      position is lost or too coarse to trust.
- [ ] **Man overboard:** one button that marks the spot and shows bearing and distance back.

## Batch 3 — Shallow water

*Why together:* one local copy of Kartverket's open depth data and one draft setting. *Ships as:*
backend + OTA. Needs the boat's draft and home waters.

- [ ] **Depth data Atlas can read**, per area and offline: depth areas, contours, soundings, rocks and
      wrecks (CC BY 4.0, updated weekly), with its date shown.
- [ ] **Shading from the boat's draft plus a margin.** Depths are at chart datum; the tide is shown beside
      them and never quietly added to make water look deeper.
- [ ] **Survey quality on the map** and in the tap card, so old or missing surveys show. Unsurveyed water
      is unknown, never safe.
- [ ] **Warnings ahead and along a drawn route:** shallow water, rocks and wrecks within a set distance.
      No warning must read as "nothing found in this data", not "clear".

## Batch 4 — What is happening at sea

*Why together:* live or changing sea information, each a layer or a line in the route summary. *Ships
as:* backend + OTA.

- [ ] **Chart corrections and warnings** from Etterretninger for sjøfarende: temporary and preliminary
      notices, corrections, firing exercises, warnings. On the map and along a route.
- [ ] **Lights and marks to tap:** Kystverket's lights with sectors, leading lines, buoys and beacons.
- [ ] **Sea weather along a route:** wind, waves and current at the time the boat gets there, plus
      Kartverket's areas with dangerous waves and which wind sets them off.
- [ ] **Speed limit where the boat is**, on the boat screen, with a notice when over it. A blank area
      says "none registered".
- [ ] **Ship traffic** from the open AIS feed (free, needs a BarentsWatch client; key on the server only).
      It omits leisure craft under 45 m and fishing boats under 15 m; the layer says so, and it gives no
      collision warnings.
- [ ] **Guest harbours** with berths, fuel, water and shore power. Measure OSM's marinas first;
      Kartverket's harbour data is non-commercial and covers only the larger ports.
- [ ] **Den norske los** (Kartverket's pilot guide) for the place tapped.
- [ ] **Kystverket's reference routes** as an optional layer, labelled as made for ships of 70–150 m.

---

## Waiting on someone else

Not in a batch until the blocker clears; when it does, triage the item into one.

- [ ] **Electronic chart data (vector) — needs an agreement.** Kartverket's data for plotters and mobile
      devices is updated daily and may be used for leisure navigation, but only under an agreement
      through Primar. Price, and whether a private project qualifies, are unknown.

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
