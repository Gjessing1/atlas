/**
 * Units, words and geometry for a boat: nautical miles, knots, true bearings
 * and rhumb lines. Kept apart from `format.ts` because the two must never mix:
 * a boat surface that says km/h beside a chart in knots is misread at a glance
 * (docs/BOAT.md B1).
 */

import type { LatLng } from './geo.js';
import { tr } from './i18n/index.js';

/** Metres in a nautical mile, by definition. */
export const NM_M = 1852;
/** One knot in metres per second. */
export const KNOT_MPS = NM_M / 3600;

/** What stands where a number is unknown, so a guess is never shown as a measurement. */
export const NO_VALUE = '–';

export const mpsToKnots = (mps: number): number => mps / KNOT_MPS;
export const knotsToMps = (kn: number): number => kn * KNOT_MPS;

const known = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * A distance at sea: metres under 0.1 nm, then two decimals below 1 nm, one
 * below 10, whole above (B1). The band is chosen on the *rounded* number, so
 * 9.97 nm reads "10 nm" and never "10.0 nm".
 */
export function fmtNm(m: number | null | undefined): string {
  if (!known(m)) return NO_VALUE;
  const nm = m / NM_M;
  if (nm < 0.1) return `${Math.round(m)} m`;
  if (nm < 0.995) return `${nm.toFixed(2)} nm`;
  if (nm < 9.95) return `${nm.toFixed(1)} nm`;
  return `${Math.round(nm)} nm`;
}

/** Knots as a bare number ("5.4"), for a readout that sets the unit in its own type size. */
export function knotsValue(mps: number | null | undefined): string {
  return known(mps) ? mpsToKnots(Math.max(0, mps)).toFixed(1) : NO_VALUE;
}

/** A measured speed: "5.4 kn". */
export function fmtKnots(mps: number | null | undefined): string {
  return known(mps) ? `${knotsValue(mps)} kn` : NO_VALUE;
}

/** A speed somebody chose, without a decimal it does not have: "6 kn", "5.5 kn". */
export function fmtSetKnots(kn: number): string {
  return `${Math.round(kn * 10) / 10} kn`;
}

/** A true bearing in three digits; north is "000°", never "360°" (B1). */
export function fmtBearing(deg: number | null | undefined): string {
  if (!known(deg)) return NO_VALUE;
  const whole = ((Math.round(deg) % 360) + 360) % 360;
  return `${String(whole).padStart(3, '0')}°`;
}

const DIGITS = [
  tr('zero'),
  tr('one||digit'),
  tr('two'),
  tr('three'),
  tr('four'),
  tr('five'),
  tr('six'),
  tr('seven'),
  tr('eight'),
  tr('nine'),
];

/**
 * A bearing for the voice: digit by digit, as it is said at sea. Left as "047",
 * a speech engine reads "forty-seven".
 */
export function spokenBearing(deg: number): string {
  return [...fmtBearing(deg).slice(0, 3)].map((digit) => DIGITS[Number(digit)]).join(' ');
}

/** One axis in whole thousandths of a minute, so 59.9996′ carries into the next degree. */
function ddm(value: number, degreeDigits: number, positive: string, negative: string): string {
  const thousandths = Math.round(Math.abs(value) * 60_000);
  const degrees = Math.floor(thousandths / 60_000);
  const minutes = (thousandths - degrees * 60_000) / 1000;
  const hemisphere = value < 0 && thousandths > 0 ? negative : positive;
  return `${String(degrees).padStart(degreeDigits, '0')}°${minutes.toFixed(3).padStart(6, '0')}′ ${hemisphere}`;
}

/** A position as it is read out on the radio: `59°54.123′ N 010°44.567′ E` (B3). */
export function fmtCoordsDdm(p: LatLng): string {
  return `${ddm(p.lat, 2, 'N', 'S')} ${ddm(p.lng, 3, 'E', 'W')}`;
}

/** Time since something happened, counting: "0:07", "4:12", "1:04:12". */
export function fmtElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = String(total % 60).padStart(2, '0');
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, '0')}:${seconds}`
    : `${minutes}:${seconds}`;
}

/** An age in words, coarse once seconds stop mattering: "14 s", "3 min", "2 h". */
export function fmtAge(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 120) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 120 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`;
}

// ---- Rhumb lines ----
//
// A helm holds one bearing, and that course is a straight line on a Mercator
// map. A great circle is neither, so a leg measured as one would list a bearing
// that is only right at its start.

/** Mean Earth radius, the one `haversineM` uses. */
const EARTH_R_M = 6371008.8;
const RAD = Math.PI / 180;

/** Northing on the Mercator projection, in radians. */
const mercatorY = (latDeg: number): number => Math.log(Math.tan(Math.PI / 4 + (latDeg * RAD) / 2));

/** The parts of the line from `a` to `b`: north and east in radians of arc, and Mercator north. */
function rhumbDelta(a: LatLng, b: LatLng): { north: number; lng: number; mercator: number } {
  const lng = ((((b.lng - a.lng) % 360) + 540) % 360) - 180;
  return {
    north: (b.lat - a.lat) * RAD,
    lng: lng * RAD,
    mercator: mercatorY(b.lat) - mercatorY(a.lat),
  };
}

/** Length of the constant-bearing line between two points, in metres. */
export function rhumbDistanceM(a: LatLng, b: LatLng): number {
  const { north, lng, mercator } = rhumbDelta(a, b);
  // East–west the ratio is 0/0, and its limit is the parallel's own shrinkage.
  const q = Math.abs(mercator) > 1e-10 ? north / mercator : Math.cos(a.lat * RAD);
  return Math.hypot(north, q * lng) * EARTH_R_M;
}

/** The one true bearing that leads from `a` to `b`, 0–360. */
export function rhumbBearingDeg(a: LatLng, b: LatLng): number {
  const { lng, mercator } = rhumbDelta(a, b);
  return (Math.atan2(lng, mercator) / RAD + 360) % 360;
}

/** Where holding `bearingDeg` from `from` for `distanceM` metres ends up. */
export function rhumbDestination(from: LatLng, bearingDeg: number, distanceM: number): LatLng {
  const arc = distanceM / EARTH_R_M;
  const bearing = bearingDeg * RAD;
  const north = arc * Math.cos(bearing);
  const lat = Math.max(-89.9, Math.min(89.9, from.lat + north / RAD));
  const mercator = mercatorY(lat) - mercatorY(from.lat);
  const q =
    Math.abs(mercator) > 1e-10 ? ((lat - from.lat) * RAD) / mercator : Math.cos(from.lat * RAD);
  const lng = from.lng + (arc * Math.sin(bearing)) / q / RAD;
  return { lat, lng: ((((lng + 540) % 360) + 360) % 360) - 180 };
}

/** Length of a line sailed leg by leg, in metres. */
export function rhumbPathLengthM(points: readonly LatLng[]): number {
  let total = 0;
  for (let i = 1; i < points.length; i++) total += rhumbDistanceM(points[i - 1]!, points[i]!);
  return total;
}

// ---- Cruising speed ----

/** The speed a plan is timed at until the user says otherwise: a displacement boat's (B11). */
export const DEFAULT_CRUISE_KN = 6;
export const CRUISE_KN_LIMITS = { min: 0.5, max: 40 } as const;

/** A cruising speed somebody typed, held to what a boat can do. */
export function clampCruiseKn(kn: number): number {
  if (!Number.isFinite(kn)) return DEFAULT_CRUISE_KN;
  return Math.min(CRUISE_KN_LIMITS.max, Math.max(CRUISE_KN_LIMITS.min, kn));
}
