import { CELL_ZOOM, createMask, fillRings } from '@atlas/potential';
import { cellId, type Cell, type CellRaster } from './cells.js';
import type { LakeFeature } from './inputs.js';

/**
 * How long a lake surface stands before it is worked out again from fresh map data. The registers
 * behind it change a few times a year; the inputs' own cache is shorter than this.
 */
export const LAKE_REFRESH_MS = 90 * 24 * 60 * 60 * 1000;

type Ring = readonly (readonly [number, number])[];

/** One connected body of water: its outline first, then the islands in it. */
export interface LakeRings {
  readonly key: string;
  readonly rings: readonly Ring[];
}

function inside([x, y]: readonly [number, number], ring: Ring): boolean {
  let within = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [ax, ay] = ring[i]!;
    const [bx, by] = ring[j]!;
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) within = !within;
  }
  return within;
}

/**
 * Split a register entry into its separate bodies of water. The rings arrive as one flat list, so a
 * ring inside an odd number of others is an island and belongs to the smallest of them.
 */
export function lakeBodies(lake: Pick<LakeFeature, 'vatnlnr' | 'rings'>): LakeRings[] {
  const rings = lake.rings.filter((ring) => ring.length >= 3);
  const parents = rings.map((ring) =>
    rings.filter((other) => other !== ring && inside(ring[0]!, other)),
  );
  const outlines = rings.filter((_, i) => parents[i]!.length % 2 === 0);
  return outlines.map((outline) => {
    // The westernmost vertex names the body: every cell gets the same polygon from the register.
    const [lng, lat] = outline.reduce((a, b) => (b[0] < a[0] ? b : a));
    return {
      key: `${lake.vatnlnr ?? 'x'}@${lng.toFixed(5)},${lat.toFixed(5)}`,
      rings: [
        outline,
        ...rings.filter(
          (_, i) =>
            parents[i]!.length % 2 === 1 &&
            parents[i]!.includes(outline) &&
            parents[i]!.every((p) => p === outline || inside(outline[0]!, p)),
        ),
      ],
    };
  });
}

/** Most cells one lake's distribution is counted over; each may have to be scored first. */
const MAX_REFERENCE_CELLS = 4;

/** Share of the lake those cells have to hold before no more are added. */
const REFERENCE_SHARE = 0.8;

/** Sampling of the outline when measuring how much of it lies in each cell. */
const SAMPLES_PER_CELL = 48;

/** Fractional z11 tile coordinates. */
function tileCoords([lng, lat]: readonly [number, number]): readonly [number, number] {
  const n = 2 ** CELL_ZOOM;
  const rad = (lat * Math.PI) / 180;
  return [
    ((lng + 180) / 360) * n,
    ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n,
  ];
}

/**
 * The cells whose scores stand for a lake: the ones holding most of it, until they hold enough.
 *
 * Decided from the outline alone, so all the cells a lake reaches into agree. Null when the lake
 * lies inside this one, which is the usual case and costs nothing.
 */
export function referenceCells(
  rings: readonly Ring[],
  raster: Pick<CellRaster, 'cell'>,
): readonly Cell[] | null {
  const points = rings.map((ring) => ring.map(tileCoords));
  let [west, north, east, south] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of points[0]!) {
    west = Math.min(west, x);
    east = Math.max(east, x);
    north = Math.min(north, y);
    south = Math.max(south, y);
  }
  const x0 = Math.floor(west);
  const y0 = Math.floor(north);
  const columns = Math.floor(east) - x0 + 1;
  const rows = Math.floor(south) - y0 + 1;
  if (columns === 1 && rows === 1 && x0 === raster.cell.x && y0 === raster.cell.y) return null;

  const mask = createMask(columns * SAMPLES_PER_CELL, rows * SAMPLES_PER_CELL, 1);
  fillRings(
    mask,
    points.map((ring) =>
      ring.map(([x, y]) => [(x - x0) * SAMPLES_PER_CELL, (y - y0) * SAMPLES_PER_CELL] as const),
    ),
  );
  const counts = new Map<string, { cell: Cell; count: number }>();
  let total = 0;
  for (let i = 0; i < mask.data.length; i++) {
    if (mask.data[i] !== 1) continue;
    const cell: Cell = {
      z: CELL_ZOOM,
      x: x0 + Math.floor((i % mask.width) / SAMPLES_PER_CELL),
      y: y0 + Math.floor(Math.floor(i / mask.width) / SAMPLES_PER_CELL),
    };
    const entry = counts.get(cellId(cell)) ?? { cell, count: 0 };
    entry.count++;
    counts.set(cellId(cell), entry);
    total++;
  }
  // Too small to hit a sample: whichever cell its first corner is in.
  if (total === 0) {
    const [x, y] = points[0]![0]!;
    return [{ z: CELL_ZOOM, x: Math.floor(x), y: Math.floor(y) }];
  }
  const chosen: Cell[] = [];
  let held = 0;
  for (const { cell, count } of [...counts.values()].sort(
    (a, b) => b.count - a.count || a.cell.x - b.cell.x || a.cell.y - b.cell.y,
  )) {
    if (chosen.length >= MAX_REFERENCE_CELLS || held >= total * REFERENCE_SHARE) break;
    chosen.push(cell);
    held += count;
  }
  return chosen;
}
