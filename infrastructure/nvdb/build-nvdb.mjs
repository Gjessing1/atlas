#!/usr/bin/env node
// Build the offline NVDB dataset: speed limits, dedicated turn
// lanes and ATK cameras.
//
//   node build-nvdb.mjs [out.sqlite] [minLng,minLat,maxLng,maxLat]
//   node build-nvdb.mjs /mnt/data/atlas/nvdb/nvdb.sqlite.next       # all Norway
//   node build-nvdb.mjs ./nvdb-oslo.sqlite 10.4,59.7,11.0,60.1     # one bbox
//
// The output path is required and a full build refuses an existing file: the
// import starts by dropping its tables, and the live dataset is read in place.
// Publish a finished candidate with refresh-nvdb.sh's atomic rename.
//
// Imports Vegvesen NVDB object types 105 (Fartsgrense — the authoritative
// Norwegian posted speed limits), 616 (Feltstrekning — dedicated V/H turn
// lanes), 162 (Punkt-ATK speed cameras) and 823 (Streknings-ATK average-speed
// sections) into a SQLite the backend and Android packs read via NvdbStore /
// @atlas/routing. This is the offline
// artefact the Norway-only rule demands: NVDB is an online service, but limits and
// camera sites are static (sites move on the order of years), so they are
// baked into a shipped file rather than fetched live.
//
// No account, API key or registration: Vegvesen's open-data terms exempt road
// data, and the API answers with just an X-Client header (verified 2026-07-20).
// Meant to run occasionally (like the Planetiler basemap build), not per request.
//
// Direction resolution (validated 2026-07-23 against 25 cameras whose names
// state the controlled direction — "… mot Førde" — geocoded and compared;
// 24 agree, the 25th is a geocoding artefact): geometry follows the
// stedfesting, whose `retning` MED/MOT relates it to the metering direction,
// and Kontrollretning ("Med/Mot metreringsretning") relates the *controlled*
// travel direction to the same metering. So travel follows the geometry order
// iff the two agree:  flip = (retning === 'MOT') !== (kontrollretning is Mot).
// Point cameras get a compass bearing from the road-link geometry at their
// stedfesting position (vegnett API); section geometry is stored pre-flipped
// into travel order so the conflation only checks traversal order.
//
// Output schema (mirror of backend/src/nvdb-db.ts):
//   speed_segment(id INTEGER PK, limit_kph INTEGER, direction INTEGER, geom TEXT)
//                                                               geom="[[lat,lng],…]"
//   speed_rtree(id, min_lng, max_lng, min_lat, max_lat)         bbox index
//   variable_speed_segment(id, limit_kph, kind, direction, date_from, date_to,
//                          time_from, time_to, weekdays, note, geom)
//   variable_speed_rtree(id, min_lng, max_lng, min_lat, max_lat)
//
// `direction` is the travel a limit binds relative to its stored geometry: 1
// along it, -1 against it, 0 both. Divided roads are recorded on one shared
// axis with a limit per direction, so the two rows are otherwise identical.
// Rule, validated 2026-11-23 against 161 physically one-way carriageways and 29
// limit rows on them, all correct: odd lane numbers travel with the road link,
// and the row's geometry follows the link when its `retning` is MED.
//   lane_segment(id INTEGER PK, field_codes TEXT, geom TEXT)     field_codes="1#1V1#2"
//   lane_rtree(id, min_lng, max_lng, min_lat, max_lat)          bbox index
//   camera_point(id, name, bearing_deg, lat, lng)               + camera_point_rtree
//   camera_section(id, name, geom)  geom in travel order        + camera_section_rtree
//   toll_station(id = NVDB id, lat, lng, data)  data = JSON TollStation (@atlas/routing)
//                                                               + toll_station_rtree

import { existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';

const API_BASE = 'https://nvdbapiles.atlas.vegvesen.no';
const X_CLIENT = process.env.NVDB_CLIENT ?? 'atlas-offline-pipeline';
const PAGE = 1000; // API max page size.
// egenskap 2021 = the posted limit; 5127 = valid-from date (unused, but the
// object always carries the limit under 2021). 13170 `Merknad` is deliberately
// ignored and its rows kept: it only says why the limit exists (privately
// signed, private road inside a signed zone, private access) — 282 objects,
// all on private/municipal roads, whose 2021 value is the sign the driver
// passes. Checked 2026-11-24 against OSM: dropping them would blank 234
// limits and restore a wrong OSM value (60/80 inside a 30 zone) on 12.
const EGENSKAP_FARTSGRENSE = 2021;
// Feltstrekning (616): the field overview aligned with veglenke geometry, not
// metering direction. V/H suffixes are the standard's explicit left/right
// turn-lane designations. `Antall svingefelt` lets the API avoid returning the
// overwhelmingly larger set of ordinary cross-sections we cannot enrich.
const EGENSKAP_FELTOVERSIKT_VEGLENKE = 5528;
const EGENSKAP_ANTALL_SVINGEFELT = 12632;
// Punkt-ATK (162): 9522 = name, 9527 = Kontrollretning (NVDB spells the
// display name "Kontollretning"; match by id, not name).
const EGENSKAP_ATK_NAVN = 9522;
const EGENSKAP_ATK_RETNING = 9527;
// Streknings-ATK (823): 9520 = name, 9519 = Kontrollretning.
const EGENSKAP_SATK_NAVN = 9520;
const EGENSKAP_SATK_RETNING = 9519;
// Bomstasjon (45): rates, rush windows, the hour rule and the charged direction.
// Checked 2026-11-29: 460 objects, 435 AutoPASS (425 with a small-car rate,
// only 5 with an EV rate), 7 ferry collection points (skipped — a ferry fare is
// not a road toll) and 18 on private roads. `Status` is blank on all but 7, so
// only an explicit "Innkreving avsluttet" drops a station.
const EGENSKAP_BOM = {
  type: 9390,
  name: 1078,
  scheme: 10714,
  status: 13465,
  direction: 9414,
  small: 1820,
  smallEv: 13463,
  large: 1819,
  rushSmall: 9410,
  rushLarge: 9411,
  rushSmallEv: 13464,
  morningFrom: 9407,
  morningTo: 9408,
  eveningFrom: 9405,
  eveningTo: 9406,
  hourRule: 9412,
  hourRuleMinutes: 10952,
  group: 10951,
};

// Fartsgrense, variabel (721): the limit and the window it applies in.
const EGENSKAP_VARIABEL = {
  limit: 7023,
  type: 7016,
  dateFrom: 7019,
  dateTo: 7022,
  timeFrom: 7017,
  timeTo: 7018,
  weekdays: 9401,
  note: 8829,
};
const VARIABEL_KIND = {
  Skole: 'school',
  Miljøfartsgrense: 'environment',
  Sommerfartsgrense: 'summer',
  Vinterfartsgrense: 'winter',
};

// Default extent: mainland Norway plus a wide margin. Svalbard is out of
// scope (no NVDB road network there worth shipping).
//
// The margin is wider than the coastline needs on purpose: NVDB applies a
// srid=4326 `kartutsnitt` as a rectangle in its own UTM33 grid, built from the
// two corners, and grid convergence lifts the south-west corner's northing
// above the coast. With the old 4.0,57.9 corner every object south of central
// Kristiansand, Mandal and Lindesnes was silently outside (found 2026-11-29: 0
// speed limits there, 13 of 467 cameras and 20 of 460 toll stations missing).
// 2.0,57.0 returns all of them.
const NORWAY_BBOX = '2.0,57.0,33.0,71.5';

// --cameras-only: import just the ATK cameras into an existing DB, leaving the
// (expensive) speed_segment table untouched. Used to resume after the camera
// stage dies without re-fetching the whole national speed dataset.
const camerasOnly = process.argv.includes('--cameras-only');
// --tolls-only: (re)import just the toll stations into an existing DB — a
// copy of the installed file, validated and renamed into place like any build.
// 460 stations take about a minute, against ~40 for the whole dataset.
const tollsOnly = process.argv.includes('--tolls-only');
const positional = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const outPath = positional[0];
const bbox = positional[1] ?? NORWAY_BBOX;

/**
 * Parse a WKT LINESTRING (with or without a Z ordinate) into `[[lat, lng], …]`.
 * NVDB returns srid=4326 geometry as `lat lng z` triples.
 */
export function parseLineString(wkt) {
  const m = /^LINESTRING\s*(?:Z\s*)?\(([^)]*)\)/i.exec(wkt ?? '');
  if (!m) return null;
  const points = [];
  for (const pair of m[1].split(',')) {
    const nums = pair.trim().split(/\s+/).map(Number);
    if (nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1])) {
      // Round to ~0.1 m so the JSON geometry stays compact.
      points.push([Math.round(nums[0] * 1e6) / 1e6, Math.round(nums[1] * 1e6) / 1e6]);
    }
  }
  return points.length >= 2 ? points : null;
}

/**
 * Parse a WKT MULTILINESTRING into one stitched `[[lat, lng], …]` — the parts
 * arrive contiguous for a section spanning several road links. Returns null
 * when a junction gap says they are not actually one line.
 */
export function parseMultiLineString(wkt) {
  const m = /^MULTILINESTRING\s*(?:Z\s*)?\((.*)\)\s*$/i.exec(wkt ?? '');
  if (!m) return null;
  const out = [];
  for (const part of m[1].split(/\)\s*,\s*\(/)) {
    const points = parseLineString(`LINESTRING(${part.replace(/[()]/g, '')})`);
    if (!points) return null;
    if (out.length > 0) {
      const [aLat, aLng] = out[out.length - 1];
      const [bLat, bLng] = points[0];
      const gapM = Math.hypot(
        (bLat - aLat) * 111_320,
        (bLng - aLng) * 111_320 * Math.cos((aLat * Math.PI) / 180),
      );
      if (gapM > 100) return null;
    }
    out.push(...points);
  }
  return out.length >= 2 ? out : null;
}

/**
 * Every line of a LINESTRING or MULTILINESTRING, kept apart. A speed limit may
 * cover disconnected pieces of road, and joining them would invent a straight
 * line across whatever lies between, so each piece becomes its own row.
 */
export function parseLineParts(wkt) {
  const single = parseLineString(wkt);
  if (single) return [single];
  const m = /^MULTILINESTRING\s*(?:Z\s*)?\((.*)\)\s*$/i.exec(wkt ?? '');
  if (!m) return [];
  return m[1]
    .split(/\)\s*,\s*\(/)
    .map((part) => parseLineString(`LINESTRING(${part.replace(/[()]/g, '')})`))
    .filter(Boolean);
}

/**
 * The travel a located object binds relative to its geometry: 1 along, -1
 * against, 0 both or unknown (see the header for the rule). Anything the rule
 * cannot read stays 0, which keeps the old behaviour for that row rather than
 * hiding its limit from one direction.
 */
export function travelDirection(stedfestinger) {
  const directions = new Set();
  for (const sted of stedfestinger ?? []) {
    const lanes = (sted['kjørefelt'] ?? []).map((lane) => Number.parseInt(lane, 10));
    if (lanes.length === 0 || lanes.some((lane) => !Number.isFinite(lane))) return 0;
    const allOdd = lanes.every((lane) => lane % 2 === 1);
    const allEven = lanes.every((lane) => lane % 2 === 0);
    if ((!allOdd && !allEven) || (sted.retning !== 'MED' && sted.retning !== 'MOT')) return 0;
    directions.add(allOdd === (sted.retning === 'MED') ? 1 : -1);
  }
  return directions.size === 1 ? [...directions][0] : 0;
}

/** Parse a WKT POINT (with or without Z) into `[lat, lng]`. */
function parsePoint(wkt) {
  const m = /^POINT\s*(?:Z\s*)?\(([^)]*)\)/i.exec(wkt ?? '');
  if (!m) return null;
  const nums = m[1].trim().split(/\s+/).map(Number);
  return nums.length >= 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1])
    ? [nums[0], nums[1]]
    : null;
}

/** GET a JSON NVDB resource, retrying transient failures. */
async function fetchJson(url) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await fetch(url, {
        headers: { 'X-Client': X_CLIENT, Accept: 'application/json' },
      });
    } catch (err) {
      if (attempt >= 5) throw err;
      await new Promise((r) => setTimeout(r, 1000 * attempt));
      continue;
    }
    if (res.ok) return res.json();
    // 429/5xx are transient; back off and retry. A 4xx (bad bbox) is fatal.
    if (res.status < 500 && res.status !== 429) {
      throw new Error(`NVDB ${res.status}: ${(await res.text()).slice(0, 200)}`);
    }
    if (attempt >= 5) throw new Error(`NVDB ${res.status} after ${attempt} attempts`);
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
}

/** One page of vegobjekter of `type`; returns `{ objects, next }`. */
async function fetchPage(type, start, extraParams = {}) {
  const params = new URLSearchParams({
    inkluder: 'egenskaper,lokasjon',
    srid: '4326',
    antall: String(PAGE),
    kartutsnitt: bbox,
    ...extraParams,
  });
  if (start) params.set('start', start);
  const json = await fetchJson(`${API_BASE}/vegobjekter/api/v4/vegobjekter/${type}?${params}`);
  const next = json.metadata?.neste?.start ?? null;
  const objects = json.objekter ?? [];
  // The v4 API repeats the same `neste` cursor on the final (empty) page
  // forever, so "there is a cursor" is NOT "there is more" — an empty page or
  // a cursor that did not advance is the end (measured 2026-07-23).
  return { objects, next: objects.length === 0 || next === start ? null : next };
}

/** Every vegobjekt of `type` in the build extent. */
async function fetchAll(type, extraParams = {}) {
  const all = [];
  let start = null;
  do {
    const { objects, next } = await fetchPage(type, start, extraParams);
    all.push(...objects);
    start = next;
  } while (start);
  return all;
}

const egenskap = (obj, id) => obj.egenskaper?.find((e) => e.id === id)?.verdi;
const isMotMetrering = (verdi) => typeof verdi === 'string' && /^mot/i.test(verdi);

/** Initial bearing (deg from north) from `[lat,lng]` `a` to `b`. */
function bearingDeg(a, b) {
  const x = (b[1] - a[1]) * Math.cos((a[0] * Math.PI) / 180);
  const y = b[0] - a[0];
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}

const distM = (a, b) =>
  Math.hypot((b[0] - a[0]) * 111_320, (b[1] - a[1]) * 111_320 * Math.cos((a[0] * Math.PI) / 180));

/** Geometry of one veglenkesekvens, cached (cameras on the same road share it). */
const linkCache = new Map();
async function fetchLink(veglenkesekvensid) {
  if (linkCache.has(veglenkesekvensid)) return linkCache.get(veglenkesekvensid);
  const json = await fetchJson(
    `${API_BASE}/vegnett/api/v4/veglenkesekvenser/${veglenkesekvensid}?srid=4326`,
  );
  linkCache.set(veglenkesekvensid, json);
  return json;
}

/**
 * The road's bearing (geometry order) at `relativPosisjon` of a
 * veglenkesekvens, from the active veglenke portion covering that position.
 */
async function linkBearingAt(veglenkesekvensid, relativPosisjon) {
  const json = await fetchLink(veglenkesekvensid);
  const link = (json.veglenker ?? []).find(
    (l) =>
      !('sluttdato' in l) &&
      l.startposisjon <= relativPosisjon &&
      relativPosisjon <= l.sluttposisjon,
  );
  const points = parseLineString(link?.geometri?.wkt);
  if (!points) return null;
  const lens = points.slice(1).map((p, i) => distM(points[i], p));
  const total = lens.reduce((a, b) => a + b, 0);
  if (total <= 0) return null;
  const frac =
    (relativPosisjon - link.startposisjon) / (link.sluttposisjon - link.startposisjon || 1);
  const target = total * Math.min(1, Math.max(0, frac));
  let acc = 0;
  let i = 0;
  for (; i < lens.length - 1 && acc + lens[i] < target; i++) acc += lens[i];
  return bearingDeg(points[i], points[i + 1]);
}

const TOLL_SCHEMA = `
    DROP TABLE IF EXISTS toll_station;
    DROP TABLE IF EXISTS toll_station_rtree;
    CREATE TABLE toll_station (id INTEGER PRIMARY KEY, lat REAL NOT NULL, lng REAL NOT NULL, data TEXT NOT NULL);
    CREATE VIRTUAL TABLE toll_station_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);`;

// In cameras-only mode the speed tables are left as-is; only the camera tables
// are dropped and recreated, so the run is idempotent without touching the
// completed speed dataset. Tolls-only touches the toll tables alone.
function openDb(file, { camerasOnly = false, tollsOnly = false } = {}) {
  mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  const db = new DatabaseSync(file);
  if (tollsOnly) {
    db.exec(TOLL_SCHEMA);
    return db;
  }
  if (!camerasOnly) db.exec(TOLL_SCHEMA);
  db.exec(`
    ${
      camerasOnly
        ? ''
        : `DROP TABLE IF EXISTS speed_segment; DROP TABLE IF EXISTS speed_rtree;
    DROP TABLE IF EXISTS variable_speed_segment; DROP TABLE IF EXISTS variable_speed_rtree;
    DROP TABLE IF EXISTS lane_segment; DROP TABLE IF EXISTS lane_rtree;`
    }
    DROP TABLE IF EXISTS camera_point;
    DROP TABLE IF EXISTS camera_point_rtree;
    DROP TABLE IF EXISTS camera_section;
    DROP TABLE IF EXISTS camera_section_rtree;
    ${
      camerasOnly
        ? ''
        : `CREATE TABLE speed_segment (id INTEGER PRIMARY KEY, limit_kph INTEGER NOT NULL, direction INTEGER NOT NULL DEFAULT 0, geom TEXT NOT NULL);
    CREATE VIRTUAL TABLE speed_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);
    CREATE TABLE variable_speed_segment (id INTEGER PRIMARY KEY, limit_kph INTEGER NOT NULL, kind TEXT NOT NULL, direction INTEGER NOT NULL DEFAULT 0, date_from TEXT, date_to TEXT, time_from TEXT, time_to TEXT, weekdays TEXT, note TEXT, geom TEXT NOT NULL);
    CREATE VIRTUAL TABLE variable_speed_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);
    CREATE TABLE lane_segment (id INTEGER PRIMARY KEY, field_codes TEXT NOT NULL, geom TEXT NOT NULL);
    CREATE VIRTUAL TABLE lane_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);`
    }
    CREATE TABLE camera_point (id INTEGER PRIMARY KEY, name TEXT, bearing_deg REAL, lat REAL NOT NULL, lng REAL NOT NULL);
    CREATE VIRTUAL TABLE camera_point_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);
    CREATE TABLE camera_section (id INTEGER PRIMARY KEY, name TEXT, geom TEXT NOT NULL);
    CREATE VIRTUAL TABLE camera_section_rtree USING rtree(id, min_lng, max_lng, min_lat, max_lat);
  `);
  return db;
}

const boundsOf = (points) => {
  let minLat = Infinity,
    maxLat = -Infinity,
    minLng = Infinity,
    maxLng = -Infinity;
  for (const [lat, lng] of points) {
    if (lat < minLat) minLat = lat;
    if (lat > maxLat) maxLat = lat;
    if (lng < minLng) minLng = lng;
    if (lng > maxLng) maxLng = lng;
  }
  return { minLat, maxLat, minLng, maxLng };
};

async function importSpeedLimits(db) {
  console.log('==> Fartsgrense (105)');
  const insSeg = db.prepare(
    'INSERT INTO speed_segment (id, limit_kph, direction, geom) VALUES (?, ?, ?, ?)',
  );
  const insBox = db.prepare(
    'INSERT INTO speed_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)',
  );

  let id = 0;
  let seen = 0;
  let skipped = 0;
  let directional = 0;
  let start = null;
  let page = 0;
  do {
    const { objects, next } = await fetchPage(105, start, { segmentering: 'true' });
    db.exec('BEGIN');
    for (const obj of objects) {
      seen++;
      const limit = egenskap(obj, EGENSKAP_FARTSGRENSE);
      const parts = parseLineParts(obj.lokasjon?.geometri?.wkt);
      if (typeof limit !== 'number' || limit <= 0 || parts.length === 0) {
        skipped++;
        continue;
      }
      const direction = travelDirection(obj.lokasjon?.stedfestinger);
      if (direction !== 0) directional++;
      for (const points of parts) {
        const b = boundsOf(points);
        id++;
        insSeg.run(id, limit, direction, JSON.stringify(points));
        insBox.run(id, b.minLng, b.maxLng, b.minLat, b.maxLat);
      }
    }
    db.exec('COMMIT');
    start = next;
    if (++page % 20 === 0 || !start) {
      console.log(`    page ${page}: ${seen} objects seen, ${id} stored, ${skipped} skipped`);
    }
  } while (start);
  console.log(
    `    done: ${id} speed segments from ${seen} objects ` +
      `(${directional} one-directional, ${skipped} without limit/geometry skipped)`,
  );
}

async function importVariableLimits(db) {
  console.log('==> Fartsgrense, variabel (721)');
  const objects = await fetchAll(721, { segmentering: 'true' });
  const ins = db.prepare(
    `INSERT INTO variable_speed_segment
       (id, limit_kph, kind, direction, date_from, date_to, time_from, time_to, weekdays, note, geom)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insBox = db.prepare(
    'INSERT INTO variable_speed_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)',
  );
  const text = (obj, field) => {
    const value = egenskap(obj, EGENSKAP_VARIABEL[field]);
    return typeof value === 'string' && value.length > 0 ? value : null;
  };
  let id = 0;
  let skipped = 0;
  db.exec('BEGIN');
  for (const obj of objects) {
    const limit = egenskap(obj, EGENSKAP_VARIABEL.limit);
    const kind = VARIABEL_KIND[text(obj, 'type')];
    const parts = parseLineParts(obj.lokasjon?.geometri?.wkt);
    if (typeof limit !== 'number' || limit <= 0 || !kind || parts.length === 0) {
      skipped++;
      continue;
    }
    const direction = travelDirection(obj.lokasjon?.stedfestinger);
    for (const points of parts) {
      const b = boundsOf(points);
      id++;
      ins.run(
        id,
        limit,
        kind,
        direction,
        text(obj, 'dateFrom'),
        text(obj, 'dateTo'),
        text(obj, 'timeFrom'),
        text(obj, 'timeTo'),
        text(obj, 'weekdays'),
        text(obj, 'note')?.slice(0, 300) ?? null,
        JSON.stringify(points),
      );
      insBox.run(id, b.minLng, b.maxLng, b.minLat, b.maxLat);
    }
  }
  db.exec('COMMIT');
  console.log(`    done: ${id} variable-limit stretches (${skipped} objects skipped)`);
}

async function importLaneSegments(db) {
  console.log('==> Feltstrekning with dedicated turn lanes (616)');
  const insSeg = db.prepare('INSERT INTO lane_segment (id, field_codes, geom) VALUES (?, ?, ?)');
  const insBox = db.prepare(
    'INSERT INTO lane_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)',
  );
  let id = 0;
  let seen = 0;
  let skipped = 0;
  let start = null;
  let page = 0;
  do {
    const { objects, next } = await fetchPage(616, start, {
      segmentering: 'true',
      egenskap: `egenskap(${EGENSKAP_ANTALL_SVINGEFELT})>0`,
    });
    db.exec('BEGIN');
    for (const obj of objects) {
      seen++;
      const fieldCodes = egenskap(obj, EGENSKAP_FELTOVERSIKT_VEGLENKE);
      const points =
        parseLineString(obj.lokasjon?.geometri?.wkt) ??
        parseMultiLineString(obj.lokasjon?.geometri?.wkt);
      // The field overview is a standards-coded string such as 1#1V1#2.
      // Recheck V/H instead of trusting only the derived count field: a future
      // catalog inconsistency costs one row, never an invented arrow.
      if (
        typeof fieldCodes !== 'string' ||
        !/(?:^|#)\d+[VH]\d+(?:#|$)/i.test(fieldCodes) ||
        !points
      ) {
        skipped++;
        continue;
      }
      const b = boundsOf(points);
      id++;
      insSeg.run(id, fieldCodes, JSON.stringify(points));
      insBox.run(id, b.minLng, b.maxLng, b.minLat, b.maxLat);
    }
    db.exec('COMMIT');
    start = next;
    if (++page % 20 === 0 || !start) {
      console.log(`    page ${page}: ${seen} objects seen, ${id} stored, ${skipped} skipped`);
    }
  } while (start);
  console.log(`    done: ${id} dedicated-lane segments (${skipped} incomplete rows skipped)`);
}

async function importPointCameras(db) {
  console.log('==> Punkt-ATK (162)');
  const objects = await fetchAll(162);
  const ins = db.prepare(
    'INSERT INTO camera_point (id, name, bearing_deg, lat, lng) VALUES (?, ?, ?, ?, ?)',
  );
  const insBox = db.prepare(
    'INSERT INTO camera_point_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)',
  );
  let id = 0;
  let skipped = 0;
  let noBearing = 0;
  for (const obj of objects) {
    const point = parsePoint(obj.lokasjon?.geometri?.wkt);
    if (!point) {
      skipped++;
      continue;
    }
    const name = egenskap(obj, EGENSKAP_ATK_NAVN);
    const kontroll = egenskap(obj, EGENSKAP_ATK_RETNING);
    const sted = obj.lokasjon?.stedfestinger?.[0];
    // Controlled travel bearing from the road link's geometry at the camera,
    // flipped per the XOR rule (see the header). Null when unresolvable — the
    // camera then warns both directions, which errs on the side of warning.
    let bearing = null;
    if (typeof kontroll === 'string' && sted?.veglenkesekvensid != null) {
      try {
        const geomBearing = await linkBearingAt(sted.veglenkesekvensid, sted.relativPosisjon ?? 0);
        if (geomBearing !== null) {
          const flip = (sted.retning === 'MOT') !== isMotMetrering(kontroll);
          bearing = (geomBearing + (flip ? 180 : 0)) % 360;
        }
      } catch {
        // Best-effort: a dead link lookup costs the direction, not the camera.
      }
    }
    if (bearing === null) noBearing++;
    id++;
    ins.run(id, typeof name === 'string' ? name : null, bearing, point[0], point[1]);
    insBox.run(id, point[1], point[1], point[0], point[0]);
  }
  console.log(
    `    done: ${id} point cameras (${skipped} without geometry, ${noBearing} without direction)`,
  );
}

async function importSectionCameras(db) {
  console.log('==> Streknings-ATK (823)');
  const objects = await fetchAll(823);
  const ins = db.prepare('INSERT INTO camera_section (id, name, geom) VALUES (?, ?, ?)');
  const insBox = db.prepare(
    'INSERT INTO camera_section_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)',
  );
  let id = 0;
  let skipped = 0;
  for (const obj of objects) {
    const wkt = obj.lokasjon?.geometri?.wkt;
    const points = parseLineString(wkt) ?? parseMultiLineString(wkt);
    const kontroll = egenskap(obj, EGENSKAP_SATK_RETNING);
    const stedfestinger = obj.lokasjon?.stedfestinger ?? [];
    const retninger = new Set(stedfestinger.map((s) => s.retning).filter(Boolean));
    if (!points || typeof kontroll !== 'string' || retninger.size !== 1) {
      // A section whose pieces disagree on retning has no single geometry
      // order to flip; none exist today (86 objects checked), so refuse
      // loudly rather than guess.
      skipped++;
      console.warn(`    skipping 823/${obj.id}: geometry=${!!points} retninger=${retninger.size}`);
      continue;
    }
    const flip = retninger.has('MOT') !== isMotMetrering(kontroll);
    const travel = flip ? [...points].reverse() : points;
    const name = egenskap(obj, EGENSKAP_SATK_NAVN);
    const b = boundsOf(travel);
    id++;
    ins.run(id, typeof name === 'string' ? name : null, JSON.stringify(travel));
    insBox.run(id, b.minLng, b.maxLng, b.minLat, b.maxLat);
  }
  console.log(`    done: ${id} average-speed sections (${skipped} skipped)`);
}

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const hhmm = (v) => (typeof v === 'string' && /^\d{2}:\d{2}/.test(v) ? v.slice(0, 5) : null);

/** Rush windows as `{from, to}`; an empty window (`00:00`–`00:00`) is no window. */
function rushWindows(obj) {
  const out = [];
  for (const [fromId, toId] of [
    [EGENSKAP_BOM.morningFrom, EGENSKAP_BOM.morningTo],
    [EGENSKAP_BOM.eveningFrom, EGENSKAP_BOM.eveningTo],
  ]) {
    const from = hhmm(egenskap(obj, fromId));
    const to = hhmm(egenskap(obj, toId));
    if (from && to && from !== to) out.push({ from, to });
  }
  return out;
}

/**
 * One NVDB Bomstasjon as the `TollStation` @atlas/routing prices, or null for
 * a station that charges nothing a road trip pays (a ferry point, a closed
 * station, one with no rate at all).
 */
export function tollStationFromObject(obj, axisDeg, retning) {
  const point = parsePoint(obj.geometri?.wkt) ?? parsePoint(obj.lokasjon?.geometri?.wkt);
  if (!point) return null;
  if (egenskap(obj, EGENSKAP_BOM.type) === 'Ferjeinnkrevingspunkt') return null;
  if (egenskap(obj, EGENSKAP_BOM.status) === 'Innkreving avsluttet') return null;
  const rates = {
    small: num(egenskap(obj, EGENSKAP_BOM.small)),
    smallEv: num(egenskap(obj, EGENSKAP_BOM.smallEv)),
    large: num(egenskap(obj, EGENSKAP_BOM.large)),
    rushSmall: num(egenskap(obj, EGENSKAP_BOM.rushSmall)),
    rushSmallEv: num(egenskap(obj, EGENSKAP_BOM.rushSmallEv)),
    rushLarge: num(egenskap(obj, EGENSKAP_BOM.rushLarge)),
  };
  if (rates.small === null && rates.large === null) return null;
  const rule = egenskap(obj, EGENSKAP_BOM.hourRule);
  const hourRule = /^første/i.test(rule ?? '')
    ? 'first'
    : /^dyreste/i.test(rule ?? '')
      ? 'highest'
      : null;
  const direction = egenskap(obj, EGENSKAP_BOM.direction);
  // Same XOR rule as the cameras (see the header): travel follows the link's
  // geometry iff the stedfesting's retning and the charged direction agree.
  let bearingDeg = null;
  if (axisDeg !== null && typeof direction === 'string' && !/^begge/i.test(direction)) {
    const flip = (retning === 'MOT') !== isMotMetrering(direction);
    bearingDeg = (axisDeg + (flip ? 180 : 0)) % 360;
  }
  const name = egenskap(obj, EGENSKAP_BOM.name);
  const scheme = egenskap(obj, EGENSKAP_BOM.scheme);
  return {
    id: obj.id,
    name: typeof name === 'string' && name.trim() ? name.trim() : 'Toll station',
    scheme: typeof scheme === 'string' && scheme.trim() ? scheme.trim() : null,
    lat: point[0],
    lng: point[1],
    bearingDeg,
    axisDeg,
    rates,
    rush: rushWindows(obj),
    hourRule,
    hourRuleMinutes: hourRule ? (num(egenskap(obj, EGENSKAP_BOM.hourRuleMinutes)) ?? 60) : null,
    group: num(egenskap(obj, EGENSKAP_BOM.group)),
  };
}

async function importTollStations(db) {
  console.log('==> Bomstasjon (45)');
  const objects = await fetchAll(45, { inkluder: 'egenskaper,lokasjon,geometri' });
  const ins = db.prepare('INSERT INTO toll_station (id, lat, lng, data) VALUES (?, ?, ?, ?)');
  const insBox = db.prepare(
    'INSERT INTO toll_station_rtree (id, min_lng, max_lng, min_lat, max_lat) VALUES (?, ?, ?, ?, ?)',
  );
  let kept = 0;
  let skipped = 0;
  let noAxis = 0;
  for (const obj of objects) {
    const sted = obj.lokasjon?.stedfestinger?.[0];
    let axisDeg = null;
    if (sted?.veglenkesekvensid != null) {
      try {
        axisDeg = await linkBearingAt(sted.veglenkesekvensid, sted.relativPosisjon ?? 0);
      } catch {
        // Best-effort: without the road's bearing the station charges both
        // ways and cannot reject a crossing road — a higher figure, not a gap.
      }
    }
    const station = tollStationFromObject(obj, axisDeg, sted?.retning);
    if (!station) {
      skipped++;
      continue;
    }
    if (axisDeg === null) noAxis++;
    kept++;
    ins.run(station.id, station.lat, station.lng, JSON.stringify(station));
    insBox.run(station.id, station.lng, station.lng, station.lat, station.lat);
  }
  console.log(
    `    done: ${kept} toll stations (${skipped} skipped, ${noAxis} without road bearing)`,
  );
}

async function main() {
  const mode = camerasOnly ? ' (cameras only)' : tollsOnly ? ' (tolls only)' : '';
  console.log(`==> NVDB → ${outPath}${mode}`);
  console.log(`    extent: ${bbox}`);
  const db = openDb(outPath, { camerasOnly, tollsOnly });
  if (tollsOnly) {
    await importTollStations(db);
    db.exec('PRAGMA optimize;');
    db.close();
    console.log('==> done');
    return;
  }
  if (!camerasOnly) {
    await importSpeedLimits(db);
    await importVariableLimits(db);
    await importLaneSegments(db);
  }
  await importPointCameras(db);
  await importSectionCameras(db);
  if (!camerasOnly) await importTollStations(db);
  db.exec('PRAGMA optimize; VACUUM;');
  db.close();
  console.log('==> done');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const unknownFlags = process.argv
    .slice(2)
    .filter((arg) => arg.startsWith('-') && arg !== '--cameras-only' && arg !== '--tolls-only');
  if (unknownFlags.length > 0 || !outPath || (camerasOnly && tollsOnly)) {
    console.error('usage: build-nvdb.mjs <new-out.sqlite> [bbox] [--cameras-only | --tolls-only]');
    process.exit(2);
  }
  if (!camerasOnly && !tollsOnly && existsSync(outPath)) {
    console.error(`refusing to rebuild over existing ${outPath}; write a new candidate file`);
    process.exit(2);
  }
  main().catch((err) => {
    console.error('NVDB build failed:', err.message);
    process.exit(1);
  });
}
