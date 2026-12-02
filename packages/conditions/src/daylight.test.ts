import { describe, expect, it } from 'vitest';

import {
  DAYLIGHT_BANDS,
  DAYLIGHT_STEP_MS,
  daylightCaption,
  daylightFeatures,
  daylightFrameTimes,
} from './daylight.js';
import { subsolarPoint, sunPosition } from './sun.js';

function inRing(ring: readonly [number, number][], lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Inside the ring in any world copy — the renderer wraps a ring that runs past ±180°. */
function covers(ring: readonly [number, number][], lng: number, lat: number): boolean {
  return [lng, lng - 360, lng + 360].some((x) => inRing(ring, x, lat));
}

const SOLSTICE = Date.parse('2026-12-21T09:00:00Z');
const EQUINOX = Date.parse('2026-03-20T15:00:00Z');

describe('daylight map', () => {
  it('puts the subsolar point where the sun stands overhead', () => {
    for (const t of [SOLSTICE, EQUINOX, Date.parse('2026-06-21T12:00:00Z')]) {
      const sun = subsolarPoint(new Date(t));
      expect(sunPosition(new Date(t), sun.lat, sun.lng).altitude).toBeGreaterThan(89.9);
    }
    // Northern winter: the sun is over the southern tropic.
    expect(subsolarPoint(new Date(SOLSTICE)).lat).toBeCloseTo(-23.4, 0);
  });

  for (const [name, time] of [
    ['a solstice (every band holds the north pole)', SOLSTICE],
    ['an equinox (the deeper bands hold no pole and cross the antimeridian)', EQUINOX],
  ] as const) {
    it(`shades exactly where the sun is below each band's edge at ${name}`, () => {
      const bands = daylightFeatures(time).features.filter(
        (feature) => feature.properties.kind === 'band',
      );
      expect(bands).toHaveLength(DAYLIGHT_BANDS.length);
      let checked = 0;
      for (let lat = -80; lat <= 80; lat += 7) {
        for (let lng = -177; lng <= 177; lng += 11) {
          const altitude = sunPosition(new Date(time), lat, lng).altitude;
          bands.forEach((feature, index) => {
            const edge = DAYLIGHT_BANDS[index]!.altitude;
            // Right at an edge the polygon's 2° steps decide; not a meaningful check.
            if (Math.abs(altitude - edge) < 1.5) return;
            const ring = (feature.geometry as { coordinates: [number, number][][] })
              .coordinates[0]!;
            expect(covers(ring, lng, lat), `${lat},${lng} alt ${altitude} band ${edge}`).toBe(
              altitude < edge,
            );
            checked++;
          });
        }
      }
      expect(checked).toBeGreaterThan(2500);
    });
  }

  it('draws the sunset line and the sun alongside the bands', () => {
    const kinds = daylightFeatures(SOLSTICE).features.map((feature) => feature.properties.kind);
    expect(kinds.filter((kind) => kind === 'terminator')).toHaveLength(1);
    expect(kinds.filter((kind) => kind === 'sun')).toHaveLength(1);
  });

  it('never closes the sunset line across the world', () => {
    // A ring that holds a pole closes along the map's edge; that run must stay
    // out of the line, or it draws a dashed bar from -180° to 180°.
    // (Near an equinox the circle grazes a pole, where consecutive points may
    // swing far in longitude — real geometry, so only the jump is checked.)
    for (const [time, maxStep] of [
      [SOLSTICE, 3],
      [EQUINOX, 180],
    ] as const) {
      const line = daylightFeatures(time).features.find(
        (feature) => feature.properties.kind === 'terminator',
      )!.geometry.coordinates as [number, number][];
      for (let i = 1; i < line.length; i++) {
        expect(Math.abs(line[i]![0] - line[i - 1]![0])).toBeLessThan(maxStep);
      }
    }
  });

  it('offers now and then every quarter hour on the clock for a day', () => {
    const now = Date.parse('2026-12-02T10:07:00Z');
    const times = daylightFrameTimes(now);
    expect(times[0]).toBe(now);
    expect(new Date(times[1]!).toISOString()).toBe('2026-12-02T10:15:00.000Z');
    expect(times[2]! - times[1]!).toBe(DAYLIGHT_STEP_MS);
    expect(times.at(-1)! - now).toBeLessThanOrEqual(24 * 3600_000);
    expect(times).toHaveLength(97);
  });
});

describe('daylightCaption', () => {
  it('says how far ahead the shown time is', () => {
    const now = Date.parse('2026-12-02T10:07:00Z');
    expect(daylightCaption(now, now)).toBe('Now');
    expect(daylightCaption(now + 8 * 60_000, now)).toBe('in 8 min');
    expect(daylightCaption(now + 6 * 3600_000 + 15 * 60_000, now)).toBe('in 6 h 15 min');
    expect(daylightCaption(now + 2 * 3600_000, now)).toBe('in 2 h');
  });
});
