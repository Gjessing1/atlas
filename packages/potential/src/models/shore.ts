/**
 * The shore fishing model (docs/FISH-HUNT-ENGINE.md § "Shore fishing potential").
 *
 * **A score belongs to a place to stand, not to a pixel of water.** Every signal is measured at the
 * shoreline from what one cast reaches, then carried out over the castable strip. Scoring each water
 * pixel by its own depth would rank "how far out am I", and give a featureless straight shore a
 * standout it does not have.
 *
 * Depth comes from the sea chart's depth areas, each a polygon between two contours. A ray from the
 * shore meets those contours at known distances, which is as much as the chart says; the depth
 * between two of them is a straight line, never a sounding.
 *
 * Nothing here measures current. The national model is an 800 m grid, so a sound narrower than one
 * of its cells is invisible to it; the shape of the channel stands in for it and says so.
 */
import type { CombineTerm, Grid, Mask } from '../raster.js';
import {
  applyMask,
  combine,
  createGrid,
  createMask,
  distanceToMask,
  fillNearest,
  focalMean,
  mapValues,
} from '../raster.js';
import type { Band } from '../signals.js';
import { membership, proximityField, shorelineStructure } from '../signals.js';
import type { SeaSignalKey, SeaSpecies } from '../species.js';
import { SEA_SIGNALS } from '../species.js';

/** What the sea chart says a pixel is. */
export const CHART_UNKNOWN = 0;
export const CHART_LAND = 1;
/** Dries at low water: depth 0, and a cast can cross it. */
export const CHART_DRYING = 2;
export const CHART_SEA = 3;
/** A rock too small to be mapped as land. */
export const CHART_ROCK = 4;

/** What one cast is taken to reach. */
export const SHORE_CAST_M = 60;

/** How far out the surface is drawn, so the strip is still visible at z11. */
export const SHORE_STRIP_M = 80;

/** Land smaller than this is a skerry: structure for the fish, not a place to walk to. */
export const ISLET_MAX_M2 = 10_000;

/** How far past a cast a ray looks for the next contour, to interpolate towards. */
const LOOKAHEAD_M = 300;

/** Two contours closer than this are a cliff; the raster cannot place them any finer. */
const MIN_RUN_M = 20;

const STRUCTURE_RADIUS_M = 150;
const SHORE_MEASURE_BAND_M = 30;
/** Neighbouring casting positions are averaged over this, so one jagged pixel is not a spot. */
const ALONG_SHORE_M = 40;

/** Directions a cast is tried in, clockwise from north. */
export const CAST_LABELS = [
  'north',
  'north-northeast',
  'northeast',
  'east-northeast',
  'east',
  'east-southeast',
  'southeast',
  'south-southeast',
  'south',
  'south-southwest',
  'southwest',
  'west-southwest',
  'west',
  'west-northwest',
  'northwest',
  'north-northwest',
] as const;

const RAYS = CAST_LABELS.map((_, i) => {
  const angle = (i * 2 * Math.PI) / CAST_LABELS.length;
  return [Math.sin(angle), -Math.cos(angle)] as const;
});

/** Steepest bottom inside a cast, in percent. 5 % is a beach, 40 % a proper marbakke. */
export const SEA_DROP_PERCENT: Band = { min: 4, peakMin: 40, peakMax: 1000, max: 1001 };

/** Width of a sound that tide has to squeeze through. */
const NARROWS_WIDTH_M: Band = { min: 10, peakMin: 30, peakMax: 150, max: 380 };
const NARROWS_AXIS_M = 600;

/** The sea chart on the derive raster. */
export interface SeaChart {
  /** `CHART_*` per pixel. */
  readonly kind: Uint8Array;
  /** Shallow and deep contour of the depth area a sea pixel lies in; NaN off the sea. */
  readonly minM: Float32Array;
  readonly maxM: Float32Array;
}

export interface ShoreInputs {
  readonly width: number;
  readonly height: number;
  readonly cellSizeM: number;
  readonly chart: SeaChart;
  /** River mouths on the shore, with 0..1 size; null when the network did not answer. */
  readonly inflow: Grid | null;
}

export interface ShoreSurface {
  readonly score: Grid;
  readonly terms: CombineTerm[];
  /** Water within reach of a shore someone can stand on. */
  readonly strip: Mask;
  /** Sea and drying ground. */
  readonly sea: Mask;
  /** Index into `CAST_LABELS` of the best cast, over the strip. */
  readonly castBearing: Grid;
  /** Charted depth that cast reaches, in metres, over the strip. */
  readonly castDepthM: Grid;
  /** The strip beside skerries only. */
  readonly isletStrip: Mask;
}

const LABELS = new Map<string, string>(SEA_SIGNALS.map((s) => [s.key, s.label]));

function strength(value: number): string {
  return value >= 0.75 ? 'clear' : value >= 0.4 ? 'moderate' : 'slight';
}

/** The sentence one signal contributes; used by the model and by the persisted card. */
export function describeSeaSignal(key: SeaSignalKey, value: number, species: SeaSpecies): string {
  switch (key) {
    case 'sea-drop': {
      if (value < 0.05) return 'the charted bottom is close to flat within a cast';
      const { min, peakMin } = SEA_DROP_PERCENT;
      const run = Math.max(2, Math.round(100 / (min + value * (peakMin - min))));
      return value >= 0.99
        ? 'a steep drop-off within a cast: the charted bottom falls 1 m in 2–3 m or faster'
        : `the charted bottom falls about 1 m in ${run} m within a cast`;
    }
    case 'sea-depth': {
      const { peakMin, peakMax } = species.depthBandM;
      return `${Math.round(value * 100)} % of the water within a cast is at the holding depth, about ${peakMin}–${peakMax} m`;
    }
    case 'sea-narrows':
      return value > 0.05
        ? `a ${strength(value)} narrows that squeezes the tide, read from the shape of the sound, not from a measured current`
        : 'no narrows here to speed up the tide';
    case 'sea-point':
      return value > 0.05
        ? `a ${strength(value)} point, where current breaks and leaves an eddy`
        : 'a straight or sheltered shoreline';
    case 'sea-bay':
      return value > 0.05 ? `a ${strength(value)} bay` : 'an open shoreline';
    case 'sea-skerry':
      return value > 0.05
        ? `skerries or rocks ${value >= 0.75 ? 'right beside it' : value >= 0.4 ? 'within a cast' : 'a little way off'}`
        : 'no skerries within reach';
    case 'sea-inflow':
      return value > 0.05
        ? `a ${strength(value)} influence from a river or stream running out here`
        : 'no river or larger stream runs out nearby';
  }
}

interface Cast {
  readonly bearing: number;
  readonly dropPercent: number;
  readonly depthM: number;
  readonly bandShare: number;
}

/** Everything a cast from one shoreline pixel reaches, or null when no ray gets clear of land. */
function castFrom(inputs: ShoreInputs, x0: number, y0: number, band: Band): Cast | null {
  const { width, height, cellSizeM, chart } = inputs;
  const castSteps = Math.max(2, Math.round(SHORE_CAST_M / cellSizeM));
  const maxSteps = Math.max(castSteps, Math.round(LOOKAHEAD_M / cellSizeM));
  let best = { bearing: 0, dropPercent: -1, depthM: 0 };
  let inBand = 0;
  let seen = 0;

  RAYS.forEach(([dx, dy], bearing) => {
    // Contour crossings along the ray: the waterline is 0 m at the caster's feet.
    const distances = [0];
    const depths = [0];
    let reach = 0;
    let floor = 0;
    for (let step = 0; step <= maxSteps; step++) {
      const x = Math.round(x0 + dx * step);
      const y = Math.round(y0 + dy * step);
      if (x < 0 || y < 0 || x >= width || y >= height) break;
      const i = y * width + x;
      const kind = chart.kind[i];
      if (kind !== CHART_SEA && kind !== CHART_DRYING) break;
      const min = kind === CHART_DRYING ? 0 : Math.max(0, chart.minM[i]!);
      if (step <= castSteps) reach = step;
      if (min !== floor) {
        // Going down, the shallow side of the new area is the contour just crossed; going up,
        // it is the deep side.
        distances.push((step + 0.5) * cellSizeM);
        depths.push(min > floor ? min : Math.min(floor, Math.max(0, chart.maxM[i]!)));
        floor = min;
        if (step > castSteps) break;
      }
    }
    if (reach < 2) return;

    let drop = 0;
    let deepest = 0;
    for (let b = 1; b < distances.length; b++) {
      if (distances[b]! > SHORE_CAST_M + cellSizeM) break;
      for (let a = 0; a < b; a++) {
        const run = Math.max(MIN_RUN_M, distances[b]! - distances[a]!);
        drop = Math.max(drop, ((depths[b]! - depths[a]!) / run) * 100);
      }
    }
    for (let step = 1; step <= reach; step++) {
      const at = (step + 0.5) * cellSizeM;
      let next = distances.findIndex((d) => d > at);
      // Past the last contour the chart only says "at least this deep".
      const depth =
        next < 0
          ? depths.at(-1)!
          : depths[--next]! +
            ((depths[next + 1]! - depths[next]!) * (at - distances[next]!)) /
              (distances[next + 1]! - distances[next]!);
      deepest = Math.max(deepest, depth);
      inBand += membership(depth, band);
      seen++;
    }
    // A shore with no contour in reach still slopes towards the next one.
    drop = Math.max(drop, (deepest / Math.max(MIN_RUN_M, (reach + 0.5) * cellSizeM)) * 100);
    if (drop > best.dropPercent) best = { bearing, dropPercent: drop, depthM: deepest };
  });
  return seen > 0 && best.dropPercent >= 0 ? { ...best, bandShare: inBand / seen } : null;
}

/**
 * How strongly the water at a shoreline pixel is a **narrows**: a short crossing whose channel opens
 * out at both ends. The second half is what tells a sound from a bay, which is as narrow but has
 * nowhere for the tide to go, and from a long even fjord arm, which squeezes nothing.
 */
export function narrowsAt(
  inputs: Pick<ShoreInputs, 'width' | 'height' | 'cellSizeM'>,
  sea: Mask,
  toDry: Grid,
  x0: number,
  y0: number,
  /** Widths and reach for the water in question; a lake's narrows are smaller than a sound. */
  size: {
    readonly widthM: Band;
    readonly axisM: number;
    /**
     * Try every ray about as short as the shortest, and keep the best. In a narrow channel several
     * rays cross in the same number of pixels, and the slanted ones look along the bank.
     */
    readonly tryTies?: boolean;
  } = {
    widthM: NARROWS_WIDTH_M,
    axisM: NARROWS_AXIS_M,
  },
): number {
  const { width, height, cellSizeM } = inputs;
  const water = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && sea.data[y * width + x] === 1;

  // Which way is out: towards the water in a small window.
  let ox = 0;
  let oy = 0;
  for (let dy = -4; dy <= 4; dy++) {
    for (let dx = -4; dx <= 4; dx++) {
      if (!water(x0 + dx, y0 + dy)) continue;
      ox += dx;
      oy += dy;
    }
  }
  const length = Math.hypot(ox, oy);
  if (length === 0) return 0;

  const maxCross = Math.ceil(size.widthM.max / cellSizeM);
  let crossing = Infinity;
  let ray: readonly [number, number] | null = null;
  const crossings: { readonly step: number; readonly ray: readonly [number, number] }[] = [];
  for (const [dx, dy] of RAYS) {
    if ((dx * ox + dy * oy) / length < 0.75) continue;
    const limit = size.tryTies ? crossing + 2 : crossing;
    for (let step = 1; step < Math.min(maxCross, limit); step++) {
      const x = Math.round(x0 + dx * step);
      const y = Math.round(y0 + dy * step);
      if (x < 0 || y < 0 || x >= width || y >= height) break;
      if (sea.data[y * width + x] === 1) continue;
      crossings.push({ step, ray: [dx, dy] });
      if (step < crossing) {
        crossing = step;
        ray = [dx, dy];
      }
      break;
    }
  }
  if (!ray) return 0;
  const narrow = membership(crossing * cellSizeM, size.widthM);
  if (narrow === 0) return 0;

  const axisSteps = Math.round(size.axisM / cellSizeM);
  const widest = (sign: number, along: readonly [number, number]) => {
    const mx = x0 + (along[0] * crossing) / 2;
    const my = y0 + (along[1] * crossing) / 2;
    let max = 0;
    for (let step = 1; step <= axisSteps; step++) {
      const x = Math.round(mx - sign * along[1] * step);
      const y = Math.round(my + sign * along[0] * step);
      if (!water(x, y)) break;
      max = Math.max(max, toDry.data[y * width + x]!);
    }
    return max;
  };
  const tried = size.tryTies
    ? crossings.filter(({ step }) => step <= crossing + 1).map((c) => c.ray)
    : [ray];
  const opens =
    Math.max(...tried.map((along) => Math.min(widest(1, along), widest(-1, along)))) /
    ((crossing * cellSizeM) / 2);
  return narrow * Math.max(0, Math.min(1, (opens - 1.3) / 1.2));
}

/** Land pixels belonging to skerries: components under `ISLET_MAX_M2` wholly inside the raster. */
export function findIslets(land: Mask): Mask {
  const { width, height, cellSizeM } = land;
  const islets = createMask(width, height, cellSizeM);
  const seen = new Uint8Array(land.data.length);
  const maxCells = ISLET_MAX_M2 / (cellSizeM * cellSizeM);
  const stack: number[] = [];
  for (let start = 0; start < land.data.length; start++) {
    if (land.data[start] !== 1 || seen[start]) continue;
    seen[start] = 1;
    stack.push(start);
    const cells: number[] = [];
    let count = 0;
    let atEdge = false;
    while (stack.length > 0) {
      const i = stack.pop()!;
      count++;
      if (count <= maxCells) cells.push(i);
      const x = i % width;
      const y = (i - x) / width;
      if (x === 0 || y === 0 || x === width - 1 || y === height - 1) atEdge = true;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const n = ny * width + nx;
          if (land.data[n] !== 1 || seen[n]) continue;
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
    if (count <= maxCells && !atEdge) for (const i of cells) islets.data[i] = 1;
  }
  return islets;
}

/** The shore surface for one target. */
export function shoreSurface(inputs: ShoreInputs, species: SeaSpecies): ShoreSurface {
  const { width, height, cellSizeM, chart } = inputs;
  const mask = () => createMask(width, height, cellSizeM);
  const grid = () => createGrid(width, height, cellSizeM);

  const sea = mask();
  const land = mask();
  const rocks = mask();
  for (let i = 0; i < chart.kind.length; i++) {
    const kind = chart.kind[i];
    if (kind === CHART_SEA || kind === CHART_DRYING) sea.data[i] = 1;
    else if (kind === CHART_LAND) land.data[i] = 1;
    else if (kind === CHART_ROCK) rocks.data[i] = 1;
  }
  const islets = findIslets(land);
  const shoreLand = mask();
  const skerries = mask();
  const dry = mask();
  for (let i = 0; i < land.data.length; i++) {
    shoreLand.data[i] = land.data[i] === 1 && islets.data[i] === 0 ? 1 : 0;
    skerries.data[i] = islets.data[i] === 1 || rocks.data[i] === 1 ? 1 : 0;
    dry.data[i] = land.data[i] === 1 || rocks.data[i] === 1 ? 1 : 0;
  }

  const toShore = distanceToMask(shoreLand);
  const toSkerry = distanceToMask(skerries);
  const toDry = distanceToMask(dry);
  const strip = mask();
  const isletStrip = mask();
  for (let i = 0; i < sea.data.length; i++) {
    if (sea.data[i] !== 1) continue;
    if (toShore.data[i]! <= SHORE_STRIP_M) strip.data[i] = 1;
    else if (toSkerry.data[i]! <= SHORE_STRIP_M) isletStrip.data[i] = 1;
  }

  const weights = species.weights;
  const drop = grid();
  const depth = grid();
  const narrows = grid();
  const bearing = grid();
  const reached = grid();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      // Within 1.5 pixels of land: the water at the caster's feet.
      if (strip.data[i] !== 1 || toShore.data[i]! > cellSizeM * 1.5) continue;
      const cast = castFrom(inputs, x, y, species.depthBandM);
      if (!cast) continue;
      drop.data[i] = membership(cast.dropPercent, SEA_DROP_PERCENT);
      depth.data[i] = cast.bandShare;
      bearing.data[i] = cast.bearing;
      reached.data[i] = cast.depthM;
      if (weights['sea-narrows']) narrows.data[i] = narrowsAt(inputs, sea, toDry, x, y);
    }
  }

  const window = Math.max(1, Math.round(ALONG_SHORE_M / cellSizeM));
  const hasShore = drop.data.some(Number.isFinite);
  /** A value measured at the bank, carried out over the water in front of it. */
  const carry = (field: Grid) => (hasShore ? applyMask(fillNearest(field), strip) : field);
  const smooth = (field: Grid) => {
    const mean = focalMean(field, window);
    return carry(
      mapValues(field, (v, x, y) => (Number.isFinite(v) ? mean.data[y * width + x]! : v)),
    );
  };

  const terms: CombineTerm[] = [];
  const add = (key: SeaSignalKey, make: () => Grid | null) => {
    const weight = weights[key];
    if (!weight || !hasShore) return;
    const field = make();
    if (!field) return;
    terms.push({
      key,
      label: LABELS.get(key) ?? key,
      weight,
      grid: field,
      describe: (value) => describeSeaSignal(key, value, species),
    });
  };
  /** A field that exists everywhere, read at the bank so it cannot encode distance from it. */
  const atShore = (field: Grid) =>
    carry(mapValues(field, (v, x, y) => (Number.isFinite(drop.data[y * width + x]!) ? v : NaN)));

  add('sea-drop', () => smooth(drop));
  add('sea-depth', () => smooth(depth));
  add('sea-narrows', () => smooth(narrows));
  const shape =
    hasShore && (weights['sea-point'] || weights['sea-bay'])
      ? shorelineStructure(sea, { radiusM: STRUCTURE_RADIUS_M, shoreBandM: SHORE_MEASURE_BAND_M })
      : null;
  add('sea-point', () => atShore(shape!.headlands));
  add('sea-bay', () => atShore(shape!.coves));
  add('sea-skerry', () =>
    atShore(proximityField(skerries, { halfDistanceM: 60, maxDistanceM: 250 })),
  );
  add('sea-inflow', () => (inputs.inflow ? atShore(inputs.inflow) : null));

  // The strip in front of one casting position is one value; this breaks the tie towards the
  // bank, so a numbered spot sits where someone stands. Too small to look like structure.
  const score =
    terms.length > 0
      ? mapValues(
          applyMask(combine(terms), strip),
          (v, x, y) => v * (1 - 0.01 * (toShore.data[y * width + x]! / SHORE_STRIP_M)),
        )
      : grid();
  return {
    score,
    terms,
    strip,
    sea,
    castBearing: carry(bearing),
    castDepthM: carry(reached),
    isletStrip,
  };
}
