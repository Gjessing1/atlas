import {
  inRings,
  knotsToMps,
  NM_M,
  noticeEnded,
  SEA_NOTICE_LABELS,
  rhumbDistanceM,
  type LatLng,
  type LngLat,
  type SeaNotice,
  tr,
} from '@atlas/core';

import type { BoatNotice } from './notice.js';

/** Which notices a sea route meets, in the order the boat meets them. */

export interface RouteNotice {
  notice: SeaNotice;
  /** Metres from the start to the nearest point of the route. */
  distanceM: number;
  /** Metres between the route and the notice there; 0 when the route goes through it. */
  offM: number;
  /** Epoch ms the boat is there, when a speed and departure were given. */
  at?: number;
}

export interface RouteNoticeOptions {
  /** How far from the line still concerns the boat. */
  withinM?: number;
  /** For arrival times, and to skip notices that are over by then or not yet begun. */
  speedKn?: number;
  departAt?: number;
  /**
   * Corrections already printed in the chart Atlas shows; a plotter whose chart
   * is older wants them, a summary does not.
   */
  corrections?: boolean;
}

/** Half a nautical mile: a sound's width in the skerries, and beyond GPS or drawing error. */
export const ROUTE_NOTICE_WITHIN_M = NM_M / 2;

const R = 6371008.8;
const RAD = Math.PI / 180;
/** Mercator, where a constant-bearing leg is a straight line. */
const project = (lng: number, lat: number): [number, number] => [
  lng * RAD,
  Math.log(Math.tan(Math.PI / 4 + (lat * RAD) / 2)),
];
const unproject = ([x, y]: readonly [number, number]): LatLng => ({
  lng: x / RAD,
  lat: (2 * Math.atan(Math.exp(y)) - Math.PI / 2) / RAD,
});

interface Leg {
  a: [number, number];
  b: [number, number];
  from: LatLng;
  startM: number;
}

export function noticesAlongRoute(
  points: readonly LatLng[],
  notices: readonly SeaNotice[],
  options: RouteNoticeOptions = {},
): RouteNotice[] {
  const withinM = options.withinM ?? ROUTE_NOTICE_WITHIN_M;
  const legs: Leg[] = [];
  let total = 0;
  for (let i = 1; i < points.length; i++) {
    const from = points[i - 1]!;
    const to = points[i]!;
    legs.push({ a: project(from.lng, from.lat), b: project(to.lng, to.lat), from, startM: total });
    total += rhumbDistanceM(from, to);
  }
  if (legs.length === 0) return [];
  const pad = withinM / R / RAD;
  const lats = points.map((p) => p.lat);
  const lngs = points.map((p) => p.lng);
  const padLng = pad / Math.max(0.1, Math.cos(Math.max(...lats.map(Math.abs)) * RAD));
  const box = {
    s: Math.min(...lats) - pad,
    n: Math.max(...lats) + pad,
    w: Math.min(...lngs) - padLng,
    e: Math.max(...lngs) + padLng,
  };

  const nearest = ([lng, lat]: LngLat): { offM: number; distanceM: number } => {
    const [px, py] = project(lng, lat);
    let best = { offM: Infinity, distanceM: 0 };
    for (const { a, b, from, startM } of legs) {
      const dx = b[0] - a[0];
      const dy = b[1] - a[1];
      const len2 = dx * dx + dy * dy;
      const t =
        len2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (py - a[1]) * dy) / len2)) : 0;
      const foot = unproject([a[0] + t * dx, a[1] + t * dy]);
      const offM = rhumbDistanceM(foot, { lat, lng });
      if (offM < best.offM) best = { offM, distanceM: startM + rhumbDistanceM(from, foot) };
    }
    return best;
  };

  const mps = options.speedKn ? knotsToMps(options.speedKn) : null;
  const out: RouteNotice[] = [];
  for (const notice of notices) {
    if (notice.kind === 'correction' && !options.corrections) continue;
    const coordinates = outline(notice.geometry);
    if (
      !coordinates.some(
        ([lng, lat]) => lat >= box.s && lat <= box.n && lng >= box.w && lng <= box.e,
      ) &&
      notice.geometry.type !== 'MultiPolygon'
    ) {
      continue;
    }
    let best = { offM: Infinity, distanceM: 0 };
    if (notice.geometry.type === 'MultiPolygon') {
      const entry = firstInside(legs, notice.geometry.coordinates);
      if (entry !== null) best = { offM: 0, distanceM: entry };
    }
    if (best.offM > 0) {
      for (const c of coordinates) {
        const hit = nearest(c);
        if (hit.offM < best.offM) best = hit;
      }
    }
    if (best.offM > withinM) continue;
    const at =
      mps && options.departAt !== undefined
        ? options.departAt + (best.distanceM / mps) * 1000
        : undefined;
    const when = at ?? options.departAt ?? Date.now();
    if (noticeEnded(notice, when)) continue;
    if (notice.startsAt !== undefined && notice.startsAt > when) continue;
    out.push({ notice, ...best, ...(at !== undefined ? { at } : {}) });
  }
  return out.sort((a, b) => a.distanceM - b.distanceM || a.offM - b.offM);
}

/** Ten minutes at six knots. */
const NEAR_BOAT_M = NM_M;

/**
 * What to say on the boat screen about the water around the boat: warnings in
 * force, firing areas and temporary notices within a mile. Worded without a
 * distance, which would change, and be read aloud, every few seconds.
 */
export function boatSeaNotices(
  position: LatLng,
  notices: readonly SeaNotice[],
  atMs: number,
): BoatNotice[] {
  return noticesAlongRoute([position, position], notices, {
    withinM: NEAR_BOAT_M,
    departAt: atMs,
  })
    .filter(({ notice }) => notice.kind !== 'preliminary')
    .sort((a, b) => a.offM - b.offM)
    .map(({ notice, offM }) => {
      const inside = offM === 0 && notice.geometry.type === 'MultiPolygon';
      return {
        id: `sea-${notice.id}`,
        level: notice.kind === 'temporary' ? 'info' : 'warning',
        title: notice.title,
        detail: `${SEA_NOTICE_LABELS[notice.kind]} ${inside ? tr('here') : tr('within 1 nm')} · ${notice.ref}`,
        atMs,
      };
    });
}

/** Every point worth measuring to: corners, plus one per 200 m along the sides. */
function outline(geometry: SeaNotice['geometry']): LngLat[] {
  if (geometry.type === 'MultiPoint') return geometry.coordinates;
  const lines =
    geometry.type === 'LineString'
      ? [geometry.coordinates]
      : geometry.coordinates.map((polygon) => polygon[0]!);
  return lines.flatMap((line) =>
    line.flatMap((c, i): LngLat[] => {
      const next = line[i + 1];
      if (!next) return [c];
      const m = rhumbDistanceM({ lng: c[0], lat: c[1] }, { lng: next[0], lat: next[1] });
      const steps = Math.min(200, Math.max(1, Math.ceil(m / 200)));
      return Array.from({ length: steps }, (_, s): LngLat => [
        c[0] + ((next[0] - c[0]) * s) / steps,
        c[1] + ((next[1] - c[1]) * s) / steps,
      ]);
    }),
  );
}

/** Metres along the route to where it first is inside an area; null when it never is. */
function firstInside(legs: readonly Leg[], polygons: LngLat[][][]): number | null {
  for (const { a, b, from, startM } of legs) {
    const end = unproject(b);
    const length = rhumbDistanceM(from, end);
    const steps = Math.max(1, Math.ceil(length / 200));
    for (let s = 0; s <= steps; s++) {
      const p = unproject([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps]);
      if (polygons.some((rings) => inRings(p, rings))) return startM + (length * s) / steps;
    }
  }
  return null;
}
