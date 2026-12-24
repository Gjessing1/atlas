import {
  fmtDistanceM,
  fmtShortDate,
  GARMIN_ACTIVITY_TAG,
  GARMIN_COURSE_TAG,
  garminSportFolder,
  garminTypeTag,
  haversineM,
  type LatLng,
  trackListLine,
  trackSummary,
  userTags,
  visibleOnMap,
  tr,
} from '@atlas/core';
import { trackDigestDistanceM, type TrackDigest } from '@atlas/gpx';
import { isRoutingProfile, type RoutingProfile } from '@atlas/routing';
import type { CollectionRecord, PlaceRecord, TrackRecord } from '@atlas/storage';

export type LibraryView = 'folders' | 'places' | 'courses' | 'activities';

/** Imported recordings use their Garmin recording date, never their Atlas import date. */
export function activityYear(track: TrackRecord): number | null {
  if (!track.tags.some((tag) => tag.startsWith(GARMIN_ACTIVITY_TAG))) return null;
  const match = /^Recorded (\d{4})-\d{2}-\d{2}/.exec(track.notes);
  const year = match ? Number(match[1]) : NaN;
  return Number.isInteger(year) && year >= 1900 && year <= 9999 ? year : null;
}

export function activityDate(track: TrackRecord): string | null {
  if (libraryTrackKind(track) !== 'activity') return null;
  return /^Recorded (\d{4}-\d{2}-\d{2})/.exec(track.notes)?.[1] ?? null;
}

/**
 * A saved area (an iNatur permit boundary), not a line to follow. Saves since the area overlay
 * carry `area`; older ones (Sleikebekk) have only the tag or the `iNatur …` name, and were
 * listed among Routes & courses.
 */
export function isAreaTrack(track: TrackRecord): boolean {
  return (
    track.area !== null ||
    track.tags.some((tag) => tag.toLowerCase() === 'inatur permit') ||
    track.name.toLowerCase().startsWith('inatur')
  );
}

export function libraryTrackKind(track: TrackRecord): 'course' | 'activity' | 'track' {
  if (track.tags.some((tag) => tag.startsWith(GARMIN_ACTIVITY_TAG))) return 'activity';
  if (track.tags.some((tag) => tag.startsWith(GARMIN_COURSE_TAG))) return 'course';
  return 'track';
}

/**
 * The sport folder of a Garmin activity or course copy. A plain Atlas track has none: its tags
 * are the user's own words (`hunt`, `cabin`), and reading them as sports put a "Hunt" chip in
 * the Routes sport filter.
 */
export function libraryTrackSport(track: TrackRecord): string | null {
  if (libraryTrackKind(track) === 'track') {
    const profile = track.tags
      .find((tag) => tag.startsWith('atlas-profile:'))
      ?.slice('atlas-profile:'.length);
    return profile && isRoutingProfile(profile) ? ROUTE_SPORTS[profile] : null;
  }
  const type = garminTypeTag(track.tags);
  return type ? garminSportFolder(type) : null;
}

/**
 * What a Nearby track list measures from: a fixed point (the map centre when the list was
 * opened) and the digests computed so far.
 */
export interface LibraryTrackNear {
  from: LatLng;
  digests: ReadonlyMap<string, TrackDigest>;
}

/** How close a track passes to the Nearby point, or null while its digest is still unknown. */
export function libraryTrackAwayM(
  track: TrackRecord,
  near: LibraryTrackNear | null,
): number | null {
  const digest = near?.digests.get(track.id);
  return near && digest ? trackDigestDistanceM(digest, near.from) : null;
}

/**
 * The order to compute missing digests in: the rows as shown first, so what is on screen gets
 * its thumbnail before anything below it, then the rest of the tab. A Nearby list is ordered
 * by the digests themselves, so it takes the tab's own order instead of chasing its own.
 */
export function libraryDigestOrder(
  shown: readonly TrackRecord[],
  tab: readonly TrackRecord[],
  sort: LibraryTrackSort,
): string[] {
  const ids = (sort === 'nearby' ? tab : [...shown, ...tab]).map((track) => track.id);
  return [...new Set(ids)];
}

export function libraryTracks(
  tracks: readonly TrackRecord[],
  view: 'courses' | 'activities',
  sport: string | null,
  year: number | null,
  sort: LibraryTrackSort = 'newest',
  near: LibraryTrackNear | null = null,
): TrackRecord[] {
  // Nearby ranks by the nearest stretch of each line, so a long ridge run passing the map
  // centre counts as near even when it started far away. Tracks not yet measured follow,
  // newest first, rather than being guessed into place.
  const away =
    sort === 'nearby' && near
      ? new Map(tracks.map((track) => [track.id, libraryTrackAwayM(track, near) ?? Infinity]))
      : null;
  return tracks
    .filter((track) => {
      const kind = libraryTrackKind(track);
      if (view === 'activities' ? kind !== 'activity' : kind === 'activity' || isAreaTrack(track))
        return false;
      if (sport && libraryTrackSport(track) !== sport) return false;
      if (year && activityYear(track) !== year) return false;
      return true;
    })
    .sort((a, b) => {
      if (away) {
        const nearer = away.get(a.id)! - away.get(b.id)!;
        if (nearer) return Number.isNaN(nearer) ? 0 : nearer;
      }
      if (sort === 'name') return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
      if (sort === 'distance')
        return (
          (b.stats['distanceM'] ?? 0) - (a.stats['distanceM'] ?? 0) || a.name.localeCompare(b.name)
        );
      if (view === 'activities') {
        const date = (activityDate(b) ?? '').localeCompare(activityDate(a) ?? '');
        if (date) return sort === 'oldest' ? -date : date;
      }
      return (
        (sort === 'oldest' ? a.createdAt - b.createdAt : b.createdAt - a.createdAt) ||
        a.name.localeCompare(b.name)
      );
    });
}

export function librarySports(tracks: readonly TrackRecord[]): string[] {
  return [
    ...new Set(tracks.map(libraryTrackSport).filter((sport): sport is string => !!sport)),
  ].sort();
}

export function activityYears(tracks: readonly TrackRecord[]): number[] {
  return [
    ...new Set(tracks.map(activityYear).filter((year): year is number => year !== null)),
  ].sort((a, b) => b - a);
}

/** Sport filters with how many tracks each holds, largest first — the order a thumb wants. */
export function librarySportCounts(
  tracks: readonly TrackRecord[],
): { sport: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const track of tracks) {
    const sport = libraryTrackSport(track);
    if (sport) counts.set(sport, (counts.get(sport) ?? 0) + 1);
  }
  return [...counts]
    .map(([sport, count]) => ({ sport, count }))
    .sort((a, b) => b.count - a.count || a.sport.localeCompare(b.sport));
}

/** Year filters with their activity counts, newest first. */
export function activityYearCounts(
  tracks: readonly TrackRecord[],
): { year: number; count: number }[] {
  const counts = new Map<number, number>();
  for (const track of tracks) {
    const year = activityYear(track);
    if (year !== null) counts.set(year, (counts.get(year) ?? 0) + 1);
  }
  return [...counts].map(([year, count]) => ({ year, count })).sort((a, b) => b.year - a.year);
}

/**
 * A track row's one line under its name. An activity leads with the day it was recorded and its
 * sport; a course copy says it came from Garmin. Each fact once: the row used to repeat the
 * provenance ("Garmin recording · Atlas copy"), the date (recorded and GPX start) and the sport
 * (text and tag chip), which wrapped to three lines on a phone.
 */
export function libraryTrackLine(
  track: TrackRecord,
  nowMs = Date.now(),
  awayM: number | null = null,
): string {
  // In a Nearby list the line leads with the fact the list is ordered by. "away" keeps it
  // from reading as the track's own length, which the same line also states.
  const away = awayM === null ? [] : [tr('{distance} away', { distance: fmtDistanceM(awayM) })];
  const kind = libraryTrackKind(track);
  if (kind === 'track')
    return [
      ...away,
      libraryTrackSport(track),
      trackListLine(track.stats, nowMs, track.tags.includes('atlas-profile:boat')),
    ]
      .filter(Boolean)
      .join(' · ');
  const sport = libraryTrackSport(track);
  const recorded = activityDate(track);
  const parts: string[] = [...away];
  if (kind === 'activity' && recorded) {
    const [year, month, day] = recorded.split('-').map(Number) as [number, number, number];
    parts.push(fmtShortDate(new Date(year, month - 1, day).getTime(), nowMs));
  } else if (kind === 'course') parts.push(tr('Garmin course'));
  if (sport) parts.push(sport);
  const summary =
    kind === 'activity' && recorded ? trackSummary(track.stats) : trackListLine(track.stats, nowMs);
  if (summary) parts.push(summary);
  return parts.join(' · ');
}

/**
 * The tags a track row offers as filters: the user's own. A Garmin copy also carries its raw
 * type (`trail_running`), which the row already says as its sport.
 */
export function libraryTrackTags(track: TrackRecord): string[] {
  const tags = userTags(track.tags).filter((tag) => !tag.startsWith('atlas-profile:'));
  if (libraryTrackKind(track) === 'track') return tags;
  const type = garminTypeTag(track.tags);
  return tags.filter((tag) => tag !== type);
}

export type LibraryTrackSort = 'newest' | 'oldest' | 'name' | 'distance' | 'nearby';
export type LibraryPlaceSort = 'manual' | 'name' | 'recent' | 'folder' | 'nearby';

/** A normal exported/synced tag keeps shortcuts usable offline without a second place copy. */
export const QUICK_ACCESS_TAG = 'quick-access';
export const isQuickAccess = (place: Pick<PlaceRecord, 'tags'>): boolean =>
  place.tags.includes(QUICK_ACCESS_TAG);
export const quickAccessTags = (place: Pick<PlaceRecord, 'tags'>): string[] =>
  isQuickAccess(place)
    ? place.tags.filter((tag) => tag !== QUICK_ACCESS_TAG)
    : [...place.tags, QUICK_ACCESS_TAG];

/**
 * Quick access is a handful of one-tap shortcuts, not another list: past this many it folds
 * into a More tile instead of growing down the sheet.
 */
export const QUICK_ACCESS_LIMIT = 6;

/**
 * The Quick access tiles to draw. Up to the limit every pinned place shows; past it one slot
 * goes to a More tile counting the rest, until the user opens it.
 */
export function quickAccessTiles<T extends Pick<PlaceRecord, 'tags'>>(
  places: readonly T[],
  expanded: boolean,
): { shown: T[]; more: number } {
  const pinned = places.filter(isQuickAccess);
  if (expanded || pinned.length <= QUICK_ACCESS_LIMIT) return { shown: pinned, more: 0 };
  const shown = pinned.slice(0, QUICK_ACCESS_LIMIT - 1);
  return { shown, more: pinned.length - shown.length };
}

/**
 * How many of a list's tracks the map draws — by their own eye and every folder above them.
 * The Routes and Activities summary ("On map · 3 of 225") reports this instead of writing a
 * visibility line under every row.
 */
export function libraryOnMapCount(
  listed: readonly TrackRecord[],
  tracks: readonly TrackRecord[],
  collections: readonly CollectionRecord[],
): number {
  const drawn = new Set(visibleOnMap(tracks, collections).map((track) => track.id));
  return listed.filter((track) => drawn.has(track.id)).length;
}

/**
 * Places in a list's order. `nearby` measures from `from` — the map view's centre, so the list
 * answers "what have I saved around here" for wherever the map is, with or without a GPS fix;
 * with no centre yet it falls back to name order rather than an arbitrary one.
 */
export function libraryPlaces(
  places: readonly PlaceRecord[],
  folders: readonly CollectionRecord[],
  sort: LibraryPlaceSort,
  from: LatLng | null = null,
): PlaceRecord[] {
  if (sort === 'nearby' && from) {
    const distance = new Map(places.map((place) => [place.id, haversineM(from, place)]));
    return [...places].sort(
      (a, b) =>
        distance.get(a.id)! - distance.get(b.id)! ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
  }
  const names = new Map(folders.map((folder) => [folder.id, folder.name]));
  return [...places].sort((a, b) => {
    if (sort === 'recent') return b.createdAt - a.createdAt || a.name.localeCompare(b.name);
    if (sort === 'folder') {
      const folder = (names.get(a.collectionId ?? '') ?? '').localeCompare(
        names.get(b.collectionId ?? '') ?? '',
      );
      if (folder) return folder;
    }
    if (sort === 'manual') return a.sortIndex - b.sortIndex || a.name.localeCompare(b.name);
    return a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
  });
}

/**
 * Human context belongs in lists; coordinates remain in the place details. Given `from` (the
 * map centre a nearby list is sorted by), the line leads with how far away the place is — the
 * fact that list is ordered by, so the order reads as an answer rather than a shuffle. What
 * kind of place it is comes next: "Café" tells two saved places apart before their folder does.
 */
export function libraryPlaceLine(
  place: PlaceRecord,
  folders: readonly CollectionRecord[],
  from: LatLng | null = null,
): string {
  const folder = folders.find((item) => item.id === place.collectionId)?.name;
  const context = [place.category, folder, place.address || place.notes.split('\n')[0]].filter(
    Boolean,
  );
  if (from) return [fmtDistanceM(haversineM(from, place)), ...context].join(' · ');
  return context.join(' · ') || tr('Saved place');
}

/** Folder suppression is a map state, never a disabled or faded library item. */
export function libraryVisibility(
  item: { visible: boolean; collectionId: string | null },
  folders: readonly CollectionRecord[],
): string {
  if (!item.visible) return tr('Hidden from map');
  const byId = new Map(folders.map((folder) => [folder.id, folder]));
  const seen = new Set<string>();
  let id = item.collectionId;
  while (id !== null && !seen.has(id)) {
    seen.add(id);
    const folder = byId.get(id);
    if (!folder) break;
    if (!folder.visible) return tr('Hidden by {name}', { name: folder.name });
    id = folder.parentId;
  }
  return tr('On map');
}

export interface SavedRouteMetadata {
  profile: RoutingProfile;
  durationMs: number;
}
const ROUTE_SPORTS: Record<RoutingProfile, string> = {
  car: tr('Driving'),
  bike: tr('Cycling'),
  foot: tr('Walking'),
  hike: tr('Hiking'),
  run: tr('Running'),
  boat: tr('Boating'),
};
export function plannedRouteMetadata(metadata?: SavedRouteMetadata): {
  tags: string[];
  stats: Record<string, number>;
} {
  if (!metadata) return { tags: [], stats: {} };
  return {
    tags: [`atlas-profile:${metadata.profile}`],
    stats:
      Number.isFinite(metadata.durationMs) && metadata.durationMs > 0
        ? { durationMs: metadata.durationMs }
        : {},
  };
}

/** Old unnamed pins used their coordinates as a generated name; keep that in details only. */
export function libraryPlaceName(
  place: Pick<PlaceRecord, 'name' | 'address' | 'notes'> & { category?: string },
): string {
  return /^[+-]?\d+(?:\.\d+)?\s*,\s*[+-]?\d+(?:\.\d+)?$/.test(place.name.trim())
    ? place.address || place.category || place.notes.split('\n')[0] || tr('Saved place')
    : place.name;
}

/** Bookkeeping is kept in exports/sync, outside user-facing tag fields and suggestions. */
export function libraryEditableTags(tags: readonly string[]): string[] {
  return userTags([...tags]).filter(
    (tag) => tag !== QUICK_ACCESS_TAG && !tag.startsWith('atlas-profile:'),
  );
}
export function mergeLibraryTags(original: readonly string[], edited: readonly string[]): string[] {
  const editable = new Set(libraryEditableTags(original));
  return [...original.filter((tag) => !editable.has(tag)), ...libraryEditableTags(edited)];
}
