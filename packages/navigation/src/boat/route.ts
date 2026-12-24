import {
  fmtBearing,
  fmtNm,
  fmtSetKnots,
  knotsToMps,
  mpsToKnots,
  NM_M,
  rhumbBearingDeg,
  rhumbDistanceM,
  rhumbPathLengthM,
  simplifyLine,
  type LatLng,
  tr,
} from '@atlas/core';

import { BOAT_STALE_MS, type BoatFix } from './fix.js';

/** Arriving within this of a point moves on to the next (docs/BOAT.md B13). */
const ARRIVE_M = 0.05 * NM_M;
/** Passing a point abeam counts only this close to the line; further off, it was missed. */
const ABEAM_M = 0.25 * NM_M;
/** Closer to the line than a receiver's own error is on the line. */
const ON_LINE_M = 10;
/** A position worse than this decides nothing on its own. */
const DECIDE_ACCURACY_M = 100;
/** How far a saved line may be straightened to become points to steer for. */
const BEND_TOLERANCE_M = 20;
/** Slower than this, a measured speed gives an arrival time nobody believes (B6). */
const MEASURED_MIN_MPS = knotsToMps(1);

/** One point of a route being sailed. */
export interface BoatRoutePoint extends LatLng {
  /** The user's name for it, "Point 3", or "Bend" for one that comes from a saved line. */
  label: string;
  /** False for a bend of a saved line, which nobody placed. */
  placed: boolean;
}

/** A route to steer: straight legs between its points, whatever it was made from. */
export interface BoatRoute {
  name: string | null;
  points: BoatRoutePoint[];
}

/** A stop as the planner holds it; `RouteWaypoint` fits. */
export interface BoatRouteInput {
  pos: LatLng;
  name?: string | undefined;
  /** The saved line from here to the next stop. */
  trackAfter?: readonly LatLng[] | undefined;
}

/**
 * The planner's stops as a route to steer, or null with none. One stop is a place
 * to go to: the first leg is the way there from wherever the boat is. A saved
 * line between two stops becomes its bends: a helm steers one bearing at a time,
 * and pointing at the far end of a curved line can point across land.
 */
export function boatRoute(
  stops: readonly BoatRouteInput[],
  name: string | null = null,
): BoatRoute | null {
  const points: BoatRoutePoint[] = [];
  stops.forEach((stop, i) => {
    const { lat, lng } = stop.pos;
    points.push({
      lat,
      lng,
      label: stop.name?.trim() || tr('Point {i}', { i: i + 1 }),
      placed: true,
    });
    const next = stops[i + 1];
    if (!next || !stop.trackAfter?.length) return;
    const line = simplifyLine([stop.pos, ...stop.trackAfter, next.pos], BEND_TOLERANCE_M);
    for (const bend of line.slice(1, -1))
      points.push({ lat: bend.lat, lng: bend.lng, label: tr('Bend'), placed: false });
  });
  return points.length === 0 ? null : { name, points };
}

/** A stored route, or null when the row does not hold one. */
export function parseBoatRoute(value: unknown): BoatRoute | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  if (!Array.isArray(raw['points'])) return null;
  const points: BoatRoutePoint[] = [];
  for (const item of raw['points'] as unknown[]) {
    const p = (item ?? {}) as Record<string, unknown>;
    // One bad point spoils the route: leaving it out would draw a leg nobody planned.
    if (!Number.isFinite(p['lat']) || !Number.isFinite(p['lng'])) return null;
    points.push({
      lat: p['lat'] as number,
      lng: p['lng'] as number,
      label:
        typeof p['label'] === 'string'
          ? p['label']
          : tr('Point {count}', { count: points.length + 1 }),
      placed: p['placed'] !== false,
    });
  }
  if (points.length === 0) return null;
  return { name: typeof raw['name'] === 'string' ? raw['name'] : null, points };
}

// ---- Progress ----

/** Where along the route the boat is: which point it is heading for. */
export interface BoatProgress {
  /** Index of the point being steered for; 0 while still on the way to the start. */
  next: number;
  /** The last point has been reached. */
  arrived: boolean;
  /**
   * The user chose this point while the boat was already at or past it, so
   * nothing advances until that stops being true. Otherwise "Previous" would
   * undo itself on the very next fix.
   */
  held: boolean;
}

type At = Pick<BoatFix, 'lat' | 'lng'> & { accuracyM?: number | null };

/** The boat against one leg: how far along it, and how far to the right of it. */
function alongLeg(from: LatLng, to: LatLng, boat: LatLng): { alongM: number; rightM: number } {
  const distanceM = rhumbDistanceM(from, boat);
  const angle = ((rhumbBearingDeg(from, boat) - rhumbBearingDeg(from, to)) * Math.PI) / 180;
  return { alongM: distanceM * Math.cos(angle), rightM: distanceM * Math.sin(angle) };
}

const decides = (at: At): boolean => (at.accuracyM ?? 0) <= DECIDE_ACCURACY_M;

/**
 * Where to pick the route up: at the end of the nearest leg, so a start half-way
 * does not send the boat back. Where two legs meet at the nearest spot the later
 * one wins; where the route passes the same water twice, the earlier.
 */
export function startProgress(route: BoatRoute, boat: At): BoatProgress {
  const { points } = route;
  if (points.length < 2)
    return advanceProgress(route, { next: 0, arrived: false, held: false }, boat);
  let leg = 0;
  let bestM = Infinity;
  let pastEnd = false;
  let beforeStart = false;
  for (let i = 0; i < points.length - 1; i++) {
    const from = points[i]!;
    const to = points[i + 1]!;
    const lengthM = rhumbDistanceM(from, to);
    const { alongM, rightM } = alongLeg(from, to, boat);
    const offM =
      alongM <= 0
        ? rhumbDistanceM(boat, from)
        : alongM >= lengthM
          ? rhumbDistanceM(boat, to)
          : Math.abs(rightM);
    const sameCorner = Math.abs(offM - bestM) <= 1 && pastEnd && i === leg + 1;
    if (offM < bestM - 1 || sameCorner) {
      leg = i;
      bestM = Math.min(offM, bestM);
      pastEnd = alongM >= lengthM;
      beforeStart = i === 0 && alongM <= 0;
    }
  }
  const progress = { next: beforeStart ? 0 : leg + 1, arrived: false, held: false };
  return advanceProgress(route, progress, boat);
}

/** Whether the point being steered for has been reached, or passed close enough. */
function reached(route: BoatRoute, next: number, boat: LatLng): boolean {
  const { points } = route;
  const to = points[next]!;
  const from = points[next - 1];
  const distanceM = rhumbDistanceM(boat, to);
  if (!from) {
    // On the way to the start: joining the first leg part-way is as good.
    if (distanceM <= ARRIVE_M) return true;
    const second = points[1];
    if (!second) return false;
    const first = alongLeg(to, second, boat);
    return first.alongM > 0 && Math.abs(first.rightM) <= ABEAM_M;
  }
  const lengthM = rhumbDistanceM(from, to);
  if (distanceM <= Math.min(ARRIVE_M, lengthM / 3)) return true;
  const { alongM, rightM } = alongLeg(from, to, boat);
  // Far beyond the last point is not there: a boat that sets out from there is on its way.
  const beyondM = next === points.length - 1 ? ABEAM_M : Infinity;
  return alongM >= lengthM && alongM - lengthM <= beyondM && Math.abs(rightM) <= ABEAM_M;
}

/** Move on past every point the boat has reached (B13). The same object when nothing changed. */
export function advanceProgress(route: BoatRoute, progress: BoatProgress, boat: At): BoatProgress {
  if (progress.arrived || !decides(boat)) return progress;
  const last = route.points.length - 1;
  if (progress.held) {
    return reached(route, progress.next, boat) ? progress : { ...progress, held: false };
  }
  let { next } = progress;
  while (next < last && reached(route, next, boat)) next++;
  const arrived = next === last && reached(route, next, boat);
  return next === progress.next && !arrived ? progress : { next, arrived, held: false };
}

/** The user's own Previous/Next. */
export function stepProgress(
  route: BoatRoute,
  progress: BoatProgress | null,
  step: 1 | -1,
  boat: LatLng | null,
): BoatProgress {
  const last = route.points.length - 1;
  const next = Math.max(0, Math.min(last, (progress?.next ?? 0) + step));
  return { next, arrived: false, held: boat !== null && reached(route, next, boat) };
}

// ---- Guidance ----

export interface BoatGuidance {
  next: BoatRoutePoint;
  /** Zero-based, with the number of points, for "3 of 7". */
  nextIndex: number;
  count: number;
  bearingDeg: number;
  distanceM: number;
  /** Signed distance off the leg, positive to the right of it; null on the way to the start. */
  offLineM: number | null;
  /** To the end of the route, by way of the points still ahead. */
  remainingM: number;
  /** What the times below assume (B6). */
  basis: 'measured' | 'cruise';
  basisMps: number;
  timeToNextMs: number;
  /** Epoch ms. Counted from the fix, so it stands still when the position does. */
  arrivalAtMs: number;
  arrived: boolean;
}

export function boatGuidance(
  route: BoatRoute,
  progress: BoatProgress,
  fix: BoatFix,
  cruiseKn: number,
): BoatGuidance {
  const { points } = route;
  const nextIndex = Math.min(progress.next, points.length - 1);
  const next = points[nextIndex]!;
  const from = points[nextIndex - 1];
  const distanceM = rhumbDistanceM(fix, next);
  const remainingM = progress.arrived ? 0 : distanceM + rhumbPathLengthM(points.slice(nextIndex));
  const { speedMps, averageMps } = fix;
  const measured =
    averageMps !== null &&
    averageMps > MEASURED_MIN_MPS &&
    speedMps !== null &&
    speedMps > MEASURED_MIN_MPS;
  const basisMps = measured ? averageMps : knotsToMps(cruiseKn);
  return {
    next,
    nextIndex,
    count: points.length,
    bearingDeg: rhumbBearingDeg(fix, next),
    distanceM,
    offLineM: from ? alongLeg(from, next, fix).rightM : null,
    remainingM,
    basis: measured ? 'measured' : 'cruise',
    basisMps,
    timeToNextMs: (distanceM / basisMps) * 1000,
    arrivalAtMs: fix.atMs + (remainingM / basisMps) * 1000,
    arrived: progress.arrived,
  };
}

/** Which side of the line the boat is on, and how far: "85 m right", "On line" (B13). */
export function offLineText(offLineM: number | null): string {
  if (offLineM === null) return '–';
  if (Math.abs(offLineM) < ON_LINE_M) return tr('On line');
  return `${fmtNm(Math.abs(offLineM))} ${offLineM > 0 ? tr('right') : tr('left')}`;
}

/** What an arrival time assumes, said beside it (B6). */
export function arrivalBasisText(guidance: Pick<BoatGuidance, 'basis' | 'basisMps'>): string {
  const speed = fmtSetKnots(mpsToKnots(guidance.basisMps));
  return guidance.basis === 'measured'
    ? tr('at your speed, {speed}', { speed })
    : tr('at cruising speed, {speed}', { speed });
}

/** Whether a fix is fresh and sharp enough to say where on the route the boat is. */
export function canPlace(fix: BoatFix, nowMs: number): boolean {
  return nowMs - fix.atMs < BOAT_STALE_MS && decides(fix);
}

// ---- Leg table ----

export interface BoatLeg {
  from: string;
  to: string;
  /** Null along a saved line, which has no one bearing. */
  bearingDeg: number | null;
  distanceM: number;
  timeMs: number;
  /** "047°" or "Saved line"; "4.2 nm". */
  bearing: string;
  distance: string;
}

/** The legs between the stops of a plan, timed at the cruising speed (B11). */
export function boatLegs(
  stops: readonly BoatRouteInput[],
  cruiseKn: number,
): { legs: BoatLeg[]; distanceM: number; timeMs: number } {
  const speed = knotsToMps(cruiseKn);
  const label = (i: number) => stops[i]!.name?.trim() || tr('Point {i}', { i: i + 1 });
  const legs = stops.slice(0, -1).map((stop, i): BoatLeg => {
    const to = stops[i + 1]!.pos;
    const saved = Boolean(stop.trackAfter?.length);
    const distanceM = saved
      ? rhumbPathLengthM([stop.pos, ...stop.trackAfter!, to])
      : rhumbDistanceM(stop.pos, to);
    const bearingDeg = saved ? null : rhumbBearingDeg(stop.pos, to);
    return {
      from: label(i),
      to: label(i + 1),
      bearingDeg,
      distanceM,
      timeMs: (distanceM / speed) * 1000,
      bearing: saved ? tr('Saved line') : fmtBearing(bearingDeg),
      distance: fmtNm(distanceM),
    };
  });
  const distanceM = legs.reduce((sum, leg) => sum + leg.distanceM, 0);
  return { legs, distanceM, timeMs: (distanceM / speed) * 1000 };
}

// ---- Map ----

/**
 * The route as map data. Lines: `route-done`, `route-active` (the leg being
 * sailed) and `route` (still ahead). Points: `route-point`, with `state`
 * (`done` | `next` | `ahead`), `index` and `text`. A saved line's bends are drawn
 * only when one is next, or they would hide the points that were placed.
 *
 * `boat` draws the way to the first point while that is what is being steered.
 */
export function boatRouteFeatures(
  route: BoatRoute | null,
  progress: BoatProgress | null,
  boat: LatLng | null = null,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  if (route) {
    const { points } = route;
    const next = progress ? progress.next : 0;
    const line = (kind: string, from: number, to: number) => {
      if (to <= from) return;
      features.push({
        type: 'Feature',
        properties: { kind },
        geometry: {
          type: 'LineString',
          coordinates: points.slice(from, to + 1).map((p) => [p.lng, p.lat]),
        },
      });
    };
    const arrived = progress?.arrived ?? false;
    line('route-done', 0, arrived ? next : next - 1);
    if (!arrived) line('route-active', Math.max(0, next - 1), next);
    if (!arrived && progress && next === 0 && boat) {
      const start = points[0]!;
      features.push({
        type: 'Feature',
        properties: { kind: 'route-active' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [boat.lng, boat.lat],
            [start.lng, start.lat],
          ],
        },
      });
    }
    line('route', next, points.length - 1);
    points.forEach((p, index) => {
      const state = !progress || index > next ? 'ahead' : index < next || arrived ? 'done' : 'next';
      if (!p.placed && state !== 'next') return;
      features.push({
        type: 'Feature',
        properties: { kind: 'route-point', state, index, text: p.label },
        geometry: { type: 'Point', coordinates: [p.lng, p.lat] },
      });
    });
  }
  return { type: 'FeatureCollection', features };
}
