import { decodePolyline, encodePolyline, type LatLng } from '../geo.js';
import type { LngLatBbox } from '../geoproject.js';
import type { LngLat } from './geometry.js';

/**
 * Kystverket's speed limits for leisure craft as shapes, cut into fixed map
 * cells: a client fetches the cell it is in, keeps it, and answers "may I go
 * this fast?" itself. The map layer of the same limits stays Kystverket's own
 * picture (`sea-speed-limits`).
 */

export interface SeaSpeedLimitArea {
  id: string;
  /** Null: an area is registered but its limit is not stated (the register says 0). */
  knots: number | null;
  /** `dd.mm`, both days included. 01.01–31.12 is all year; it may run over new year. */
  from: string;
  to: string;
  regulation: string;
  url?: string;
  /** Who set it. */
  setBy?: string;
  /** Municipality, or "Kystverket" for the state limits. */
  place?: string;
  /** The register says there are more rules here than the speed. */
  otherRules?: boolean;
  /**
   * Polygons of this cell only, each ring an encoded polyline (`speedLimitRing`).
   * As written-out coordinates one cell of the inner Oslofjord is five times the size.
   */
  polygons: string[][];
}

/** About a metre. */
const RING_PRECISION = 5;

export function encodeSpeedLimitRing(ring: readonly LngLat[]): string {
  return encodePolyline(
    ring.map(([lng, lat]) => ({ lat, lng })),
    RING_PRECISION,
  );
}

export function speedLimitRing(encoded: string): LngLat[] {
  return decodePolyline(encoded, RING_PRECISION).map(([lat, lng]): LngLat => [lng, lat]);
}

/** `GET /api/sea/speed-limits/:x/:y`. */
export interface SeaSpeedLimitCell {
  x: number;
  y: number;
  /** Day the register was read, `YYYY-MM-DD`. */
  asOf: string;
  areas: SeaSpeedLimitArea[];
}

/**
 * Web-mercator zoom of a cell: about 10 km across at 60° N. The skerries set its
 * size: at zoom 9 their outlines alone were over a megabyte a cell.
 */
export const SPEED_LIMIT_CELL_ZOOM = 11;
/** Cells along each axis: an `x` or `y` is below this. */
export const SPEED_LIMIT_CELLS = 2 ** SPEED_LIMIT_CELL_ZOOM;
const N = SPEED_LIMIT_CELLS;

export function speedLimitCellOf(p: LatLng): { x: number; y: number } {
  const r = (Math.max(-85, Math.min(85, p.lat)) * Math.PI) / 180;
  return {
    x: Math.min(N - 1, Math.max(0, Math.floor(((p.lng + 180) / 360) * N))),
    y: Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * N),
  };
}

export function speedLimitCellBbox({ x, y }: { x: number; y: number }): LngLatBbox {
  const lng = (i: number) => (i / N) * 360 - 180;
  const lat = (i: number) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * i) / N))) * 180) / Math.PI;
  return [lng(x), lat(y + 1), lng(x + 1), lat(y)];
}

/**
 * The cells to hold for a boat here: its own, and any neighbour whose edge is
 * within `marginDeg` (about 5 km of latitude), so the next one is there before
 * the boat is.
 */
export function speedLimitCellsNear(p: LatLng, marginDeg = 0.045): { x: number; y: number }[] {
  const lngMargin = marginDeg / Math.max(0.1, Math.cos((p.lat * Math.PI) / 180));
  const cells = new Map<string, { x: number; y: number }>();
  for (const dy of [0, -marginDeg, marginDeg]) {
    for (const dx of [0, -lngMargin, lngMargin]) {
      const cell = speedLimitCellOf({ lat: p.lat + dy, lng: p.lng + dx });
      cells.set(`${cell.x}/${cell.y}`, cell);
    }
  }
  return [...cells.values()];
}

export function speedLimitCellUrl(origin: string, cell: { x: number; y: number }): string {
  return `${origin}/api/sea/speed-limits/${cell.x}/${cell.y}`;
}

/** A ring cut to a box (Sutherland–Hodgman); empty when they do not meet. */
export function clipRing(ring: readonly LngLat[], [w, s, e, n]: LngLatBbox): LngLat[] {
  type Edge = { inside: (p: LngLat) => boolean; cut: (a: LngLat, b: LngLat) => LngLat };
  const atX =
    (x: number) =>
    (a: LngLat, b: LngLat): LngLat => [x, a[1] + ((b[1] - a[1]) * (x - a[0])) / (b[0] - a[0])];
  const atY =
    (y: number) =>
    (a: LngLat, b: LngLat): LngLat => [a[0] + ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]), y];
  const edges: Edge[] = [
    { inside: (p) => p[0] >= w, cut: atX(w) },
    { inside: (p) => p[0] <= e, cut: atX(e) },
    { inside: (p) => p[1] >= s, cut: atY(s) },
    { inside: (p) => p[1] <= n, cut: atY(n) },
  ];
  let out: LngLat[] = [...ring];
  for (const { inside, cut } of edges) {
    const input = out;
    out = [];
    for (let i = 0; i < input.length; i++) {
      const p = input[i]!;
      const before = input[(i + input.length - 1) % input.length]!;
      if (inside(p)) {
        if (!inside(before)) out.push(cut(before, p));
        out.push(p);
      } else if (inside(before)) out.push(cut(before, p));
    }
    if (out.length === 0) return [];
  }
  const first = out[0]!;
  const last = out[out.length - 1]!;
  if (first[0] !== last[0] || first[1] !== last[1]) out.push(first);
  return out.length >= 4 ? out : [];
}
