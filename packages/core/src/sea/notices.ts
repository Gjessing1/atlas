import { tr } from '../i18n/index.js';
import type { LatLng } from '../geo.js';
import type { OverlayIdentifyGroup } from '../layers.js';
import { htmlText, lngLat, wedgeRing, type LngLat } from './geometry.js';
import { seaDate } from './marks.js';

/**
 * What is wrong with the chart, or on the water, right now. Two publishers:
 *
 * - Kystverket's Navco: navigational warnings in force, updated by the hour.
 *   Mostly lights that are out, wrecks and drifting things.
 * - Kartverket's Etterretninger for sjøfarende (Efs), every fortnight: temporary
 *   and preliminary notices, firing exercises, and corrections to the chart.
 *
 * Only the *published* text is read. The Efs API also carries `main_text_*`
 * drafts that lag it: notice 83470 said "until 25 December" there and 15 January
 * in the published text (2026-12-23).
 */

export const SEA_NOTICES_ID = 'sea-notices';

export type SeaNoticeKind =
  /** Navco, in force now. */
  'warning' | 'firing' | 'temporary' | 'preliminary' | 'correction';

export const SEA_NOTICE_LABELS: Readonly<Record<SeaNoticeKind, string>> = {
  warning: tr('Navigational warning'),
  firing: tr('Firing exercise'),
  temporary: tr('Temporary notice'),
  preliminary: tr('Planned change'),
  correction: tr('Chart correction'),
};

export type SeaNoticeGeometry =
  | { type: 'MultiPoint'; coordinates: LngLat[] }
  | { type: 'LineString'; coordinates: LngLat[] }
  | { type: 'MultiPolygon'; coordinates: LngLat[][][] };

export interface SeaNotice {
  /** "navco-507/2026", "efs-83470". */
  id: string;
  kind: SeaNoticeKind;
  title: string;
  text: string;
  /** "Navco 507/26", "Efs notice 83470". */
  ref: string;
  /** Epoch ms it was published. */
  publishedAt: number;
  /** The stated period, when it can be read without guessing. */
  startsAt?: number;
  endsAt?: number;
  url?: string;
  geometry: SeaNoticeGeometry;
}

const COORD =
  /(\d{1,2})\s*°\s*(\d{1,2}(?:[.,]\d+)?)\s*['’′]?\s*N\s*,?\s*(\d{1,3})\s*°\s*(\d{1,2}(?:[.,]\d+)?)\s*['’′]?\s*([EØW])/g;
/** Navco's own style: `63-14.03N 007-36.55E`, at times broken over two lines. */
const NAVCO_COORD = /(\d{2})-(\d{1,2}(?:\.\d+)?)\s*N\s+(\d{3})-(\d{1,2}(?:\.\d+)?)\s*([EW])/g;

function coordsIn(text: string, re: RegExp): LatLng[] {
  return [...text.matchAll(re)]
    .map((m) => ({
      lat: Number(m[1]) + Number(m[2]!.replace(',', '.')) / 60,
      lng: (Number(m[3]) + Number(m[4]!.replace(',', '.')) / 60) * (m[5] === 'W' ? -1 : 1),
    }))
    .filter((p) => p.lat <= 90 && Math.abs(p.lng) <= 180);
}

const MONTHS: Readonly<Record<string, number>> = Object.fromEntries(
  [
    'jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec',
  ].map((m, i) => [m, i]),
); // prettier-ignore
/** "Mai" slips through in the English texts. */
const month = (word: string): number | undefined =>
  MONTHS[word.slice(0, 3).toLowerCase().replace('mai', 'may')];

/**
 * The period an English notice states, from its "Period:" lines.
 *
 * Read strictly: several periods give the widest span, and one line that names
 * no dates ("Indefinitely", "By the end of 2027", "Until arrival of …") leaves
 * the end open. A notice shown a day too long costs a glance; one hidden while
 * it applies may cost a hull.
 */
export function noticePeriod(text: string): { startsAt?: number; endsAt?: number } {
  const lines = [...text.matchAll(/Period:\s*([^\n]*)/gi)].map((m) => m[1]!);
  if (lines.length === 0) return {};
  let startsAt: number | undefined = Infinity;
  let endsAt: number | undefined = -Infinity;
  for (const line of lines) {
    const span = periodOf(line);
    startsAt = span.from === undefined ? undefined : startsAt && Math.min(startsAt, span.from);
    endsAt = span.to === undefined ? undefined : endsAt && Math.max(endsAt, span.to);
  }
  return {
    ...(startsAt !== undefined && Number.isFinite(startsAt) ? { startsAt } : {}),
    ...(endsAt !== undefined && Number.isFinite(endsAt) ? { endsAt } : {}),
  };
}

function periodOf(line: string): { from?: number; to?: number } {
  const M = '([A-Za-z]{3,9})';
  const start = (y: string, m: string, d: string | number) => {
    const mo = month(m);
    return mo === undefined ? undefined : Date.UTC(Number(y), mo, Number(d));
  };
  /** End of that day, or of the month when no day is given. */
  const end = (y: string, m: string, d?: string) => {
    const mo = month(m);
    if (mo === undefined) return undefined;
    return (d ? Date.UTC(Number(y), mo, Number(d) + 1) : Date.UTC(Number(y), mo + 1, 1)) - 1;
  };
  const span = (from: number | undefined, to: number | undefined) => ({
    ...(from !== undefined ? { from } : {}),
    ...(to !== undefined ? { to } : {}),
  });
  const clean = line.replace(/\s+/g, ' ').trim();
  let m = new RegExp(`^(\\d{1,2})\\.? (?:- )?(?:${M} )?(?:(\\d{4}) )?[-–] ?(\\d{1,2})\\.? ${M} (\\d{4})`, 'i').exec(clean); // prettier-ignore
  if (m) return span(start(m[3] ?? m[6]!, m[2] ?? m[5]!, m[1]!), end(m[6]!, m[5]!, m[4]));
  m = new RegExp(`^${M}(?: (\\d{4}))? ?[-–] ?${M} (\\d{4})`, 'i').exec(clean);
  if (m) return span(start(m[2] ?? m[4]!, m[1]!, 1), end(m[4]!, m[3]!));
  m = new RegExp(`^Until(?: the end of)? (?:(\\d{1,2})\\.? ?)?${M} (\\d{4})`, 'i').exec(clean);
  if (m) return span(undefined, end(m[3]!, m[2]!, m[1]));
  m = new RegExp(`^(\\d{1,2})\\.? ${M} (\\d{4})\\b(?! ?[-–])`, 'i').exec(clean);
  if (m) return span(start(m[3]!, m[2]!, m[1]!), end(m[3]!, m[2]!, m[1]));
  return {};
}

/** The published English half of an Efs text; the whole of it when the two languages are mixed. */
function englishPart(full: string): string {
  // Norwegian first, then the same notice again from its own "* (T) …" heading.
  const heads = [...full.matchAll(/\*\s*(?:\([TP]\)\s*)?(?=\p{Lu})/gu)].map((m) => m.index);
  const at = heads.length > 1 ? heads[heads.length - 1]! : 0;
  return full.slice(at);
}

/** Line breaks back in front of the labels, which the API's flat text has lost. */
const LABELS =
  /\s(?=(?:Activity|Period|Position|Positions|Precautionary area|Danger area|Vessel|Vessels|Contact|Note|Charts?|Light No\.|Status|Name|Character|Project|\(\d{1,2}\)|(?<=[.E]\s)[b-h]\) ))/g;

function noticeTitle(raw: string): string {
  return (
    raw
      .replace(/^[\d.\s]*\*?\s*/, '')
      .replace(/^\([TP]\)\s*/, '')
      .replace(/\s+/g, ' ')
      .replace(/[\s.]+$/, '')
      .split('. ')
      // The county leads every heading; the map already says where it is.
      .filter((part, i, all) => i > 0 || all.length < 3)
      .map((part) => (/^[^()]*\([A-Z][^()]* [^()]*\)$/.test(part) ? englishOf(part) : part))
      .join('. ')
  );
}

/** "Stang ( Iron pole )" → "Iron pole": the English half of a bilingual cell. */
const englishOf = (cell: string): string =>
  /\(\s*([^()]*\p{L}{2}[^()]*?)\s*\)[\s.]*$/u.exec(cell)?.[1] ?? MARK_WORDS[cell] ?? cell;

/** The mark types some tables leave in Norwegian. */
const MARK_WORDS: Readonly<Record<string, string>> = {
  Stang: tr('Iron pole'),
  Jernstang: tr('Iron pole'),
  Stake: tr('Spar buoy'),
  HIB: tr('Light with floodlit mark'),
  Lanterne: tr('Light'),
  Fyrlykt: tr('Sector light'),
  Lysbøye: tr('Light buoy'),
  Varde: tr('Cairn'),
  Fjernes: tr('To be removed'),
  Ny: tr('New'),
};

/** Without the lines that only repeat positions the map already draws. */
const withoutPositions = (body: string): string =>
  body
    .split('\n')
    .filter((line) => {
      const left = line.replace(COORD, '').replace(/^\(\d{1,2}\)|positions?:|[\s.,]/gi, '');
      return left !== '' || !line.trim();
    })
    .join('\n');

/**
 * A planned change to lights and marks: one bilingual text with a table of the
 * marks. Returned as English lines, one per mark ("Haneskjeret: Light Q G,
 * planned extinguished"), which is the part somebody passing them needs.
 */
function alterationText(html: string): string | null {
  const rows = [...html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map((row) =>
      [...row[1]!.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((cell) =>
        htmlText(cell[1]!).replace(/\s+/g, ' ').trim(),
      ),
    )
    .filter((cells) => cells.length >= 4 && cells.some((c) => coordsIn(c, COORD).length > 0));
  if (rows.length === 0) return null;
  const before = htmlText(html.slice(0, html.search(/<table\b/i))).replace(/\s+/g, ' ');
  const labelled = (label: string) => {
    const m = new RegExp(`\\(\\s*${label}:\\s*([^()]*)`, 'i').exec(before);
    return m ? [`${label}: ${m[1]!.trim()}`] : [];
  };
  const marks = rows.map((cells) => {
    const at = cells.findIndex((c) => coordsIn(c, COORD).length > 0);
    // Number, then name, either in one cell or two, stand before the position.
    const name = cells
      .slice(0, at)
      .join(' ')
      .replace(/\b\d{5}[\dM]\b/g, '')
      .trim();
    const inCell = cells[at]!.replace(COORD, '').trim();
    const rest = cells
      .slice(at + 1)
      .map(englishOf)
      .filter(Boolean);
    return `${name || inCell || tr('Unnamed')}: ${rest.join(', ')}`;
  });
  return [...labelled('Project'), ...labelled('Period'), ...marks].join('\n');
}

function pointGeometry(points: readonly LatLng[]): SeaNoticeGeometry | null {
  return points.length > 0 ? { type: 'MultiPoint', coordinates: points.map(lngLat) } : null;
}

const closed = (points: readonly LatLng[]): LngLat[] => {
  const ring = points.map(lngLat);
  return [...ring, ring[0]!];
};

/** A shape the text describes: a radius, a sector, a route, or an area's corners. */
function describedGeometry(text: string, points: readonly LatLng[]): SeaNoticeGeometry | null {
  const radius = /radius\D{0,12}?([\d.,]+)\s*(m|km|nm|nautical miles?|M)\b/i.exec(text);
  if (radius && points.length === 1) {
    const unit = radius[2]!;
    const m =
      Number(radius[1]!.replace(',', '.')) *
      (unit === 'm' ? 1 : unit.toLowerCase() === 'km' ? 1000 : 1852);
    if (m > 0 && m <= 60_000) {
      const sector = /sector\s*(\d{1,3})°?\s*[-–]\s*(\d{1,3})°/i.exec(text);
      const ring = wedgeRing(points[0]!, Number(sector?.[1] ?? 0), Number(sector?.[2] ?? 0), m);
      return { type: 'MultiPolygon', coordinates: [[ring]] };
    }
  }
  if (points.length >= 2 && /\((?:cable|pipeline)? ?route\)/i.test(text)) {
    return { type: 'LineString', coordinates: points.map(lngLat) };
  }
  if (points.length >= 3 && /(?:precautionary|danger|restricted) area[^(]{0,40}\(1\)/i.test(text)) {
    return { type: 'MultiPolygon', coordinates: [[closed(points)]] };
  }
  return null;
}

type Raw = Record<string, unknown>;
interface EfsFeature {
  properties?: Raw | null;
  geometry?: { type?: string; coordinates?: unknown } | null;
}

/** The notice number arrives as a number, everything else as a string. */
const text = (v: unknown) =>
  typeof v === 'string' || typeof v === 'number'
    ? String(v)
        .replace(/\u00a0/g, ' ')
        .trim()
    : '';

const EFS_KINDS: Readonly<Record<string, SeaNoticeKind>> = {
  gunnery_exercises: 'firing',
  temporary_notices: 'temporary',
  preliminary_notices: 'preliminary',
  chart_corrections: 'correction',
  warnings: 'temporary',
};

/** One feature of an Efs collection; null when it has no position or no words. */
export function efsNotice(collection: string, feature: EfsFeature): SeaNotice | null {
  const p = feature.properties ?? {};
  const kind = EFS_KINDS[collection];
  const id = text(p['notice_id']);
  const publishedAt = Date.parse(`${text(p['efs_release_date'])}T00:00:00Z`);
  if (!kind || !id || !Number.isFinite(publishedAt) || p['active'] === false) return null;

  const listed = Array.isArray(feature.geometry?.coordinates)
    ? (feature.geometry.coordinates as number[][])
        .filter((c) => Array.isArray(c) && Number.isFinite(c[0]) && Number.isFinite(c[1]))
        .map(([lng, lat]) => ({ lat: lat!, lng: lng! }))
    : [];
  let body: string;
  let title: string;
  let geometry: SeaNoticeGeometry | null = null;
  const html = decodeOnce(text(p['main_text_html']));
  if (html) {
    // Firing exercises and warnings: the English version is the quoted second half.
    const [no, ...quoted] = html.split(/(?=<blockquote)/i);
    const english = htmlText(quoted.join('')) || htmlText(no ?? '');
    const [head = '', ...rest] = english.split('\n');
    title = noticeTitle(head);
    body = rest.join('\n').trim();
    if (kind === 'firing') {
      const rings = (quoted.length > 0 ? quoted.join('') : (no ?? ''))
        .split(/<t[dh]\b/i)
        .map((cell) => coordsIn(htmlText(cell.replace(/^[^<]*>/, '')), COORD))
        .filter((points) => points.length >= 3)
        .map((points) => [closed(points)]);
      if (rings.length > 0) geometry = { type: 'MultiPolygon', coordinates: rings };
    }
  } else {
    const full = text(p['full_text'])
      .replace(/\s+/g, ' ')
      .replace(/\bWGS84 DATUM /g, '');
    const english = englishPart(full).replace(LABELS, '\n');
    const [head = '', ...rest] = english.split('\n');
    // Without a label the heading and the first sentence share a line.
    const heading = text(p['header_eng']) && !/STED/.test(text(p['header_eng']))
      ? text(p['header_eng'])
      : text(p['header_no']) || head; // prettier-ignore
    title = noticeTitle(heading);
    // "(P)" in the heading field and "(T)" in the text name the same notice.
    const bare = (s: string) => s.replace(/^[\d.\s]*\*?\s*(?:\([TP]\)\s*)?/, '');
    const lead = bare(head).startsWith(bare(heading))
      ? bare(head).slice(bare(heading).length)
      : head;
    body =
      alterationText(decodeOnce(text(p['full_text_html']))) ??
      [lead.trim(), ...rest].filter(Boolean).join('\n');
  }
  if (!title) return null;
  // Read from the whole text first: the corners' numbering is part of the clue.
  geometry ??= describedGeometry(body, listed) ?? pointGeometry(listed);
  if (!geometry) return null;
  const url = text(p['efs_edition_url']);
  return {
    id: `efs-${id}`,
    kind,
    title,
    text: withoutPositions(body),
    ref: tr('Efs notice {id}', { id }),
    publishedAt,
    ...noticePeriod(body),
    ...(/^https:\/\//.test(url) ? { url } : {}),
    geometry,
  };
}

/** The API double-encodes its HTML: one round gives markup back. */
function decodeOnce(encoded: string): string {
  return encoded
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&');
}

const NAVCO_URL = 'https://kyvreports.kystverket.no/NavcoReport/navigasjonsvarsler.aspx';

/**
 * The warnings on Navco's public page, which has no other form than HTML. A row
 * is year, number, time (UTC), Norwegian text and English text. `rows` is how
 * many the page listed, so a caller can tell "no warnings" from "a page that
 * changed", and `unplaced` those that name no position.
 */
export function navcoNotices(html: string): {
  notices: SeaNotice[];
  rows: number;
  unplaced: string[];
} {
  const cells = [...html.matchAll(/<span[^>]*>([\s\S]*?)<\/span>|<td[^>]*>([^<]*)<\/td>/gi)]
    .map((m) => htmlText(m[1] ?? m[2] ?? '').trim())
    .filter(Boolean);
  const notices: SeaNotice[] = [];
  let rows = 0;
  const unplaced: string[] = [];
  for (let i = 0; i + 3 < cells.length; i++) {
    const time = /^(\d{2})\.(\d{2})\.(\d{4}) (\d{2}):(\d{2}) UTC$/.exec(cells[i + 2]!);
    if (!/^\d{4}$/.test(cells[i]!) || !/^\d+$/.test(cells[i + 1]!) || !time) continue;
    rows++;
    const year = cells[i]!;
    const nr = cells[i + 1]!;
    const english = cells[i + 4] && !/^\d{4}$/.test(cells[i + 4]!) ? cells[i + 4]! : cells[i + 3]!;
    const flat = english.replace(/\s+/g, ' ').trim();
    const geometry = pointGeometry(coordsIn(flat, NAVCO_COORD));
    if (!geometry) {
      unplaced.push(flat);
      continue;
    }
    notices.push({
      id: `navco-${nr}/${year}`,
      kind: 'warning',
      title: navcoTitle(flat),
      text: flat,
      ref: `Navco ${nr}/${year.slice(2)}`,
      publishedAt: Date.UTC(+time[3]!, +time[2]! - 1, +time[1]!, +time[4]!, +time[5]!),
      url: NAVCO_URL,
      geometry,
    });
  }
  return { notices, rows, unplaced };
}

/** "GRIP LIGHTHOUSE 63-14.03N 007-36.55E IS UNLIT." → "Grip lighthouse is unlit". */
function navcoTitle(text: string): string {
  const spoken = text
    .replace(NAVCO_COORD, ' ')
    .replace(/\bIN POS(?:ITION)?\b\.?/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s.]+$/, '')
    .trim();
  const words = spoken.split(' ');
  // Telex is all capitals. The first word is a name or starts the sentence.
  const lower = words.map((w) => w.toLocaleLowerCase('nb'));
  return lower.join(' ').replace(/^\p{L}/u, (c) => c.toLocaleUpperCase('nb'));
}

/** Whether a notice's stated period is over although nobody has withdrawn it. */
export function noticeEnded(n: Pick<SeaNotice, 'endsAt'>, now: number): boolean {
  return n.endsAt !== undefined && n.endsAt < now;
}

/** Lights that a warning in force, or a temporary notice, says do not shine as charted. */
export function reportsLightFault(n: SeaNotice, now: number): string | null {
  if ((n.kind !== 'warning' && n.kind !== 'temporary') || noticeEnded(n, now)) return null;
  if (/\bunlit\b|\bextinguished\b|\bout of order\b/i.test(n.text)) return tr('Unlit');
  return /\bunreliable\b|\birregular\b/i.test(n.text) ? tr('Unreliable') : null;
}

export interface SeaNoticeFeature {
  type: 'Feature';
  geometry: SeaNoticeGeometry;
  /** `shape` is what the style filters on: `point`, `line` or `area`. */
  properties: Record<string, string | number | boolean>;
}

/**
 * A notice as map features. An area or route also gets points, so it can be
 * found and tapped at a zoom where its outline is a few pixels.
 */
export function seaNoticeFeatures(n: SeaNotice): SeaNoticeFeature[] {
  const { geometry, ...rest } = n;
  const properties = { ...rest, icon: n.kind === 'warning' || n.kind === 'firing' ? '!' : 'i' };
  const points = (coordinates: LngLat[]): SeaNoticeFeature => ({
    type: 'Feature',
    geometry: { type: 'MultiPoint', coordinates },
    properties: { ...properties, shape: 'point' },
  });
  if (geometry.type === 'MultiPoint') return [points(geometry.coordinates)];
  const line = geometry.type === 'LineString';
  const parts = line ? [geometry.coordinates] : geometry.coordinates.map((rings) => rings[0]!);
  return [
    { type: 'Feature', geometry, properties: { ...properties, shape: line ? 'line' : 'area' } },
    points(parts.map((part) => middleOf(part, line))),
  ];
}

function middleOf(ring: readonly LngLat[], line: boolean): LngLat {
  if (line) return ring[Math.floor(ring.length / 2)]!;
  const open = ring.slice(0, -1);
  const sum = open.reduce((a, c) => [a[0]! + c[0], a[1]! + c[1]], [0, 0]);
  return [sum[0]! / open.length, sum[1]! / open.length];
}

/** The period in words, or null when the notice states none that can be read. */
export function noticePeriodWords(
  n: Pick<SeaNotice, 'startsAt' | 'endsAt'>,
  now: number,
): string | null {
  if (noticeEnded(n, now))
    return tr('Its period ended {seaDate}, not withdrawn yet', { seaDate: seaDate(n.endsAt!) });
  if (n.startsAt !== undefined && n.startsAt > now) {
    return tr('From {seaDate}{value}', {
      seaDate: seaDate(n.startsAt),
      value: n.endsAt ? tr(' to {date}', { date: seaDate(n.endsAt) }) : '',
    });
  }
  return n.endsAt !== undefined ? tr('Until {seaDate}', { seaDate: seaDate(n.endsAt) }) : null;
}

/** Tapped notices, one group each: several share a spot more often than not. */
export function seaNoticesIdentify(
  hits: readonly (Record<string, unknown> | null | undefined)[],
  now = Date.now(),
): OverlayIdentifyGroup[] {
  const seen = new Set<string>();
  const rank = (p: Record<string, unknown>) =>
    Object.keys(SEA_NOTICE_LABELS).indexOf(String(p['kind']));
  return hits
    .filter((p): p is Record<string, unknown> => {
      const id = p?.['id'];
      if (!p || typeof id !== 'string' || seen.has(id)) return false;
      seen.add(id);
      return true;
    })
    .sort((a, b) => rank(a) - rank(b) || Number(b['publishedAt']) - Number(a['publishedAt']))
    .map((p) => {
      const kind = String(p['kind']) as SeaNoticeKind;
      const num = (v: unknown) =>
        v === undefined || v === null || v === '' ? undefined : Number(v);
      const startsAt = num(p['startsAt']);
      const endsAt = num(p['endsAt']);
      const period = noticePeriodWords(
        {
          ...(startsAt !== undefined ? { startsAt } : {}),
          ...(endsAt !== undefined ? { endsAt } : {}),
        },
        now,
      );
      const body = String(p['text'] ?? '').trim();
      return {
        title: String(p['title'] ?? SEA_NOTICE_LABELS[kind] ?? tr('Notice')),
        properties: {
          What: SEA_NOTICE_LABELS[kind] ?? tr('Notice'),
          ...(period ? { Period: period } : {}),
          ...(body ? { Details: body } : {}),
          Source: `${String(p['ref'])}, ${seaDate(Number(p['publishedAt']))}`,
          ...(typeof p['url'] === 'string' ? { Link: p['url'] } : {}),
        },
      };
    });
}

/** One publisher behind the notices, and when it was last read; null when it could not be. */
export interface SeaNoticeSource {
  name: string;
  asOf: number | null;
}

/** `GET /api/sea/notices`. */
export interface SeaNoticesResponse {
  notices: SeaNotice[];
  sources: SeaNoticeSource[];
  /** Warnings in force that state no position: worth reading, impossible to place. */
  unplaced: string[];
}

/** Warnings are renewed by the hour, so a day-old list is no longer an answer. */
const SOURCE_STALE_MS = 12 * 60 * 60_000;

/**
 * What a list of notices must say about itself: null when every source is
 * recent, else what is missing or old. An empty list with this beside it does
 * not read as "nothing wrong".
 */
export function seaNoticesGap(sources: readonly SeaNoticeSource[], now: number): string | null {
  const parts = sources.flatMap((s) => {
    if (s.asOf === null) return [tr('{name} did not answer', { name: s.name })];
    const hours = Math.round((now - s.asOf) / 3_600_000);
    return now - s.asOf > SOURCE_STALE_MS && !/corrections/.test(s.name)
      ? [
          tr('{name} last read {value} ago', {
            name: s.name,
            value:
              hours < 48
                ? tr('{hours} hours', { hours })
                : tr('{days} days', { days: Math.round(hours / 24) }),
          }),
        ]
      : [];
  });
  return parts.length > 0 ? parts.join('. ') : null;
}
