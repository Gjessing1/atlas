import { haversineM, type LatLng } from '@atlas/core';
import type { TrackPoint } from '@atlas/gpx';

import { closestPointOnRoute } from './closest.js';

/**
 * Where to insert a new via point when the user clicks on the routed line:
 * returns the index in `waypoints` to insert before, so the detour lands
 * between the two stops whose route section was clicked (instead of naively
 * appending, which would re-route the whole tail through the click).
 *
 * The click is placed on a *segment*, not on the nearest vertex: a leg of a boat
 * plan has no vertices but its ends, so a click just past a point is nearest to
 * that point and would land on the leg before it.
 */
export function viaInsertIndex(
  pathPoints: TrackPoint[],
  waypoints: LatLng[],
  clicked: LatLng,
): number {
  if (waypoints.length < 2 || pathPoints.length === 0) return Math.max(waypoints.length - 1, 1);
  let segment = 0;
  let segmentM = Infinity;
  for (let i = 0; i < pathPoints.length - 1; i++) {
    const { distanceM } = closestPointOnRoute([pathPoints[i]!, pathPoints[i + 1]!], clicked)!;
    if (distanceM < segmentM) {
      segmentM = distanceM;
      segment = i;
    }
  }
  // Each stop is looked for from the one before it, so a route that comes back to
  // where it started does not find its last stop at its first vertex.
  let at = 0;
  for (let k = 1; k < waypoints.length; k++) {
    let stopM = Infinity;
    for (let i = at; i < pathPoints.length; i++) {
      const distanceM = haversineM(pathPoints[i]!, waypoints[k]!);
      if (distanceM < stopM) {
        stopM = distanceM;
        at = i;
      }
    }
    if (segment < at) return k;
  }
  return waypoints.length - 1;
}
