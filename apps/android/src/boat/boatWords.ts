import { tr } from '@atlas/core';
import type { AnchorStatus, BoatRoute } from '@atlas/navigation';
import { anchorWords } from '@atlas/navigation';

/** "5.4 kn" as its number and its unit, which a readout sets in two sizes. */
export function splitUnit(text: string): { value: string; unit: string } {
  const match = /^([\d.]+) (kn|nm|m)$/.exec(text);
  return match ? { value: match[1]!, unit: match[2]! } : { value: text, unit: '' };
}

/** A reading in words a screen reader says right: "kn" is otherwise spelled out. */
export function spokenReading(text: string): string {
  if (text === '–' || text === '') return tr('not known');
  return text
    .replace(/ kn\b/g, tr(' knots'))
    .replace(/ nm\b/g, tr(' nautical miles'))
    .replace(/ m\b/g, tr(' metres'))
    .replace(/ min\b/g, tr(' minutes'))
    .replace(/°/g, tr(' degrees'));
}

/** What a route left behind is called when it is offered back. */
export function boatRouteTitle(route: BoatRoute): string {
  return route.name ?? route.points[route.points.length - 1]!.label;
}

/** The anchor watch in one line, for the map (docs/BOAT.md B18). */
export function anchorChipText(status: AnchorStatus, nowMs: number): string {
  if (status.endedBySystem || status.alarm !== 'none') return anchorWords(status, nowMs).title;
  if (status.distanceM === null) return tr('Anchor watch · waiting for position');
  return tr('Anchor watch · {distanceM} m of {radiusM} m', {
    distanceM: Math.round(status.distanceM),
    radiusM: status.radiusM,
  });
}

/**
 * The part of a native error that was written for the user. Expo wraps an error
 * thrown by a module in one of its own, with the original after "Caused by".
 */
export function nativeMessage(error: unknown, fallback: string): string {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const own = text.split('Caused by:').pop()!.trim();
  return own === '' ? fallback : own;
}
