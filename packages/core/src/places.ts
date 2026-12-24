/**
 * Places: their styling, folder visibility rollup, and the place card — one
 * card for pins, saved places, POIs and search hits.
 */

import { trData, tr } from './i18n/index.js';
import { haversineM, type LatLng } from './geo.js';
import { fmtCoords } from './format.js';
import type { OverlayIdentifyGroup } from './layers.js';
import type { LucideIconId } from './lucide-icons.js';
import type { PoiCategoryId } from './poi.js';

/**
 * The colour palette offered for places/pins. Stored on each place as the hex
 * string itself (rendering stays a trivial `['get','color']`); the palette here
 * is only what the pickers present. Shared so web and Android show one set.
 */
export const PLACE_COLORS = [
  '#e11d48', // red
  '#f97316', // orange
  '#f59e0b', // amber
  '#16a34a', // green
  '#0d9488', // teal
  '#2563eb', // blue
  '#7c3aed', // violet
] as const;

/**
 * The swatches an editor shows for a place: the palette, plus the place's own colour when that
 * is not in it (an import, or one of the two colours offered before v0.303.0).
 */
export function placeColorChoices(current: string): string[] {
  const own = current.toLowerCase();
  const offered: string[] = [...PLACE_COLORS];
  return !own || offered.includes(own) ? offered : [...offered, current];
}

const PLACE_COLOR_NAMES: Readonly<Record<string, string>> = {
  '#e11d48': tr('Red'),
  '#f97316': tr('Orange'),
  '#f59e0b': tr('Yellow'),
  '#16a34a': tr('Green'),
  '#0d9488': tr('Teal'),
  '#2563eb': tr('Blue'),
  '#7c3aed': tr('Violet'),
  '#db2777': tr('Pink'),
  '#475569': tr('Slate'),
};

/** A swatch's name for a screen reader. */
export const placeColorName = (color: string): string =>
  PLACE_COLOR_NAMES[color.toLowerCase()] ?? tr('Colour {color}', { color });

/**
 * The emoji pickers offered before Lucide icons (v0.303.0). Saved places still hold them, so
 * both clients must keep drawing every one; new choices come from `LUCIDE_ICONS`.
 */
export const PLACE_ICONS = [
  '📍',
  '⭐',
  '🏠',
  '🏢',
  '🍽️',
  '☕',
  '🏔️',
  '🏕️',
  '🏖️',
  '🅿️',
  '⛽',
  '⚠️',
  '❤️',
  '🎣',
  '🚲',
  '🐟',
  '⛺',
  '🌲',
  '🍄',
  '🦌',
  '🎿',
  '🛶',
  '🏊',
  '⚓',
  '🚉',
  '✈️',
  '🏥',
  '🛒',
  '🏫',
  '⛪',
  '📷',
  '🔧',
  '🥾',
  '🧗',
  '🛖',
  '🛏️',
  '🔥',
  '💧',
  '🌊',
  '🐕',
  '🐎',
  '🚗',
  '🚌',
  '🚤',
  '🦆',
  '🐾',
  '🛝',
  '💊',
] as const;

/** Defaults for a freshly saved place. */
export const DEFAULT_PLACE_COLOR = '#e11d48';
export const DEFAULT_PLACE_ICON: LucideIconId = 'map-pin';
/** What a place without an icon had before v0.303.0; also the storage column's default. */
export const LEGACY_PLACE_ICON = '📍';

// ---- Place / folder visibility (hide/show on the map) ----

/** Minimal folder shape for visibility resolution — folders nest via `parentId`. */
export interface VisibilityFolder {
  parentId: string | null;
  visible: boolean;
}

/**
 * Whether a folder is effectively visible: false if it or any ancestor folder
 * is hidden. Unknown ids (dangling parents) are treated as visible. Guards
 * against cyclic parent chains.
 */
export function collectionIsVisible(
  id: string | null,
  folders: ReadonlyMap<string, VisibilityFolder>,
): boolean {
  const seen = new Set<string>();
  let cur = id;
  while (cur !== null) {
    if (seen.has(cur)) break; // defensive: never loop on a cyclic chain
    seen.add(cur);
    const folder = folders.get(cur);
    if (!folder) break; // dangling parent — treat the rest of the chain as shown
    if (!folder.visible) return false;
    cur = folder.parentId;
  }
  return true;
}

/**
 * Effective visibility of a place on the map: hidden when its own flag is off,
 * or when any folder in its collection ancestry is hidden.
 */
export function placeIsVisible(
  place: { visible: boolean; collectionId: string | null },
  folders: ReadonlyMap<string, VisibilityFolder>,
): boolean {
  return place.visible && collectionIsVisible(place.collectionId, folders);
}

/**
 * The places or tracks the map draws: each one's own toggle on and no folder
 * above it hidden. Tracks follow the same rule as pins — a folder's eye used
 * to hide its pins while every track inside it stayed drawn.
 */
export function visibleOnMap<T extends { visible: boolean; collectionId: string | null }>(
  items: readonly T[],
  collections: readonly ({ id: string } & VisibilityFolder)[],
): T[] {
  const folders = new Map<string, VisibilityFolder>(
    collections.map((c) => [c.id, { parentId: c.parentId, visible: c.visible }]),
  );
  return items.filter((item) => placeIsVisible(item, folders));
}

/** Where the thing the card is describing came from. */
export type PlaceSource = 'pin' | 'place' | 'poi' | 'search';

/**
 * The subject of a place card, normalised across the four ways a user can
 * point at somewhere: a dropped pin, a saved place, a POI tapped on the map,
 * and a picked search result.
 *
 * Everything downstream (title, subtitle, which actions apply) is derived from
 * this one shape, which is the point — before it, web had three ad-hoc popups
 * that offered different actions for the same underlying "a spot on the map".
 */
export interface PlaceTarget {
  source: PlaceSource;
  position: LatLng;
  /** Display name. Absent only for a bare dropped pin, where coordinates stand in. */
  name?: string;
  /** Category or address line shown under the name. */
  category?: string;
  /**
   * What kind of place this is ("Restaurant · Fast food"), when a source said so — the
   * category a Save keeps on the place. Separate from `category`, which may be a search hit's
   * location line or a spot's reasoning: neither is what kind of place it is.
   */
  kind?: string;
  /** Stable queried-POI category, used only to choose the card's fact order. */
  poiCategoryId?: PoiCategoryId;
  /** Postal/street address, kept distinct from a POI category. */
  address?: string;
  /** Set when the target *is* a saved place — the card then offers Edit, not Save. */
  placeId?: string;
  /** Exact National Stop Register identity, when the target came from Entur search. */
  transitStopId?: string;
  /** Contact and visit details carried by a queried OSM POI when tagged. */
  phone?: string;
  openingHours?: string;
  website?: string;
  /** Canonical source feature, useful when details need correcting upstream. */
  osmUrl?: string;
  /**
   * What the visible overlays say sits here (tap-to-identify: a lake's surveyed
   * depth, a parcel's number). Arrives *after* the card opens — the network
   * round trip must never delay the actions — so it is set on an existing
   * target rather than being part of what opens one.
   */
  identify?: readonly OverlayIdentifyGroup[];
}

/**
 * A readable category from OpenMapTiles POI feature properties, e.g.
 * `{class: 'restaurant', subclass: 'fast_food'}` → "Restaurant · Fast food".
 *
 * Underscores become spaces and only the first word is capitalised — these are
 * OSM tag values, not prose, and title-casing them ("Fast Food") reads like a
 * brand. A subclass equal to the class or to the name adds nothing and is dropped.
 */
export function poiCategoryLabel(
  props: Record<string, unknown>,
  name?: string,
): string | undefined {
  const humanise = (v: unknown): string | null => {
    if (typeof v !== 'string' || v.length === 0) return null;
    if (v === name) return null;
    const text = v.replaceAll('_', ' ');
    return trData(text[0]!.toUpperCase() + text.slice(1));
  };
  const parts: string[] = [];
  for (const key of ['class', 'subclass']) {
    const part = humanise(props[key]);
    if (part && !parts.includes(part)) parts.push(part);
  }
  return parts.length > 0 ? parts.join(' · ') : undefined;
}

/**
 * Values of an OSM key/value search kind that say nothing about the place: every street
 * address is a `building/yes` or `place/house`, and a road's class is not what anyone saves.
 */
const UNTELLING_KIND_VALUES = new Set(['yes', 'house', 'residential', 'unclassified', 'tertiary']);
const UNTELLING_KIND_KEYS = new Set(['building', 'highway', 'boundary', 'landuse']);

/**
 * A search hit's OSM `key/value` kind as a category a saved place keeps, e.g.
 * `tourism/viewpoint` → "Viewpoint", `amenity/fast_food` → "Fast food". Undefined for kinds
 * that only describe an address or a road (`building/yes`, `highway/residential`) — those
 * hits are saved for where they are, not for what they are. A road-side bus stop still reads.
 */
export function searchKindLabel(kind: string | undefined): string | undefined {
  if (!kind) return undefined;
  const [key = '', value = ''] = kind.split('/');
  if (!value || UNTELLING_KIND_VALUES.has(value)) return undefined;
  if (UNTELLING_KIND_KEYS.has(key) && value !== 'bus_stop') return undefined;
  const text = value.replaceAll('_', ' ');
  return trData(text[0]!.toUpperCase() + text.slice(1));
}

/** What the card shows as its heading: the name, or the coordinates for a bare pin. */
export function placeTargetTitle(target: PlaceTarget): string {
  return target.name?.trim() || fmtCoords(target.position);
}

/**
 * The saved place at a position, if there is one — so a POI or pin the user has
 * already saved offers "Edit" instead of a second, duplicate "Save".
 *
 * Matching is by proximity rather than name: the same café is the same café
 * whether it was saved from a search hit, a POI tap or a dropped pin, and those
 * three routes rarely agree on a name. 30 m is wide enough to survive that
 * disagreement in position and narrow enough not to swallow the shop next door.
 */
export function savedPlaceAt<T extends { lat: number; lng: number }>(
  places: readonly T[],
  position: LatLng,
  radiusM = 30,
): T | undefined {
  let best: T | undefined;
  let bestM = radiusM;
  for (const place of places) {
    const d = haversineM(position, { lat: place.lat, lng: place.lng });
    if (d <= bestM) {
      best = place;
      bestM = d;
    }
  }
  return best;
}
