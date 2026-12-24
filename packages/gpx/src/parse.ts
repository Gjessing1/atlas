import { drainSteps, stageSteps, type Steps } from '@atlas/core';
import { ARCHIVE_LIMITS, decodeUtf8Steps, unzipEntrySteps } from './archive.js';
import type { RoutePoint, TrackData, TrackPoint, Waypoint } from './model.js';
import { parseXmlSteps } from './xml.js';

// Tags that must always parse as arrays even when they occur once.
const ARRAY_TAGS = new Set([
  'trk',
  'trkseg',
  'trkpt',
  'rte',
  'rtept',
  'wpt',
  'Document',
  'Folder',
  'Placemark',
  'LineString',
  'Point',
  'Track', // gx:Track (namespace prefixes are stripped)
  'when',
  'coord',
  'Data',
]);

/** Sensor readings Atlas does not use; the stored GPX keeps them. Half of a watch's file. */
const GPX_SKIP = new Set(['extensions']);

/** Share of a parse spent reading XML; the rest turns the elements into points. */
const XML_SHARE = 0.9;
/** Points converted between pauses. */
const YIELD_POINTS = 1024;

/* The XML tree is untyped; these helpers narrow it defensively. */
type Node = Record<string, unknown>;

function asNodes(value: unknown): Node[] {
  if (Array.isArray(value))
    return value.filter((v): v is Node => typeof v === 'object' && v !== null);
  if (typeof value === 'object' && value !== null) return [value as Node];
  return [];
}

function text(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'object' && value !== null) return text((value as Node)['#text']);
  return undefined;
}

function num(value: unknown): number | undefined {
  const s = text(value);
  if (s === undefined) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function timestamp(value: unknown): number | undefined {
  const s = text(value);
  if (s === undefined) return undefined;
  const t = Date.parse(s);
  return Number.isNaN(t) ? undefined : t;
}

function gpxPoint(pt: Node): TrackPoint | null {
  const lat = num(pt['@_lat']);
  const lng = num(pt['@_lon']);
  if (lat === undefined || lng === undefined) return null;
  const point: TrackPoint = { lat, lng };
  const ele = num(pt['ele']);
  if (ele !== undefined) point.ele = ele;
  const time = timestamp(pt['time']);
  if (time !== undefined) point.time = time;
  return point;
}

function* gpxPoints(value: unknown): Steps<TrackPoint[]> {
  const points: TrackPoint[] = [];
  let seen = 0;
  for (const pt of asNodes(value)) {
    const point = gpxPoint(pt);
    if (point) points.push(point);
    if (++seen % YIELD_POINTS === 0) yield XML_SHARE;
  }
  return points;
}

function* routePoints(value: unknown): Steps<RoutePoint[]> {
  const points: RoutePoint[] = [];
  let seen = 0;
  for (const pt of asNodes(value)) {
    if (++seen % YIELD_POINTS === 0) yield XML_SHARE;
    const at = gpxPoint(pt);
    if (!at) continue;
    const name = text(pt['name']);
    points.push({
      lat: at.lat,
      lng: at.lng,
      ...(at.ele === undefined ? {} : { ele: at.ele }),
      ...(name === undefined ? {} : { name }),
    });
  }
  return points;
}

/** Parse a GPX 1.0/1.1 document. Throws on XML that is not a GPX file at all. */
export function* parseGpxSteps(xml: string): Steps<TrackData> {
  const root = yield* stageSteps(
    parseXmlSteps(xml, { arrays: ARRAY_TAGS, skip: GPX_SKIP }),
    0,
    XML_SHARE,
  );
  const gpx = asNodes(root['gpx'])[0];
  if (!gpx) throw new Error('Not a GPX file (missing <gpx> root element)');

  const data: TrackData = { segments: [], waypoints: [] };

  for (const trk of asNodes(gpx['trk'])) {
    data.name ??= text(trk['name']);
    data.description ??= text(trk['desc']);
    for (const seg of asNodes(trk['trkseg'])) {
      const points = yield* gpxPoints(seg['trkpt']);
      if (points.length > 0) data.segments.push(points);
    }
  }

  // Routes are planned point sequences; normalize each into one segment.
  const routes = asNodes(gpx['rte']);
  for (const rte of routes) {
    data.name ??= text(rte['name']);
    const points = yield* gpxPoints(rte['rtept']);
    if (points.length === 0) continue;
    // A file that is one route also keeps its points as points, names and all.
    if (routes.length === 1 && data.segments.length === 0) {
      data.route = yield* routePoints(rte['rtept']);
    }
    data.segments.push(points);
  }

  let seen = 0;
  for (const wpt of asNodes(gpx['wpt'])) {
    if (++seen % YIELD_POINTS === 0) yield XML_SHARE;
    const point = gpxPoint(wpt);
    if (!point) continue;
    const waypoint: Waypoint = { lat: point.lat, lng: point.lng };
    if (point.ele !== undefined) waypoint.ele = point.ele;
    const name = text(wpt['name']);
    if (name !== undefined) waypoint.name = name;
    const address = text(wpt['cmt']);
    if (address !== undefined) waypoint.address = address;
    const notes = text(wpt['desc']);
    if (notes !== undefined) waypoint.notes = notes;
    const type = text(wpt['type']);
    if (type !== undefined) waypoint.type = type;
    data.waypoints.push(waypoint);
  }

  const metadata = asNodes(gpx['metadata'])[0];
  if (metadata) {
    data.name ??= text(metadata['name']);
    data.description ??= text(metadata['desc']);
  }
  return data;
}

export const parseGpx = (xml: string): TrackData => drainSteps(parseGpxSteps(xml));

/** Parse a KML `<coordinates>` blob: whitespace-separated `lng,lat[,ele]` tuples. */
function* parseKmlCoordinates(value: unknown): Steps<TrackPoint[]> {
  const s = text(value);
  if (!s) return [];
  const points: TrackPoint[] = [];
  // One recording can be a single text node of many megabytes, so it is matched tuple by tuple
  // rather than split whole.
  const tuples = /\S+/g;
  let seen = 0;
  for (let m = tuples.exec(s); m; m = tuples.exec(s)) {
    if (++seen % YIELD_POINTS === 0) yield XML_SHARE;
    const [lng, lat, ele] = m[0].split(',').map(Number);
    if (lng === undefined || lat === undefined || !Number.isFinite(lat) || !Number.isFinite(lng))
      continue;
    const point: TrackPoint = { lat, lng };
    if (ele !== undefined && Number.isFinite(ele)) point.ele = ele;
    points.push(point);
  }
  return points;
}

/** Recursively collect placemark geometries from a KML container node. */
function* collectKml(node: Node, data: TrackData): Steps<void> {
  for (const container of [...asNodes(node['Document']), ...asNodes(node['Folder'])]) {
    data.name ??= text(container['name']);
    yield* collectKml(container, data);
  }

  let seen = 0;
  for (const placemark of asNodes(node['Placemark'])) {
    if (++seen % YIELD_POINTS === 0) yield XML_SHARE;
    const name = text(placemark['name']);
    const address = text(placemark['address']);
    yield* collectGeometry(placemark, name, data, address, text(placemark['description']));
  }
}

/** Extract geometries from a placemark or MultiGeometry node. */
function* collectGeometry(
  node: Node,
  name: string | undefined,
  data: TrackData,
  address?: string,
  notes?: string,
): Steps<void> {
  for (const line of asNodes(node['LineString'])) {
    const points = yield* parseKmlCoordinates(line['coordinates']);
    if (points.length > 0) {
      data.segments.push(points);
      data.name ??= name;
    }
  }

  // gx:Track pairs <when> timestamps with <gx:coord> "lng lat ele" tuples.
  for (const track of asNodes(node['Track'])) {
    const whens = Array.isArray(track['when']) ? (track['when'] as unknown[]) : [];
    const coords = Array.isArray(track['coord']) ? (track['coord'] as unknown[]) : [];
    const points: TrackPoint[] = [];
    for (let i = 0; i < coords.length; i++) {
      if (i % YIELD_POINTS === YIELD_POINTS - 1) yield XML_SHARE;
      const parts = (text(coords[i]) ?? '').split(/\s+/).map(Number);
      const [lng, lat, ele] = parts;
      if (lng === undefined || lat === undefined || !Number.isFinite(lat) || !Number.isFinite(lng))
        continue;
      const point: TrackPoint = { lat, lng };
      if (ele !== undefined && Number.isFinite(ele)) point.ele = ele;
      const time = timestamp(whens[i]);
      if (time !== undefined) point.time = time;
      points.push(point);
    }
    if (points.length > 0) {
      data.segments.push(points);
      data.name ??= name;
    }
  }

  for (const point of asNodes(node['Point'])) {
    const coords = yield* parseKmlCoordinates(point['coordinates']);
    const p = coords[0];
    if (!p) continue;
    const waypoint: Waypoint = { lat: p.lat, lng: p.lng };
    if (p.ele !== undefined) waypoint.ele = p.ele;
    if (name !== undefined) waypoint.name = name;
    if (address !== undefined) waypoint.address = address;
    if (notes !== undefined) waypoint.notes = notes;
    data.waypoints.push(waypoint);
  }

  const multi = node['MultiGeometry'];
  if (typeof multi === 'object' && multi !== null) {
    yield* collectGeometry(multi as Node, name, data, address, notes);
  }
}

/** Parse a KML document. Throws on XML that is not KML at all. */
export function* parseKmlSteps(xml: string): Steps<TrackData> {
  const root = yield* stageSteps(parseXmlSteps(xml, { arrays: ARRAY_TAGS }), 0, XML_SHARE);
  const kml = root['kml'];
  if (typeof kml !== 'object' || kml === null) {
    throw new Error('Not a KML file (missing <kml> root element)');
  }
  const data: TrackData = { segments: [], waypoints: [] };
  yield* collectKml(kml as Node, data);
  return data;
}

export const parseKml = (xml: string): TrackData => drainSteps(parseKmlSteps(xml));

/**
 * One KML placemark read as a record rather than a track: its `ExtendedData`
 * fields, which `parseKml` ignores, are where a register published as a
 * Google My Maps layer keeps its attributes.
 */
export interface KmlPlacemark {
  /** The innermost enclosing `<Folder>`'s name — a My Maps layer. */
  folder?: string;
  name?: string;
  /** `<Data name>` → value, names and values trimmed, blank values left out. */
  data: Record<string, string>;
  /** The first `<Point>`, if the placemark has one. */
  point?: { lat: number; lng: number };
}

function collectPlacemarks(node: Node, folder: string | undefined, out: KmlPlacemark[]): void {
  for (const doc of asNodes(node['Document'])) collectPlacemarks(doc, folder, out);
  for (const sub of asNodes(node['Folder'])) {
    collectPlacemarks(sub, text(sub['name']) ?? folder, out);
  }
  for (const placemark of asNodes(node['Placemark'])) {
    const pm: KmlPlacemark = { data: {} };
    if (folder !== undefined) pm.folder = folder;
    const name = text(placemark['name']);
    if (name !== undefined) pm.name = name;
    const extended = asNodes(placemark['ExtendedData'])[0];
    for (const field of asNodes(extended?.['Data'])) {
      const key = text(field['@_name']);
      const value = text(field['value']);
      if (key !== undefined && value !== undefined) pm.data[key] = value;
    }
    const point = asNodes(placemark['Point'])
      .map((p) => drainSteps(parseKmlCoordinates(p['coordinates']))[0])
      .find((p) => p !== undefined);
    if (point) pm.point = { lat: point.lat, lng: point.lng };
    out.push(pm);
  }
}

/** Every placemark of a KML document, in document order. Throws on non-KML. */
export function parseKmlPlacemarks(xml: string): KmlPlacemark[] {
  const root = drainSteps(parseXmlSteps(xml, { arrays: ARRAY_TAGS }));
  const kml = root['kml'];
  if (typeof kml !== 'object' || kml === null) {
    throw new Error('Not a KML file (missing <kml> root element)');
  }
  const out: KmlPlacemark[] = [];
  collectPlacemarks(kml as Node, undefined, out);
  return out;
}

/** The KML inside a KMZ: `doc.kml` by convention, else the first there is. */
const kmlEntry = (names: string[]): string | undefined =>
  names.find((n) => n.toLowerCase() === 'doc.kml') ??
  names.find((n) => n.toLowerCase().endsWith('.kml'));

/** Parse a KMZ archive (zipped KML): extracts and parses the first .kml entry. */
export function* parseKmzSteps(
  bytes: Uint8Array,
  limits: { entryBytes: number; entries: number } = ARCHIVE_LIMITS,
): Steps<TrackData> {
  const entry = yield* stageSteps(unzipEntrySteps(bytes, kmlEntry, limits), 0, 0.2);
  if (!entry) throw new Error('KMZ archive contains no .kml entry');
  const xml = yield* stageSteps(decodeUtf8Steps(entry), 0.2, 0.3);
  return yield* stageSteps(parseKmlSteps(xml), 0.3, 1);
}

export const parseKmz = (bytes: Uint8Array): TrackData => drainSteps(parseKmzSteps(bytes));

/**
 * Parse a track file by extension (.gpx / .kml / .kmz). The returned name falls
 * back to the file name (sans extension) when the file itself has none. GPX and KML may come
 * as text already: Android reads it natively, far faster than it can decode bytes in JS.
 */
export function* parseTrackFileSteps(
  fileName: string,
  content: Uint8Array | string,
  limits?: { entryBytes: number; entries: number },
): Steps<TrackData> {
  const ext = fileName.replace(/^.*\./, '').toLowerCase();
  let data: TrackData;
  if (ext === 'kmz' && typeof content !== 'string') data = yield* parseKmzSteps(content, limits);
  else if (ext === 'gpx' || ext === 'kml') {
    const xml =
      typeof content === 'string' ? content : yield* stageSteps(decodeUtf8Steps(content), 0, 0.1);
    data = yield* stageSteps(ext === 'gpx' ? parseGpxSteps(xml) : parseKmlSteps(xml), 0.1, 1);
  } else throw new Error(`Unsupported track file type: .${ext}`);
  data.name ??= fileName.replace(/\.[^.]+$/, '');
  return data;
}

export const parseTrackFile = (fileName: string, content: Uint8Array | string): TrackData =>
  drainSteps(parseTrackFileSteps(fileName, content));
