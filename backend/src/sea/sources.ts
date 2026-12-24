import {
  clipRing,
  decodeEntities,
  efsNotice,
  encodeSpeedLimitRing,
  leadingLine,
  lightSector,
  mergeMarks,
  navcoNotices,
  pilotEntry,
  pilotFeature,
  referenceRoute,
  seaBuoy,
  seaLight,
  seaPole,
  simplifyLine,
  speedLimitCellBbox,
  speedLimitCellOf,
  type LeadingLine,
  type LightSector,
  type LngLat,
  type PilotFeature,
  type ReferenceRouteFeature,
  type SeaMark,
  type SeaNotice,
  type SeaSpeedLimitArea,
} from '@atlas/core';

import { assertOk } from '../upstream.js';

/**
 * Reads the Norwegian sea registers whole. Every loader throws when the answer
 * is implausibly small: an empty reply from a service being republished must
 * never replace a good copy, because on this map blank reads as clear water.
 */

/** A plain client name: these registers ask for none, and a request says nothing about who runs this. */
export const SEA_USER_AGENT = 'map-server/1.0';

export interface SourceContext {
  fetchImpl: typeof fetch;
  now: () => number;
  /** Pause between the pages of one register. */
  pageGapMs: number;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function getText({ fetchImpl }: SourceContext, url: string, label: string): Promise<string> {
  const res = assertOk(
    await fetchImpl(url, {
      headers: { 'User-Agent': SEA_USER_AGENT },
      signal: AbortSignal.timeout(90_000),
    }),
    label,
  );
  return res.text();
}

type Feature = {
  properties?: Record<string, unknown>;
  geometry?: { coordinates?: unknown } | null;
};

async function getFeatures(ctx: SourceContext, url: string, label: string): Promise<Feature[]> {
  const body = JSON.parse(await getText(ctx, url, label)) as { features?: unknown };
  // ArcGIS reports its errors with HTTP 200.
  if (!Array.isArray(body.features)) throw new Error(`${label}: no features in the answer`);
  return body.features as Feature[];
}

const atLeast = <T>(rows: T[], floor: number, label: string): T[] => {
  if (rows.length < floor) throw new Error(`${label}: only ${rows.length} rows`);
  return rows;
};

// --- Notices -------------------------------------------------------------

const EFS = 'https://efs.api.kartverket.no/ogc/v1/collections';
const NAVCO = 'https://kyvreports.kystverket.no/NavcoReport/navigasjonsvarsler.aspx';
/** A plotter's chart may be this old; older corrections are in every chart sold since. */
const CORRECTIONS_BACK_MS = 2 * 365 * 24 * 60 * 60_000;
const EFS_COLLECTIONS = [
  // Floors well under the counts of 2026-12-23 (163, 64, 3, 2); the last two can be empty.
  ['temporary_notices', 40],
  ['preliminary_notices', 10],
  ['gunnery_exercises', 0],
  ['warnings', 0],
] as const;

async function efsCollection(ctx: SourceContext, collection: string): Promise<Feature[]> {
  const out: Feature[] = [];
  for (;;) {
    const page = await getFeatures(
      ctx,
      `${EFS}/${collection}/items?f=json&limit=1000&offset=${out.length}`,
      'Efs',
    );
    out.push(...page);
    if (page.length < 1000) return out;
    await wait(ctx.pageGapMs);
  }
}

const toNotices = (collection: string, features: Feature[]): SeaNotice[] =>
  features.flatMap((f) => efsNotice(collection, f) ?? []);

export async function loadEfsNotices(ctx: SourceContext): Promise<SeaNotice[]> {
  const out: SeaNotice[] = [];
  for (const [collection, floor] of EFS_COLLECTIONS) {
    const features = await efsCollection(ctx, collection);
    out.push(...atLeast(toNotices(collection, features), floor, `Efs ${collection}`));
    await wait(ctx.pageGapMs);
  }
  return out;
}

export async function loadEfsCorrections(ctx: SourceContext): Promise<SeaNotice[]> {
  const since = ctx.now() - CORRECTIONS_BACK_MS;
  const all = toNotices('chart_corrections', await efsCollection(ctx, 'chart_corrections'));
  return atLeast(all, 200, 'Efs chart_corrections').filter((n) => n.publishedAt >= since);
}

export interface NavcoData {
  notices: SeaNotice[];
  /** Warnings in force that state no position: they exist, but cannot be drawn. */
  unplaced: string[];
}

export async function loadNavco(ctx: SourceContext): Promise<NavcoData> {
  const html = await getText(ctx, NAVCO, 'Navco');
  const { notices, rows, unplaced } = navcoNotices(html);
  // The page is a report, not an API: no rows at all means it has changed.
  if (rows === 0) throw new Error('Navco: no warnings found on the page');
  return { notices, unplaced };
}

// --- Lights and marks ----------------------------------------------------

const MARKS =
  'https://maps.kystverket.cloudgis.no/enterprise/rest/services/PROD/nfs_sistop_ekstern_prod/MapServer';
const PAGE = 2000;

async function marksLayer(ctx: SourceContext, layer: number, geometry = true): Promise<Feature[]> {
  const out: Feature[] = [];
  for (;;) {
    const page = await getFeatures(
      ctx,
      `${MARKS}/${layer}/query?where=1%3D1&outFields=*&outSR=4326&geometryPrecision=6&f=geojson` +
        `&orderByFields=objectid&returnGeometry=${geometry}` +
        `&resultOffset=${out.length}&resultRecordCount=${PAGE}`,
      'Kystverket marks',
    );
    out.push(...page);
    if (page.length < PAGE) return out;
    await wait(ctx.pageGapMs);
  }
}

export interface MarksData {
  marks: SeaMark[];
  lines: LeadingLine[];
}

export async function loadMarks(ctx: SourceContext): Promise<MarksData> {
  const point = (f: Feature) => {
    const c = f.geometry?.coordinates;
    return Array.isArray(c) && typeof c[0] === 'number' && typeof c[1] === 'number'
      ? { lng: c[0], lat: c[1] }
      : null;
  };
  // Floors at roughly two thirds of the counts of 2026-12-23.
  const lights = atLeast(await marksLayer(ctx, 3), 5000, 'Kystverket lights');
  const sectorRows = atLeast(await marksLayer(ctx, 7, false), 9000, 'Kystverket light sectors');
  const poles = atLeast(await marksLayer(ctx, 9), 9000, 'Kystverket fixed marks');
  const buoys = atLeast(await marksLayer(ctx, 10), 1200, 'Kystverket buoys');
  const litLines = await marksLayer(ctx, 12);
  const markLines = await marksLayer(ctx, 13);

  const sectors = new Map<string, LightSector[]>();
  for (const row of sectorRows) {
    const s = lightSector(row.properties ?? {});
    if (!s) continue;
    const { light, ...sector } = s;
    sectors.set(light, [...(sectors.get(light) ?? []), sector]);
  }
  const line = (f: Feature): LngLat[] => {
    const c = f.geometry?.coordinates;
    if (!Array.isArray(c)) return [];
    return (Array.isArray((c[0] as unknown[] | undefined)?.[0]) ? c[0] : c) as LngLat[];
  };
  const place = (rows: Feature[], make: (p: Record<string, unknown>, at: { lat: number; lng: number }) => SeaMark) =>
    rows.flatMap((f) => {
      const at = point(f);
      return at && f.properties ? [make(f.properties, at)] : [];
    }); // prettier-ignore
  return {
    marks: mergeMarks(
      place(lights, (p, at) => seaLight(p, at, sectors.get(String(p['globalid'])) ?? [])),
      [...place(buoys, seaBuoy), ...place(poles, seaPole)],
    ),
    lines: [
      ...litLines.flatMap((f) => leadingLine(f.properties ?? {}, line(f), true) ?? []),
      ...markLines.flatMap((f) => leadingLine(f.properties ?? {}, line(f), false) ?? []),
    ],
  };
}

// --- Speed limits --------------------------------------------------------

const LIMITS =
  'https://services.kystverket.no/wfs.ashx?service=WFS&request=GetFeature&version=2.0.0' +
  '&typeNames=layer_754&srsName=EPSG:4326';
/** One area alone is 338 000 points; ten a page keeps an answer near 4 MB. */
const LIMITS_PAGE = 10;
/** The register's outlines follow the shore to the decimetre; this follows it to a boat's length. */
const LIMITS_TOLERANCE_M = 4;

export interface SpeedLimitsData {
  areas: number;
  /** By "x/y" of the cell. */
  cells: Record<string, SeaSpeedLimitArea[]>;
}

export async function loadSpeedLimits(ctx: SourceContext): Promise<SpeedLimitsData> {
  const cells: Record<string, SeaSpeedLimitArea[]> = {};
  let areas = 0;
  for (let start = 0; ; start += LIMITS_PAGE) {
    const gml = await getText(
      ctx,
      `${LIMITS}&count=${LIMITS_PAGE}&STARTINDEX=${start}`,
      'Speed limits',
    );
    const members = gml.split('<wfs:member>').slice(1);
    for (const member of members) {
      const area = parseSpeedLimit(member);
      if (!area) continue;
      areas++;
      for (const [cell, clipped] of cutIntoCells(area)) (cells[cell] ??= []).push(clipped);
      // Simplifying an archipelago takes a while; the server has other callers.
      await wait(0);
    }
    if (members.length < LIMITS_PAGE) break;
    await wait(ctx.pageGapMs);
  }
  // 204 on 2026-12-23.
  if (areas < 150) throw new Error(`Speed limits: only ${areas} areas`);
  return { areas, cells };
}

/** An area as the register draws it, before it is cut into cells. */
type WholeArea = Omit<SeaSpeedLimitArea, 'polygons'> & { polygons: LngLat[][][] };

export function parseSpeedLimit(member: string): WholeArea | null {
  const id = /<ms:layer_754 gml:id="([^"]+)"/.exec(member)?.[1];
  if (!id) return null;
  const field = (name: string) => {
    const raw = new RegExp(`<ms:${name}>([^<]*)</ms:${name}>`).exec(member)?.[1] ?? '';
    return decodeEntities(raw).replace(/\s+/g, ' ').trim();
  };
  const polygons = member
    .split('<gml:Polygon ')
    .slice(1)
    .map((polygon) =>
      [...polygon.matchAll(/<gml:posList[^>]*>([^<]*)</g)].flatMap((m) => {
        const n = m[1]!.trim().split(/\s+/).map(Number);
        const ring = [];
        for (let i = 0; i + 1 < n.length; i += 2) ring.push({ lat: n[i]!, lng: n[i + 1]! });
        const thin = simplifyRing(ring);
        return thin.length >= 4 ? [thin] : [];
      }),
    )
    .filter((rings) => rings.length > 0);
  if (polygons.length === 0) return null;
  const knots = Number(field('hastighet').replace(',', '.'));
  const url = field('forskriftlenke');
  const setBy = field('fastsattav');
  const place = field('gjelderfor');
  return {
    id,
    knots: Number.isFinite(knots) && knots > 0 ? knots : null,
    from: field('periodegyldigfra'),
    to: field('periodegyldigtil'),
    regulation: field('forskriftnavn'),
    ...(/^https?:\/\//.test(url) ? { url } : {}),
    ...(setBy ? { setBy } : {}),
    ...(place ? { place } : {}),
    ...(/^ja/i.test(field('annen_regulering')) ? { otherRules: true } : {}),
    polygons,
  };
}

function simplifyRing(ring: { lat: number; lng: number }[]): LngLat[] {
  if (ring.length < 4) return [];
  // The two halves apart: a closed ring's ends coincide, which leaves the
  // algorithm no base line to measure from.
  const middle = Math.floor(ring.length / 2);
  const thin = [
    ...simplifyLine(ring.slice(0, middle + 1), LIMITS_TOLERANCE_M),
    ...simplifyLine(ring.slice(middle), LIMITS_TOLERANCE_M).slice(1),
  ];
  const r5 = (v: number) => Math.round(v * 1e5) / 1e5;
  return thin.map((p): LngLat => [r5(p.lng), r5(p.lat)]);
}

export function cutIntoCells(area: WholeArea): [string, SeaSpeedLimitArea][] {
  const out: [string, SeaSpeedLimitArea][] = [];
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of area.polygons.flatMap((rings) => rings[0]!)) {
    w = Math.min(w, lng);
    e = Math.max(e, lng);
    s = Math.min(s, lat);
    n = Math.max(n, lat);
  }
  const from = speedLimitCellOf({ lat: n, lng: w });
  const to = speedLimitCellOf({ lat: s, lng: e });
  for (let x = from.x; x <= to.x; x++) {
    for (let y = from.y; y <= to.y; y++) {
      const box = speedLimitCellBbox({ x, y });
      const polygons = area.polygons
        .map((rings) => rings.map((ring) => clipRing(ring, box)))
        // Without its outer ring in this cell a polygon is not here at all.
        .filter((rings) => rings[0]!.length > 0)
        .map((rings) => rings.filter((ring) => ring.length > 0).map(encodeSpeedLimitRing));
      if (polygons.length > 0) out.push([`${x}/${y}`, { ...area, polygons }]);
    }
  }
  return out;
}

// --- Den norske los ------------------------------------------------------

const LOS = 'https://dnl.kartverket.no/api/ogc/v1/collections/dennorskelos';

export interface PilotData {
  water: PilotFeature[];
  harbours: PilotFeature[];
}

export async function loadPilotGuide(ctx: SourceContext): Promise<PilotData> {
  const read = async (collection: string, floor: number) => {
    const rows: Feature[] = [];
    for (;;) {
      const page = await getFeatures(
        ctx,
        `${LOS}/${collection}/items?f=json&limit=1000&offset=${rows.length}`,
        'Den norske los',
      );
      rows.push(...page);
      if (page.length < 1000) break;
      await wait(ctx.pageGapMs);
    }
    const entries = rows.flatMap((f) => pilotEntry(collection, f) ?? []).map(pilotFeature);
    return atLeast(entries, floor, `Den norske los ${collection}`);
  };
  // 886 and 481 on 2026-12-23.
  return { water: await read('sailingdirections', 500), harbours: await read('place', 250) };
}

// --- Reference routes ----------------------------------------------------

const ROUTES = 'https://kystverket.avadaptive.no/api/kyv/routeinfo/v1/rtz/routes';

export async function loadReferenceRoutes(ctx: SourceContext): Promise<ReferenceRouteFeature[]> {
  const list = JSON.parse(await getText(ctx, `${ROUTES}/list`, 'Reference routes')) as unknown;
  const names = new Map<string, string>();
  for (const row of Array.isArray(list) ? (list as Record<string, unknown>[]) : []) {
    if (typeof row['routenumber'] === 'string' && typeof row['fullname'] === 'string') {
      names.set(row['routenumber'], row['fullname']);
    }
  }
  const routes = JSON.parse(await getText(ctx, ROUTES, 'Reference routes')) as unknown;
  const now = ctx.now();
  const features = (Array.isArray(routes) ? routes : []).flatMap(
    (raw) => referenceRoute(raw, names, now) ?? [],
  );
  // 697 on 2026-12-23.
  return atLeast(features, 300, 'Reference routes');
}
