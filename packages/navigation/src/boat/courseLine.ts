import { NM_M, rhumbDestination, type LatLng } from '@atlas/core';

import type { BoatFix } from './fix.js';

/** The solid part: this many minutes at the present speed (docs/BOAT.md B9). */
const SOLID_MIN = 10;
const MARKS_MIN = [5, 10] as const;
/** The dashed part goes on to here. */
const REACH_M = 5 * NM_M;

const pair = (p: LatLng): [number, number] => [p.lng, p.lat];

/**
 * Where the boat is going if nothing changes.
 *
 * `kind` is what both maps filter on: `course` (solid, the next ten minutes),
 * `course-ahead` (thin and dashed, on to 5 nm) and `course-mark` (points at 5
 * and 10 minutes, with their `text`). Empty at rest: a line drawn from noise
 * points at things the boat is not going to.
 */
export function courseLineFeatures(
  fix: Pick<BoatFix, 'lat' | 'lng' | 'speedMps' | 'courseDeg'> | null,
): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  const course = fix?.courseDeg ?? null;
  const speed = fix?.speedMps ?? null;
  if (fix && course !== null && speed !== null) {
    const after = (metres: number) => pair(rhumbDestination(fix, course, metres));
    const solidM = speed * SOLID_MIN * 60;
    const line = (kind: string, coordinates: [number, number][]): GeoJSON.Feature => ({
      type: 'Feature',
      properties: { kind },
      geometry: { type: 'LineString', coordinates },
    });
    features.push(line('course', [pair(fix), after(solidM)]));
    if (solidM < REACH_M) features.push(line('course-ahead', [after(solidM), after(REACH_M)]));
    for (const minutes of MARKS_MIN) {
      features.push({
        type: 'Feature',
        properties: { kind: 'course-mark', minutes, text: `${minutes} min` },
        geometry: { type: 'Point', coordinates: after(speed * minutes * 60) },
      });
    }
  }
  return { type: 'FeatureCollection', features };
}
