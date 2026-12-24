import { isSurveyZone, type BBox, type LatLng, type SurveyZone } from '@atlas/core';
import Pbf from 'pbf';

/**
 * Charted depths as shapes that can be measured, read from the tiles of
 * infrastructure/depth.
 *
 * Coordinates are fractions of the web map's square (`worldX`, `worldY`). A
 * straight line there is a constant bearing, which is how a boat holds a course
 * and how a sea route's legs are drawn, and it needs no conversion per vertex.
 */

export type DepthAreaKind = 'depth' | 'dry' | 'land' | 'danger' | 'unsurveyed';

/** Rings as `[x0, y0, x1, y1, …]`, read even-odd: a hole is just another ring. */
interface Shape {
  rings: Float64Array[];
  /** `[west, north, east, south]` in the same units. */
  bounds: readonly [number, number, number, number];
}

export interface DepthArea extends Shape {
  kind: DepthAreaKind;
  /** The shallowest the water here can be, metres below chart datum. Null unless `depth`. */
  minM: number | null;
  maxM: number | null;
}

export interface SurveyArea extends Shape {
  zone: SurveyZone;
}

export type DepthPointKind = 'sounding' | 'shoal' | 'rock' | 'wreck' | 'foul' | 'obstruction';

export interface DepthPoint {
  kind: DepthPointKind;
  x: number;
  y: number;
  /** Null where the source gives none, which for a rock is always. */
  depthM: number | null;
  /** The source's own kind of wreck or obstruction, e.g. `not-dangerous`, `piles`. */
  type: string | null;
  name: string | null;
}

export interface DepthFeatures {
  areas: DepthArea[];
  surveys: SurveyArea[];
  points: DepthPoint[];
}

export const worldX = (lng: number) => lng / 360 + 0.5;
export const worldY = (lat: number) => {
  const sin = Math.sin((lat * Math.PI) / 180);
  return 0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI;
};
export const fromWorld = (x: number, y: number): LatLng => ({
  lng: (x - 0.5) * 360,
  lat: (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI,
});

const EARTH_AROUND_M = 2 * Math.PI * 6371008.8;
/** Metres per world unit at a latitude (of the same sphere as `haversineM`). */
export const worldMetres = (lat: number) => EARTH_AROUND_M * Math.cos((lat * Math.PI) / 180);

export function ringBounds(rings: readonly Float64Array[]): [number, number, number, number] {
  let west = Infinity;
  let north = Infinity;
  let east = -Infinity;
  let south = -Infinity;
  for (const ring of rings) {
    for (let i = 0; i < ring.length; i += 2) {
      const x = ring[i]!;
      const y = ring[i + 1]!;
      if (x < west) west = x;
      if (x > east) east = x;
      if (y < north) north = y;
      if (y > south) south = y;
    }
  }
  return [west, north, east, south];
}

const AREA_KINDS = new Set<string>(['depth', 'dry', 'land', 'danger', 'unsurveyed']);
const POINT_KINDS = new Set<string>(['sounding', 'shoal', 'rock', 'wreck', 'foul', 'obstruction']);

type Value = string | number | boolean | null;

interface RawFeature {
  type: number;
  tags: Record<string, Value>;
  /** Position and end of the geometry in the buffer; read only if wanted. */
  at: number;
}

/** Point or ring coordinates in tile units, one array per part. */
function readGeometry(pbf: Pbf, at: number): number[][] {
  pbf.pos = at;
  const end = pbf.readVarint() + pbf.pos;
  const parts: number[][] = [];
  let part: number[] = [];
  let command = 1;
  let left = 0;
  let x = 0;
  let y = 0;
  while (pbf.pos < end) {
    if (left <= 0) {
      const header = pbf.readVarint();
      command = header & 7;
      left = header >> 3;
    }
    left -= 1;
    if (command === 1 || command === 2) {
      x += pbf.readSVarint();
      y += pbf.readSVarint();
      if (command === 1) {
        part = [];
        parts.push(part);
      }
      part.push(x, y);
    }
    // ClosePath (7) repeats no point; rings are closed when they are measured.
  }
  return parts;
}

function readValue(pbf: Pbf): Value {
  let value: Value = null;
  const end = pbf.readVarint() + pbf.pos;
  pbf.readFields(
    (tag) => {
      if (tag === 1) value = pbf.readString();
      else if (tag === 2) value = pbf.readFloat();
      else if (tag === 3) value = pbf.readDouble();
      else if (tag === 4) value = pbf.readVarint(true);
      else if (tag === 5) value = pbf.readVarint();
      else if (tag === 6) value = pbf.readSVarint();
      else if (tag === 7) value = pbf.readBoolean();
    },
    null,
    end,
  );
  return value;
}

const finite = (value: Value | undefined): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const text = (value: Value | undefined): string | null =>
  typeof value === 'string' && value !== '' ? value : null;

/** One uncompressed vector tile of the depth archive. */
export function decodeDepthTile(
  bytes: Uint8Array,
  tile: { z: number; x: number; y: number },
): DepthFeatures {
  const out: DepthFeatures = { areas: [], surveys: [], points: [] };
  const pbf = new Pbf(bytes);
  pbf.readFields((field) => {
    if (field === 3) readLayer(pbf, pbf.readVarint() + pbf.pos, tile, out);
  }, null);
  return out;
}

function readLayer(
  pbf: Pbf,
  end: number,
  tile: { z: number; x: number; y: number },
  out: DepthFeatures,
) {
  let name = '';
  let extent = 4096;
  const keys: string[] = [];
  const values: Value[] = [];
  const features: number[] = [];
  pbf.readFields(
    (field) => {
      if (field === 1) name = pbf.readString();
      else if (field === 2) features.push(pbf.pos);
      else if (field === 3) keys.push(pbf.readString());
      else if (field === 4) values.push(readValue(pbf));
      else if (field === 5) extent = pbf.readVarint();
    },
    null,
    end,
  );
  // Contours are for looking at; the depth areas between them say the same.
  if (name === 'area' || name === 'quality' || name === 'point') {
    const scale = 2 ** tile.z;
    const toWorld = (parts: number[][]) =>
      parts.map((part) => {
        const ring = new Float64Array(part.length);
        for (let i = 0; i < part.length; i += 2) {
          ring[i] = (tile.x + part[i]! / extent) / scale;
          ring[i + 1] = (tile.y + part[i + 1]! / extent) / scale;
        }
        return ring;
      });
    for (const at of features) {
      const { tags, at: geometryAt } = readFeature(pbf, at, keys, values);
      if (geometryAt < 0) continue;
      const kind = text(tags['k']);
      if (name === 'point') {
        if (kind === null || !POINT_KINDS.has(kind)) continue;
        for (const part of readGeometry(pbf, geometryAt)) {
          const x = part[0]!;
          const y = part[1]!;
          // A point in the margin is the neighbouring tile's own.
          if (x < 0 || y < 0 || x >= extent || y >= extent) continue;
          out.points.push({
            kind: kind as DepthPointKind,
            x: (tile.x + x / extent) / scale,
            y: (tile.y + y / extent) / scale,
            depthM: finite(tags['d']),
            type: text(tags['t']),
            name: text(tags['name']),
          });
        }
        continue;
      }
      if (name === 'area' && (kind === null || !AREA_KINDS.has(kind))) continue;
      const rings = toWorld(readGeometry(pbf, geometryAt).filter((part) => part.length >= 6));
      if (rings.length === 0) continue;
      const bounds = ringBounds(rings);
      if (name === 'quality') {
        const zone = tags['zoc'];
        if (isSurveyZone(zone)) out.surveys.push({ zone, rings, bounds });
      } else {
        out.areas.push({
          kind: kind as DepthAreaKind,
          // A depth area without a stated minimum can hold anything down to the surface.
          minM: kind === 'depth' ? (finite(tags['min']) ?? 0) : null,
          maxM: kind === 'depth' ? finite(tags['max']) : null,
          rings,
          bounds,
        });
      }
    }
  }
  pbf.pos = end;
}

function readFeature(
  pbf: Pbf,
  at: number,
  keys: readonly string[],
  values: readonly Value[],
): RawFeature {
  pbf.pos = at;
  const feature: RawFeature = { type: 0, tags: {}, at: -1 };
  const end = pbf.readVarint() + pbf.pos;
  pbf.readFields(
    (field) => {
      if (field === 2) {
        const tagsEnd = pbf.readVarint() + pbf.pos;
        while (pbf.pos < tagsEnd) {
          const key = keys[pbf.readVarint()];
          const value = values[pbf.readVarint()];
          if (key !== undefined && value !== undefined) feature.tags[key] = value;
        }
      } else if (field === 3) feature.type = pbf.readVarint();
      else if (field === 4) feature.at = pbf.pos;
    },
    null,
    end,
  );
  return feature;
}

/** Whether an even-odd shape holds a point. */
export function shapeContains(shape: Shape, x: number, y: number): boolean {
  const [west, north, east, south] = shape.bounds;
  if (x < west || x > east || y < north || y > south) return false;
  let inside = false;
  for (const ring of shape.rings) {
    let px = ring[ring.length - 2]!;
    let py = ring[ring.length - 1]!;
    for (let i = 0; i < ring.length; i += 2) {
      const qx = ring[i]!;
      const qy = ring[i + 1]!;
      if (py > y !== qy > y && x < ((px - qx) * (y - qy)) / (py - qy) + qx) inside = !inside;
      px = qx;
      py = qy;
    }
  }
  return inside;
}

export const worldBox = (bbox: BBox): [number, number, number, number] => [
  worldX(bbox.sw.lng),
  worldY(bbox.ne.lat),
  worldX(bbox.ne.lng),
  worldY(bbox.sw.lat),
];
