import { knotsToMps, mpsToKnots, rhumbDestination, rhumbDistanceM } from '@atlas/core';
import { describe, expect, it } from 'vitest';

import type { Position } from '../model.js';
import { BoatFixFilter, boatFixStatus, type BoatFix } from './fix.js';
import { BoatTripMeter } from './trip.js';

const START = { lat: 59.88, lng: 10.7 };
const T0 = 1_800_000_000_000;

/** One fix a second from `make`, delivered as it is measured. */
function run(count: number, make: (i: number) => Position, filter = new BoatFixFilter()) {
  let fix: BoatFix | null = null;
  for (let i = 0; i < count; i++) fix = filter.update(make(i), T0 + i * 1000, T0 + i * 1000) ?? fix;
  return fix!;
}

describe('BoatFixFilter', () => {
  it('averages courses on the circle, not on the number line', () => {
    const fix = run(30, (i) => ({ ...START, speedMps: 3, headingDeg: i % 2 ? 2 : 358 }));
    expect(Math.abs(((fix.courseDeg! + 180) % 360) - 180)).toBeLessThan(1.5);
    expect(fix.speedMps).toBeCloseTo(3, 6);
  });

  it('has no course at rest, whatever the receiver says', () => {
    const fix = run(60, (i) => ({
      ...START,
      speedMps: knotsToMps(0.4),
      headingDeg: (i * 137) % 360,
    }));
    expect(fix.courseDeg).toBeNull();
    expect(mpsToKnots(fix.speedMps!)).toBeCloseTo(0.4, 6);
  });

  it('drops the course within seconds of stopping', () => {
    const filter = new BoatFixFilter();
    run(20, () => ({ ...START, speedMps: 3, headingDeg: 90 }), filter);
    let fix: BoatFix | null = null;
    for (let i = 20; i < 32; i++)
      fix = filter.update({ ...START, speedMps: 0 }, T0 + i * 1000, T0 + i * 1000);
    expect(fix!.courseDeg).toBeNull();
  });

  it('works speed and course out from positions when the device gives neither', () => {
    const fix = run(30, (i) => ({ ...rhumbDestination(START, 47, i * 3), accuracyM: 5 }));
    expect(fix.speedMps).toBeCloseTo(3, 1);
    expect(fix.courseDeg).toBeCloseTo(47, 0);
  });

  it('averages the arrival speed over minutes, not the last second', () => {
    const fix = run(180, (i) => ({ ...START, speedMps: i > 170 ? 6 : 3, headingDeg: 0 }));
    expect(fix.speedMps!).toBeGreaterThan(5.5);
    expect(fix.averageMps!).toBeLessThan(3.5);
  });

  it('ignores a fix that is not newer, and starts over after a gap', () => {
    const filter = new BoatFixFilter();
    run(10, () => ({ ...START, speedMps: 3, headingDeg: 90 }), filter);
    expect(filter.update({ ...START }, T0 + 5000, T0 + 9500)).toBeNull();
    const later = T0 + 120_000;
    const fix = filter.update({ ...START, speedMps: 2, headingDeg: 270 }, later, later)!;
    expect(fix.speedMps).toBe(2);
    expect(fix.courseDeg).toBeCloseTo(270, 6);
  });

  it('forgives a clock that is off, but not a burst of old fixes', () => {
    const slow = new BoatFixFilter();
    let fix: BoatFix | null = null;
    // The satellites are 40 s behind this phone's clock, steadily.
    for (let i = 0; i < 8; i++)
      fix = slow.update({ ...START }, T0 + i * 1000 - 40_000, T0 + i * 1000);
    expect(fix!.atMs).toBe(T0 + 7000);

    const burst = new BoatFixFilter();
    for (let i = 0; i < 8; i++) fix = burst.update({ ...START }, T0 - 60_000 + i * 1000, T0);
    expect(fix!.atMs).toBe(T0 - 53_000);

    // A time in the future would keep a dead receiver looking alive.
    expect(new BoatFixFilter().update({ ...START }, T0 + 90_000, T0)!.atMs).toBe(T0);
  });
});

describe('boatFixStatus', () => {
  const fix = { atMs: T0, accuracyM: 8 };

  it('is silent while the position is good', () => {
    expect(boatFixStatus(fix, T0 + 3000, T0)).toMatchObject({ state: 'live', message: null });
  });

  it('counts the seconds without a position from ten on', () => {
    expect(boatFixStatus(fix, T0 + 14_000, T0)).toMatchObject({
      state: 'stale',
      message: 'No position for 14 s',
    });
    expect(boatFixStatus(null, T0 + 2000, T0).message).toBe('Waiting for position');
    expect(boatFixStatus(null, T0 + 20_000, T0)).toMatchObject({
      state: 'none',
      message: 'No position for 20 s',
    });
  });

  it('says how coarse a coarse position is', () => {
    expect(boatFixStatus({ atMs: T0, accuracyM: 80 }, T0, T0)).toMatchObject({
      state: 'live',
      coarse: true,
      message: 'Position ±80 m',
    });
  });
});

describe('BoatTripMeter', () => {
  const at = (p: { lat: number; lng: number }, i: number, speedMps: number): BoatFix => ({
    ...p,
    accuracyM: 8,
    speedMps,
    courseDeg: null,
    averageMps: null,
    atMs: T0 + i * 1000,
  });

  it('adds up a passage', () => {
    const trip = new BoatTripMeter();
    for (let i = 0; i <= 600; i++) trip.update(at(rhumbDestination(START, 90, i * 3), i, 3));
    expect(trip.distanceM).toBeGreaterThan(1780);
    expect(trip.distanceM).toBeLessThanOrEqual(1801);
  });

  it('logs nothing for a night at anchor', () => {
    const trip = new BoatTripMeter();
    for (let i = 0; i < 5000; i++)
      trip.update(at(rhumbDestination(START, (i * 137) % 360, (i * 7) % 25), i, 0.15));
    expect(trip.distanceM).toBe(0);
  });

  it('leaves one wild position out', () => {
    const trip = new BoatTripMeter(100);
    trip.update(at(START, 0, 3));
    trip.update(at(rhumbDestination(START, 0, 9000), 1, 3));
    const back = rhumbDestination(START, 90, 30);
    trip.update(at(back, 10, 3));
    expect(trip.distanceM).toBeCloseTo(100 + rhumbDistanceM(START, back), 3);
  });
});
