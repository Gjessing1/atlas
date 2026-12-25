/** Map profiles: the per-activity map setup (travel mode + offered overlays). */

import { tr } from './i18n/index.js';
import type { LayerMeta } from './layers.js';

/**
 * A curated activity profile: what the user is doing on the map right now.
 *
 * Deliberately a short fixed list, not a settings tree — the point is a one-tap
 * switch. A profile chooses the *default* travel mode for new routes and which
 * overlays start on; the route planner still shows every travel mode and the
 * layer switcher every layer, so a profile never traps the user.
 *
 * `routing` stays a plain string for the same reason `RoutePlanState.profile`
 * does: core knows nothing about the routing engine, and the app narrows it
 * with `isRoutingProfile` before any request goes out. `null` means the profile
 * expresses no opinion (Explore) or the engine has no matching costing (Ski).
 */
export interface MapProfile {
  id: string;
  label: string;
  /**
   * The built-in profile this one behaves as: its cartography, layer tags,
   * default overlays and travel mode. A built-in is its own base; a custom
   * profile (`CustomMapProfile`) borrows everything but its name, icon and the
   * layer choices the user gives it.
   */
  base: string;
  /** Key into `MAP_PROFILE_ICONS`, which each client maps to its own glyph. */
  icon: MapProfileIcon;
  /** Set on a user-made profile, which can be renamed and deleted. */
  custom?: boolean;
  routing: string | null;
  /**
   * Further travel modes this profile is the map for, besides `routing`. Hike &
   * Run defaults new routes to the hike costing but is just as much the map for
   * a run, so navigating with `run` must not switch it away.
   */
  alsoRouting?: string[];
  /**
   * `LayerMeta.profiles` tags this profile leads its layer list with (every
   * layer is offered everywhere — see `layerIsContextual`). Kept explicit rather than
   * matching on `id`, because the two vocabularies genuinely differ — the
   * hiking layers are tagged `hiking` while the travel mode is `hike`, and
   * `bike` lining up on both sides is a coincidence, not a rule.
   */
  layerTags: string[];
  /**
   * Layer ids that start **on** when this profile is picked, until the user
   * says otherwise. A hiker who switches to Hike wants the trail network there
   * without a second tap through the panel — the whole point of the profile.
   * It is only a *default*: an explicit toggle (which records `{on:false}`) is
   * always respected, so this never fights the user's own choice.
   */
  defaultLayers?: string[];
  /**
   * Opacities this profile starts its layers at, where the catalog's own would drown what the
   * profile is for. A default like `defaultLayers`: the user's own setting wins.
   */
  layerOpacity?: Readonly<Record<string, number>>;
  /**
   * A standing caveat about what this profile's map can and cannot tell you,
   * shown above its layer list. Not a coverage note (that belongs on the layer
   * that has the gap) but a statement about the *domain* — the case it exists
   * for is Fish & Hunt, where the honest thing to say is that no map grants
   * permission to hunt or fish.
   */
  note?: string;
}

export const MAP_PROFILES: readonly MapProfile[] = [
  {
    id: 'explore',
    label: tr('Explore'),
    base: 'explore',
    icon: 'compass',
    routing: null,
    // Explore sees every general-purpose layer; the tag adds the few that are
    // its own (Day & night) without offering them to Drive or Ski.
    layerTags: ['explore'],
  },
  {
    id: 'drive',
    label: tr('Drive'),
    base: 'drive',
    icon: 'car',
    routing: 'car',
    layerTags: ['driving'],
    defaultLayers: ['traffic', 'speed-cameras'],
  },
  {
    id: 'bike',
    label: tr('Cycle'),
    base: 'bike',
    icon: 'bike',
    routing: 'bike',
    layerTags: ['bike'],
  },
  {
    // One profile for both since v0.278.0: a run and a hike read the same map —
    // the trail network, footpaths, terrain — and keeping two near-identical
    // entries only made the switcher longer. The id stays `hike` so every stored
    // choice and layer state of the larger group carries over; a stored `run`
    // resolves here through `LEGACY_PROFILE_ALIASES`. The planner still offers
    // both costings — only the default for a new route is hike.
    id: 'hike',
    label: tr('Hike & Run'),
    base: 'hike',
    icon: 'hike',
    routing: 'hike',
    alsoRouting: ['run'],
    layerTags: ['hiking', 'running'],
    defaultLayers: ['trails-hiking', 'topo-footpaths'],
  },
  {
    id: 'ski',
    label: tr('Ski'),
    base: 'ski',
    icon: 'ski',
    routing: null,
    layerTags: ['ski'],
    // Groomed ski tracks are what the Ski preset is for, so start them on.
    // `terrain-slope` (the avalanche-steepness surface) stays *offered* but off
    // by default — it is visually noisy and only wanted when investigating a
    // slope for avalanche risk, not as a permanent basemap. The day's
    // avalanche *forecast* is the opposite: a few coarse regions, and the one
    // answer a tour depends on, so it starts on.
    defaultLayers: ['trails-ski', 'avalanche-danger'],
  },
  {
    // The map at the helm of a small boat. Its travel mode draws straight legs
    // between the points placed and is never routed, and the chart itself does
    // the cartography, so the basemap below keeps its neutral look.
    id: 'boat',
    label: tr('Boat'),
    base: 'boat',
    icon: 'boat',
    routing: 'boat',
    // A tag of its own rather than Fish & Hunt's `fishing`, which would lead the
    // list at sea with rivers and land cover.
    layerTags: ['boat'],
    // Not the speed limits: their colours cover the depths, and the slow boat this
    // is for seldom reaches one. They are a switch away.
    defaultLayers: ['nautical-chart', 'anchorages', 'shallow-water'],
  },
  {
    // Fish & Hunt expresses no travel mode (`routing: null`, like Ski/Explore) —
    // it is a cartography + overlay preset, not a costing. Its default overlays
    // are the untagged general-purpose Norwegian layers, which are already
    // *offered* everywhere; listing them here just starts them on. Outside
    // Norway those layers are absent and the map falls back to the OSM basemap.
    // The `fishing`/`hunting` layer tags surface the future scoring overlays
    // (N4/N5) and any fish/hunt-specific vector layers as they are built.
    id: 'fishhunt',
    label: tr('Fish & Hunt'),
    base: 'fishhunt',
    icon: 'fishhunt',
    routing: null,
    // `potential` surfaces the derived rows and is deliberately a tag of
    // its own rather than reusing `fishing`: a client whose bundle predates the
    // derive service must not list a layer it would request from the wrong
    // endpoint, and no shipped profile carries this tag.
    layerTags: ['fishing', 'hunting', 'potential'],
    defaultLayers: [
      'property',
      'lake-depth',
      'sea-depth',
      'hillshade',
      'terrain-contours',
      'topo-footpaths',
      'statskog-jaktfelt',
      // Live Regobs points: type by symbol, report age by colour, exact observation time on tap.
      // NVE's weakened-ice areas (`ice-weak`) are offered but start off: their flat red covers
      // stream mouths and narrows, where it reads as part of the fishing surface.
      'ice-observations',
      // Land cover is the ground-reading layer of this profile — myr, forest
      // and its species, clear-cut — so it starts on here and nowhere else. It
      // is offered in Hike but off by default: NIBIO refuses to draw it below
      // z14, and a hiker reading a valley at z12 would just see an empty
      // switched-on layer.
      'land-cover',
      // The stream network is what a fishing map is read for, so it starts on.
      // Same z13 caveat as land cover above, and the same answer: the layer
      // declares its floor and the panel shows a zoom hint rather than a blank.
      'rivers',
    ],
    // The potential surfaces are what this map is read for. Property lines and land cover are the
    // ground they lie on, so they stay legible without being the strongest thing in the picture.
    layerOpacity: { property: 0.28, 'land-cover': 0.18, 'terrain-contours': 0.35 },
    // Norway has no national hunting-rights dataset: Statskog covers state land
    // only and Hjorteviltregisteret has no API, so on the private ground where
    // most hunting happens Atlas can draw the *property* but never the rights.
    // Said plainly here so a Statskog-shaped hole cannot read as "no data = free
    // to hunt" — the one way this profile could actively mislead someone.
    note: tr(
      'The map is never permission. Hunting and inland fishing in Norway need the landowner’s consent or a valid card, and no national rights layer exists — Statskog’s fields are state land only.',
    ),
  },
  {
    // Curiosities: the "what is out here that I would never have known to look
    // for" profile — burial mounds, wrecks, caves, old mine shafts, springs.
    // Like Ski and Fish & Hunt it expresses no travel mode; it is a cartography
    // + overlay preset. Its layers are the registers themselves,
    // and it is the one profile whose *whole* catalog is contextual: without the
    // `curiosities` tag none of these rows would be offered anywhere.
    id: 'curiosities',
    label: tr('Curiosities'),
    base: 'curiosities',
    icon: 'curiosities',
    routing: null,
    layerTags: ['curiosities'],
    // The two that answer the question everywhere in the country. Wrecks are
    // offered but off — they are coastal, so on the average inland map they
    // would be a switched-on layer with nothing in it.
    defaultLayers: ['heritage-sites', 'geoheritage'],
    // Three separate ways this profile could mislead, said once rather than
    // three times on three layers: a record is not permission (kulturminneloven
    // protects everything pre-1537 automatically, and most sites sit on private
    // ground), a record is not safety (shafts and cave entrances kill people
    // who go in), and *no* record is not evidence of absence — these registers
    // are what somebody got round to surveying.
    note: tr(
      'These are registers, not invitations: heritage sites are protected by law and usually on private land, old shafts and cave entrances are lethal to enter, and blank map means unsurveyed, not empty.',
    ),
  },
];

/** The profile Atlas starts in, and the fallback for an unknown stored id. */
export const DEFAULT_MAP_PROFILE = 'explore';

/**
 * Profile ids that no longer exist, and the profile that took them over. A
 * stored choice, a navigation-return marker or a synced layer list naming one
 * of these is read as its successor rather than falling back to Explore.
 */
const LEGACY_PROFILE_ALIASES: Readonly<Record<string, string>> = { run: 'hike' };

/**
 * Glyphs a profile can wear. Keys, not components: core draws nothing, and each
 * client maps a key to its own vector icon. Every key must exist on both
 * clients — a synced custom profile is drawn by whichever device opens it.
 */
export const MAP_PROFILE_ICONS = [
  'compass',
  'car',
  'bike',
  'walk',
  'hike',
  'run',
  'ski',
  'boat',
  'fishhunt',
  'curiosities',
  'train',
  'pin',
  'bookmark',
  'sparkle',
] as const;
export type MapProfileIcon = (typeof MAP_PROFILE_ICONS)[number];

function isMapProfileIcon(value: unknown): value is MapProfileIcon {
  return typeof value === 'string' && (MAP_PROFILE_ICONS as readonly string[]).includes(value);
}

/** Longest custom-profile name kept; a switcher row has room for about this. */
export const MAX_PROFILE_LABEL = 24;
/** Custom profiles kept per account — a switcher, not a library. */
export const MAX_CUSTOM_PROFILES = 12;

/**
 * A profile the user made: a name and icon of their own over a built-in base,
 * whose cartography, layer catalog and travel mode it borrows.
 *
 * The id carries the base as its prefix (`hike~k3j9a2`), which is what lets
 * every id-keyed helper here — `layerIsContextual`, `layerDefaultsOn`, the
 * cartography in `applyMapAppearance` — resolve a custom profile without being
 * handed the user's preferences. The base is therefore fixed at creation.
 */
export interface CustomMapProfile {
  id: string;
  label: string;
  icon: MapProfileIcon;
  base: string;
}

const CUSTOM_ID = /^([a-z]+)~([a-z0-9]{4,16})$/;

function builtinProfile(id: string): MapProfile | undefined {
  return MAP_PROFILES.find((profile) => profile.id === id);
}

/**
 * The built-in profile an id behaves as: itself for a built-in, its successor
 * for a retired id, the prefix for a custom id, and Explore for anything else.
 */
export function baseProfileId(id: string | null | undefined): string {
  if (typeof id !== 'string') return DEFAULT_MAP_PROFILE;
  const aliased = LEGACY_PROFILE_ALIASES[id] ?? id;
  if (builtinProfile(aliased)) return aliased;
  const custom = CUSTOM_ID.exec(id);
  if (custom && builtinProfile(custom[1]!)) return custom[1]!;
  return DEFAULT_MAP_PROFILE;
}

/** Whether an id is shaped like a custom profile over a known base. */
export function isCustomProfileId(id: unknown): id is string {
  if (typeof id !== 'string') return false;
  const match = CUSTOM_ID.exec(id);
  return match !== null && builtinProfile(match[1]!) !== undefined;
}

/**
 * Canonical form of a stored profile id: a retired id becomes its successor;
 * built-ins and well-formed custom ids pass through; anything else is null.
 */
export function canonicalProfileId(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  const aliased = LEGACY_PROFILE_ALIASES[id] ?? id;
  if (builtinProfile(aliased) || isCustomProfileId(aliased)) return aliased;
  return null;
}

/** A fresh custom-profile id over `base`. */
export function newCustomProfileId(base: string, random: () => number = Math.random): string {
  const suffix = Array.from({ length: 8 }, () =>
    '0123456789abcdefghijklmnopqrstuvwxyz'.charAt(Math.floor(random() * 36)),
  ).join('');
  return `${baseProfileId(base)}~${suffix}`;
}

/**
 * Account-level profile layout. The active profile remains device-local, but
 * the switcher's order, which profiles it offers, the user's own profiles and
 * which overlays each starts with travel with the user's other Atlas data.
 */
export interface MapProfilePreferences {
  /**
   * Every profile in the user's switcher order, built-ins and custom alike.
   * Stored; a profile it does not name (one added in a later release) is
   * slotted in beside its curated neighbour on read — see `sanitize…`.
   */
  order: string[];
  /**
   * Profile ids shown in the one-tap map switcher, in the user's order.
   * **Derived** from `order` and `hidden`, not stored.
   */
  visible: string[];
  /**
   * The profiles the user has explicitly switched *off*, which is the half that
   * is actually stored and synced.
   *
   * Recording the negative is what lets a profile added in a later release show
   * up for a user who customized this in an earlier one. The stored shape used
   * to be the positive list, and it silently answered "no" for a profile that
   * did not exist when it was written: anyone who had ever opened the profile
   * layout editor would simply never see Curiosities (v0.143.0) appear. A
   * hidden-list has no opinion about ids it has never heard of, which is the
   * property that makes it right for every *future* profile too.
   */
  hidden: string[];
  /** The user's own profiles, in creation order. */
  custom: CustomMapProfile[];
  /**
   * Preferred overlay ids per profile. A missing profile uses Atlas defaults;
   * an explicit empty array means that profile starts with no overlays.
   */
  layers: Record<string, string[]>;
}

/**
 * The profile ids that existed while the preference stored the *positive* list
 * (up to and including v0.142.0).
 *
 * Only these can be inferred as "deliberately hidden" from a legacy value's
 * omission; anything newer was simply unrepresentable then, so its absence
 * carries no intent and it stays visible. This list is frozen history — never
 * add to it, because a new profile appearing here would inherit exactly the bug
 * the `hidden` field exists to remove.
 */
const LEGACY_PROFILE_IDS = ['explore', 'drive', 'bike', 'hike', 'run', 'ski', 'fishhunt'];

/** Atlas defaults before the user has customized their profile layout. */
export function defaultMapProfilePreferences(): MapProfilePreferences {
  const order = MAP_PROFILES.map((profile) => profile.id);
  return { order, visible: [...order], hidden: [], custom: [], layers: {} };
}

function sanitizeCustom(input: unknown): CustomMapProfile[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: CustomMapProfile[] = [];
  for (const item of input) {
    if (out.length >= MAX_CUSTOM_PROFILES) break;
    if (typeof item !== 'object' || item === null) continue;
    const raw = item as Record<string, unknown>;
    const id = raw['id'];
    if (!isCustomProfileId(id) || seen.has(id)) continue;
    const label =
      typeof raw['label'] === 'string' ? raw['label'].trim().slice(0, MAX_PROFILE_LABEL) : '';
    if (!label) continue;
    seen.add(id);
    out.push({
      id,
      label,
      icon: isMapProfileIcon(raw['icon']) ? raw['icon'] : builtinProfile(baseProfileId(id))!.icon,
      base: baseProfileId(id),
    });
  }
  return out;
}

/**
 * Read profile preferences from storage/sync without trusting hand-edited or
 * newer-version data. Unknown profile ids are ignored; unknown layer ids stay
 * because the overlay catalog is server-provided and may be newer than core.
 *
 * Also migrates older shapes in place — the pre-v0.143.0 `{visible}` list,
 * and the retired Run profile, whose layer choice Hike & Run adopts when it
 * has none of its own. A device that still writes an older shape (an older
 * bundle on another device, syncing) is read the same way every time, so the
 * two can disagree without either corrupting the other.
 */
export function sanitizeMapProfilePreferences(input: unknown): MapProfilePreferences {
  const fallback = defaultMapProfilePreferences();
  if (typeof input !== 'object' || input === null) return fallback;
  const raw = input as Record<string, unknown>;
  const custom = sanitizeCustom(raw['custom']);
  // Atlas's own order, each custom profile right after its base — which is
  // where one the stored order does not name yet (created on a device that
  // synced only half a change) belongs.
  const curated = MAP_PROFILES.flatMap((profile) => [
    profile.id,
    ...custom.filter((c) => c.base === profile.id).map((c) => c.id),
  ]);
  const known = new Set(curated);
  const strings = (value: unknown): string[] =>
    Array.isArray(value)
      ? [
          ...new Set(
            value
              .map((id) => (typeof id === 'string' ? (LEGACY_PROFILE_ALIASES[id] ?? id) : null))
              .filter((id): id is string => id !== null && known.has(id)),
          ),
        ]
      : [];

  // Order: the stored sequence, then anything it does not name slotted in
  // right after its curated predecessor — so a profile added in a later
  // release lands where Atlas put it, not at the bottom of someone's list.
  const order = strings(raw['order']);
  curated.forEach((id, index) => {
    if (order.includes(id)) return;
    const before = curated
      .slice(0, index)
      .reverse()
      .find((prev) => order.includes(prev));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
  });

  const legacyVisible = Array.isArray(raw['hidden'])
    ? []
    : (Array.isArray(raw['visible']) ? raw['visible'] : []).filter(
        (id): id is string => typeof id === 'string',
      );
  const hiddenSet = new Set(
    Array.isArray(raw['hidden'])
      ? strings(raw['hidden'])
      : // Legacy value: everything it *could* have named and did not was
        // switched off on purpose. Profiles it predates stay visible. A legacy
        // list that names nothing at all is corrupt rather than emphatic — the
        // old sanitizer refused to honour it too — so it yields no hides.
        legacyVisible.length > 0
        ? LEGACY_PROFILE_IDS.filter((id) => known.has(id) && !legacyVisible.includes(id))
        : [],
  );
  // Never let customization remove the switcher completely. Explore is the
  // neutral recovery choice when a corrupt or hand-edited value hides all.
  if (order.every((id) => hiddenSet.has(id))) hiddenSet.delete(DEFAULT_MAP_PROFILE);

  const layers: Record<string, string[]> = {};
  const rawLayers = raw['layers'];
  if (typeof rawLayers === 'object' && rawLayers !== null) {
    const entries = Object.entries(rawLayers as Record<string, unknown>);
    // Canonical ids first, so Hike & Run's own list wins over the one it
    // inherits from the retired Run profile.
    entries.sort(
      ([a], [b]) => Number(a in LEGACY_PROFILE_ALIASES) - Number(b in LEGACY_PROFILE_ALIASES),
    );
    for (const [storedId, ids] of entries) {
      const profileId = LEGACY_PROFILE_ALIASES[storedId] ?? storedId;
      if (!known.has(profileId) || !Array.isArray(ids) || layers[profileId]) continue;
      layers[profileId] = [
        ...new Set(ids.filter((id): id is string => typeof id === 'string' && id.length > 0)),
      ];
    }
  }
  return {
    order,
    visible: order.filter((id) => !hiddenSet.has(id)),
    hidden: order.filter((id) => hiddenSet.has(id)),
    custom,
    layers,
  };
}

/**
 * Every profile the user has, in their switcher order: built-ins as Atlas
 * defines them, custom profiles as their base with the user's name and icon.
 */
export function resolveMapProfiles(preferences: MapProfilePreferences): MapProfile[] {
  return preferences.order.flatMap((id): MapProfile[] => {
    const builtin = builtinProfile(id);
    if (builtin) return [builtin];
    const custom = preferences.custom.find((entry) => entry.id === id);
    if (!custom) return [];
    const base = builtinProfile(custom.base)!;
    return [{ ...base, id: custom.id, label: custom.label, icon: custom.icon, custom: true }];
  });
}

/** Preferred layer ids for a profile, falling back to Atlas's curated defaults. */
export function preferredLayersForProfile(
  preferences: MapProfilePreferences,
  profileId: string,
): readonly string[] {
  return preferences.layers[profileId] ?? mapProfile(profileId).defaultLayers ?? [];
}

/**
 * Narrow an untrusted string (a stored setting, a share link) to a profile id
 * worth keeping: a built-in, a retired id with a successor, or a well-formed
 * custom id. Resolve it with `canonicalProfileId` before use.
 */
export function isMapProfile(value: unknown): value is string {
  return canonicalProfileId(value) !== null;
}

/**
 * The built-in definition an id behaves as (see `baseProfileId`). For a custom
 * profile this is its base — the name and icon live in the user's preferences,
 * so use `resolveMapProfiles` for anything shown.
 */
export function mapProfile(id: string): MapProfile {
  return builtinProfile(baseProfileId(id)) ?? MAP_PROFILES[0]!;
}

/**
 * Map activity that corresponds to a routing mode, or null where no dedicated
 * cartography exists. Plain walking deliberately uses Explore: it is the
 * general-purpose pedestrian map, while Hike & Run keeps its outdoor
 * cartography. Navigation uses this to keep a route from wearing an unrelated
 * activity's map.
 */
export function mapProfileForRouting(routing: string): MapProfile | null {
  if (routing === 'foot') return mapProfile('explore');
  return (
    MAP_PROFILES.find(
      (profile) => profile.routing === routing || profile.alsoRouting?.includes(routing),
    ) ?? null
  );
}

/**
 * Whether a layer is tagged for this profile — part of *why* you would pick it.
 *
 * Every layer is offered in every profile: a hunter who wants the ski trails,
 * or a driver checking the weakened-ice map, must be able to search for it and
 * switch it on from the quick switcher. Hiding tagged layers outside their
 * profile kept the list short, but it also made layers vanish without trace
 * when the profile changed — "where did Weakened ice go?". So a profile now
 * decides only two things about layers: which start on (`defaultLayers`) and
 * which lead the list (this check, via `groupLayerCatalog`). Untagged layers
 * are general purpose and contextual nowhere.
 */
export function layerIsContextual(meta: Pick<LayerMeta, 'profiles'>, profileId: string): boolean {
  const tags = mapProfile(profileId).layerTags;
  return (meta.profiles ?? []).some((tag) => tags.includes(tag));
}

/**
 * Every layer of the catalog, in the order a profile lists them: the profile's
 * own layers first, grouped by theme exactly as the layer switcher shows them
 * (see `groupLayerCatalog`). Nothing is filtered out — see `layerIsContextual`.
 * Use it for lists a person reads (a profile's start-on choices); draw order
 * follows the server's catalog order instead, never this one.
 */
export function layersForProfile(catalog: readonly LayerMeta[], profileId: string): LayerMeta[] {
  return groupLayerCatalog(catalog, profileId).flatMap((group) => group.layers);
}

/**
 * Every heading the server's catalog may use. Kept few on purpose: with sixteen,
 * several holding one layer, finding a layer meant guessing which heading its
 * author had picked. A new layer joins the nearest of these.
 */
export const LAYER_GROUPS = [
  'Fish & Hunt',
  'Travel',
  'Weather & sky',
  'Terrain & geology',
  'Nature & property',
  'Water & depth',
  'At sea',
  'Trails',
  'History',
  'Imagery',
] as const;

/**
 * What marks a row with `LayerMeta.derived` wherever layers are listed. Those
 * surfaces are Atlas's own estimate and share a heading with official registers,
 * so the row itself has to say which it is.
 */
export const MODELLED_LAYER_LABEL = tr('Modelled');

/** One themed section of the layer list, as both clients render it. */
export interface LayerGroup {
  /** The `LayerMeta.group` heading ("Trails", "History", …). */
  name: string;
  layers: LayerMeta[];
  /**
   * Whether this group holds a layer tagged for the active profile — i.e. it
   * is *why* you switched profile, rather than a general-purpose section that
   * is offered everywhere.
   */
  contextual: boolean;
}

/**
 * The catalog for a profile, grouped by theme, with the profile's own groups
 * first.
 *
 * Both clients built this list themselves, identically and twice, and both took
 * the server's flat order — which is the catalog's *authoring* order and puts
 * the general-purpose rows first. In Curiosities that meant a switcher opening
 * on Hillshade, Satellite, Lake depth and Property, with the eight registers
 * the profile exists for pushed below them; picking a profile should put its
 * own map at the top of the list.
 *
 * A group ranks contextual if *any* of its layers is tagged for the profile:
 * Curiosities' wells and springs share "Water & depth" with the general lake
 * and sea depth rows, and splitting one heading in two would be a worse answer
 * than letting the tagged row lift its section. Inside such a mixed group the
 * tagged rows come first for the same reason — otherwise the first thing the
 * Curiosities switcher shows under its first heading is lake depth. Everything
 * else keeps the order the server sent.
 */
export function groupLayerCatalog(catalog: readonly LayerMeta[], profileId: string): LayerGroup[] {
  const isContextual = (meta: LayerMeta) => layerIsContextual(meta, profileId);
  const groups: LayerGroup[] = [];
  for (const meta of catalog) {
    const group = groups.find((entry) => entry.name === meta.group);
    if (group) {
      group.layers.push(meta);
      group.contextual ||= isContextual(meta);
    } else {
      groups.push({ name: meta.group, layers: [meta], contextual: isContextual(meta) });
    }
  }
  const ordered = [...groups.filter((g) => g.contextual), ...groups.filter((g) => !g.contextual)];
  return ordered.map((group) => ({
    ...group,
    layers: [...group.layers.filter(isContextual), ...group.layers.filter((m) => !isContextual(m))],
  }));
}

/**
 * A layer picker's search: the grouped catalog narrowed to layers whose title
 * or description holds the query, dropping headings left empty. Blank queries
 * return the groups unchanged. Every profile offers the whole catalog, so a hit
 * is always a layer that can be switched on, whichever profile is active.
 */
export function searchLayerGroups(groups: readonly LayerGroup[], query: string): LayerGroup[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...groups];
  return groups
    .map((group) => ({
      ...group,
      layers: group.layers.filter((meta) =>
        `${meta.title} ${meta.description}`.toLocaleLowerCase().includes(needle),
      ),
    }))
    .filter((group) => group.layers.length > 0);
}

/**
 * Whether a layer is on by default in this profile (see `defaultLayers`). Used
 * as the fallback when the device has no stored on/off choice for the layer, so
 * a profile can surface its signature overlay without a persisted setting.
 */
export function layerDefaultsOn(layerId: string, profileId: string): boolean {
  return mapProfile(profileId).defaultLayers?.includes(layerId) ?? false;
}

/** The opacity a profile starts a layer at, or undefined to use the catalog's. */
export function profileLayerOpacity(layerId: string, profileId: string): number | undefined {
  return mapProfile(profileId).layerOpacity?.[layerId];
}
