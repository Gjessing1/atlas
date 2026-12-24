import { tr } from './i18n/index.js';
import { haversineM, type LatLng } from './geo.js';
import type { SearchResult } from './search.js';
import { baseProfileId } from './profiles.js';

export type ExploreCategoryId =
  | 'food'
  | 'coffee'
  | 'sights'
  | 'nature'
  | 'shops'
  | 'essentials'
  | 'pharmacy'
  | 'bank-atm'
  | 'toilets'
  | 'campsite'
  | 'hardware'
  | 'post-parcel'
  | 'playground'
  | 'fuel'
  | 'charging'
  | 'supermarket'
  | 'rest-area'
  | 'parking'
  | 'cabins'
  | 'boat-access'
  | 'viewpoints'
  | 'gates';

export interface ExploreCategory {
  id: ExploreCategoryId;
  label: string;
  /** Principal OSM tags understood by both Photon and the offline pack DB. */
  osmTags: readonly string[];
}

/** A deliberately short browse vocabulary, shared by web, Android and backend. */
export const EXPLORE_CATEGORIES: readonly ExploreCategory[] = [
  {
    id: 'food',
    label: tr('Food'),
    osmTags: ['amenity/restaurant', 'amenity/fast_food', 'amenity/food_court'],
  },
  { id: 'coffee', label: tr('Coffee'), osmTags: ['amenity/cafe'] },
  {
    id: 'sights',
    label: tr('Sights'),
    osmTags: ['tourism/attraction', 'tourism/museum', 'historic/monument', 'tourism/viewpoint'],
  },
  {
    id: 'nature',
    label: tr('Nature'),
    osmTags: ['natural/peak', 'natural/beach', 'leisure/nature_reserve', 'tourism/picnic_site'],
  },
  {
    id: 'shops',
    label: tr('Shops'),
    osmTags: ['shop/supermarket', 'shop/convenience', 'shop/mall'],
  },
  {
    id: 'essentials',
    label: tr('Essentials'),
    osmTags: ['amenity/fuel', 'amenity/pharmacy', 'amenity/hospital', 'amenity/toilets'],
  },
  { id: 'pharmacy', label: tr('Pharmacies'), osmTags: ['amenity/pharmacy', 'healthcare/pharmacy'] },
  { id: 'bank-atm', label: tr('Bank / ATM'), osmTags: ['amenity/bank', 'amenity/atm'] },
  { id: 'toilets', label: tr('Toilets'), osmTags: ['amenity/toilets'] },
  {
    id: 'campsite',
    label: tr('Campsites'),
    osmTags: ['tourism/camp_site', 'tourism/caravan_site'],
  },
  { id: 'hardware', label: tr('Hardware'), osmTags: ['shop/hardware', 'shop/doityourself'] },
  {
    id: 'post-parcel',
    label: tr('Post / parcels'),
    osmTags: ['amenity/post_office', 'amenity/parcel_locker', 'post_office/post_partner'],
  },
  { id: 'playground', label: tr('Playgrounds'), osmTags: ['leisure/playground'] },
  // Dedicated driving-stop categories: the mid-navigation "add a stop" flow
  // asks for exactly these, and a driver hunting fuel must not wade through
  // pharmacies to find it.
  { id: 'fuel', label: tr('Gas'), osmTags: ['amenity/fuel'] },
  { id: 'charging', label: tr('Charging'), osmTags: ['amenity/charging_station'] },
  { id: 'supermarket', label: tr('Groceries'), osmTags: ['shop/supermarket', 'shop/convenience'] },
  {
    id: 'rest-area',
    label: tr('Rest areas'),
    osmTags: ['highway/rest_area', 'highway/services', 'tourism/picnic_site'],
  },
  {
    id: 'parking',
    label: tr('Parking & trailheads'),
    osmTags: ['amenity/parking', 'information/trailhead'],
  },
  {
    id: 'cabins',
    label: tr('Cabins & shelters'),
    osmTags: ['tourism/wilderness_hut', 'tourism/alpine_hut', 'tourism/chalet', 'amenity/shelter'],
  },
  {
    id: 'boat-access',
    label: tr('Boat access'),
    osmTags: ['leisure/slipway', 'waterway/boatyard'],
  },
  {
    id: 'viewpoints',
    label: tr('Viewpoints'),
    osmTags: ['tourism/viewpoint', 'natural/peak'],
  },
  {
    id: 'gates',
    label: tr('Road gates'),
    osmTags: ['barrier/gate', 'barrier/lift_gate', 'barrier/swing_gate'],
  },
];

const CATEGORIES_BY_ID = new Map(EXPLORE_CATEGORIES.map((category) => [category.id, category]));

const PROFILE_CATEGORY_IDS: Readonly<Record<string, readonly ExploreCategoryId[]>> = {
  explore: ['food', 'coffee', 'sights', 'nature', 'supermarket', 'essentials'],
  drive: ['food', 'coffee', 'fuel', 'charging', 'supermarket', 'rest-area'],
  bike: ['coffee', 'food', 'parking', 'viewpoints', 'essentials'],
  hike: ['parking', 'cabins', 'viewpoints', 'nature'],
  ski: ['parking', 'cabins', 'viewpoints'],
  boat: ['boat-access', 'fuel', 'supermarket', 'food', 'essentials'],
  fishhunt: ['parking', 'boat-access', 'cabins', 'viewpoints', 'gates'],
  curiosities: ['sights', 'nature', 'viewpoints', 'parking'],
};

/** The nearby questions that make sense for the activity currently on the map. */
export function exploreCategoriesForProfile(profileId: string): readonly ExploreCategory[] {
  // A custom profile asks its base's questions until the user picks their own.
  return (PROFILE_CATEGORY_IDS[baseProfileId(profileId)] ?? PROFILE_CATEGORY_IDS['explore']!).map(
    (id) => CATEGORIES_BY_ID.get(id)!,
  );
}

/** Keep user shortcuts valid as categories change; never leave the chooser without a shortcut. */
export function sanitizeExploreShortcuts(value: unknown, profileId: string): ExploreCategoryId[] {
  const fallback = exploreCategoriesForProfile(profileId).map((category) => category.id);
  if (!Array.isArray(value)) return fallback;
  const chosen = new Set(value.filter(isExploreCategory));
  return chosen.size
    ? EXPLORE_CATEGORIES.map((category) => category.id).filter((id) => chosen.has(id))
    : fallback;
}

/**
 * The browse radius both clients ask for, in metres. Web measures the map's own
 * half-diagonal and Android derives one from zoom and screen size, but the
 * bounds are a property of the *question* — below the floor a browse returns
 * nothing in open country, above the ceiling it stops being "this area" and
 * starts being a national query the upstreams will not answer well.
 */
export const EXPLORE_RADIUS_MIN_M = 500;
export const EXPLORE_RADIUS_MAX_M = 50_000;

export function clampExploreRadiusM(radiusM: number): number {
  if (!Number.isFinite(radiusM)) return EXPLORE_RADIUS_MIN_M;
  return Math.min(EXPLORE_RADIUS_MAX_M, Math.max(EXPLORE_RADIUS_MIN_M, radiusM));
}

export function isExploreCategory(value: unknown): value is ExploreCategoryId {
  return typeof value === 'string' && EXPLORE_CATEGORIES.some((category) => category.id === value);
}

export function exploreCategory(id: ExploreCategoryId): ExploreCategory {
  return CATEGORIES_BY_ID.get(id)!;
}

/**
 * Where each Explore result is drawn. Results within a finger-width at close zoom are spread
 * around their shared centre; every other result stays where it is.
 */
function exploreDisplayPositions(results: readonly SearchResult[]): Map<number, LatLng> {
  const closeGroups: number[][] = [];
  results.forEach((result, index) => {
    const group = closeGroups.find((memberIndexes) =>
      memberIndexes.some(
        (memberIndex) => haversineM(results[memberIndex]!.position, result.position) <= 12,
      ),
    );
    if (group) group.push(index);
    else closeGroups.push([index]);
  });
  const displayed = new Map<number, LatLng>();
  for (const group of closeGroups) {
    if (group.length < 2) continue;
    const centre = group.reduce(
      (sum, index) => ({
        lat: sum.lat + results[index]!.position.lat / group.length,
        lng: sum.lng + results[index]!.position.lng / group.length,
      }),
      { lat: 0, lng: 0 },
    );
    const radiusDeg = 0.00018;
    const lngScale = Math.max(Math.cos((centre.lat * Math.PI) / 180), 0.2);
    group.forEach((index, slot) => {
      const angle = (2 * Math.PI * slot) / group.length - Math.PI / 2;
      displayed.set(index, {
        lat: centre.lat + Math.sin(angle) * radiusDeg,
        lng: centre.lng + (Math.cos(angle) * radiusDeg) / lngScale,
      });
    });
  }
  return displayed;
}

/**
 * Numbered map markers in the exact order used by the Explore result list, spread apart where
 * results overlap (see {@link exploreSpiderLegsFeatureCollection} for their leader lines). At
 * ordinary zoom the source's clustering still folds them together; once the final cluster
 * opens, every result has a distinct hit target instead of occupying the same pixels.
 *
 * Points only, because this feeds a *clustered* source: MapLibre Native's clustering reads
 * every feature as a point and aborts the whole app (`bad_variant_access` on a map worker
 * thread) on a LineString — which is what the leader lines in this collection did whenever two
 * results sat within 12 m of each other.
 */
export function exploreResultsFeatureCollection(results: readonly SearchResult[]) {
  const displayed = exploreDisplayPositions(results);
  return {
    type: 'FeatureCollection' as const,
    features: results.map((result, index) => {
      const shown = displayed.get(index) ?? result.position;
      return {
        type: 'Feature' as const,
        properties: { index, label: String(index + 1), name: result.name },
        geometry: { type: 'Point' as const, coordinates: [shown.lng, shown.lat] },
      };
    }),
  };
}

/**
 * The leader line from each spread-apart Explore result back to where it really is. Its own,
 * unclustered source: clustering accepts points only.
 */
export function exploreSpiderLegsFeatureCollection(results: readonly SearchResult[]) {
  const displayed = exploreDisplayPositions(results);
  return {
    type: 'FeatureCollection' as const,
    features: [...displayed].map(([index, shown]) => {
      const { position } = results[index]!;
      return {
        type: 'Feature' as const,
        properties: { index },
        geometry: {
          type: 'LineString' as const,
          coordinates: [
            [position.lng, position.lat],
            [shown.lng, shown.lat],
          ],
        },
      };
    }),
  };
}

/** Rank and deduplicate nearby POIs, enforcing the visible-area radius. */
export function rankExploreResults(
  results: readonly SearchResult[],
  center: LatLng,
  radiusM: number,
  limit = 20,
): SearchResult[] {
  const seen = new Set<string>();
  return results
    .map((result) => ({ result, distanceM: haversineM(center, result.position) }))
    .filter(({ result, distanceM }) => {
      if (distanceM > radiusM) return false;
      const key = `${normalise(result.name)}@${result.position.lat.toFixed(5)},${result.position.lng.toFixed(5)}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => a.distanceM - b.distanceM || a.result.name.localeCompare(b.result.name))
    .slice(0, limit)
    .map(({ result, distanceM }) => ({ ...result, distanceM }));
}

function normalise(value: string): string {
  return value.trim().toLocaleLowerCase();
}
