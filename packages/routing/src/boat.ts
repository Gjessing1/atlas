import { DEFAULT_CRUISE_KN, knotsToMps, rhumbPathLengthM, type LatLng, tr } from '@atlas/core';
import type { RoutePoint, TrackPoint } from '@atlas/gpx';

import type { PlanLeg } from './mixed.js';
import type { RoutePath, RouteQuery } from './model.js';

/**
 * A boat plan: straight legs between the points placed, worked out here and
 * nowhere else (docs/BOAT.md B10). Nothing is asked of a server, so it is the
 * same with no coverage, and nothing is invented: no samples along a leg, no
 * elevation, no surface. A leg with two vertices is straight on the map, which
 * on Mercator is the constant bearing the helm holds.
 */
export function boatPlanPath(query: RouteQuery, legs: readonly PlanLeg[]): RoutePath {
  const points: TrackPoint[] = [];
  const stops: NonNullable<RoutePath['stops']> = [];
  query.points.forEach((point, i) => {
    const name = query.pointNames?.[i];
    stops.push({ index: points.length, ...(name ? { name } : {}) });
    points.push({ lat: point.lat, lng: point.lng });
    const leg = legs[i];
    if (i === query.points.length - 1 || typeof leg !== 'object') return;
    // A saved line keeps its shape: it was sailed or drawn around something. Its
    // elevations are a phone's guesses at sea level and stay behind.
    for (const p of leg.track) points.push({ lat: p.lat, lng: p.lng });
  });
  const distanceM = rhumbPathLengthM(points);
  return {
    points,
    stops,
    distanceM,
    timeMs: (distanceM / knotsToMps(query.cruiseKn ?? DEFAULT_CRUISE_KN)) * 1000,
    ascentM: 0,
    descentM: 0,
  };
}

/** What a point nobody named is called in the file. Read back as unnamed. */
const AUTO_NAME = /^Point \d+$/;

/**
 * A boat plan as route points. Every placed point is named, by its number when
 * it has no name of its own, because a plotter lists route points by name; a
 * vertex of a saved line has none, which is how {@link boatRouteStops} tells
 * the two apart again.
 */
export function boatRoutePoints(
  points: readonly LatLng[],
  stops: NonNullable<RoutePath['stops']>,
): RoutePoint[] {
  const names = new Map(
    stops.map((stop, i) => [stop.index, stop.name ?? tr('Point {i}', { i: i + 1 })]),
  );
  return points.map(({ lat, lng }, i) => {
    const name = names.get(i);
    return name === undefined ? { lat, lng } : { lat, lng, name };
  });
}

/** One stop of a reopened plan, in the planner's own terms. */
export interface BoatRouteStop {
  pos: LatLng;
  name?: string;
  trackAfter?: TrackPoint[];
}

/**
 * The stops a saved or imported route was made of: the inverse of
 * {@link boatRoutePoints}. A file whose points carry no names at all came from
 * somewhere else, and there every point was placed.
 */
export function boatRouteStops(route: readonly RoutePoint[]): BoatRouteStop[] {
  const anyNamed = route.some((p) => p.name);
  const stops: BoatRouteStop[] = [];
  route.forEach((p, i) => {
    const placed = !anyNamed || Boolean(p.name) || i === 0 || i === route.length - 1;
    if (!placed) {
      const last = stops[stops.length - 1]!;
      last.trackAfter = [...(last.trackAfter ?? []), { lat: p.lat, lng: p.lng }];
      return;
    }
    stops.push({
      pos: { lat: p.lat, lng: p.lng },
      ...(p.name && !AUTO_NAME.test(p.name) ? { name: p.name } : {}),
    });
  });
  return stops;
}
