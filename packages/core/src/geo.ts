/**
 * Geometry and geography: coordinate types, distance, bounding boxes, Web
 * Mercator scaling, and the GeoJSON shapes the map scenes feed to their
 * sources.
 */
import { NM_M } from './marine.js';
import { drainSteps, type Steps } from './steps.js';

/** WGS84 coordinate. */
export interface LatLng {
  lat: number;
  lng: number;
}

/** Geographic bounding box (south-west / north-east corners). */
export interface BBox {
  sw: LatLng;
  ne: LatLng;
}

/** Great-circle distance between two points in meters (haversine, WGS84 mean radius). */
export function haversineM(a: LatLng, b: LatLng): number {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * toRad;
  const dLng = (b.lng - a.lng) * toRad;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = sinLat * sinLat + Math.cos(a.lat * toRad) * Math.cos(b.lat * toRad) * sinLng * sinLng;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Cumulative great-circle length of a polyline in meters (0 for < 2 points). */
export function pathLengthM(points: LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += haversineM(points[i - 1]!, points[i]!);
  return total;
}

/**
 * The point reached by travelling `distanceM` metres from `from` along an
 * initial `bearingDeg` (clockwise from north). Spherical model, matching
 * {@link haversineM}; used to draw radius rings and range circles.
 */
export function destinationPoint(from: LatLng, bearingDeg: number, distanceM: number): LatLng {
  const R = 6371008.8;
  const toRad = Math.PI / 180;
  const d = distanceM / R;
  const brng = bearingDeg * toRad;
  const lat1 = from.lat * toRad;
  const lng1 = from.lng * toRad;
  const sinLat2 = Math.sin(lat1) * Math.cos(d) + Math.cos(lat1) * Math.sin(d) * Math.cos(brng);
  const lat2 = Math.asin(sinLat2);
  const lng2 =
    lng1 +
    Math.atan2(
      Math.sin(brng) * Math.sin(d) * Math.cos(lat1),
      Math.cos(d) - Math.sin(lat1) * sinLat2,
    );
  return { lat: lat2 / toRad, lng: ((lng2 / toRad + 540) % 360) - 180 };
}

/** Compass bearing from `a` to `b` in degrees, for the short distances of a map view. */
export function bearingDeg(a: LatLng, b: LatLng): number {
  const east = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  return ((Math.atan2(east, b.lat - a.lat) * 180) / Math.PI + 360) % 360;
}

/**
 * A geodesic circle of `radiusM` around `center`, as a closed GeoJSON Polygon
 * feature (`steps` vertices). Shared by the web and native measure tools so a
 * radius ring is the same shape on both — no Turf dependency, same spherical
 * model as the rest of this module.
 */
export function circleFeature(
  center: LatLng,
  radiusM: number,
  properties: GeoJSON.GeoJsonProperties = {},
  steps = 64,
): GeoJSON.Feature<GeoJSON.Polygon> {
  const ring: number[][] = [];
  for (let i = 0; i < steps; i++) {
    const p = destinationPoint(center, (i / steps) * 360, radiusM);
    ring.push([p.lng, p.lat]);
  }
  ring.push(ring[0]!); // close the ring
  return {
    type: 'Feature',
    properties,
    geometry: { type: 'Polygon', coordinates: [ring] },
  };
}

/** Whether a point lies inside a bounding box (inclusive). Does not handle antimeridian-crossing boxes. */
export function bboxContains(bbox: BBox, point: LatLng): boolean {
  return (
    point.lat >= bbox.sw.lat &&
    point.lat <= bbox.ne.lat &&
    point.lng >= bbox.sw.lng &&
    point.lng <= bbox.ne.lng
  );
}

/**
 * Whether `outer` fully contains `inner` (inclusive). Used by the offline pack
 * producer to refuse a region its master datasets do not cover: cutting a bbox
 * that reaches past the source yields a valid, empty archive rather than an
 * error, so nothing downstream would notice. Does not handle
 * antimeridian-crossing boxes.
 */
export function bboxCovers(outer: BBox, inner: BBox): boolean {
  return bboxContains(outer, inner.sw) && bboxContains(outer, inner.ne);
}

// ---- Map GeoJSON helpers (line sources shared by the app map scenes) ----

/** A route/track line as a GeoJSON Feature, from [lng, lat] coordinate pairs. */
export function lineStringFeature(coords: number[][]) {
  return {
    type: 'Feature' as const,
    properties: {},
    geometry: { type: 'LineString' as const, coordinates: coords },
  };
}

/** Named bounding-box outlines (e.g. offline-pack coverage rectangles). */
export function bboxOutlinesFeatureCollection(items: { name: string; bbox: BBox }[]) {
  return {
    type: 'FeatureCollection' as const,
    features: items.map(({ name, bbox: { sw, ne } }) => ({
      type: 'Feature' as const,
      properties: { name },
      geometry: {
        type: 'LineString' as const,
        coordinates: [
          [sw.lng, sw.lat],
          [ne.lng, sw.lat],
          [ne.lng, ne.lat],
          [sw.lng, ne.lat],
          [sw.lng, sw.lat],
        ],
      },
    })),
  };
}

// ---- Map marker scaling ----

const MARKER_FULL_ZOOM = 12; // full size from this zoom in
const MARKER_MIN_ZOOM = 7; // fully shrunk from this zoom out
const MARKER_MIN_SCALE = 0.5;

/**
 * Screen-size scale factor for place/pin markers at a given zoom. Markers keep
 * full size at city zooms and shrink linearly to half size when zoomed out to
 * region/country level, so a screenful of saved pins doesn't blanket the map.
 * Web applies it as a CSS var on its DOM markers; Android draws pins as a
 * symbol layer and uses {@link MARKER_SCALE_ICON_SIZE}, the same curve.
 */
export function markerScaleForZoom(zoom: number): number {
  if (zoom >= MARKER_FULL_ZOOM) return 1;
  if (zoom <= MARKER_MIN_ZOOM) return MARKER_MIN_SCALE;
  return (
    MARKER_MIN_SCALE +
    ((zoom - MARKER_MIN_ZOOM) / (MARKER_FULL_ZOOM - MARKER_MIN_ZOOM)) * (1 - MARKER_MIN_SCALE)
  );
}

/**
 * {@link markerScaleForZoom} as a MapLibre `icon-size` expression: the style
 * evaluates it per frame, so a pin layer scales smoothly while zooming instead
 * of re-rendering the scene at quantized steps.
 */
export const MARKER_SCALE_ICON_SIZE: [
  'interpolate',
  ['linear'],
  ['zoom'],
  number,
  number,
  number,
  number,
] = ['interpolate', ['linear'], ['zoom'], MARKER_MIN_ZOOM, MARKER_MIN_SCALE, MARKER_FULL_ZOOM, 1];

/**
 * Web Mercator ground resolution at a latitude and zoom, in metres per pixel.
 * Uses 512 px tiles, matching MapLibre's zoom convention on both web and
 * native — a 256 px assumption would be off by exactly one zoom level.
 */
export function metersPerPixel(lat: number, zoom: number): number {
  const EQUATOR_M = 40075016.686;
  return (EQUATOR_M * Math.cos((lat * Math.PI) / 180)) / (512 * Math.pow(2, zoom));
}

/** A scale bar's rounded length: the distance it represents and its pixel width. */
export interface ScaleBar {
  meters: number;
  widthPx: number;
  label: string;
}

/**
 * Pick the largest "nice" round distance that fits within `maxWidthPx`, mirroring
 * MapLibre's 1/2/3/5/10 × 10^n stepping so the web control and the hand-drawn
 * native bar agree. Always metric: Atlas never renders feet or miles, whatever
 * the device locale says (MapLibre Native's own ScaleBarPlugin does, which is
 * why Android draws its own).
 *
 * `nautical` is for a map put up for a boat: round nautical miles, and metres
 * below a tenth of one, as every other distance there is written.
 */
export function scaleBarFor(
  lat: number,
  zoom: number,
  maxWidthPx: number,
  nautical = false,
): ScaleBar {
  const mpp = metersPerPixel(lat, zoom);
  const maxMeters = mpp * maxWidthPx;
  if (nautical && maxMeters >= NM_M / 10) {
    const nm = roundLength(maxMeters / NM_M);
    const meters = nm * NM_M;
    return { meters, widthPx: meters / mpp, label: `${Number(nm.toPrecision(2))} nm` };
  }
  const meters = roundLength(maxMeters);
  return {
    meters,
    widthPx: meters / mpp,
    label: meters >= 1000 ? `${meters / 1000} km` : `${meters} m`,
  };
}

/** The largest 1, 2, 3 or 5 × 10^n that is no longer than `max`. */
function roundLength(max: number): number {
  const magnitude = Math.pow(10, Math.floor(Math.log10(max)));
  const rel = max / magnitude;
  const step = rel >= 10 ? 10 : rel >= 5 ? 5 : rel >= 3 ? 3 : rel >= 2 ? 2 : 1;
  return step * magnitude;
}

/**
 * Decode a Google/Valhalla-encoded polyline to `[lat, lng]` pairs.
 *
 * One codec, two precisions in Atlas: Valhalla emits precision 6, while the
 * classic Google encoding used by Entur's journey planner is precision 5.
 * Passing the wrong one silently lands the geometry off the coast of Africa,
 * so callers state it rather than relying on a default.
 */
export function decodePolyline(encoded: string, precision = 6): [number, number][] {
  const factor = 10 ** precision;
  const coords: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;
  while (index < encoded.length) {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lat += result & 1 ? ~(result >> 1) : result >> 1;
    result = 0;
    shift = 0;
    do {
      byte = encoded.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    lng += result & 1 ? ~(result >> 1) : result >> 1;
    coords.push([lat / factor, lng / factor]);
  }
  return coords;
}

/** Encode points using the Google/Valhalla signed-delta polyline codec. */
export function encodePolyline(
  points: readonly { readonly lat: number; readonly lng: number }[],
  precision = 6,
): string {
  const factor = 10 ** precision;
  let previousLat = 0;
  let previousLng = 0;
  let encoded = '';
  const append = (delta: number) => {
    // Arithmetic rather than bitwise shifts keeps the helper correct if a
    // caller needs more than precision 6 (bitwise operators truncate to i32).
    let value = delta < 0 ? -delta * 2 - 1 : delta * 2;
    while (value >= 0x20) {
      encoded += String.fromCharCode(0x20 + (value % 0x20) + 63);
      value = Math.floor(value / 0x20);
    }
    encoded += String.fromCharCode(value + 63);
  };
  for (const point of points) {
    const lat = Math.round(point.lat * factor);
    const lng = Math.round(point.lng * factor);
    append(lat - previousLat);
    append(lng - previousLng);
    previousLat = lat;
    previousLng = lng;
  }
  return encoded;
}

/** Perpendicular distance from `p` to the segment `a`→`b`, in local tangent metres. */
const perpendicularM = (p: LatLng, a: LatLng, b: LatLng): number => {
  const cosLat = Math.cos((p.lat * Math.PI) / 180);
  const ax = (a.lng - p.lng) * cosLat;
  const ay = a.lat - p.lat;
  const dx = (b.lng - a.lng) * cosLat;
  const dy = b.lat - a.lat;
  const denom = dx * dx + dy * dy;
  const t = denom === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / denom));
  return Math.hypot(ax + t * dx, ay + t * dy) * 111_320;
};

/**
 * The shortest distance from `p` to a polyline, in metres: to its nearest segment, not its
 * nearest vertex, so a long straight leg passing close by still counts as close. Local
 * tangent-plane maths — exact enough to rank "what passes near here", not to survey.
 */
export function distanceToLineM(p: LatLng, line: readonly LatLng[]): number {
  if (line.length === 0) return Infinity;
  if (line.length === 1) return haversineM(p, line[0]!);
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const d = perpendicularM(p, line[i - 1]!, line[i]!);
    if (d < best) best = d;
  }
  return best;
}

/** Vertices one Douglas–Peucker pass looks at; a longer line is simplified a block at a time. */
const SIMPLIFY_BLOCK = 1024;

/**
 * Douglas–Peucker, for *drawn* copies of a line only — vertices that are ink,
 * not evidence. The traffic corridor table drops from 32 877 to 5 200 vertices
 * at 10 m, and a 1 Hz running track loses most of its points at a few metres;
 * anything that measures along the line (matching, stats, profiles) keeps the
 * full geometry.
 *
 * A long line is cut into blocks whose end vertices always stay. The algorithm is quadratic on
 * a winding line: 100 000 recorded points at 3 m took 7.5 s whole. The result is within the same
 * tolerance, at a cost of at most one extra vertex per block.
 */
export function* simplifyLineSteps<T extends LatLng>(
  points: readonly T[],
  toleranceM: number,
): Steps<T[]> {
  const count = points.length;
  if (count < 3) return [...points];
  const lat = new Float64Array(count);
  const lng = new Float64Array(count);
  const cos = new Float64Array(count);
  for (let i = 0; i < count; i++) {
    const p = points[i]!;
    lat[i] = p.lat;
    lng[i] = p.lng;
    cos[i] = Math.cos((p.lat * Math.PI) / 180);
    if (i % 8192 === 8191) yield 0;
  }
  // Compared squared and in degrees, so the inner loop has no square root.
  const limit = (toleranceM / 111_320) ** 2;
  const keep = new Uint8Array(count);
  keep[0] = 1;
  // Iterative rather than recursive: the stack depth is data-dependent by nature.
  const spans: number[] = [];
  for (let start = 0; start < count - 1; start += SIMPLIFY_BLOCK) {
    // A short tail joins the last block instead of pinning a vertex of its own.
    const rest = count - 1 - start;
    const end = rest < SIMPLIFY_BLOCK * 2 ? count - 1 : start + SIMPLIFY_BLOCK;
    keep[end] = 1;
    spans.push(start, end);
    while (spans.length > 0) {
      const hi = spans.pop()!;
      const lo = spans.pop()!;
      const loLat = lat[lo]!;
      const loLng = lng[lo]!;
      const dy = lat[hi]! - loLat;
      const dLng = lng[hi]! - loLng;
      let farthest = -1;
      let worst = limit;
      for (let i = lo + 1; i < hi; i++) {
        const cosLat = cos[i]!;
        const ax = (loLng - lng[i]!) * cosLat;
        const ay = loLat - lat[i]!;
        const dx = dLng * cosLat;
        const denom = dx * dx + dy * dy;
        const along = denom === 0 ? 0 : -(ax * dx + ay * dy) / denom;
        const t = along < 0 ? 0 : along > 1 ? 1 : along;
        const x = ax + t * dx;
        const y = ay + t * dy;
        const distance = x * x + y * y;
        if (distance > worst) {
          worst = distance;
          farthest = i;
        }
      }
      if (farthest > 0) {
        keep[farthest] = 1;
        spans.push(lo, farthest, farthest, hi);
      }
    }
    if (end === count - 1) break;
    yield end / count;
  }
  return points.filter((_, index) => keep[index] === 1);
}

export function simplifyLine<T extends LatLng>(points: readonly T[], toleranceM: number): T[] {
  return drainSteps(simplifyLineSteps(points, toleranceM));
}
