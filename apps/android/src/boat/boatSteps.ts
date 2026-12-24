import { clampCruiseKn } from '@atlas/core';
import { clampAnchorRadius } from '@atlas/navigation';

/** Next multiple of `step` in a direction, so an odd value lands on a round one. */
function stepTo(value: number, step: number, by: 1 | -1): number {
  const steps = value / step;
  return (by > 0 ? Math.floor(steps + 1e-6) + 1 : Math.ceil(steps - 1e-6) - 1) * step;
}

/**
 * One press on the radius: fine where a boat swings on a short scope, coarser out
 * where five metres change nothing. Down from 60 uses the step below it.
 */
export function stepAnchorRadius(radiusM: number, by: 1 | -1): number {
  const at = by > 0 ? radiusM : radiusM - 1;
  const step = at < 60 ? 5 : at < 150 ? 10 : 25;
  return clampAnchorRadius(stepTo(radiusM, step, by));
}

/** One press on the cruising speed: halves for a sailing boat, whole knots above ten. */
export function stepCruiseKn(kn: number, by: 1 | -1): number {
  const at = by > 0 ? kn : kn - 0.01;
  return clampCruiseKn(stepTo(kn, at < 10 ? 0.5 : 1, by));
}
