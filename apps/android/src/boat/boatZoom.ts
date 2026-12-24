/** Metres per dp at zoom 0 on the equator, for MapLibre's 512 px tiles. */
const BASE_M_PER_DP = 78271.5;

const quarter = (zoom: number) => Math.round(zoom * 4) / 4;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/** The zoom at which `metres` on the ground are `dp` on the screen. */
export function zoomForSpan(metres: number, lat: number, dp: number): number {
  return Math.log2((BASE_M_PER_DP * Math.cos((lat * Math.PI) / 180) * dp) / Math.max(1, metres));
}

/** The solid part of the course line, which the follow camera keeps on the screen (B9). */
const AHEAD_S = 600;

/**
 * Ten minutes of water ahead at the boat's own speed: a mile at six knots. The road
 * camera's rule looks twelve seconds ahead, which at sea shows nothing but the boat.
 */
export function boatZoom(speedMps: number | null, lat: number, aheadDp: number): number {
  const metres = Math.max(1, speedMps ?? 0) * AHEAD_S * 1.1;
  return clamp(quarter(zoomForSpan(metres, lat, aheadDp)), 11, 14.5);
}

/** Leave the scale alone until it is clearly wrong: a chart that breathes cannot be read. */
export function steadyZoom(framed: number | null, wanted: number): number {
  return framed !== null && Math.abs(wanted - framed) < 0.5 ? framed : wanted;
}

/**
 * On the way back to somebody overboard, both the boat and the mark stay on the
 * map and it closes in with them.
 */
export function mobZoom(distanceM: number | null, lat: number, halfSpanDp: number): number {
  if (distanceM === null) return 15;
  // Closer than this the chart is a blur: Kartverket draws nothing finer.
  return clamp(quarter(zoomForSpan(distanceM * 1.2, lat, halfSpanDp)), 10, 15.5);
}

/** The whole watch circle, with some water round it. */
export function anchorZoom(radiusM: number, lat: number, halfSpanDp: number): number {
  return clamp(quarter(zoomForSpan(radiusM * 1.4, lat, halfSpanDp)), 13, 18);
}

/**
 * The scale the user pinched to, if they did: `framed` is the zoom the camera had
 * been sent to and `shown` is where the map is now. A pan alone changes nothing.
 */
export function pinchedZoom(framed: number | null, shown: number): number | null {
  return framed !== null && Math.abs(shown - framed) > 0.3 ? shown : null;
}
