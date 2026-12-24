/**
 * Day, night and twilight across the whole map, computed on the device.
 *
 * Every band is a spherical cap: the places where the sun stands lower than
 * some altitude are exactly those within `90° + altitude` of the antisolar
 * point (the point opposite the subsolar one). So the map is four caps drawn
 * on top of each other — sunset, then civil, nautical and astronomical
 * twilight's ends — and the shading deepens where they overlap. No upstream,
 * no tiles: it works offline and can be played forward to any instant.
 */

import { tr } from '@atlas/core';
import { subsolarPoint } from './sun.js';

const RAD = Math.PI / 180;
/** Web Mercator's edge: a ring closed through a pole is closed along it. */
const MERCATOR_EDGE_LAT = 85.0511;

/** A depth of darkness: the sun is below `altitude` everywhere inside it. */
export interface DaylightBand {
  id: 'sunset' | 'civil' | 'nautical' | 'astronomical';
  /** Sun altitude in degrees at the band's edge. */
  altitude: number;
  /** The light in the strip between this edge and the next darker one, for the legend. */
  label: string;
}

/**
 * Edges of the four bands, lightest first. Sunset is -0.833°, not 0°: the
 * sun's radius plus refraction, the same edge every sunrise table uses.
 */
export const DAYLIGHT_BANDS: readonly DaylightBand[] = [
  { id: 'sunset', altitude: -0.833, label: tr('Civil twilight') },
  { id: 'civil', altitude: -6, label: tr('Nautical twilight') },
  { id: 'nautical', altitude: -12, label: tr('Astronomical twilight') },
  { id: 'astronomical', altitude: -18, label: tr('Night') },
];

type Position = [number, number];

export type DaylightFeature =
  | {
      type: 'Feature';
      properties: { kind: 'band'; band: DaylightBand['id']; depth: number };
      geometry: { type: 'Polygon'; coordinates: Position[][] };
    }
  | {
      type: 'Feature';
      properties: { kind: 'terminator' };
      geometry: { type: 'LineString'; coordinates: Position[] };
    }
  | {
      type: 'Feature';
      properties: { kind: 'sun' };
      geometry: { type: 'Point'; coordinates: Position };
    };

export interface DaylightCollection {
  type: 'FeatureCollection';
  features: DaylightFeature[];
}

/** Angular distance cosine between (lat, lng) and a centre, all in radians. */
function cosDistance(lat: number, lng: number, cLat: number, cLng: number): number {
  return Math.sin(lat) * Math.sin(cLat) + Math.cos(lat) * Math.cos(cLat) * Math.cos(lng - cLng);
}

/**
 * The cap of radius `radiusDeg` around (cLat, cLng) as one polygon ring, and
 * its edge as a line — the ring without the run along the map's top or bottom
 * that closes a cap holding a pole (drawn, that run is a line across the world).
 *
 * A cap that holds a pole (only one can: every radius here is under 90°) is
 * walked meridian by meridian from -180° to 180°: each meridian leaves the cap
 * exactly once, found by bisection, and the ring closes along the map's top or
 * bottom edge. Any other cap is a plain circle of destination points, its
 * longitudes left continuous across the antimeridian for the renderer to wrap.
 */
function capRing(
  cLatDeg: number,
  cLngDeg: number,
  radiusDeg: number,
  stepDeg: number,
): { ring: Position[]; edge: Position[] } {
  const cLat = cLatDeg * RAD;
  const cLng = cLngDeg * RAD;
  const cosR = Math.cos(radiusDeg * RAD);
  const holdsNorth = cLatDeg + radiusDeg > 90;
  const holdsSouth = cLatDeg - radiusDeg < -90;
  if (holdsNorth || holdsSouth) {
    const pole = holdsNorth ? 90 : -90;
    const ring: Position[] = [];
    for (let lngDeg = -180; lngDeg <= 180 + 1e-9; lngDeg += stepDeg) {
      const lng = Math.min(lngDeg, 180) * RAD;
      // Inside at the held pole, outside at the other one.
      let inside = pole * RAD;
      let outside = -pole * RAD;
      for (let i = 0; i < 40; i++) {
        const mid = (inside + outside) / 2;
        if (cosDistance(mid, lng, cLat, cLng) > cosR) inside = mid;
        else outside = mid;
      }
      ring.push([Math.min(lngDeg, 180), clampLat((inside + outside) / 2 / RAD)]);
    }
    const edge = holdsNorth ? MERCATOR_EDGE_LAT : -MERCATOR_EDGE_LAT;
    return { ring: [...ring, [180, edge], [-180, edge], ring[0]!], edge: ring };
  }
  const delta = radiusDeg * RAD;
  const ring: Position[] = [];
  let previous: number | null = null;
  for (let bearingDeg = 0; bearingDeg <= 360 + 1e-9; bearingDeg += stepDeg) {
    const b = bearingDeg * RAD;
    const lat = Math.asin(
      Math.sin(cLat) * Math.cos(delta) + Math.cos(cLat) * Math.sin(delta) * Math.cos(b),
    );
    let lng =
      (cLng +
        Math.atan2(
          Math.sin(b) * Math.sin(delta) * Math.cos(cLat),
          Math.cos(delta) - Math.sin(cLat) * Math.sin(lat),
        )) /
      RAD;
    // Keep the ring continuous: a jump of more than half the world is a wrap.
    if (previous !== null) {
      while (lng - previous > 180) lng -= 360;
      while (lng - previous < -180) lng += 360;
    }
    previous = lng;
    ring.push([lng, clampLat(lat / RAD)]);
  }
  ring[ring.length - 1] = ring[0]!;
  return { ring, edge: ring };
}

function clampLat(lat: number): number {
  return Math.max(-MERCATOR_EDGE_LAT, Math.min(MERCATOR_EDGE_LAT, lat));
}

/**
 * The day/night picture at `timeMs`: one polygon per band (lightest first,
 * `depth` 1–4, so a renderer can shade the overlaps), the sunset line on its
 * own, and the subsolar point.
 *
 * `stepDeg` trades smoothness for work; 2° is a few hundred points per band,
 * well under a millisecond, and invisible at world scale.
 */
export function daylightFeatures(timeMs: number, stepDeg = 2): DaylightCollection {
  const sun = subsolarPoint(new Date(timeMs));
  const antiLat = -sun.lat;
  const antiLng = sun.lng > 0 ? sun.lng - 180 : sun.lng + 180;
  const caps = DAYLIGHT_BANDS.map((band) => capRing(antiLat, antiLng, 90 + band.altitude, stepDeg));
  const features: DaylightFeature[] = DAYLIGHT_BANDS.map((band, index) => ({
    type: 'Feature',
    properties: { kind: 'band', band: band.id, depth: index + 1 },
    geometry: { type: 'Polygon', coordinates: [caps[index]!.ring] },
  }));
  const edge = caps[0]!.edge;
  features.push({
    type: 'Feature',
    properties: { kind: 'terminator' },
    geometry: { type: 'LineString', coordinates: edge },
  });
  features.push({
    type: 'Feature',
    properties: { kind: 'sun' },
    geometry: { type: 'Point', coordinates: [sun.lng, sun.lat] },
  });
  return { type: 'FeatureCollection', features };
}

/** Timeline spacing: a quarter hour moves the terminator ~4° of longitude. */
export const DAYLIGHT_STEP_MS = 15 * 60_000;
/** How far ahead the timeline reaches: a whole turn of the Earth. */
export const DAYLIGHT_SPAN_MS = 24 * 60 * 60_000;

/**
 * The instants the day/night timeline offers: now, then every quarter hour on
 * the clock (:00, :15, …) up to a day ahead — round times read better on the
 * dock than "now + 15 min" would.
 */
export function daylightFrameTimes(nowMs: number): number[] {
  const times = [nowMs];
  let next = Math.floor(nowMs / DAYLIGHT_STEP_MS) * DAYLIGHT_STEP_MS + DAYLIGHT_STEP_MS;
  while (next <= nowMs + DAYLIGHT_SPAN_MS) {
    times.push(next);
    next += DAYLIGHT_STEP_MS;
  }
  return times;
}

/** The timeline's caption: "Now", "in 45 min", "in 6 h 15 min". */
export function daylightCaption(timeMs: number, nowMs: number): string {
  const minutes = Math.round((timeMs - nowMs) / 60_000);
  if (minutes < 1) return tr('Now');
  if (minutes < 60) return tr('in {minutes} min', { minutes });
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? tr('in {h} h', { h }) : tr('in {h} h {m} min', { h, m });
}
