import { fmtAge, knotsToMps, rhumbBearingDeg, rhumbDistanceM, type LatLng, tr } from '@atlas/core';

import type { Position } from '../model.js';

/** Below this the course over ground is noise, not a direction (docs/BOAT.md B4). */
export const BOAT_MOVING_MPS = knotsToMps(0.5);
/** With no fix for this long the numbers are old and say so (B5). */
export const BOAT_STALE_MS = 10_000;
/** An accuracy worse than this is said out loud (B5). */
export const BOAT_COARSE_M = 50;

/** Time constant of the shown speed and course: a few seconds, through a wave or two. */
const SMOOTH_S = 3;
/**
 * And of the speed an arrival time is worked out from: minutes, so that one gust
 * or one wake does not move the clock (B6).
 */
const AVERAGE_S = 120;
/** After a gap this long the old speed and course say nothing about the new ones. */
const RESET_GAP_MS = 30_000;
/** Positions this far apart in time, and no further, give a speed when the device has none. */
const DERIVE_MIN_MS = 2_000;
const DERIVE_MAX_MS = 12_000;

/** The newest position with what can honestly be said about the boat's movement. */
export interface BoatFix {
  lat: number;
  lng: number;
  /** ± metres, or null when the device does not say. */
  accuracyM: number | null;
  /** Smoothed speed over ground, or null when it cannot be told. */
  speedMps: number | null;
  /** Smoothed true course over ground, or null at rest (B4). */
  courseDeg: number | null;
  /** Speed averaged over minutes, for arrival times. */
  averageMps: number | null;
  /** When it was measured, on this device's clock. */
  atMs: number;
}

interface Velocity {
  speed: number;
  /** Null when there is a speed but no direction to it. */
  course: number | null;
}

/**
 * Turns raw fixes into {@link BoatFix}es.
 *
 * Course is smoothed as a vector — each fix pulls by its own speed — so 359° and
 * 001° average to north, and the random courses a receiver reports at rest cancel
 * out instead of settling on one of them.
 */
export class BoatFixFilter {
  private last: BoatFix | null = null;
  private raw: { at: LatLng; atMs: number }[] = [];
  private north = 0;
  private east = 0;
  private speed: number | null = null;
  private average = 0;
  private averageWeight = 0;
  private lateMs = Infinity;
  private firstReceivedMs = 0;
  private received = 0;

  reset(): void {
    this.last = null;
    this.raw = [];
    this.clearVelocity();
    this.average = 0;
    this.averageWeight = 0;
    this.lateMs = Infinity;
    this.received = 0;
  }

  /** The new fix, or null when this one is not newer than the last. */
  update(position: Position, measuredAtMs: number, receivedAtMs: number): BoatFix | null {
    if (!Number.isFinite(position.lat) || !Number.isFinite(position.lng)) return null;
    const atMs = this.onDeviceClock(measuredAtMs, receivedAtMs);
    const last = this.last;
    if (last && atMs <= last.atMs) return null;
    const gapMs = last ? atMs - last.atMs : 0;
    if (gapMs > RESET_GAP_MS) this.clearVelocity();
    const velocity = this.velocityOf(position, atMs);
    if (velocity) this.blend(velocity, gapMs);
    const vector = Math.hypot(this.north, this.east);
    const moving = vector >= BOAT_MOVING_MPS && (this.speed ?? 0) >= BOAT_MOVING_MPS;
    this.last = {
      lat: position.lat,
      lng: position.lng,
      accuracyM: finite(position.accuracyM),
      speedMps: this.speed,
      courseDeg: moving ? ((Math.atan2(this.east, this.north) * 180) / Math.PI + 360) % 360 : null,
      averageMps: this.averageWeight > 0 ? this.average / this.averageWeight : null,
      atMs,
    };
    return this.last;
  }

  /**
   * A satellite time on this device's clock. The two differ when the phone has
   * been offline and its clock has drifted, and then every fix would read as old
   * — or, worse, a dead receiver as live. A time in the future is pulled back at
   * once; a steady lag is forgiven only after fixes have kept coming for a while,
   * so a queue of old ones delivered in a burst is still old.
   */
  private onDeviceClock(measuredAtMs: number, receivedAtMs: number): number {
    if (!Number.isFinite(measuredAtMs)) return receivedAtMs;
    if (this.received === 0) this.firstReceivedMs = receivedAtMs;
    this.received++;
    this.lateMs = Math.min(this.lateMs, receivedAtMs - measuredAtMs);
    const steady = this.received >= 5 && receivedAtMs - this.firstReceivedMs >= 4_000;
    const correction = this.lateMs < 0 || steady ? this.lateMs : 0;
    return Math.min(receivedAtMs, measuredAtMs + correction);
  }

  private clearVelocity(): void {
    this.north = 0;
    this.east = 0;
    this.speed = null;
    this.raw = [];
  }

  /** The device's own speed and course, or what its positions add up to. */
  private velocityOf(position: Position, atMs: number): Velocity | null {
    const here = { lat: position.lat, lng: position.lng };
    this.raw = this.raw.filter((p) => atMs - p.atMs <= DERIVE_MAX_MS);
    const from = this.raw.find((p) => atMs - p.atMs >= DERIVE_MIN_MS);
    this.raw.push({ at: here, atMs });
    const accuracyM = finite(position.accuracyM) ?? 0;
    let derived: Velocity | null = null;
    if (from && accuracyM <= BOAT_COARSE_M) {
      const metres = rhumbDistanceM(from.at, here);
      // Closer than the error of the two positions, nothing has been shown to move.
      const moved = metres > Math.max(3, accuracyM / 2);
      derived = {
        speed: moved ? metres / ((atMs - from.atMs) / 1000) : 0,
        course: moved ? rhumbBearingDeg(from.at, here) : null,
      };
    }
    const speed = finite(position.speedMps);
    if (speed === null || speed < 0) return derived;
    return { speed, course: finite(position.headingDeg) ?? derived?.course ?? null };
  }

  private blend(velocity: Velocity, gapMs: number): void {
    const gain = this.speed === null ? 1 : 1 - Math.exp(-gapMs / 1000 / SMOOTH_S);
    this.speed = (this.speed ?? 0) + (velocity.speed - (this.speed ?? 0)) * gain;
    // A speed without a direction keeps the course it had; at rest it lets it fade.
    if (velocity.course !== null || velocity.speed < BOAT_MOVING_MPS) {
      const angle = ((velocity.course ?? 0) * Math.PI) / 180;
      const pull = velocity.course === null ? 0 : velocity.speed;
      this.north += (Math.cos(angle) * pull - this.north) * gain;
      this.east += (Math.sin(angle) * pull - this.east) * gain;
    }
    // Weighted by time, and normalised by the weight so far, so the first minute
    // is an average of what there is instead of a climb from zero.
    const keep = Math.exp(-gapMs / 1000 / AVERAGE_S);
    const weight = Math.max(1, Math.min(gapMs / 1000, AVERAGE_S));
    this.average = this.average * keep + velocity.speed * weight;
    this.averageWeight = this.averageWeight * keep + weight;
  }
}

function finite(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** How far the numbers on the screen can be trusted right now. */
export interface BoatFixStatus {
  /** `none`: nothing yet. `stale`: too old to be shown as live. */
  state: 'none' | 'live' | 'stale';
  /** Milliseconds since the fix, or since the watch began when there is none. */
  ageMs: number;
  /** Live, but no better than {@link BOAT_COARSE_M}. */
  coarse: boolean;
  /** What the panel says, or null when there is nothing to say. */
  message: string | null;
}

/** B5: the age is said, counting; a coarse position is said; anything else is silent. */
export function boatFixStatus(
  fix: Pick<BoatFix, 'atMs' | 'accuracyM'> | null,
  nowMs: number,
  startedAtMs: number,
): BoatFixStatus {
  const ageMs = Math.max(0, nowMs - (fix?.atMs ?? startedAtMs));
  if (ageMs >= BOAT_STALE_MS) {
    const message = tr('No position for {age}', { age: fmtAge(ageMs) });
    return { state: fix ? 'stale' : 'none', ageMs, coarse: false, message };
  }
  if (!fix) return { state: 'none', ageMs, coarse: false, message: tr('Waiting for position') };
  const coarse = fix.accuracyM !== null && fix.accuracyM > BOAT_COARSE_M;
  return {
    state: 'live',
    ageMs,
    coarse,
    message: coarse
      ? tr('Position ±{accuracyM} m', { accuracyM: Math.round(fix.accuracyM!) })
      : null,
  };
}
