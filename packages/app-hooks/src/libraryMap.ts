import type { LngLatBbox } from '@atlas/core';
import { trackDigestInBbox, type TrackDigest } from '@atlas/gpx';
import type { PlaceRecord, TrackRecord } from '@atlas/storage';

/** The library list, seen on the map: which rows are in view, and what to mark there. */

export interface LibraryTracksInView {
  tracks: TrackRecord[];
  /**
   * Tracks that may be in view but have not been measured yet, so the list can say it is
   * incomplete instead of passing as the whole answer. A track with no length has no line to
   * measure and is never waited for.
   */
  pending: number;
}

/** The listed tracks with any stretch inside the visible map, in the order they came. */
export function libraryTracksInView(
  tracks: readonly TrackRecord[],
  digests: ReadonlyMap<string, TrackDigest>,
  bbox: LngLatBbox,
): LibraryTracksInView {
  let pending = 0;
  const inView = tracks.filter((track) => {
    const digest = digests.get(track.id);
    if (digest) return trackDigestInBbox(digest, bbox);
    if ((track.stats['distanceM'] ?? 0) > 0) pending++;
    return false;
  });
  return { tracks: inView, pending };
}

/** The listed places inside the visible map, in the order they came. */
export function libraryPlacesInView(
  places: readonly PlaceRecord[],
  [w, s, e, n]: LngLatBbox,
): PlaceRecord[] {
  return places.filter(
    (place) => place.lng >= w && place.lng <= e && place.lat >= s && place.lat <= n,
  );
}

/** What a narrowed list asks the map to mark. Null: the list is whole, and nothing is marked. */
export interface LibraryMatches {
  tracks: readonly TrackRecord[];
  places: readonly PlaceRecord[];
}

/**
 * A narrowed list as map features — a line per track, a point per place, each carrying the id
 * of the record a tap on it opens. Matches hidden from the map are included: the list lists
 * them, and "where is this one" is the question being asked.
 */
export function libraryMatchFeatures(
  matches: LibraryMatches | null,
  digests: ReadonlyMap<string, TrackDigest>,
): GeoJSON.FeatureCollection<
  GeoJSON.MultiLineString | GeoJSON.Point,
  { kind: 'track' | 'place'; recordId: string }
> {
  const features: GeoJSON.Feature<
    GeoJSON.MultiLineString | GeoJSON.Point,
    { kind: 'track' | 'place'; recordId: string }
  >[] = [];
  for (const track of matches?.tracks ?? []) {
    // A one-point segment is no line: drop it rather than hand the map an invalid geometry.
    const line = (digests.get(track.id)?.line ?? []).filter((segment) => segment.length > 1);
    if (line.length === 0) continue;
    features.push({
      type: 'Feature',
      properties: { kind: 'track', recordId: track.id },
      geometry: {
        type: 'MultiLineString',
        coordinates: line.map((segment) => segment.map(([lat, lng]) => [lng, lat])),
      },
    });
  }
  for (const place of matches?.places ?? []) {
    features.push({
      type: 'Feature',
      properties: { kind: 'place', recordId: place.id },
      geometry: { type: 'Point', coordinates: [place.lng, place.lat] },
    });
  }
  return { type: 'FeatureCollection', features };
}
