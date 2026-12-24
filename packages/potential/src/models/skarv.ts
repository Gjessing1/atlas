/**
 * The cormorant model (docs/FISH-HUNT-ENGINE.md § "Skarv").
 *
 * It ranks **the water's edge**: skerries, islets and shores where storskarv or toppskarv are
 * likely to rest, and to pass on the way to water they can fish. Both dive to the bottom for food
 * and then sit on a rock to dry, so the two things that matter are somewhere to sit and a bottom
 * within reach nearby.
 *
 * Like the shore fishing model it measures at the waterline and carries the value over a strip, so
 * a pixel is never ranked by how far out it lies. Unlike that model a skerry counts as a place, not
 * only as structure: it is the first place to look for these birds.
 *
 * Nothing here knows where the birds are today, and nothing here is a rule about hunting. The rules
 * are in `skarvRules.ts` and in the adapter.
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
import { membership, proximityField, shorelineStructure } from '../signals.js';
import type { SkarvSignalKey, SkarvSpecies } from '../species.js';
import { signalMeta } from '../species.js';
import {
  CHART_DRYING,
  CHART_LAND,
  CHART_ROCK,
  CHART_SEA,
  findIslets,
  narrowsAt,
  SHORE_STRIP_M,
  type SeaChart,
} from './shore.js';

/** How far from a resting place its fishing water is looked for. */
export const SKARV_FEEDING_M = 400;

const STRUCTURE_RADIUS_M = 200;
const SHORE_MEASURE_BAND_M = 30;
/** Neighbouring stretches are averaged over this, so one jagged pixel is not a place. */
const ALONG_SHORE_M = 40;

export interface SkarvInputs {
  readonly width: number;
  readonly height: number;
  readonly cellSizeM: number;
  readonly chart: SeaChart;
}

export interface SkarvSurface {
  readonly score: Grid;
  readonly terms: CombineTerm[];
  /** Water along any shore, skerries included: what the surface can score. */
  readonly strip: Mask;
  readonly sea: Mask;
}

/** The sentence one signal contributes; used by the model and by the persisted card. */
export function describeSkarvSignal(
  key: SkarvSignalKey,
  value: number,
  species: SkarvSpecies,
): string {
  const strength = value >= 0.75 ? 'clear' : value >= 0.4 ? 'moderate' : 'slight';
  switch (key) {
    case 'skarv-rest':
      return value > 0.05
        ? `skerries or rocks to rest on ${value >= 0.75 ? 'right here' : value >= 0.4 ? 'close by' : 'a little way off'}`
        : 'no skerries or rocks to rest on nearby';
    case 'skarv-depth': {
      const { peakMin, peakMax } = species.depthBandM;
      return `${Math.round(value * 100)} % of the water within ${SKARV_FEEDING_M} m suits its diving depth, about ${peakMin}–${peakMax} m`;
    }
    case 'sea-point':
      return value > 0.05
        ? `a ${strength} point that birds round close to land`
        : 'a straight or sheltered shoreline';
    case 'sea-narrows':
      return value > 0.05
        ? `a ${strength} narrows that gathers birds passing between open waters`
        : 'no narrows here to gather passing birds';
  }
}

/** How well a depth area suits the dive, over its whole charted range. */
function suits(minM: number, maxM: number, species: SkarvSpecies): number {
  const deep = Number.isFinite(maxM) ? maxM : minM;
  const band = species.depthBandM;
  return (
    (membership(minM, band) + membership((minM + deep) / 2, band) + membership(deep, band)) / 3
  );
}

export function skarvSurface(inputs: SkarvInputs, species: SkarvSpecies): SkarvSurface {
  const { width, height, cellSizeM, chart } = inputs;
  const mask = () => createMask(width, height, cellSizeM);
  const grid = () => createGrid(width, height, cellSizeM);

  const sea = mask();
  const land = mask();
  const dry = mask();
  const diveable = grid();
  for (let i = 0; i < chart.kind.length; i++) {
    const kind = chart.kind[i];
    if (kind === CHART_SEA || kind === CHART_DRYING) {
      sea.data[i] = 1;
      diveable.data[i] = kind === CHART_DRYING ? 0 : suits(chart.minM[i]!, chart.maxM[i]!, species);
    } else if (kind === CHART_LAND) {
      land.data[i] = 1;
      dry.data[i] = 1;
    } else if (kind === CHART_ROCK) dry.data[i] = 1;
  }

  const resting = findIslets(land);
  for (let i = 0; i < resting.data.length; i++) {
    if (chart.kind[i] === CHART_ROCK) resting.data[i] = 1;
  }

  const toDry = distanceToMask(dry);
  const strip = mask();
  const bank = mask();
  let hasBank = false;
  for (let i = 0; i < sea.data.length; i++) {
    if (sea.data[i] !== 1 || !(toDry.data[i]! <= SHORE_STRIP_M)) continue;
    strip.data[i] = 1;
    if (toDry.data[i]! <= cellSizeM * 1.5) {
      bank.data[i] = 1;
      hasBank = true;
    }
  }
  if (!hasBank) return { score: grid(), terms: [], strip, sea };

  const window = Math.max(1, Math.round(ALONG_SHORE_M / cellSizeM));
  /** Read a field at the waterline, even it out along the shore, and carry it over the strip. */
  const atWaterline = (field: Grid): Grid =>
    applyMask(fillNearest(applyMask(focalMean(applyMask(field, bank), window), bank)), strip);

  const narrows = grid();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (bank.data[i] === 1) narrows.data[i] = narrowsAt(inputs, sea, toDry, x, y);
    }
  }
  const fields: Record<SkarvSignalKey, Grid> = {
    'skarv-rest': proximityField(resting, { halfDistanceM: 120, maxDistanceM: 500 }),
    'skarv-depth': focalMean(diveable, Math.max(1, Math.round(SKARV_FEEDING_M / cellSizeM))),
    'sea-point': shorelineStructure(sea, {
      radiusM: STRUCTURE_RADIUS_M,
      shoreBandM: SHORE_MEASURE_BAND_M,
    }).headlands,
    'sea-narrows': narrows,
  };
  const terms = (Object.keys(fields) as SkarvSignalKey[]).map((key): CombineTerm => ({
    key,
    label: signalMeta(key)?.label ?? key,
    weight: species.weights[key],
    grid: atWaterline(fields[key]),
    describe: (value) => describeSkarvSignal(key, value, species),
  }));
  // One stretch of shore is one value; this breaks the tie towards the waterline.
  const score = mapValues(
    applyMask(combine(terms), strip),
    (v, x, y) => v * (1 - 0.01 * (toDry.data[y * width + x]! / SHORE_STRIP_M)),
  );
  return { score, terms, strip, sea };
}
