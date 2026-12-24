import { tr } from '../i18n/index.js';
import type { LatLng } from '../geo.js';
import type { OverlayIdentifyGroup } from '../layers.js';
import { decodeEntities, htmlText } from './geometry.js';
import { sourceRow } from './marks.js';

/**
 * Den norske los, Kartverket's sailing directions, from its open API: about 890
 * descriptions of waters (`pilot-guide`) and 480 of harbours (`harbours`), in
 * English and Norwegian.
 *
 * The harbours come from here and not from OpenStreetMap: of the 1 100 marinas
 * mapped around Norway fewer than one in ten says it takes guests, and none in
 * Atlas's place data says whether there is fuel, water or a shower.
 */
export const PILOT_GUIDE_ID = 'pilot-guide';
export const HARBOURS_ID = 'harbours';

export interface PilotEntry {
  id: string;
  kind: 'water' | 'harbour';
  name: string;
  at: LatLng;
  /** English where the guide has it, else Norwegian. */
  text: string;
  norwegian: boolean;
  /** The guide's own warning about the spot. */
  caution?: string;
  /** Harbours: berths for visitors are mentioned. */
  guest?: boolean;
  /** Harbours: what the text mentions, "guest berths, fuel, water". */
  services?: string;
  phone?: string;
  vhf?: string;
  anchoring?: string;
  updated?: string;
}

type Raw = Record<string, unknown>;

/** The API escapes its HTML once more than it should. */
const html = (v: unknown): string => (typeof v === 'string' ? decodeEntities(v) : '');
const plain = (v: unknown): string =>
  htmlText(html(v))
    .replace(/^(Description|Beskrivelse)\n/, '')
    .trim();

/** What the English text mentions, in the order a skipper asks. */
const SERVICES: readonly (readonly [string, RegExp])[] = [
  [
    tr('guest berths'),
    /\bguest (?:\S+ )?(?:berth|harbou?r|jett|pontoon|quay|marina|moor|dock|pier|place|boat)|\bvisitors?['’]? (?:berth|harbou?r|pontoon)|\bberths? for (?:guest|visit)/i,
  ],
  ['fuel', /\b(?:diesel|gasoline|petrol|fuel(?:ling|ing)?|bunkering)\b/i],
  [
    'water',
    /\b(?:fresh ?|drinking )water\b|\bwater (?:filling|refill|supply|post|outlet|tap|hose)|\bwater(?:,| and| \/) ?(?:electric|power|diesel|fuel|shower|toilet)|\b(?:electricity|power|diesel|fuel)(?:,| and) water\b/i,
  ],
  ['power', /\belectric(?:ity|al)\b|\bshore ?power\b/i],
  ['shower', /\bshowers?\b/i],
  ['toilet', /\b(?:toilets?|sanitary)\b/i],
  ['shop', /\b(?:shops?|shopping|grocer(?:y|ies)|supermarkets?|stores?)\b/i],
];

/** "No fuel" and "fuel is not available" are not a service. */
const mentions = (text: string, re: RegExp): boolean =>
  text
    .split(/[.;\n]/)
    .some((s) => re.test(s) && !/\b(?:no|not|without|closed|discontinued|nearest)\b/i.test(s));

/** `<dt>Telefon</dt><dd>…</dd>`: the first filled value of a contact field. */
function contactOf(contact: string, field: string): string | undefined {
  const m = new RegExp(`<dt>\\s*${field}\\s*</dt>((?:\\s*<dd>[\\s\\S]*?</dd>)+)`, 'i').exec(
    contact,
  );
  const values = [...(m?.[1] ?? '').matchAll(/<dd>([\s\S]*?)<\/dd>/gi)].map((d) =>
    htmlText(d[1]!).trim(),
  );
  return values.find(Boolean);
}

export function pilotEntry(collection: string, feature: unknown): PilotEntry | null {
  const f = (feature ?? {}) as { properties?: Raw; geometry?: { coordinates?: unknown } | null };
  const p = f.properties ?? {};
  const c = f.geometry?.coordinates;
  if (!Array.isArray(c) || typeof c[0] !== 'number' || typeof c[1] !== 'number') return null;
  const harbour = collection === 'place';
  const english = plain(p['description_en']);
  const text = english || plain(p['description_no']);
  const name = plain(p['title_en']) || plain(p['title_no']) || plain(p['title']);
  const caution = plain(p['caution_en']) || plain(p['caution_no']);
  if (!name || !(text || caution)) return null;
  const updated = /^\d{4}-\d{2}-\d{2}/.exec(String(p['date_updated'] ?? ''))?.[0];
  const all = `${english}\n${plain(p['service_en'])}`;
  const found = harbour ? SERVICES.filter(([, re]) => mentions(all, re)).map(([w]) => w) : [];
  const contact = html(p['contact']);
  const phone = harbour ? contactOf(contact, 'Telefon') : undefined;
  const vhf = harbour ? contactOf(contact, 'VHF') : undefined;
  const anchoring = harbour ? plain(p['anchorage_en']) || plain(p['anchorage_no']) : '';
  return {
    id: String(p['id'] ?? ''),
    kind: harbour ? 'harbour' : 'water',
    name,
    at: { lat: c[1], lng: c[0] },
    text,
    norwegian: Boolean(text) && !english,
    ...(caution ? { caution } : {}),
    ...(harbour ? { guest: found[0] === 'guest berths' } : {}),
    ...(found.length > 0 ? { services: found.join(', ') } : {}),
    ...(phone ? { phone } : {}),
    ...(vhf ? { vhf } : {}),
    ...(anchoring ? { anchoring } : {}),
    ...(updated ? { updated } : {}),
  };
}

export interface PilotFeature {
  type: 'Feature';
  geometry: { type: 'Point'; coordinates: [number, number] };
  properties: Omit<PilotEntry, 'at'>;
}

/** The whole text rides along (about 1 MB for all), so a tap answers without coverage. */
export function pilotFeature({ at, ...properties }: PilotEntry): PilotFeature {
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [round5(at.lng), round5(at.lat)] },
    properties,
  };
}
const round5 = (v: number) => Math.round(v * 1e5) / 1e5;

export const PILOT_GUIDE_URL = 'https://dnl.kartverket.no/';

/** A tapped entry, in the guide's own words. */
export function pilotIdentify(p: Record<string, unknown> | null): OverlayIdentifyGroup | null {
  if (!p || typeof p['name'] !== 'string') return null;
  const rows: Record<string, string> = {};
  const add = (key: string, value: unknown) => {
    if (typeof value === 'string' && value) rows[key] = value;
  };
  const services = typeof p['services'] === 'string' ? p['services'] : '';
  add('Caution', p['caution']);
  add(
    'Mentions',
    services.replace(/^./, (c) => c.toUpperCase()),
  );
  const vhf = typeof p['vhf'] === 'string' ? `VHF ${p['vhf']}` : '';
  add('Contact', [p['phone'], vhf].filter(Boolean).join(' · '));
  add(p['norwegian'] === true ? 'Details (Norwegian)' : 'Details', p['text']);
  add('Anchoring', p['anchoring']);
  const updated = typeof p['updated'] === 'string' ? p['updated'] : null;
  rows['Source'] = sourceRow('Den norske los, Kartverket', updated);
  return { title: p['name'], properties: rows, atlasRows: ['Mentions'] };
}
