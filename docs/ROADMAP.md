# Roadmap
What is still to do, grouped into **batches that ship together**. **Remove an item when it
ships:** shipped work lives in git, anything data-source-shaped is recorded in
[DATA-SOURCES.md](./DATA-SOURCES.md), and a rule the code must keep obeying moves to a design doc
first — [ARCHITECTURE.md](./ARCHITECTURE.md), [TRANSIT.md](./TRANSIT.md),
[NAVIGATION.md](./NAVIGATION.md), [BOAT.md](./BOAT.md), [FISH-HUNT-ENGINE.md](./FISH-HUNT-ENGINE.md).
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
  before starting work on it. Something only a trip outdoors can settle goes in `docs/TESTING.md`
  (local), not here. Other docs: [README.md](./README.md).

## Inbox — untriaged

- Waterway flow chevrons trust OSM line direction blindly; a stream digitised upstream draws
  backwards arrows. Measured 2026-12-24 on 1,990 random waterways over 200 m, with Kartverket's
  terrain at both ends: 23 (1.2 %) clearly run uphill (over 3 m), about 1 % of streams and 4 % of
  rivers, so some 6,000 of 503,000. Turning them in the tile build (as `orientDownstream` does for
  Elvenett) needs a national terrain model on this host; worth it only if one is there anyway.
- A web page restored from the back/forward cache once showed no Collections content for 30 s after
  the other window closed (`persistence.spec.ts` "a BFCache page hands storage over", 2026-12-22,
  one failure in about 40 runs of v0.301.1, none in 8 of v0.301.0). Not reproduced; save the page
  snapshot when it recurs.

---

- Fish & Hunt takes about 400 MB more memory on Android than the plain map, the fishing layer itself off
  (measured 2026-12-26 on the test emulator: 215 MB, then 526 to 620). It loads two whole-country files, lake
  depths (5.5 MB, fetched twice) and Statskog hunting areas (4.5 MB). Fetch once, and only what the view needs.

## Batch 1 — Rivers: the same look as the lakes

*Why together:* one surface, one kind of check. *Ships as:* backend + OTA.

- [ ] **Check the river fishing surface for the problems the lakes had.** Rivers still use the four
  stepped colours, a tint over all low water, a red like the danger layers' and one ranking per
  ~10 km cell. Start with screenshots, before changing anything: Åroselva, one large river, one small
  stream, and two rivers of different quality in the same cell, at z12, z14 and z16. Look for blocky
  edges, isolated specks, a river left uniformly "Quiet" by a better one nearby, colour jumps where
  cells meet, and hotspots joined across land between two bends.
- [ ] **Fix what the check finds,** reusing the lake heatmap (`packages/potential/src/local.ts`) with
  the river, or a stretch of it, as the unit compared with itself. Smooth along the channel only.
- [ ] Look at the shore-fishing surface for the same faults while the screenshots are being taken.

## Batch 2 — Fishing: the method, and a better calendar

*Why together:* both change the score, so both belong in the target string or the cache path
(`variantAt`) and in the card. *Ships as:* backend + OTA.

- [ ] **Fishing method in the score:** the bank or a boat only decides which spots are listed today. Boat and
  ice fishing should also change the score. High potential must never read as safe ice, and neither must the
  absence of a weakened-ice warning.
- [ ] **Automatic season per species and place.** It follows the calendar month for the whole country,
  while spring comes later in the mountains and in the north. Never present a depth band as a universal
  rule.
- [ ] **The wind on the lake.** Food drifts to the bank the wind blows towards, and the card names no bank.
  `wind-fetch` has weights for zander and is never computed; use it from the forecast, or remove it.

## Batch 3 — Fishing: compare lakes, and the rest of the card

*Ships as:* backend + OTA.

- [ ] **Which lake to visit:** compare the lakes in view by overall quality, kept apart from the colours
  inside each lake, with how much data each verdict rests on.
- [ ] **The reasons for rivers, the shore and game in Norwegian.** The lake card has them; the shortlist
  and the other surfaces still get English sentences from the server.
- [ ] **Accessibility:** a heatmap that can be read without telling its colours apart.
- [ ] **Check the lake model against real catches.** Its depth estimate is checked against surveyed lakes.
  Where fish take is not: open records place a catch within 100 m at best, too coarse inside a lake. The
  catch log below would be the first real test.
- [ ] **A catch log:** date and time, place, species, method, depth, bait, how long, how many, notes and
  photos. A session without a catch counts too, or the log only shows where people fish. Optional, private
  by default and exportable. It never adjusts the shared model by itself.
- [ ] **Plain words for what a tap reads from other layers.** Under the fishing card a lake shows the source's own
  field names ("navn", "maksdyp", "ekv_m"). Every layer with `identifyFields` needs a name for each, in both
  languages, and units.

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
      *Corridor travel times*). Checked 2026-12-24: no successor is named or listed, and the old
      feed still answers. When Statens vegvesen publishes the replacement, probe its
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

- [ ] **Norwegian for what the server and the phone's own code write.** The apps speak Norwegian
      since v0.316.0. Still English: the reasons and notes in Fish & Hunt (`packages/potential`),
      composed sentences on tapped map layers beyond tides, sea marks and road surfaces
      (`serverSentences.ts`), the detail column under Settings → System, and the commute widget's
      board. Send the parts and let the app word them, as `docs/ARCHITECTURE.md` describes.
      Native Android texts (widget frame, picture-in-picture, the trip, transit and anchor
      notifications) need Android string resources and therefore an APK.
