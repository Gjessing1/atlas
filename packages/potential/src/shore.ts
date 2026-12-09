import { fmtDayClock, type LatLng } from '@atlas/core';
import type { PotentialSpotAccess } from './api.js';

export const SHORE_RULES_URL =
  'https://www.fiskeridir.no/fritidsfiske/fiske-i-oslofjorden/se-hvor-du-kan-fiske-i-oslofjorden';
export const SHORE_DEPTH_URL =
  'https://data.norge.no/en/data-services/df6a0e9b-6363-39cd-a86a-81f574267c9f/sjokart-dybdedata-wfs';
export const SHORE_TIDE_URL = 'https://vannstand.kartverket.no/tideapi_en.html';
const CAST_REACH_M = 60;

interface ShoreContour {
  readonly depthM: number;
  readonly distanceM: number;
}

interface ShoreSite {
  readonly id: string;
  readonly name: string;
  readonly position: LatLng;
  readonly setting: string;
  readonly castDirection: string;
  readonly contours: readonly ShoreContour[];
}

// Kartverket Dybdekurve crossings from map-checked positions on land. Each
// transect was checked against the mapped shore, with no land beyond its
// shoreline exit up to 60 m. Keep field observations separate from this survey.
const OSLOFJORD_SITES: readonly ShoreSite[] = [
  {
    id: 'tollstranda',
    name: 'Tollstranda, Larkollen',
    position: { lat: 59.33312, lng: 10.6633 },
    setting: 'Channel edge in Larkollsundet',
    castDirection: 'west',
    // 717427 and 717428, bearing 270°.
    contours: [
      { depthM: 2, distanceM: 33 },
      { depthM: 5, distanceM: 47.6 },
    ],
  },
  {
    id: 'asgardstrand',
    name: 'Åsgårdstrand outer breakwater',
    position: { lat: 59.35036, lng: 10.47356 },
    setting: 'Drop-off on the seaward side',
    castDirection: 'east-northeast',
    // 725724, 725723 and 725722, bearing 70°.
    contours: [
      { depthM: 3, distanceM: 31.4 },
      { depthM: 5, distanceM: 44.6 },
      { depthM: 10, distanceM: 74.1 },
    ],
  },
  {
    id: 'klokkertangen',
    name: 'Klokkertangen, Borre',
    position: { lat: 59.37995, lng: 10.47375 },
    setting: 'Point beside Borrestranda',
    castDirection: 'east-southeast',
    // Bearing 105°. The chart has depth offshore, but no contour crosses the cast.
    contours: [],
  },
];

export interface ShoreSpot {
  readonly id: string;
  readonly name: string;
  readonly position: LatLng;
  readonly setting: string;
  readonly evidence: string;
  readonly rank: number | null;
}

/** Rank the charted slope along a cast. Two distinct, ordered contours are
 * required. A blank or single contour cannot tell a flat shore from missing
 * nearshore detail, and geography alone supplies no slope or current score. */
export function shoreDrop(contours: readonly ShoreContour[]) {
  const withinReach = contours.filter((contour) => contour.distanceM <= CAST_REACH_M);
  const first = withinReach[0];
  const last = withinReach.at(-1);
  if (
    !first ||
    !last ||
    first === last ||
    withinReach.some(
      (contour, i) =>
        i > 0 &&
        (contour.distanceM <= withinReach[i - 1]!.distanceM ||
          contour.depthM <= withinReach[i - 1]!.depthM),
    )
  ) {
    return null;
  }
  return {
    first,
    last,
    slope: (last.depthM - first.depthM) / (last.distanceM - first.distanceM),
  };
}

export const OSLOFJORD_SHORE_SPOTS: readonly ShoreSpot[] = OSLOFJORD_SITES.map((site) => {
  const { contours, castDirection, ...place } = site;
  return { ...place, castDirection, drop: shoreDrop(contours) };
})
  .sort((a, b) => (b.drop?.slope ?? 0) - (a.drop?.slope ?? 0))
  .map(({ drop, castDirection, ...place }, index) => ({
    ...place,
    rank: drop ? index + 1 : null,
    evidence: drop
      ? `Charted depth goes from ${drop.first.depthM} to ${drop.last.depthM} m, about ${Math.round(drop.first.distanceM)}–${Math.round(drop.last.distanceM)} m ${castDirection} of shore.`
      : `The chart cannot resolve the slope within a ${CAST_REACH_M} m cast ${castDirection}.`,
  }));

export interface ShoreTideEvent {
  readonly kind: 'high' | 'low';
  readonly at: number;
  readonly heightCm: number;
}

export interface ShoreTides {
  readonly station: string;
  readonly events: readonly ShoreTideEvent[];
}

export interface ShoreConditions {
  readonly tides: ShoreTides | null;
  readonly walks: Readonly<Record<string, PotentialSpotAccess | null>>;
}

export function nextShoreTides(tides: ShoreTides, now: number): ShoreTideEvent[] {
  const upcoming = tides.events.filter((event) => event.at >= now);
  return (['high', 'low'] as const)
    .flatMap((kind) => {
      const event = upcoming.find((candidate) => candidate.kind === kind);
      return event ? [event] : [];
    })
    .sort((a, b) => a.at - b.at);
}

export function shoreTideLabel(event: ShoreTideEvent): string {
  return `${event.kind === 'high' ? 'High' : 'Low'} ${fmtDayClock(event.at)} · ${Math.round(event.heightCm)} cm`;
}
