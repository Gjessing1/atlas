import {
  fmtAge,
  fmtBearing,
  fmtCoordsDdm,
  fmtElapsed,
  fmtNm,
  rhumbBearingDeg,
  rhumbDistanceM,
  type LatLng,
  tr,
} from '@atlas/core';

import { BOAT_STALE_MS, type BoatFix } from './fix.js';

/** A person overboard: where, and when the button was pressed (docs/BOAT.md B19–B21). */
export interface MobMark {
  /** Null while the press still waits for a first position. */
  position: LatLng | null;
  pressedAtMs: number;
  /** When that position was measured; before the press, or after it if there was none. */
  fixAtMs: number | null;
}

type MobFix = Pick<BoatFix, 'lat' | 'lng' | 'atMs'>;

/** Mark now, at the newest fix there is, however old: an old place beats none. */
export function markMob(fix: MobFix | null, nowMs: number): MobMark {
  return {
    position: fix ? { lat: fix.lat, lng: fix.lng } : null,
    pressedAtMs: nowMs,
    fixAtMs: fix ? fix.atMs : null,
  };
}

/** Give a mark that is still waiting its position. A mark that has one never moves. */
export function placeMob(mark: MobMark, fix: MobFix): MobMark {
  return mark.position
    ? mark
    : { ...mark, position: { lat: fix.lat, lng: fix.lng }, fixAtMs: fix.atMs };
}

/** A stored mark, or null when the row does not hold one. */
export function parseMobMark(value: unknown): MobMark | null {
  if (typeof value !== 'object' || value === null) return null;
  const raw = value as Record<string, unknown>;
  const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  if (!finite(raw['pressedAtMs'])) return null;
  const at = raw['position'] as Record<string, unknown> | null | undefined;
  const position =
    at && finite(at['lat']) && finite(at['lng']) ? { lat: at['lat'], lng: at['lng'] } : null;
  return {
    position,
    pressedAtMs: raw['pressedAtMs'],
    fixAtMs: position && finite(raw['fixAtMs']) ? raw['fixAtMs'] : null,
  };
}

/** Everything the way-back screen says, in values and in words. */
export interface MobView {
  mark: MobMark;
  bearingDeg: number | null;
  distanceM: number | null;
  elapsedMs: number;
  /** "047°", "0.35 nm", "4:12"; a dash for what is not known. */
  bearing: string;
  distance: string;
  elapsed: string;
  /** The marked position for the radio, or null while there is none. */
  position: string | null;
  /** What is wrong with the mark, if anything: an old position, or none yet. */
  note: string | null;
}

export function mobView(mark: MobMark, fix: LatLng | null, nowMs: number): MobView {
  const { position, pressedAtMs, fixAtMs } = mark;
  const known = position && fix;
  const bearingDeg = known ? rhumbBearingDeg(fix, position) : null;
  const distanceM = known ? rhumbDistanceM(fix, position) : null;
  const elapsedMs = Math.max(0, nowMs - pressedAtMs);
  const ageMs = fixAtMs === null ? 0 : pressedAtMs - fixAtMs;
  let note: string | null = null;
  if (!position) note = tr('No position yet. The first one that comes will be marked.');
  else if (ageMs >= BOAT_STALE_MS)
    note = tr('Marked from a position {age} old', { age: fmtAge(ageMs) });
  else if (ageMs <= -BOAT_STALE_MS)
    note = tr('Marked {age} after the button was pressed', { age: fmtAge(-ageMs) });
  return {
    mark,
    bearingDeg,
    distanceM,
    elapsedMs,
    bearing: fmtBearing(bearingDeg),
    distance: fmtNm(distanceM),
    elapsed: fmtElapsed(elapsedMs),
    position: position ? fmtCoordsDdm(position) : null,
    note,
  };
}

/** The mark (`mob`) and the line back to it (`mob-line`). */
export function mobFeatures(mark: MobMark | null, fix: LatLng | null): GeoJSON.FeatureCollection {
  const features: GeoJSON.Feature[] = [];
  const at = mark?.position;
  if (at) {
    if (fix) {
      features.push({
        type: 'Feature',
        properties: { kind: 'mob-line' },
        geometry: {
          type: 'LineString',
          coordinates: [
            [fix.lng, fix.lat],
            [at.lng, at.lat],
          ],
        },
      });
    }
    features.push({
      type: 'Feature',
      properties: { kind: 'mob', text: 'MOB' },
      geometry: { type: 'Point', coordinates: [at.lng, at.lat] },
    });
  }
  return { type: 'FeatureCollection', features };
}
