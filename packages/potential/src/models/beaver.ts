/**
 * The beaver dam-habitat model (design in docs/FISH-HUNT-ENGINE.md
 * § "Beaver dam habitat").
 *
 * It ranks **reaches of channel**, not ground: a beaver dams a stream it can
 * hold back, next to wood it can carry. The shape is BRAT's (the Beaver
 * Restoration Assessment Tool): riparian wood in a 30 m and a 100 m buffer, a
 * grade a dam survives on, and a stream small enough to dam at all.
 *
 * Two limits are part of the design and must be said wherever the score is:
 *
 * - **Dams only.** A large river is good beaver water — they den in its banks —
 *   but nothing here can see a den, so a river too big to dam is left unscored
 *   rather than scored low.
 * - **The feeding band is finer than the map.** Most felling happens within
 *   about 10 m of the water, which is one pixel of this raster and less than one
 *   of SR16's, and SR16 names only a stand's *dominant* species. An alder fringe
 *   below a spruce slope is therefore invisible here.
 */
import type { CombineTerm, Grid, Mask } from '../raster.js';
import {
  applyMask,
  combine,
  createGrid,
  createMask,
  distanceTransform,
  fillNearest,
  focalMean,
} from '../raster.js';
import type { Band } from '../signals.js';
import { membershipGrid } from '../signals.js';
import type { BeaverMode, BeaverSignalKey } from '../species.js';
import { BEAVER_SIGNALS } from '../species.js';
import { AR5_FOREST, AR5_WATER, SR16_DECIDUOUS } from './hunt.js';

/** Above this grade a dam does not hold: a hard stop, not the end of a slope. */
export const DAM_MAX_GRADIENT_PERCENT = 23;

/**
 * Water-surface grade a dam holds on, in percent. Dead-flat water can be dammed
 * but floods wide for little depth; above a few percent each dam holds back
 * less and washes out more often.
 */
export const DAM_GRADIENT_PERCENT: Band = {
  min: -1,
  peakMin: 0.3,
  peakMax: 6,
  max: DAM_MAX_GRADIENT_PERCENT,
};

/**
 * Stream size on the shared 0..1 magnitude scale (Strahler order bounded by
 * catchment discharge). Second- and third-order streams peak; a first-order one
 * scores half because it may run dry; order five and up is out of the band, and
 * the model does not score it.
 */
export const DAM_STREAM_SIZE: Band = { min: -0.15, peakMin: 0.15, peakMax: 0.36, max: 0.65 };

/** The two riparian buffers, measured out from the channel. */
export const WOOD_NEAR_M = 30;
export const WOOD_FAR_M = 100;

/** How far from the channel the reach is drawn: wide enough to see and to tap. */
const REACH_HALF_WIDTH_M = 40;

/**
 * Deciduous share, in either buffer, below which a reach has no mapped wood to
 * speak of. Used only
 * to decide whether the *whole area* can be ranked: with none anywhere, the
 * ranking would rest on grade and size and call bare spruce water prime.
 */
const MAPPED_WOOD_MIN = 0.1;

export interface BeaverInputs {
  /** Real channels only, as for the river model. */
  readonly channel: Mask;
  /** Along-channel grade in percent, on the channel; null without elevation. */
  readonly gradientPercent: Grid | null;
  /** 0..1 stream size, on the channel. */
  readonly magnitude: Grid | null;
  /** Lake interiors: water already standing needs no dam, and none is scored. */
  readonly lakes: Mask;
  /** AR5 `artype`: tells treeless ground from forest SR16 does not describe. */
  readonly landCover: Grid | null;
  /** SR16 `SRRTRESLAG`. */
  readonly treeSpecies: Grid | null;
}

export interface BeaverSurface {
  readonly score: Grid;
  readonly terms: CombineTerm[];
  /**
   * Every pixel whose nearest channel has a grade and size a dam can hold,
   * whatever grows beside it. The caller measures channel length against this,
   * because a reach is reported in kilometres and never as an area.
   */
  readonly capable: Mask;
  readonly notes: string[];
}

const LABELS = new Map(BEAVER_SIGNALS.map((s) => [s.key as BeaverSignalKey, s.label]));

function woodAmount(share: number): string {
  return share >= 0.6 ? 'mostly' : share >= 0.25 ? 'partly' : 'only a little';
}

/** The sentence one signal contributes, re-derivable from its persisted value. */
export function describeBeaverSignal(key: BeaverSignalKey, value: number): string {
  switch (key) {
    case 'wood-near':
    case 'wood-far': {
      const reach = key === 'wood-near' ? WOOD_NEAR_M : WOOD_FAR_M;
      return value > 0.02
        ? `${woodAmount(value)} deciduous stands within about ${reach} m of the water`
        : `no deciduous stand mapped within about ${reach} m — a narrow fringe would not show`;
    }
    case 'dam-gradient':
      return value >= 0.75
        ? 'a gentle grade that a dam holds on'
        : value >= 0.35
          ? 'steeper than ideal, but a dam can hold'
          : 'steep water, where a dam rarely lasts';
    case 'dam-size':
      return value >= 0.75
        ? 'a stream small enough to dam and large enough to keep running'
        : 'near the edge of the stream size beavers dam — very small, or getting large';
  }
}

/**
 * 1 where deciduous wood dominates, 0 where something else is known to, nodata
 * where nobody can say.
 *
 * SR16 is silent both on a field and in forest it could not classify. AR5 tells
 * the two apart, and without that a lone birch copse in farmland would read as
 * a fully wooded bank, because the mean skips nodata.
 */
function deciduousGrid(treeSpecies: Grid, landCover: Grid | null): Grid {
  // A loop, not `mapValues`, which leaves nodata alone: the nodata pixels are
  // exactly the ones AR5 has to be asked about.
  const out = createGrid(treeSpecies.width, treeSpecies.height, treeSpecies.cellSizeM);
  for (let i = 0; i < out.data.length; i++) {
    const species = treeSpecies.data[i]!;
    if (Number.isFinite(species)) {
      out.data[i] = species === SR16_DECIDUOUS ? 1 : 0;
      continue;
    }
    const cover = landCover ? landCover.data[i]! : Number.NaN;
    if (!Number.isFinite(cover)) continue;
    if (!AR5_FOREST.includes(cover) && !AR5_WATER.includes(cover)) out.data[i] = 0;
  }
  return out;
}

/** Rank the dam-capable reaches of one area. */
export function beaverSurface(inputs: BeaverInputs, opts: { mode: BeaverMode }): BeaverSurface {
  const { channel, lakes } = inputs;
  const { width, height, cellSizeM } = channel;
  const capable = createMask(width, height, cellSizeM);
  const notes: string[] = [];
  const refuse = (...reasons: string[]): BeaverSurface => ({
    score: createGrid(width, height, cellSizeM),
    terms: [],
    capable,
    notes: reasons,
  });

  if (!inputs.gradientPercent) {
    return refuse('No elevation here, so there is no telling where a dam would hold.');
  }
  if (!inputs.treeSpecies) {
    return refuse('No tree-species map here, so the wood beside the water could not be read.');
  }

  const gradient = fillNearest(inputs.gradientPercent);
  const size = inputs.magnitude
    ? membershipGrid(fillNearest(inputs.magnitude), DAM_STREAM_SIZE)
    : null;
  let steep = 0;
  let large = 0;
  let any = false;
  for (let i = 0; i < capable.data.length; i++) {
    if (lakes.data[i] === 1) continue;
    const grade = gradient.data[i]!;
    const onChannel = channel.data[i] === 1;
    if (!(grade <= DAM_MAX_GRADIENT_PERCENT)) {
      if (onChannel) steep++;
      continue;
    }
    if (size && size.data[i] === 0) {
      if (onChannel) large++;
      continue;
    }
    capable.data[i] = 1;
    any ||= onChannel;
  }
  if (steep > 0) {
    notes.push(
      `Water steeper than ${DAM_MAX_GRADIENT_PERCENT} % is left unscored: no dam holds there.`,
    );
  }
  if (large > 0) {
    notes.push(
      'Rivers too large to dam are left unscored. Beavers den in their banks, which this does not model.',
    );
  }
  if (!any) {
    return refuse('No stream here has both a grade and a size that beavers dam.', ...notes);
  }

  // The buffers are read at the channel and carried out to the bank from there.
  // Read at every drawn pixel instead, the window would slide away from the
  // water and score how far out the pixel is rather than what the reach offers.
  const wood = deciduousGrid(inputs.treeSpecies, inputs.landCover);
  const { nearest, distanceM } = distanceTransform(channel);
  const buffer = (radiusM: number): Grid => {
    const share = focalMean(wood, Math.max(1, Math.round(radiusM / cellSizeM)));
    const out = createGrid(width, height, cellSizeM);
    for (let i = 0; i < out.data.length; i++) {
      const source = nearest[i]!;
      if (source >= 0) out.data[i] = share.data[source]!;
    }
    return out;
  };
  const near = buffer(WOOD_NEAR_M);
  const far = buffer(WOOD_FAR_M);

  const reach = createMask(width, height, cellSizeM);
  let unread = 0;
  let wooded = false;
  for (let i = 0; i < reach.data.length; i++) {
    if (capable.data[i] !== 1 || !(distanceM.data[i]! <= REACH_HALF_WIDTH_M)) continue;
    // Wood is what the ranking is mostly about. Where neither map describes the
    // bank, grade and size alone must not be allowed to rank it.
    const share = far.data[i]!;
    if (!Number.isFinite(share)) {
      if (channel.data[i] === 1) unread++;
      continue;
    }
    wooded ||= share >= MAPPED_WOOD_MIN || near.data[i]! >= MAPPED_WOOD_MIN;
    reach.data[i] = 1;
  }
  if (!wooded) {
    return refuse(
      'Hardly any deciduous woodland is mapped along the streams here, so they are not ranked. ' +
        'The map names only the dominant tree, so an alder or willow fringe can still be there.',
      ...notes,
    );
  }
  if (unread > 0) {
    notes.push('Some banks are left unscored because no map describes what grows there.');
  }

  const terms: CombineTerm[] = [];
  const add = (key: BeaverSignalKey, grid: Grid | null): void => {
    const weight = opts.mode.weights[key];
    if (!weight || !grid) return;
    terms.push({
      key,
      label: LABELS.get(key) ?? key,
      weight,
      grid: applyMask(grid, reach),
      describe: (value) => describeBeaverSignal(key, value),
    });
  };
  add('wood-near', near);
  add('wood-far', far);
  add('dam-gradient', membershipGrid(gradient, DAM_GRADIENT_PERCENT));
  add('dam-size', size);

  return { score: applyMask(combine(terms), reach), terms, capable, notes };
}
