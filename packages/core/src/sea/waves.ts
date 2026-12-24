import { tr } from '../i18n/index.js';
import type { OverlayIdentifyGroup } from '../layers.js';
import { DANGEROUS_WAVES_DATA, DANGEROUS_WAVES_DATE } from './dangerousWaves.generated.js';
import { sourceRow } from './marks.js';

/**
 * Kartverket's 24 areas with dangerous waves, and the winds and waves each one
 * is warned for. Bundled with the app, because the source changes once in years
 * and the warning is wanted exactly where coverage ends.
 */

export const DANGEROUS_WAVES_ID = 'dangerous-waves';

const POINTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'] as const;
export type CompassPoint = (typeof POINTS)[number];

/**
 * The directions in Kartverket's own text, read by hand. `says` is the phrase
 * they came from: should an update change it, the directions are dropped rather
 * than kept for a text that no longer says so.
 *
 * "From NE to SW" on this coast runs over north and west: the sea is there.
 * Areas not listed (Vestfjorden, Sognesjøen, Hustadvika, Hidra, Lista) are
 * described by depth and current, with no direction to compare a forecast with.
 */
const DIRECTIONS: Readonly<Record<string, { from: readonly CompassPoint[]; says: string }>> = {
  Varanger: { from: ['N'], says: 'With Northerly winds' },
  Tanafjorden: { from: ['NW'], says: 'waves from NW' },
  Nordkinnhalvøya: { from: ['NW'], says: 'winds and waves from NW' },
  Ingøy: { from: ['NW', 'N', 'NE'], says: 'from N to NW' },
  Lopphavet: { from: ['SW', 'W', 'NW', 'N', 'NE'], says: 'waves from NE to SW' },
  Kvaløy: { from: ['SW', 'W', 'NW', 'N', 'NE'], says: 'waves from NE to SW' },
  Røst: { from: ['NW', 'N', 'NE', 'SW'], says: 'waves from NE to NW' },
  Folda: { from: ['W', 'NW'], says: 'winds from W-NW' },
  Smøla: { from: ['NW'], says: 'Wind from NW' },
  Godøya: { from: ['W', 'NW'], says: 'winds from W and NW' },
  Stadhavet: { from: ['SW', 'W', 'NW', 'N'], says: 'from SW to N' },
  Stavfjorden: { from: ['W', 'NW'], says: 'Winds from W to NW' },
  Vikingbanken: { from: ['S', 'SW', 'W', 'NW', 'N'], says: 'from N through W to S' },
  Sletta: { from: ['SW', 'W', 'NW'], says: 'from SW to NW' },
  Skotemedgrunnen: { from: ['SW', 'W', 'NW'], says: 'from SW to NW' },
  Siragrunnen: { from: ['SE', 'S', 'SW', 'W', 'NW'], says: 'from SE, through S to NW' },
  Ryvingen: { from: ['SW', 'W'], says: 'from SW to W' },
  Skagerrak: { from: ['SW'], says: 'waves from SW' },
  Svenner: { from: ['SE', 'S', 'SW'], says: 'from SW to SE' },
};

export interface DangerousWaveArea {
  id: string;
  name: string;
  /** Kartverket's English text. */
  text: string;
  /** Wind or waves from here set it off; empty when the text names no direction. */
  from: readonly CompassPoint[];
  rings: [number, number][][];
}

export const DANGEROUS_WAVE_AREAS: readonly DangerousWaveArea[] = DANGEROUS_WAVES_DATA.map(
  (row) => {
    const known = DIRECTIONS[row.name];
    return { ...row, from: known && row.text.includes(known.says) ? known.from : [] };
  },
);

export function compassPoint(deg: number): CompassPoint {
  return POINTS[(((Math.round(deg / 45) % 8) + 8) % 8) as 0]!;
}

const WORDS: Readonly<Record<CompassPoint, string>> = {
  N: tr('north'),
  NE: tr('northeast'),
  E: tr('east'),
  SE: tr('southeast'),
  S: tr('south'),
  SW: tr('southwest'),
  W: tr('west'),
  NW: tr('northwest'),
};
export const compassWord = (point: CompassPoint): string => WORDS[point];

/** "southwest, west or northwest". */
export function directionList(points: readonly CompassPoint[]): string {
  const words = points.map(compassWord);
  return words.length < 2
    ? (words[0] ?? '')
    : tr('{first} or {last}', {
        first: words.slice(0, -1).join(', '),
        last: words[words.length - 1]!,
      });
}

export function dangerousWaveFeatures() {
  return {
    type: 'FeatureCollection' as const,
    features: DANGEROUS_WAVE_AREAS.map(({ id, name, text, from, rings }) => ({
      type: 'Feature' as const,
      geometry: { type: 'Polygon' as const, coordinates: rings },
      properties: { id, name, text, from: directionList(from) },
    })),
  };
}

export function dangerousWaveIdentify(
  p: Record<string, unknown> | null,
): OverlayIdentifyGroup | null {
  if (!p || typeof p['name'] !== 'string') return null;
  const from = typeof p['from'] === 'string' ? p['from'] : '';
  return {
    title: tr('Dangerous waves · {p}', { p: p['name'] }),
    properties: {
      'Worst with': from
        ? tr('Wind or waves from {from}', { from })
        : tr('No single direction named: it depends on current and depth'),
      Details: String(p['text'] ?? ''),
      Source: sourceRow('Kartverket', DANGEROUS_WAVES_DATE),
    },
    atlasRows: ['Worst with'],
  };
}
export { DANGEROUS_WAVES_DATE };
