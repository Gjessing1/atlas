import { circleFeature, fmtAge, fmtClock, type LatLng, tr } from '@atlas/core';

/** Bounds of the watch radius (docs/BOAT.md B15). */
export const ANCHOR_RADIUS_M = { min: 20, max: 300, default: 50 } as const;

export function clampAnchorRadius(radiusM: number): number {
  if (!Number.isFinite(radiusM)) return ANCHOR_RADIUS_M.default;
  return Math.min(ANCHOR_RADIUS_M.max, Math.max(ANCHOR_RADIUS_M.min, Math.round(radiusM)));
}

export type AnchorAlarm = 'none' | 'dragging' | 'lost' | 'coarse';

/**
 * What the native anchor watch reports. The alarm itself is decided and sounded
 * there, since JavaScript may not be running (B14); here it is only drawn and
 * worded.
 */
export interface AnchorStatus {
  anchor: LatLng;
  radiusM: number;
  startedAtMs: number;
  lastFix: { lat: number; lng: number; accuracyM: number | null; atMs: number } | null;
  /** Boat to drop point, or null before a first fix. */
  distanceM: number | null;
  alarm: AnchorAlarm;
  silencedUntilMs: number | null;
  /** Under 15 % and not charging. */
  batteryLow: boolean;
  /** The watch stopped without the user ending it: a reboot, or the system took it. */
  endedBySystem: boolean;
}

/** The circle (`anchor-circle`), the line to the boat (`anchor-line`) and the drop point (`anchor`). */
export function anchorFeatures(status: AnchorStatus | null): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  if (status) {
    const { anchor, radiusM, alarm, lastFix } = status;
    features.push(circleFeature(anchor, radiusM, { kind: 'anchor-circle', alarm }));
    if (lastFix) {
      features.push({
        type: 'Feature',
        properties: { kind: 'anchor-line', alarm },
        geometry: {
          type: 'LineString',
          coordinates: [
            [anchor.lng, anchor.lat],
            [lastFix.lng, lastFix.lat],
          ],
        },
      });
    }
    features.push({
      type: 'Feature',
      properties: { kind: 'anchor', alarm },
      geometry: { type: 'Point', coordinates: [anchor.lng, anchor.lat] },
    });
  }
  return { type: 'FeatureCollection', features };
}

export interface AnchorWords {
  title: string;
  detail: string;
  level: 'ok' | 'warning' | 'alarm';
  /** True beside any alarm: silence, a low battery. Each a sentence of its own. */
  notes: string[];
}

/**
 * The words for each state (B16). The three alarms never share a sentence: one
 * means start the engine, the others mean the watch has gone blind.
 */
export function anchorWords(status: AnchorStatus, nowMs: number): AnchorWords {
  const { distanceM, radiusM, lastFix } = status;
  const metres = distanceM === null ? null : Math.round(distanceM);
  const notes: string[] = [];
  if (status.endedBySystem) {
    return {
      title: tr('Anchor watch stopped'),
      detail: tr('The phone restarted or closed it, and nothing is being watched. Set it again.'),
      level: 'alarm',
      notes,
    };
  }
  if (status.silencedUntilMs !== null && status.silencedUntilMs > nowMs) {
    notes.push(tr('Silenced until {clock}.', { clock: fmtClock(status.silencedUntilMs) }));
  }
  if (status.batteryLow) notes.push(tr('Battery low. A dead phone sounds no alarm: charge it.'));
  switch (status.alarm) {
    case 'dragging':
      return {
        title: tr('Dragging anchor'),
        detail: tr('{metres} m from the anchor, limit {radiusM} m.', {
          metres: metres ?? '–',
          radiusM,
        }),
        level: 'alarm',
        notes,
      };
    case 'lost':
      return {
        title: tr('Position lost'),
        detail: tr('No position for {age}. The watch cannot tell whether the anchor holds.', {
          age: fmtAge(nowMs - (lastFix?.atMs ?? status.startedAtMs)),
        }),
        level: 'alarm',
        notes,
      };
    case 'coarse':
      return {
        title: tr('Position too coarse'),
        detail: tr('{accuracyWords} for a {radiusM} m circle. Move the phone to open sky.', {
          accuracyWords: accuracyWords(lastFix?.accuracyM ?? null),
          radiusM,
        }),
        level: 'alarm',
        notes,
      };
    case 'none':
      return {
        title: tr('Anchor watch on'),
        detail:
          metres === null
            ? tr('Waiting for a position.')
            : tr('{metres} m from the anchor, limit {radiusM} m.', { metres, radiusM }),
        level: metres === null || status.batteryLow ? 'warning' : 'ok',
        notes,
      };
  }
}

const accuracyWords = (accuracyM: number | null): string =>
  accuracyM === null
    ? tr('Not accurate enough')
    : tr('Only accurate to ±{accuracyM} m, too little', { accuracyM: Math.round(accuracyM) });
