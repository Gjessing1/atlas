import {
  knotsToMps,
  NM_M,
  rhumbBearingDeg,
  rhumbDestination,
  rhumbDistanceM,
  type LatLng,
} from '@atlas/core';
import { describe, expect, it } from 'vitest';

import type { BoatFix } from './fix.js';
import {
  advanceProgress,
  arrivalBasisText,
  boatGuidance,
  boatLegs,
  boatRoute,
  boatRouteFeatures,
  offLineText,
  parseBoatRoute,
  startProgress,
  stepProgress,
  type BoatProgress,
} from './route.js';

const T0 = 1_800_000_000_000;
const A = { lat: 59.8, lng: 10.6 };
/** Two miles north, then two east. */
const B = rhumbDestination(A, 0, 2 * NM_M);
const C = rhumbDestination(B, 90, 2 * NM_M);
const route = boatRoute([{ pos: A, name: 'Home' }, { pos: B }, { pos: C, name: 'Drøbak' }])!;

const fixAt = (p: LatLng, over: Partial<BoatFix> = {}): BoatFix => ({
  lat: p.lat,
  lng: p.lng,
  accuracyM: 5,
  speedMps: knotsToMps(5),
  courseDeg: 0,
  averageMps: knotsToMps(5),
  atMs: T0,
  ...over,
});
const heading = (next: number): BoatProgress => ({ next, arrived: false, held: false });

describe('boatRoute', () => {
  it('names the points the user left unnamed', () => {
    expect(route.points.map((p) => p.label)).toEqual(['Home', 'Point 2', 'Drøbak']);
    expect(boatRoute([])).toBeNull();
  });

  it('turns a saved line into the bends to steer for', () => {
    const bent = boatRoute([
      { pos: A, trackAfter: [B, rhumbDestination(B, 90, 500)] },
      { pos: C },
    ])!;
    // The third vertex lies on the way to C: nothing to steer for.
    expect(bent.points.map((p) => p.label)).toEqual(['Point 1', 'Bend', 'Point 2']);
    expect(bent.points[1]!.placed).toBe(false);
  });

  it('survives storage and refuses half a route', () => {
    expect(parseBoatRoute(JSON.parse(JSON.stringify(route)))).toEqual(route);
    expect(parseBoatRoute({ points: [A, { lat: 'x', lng: 1 }, C] })).toBeNull();
    expect(parseBoatRoute(null)).toBeNull();
  });
});

describe('startProgress', () => {
  it('begins at the start, or on the way to it', () => {
    expect(startProgress(route, fixAt(A)).next).toBe(1);
    expect(startProgress(route, fixAt(rhumbDestination(A, 180, NM_M))).next).toBe(0);
  });

  it('picks up the nearest leg ahead when started part-way', () => {
    expect(startProgress(route, fixAt(rhumbDestination(A, 0, NM_M))).next).toBe(1);
    const onSecond = rhumbDestination(rhumbDestination(B, 90, NM_M), 0, 200);
    expect(startProgress(route, fixAt(onSecond)).next).toBe(2);
    // Outside the corner both legs are equally near; the later one is ahead.
    expect(startProgress(route, fixAt(rhumbDestination(B, 315, 800))).next).toBe(2);
  });

  it('takes the way out first on a route that comes back the same way', () => {
    const there = boatRoute([{ pos: A }, { pos: B }, { pos: A }])!;
    expect(startProgress(there, fixAt(rhumbDestination(A, 0, NM_M))).next).toBe(1);
  });
});

describe('advanceProgress', () => {
  it('moves on within 0.05 nm of a point, and not before', () => {
    const before = fixAt(rhumbDestination(B, 180, 120));
    expect(advanceProgress(route, heading(1), before)).toEqual(heading(1));
    expect(advanceProgress(route, heading(1), fixAt(rhumbDestination(B, 180, 90))).next).toBe(2);
  });

  it('uses a third of a leg shorter than that circle allows', () => {
    const near = rhumbDestination(A, 0, 150);
    const short = boatRoute([{ pos: A }, { pos: near }, { pos: C }])!;
    const at = (m: number) => fixAt(rhumbDestination(near, 180, m));
    expect(advanceProgress(short, heading(1), at(80)).next).toBe(1);
    expect(advanceProgress(short, heading(1), at(45)).next).toBe(2);
  });

  it('moves on when passing abeam near the line, not when far off it', () => {
    const past = rhumbDestination(B, 0, 200);
    const by = (m: number) => fixAt(rhumbDestination(past, 270, m));
    expect(advanceProgress(route, heading(1), by(400)).next).toBe(2);
    expect(advanceProgress(route, heading(1), by(600)).next).toBe(1);
  });

  it('arrives at the last point and stays arrived', () => {
    const done = advanceProgress(route, heading(2), fixAt(rhumbDestination(C, 270, 50)));
    expect(done).toEqual({ next: 2, arrived: true, held: false });
    expect(advanceProgress(route, done, fixAt(A))).toBe(done);
  });

  it('has not arrived when it sets out from far beyond the last point', () => {
    const beyond = (m: number) => fixAt(rhumbDestination(C, rhumbBearingDeg(B, C), m));
    expect(startProgress(route, beyond(2_000))).toMatchObject({ next: 2, arrived: false });
    expect(advanceProgress(route, heading(2), beyond(2_000)).arrived).toBe(false);
    expect(advanceProgress(route, heading(2), beyond(300)).arrived).toBe(true);
  });

  it('decides nothing on a position too coarse to say', () => {
    expect(advanceProgress(route, heading(1), fixAt(B, { accuracyM: 400 })).next).toBe(1);
  });

  it('keeps a point the user went back to until the boat has left it', () => {
    const atB = fixAt(rhumbDestination(B, 90, 30));
    const back = stepProgress(route, heading(2), -1, atB);
    expect(back).toEqual({ next: 1, arrived: false, held: true });
    const still = advanceProgress(route, back, atB);
    expect(still.next).toBe(1);
    const away = advanceProgress(route, still, fixAt(rhumbDestination(B, 180, 500)));
    expect(away).toEqual(heading(1));
    expect(advanceProgress(route, away, atB).next).toBe(2);
  });

  it('arrives as usual at a point chosen from further off', () => {
    const chosen = stepProgress(route, heading(1), 1, fixAt(A));
    expect(chosen).toEqual(heading(2));
    expect(advanceProgress(route, chosen, fixAt(C)).arrived).toBe(true);
  });

  it('goes to a single place, then has arrived', () => {
    const there = boatRoute([{ pos: B, name: 'Holmen' }])!;
    const away = fixAt(A);
    const progress = startProgress(there, away);
    expect(progress).toEqual(heading(0));
    expect(boatGuidance(there, progress, away, 6).remainingM / NM_M).toBeCloseTo(2, 6);
    const drawn = boatRouteFeatures(there, progress, away).features;
    expect(drawn.map((f) => f.properties!['kind'])).toEqual(['route-active', 'route-point']);
    expect(advanceProgress(there, progress, fixAt(B)).arrived).toBe(true);
  });

  it('stops at both ends', () => {
    expect(stepProgress(route, heading(0), -1, null).next).toBe(0);
    expect(stepProgress(route, heading(2), 1, null).next).toBe(2);
    expect(stepProgress(route, null, 1, null).next).toBe(1);
  });
});

describe('boatGuidance', () => {
  it('gives bearing, distance, what is left and the side of the line', () => {
    const boat = rhumbDestination(rhumbDestination(A, 0, NM_M), 90, 85);
    const guidance = boatGuidance(route, heading(1), fixAt(boat), 6);
    expect(guidance.next.label).toBe('Point 2');
    expect(guidance.bearingDeg).toBeGreaterThan(355);
    expect(guidance.distanceM).toBeCloseTo(rhumbDistanceM(boat, B), 6);
    expect(guidance.remainingM / NM_M).toBeCloseTo(3, 1);
    expect(offLineText(guidance.offLineM)).toBe('85 m right');
    const other = fixAt(rhumbDestination(rhumbDestination(A, 0, NM_M), 270, 85));
    expect(offLineText(boatGuidance(route, heading(1), other, 6).offLineM)).toBe('85 m left');
    expect(offLineText(4)).toBe('On line');
    expect(offLineText(null)).toBe('–');
  });

  it('has no line to be off on the way to the start', () => {
    const away = fixAt(rhumbDestination(A, 180, NM_M));
    expect(boatGuidance(route, heading(0), away, 6).offLineM).toBeNull();
  });

  it('times the arrival from the measured speed, or says it is the cruising one', () => {
    const moving = boatGuidance(route, heading(1), fixAt(A), 6);
    expect(moving.basis).toBe('measured');
    expect(arrivalBasisText(moving)).toBe('at your speed, 5 kn');
    expect(moving.arrivalAtMs - T0).toBeCloseTo((4 / 5) * 3_600_000, -3);
    // Lying still with a fast hour behind you is not five knots.
    const still = boatGuidance(route, heading(1), fixAt(A, { speedMps: 0 }), 6);
    expect(arrivalBasisText(still)).toBe('at cruising speed, 6 kn');
    expect(still.arrivalAtMs - T0).toBeCloseTo((4 / 6) * 3_600_000, -3);
  });
});

describe('boatLegs', () => {
  it('lists each leg at the cruising speed, with totals', () => {
    const table = boatLegs([{ pos: A, name: 'Home' }, { pos: B }, { pos: C }], 4);
    expect(table.legs.map((leg) => [leg.from, leg.to, leg.bearing, leg.distance])).toEqual([
      ['Home', 'Point 2', '000°', '2.0 nm'],
      ['Point 2', 'Point 3', '090°', '2.0 nm'],
    ]);
    expect(table.timeMs).toBeCloseTo(3_600_000, -1);
  });

  it('gives a saved line its length and no bearing', () => {
    const { legs } = boatLegs([{ pos: A, trackAfter: [B] }, { pos: C }], 6);
    expect(legs[0]).toMatchObject({ bearingDeg: null, bearing: 'Saved line', distance: '4.0 nm' });
  });
});

describe('boatRouteFeatures', () => {
  const summary = (progress: BoatProgress | null) =>
    boatRouteFeatures(route, progress).features.map(
      (f) => f.properties!['state'] ?? f.properties!['kind'],
    );

  it('splits the line where the boat is and flags the next point', () => {
    expect(summary(heading(2))).toEqual(['route-done', 'route-active', 'done', 'done', 'next']);
    expect(summary(heading(1))).toEqual(['route-active', 'route', 'done', 'next', 'ahead']);
    expect(summary(null)).toEqual(['route', 'ahead', 'ahead', 'ahead']);
    expect(summary({ next: 2, arrived: true, held: false })).toEqual([
      'route-done',
      'done',
      'done',
      'done',
    ]);
    expect(boatRouteFeatures(null, null).features).toEqual([]);
  });
});
