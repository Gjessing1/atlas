import { haversineM, type LatLng, tr } from '@atlas/core';
import { computeTrackStats, type TrackPoint } from '@atlas/gpx';
import { boatPlanPath } from './boat.js';
import { joinPaths, travelSpeedMps } from './follow.js';
import type { RouteElevationTransport } from './planning.js';
import type { RoutePath, RouteQuery, RouteResult } from './model.js';

export type RouteTransport = (query: RouteQuery, signal: AbortSignal) => Promise<RouteResult>;

/** A direct leg's vertex range in the combined path, inclusive. */
export interface StraightRange {
  start: number;
  end: number;
}

/**
 * How one leg of a plan — from a stop to the next — is drawn: routed along
 * paths, as a straight line, or as a saved line (`track`, the vertices between
 * the two stops) kept exactly as it was recorded or imported.
 */
export type PlanLeg = 'route' | 'straight' | { track: readonly TrackPoint[] };

/** The backend's elevation profile accepts at most 400 samples per request. */
const ELEVATION_SAMPLES = 299;

/**
 * Give every vertex an elevation, asking for at most {@link ELEVATION_SAMPLES}
 * evenly spaced ones and interpolating between them. A saved line that already
 * carries its own elevations keeps them — they were measured where it went.
 */
async function fillElevations(
  points: TrackPoint[],
  elevations: RouteElevationTransport,
  signal: AbortSignal,
): Promise<void> {
  if (points.every((p) => typeof p.ele === 'number')) return;
  const step = Math.max(1, (points.length - 1) / ELEVATION_SAMPLES);
  const indexes: number[] = [];
  for (let k = 0; Math.round(k * step) < points.length; k++) {
    const i = Math.round(k * step);
    if (indexes[indexes.length - 1] !== i) indexes.push(i);
  }
  if (indexes[indexes.length - 1] !== points.length - 1) indexes.push(points.length - 1);
  const heights = await elevations(
    indexes.map((i) => ({ lat: points[i]!.lat, lng: points[i]!.lng })),
    signal,
  ).catch(() => []);
  const known: { index: number; ele: number }[] = [];
  heights.forEach((height, k) => {
    if (typeof height === 'number' && Number.isFinite(height))
      known.push({ index: indexes[k]!, ele: height });
  });
  if (known.length === 0) return;
  let k = 0;
  points.forEach((point, i) => {
    while (k < known.length - 1 && known[k + 1]!.index <= i) k++;
    const a = known[k]!;
    const b = known[Math.min(k + 1, known.length - 1)]!;
    const t =
      b.index === a.index ? 0 : Math.max(0, Math.min(1, (i - a.index) / (b.index - a.index)));
    point.ele = a.ele + (b.ele - a.ele) * t;
  });
}

/**
 * Route each path-following leg with the normal provider and join it to sampled
 * direct legs and saved-line legs. Neither of those asks Valhalla to invent a
 * road detour. The same combined path is used by the map, elevation chart and
 * GPX export. A boat plan returns before any of that: it has nothing to ask.
 */
export async function routeMixedPlan(
  query: RouteQuery,
  legs: readonly PlanLeg[],
  route: RouteTransport,
  elevations: RouteElevationTransport | undefined,
  signal: AbortSignal,
): Promise<RouteResult> {
  if (query.profile === 'boat') return { paths: [boatPlanPath(query, legs)] };
  if (!legs.some((leg) => leg !== 'route') || query.roundTrip || query.points.length < 2) {
    return route(query, signal);
  }
  const groups: { points: LatLng[]; leg: PlanLeg; firstLeg: number }[] = [];
  for (let index = 0; index < query.points.length - 1; index++) {
    const leg = legs[index] ?? 'route';
    const previous = groups[groups.length - 1];
    if (leg === 'route' && previous && previous.leg === 'route') {
      previous.points.push(query.points[index + 1]!);
    } else {
      groups.push({
        points: [query.points[index]!, query.points[index + 1]!],
        leg,
        firstLeg: index,
      });
    }
  }
  const parts = await Promise.all(
    groups.map(async (group): Promise<RoutePath> => {
      const from = group.points[0]!;
      const to = group.points[1]!;
      if (group.leg === 'route') {
        const result = await route({ ...query, points: group.points, alternatives: false }, signal);
        const path = result.paths[0];
        if (!path)
          throw new Error(tr('No path for leg {firstLeg}', { firstLeg: group.firstLeg + 1 }));
        return path;
      }
      let points: TrackPoint[];
      if (group.leg === 'straight') {
        const distanceM = haversineM(from, to);
        // Small intervals keep a ridge or shoreline elevation profile legible.
        const intervals = Math.max(1, Math.min(ELEVATION_SAMPLES, Math.ceil(distanceM / 100)));
        points = Array.from({ length: intervals + 1 }, (_, i) => {
          const t = i / intervals;
          return {
            lat: from.lat + (to.lat - from.lat) * t,
            lng: from.lng + (to.lng - from.lng) * t,
          };
        });
      } else {
        points = [
          { lat: from.lat, lng: from.lng },
          ...group.leg.track.map((p) => ({ ...p })),
          { lat: to.lat, lng: to.lng },
        ];
        // The stops were taken from the line, so its own elevation carries
        // over to them when it has one.
        const track = group.leg.track;
        if (track.length > 0) {
          if (typeof track[0]!.ele === 'number' && points[0]!.ele === undefined)
            points[0]!.ele = track[0]!.ele;
          const tail = track[track.length - 1]!;
          if (typeof tail.ele === 'number') points[points.length - 1]!.ele = tail.ele;
        }
      }
      if (elevations && query.details) await fillElevations(points, elevations, signal);
      let distanceM = 0;
      for (let i = 1; i < points.length; i++) distanceM += haversineM(points[i - 1]!, points[i]!);
      const stats = computeTrackStats({ segments: [points], waypoints: [] });
      return {
        points,
        distanceM,
        timeMs: (distanceM / travelSpeedMps(query.profile)) * 1000,
        ascentM: stats.ascentM,
        descentM: stats.descentM,
        ...(group.leg === 'straight'
          ? { straightRanges: [{ start: 0, end: points.length - 1 }] }
          : {}),
      };
    }),
  );
  if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
  return { paths: [joinPaths(parts)] };
}
