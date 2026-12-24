import { rhumbDistanceM, type LatLng } from '@atlas/core';

import { BOAT_MOVING_MPS, type BoatFix } from './fix.js';

/** Shorter steps than this are the receiver, not the boat. */
const STEP_M = 10;
/** A position no better than this cannot say how far the boat went. */
const WORST_ACCURACY_M = 100;
/** Faster than any boat this is for (~100 kn): a jump, not a passage. */
const JUMP_MPS = 50;

/**
 * Distance sailed since the start.
 *
 * Adding up every fix would log miles at anchor, since a receiver at rest
 * wanders all night. So distance is counted only while the boat moves, and in
 * steps longer than the position's own error.
 */
export class BoatTripMeter {
  private anchor: { at: LatLng; atMs: number } | null = null;

  constructor(private totalM = 0) {}

  get distanceM(): number {
    return this.totalM;
  }

  reset(totalM = 0): void {
    this.anchor = null;
    this.totalM = totalM;
  }

  update(fix: BoatFix): number {
    const accuracyM = fix.accuracyM ?? 0;
    if (accuracyM > WORST_ACCURACY_M) return this.totalM;
    const here = { at: { lat: fix.lat, lng: fix.lng }, atMs: fix.atMs };
    if (!this.anchor) {
      this.anchor = here;
      return this.totalM;
    }
    if ((fix.speedMps ?? 0) < BOAT_MOVING_MPS) return this.totalM;
    const stepM = rhumbDistanceM(this.anchor.at, here.at);
    if (stepM < Math.max(STEP_M, accuracyM / 2)) return this.totalM;
    // One wild fix is left out; a real move of that length is let in by the time
    // that has passed when the next fix agrees with it.
    if (stepM / Math.max(1, (fix.atMs - this.anchor.atMs) / 1000) > JUMP_MPS) return this.totalM;
    this.totalM += stepM;
    this.anchor = here;
    return this.totalM;
  }
}
