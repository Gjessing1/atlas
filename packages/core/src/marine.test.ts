import { describe, expect, it } from 'vitest';

import {
  destinationPoint,
  fmtAge,
  fmtBearing,
  fmtCoordsDdm,
  fmtElapsed,
  fmtKnots,
  fmtNm,
  fmtSetKnots,
  haversineM,
  knotsToMps,
  knotsValue,
  NM_M,
  rhumbBearingDeg,
  rhumbDestination,
  rhumbDistanceM,
  rhumbPathLengthM,
  spokenBearing,
} from './index.js';

describe('marine formatting', () => {
  it('writes distances in metres, then nautical miles with fewer decimals as they grow', () => {
    expect(fmtNm(85)).toBe('85 m');
    expect(fmtNm(185)).toBe('185 m');
    expect(fmtNm(0.1 * NM_M)).toBe('0.10 nm');
    expect(fmtNm(0.35 * NM_M)).toBe('0.35 nm');
    expect(fmtNm(0.997 * NM_M)).toBe('1.0 nm');
    expect(fmtNm(4.2 * NM_M)).toBe('4.2 nm');
    expect(fmtNm(9.97 * NM_M)).toBe('10 nm');
    expect(fmtNm(23.4 * NM_M)).toBe('23 nm');
  });

  it('writes knots with one decimal and a chosen speed without a false one', () => {
    expect(fmtKnots(knotsToMps(5.44))).toBe('5.4 kn');
    expect(knotsValue(0)).toBe('0.0');
    expect(fmtSetKnots(6)).toBe('6 kn');
    expect(fmtSetKnots(5.5)).toBe('5.5 kn');
  });

  it('writes bearings in three digits, with north as 000', () => {
    expect(fmtBearing(47)).toBe('047°');
    expect(fmtBearing(359.6)).toBe('000°');
    expect(fmtBearing(360)).toBe('000°');
    expect(fmtBearing(-1)).toBe('359°');
    expect(spokenBearing(47.2)).toBe('zero four seven');
  });

  it('shows a dash for anything unknown', () => {
    for (const format of [fmtNm, fmtKnots, fmtBearing, knotsValue]) {
      expect(format(null)).toBe('–');
      expect(format(NaN)).toBe('–');
    }
  });

  it('writes a position as it is read on the radio', () => {
    expect(fmtCoordsDdm({ lat: 59.90205, lng: 10.742783 })).toBe('59°54.123′ N 010°44.567′ E');
    expect(fmtCoordsDdm({ lat: -33.5, lng: -0.05 })).toBe('33°30.000′ S 000°03.000′ W');
    // Rounding the minutes up to 60 has to carry, not print 60.000.
    expect(fmtCoordsDdm({ lat: 59.999999, lng: 5 })).toBe('60°00.000′ N 005°00.000′ E');
  });

  it('counts elapsed time and words an age', () => {
    expect(fmtElapsed(7_400)).toBe('0:07');
    expect(fmtElapsed(252_000)).toBe('4:12');
    expect(fmtElapsed(3_852_000)).toBe('1:04:12');
    expect(fmtAge(14_900)).toBe('14 s');
    expect(fmtAge(200_000)).toBe('3 min');
    expect(fmtAge(3 * 3_600_000)).toBe('3 h');
  });
});

describe('rhumb lines', () => {
  const OSLO = { lat: 59.88, lng: 10.7 };

  it('agrees with a great circle over a leg of a few miles', () => {
    const b = destinationPoint(OSLO, 47, 5 * NM_M);
    expect(rhumbDistanceM(OSLO, b)).toBeCloseTo(5 * NM_M, 0);
    expect(rhumbBearingDeg(OSLO, b)).toBeCloseTo(47, 0);
  });

  it('comes back to where it started from any bearing', () => {
    for (const bearing of [0, 47, 90, 180, 271, 359]) {
      const b = rhumbDestination(OSLO, bearing, 12_345);
      expect(rhumbDistanceM(OSLO, b)).toBeCloseTo(12_345, 2);
      const back = rhumbBearingDeg(OSLO, b);
      expect(Math.abs(((back - bearing + 540) % 360) - 180)).toBeLessThan(1e-6);
    }
  });

  it('holds one bearing along a parallel, where a great circle would not', () => {
    const a = { lat: 60, lng: 0 };
    const b = { lat: 60, lng: 20 };
    expect(rhumbBearingDeg(a, b)).toBeCloseTo(90, 9);
    expect(rhumbDistanceM(a, b)).toBeGreaterThan(haversineM(a, b));
  });

  it('takes the short way over the date line', () => {
    const a = { lat: 10, lng: 179.9 };
    const b = { lat: 10, lng: -179.9 };
    expect(rhumbBearingDeg(a, b)).toBeCloseTo(90, 6);
    expect(rhumbDistanceM(a, b)).toBeLessThan(25_000);
    expect(rhumbDestination(a, 90, rhumbDistanceM(a, b)).lng).toBeCloseTo(-179.9, 6);
  });

  it('adds up a line leg by leg', () => {
    const b = rhumbDestination(OSLO, 90, 1000);
    expect(rhumbPathLengthM([OSLO, b, OSLO])).toBeCloseTo(2000, 3);
    expect(rhumbPathLengthM([OSLO])).toBe(0);
  });
});
