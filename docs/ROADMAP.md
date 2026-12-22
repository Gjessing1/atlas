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

---

## B16. Everyday friction and groundwork

*Why together:* small fixes seen in daily use, plus cheap groundwork the next batches lean on.
*Ships as:* backend + OTA.

- [ ] **Folder names show in every folder picker (Android).** Editing a place shows some folder
      chips blank: the chip is wide enough for the name, but only 📁 is drawn. Probably the name
      wraps to a second line the chip has no height for; not reproduced yet. The same chip code is
      copied in `ItemEditor`, `FavoritesSheet` (import) and `RoutePanel` (save). Replace all three
      with one shared hierarchical folder picker, which B17 reuses, and check it with long names
      and bold or enlarged system text.
- [ ] **"Show more" at the bottom of recent searches,** on both clients. Show a short list first
      and expand in place. Only 8 are stored today (`MAX_RECENT_SEARCHES`), so the stored list has
      to grow too. It stays device-local, and Clear still removes everything.
- [ ] **Android Back returns to the burger menu.** Collections, Settings, Explore, Layers, Weather
      and Measure opened from the menu go back to it on system Back, then to the map. Inside a
      Settings section, Back goes to the Settings list first; today it closes the sheet. A sheet
      opened from a link, a search result or the map still goes back to the map, and closing with
      ✕ or a downward drag always does.
- [ ] **Fewer categories in the layers quick switcher,** on both clients. The catalog has 16
      headings, several with one layer, and *Potential (derived)* sits apart from *Hunting*.
      Suggested nine:
      - Fish & Hunt: Potential, Hunting
      - Travel: Driving, Public transport, Amenities
      - Weather & sky: Weather, Sky
      - Terrain & geology: Terrain, Geology, Hazards
      - Nature & property: Nature, Property
      - Water & depth, Trails, History and Imagery stay as they are

      The Layers panel uses the same headings. Layer ids, saved choices and which profile offers a
      layer do not change, and derived layers stay marked as modelled.
- [ ] **React hooks lint rules in the gate** (`rules-of-hooks`, `exhaustive-deps`), which are
      missing today. A trial run on 2026-12-22 gave 70 warnings over both apps and `app-hooks`;
      those read looked mostly deliberate or harmless. Fix or explain each one, then make the
      rules errors.
- [ ] **Trim `AGENTS.md` to rules and pointers.** It is 25 KB, read every session, and carries
      outdated timings beside newer ones. Move timings and incident history to
      [OPERATIONS.md](./OPERATIONS.md) or the e2e READMEs without losing a rule.

---

## B17. Edit place redesign

*Why together:* one surface, and the icon change reaches the editor, the pins and the place cards.
*Ships as:* backend + OTA.

Today every option is on screen at once, so changing a name or an icon means scrolling past all of
them. Redesign around Material 3 with progressive disclosure: the sheet shows current values, and
each row opens its own picker. Mockups (local only):
[top](./notes/edit-place-mockup-top.jpg), [bottom](./notes/edit-place-mockup-bottom.jpg).

- [ ] **Shared Android buttons, chips and list rows.** Button styles are defined in 17 files and
      chip styles in 9. Build the shared parts for this sheet, then replace the copies.
- [ ] **The sheet.** A header with icon, name (edited in place) and coordinates; *Appearance* with
      Icon and Colour; *Organisation* with Collections and Tags; then Address and Notes rows.
      - Colour: small swatches in one row, a check mark on the selected one. The mockup shows seven
        and `PLACE_COLORS` has nine; places already using the other two keep their colour.
      - Collections: the row shows the path ("Outdoor activities / Walking") and opens the picker
        from B16. A place still belongs to one folder.
      - Save stays anchored at the bottom at every scroll position and above the keyboard.
      - Delete is a quiet red text action that asks first, away from Save.
      - Tracks use the same editor without icon, colour and address. Web gets the same structure
        but keeps saving each field as it changes.
- [ ] **Lucide icons for saved places.** Replace the emoji grid with the searchable
      `LucideIconPicker`, adding categories and recently used icons, and use the same icons in
      quick actions and place cards. Pins must draw either kind (Android from baked bitmaps),
      existing emoji keep working, and a phone on an older version must still show a pin.
- [ ] **Lucide icons for folders.** Folders have no icon at all today: a new synced column.
- [ ] **Tags show only what is assigned,** each with a remove button. Add opens a searchable list
      of existing tags with an option to create one.
- [ ] **Readable tag names everywhere.** Never show identifiers such as `kayaking_v2` or
      `skating_ws`. `garminTypeLabel` covers most of it but not `_v2`, and the editor shows raw
      tags. Change only the label: the stored tag drives Garmin matching and filters, and a tag
      the user typed is shown as typed.

---

## B18. Faster, clearer test failures

*Why together:* one safety net, wanted before B19 moves code around.
*Ships as:* host.

- [ ] **Split the device regression into independent scenarios.** It is one long sequence, so an
      early failure hides everything after it and costs a full rerun. Give each scenario its own
      preloaded data, a way to run it alone and its own result, and keep typing only where typing
      is what is tested. A publish still requires every scenario to pass.
- [ ] **Component tests in the gate.** The web app has no unit tests, and its browser tests run
      only by hand. Start with the B17 editor, the folder picker, search and the Back order.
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
