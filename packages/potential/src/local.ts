/**
 * How a lake surface is read: every lake against **itself**, drawn as a continuous heatmap.
 *
 * Ranking a whole ~10 km cell at once let one good lake take the hot end and left its neighbours
 * uniformly cold, so the map said which lake was better and nothing about where in it to fish. Three
 * numbers replace the one rank, and each stays answerable on its own:
 *
 * - **rank in the lake**: the pixel's percentile among that lake's own scored water, where water of no
 *   promise counts at most `HOPELESS_SHARE` times the rest;
 * - **strength**: how far the lake's best water stands clear of its middle. A featureless pond has a
 *   top 5 % too, and this is what keeps it from being drawn as one;
 * - **ceiling**: how good the lake is at all. The best water in a marginal lake is worth pointing at,
 *   and must not be drawn like the best water in an excellent one.
 *
 * Their product is the **heat**. The raw score is left as it was, so nothing here hides it.
 */
import { tr } from '@atlas/core';
import { createGrid, type Grid } from './raster.js';
import { bandForRank, type Rgba } from './surface.js';

/** Which lake owns each pixel, plus one; 0 is not water. Same layout as the grids beside it. */
export type OwnerIndex = Int32Array;

const BINS = 1024;

/** Lakes with fewer scored pixels than this are too small to say anything about (~0.6 ha). */
export const LAKE_MIN_PIXELS = 64;

/**
 * Hot-minus-median separation, on the raw score, at which a lake has real structure, and at which it
 * gets the whole colour scale. Lower than the cell-wide gate, whose spread also holds the difference
 * *between* lakes. Over the 14 larger lakes around Asker the even ones came out at about 0.03 and the
 * rest from 0.058 up, so the first sits in the middle of that gap.
 */
export const LAKE_STANDOUT_SPREAD = 0.05;
export const LAKE_FULL_SPREAD = 0.058;

/**
 * Heat a lake without any structure tops out at: a pale hint of where its best water is, well short
 * of yellow.
 */
const FLAT_STRENGTH = 0.55;

/** The best water in the poorest lake: "promising", never "prime". */
const POOR_CEILING = 0.86;

/**
 * How much water of no promise may count in the ranking, against the water that has some. In a deep
 * lake such as Mjøsa 97 % of the water is out of the species' reach; ranked against all of it the
 * whole shoreline came out in the top few per cent, and the map pointed at its entire bank. Two
 * leaves a lake alone where at least a third of the water has promise, which is most of them.
 */
const HOPELESS_SHARE = 2;

/** How the scores of one lake are distributed, countable per cell and added across cells. */
export interface LakeReference {
  readonly count: number;
  readonly bins: Float64Array;
}

export function emptyReference(): LakeReference {
  return { count: 0, bins: new Float64Array(BINS) };
}

const binOf = (score: number): number => Math.max(0, Math.min(BINS - 1, Math.floor(score * BINS)));

/** Count every lake's scores on one grid, `references[i]` for owner `i + 1`. */
export function lakeReferences(
  score: Grid,
  owner: OwnerIndex,
  lakes: number,
): readonly LakeReference[] {
  const bins = Array.from({ length: lakes }, () => new Float64Array(BINS));
  const counts = new Float64Array(lakes);
  for (let i = 0; i < score.data.length; i++) {
    const lake = owner[i]! - 1;
    const value = score.data[i]!;
    if (lake < 0 || !Number.isFinite(value)) continue;
    bins[lake]![binOf(value)]!++;
    counts[lake]!++;
  }
  return bins.map((b, i) => ({ count: counts[i]!, bins: b }));
}

/** One lake's distribution from the parts of it that lie in different cells. */
export function mergeReferences(parts: readonly LakeReference[]): LakeReference {
  const merged = new Float64Array(BINS);
  let count = 0;
  for (const part of parts) {
    count += part.count;
    for (let b = 0; b < BINS; b++) merged[b]! += part.bins[b]!;
  }
  return { count, bins: merged };
}

/** Bin/count pairs, for storing a reference beside the cell it was counted in. */
export function packReference(reference: LakeReference): [number, number][] {
  return [...reference.bins].flatMap((n, b): [number, number][] => (n > 0 ? [[b, n]] : []));
}

export function unpackReference(pairs: readonly (readonly [number, number])[]): LakeReference {
  const bins = new Float64Array(BINS);
  let count = 0;
  for (const [b, n] of pairs) {
    bins[b] = n;
    count += n;
  }
  return { count, bins };
}

/** What one lake's own distribution says about it. */
export interface LakeContrast {
  readonly standout: boolean;
  readonly spread: number;
  readonly strength: number;
  /** Rank of each bin in the lake, 0..1. */
  readonly ranks: Float64Array;
}

/** The middle of the lake's range of scores, and how much each pixel below it counts. */
function hopelessWater({ bins, count }: LakeReference): { middle: number; weight: number } {
  let [low, high] = [0, BINS - 1];
  const strays = Math.min(count * 0.01, LAKE_MIN_PIXELS);
  let seen = 0;
  for (let b = 0; b < BINS; b++) {
    const before = seen;
    seen += bins[b]!;
    // A stray pixel must not move the middle; nor may a lake so deep that its good water is under 1 %.
    if (before < count * 0.01 && seen >= count * 0.01) low = b;
    if (before < count - strays && seen >= count - strays) high = b;
  }
  const middle = Math.ceil((low + high) / 2);
  let promising = 0;
  for (let b = middle; b < BINS; b++) promising += bins[b]!;
  const hopeless = count - promising;
  return {
    middle,
    weight: hopeless > 0 ? Math.min(1, (HOPELESS_SHARE * promising) / hopeless) : 1,
  };
}

export function lakeContrast(reference: LakeReference): LakeContrast {
  const { bins, count } = reference;
  const ranks = new Float64Array(BINS);
  const { middle, weight } = hopelessWater(reference);
  const counted = (b: number): number => (b < middle ? bins[b]! * weight : bins[b]!);
  let total = 0;
  for (let b = 0; b < BINS; b++) total += counted(b);
  let ranked = 0;
  let median = Number.NaN;
  let hot = Number.NaN;
  let below = 0;
  for (let b = 0; b < BINS; b++) {
    const n = bins[b]!;
    ranks[b] = total > 0 ? (ranked + counted(b) / 2) / total : 0;
    ranked += counted(b);
    below += n;
    if (Number.isNaN(median) && below >= count * 0.5) median = (b + 0.5) / BINS;
    if (Number.isNaN(hot) && below >= count * 0.95) hot = (b + 0.5) / BINS;
  }
  const spread = count >= LAKE_MIN_PIXELS ? hot - median : 0;
  const standout = spread >= LAKE_STANDOUT_SPREAD;
  // The words and the colours ask one question: below the gate even the best water stays short of
  // the "promising" colour, and from there it rises, without a jump, to the whole scale.
  const promising = bandForRank(POOR_CEILING).minRank;
  const strength = standout
    ? promising +
      (1 - promising) *
        Math.min(1, (spread - LAKE_STANDOUT_SPREAD) / (LAKE_FULL_SPREAD - LAKE_STANDOUT_SPREAD))
    : FLAT_STRENGTH + (promising - FLAT_STRENGTH) * (Math.max(0, spread) / LAKE_STANDOUT_SPREAD);
  return {
    standout,
    spread,
    strength,
    ranks,
  };
}

/** Highest heat a lake of this absolute quality (0..1) can show. */
export function lakeCeiling(quality: number): number {
  const known = Number.isFinite(quality) ? quality : 0.5;
  return POOR_CEILING + (1 - POOR_CEILING) * Math.max(0, Math.min(1, (known - 0.2) / 0.3));
}

/** Said on the card of a lake whose own water reads much the same throughout. */
export function flatLakeReason(): string {
  return tr('No part of this lake stands out — it reads much the same throughout.');
}

export interface LakeHeatInput {
  readonly reference: LakeReference;
  /** Absolute 0..1 quality of the lake. */
  readonly quality: number;
}

/** The heat surface, and each lake's verdict in owner order. */
export function lakeHeat(
  score: Grid,
  owner: OwnerIndex,
  lakes: readonly LakeHeatInput[],
  /** 0..1 fade towards water the model cannot read; omitted means none. */
  fade?: Grid,
): { heat: Grid; contrasts: LakeContrast[] } {
  const contrasts = lakes.map((lake) => lakeContrast(lake.reference));
  const scale = lakes.map((lake, i) => contrasts[i]!.strength * lakeCeiling(lake.quality));
  const heat = createGrid(score.width, score.height, score.cellSizeM);
  for (let i = 0; i < score.data.length; i++) {
    const lake = owner[i]! - 1;
    const value = score.data[i]!;
    if (lake < 0 || !Number.isFinite(value)) continue;
    heat.data[i] = contrasts[lake]!.ranks[binOf(value)]! * scale[lake]! * (fade?.data[i] ?? 1);
  }
  return { heat, contrasts };
}

/**
 * Combine every pixel with those touching it **through water of the same lake**. One pixel at a time
 * and never diagonally between two dry corners, so however often it is repeated a value travels
 * around a headland and not across it.
 */
function withinLake(
  grid: Grid,
  owner: OwnerIndex,
  combine: (values: Float64Array, count: number) => number,
): Grid {
  const { width, height } = grid;
  const out = createGrid(width, height, grid.cellSizeM);
  const values = new Float64Array(9);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (owner[i] === 0 || !Number.isFinite(grid.data[i]!)) continue;
      const wet = (nx: number, ny: number): boolean =>
        nx >= 0 && ny >= 0 && nx < width && ny < height && owner[ny * width + nx] === owner[i];
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (!wet(x + dx, y + dy)) continue;
          if (dx !== 0 && dy !== 0 && !wet(x + dx, y) && !wet(x, y + dy)) continue;
          const value = grid.data[(y + dy) * width + x + dx]!;
          if (Number.isFinite(value)) values[count++] = value;
        }
      }
      out.data[i] = combine(values, count);
    }
  }
  return out;
}

const least = (values: Float64Array, count: number): number => {
  let min = Infinity;
  for (let i = 0; i < count; i++) min = Math.min(min, values[i]!);
  return min;
};
const most = (values: Float64Array, count: number): number => {
  let max = -Infinity;
  for (let i = 0; i < count; i++) max = Math.max(max, values[i]!);
  return max;
};
const mean = (values: Float64Array, count: number): number => {
  let sum = 0;
  for (let i = 0; i < count; i++) sum += values[i]!;
  return sum / count;
};

/**
 * Remove speckle and stair-steps from a raw score, inside each lake.
 *
 * The opening comes first: it drops a peak only a pixel or two across, which is an artefact of the
 * raster, and leaves anything wider (a hump, a shelf edge) at its full height. Three small means
 * then take the pixel edges off what is left, reaching about 30 m. Water outside a narrow channel is not a neighbour, so
 * a channel one pixel wide keeps its score.
 */
export function smoothWithinLakes(score: Grid, owner: OwnerIndex): Grid {
  return averageWithinLakes(withinLake(withinLake(score, owner, least), owner, most), owner);
}

/**
 * Average over the water a smoothed score covers. The signals behind a score go through it too: read
 * at one pixel they can contradict it, as on a bank where the good depth begins a pixel further out.
 */
export function averageWithinLakes(values: Grid, owner: OwnerIndex): Grid {
  let grid = values;
  for (let pass = 0; pass < 3; pass++) grid = withinLake(grid, owner, mean);
  return grid;
}

/**
 * The heatmap's colours. Low water fades out entirely so the lake, its contours and the labels stay
 * readable, and the hot end stops at burnt orange: strong red is what the map uses for danger. The
 * last twentieth deepens fast, so the very best water stands out from the merely good.
 */
export const HEAT_STOPS: readonly { readonly at: number; readonly color: Rgba }[] = [
  { at: 0.2, color: [186, 234, 206, 0] },
  { at: 0.45, color: [206, 236, 184, 56] },
  { at: 0.64, color: [252, 232, 128, 142] },
  { at: 0.8, color: [255, 205, 66, 200] },
  { at: 0.91, color: [246, 158, 38, 230] },
  { at: 0.96, color: [232, 124, 22, 242] },
  { at: 1, color: [222, 86, 8, 247] },
];

/** Colour for a heat, interpolated; transparent for nodata and for low water. */
export function heatColor(heat: number): Rgba {
  if (!(heat > HEAT_STOPS[0]!.at)) return [0, 0, 0, 0];
  const above = HEAT_STOPS.findIndex((stop) => heat <= stop.at);
  if (above < 0) return HEAT_STOPS.at(-1)!.color;
  const from = HEAT_STOPS[above - 1]!;
  const to = HEAT_STOPS[above]!;
  const t = (heat - from.at) / (to.at - from.at);
  const mix = (k: 0 | 1 | 2 | 3) => Math.round(from.color[k] + (to.color[k] - from.color[k]) * t);
  return [mix(0), mix(1), mix(2), mix(3)];
}

/** The ramp in equal steps from low to high, for a legend bar. */
export function heatRamp(steps = 16): Rgba[] {
  const low = HEAT_STOPS[0]!.at;
  return Array.from({ length: steps }, (_, i) => heatColor(low + ((i + 0.5) / steps) * (1 - low)));
}

export function renderHeat(heat: Grid): Uint8ClampedArray {
  const out = new Uint8ClampedArray(heat.width * heat.height * 4);
  for (let i = 0; i < heat.data.length; i++) out.set(heatColor(heat.data[i]!), i * 4);
  return out;
}

/**
 * The heat at twice the resolution, cut to the lake's own outline.
 *
 * Values are interpolated between the derived pixels; the shoreline is not interpolated but drawn
 * again from the polygon (`water`), which is where the coarse raster shows its steps. Water the
 * coarse raster missed, such as a narrow channel, takes the nearest value within two pixels.
 */
export function refineHeat(
  heat: Grid,
  water: { readonly width: number; readonly height: number; readonly data: Uint8Array },
): Grid {
  let filled = heat;
  for (let pass = 0; pass < 2; pass++) {
    const next = createGrid(heat.width, heat.height, heat.cellSizeM);
    next.data.set(filled.data);
    for (let y = 0; y < heat.height; y++) {
      for (let x = 0; x < heat.width; x++) {
        const i = y * heat.width + x;
        if (Number.isFinite(filled.data[i]!)) continue;
        let sum = 0;
        let count = 0;
        for (let ny = Math.max(0, y - 1); ny <= Math.min(heat.height - 1, y + 1); ny++) {
          for (let nx = Math.max(0, x - 1); nx <= Math.min(heat.width - 1, x + 1); nx++) {
            const value = filled.data[ny * heat.width + nx]!;
            if (!Number.isFinite(value)) continue;
            sum += value;
            count++;
          }
        }
        if (count > 0) next.data[i] = sum / count;
      }
    }
    filled = next;
  }

  const scale = water.width / heat.width;
  const out = createGrid(water.width, water.height, heat.cellSizeM / scale);
  for (let y = 0; y < water.height; y++) {
    const fy = Math.max(0, Math.min(heat.height - 1, (y + 0.5) / scale - 0.5));
    const y0 = Math.floor(fy);
    const y1 = Math.min(heat.height - 1, y0 + 1);
    for (let x = 0; x < water.width; x++) {
      if (water.data[y * water.width + x] !== 1) continue;
      const fx = Math.max(0, Math.min(heat.width - 1, (x + 0.5) / scale - 0.5));
      const x0 = Math.floor(fx);
      const x1 = Math.min(heat.width - 1, x0 + 1);
      const corners = [
        [x0, y0, (1 - (fx - x0)) * (1 - (fy - y0))],
        [x1, y0, (fx - x0) * (1 - (fy - y0))],
        [x0, y1, (1 - (fx - x0)) * (fy - y0)],
        [x1, y1, (fx - x0) * (fy - y0)],
      ] as const;
      // Derived water first. A filled-in pixel is the mean of what surrounds it, which on a thin
      // headland is the water on both sides of it.
      for (const source of [heat, filled]) {
        let sum = 0;
        let weights = 0;
        for (const [cx, cy, w] of corners) {
          const value = source.data[cy * heat.width + cx]!;
          if (!Number.isFinite(value)) continue;
          sum += value * w;
          weights += w;
        }
        if (weights === 0) continue;
        out.data[y * water.width + x] = sum / weights;
        break;
      }
    }
  }
  return out;
}
