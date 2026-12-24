import { trData, languageTag, tr } from '../i18n/index.js';
import { haversineM, type LatLng } from '../geo.js';
import type { OverlayIdentifyGroup } from '../layers.js';
import { lngLat, wedgeRing, type LngLat } from './geometry.js';
import {
  LIGHT_COLOR_HEX,
  lightCharacter,
  lightColorWord,
  sectorWords,
  type LightColor,
  type LightSector,
} from './lights.js';

/**
 * Lights, buoys, poles and leading lines from Kystverket's register
 * (`nfs_sistop_ekstern_prod`, NLOD), turned into what a map draws and a tap
 * answers. Every value the card shows is worked out here, once, so both clients
 * stay thin and the backend only fetches.
 */

export const SEA_MARKS_ID = 'sea-marks';

export type SeaMarkKind = 'light' | 'buoy' | 'pole' | 'cairn' | 'leading' | 'sector';

/** One light, buoy or fixed mark, ready to draw. All values flat: MapLibre keeps only those. */
export interface SeaMark {
  id: string;
  at: LatLng;
  kind: Exclude<SeaMarkKind, 'leading' | 'sector'>;
  /** What it is: "sector light", "light buoy", "iron pole". */
  type: string;
  name: string;
  /** Paint colour: the light's, the buoy's, or the pole's reflector. */
  color: string;
  /** A second colour for a buoy with bands. */
  ring: string;
  /** As a chart prints it. */
  character?: string;
  words?: string;
  sectors?: LightSector[];
  range?: string;
  /** What passing it means, in Atlas's words. */
  meaning?: string;
  colors?: string;
  reflector?: string;
  topmark?: string;
  /** Number in the list of lights ("207800"): how notices name a light. */
  number?: string;
  /** Day Kystverket last changed the entry, `YYYY-MM-DD`. */
  updated?: string;
}

export interface LeadingLine {
  id: string;
  line: LngLat[];
  /** The course to hold with the marks in line, degrees true. */
  bearing: number;
  lit: boolean;
  note?: string;
  updated?: string;
}

type Raw = Record<string, unknown>;

/** The register writes "nothing" three ways. */
const text = (v: unknown): string | undefined => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s && !/^(udefinert|ingen|nei)$/i.test(s) ? s : undefined;
};
const number = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? v : undefined;
/** Register dates are epoch ms, with 0 for "never recorded". */
const day = (v: unknown): string | undefined => {
  const ms = number(v);
  return ms && ms > 86_400_000 ? new Date(ms).toISOString().slice(0, 10) : undefined;
};

const COLORS: Readonly<Record<string, { word: string; hex: string; light?: LightColor }>> = {
  Hvit: { word: tr('white'), hex: LIGHT_COLOR_HEX.W, light: 'W' },
  Rød: { word: tr('red'), hex: LIGHT_COLOR_HEX.R, light: 'R' },
  Grønn: { word: tr('green'), hex: LIGHT_COLOR_HEX.G, light: 'G' },
  Gul: { word: tr('yellow'), hex: '#f0b400', light: 'Y' },
  Svart: { word: tr('black'), hex: '#23272e' },
  Oransje: { word: tr('orange'), hex: '#ec6a1c' },
  Blå: { word: tr('blue'), hex: '#2463c9' },
};

const LIGHT_TYPES: Readonly<Record<string, string>> = {
  FS: tr('lighthouse'),
  LB: tr('light buoy'),
  HIB: tr('light with floodlit mark'),
};

/** What each mark asks of a boat, by the register's own class name. IALA region A. */
const MEANINGS: readonly (readonly [RegExp, string])[] = [
  [
    /^Styrbord Lateral/,
    tr(
      'Keep it to your right when coming in from sea, or following the coast from Sweden towards Russia',
    ),
  ],
  [
    /^Babord Lateral/,
    tr(
      'Keep it to your left when coming in from sea, or following the coast from Sweden towards Russia',
    ),
  ],
  [/^Nordkardinal/, tr('Pass north of it')],
  [/^Østkardinal/, tr('Pass east of it')],
  [/^Sørkardinal/, tr('Pass south of it')],
  [/^Vestkardinal/, tr('Pass west of it')],
  [/^(Isolert Farebøye|Frittliggende)/, tr('Danger right beneath it, open water around')],
  [/^Senterled/, tr('Middle of the fairway')],
  [/^Spesial/, tr('Special mark: a cable, a farm, a race course or the like')],
];

function meaningOf(...classes: unknown[]): string | undefined {
  for (const cls of classes) {
    const hit = MEANINGS.find(([re]) => re.test(String(cls ?? '')));
    if (hit) return hit[1];
  }
  return undefined;
}

const nm = (v: number) => `${Math.round(v * 10) / 10} nm`;

function rangeWords(p: Raw): string | undefined {
  const parts = (
    [
      ['W', 'rekkevidde_hvit'],
      ['G', 'rekkevidde_gronn'],
      ['R', 'rekkevidde_rod'],
      ['Y', 'rekkevidde_gul'],
    ] as const
  ).flatMap(([color, key]) => {
    const v = number(p[key]);
    return v ? [`${lightColorWord(color)} ${nm(v)}`] : [];
  });
  return parts.length > 0 ? parts.join(', ').replace(/^./, (c) => c.toUpperCase()) : undefined;
}

const markName = (p: Raw): string => text(p['navn']) ?? text(p['sted']) ?? tr('Unnamed');

function common(p: Raw, at: LatLng) {
  const updated = day(p['oppdatert_dato']);
  const nr = text(p['sjomerke_nr']);
  return {
    at,
    name: markName(p),
    ...(updated ? { updated } : {}),
    ...(nr ? { number: nr } : {}),
  };
}

/** A row of the register's `Lys`; `sectors` are the light's own, in any order. */
export function seaLight(p: Raw, at: LatLng, sectors: readonly LightSector[]): SeaMark {
  const character = lightCharacter(text(p['karakter']));
  const single = COLORS[String(p['lys_farge'])];
  const colors = character?.colors ?? [];
  // A sector light has no one colour; white is the lane to follow in it.
  const color = colors.length === 1 ? colors[0]! : colors.includes('W') ? 'W' : colors[0];
  const cls = String(p['klasse'] ?? '').split(' ')[0]!;
  const range = rangeWords(p);
  const meaning = meaningOf(p['type_id']);
  const quoted = text(p['karakter']);
  return {
    ...common(p, at),
    id: `l${String(p['objectid'])}`,
    kind: 'light',
    type: LIGHT_TYPES[cls] ?? (sectors.length > 1 ? tr('sector light') : tr('light')),
    color: color ? LIGHT_COLOR_HEX[color] : (single?.hex ?? LIGHT_COLOR_HEX.W),
    ring: '#23272e',
    ...(character
      ? { character: character.chart, words: character.words }
      : quoted
        ? { character: quoted }
        : {}),
    ...(sectors.length > 1 ? { sectors: [...sectors].sort((a, b) => a.from - b.from) } : {}),
    ...(range ? { range } : {}),
    ...(meaning ? { meaning } : {}),
  };
}

/** A row of `Flytende_merke`. */
export function seaBuoy(p: Raw, at: LatLng): SeaMark {
  const colors = [p['farge_1'], p['farge_2'], p['farge_3']].flatMap((c) =>
    COLORS[String(c)] ? [COLORS[String(c)]!] : [],
  );
  const meaning = meaningOf(p['type_id'], p['sjomerke_type']);
  return {
    ...common(p, at),
    id: `b${String(p['objectid'])}`,
    kind: 'buoy',
    type: /stake/i.test(String(p['boye_form'])) ? tr('spar buoy') : tr('buoy'),
    color: colors[0]?.hex ?? '#8a9099',
    ring: colors[1]?.hex ?? '#ffffff',
    ...(colors.length > 0 ? { colors: colors.map((c) => c.word).join('–') } : {}),
    ...(meaning ? { meaning } : {}),
  };
}

const POLE_TYPES: Readonly<Record<string, string>> = {
  SG: tr('pole'),
  VA: tr('cairn'),
  BK: tr('beacon'),
};

/** A row of `Fast_sjømerke`: iron poles, cairns and beacons. */
export function seaPole(p: Raw, at: LatLng): SeaMark {
  const cls = String(p['klasse'] ?? '').split(' ')[0]!;
  const reflector = COLORS[String(p['refleks_farge'])];
  const top = text(p['toppmerke_type']);
  const towards = number(p['toppmerke_retning']);
  const meaning = meaningOf(p['type_id']);
  const arrow = top !== undefined && /viser/i.test(top);
  return {
    ...common(p, at),
    id: `p${String(p['objectid'])}`,
    kind: cls === 'VA' ? 'cairn' : 'pole',
    type: POLE_TYPES[cls] ?? tr('mark'),
    color: reflector?.hex ?? '#5b6470',
    ring: '#ffffff',
    // 0 is how the register writes "direction not recorded" for most of them.
    ...(arrow
      ? {
          topmark: towards
            ? tr('Arrow towards {bearing}°, the navigable side', {
                bearing: String(Math.round(towards) % 360).padStart(3, '0'),
              })
            : tr('Arrow towards the navigable side'),
        }
      : {}),
    ...(reflector ? { reflector: reflector.word } : {}),
    ...(meaning ? { meaning } : {}),
  };
}

/** A row of `Overettlinje_lys` (`lit`) or `Overettlinje_merke`. */
export function leadingLine(p: Raw, line: LngLat[], lit: boolean): LeadingLine | null {
  const bearing = number(p['retning_verdi']);
  if (bearing === undefined || line.length < 2) return null;
  const note = text(p['beskrivelse']);
  const updated = day(p['oppdatert_dato']);
  return {
    id: `o${lit ? 'l' : 'm'}${String(p['objectid'])}`,
    line,
    bearing,
    lit,
    ...(note ? { note } : {}),
    ...(updated ? { updated } : {}),
  };
}

/** One row of `Sektorflate`'s attributes, or null for a sector without a colour. */
export function lightSector(p: Raw): (LightSector & { light: string }) | null {
  const color = String(p['sektor_tekst'] ?? '');
  const from = number(p['retning_sektorlinje_1']);
  const to = number(p['retning_sektorlinje_2']);
  const light = p['fknavinst'];
  if (!/^[WRGY]$/.test(color) || from === undefined || to === undefined) return null;
  return typeof light === 'string' ? { light, color: color as LightColor, from, to } : null;
}

/**
 * The register lists one installation in several layers: a light buoy is a light
 * and a buoy at the same spot. One symbol and one card per spot: the light, with
 * what the mark under it means.
 */
export function mergeMarks(lights: readonly SeaMark[], marks: readonly SeaMark[]): SeaMark[] {
  const cell = (p: LatLng, dy = 0, dx = 0) =>
    `${Math.round(p.lat * 2000) + dy}:${Math.round(p.lng * 1000) + dx}`;
  const grid = new Map<string, SeaMark[]>();
  const out = lights.map((light) => ({ ...light }));
  for (const light of out) grid.set(cell(light.at), [...(grid.get(cell(light.at)) ?? []), light]);
  for (const mark of marks) {
    let host: SeaMark | undefined;
    for (const dy of [-1, 0, 1]) {
      for (const dx of [-1, 0, 1]) {
        host ??= grid.get(cell(mark.at, dy, dx))?.find((l) => haversineM(l.at, mark.at) <= 15);
      }
    }
    if (!host) out.push(mark);
    else {
      host.meaning ??= mark.meaning;
      host.colors ??= mark.colors;
    }
  }
  return out;
}

/** How far from the light its colours are painted. A drawing, not the light's range. */
const SECTOR_DRAW_M = 500;

export interface SeaMarkFeature {
  type: 'Feature';
  geometry:
    | { type: 'Point'; coordinates: LngLat }
    | { type: 'LineString'; coordinates: LngLat[] }
    | { type: 'Polygon'; coordinates: LngLat[][] };
  properties: Record<string, string | number | boolean>;
}

/** What is wrong with a light right now, from a warning in force. */
export interface MarkReport {
  /** "Unlit · Navco 506/26, 22 Dec 2026". */
  text: string;
}

/** A mark as map features: the symbol, and one tinted slice per sector. */
export function seaMarkFeatures(mark: SeaMark, report?: MarkReport): SeaMarkFeature[] {
  const { at, sectors, ...rest } = mark;
  const properties: Record<string, string | number | boolean> = { ...rest };
  if (sectors) properties['sectors'] = sectorWords(sectors);
  if (report) properties['report'] = report.text;
  return [
    ...(sectors ?? []).map((s): SeaMarkFeature => ({
      type: 'Feature',
      // Bearings are from the boat; the light shines the opposite way.
      geometry: {
        type: 'Polygon',
        coordinates: [wedgeRing(at, s.from + 180, s.to + 180, SECTOR_DRAW_M)],
      },
      properties: { kind: 'sector', color: LIGHT_COLOR_HEX[s.color] },
    })),
    { type: 'Feature', geometry: { type: 'Point', coordinates: lngLat(at) }, properties },
  ];
}

export function leadingLineFeature(line: LeadingLine): SeaMarkFeature {
  const { line: coordinates, ...properties } = line;
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates },
    properties: {
      ...properties,
      kind: 'leading',
      label: `${String(Math.round(line.bearing) % 360).padStart(3, '0')}°`,
    },
  };
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);

/** "Kystverket, entry of 17 Dec 2026", so every card says whose word it is and how old. */
export function sourceRow(source: string, isoDay: string | null): string {
  if (!isoDay) return source;
  const date = new Date(`${isoDay.slice(0, 10)}T12:00:00Z`);
  if (Number.isNaN(date.getTime())) return source;
  return `${source}, ${seaDate(date.getTime())}`;
}

/** "17 Dec 2026" on Norway's calendar. */
export function seaDate(ms: number): string {
  return new Intl.DateTimeFormat(languageTag(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Europe/Oslo',
  }).format(ms);
}

/** A tapped light, buoy, pole or leading line. */
export function seaMarkIdentify(p: Record<string, unknown> | null): OverlayIdentifyGroup | null {
  if (!p || p['kind'] === 'sector') return null;
  const source = sourceRow('Kystverket', str(p['updated']));
  if (p['kind'] === 'leading') {
    return {
      title: tr('Leading line {p}', { p: String(p['label']) }),
      properties: {
        'How to use': lit(p)
          ? tr('Steer {bearing} with the two lights in line', { bearing: String(p['label']) })
          : tr('Steer {bearing} with the two marks in line', { bearing: String(p['label']) }),
        ...(str(p['note']) ? { 'Note (Norwegian)': str(p['note'])! } : {}),
        Source: source,
      },
      atlasRows: ['How to use'],
    };
  }
  const rows: Record<string, string> = {};
  const add = (key: string, value: unknown) => {
    const s = str(value);
    if (s) rows[key] = s;
  };
  add('Reported', p['report']);
  add('Light', p['character']);
  // The server words the rhythm in English; the app reads the same character again to say it.
  add('In words', lightCharacter(str(p['character']) ?? undefined)?.words ?? p['words']);
  add('Meaning', p['meaning']);
  add('Seen on bearing', p['sectors']);
  add('Range', p['range']);
  if (p['kind'] !== 'light') {
    add('Colours', p['colors']);
    add('Topmark', p['topmark']);
    add('Reflector', p['reflector']);
  }
  // The card shows six rows. A light's range is the one a helm misses least.
  if (Object.keys(rows).length > 5) delete rows['Range'];
  rows['Source'] = source;
  return {
    title: `${str(p['name']) ?? tr('Unnamed')} · ${trData(str(p['type']) ?? 'mark')}`,
    properties: rows,
    atlasRows: ['In words', 'Meaning'],
  };
}

const lit = (p: Record<string, unknown>) => p['lit'] === true || p['lit'] === 'true';
