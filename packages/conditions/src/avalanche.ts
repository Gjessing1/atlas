/**
 * NVE Varsom avalanche danger: the day's forecast level per warning region, as
 * the polygons and badges both clients draw and the card a tap opens.
 *
 * This is the forecast, not the terrain. The slope-steepness layer says where
 * an avalanche *can* run; only the forecast says whether today is a day it is
 * likely to. The two are separate rows so neither can be mistaken for the other.
 *
 * Measured against api01.nve.no (v6.3.0) on 2026-11-23:
 *
 * - `GET /api/Region` lists all 46 regions with their outline as one string
 *   per ring of `lat,lng` pairs, latitude first. 24 are type A (forecast every
 *   day in season), 22 type B (only when danger is unusual, otherwise no rating).
 * - `GET /api/RegionSummary/Detail/{lang}/{from}/{to}` is one call for every
 *   region's warnings over a date range. `DangerLevel` is a string, "0" meaning
 *   *no rating* — off season, a B region on an ordinary day, or simply not yet
 *   published. Off season (late November) every region reads "0".
 * - Dates are Norwegian calendar days: `ValidFrom` 00:00 to `ValidTo` 23:59:59
 *   local time, no offset given. Tomorrow's warning appears around 16:00.
 */
import { polygonLabelPoint, type OverlayIdentifyGroup, tr } from '@atlas/core';

/** The overlay-catalog row. */
export const AVALANCHE_DANGER_ID = 'avalanche-danger';

/** 0 is "not rated" (no forecast for that day), 1–5 the European danger scale. */
export type AvalancheDangerLevel = 0 | 1 | 2 | 3 | 4 | 5;

/**
 * The European (EAWS) danger-scale colours Varsom itself uses, so a level reads
 * the same here as on varsom.no and on every Alpine bulletin. Level 0 is drawn
 * as an outline only.
 */
export const AVALANCHE_DANGER_COLORS: Record<AvalancheDangerLevel, string> = {
  0: '#8a8f98',
  1: '#ccff66',
  2: '#ffff00',
  3: '#ff9900',
  4: '#ff0000',
  5: '#1a1a1a',
};

export const AVALANCHE_DANGER_NAMES: Record<AvalancheDangerLevel, string> = {
  0: tr('Not rated'),
  1: tr('Low||avalanche'),
  2: tr('Moderate'),
  3: tr('Considerable'),
  4: tr('High||avalanche'),
  5: tr('Very high'),
};

/** Display-ready properties of one region (and of its badge point). */
export interface AvalancheRegionProperties {
  regionId: number;
  name: string;
  /** A: forecast daily in season. B: rated only when danger is unusual. */
  regionType: 'A' | 'B';
  level: AvalancheDangerLevel;
  color: string;
  /** Badge text: the level digit, empty for "not rated". */
  levelText: string;
  /** The forecaster's headline for the day. */
  mainText: string;
  /** Avalanche problem names in the forecast's own order, " · "-joined. */
  problems: string;
  /** Calendar day (YYYY-MM-DD, Norwegian local) this rating is for. */
  day: string;
  publishedAt: string;
  /** Tomorrow's level once it is published, else absent. */
  tomorrowLevel?: AvalancheDangerLevel;
  url: string;
  /** Present on the badge point only. */
  badge?: true;
}

interface VarsomRegion {
  Id?: unknown;
  Name?: unknown;
  TypeName?: unknown;
  Polygon?: unknown;
}

interface VarsomWarning {
  DangerLevel?: unknown;
  ValidFrom?: unknown;
  PublishTime?: unknown;
  MainText?: unknown;
  AvalancheProblems?: { AvalancheProblemTypeName?: unknown }[] | null;
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** "3" or 3 → 3; anything outside 0–5 → null. */
export function avalancheLevel(value: unknown): AvalancheDangerLevel | null {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 && n <= 5
    ? (n as AvalancheDangerLevel)
    : null;
}

const round4 = (value: number) => Math.round(value * 1e4) / 1e4;

/** One Varsom ring string (`lat,lng lat,lng …`) as a closed GeoJSON ring. */
export function varsomRing(raw: string): [number, number][] | null {
  const ring: [number, number][] = [];
  for (const pair of raw.trim().split(/\s+/)) {
    const [lat, lng] = pair.split(',').map(Number);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    if (Math.abs(lat!) > 90 || Math.abs(lng!) > 180) return null;
    // ~10 m: a region boundary needs no more, and NVE's 13 decimals were
    // most of the payload.
    ring.push([round4(lng!), round4(lat!)]);
  }
  if (ring.length < 3) return null;
  const [first, last] = [ring[0]!, ring[ring.length - 1]!];
  if (first[0] !== last[0] || first[1] !== last[1]) ring.push([first[0], first[1]]);
  return ring.length >= 4 ? ring : null;
}

/** The warning-day part of Varsom's `ValidFrom` (`2026-02-15T00:00:00` → `2026-02-15`). */
function dayOf(value: unknown): string {
  return /^\d{4}-\d{2}-\d{2}/.exec(text(value))?.[0] ?? '';
}

/** Norwegian calendar date for a moment (YYYY-MM-DD), the unit Varsom forecasts in. */
export function norwegianDay(ms: number): string {
  // sv-SE formats as ISO YYYY-MM-DD.
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo' }).format(new Date(ms));
}

/** The calendar day after `day` (YYYY-MM-DD). */
export function nextDay(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** The region's page on varsom.no for that day. */
export function varsomRegionUrl(name: string, day: string): string {
  return `https://www.varsom.no/snoskred/varsling/varsel/${encodeURIComponent(name)}/${day}`;
}

/**
 * Varsom's regions and their warnings as the features Atlas draws: one polygon
 * per region with today's level and colour, plus one badge point per rated
 * region. A region with no warning for `today` is still drawn (as "not rated"):
 * a blank map would read as "no danger", the one thing this layer must not say.
 */
export function normalizeVarsom(
  regions: unknown,
  summary: unknown,
  today: string,
): GeoJSON.FeatureCollection {
  const tomorrow = nextDay(today);
  const warnings = new Map<number, { today?: VarsomWarning; tomorrow?: VarsomWarning }>();
  if (Array.isArray(summary)) {
    for (const entry of summary as { Id?: unknown; AvalancheWarningList?: unknown }[]) {
      const id = Number(entry?.Id);
      if (!Number.isInteger(id) || !Array.isArray(entry.AvalancheWarningList)) continue;
      const slot: { today?: VarsomWarning; tomorrow?: VarsomWarning } = {};
      for (const warning of entry.AvalancheWarningList as VarsomWarning[]) {
        const day = dayOf(warning?.ValidFrom);
        if (day === today) slot.today = warning;
        else if (day === tomorrow) slot.tomorrow = warning;
      }
      warnings.set(id, slot);
    }
  }

  const areas: GeoJSON.Feature[] = [];
  const badges: GeoJSON.Feature[] = [];
  for (const region of Array.isArray(regions) ? (regions as VarsomRegion[]) : []) {
    const regionId = Number(region?.Id);
    const name = text(region?.Name);
    if (!Number.isInteger(regionId) || !name || !Array.isArray(region.Polygon)) continue;
    const rings = (region.Polygon as unknown[])
      .map((raw) => (typeof raw === 'string' ? varsomRing(raw) : null))
      .filter((ring): ring is [number, number][] => ring !== null);
    if (rings.length === 0) continue;
    const slot = warnings.get(regionId);
    const level = avalancheLevel(slot?.today?.DangerLevel) ?? 0;
    const tomorrowLevel = avalancheLevel(slot?.tomorrow?.DangerLevel);
    const problems = [
      ...new Set(
        (slot?.today?.AvalancheProblems ?? [])
          .map((problem) => text(problem?.AvalancheProblemTypeName))
          .filter(Boolean),
      ),
    ];
    const properties: AvalancheRegionProperties = {
      regionId,
      name,
      regionType: text(region.TypeName) === 'A' ? 'A' : 'B',
      level,
      color: AVALANCHE_DANGER_COLORS[level],
      levelText: level > 0 ? String(level) : '',
      mainText: level > 0 ? text(slot?.today?.MainText) : '',
      problems: problems.join(' · '),
      day: today,
      publishedAt: level > 0 ? text(slot?.today?.PublishTime) : '',
      ...(tomorrowLevel ? { tomorrowLevel } : {}),
      url: varsomRegionUrl(name, today),
    };
    // Each ring is its own polygon: Varsom does not mark holes, and every
    // region measured so far is a single ring anyway.
    const geometry: GeoJSON.Geometry =
      rings.length === 1
        ? { type: 'Polygon', coordinates: [rings[0]!] }
        : { type: 'MultiPolygon', coordinates: rings.map((ring) => [ring]) };
    areas.push({ type: 'Feature', geometry, properties: { ...properties } });
    if (level > 0) {
      const label = polygonLabelPoint(rings);
      if (label) {
        badges.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [label.lng, label.lat] },
          properties: { ...properties, badge: true },
        });
      }
    }
  }
  // Higher danger draws over lower where outlines touch.
  const byLevel = (a: GeoJSON.Feature, b: GeoJSON.Feature) =>
    (a.properties as AvalancheRegionProperties).level -
    (b.properties as AvalancheRegionProperties).level;
  return { type: 'FeatureCollection', features: [...areas.sort(byLevel), ...badges] };
}

const levelLabel = (level: AvalancheDangerLevel) =>
  level > 0 ? `${level} – ${AVALANCHE_DANGER_NAMES[level]}` : AVALANCHE_DANGER_NAMES[0];

/** A tapped region, worded for the place card. */
export function avalancheDangerIdentify(
  properties: Record<string, unknown> | null | undefined,
): OverlayIdentifyGroup | null {
  if (!properties) return null;
  const name = text(properties['name']);
  const level = avalancheLevel(properties['level']);
  if (!name || level === null) return null;
  const rows: Record<string, string> = { Region: name };
  const day = text(properties['day']);
  if (level > 0) {
    rows['Danger'] = levelLabel(level);
    const problems = text(properties['problems']);
    if (problems) rows['Problems'] = problems;
    const mainText = text(properties['mainText']);
    if (mainText) rows['Forecast'] = mainText;
  } else {
    // Said in words, because an unrated region is drawn as an empty outline and
    // empty reads as "safe".
    rows['Danger'] =
      properties['regionType'] === 'A'
        ? tr('Not rated for this day — no forecast published yet, or out of season')
        : tr('Not rated — this region gets a forecast only when danger is unusual');
  }
  if (day) rows['Valid'] = day;
  const tomorrow = avalancheLevel(properties['tomorrowLevel']);
  if (tomorrow) rows['Tomorrow'] = levelLabel(tomorrow);
  rows['Note'] = tr('A rating for the whole region — a single slope can be more dangerous.');
  const url = text(properties['url']);
  if (url) rows['Varsom'] = url;
  return { title: tr('Avalanche danger'), properties: rows };
}
