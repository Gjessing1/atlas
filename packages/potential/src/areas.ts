import { tr } from '@atlas/core';
import type { LatLng, LngLatBbox } from '@atlas/core';

type Ring = readonly (readonly [number, number])[];
export type PotentialPolygons = readonly (readonly Ring[])[];

export interface PotentialArea {
  readonly name: string;
  readonly polygons: PotentialPolygons;
}

export interface FishingLake extends PotentialArea {
  readonly id: number;
  readonly bbox: LngLatBbox;
  readonly surveyed: boolean;
  /** Whether NVE has digital depth contours. Null means the lookup failed. */
  readonly charted?: boolean | null;
}

export function fishingLakeDepthLabel(lake: FishingLake): string {
  if (lake.charted === true) return tr('NVE depth contours');
  if (lake.charted === null) return tr('Depth contours could not be checked');
  if (lake.charted === false && lake.surveyed)
    return tr('Shore model · NVE survey has no digital contours');
  if (lake.surveyed) return tr('NVE depth survey');
  return tr('Shore model');
}

export function fishingLakeOutline(lake: FishingLake) {
  return {
    type: 'Feature' as const,
    geometry: {
      type: 'MultiPolygon' as const,
      coordinates: lake.polygons.map((polygon) =>
        polygon.map((ring) => ring.map((point) => [...point])),
      ),
    },
    properties: {},
  };
}

export function polygonBounds(polygons: PotentialPolygons): LngLatBbox {
  const bounds: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const polygon of polygons) {
    for (const [lng, lat] of polygon[0] ?? []) {
      bounds[0] = Math.min(bounds[0], lng);
      bounds[1] = Math.min(bounds[1], lat);
      bounds[2] = Math.max(bounds[2], lng);
      bounds[3] = Math.max(bounds[3], lat);
    }
  }
  return bounds;
}

interface Edge {
  readonly x: number;
  readonly y: number;
  readonly otherX: number;
  readonly otherY: number;
}

function ringContains(ring: Ring): (at: LatLng) => boolean {
  const bbox: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of ring) {
    bbox[0] = Math.min(bbox[0], lng);
    bbox[1] = Math.min(bbox[1], lat);
    bbox[2] = Math.max(bbox[2], lng);
    bbox[3] = Math.max(bbox[3], lat);
  }

  // Index edges by latitude. Detailed permit boundaries can have thousands of
  // vertices, while each cell asks about tens of thousands of samples.
  const [, south, , north] = bbox;
  const rows = Math.max(1, Math.min(64, Math.ceil(ring.length / 16)));
  const rowAt = (lat: number) =>
    north > south ? Math.min(rows - 1, Math.floor(((lat - south) / (north - south)) * rows)) : 0;
  const edges = Array.from({ length: rows }, (): Edge[] => []);
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x, y] = ring[i]!;
    const [otherX, otherY] = ring[j]!;
    if (x === otherX && y === otherY) continue;
    const edge = { x, y, otherX, otherY };
    for (let row = rowAt(Math.min(y, otherY)); row <= rowAt(Math.max(y, otherY)); row++) {
      edges[row]!.push(edge);
    }
  }

  return (at) => {
    if (!pointInBbox(at, bbox)) return false;
    let inside = false;
    for (const { x, y, otherX, otherY } of edges[rowAt(at.lat)]!) {
      const dx = otherX - x;
      const dy = otherY - y;
      if (
        Math.abs((at.lng - x) * dy - (at.lat - y) * dx) < 1e-12 &&
        at.lng >= Math.min(x, otherX) &&
        at.lng <= Math.max(x, otherX) &&
        at.lat >= Math.min(y, otherY) &&
        at.lat <= Math.max(y, otherY)
      ) {
        return true;
      }
      if (y > at.lat !== otherY > at.lat && at.lng < x + (dx * (at.lat - y)) / dy) {
        inside = !inside;
      }
    }
    return inside;
  };
}

/** A point belongs to any outer ring that contains it and whose holes exclude it. */
export function polygonContains(polygons: PotentialPolygons): (at: LatLng) => boolean {
  const polygonsWithHoles = polygons.flatMap(([outer, ...holes]) =>
    outer ? [{ contains: ringContains(outer), holes: holes.map(ringContains) }] : [],
  );
  return (at) =>
    polygonsWithHoles.some(
      ({ contains, holes }) => contains(at) && !holes.some((hole) => hole(at)),
    );
}

export function pointInBbox(at: LatLng, [west, south, east, north]: LngLatBbox): boolean {
  return at.lng >= west && at.lng <= east && at.lat >= south && at.lat <= north;
}

/** Validate GeoJSON coordinates before doing point-in-polygon on them. */
export function parsePotentialPolygons(value: unknown): PotentialPolygons | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const point = (pair: unknown): pair is [number, number] =>
    Array.isArray(pair) &&
    Number.isFinite(pair[0]) &&
    Math.abs(pair[0]) <= 180 &&
    Number.isFinite(pair[1]) &&
    Math.abs(pair[1]) <= 90;
  return value.every(
    (polygon) =>
      Array.isArray(polygon) &&
      polygon.length > 0 &&
      polygon.every((ring) => Array.isArray(ring) && ring.length >= 3 && ring.every(point)),
  )
    ? (value as PotentialPolygons)
    : null;
}
