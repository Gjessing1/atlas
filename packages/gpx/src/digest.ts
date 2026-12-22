import {
  distanceToLineM,
  drainSteps,
  simplifyLineSteps,
  type LatLng,
  type LngLatBbox,
  type Steps,
} from '@atlas/core';
import type { TrackData } from './model.js';

/**
 * What a library row needs to know about a track's geometry without opening its GPX: where it
 * starts, and a drawing-sized copy of its line. Derived and disposable — the GPX stays the
 * record — so it is cached per device and recomputed whenever the GPX may have changed.
 */
export interface TrackDigest {
  /** The first point of the first segment: where following the track begins. */
  start: LatLng;
  /** At most `DIGEST_MAX_VERTICES` `[lat, lng]` vertices in all, rounded to ~1 m. */
  line: [number, number][][];
}

/**
 * A thumbnail is ~40 px across and must read as the whole track's outline, so a winding
 * trail keeps its switchbacks: 64 vertices coarsened long loops into a few straight strokes.
 * Still a few KB per track, so caching one for every activity on a phone stays cheap.
 */
const DIGEST_MAX_VERTICES = 200;

/** The digest of a parsed track, or null when it has no points at all. */
export function* trackDigestSteps(data: TrackData): Steps<TrackDigest | null> {
  const segments = data.segments.filter((segment) => segment.length > 0);
  const first = segments[0]?.[0];
  if (!first) return null;
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const segment of segments)
    for (const p of segment) {
      if (p.lat < south) south = p.lat;
      if (p.lat > north) north = p.lat;
      if (p.lng < west) west = p.lng;
      if (p.lng > east) east = p.lng;
    }
  const cosLat = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const spanM = Math.max(north - south, (east - west) * cosLat) * 111_320;
  // The thumbnail alone would do with half a pixel of its 40 (a 1/80 of the span), but the
  // library also marks matches on the map with this line, where that is a visible detour: a
  // 20 km ride would be 250 m off. Start much finer and coarsen until the line fits; each
  // pass thins the previous one, so a long recording is walked in full only once.
  let toleranceM = Math.max(spanM / 400, 1);
  let simplified: LatLng[][] = [];
  for (const segment of segments) simplified.push(yield* simplifyLineSteps(segment, toleranceM));
  while (simplified.reduce((sum, s) => sum + s.length, 0) > DIGEST_MAX_VERTICES) {
    toleranceM *= 1.25;
    const coarser: LatLng[][] = [];
    for (const segment of simplified) coarser.push(yield* simplifyLineSteps(segment, toleranceM));
    simplified = coarser;
  }
  const round = (value: number): number => Math.round(value * 1e5) / 1e5;
  return {
    start: { lat: first.lat, lng: first.lng },
    line: simplified.map((segment) => segment.map((p) => [round(p.lat), round(p.lng)])),
  };
}

export const computeTrackDigest = (data: TrackData): TrackDigest | null =>
  drainSteps(trackDigestSteps(data));

/** A stored digest read back, or null when it is not one (a corrupt or foreign value). */
export function parseTrackDigest(value: unknown): TrackDigest | null {
  if (typeof value !== 'object' || value === null) return null;
  const { start, line } = value as Partial<TrackDigest>;
  if (
    typeof start?.lat !== 'number' ||
    typeof start.lng !== 'number' ||
    !Array.isArray(line) ||
    !line.every(
      (segment) =>
        Array.isArray(segment) &&
        segment.every(
          (p) => Array.isArray(p) && typeof p[0] === 'number' && typeof p[1] === 'number',
        ),
    )
  )
    return null;
  return { start: { lat: start.lat, lng: start.lng }, line };
}

/** How close a track passes to `from`, in metres: its nearest stretch, not its start. */
export function trackDigestDistanceM(digest: TrackDigest, from: LatLng): number {
  let best = Infinity;
  for (const segment of digest.line) {
    const d = distanceToLineM(
      from,
      segment.map(([lat, lng]) => ({ lat, lng })),
    );
    if (d < best) best = d;
  }
  return best;
}

/** Whether the segment a→b touches the box (Liang–Barsky clipping, in degrees). */
function segmentInBbox(
  a: readonly [number, number],
  b: readonly [number, number],
  [w, s, e, n]: LngLatBbox,
): boolean {
  const [lat, lng] = a;
  const dLat = b[0] - lat;
  const dLng = b[1] - lng;
  let enter = 0;
  let leave = 1;
  for (const [delta, room] of [
    [-dLng, lng - w],
    [dLng, e - lng],
    [-dLat, lat - s],
    [dLat, n - lat],
  ] as const) {
    if (delta === 0) {
      if (room < 0) return false;
      continue;
    }
    const t = room / delta;
    if (delta < 0) enter = Math.max(enter, t);
    else leave = Math.min(leave, t);
    if (enter > leave) return false;
  }
  return true;
}

/**
 * Whether any stretch of a track crosses the box — the line itself, not its bounding box: a
 * loop around a lake is not "in" a view of the middle of the lake.
 */
export function trackDigestInBbox(digest: TrackDigest, bbox: LngLatBbox): boolean {
  return digest.line.some((segment) =>
    segment.length === 1
      ? segmentInBbox(segment[0]!, segment[0]!, bbox)
      : segment.some((point, i) => i > 0 && segmentInBbox(segment[i - 1]!, point, bbox)),
  );
}

/**
 * The digest's line as an SVG path filling a `size`×`size` box less `pad` on each side,
 * north up and true to shape (longitude shrunk by latitude), centred on the short axis. One
 * string both clients draw — web as `<path d>`, Android through react-native-svg.
 */
export function trackThumbnailPath(digest: TrackDigest, size: number, pad = 2): string {
  const points = digest.line.flat();
  if (points.length === 0) return '';
  let south = Infinity;
  let north = -Infinity;
  let west = Infinity;
  let east = -Infinity;
  for (const [lat, lng] of points) {
    if (lat < south) south = lat;
    if (lat > north) north = lat;
    if (lng < west) west = lng;
    if (lng > east) east = lng;
  }
  const cosLat = Math.cos((((south + north) / 2) * Math.PI) / 180);
  const width = (east - west) * cosLat;
  const height = north - south;
  const inner = size - pad * 2;
  const scale = Math.max(width, height) > 0 ? inner / Math.max(width, height) : 0;
  const offsetX = pad + (inner - width * scale) / 2;
  const offsetY = pad + (inner - height * scale) / 2;
  const fmt = (value: number): string => String(Math.round(value * 10) / 10);
  return digest.line
    .filter((segment) => segment.length > 0)
    .map((segment) => {
      const drawn = segment.length === 1 ? [segment[0]!, segment[0]!] : segment;
      return drawn
        .map(
          ([lat, lng], index) =>
            `${index === 0 ? 'M' : 'L'}${fmt(offsetX + (lng - west) * cosLat * scale)} ${fmt(
              offsetY + (north - lat) * scale,
            )}`,
        )
        .join(' ');
    })
    .join(' ');
}
