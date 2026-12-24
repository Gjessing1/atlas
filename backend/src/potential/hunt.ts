import {
  classMask,
  createGrid,
  createMask,
  describeHuntSignal,
  fillRings,
  huntQuality,
  huntStandPlan,
  huntSurface,
  HUNT_PERMISSION_NOTE,
  quarry as findQuarry,
  quarryLabel,
  QUARRIES,
  treeLineElevationM,
  weightsCaption,
  AR5_DEVELOPED,
  AR5_FOREST,
  AR5_WATER,
  type Grid,
  type HuntInputs,
  type HuntSignalKey,
  type Mask,
  type Quarry,
} from '@atlas/potential';
import { burnPaths, projectToRaster, type CellRaster } from './cells.js';
import {
  inputFailed,
  SMALL_GAME_HARVEST_CODES,
  STREAM_REAL_CHANNEL,
  type CellInputs,
  type HarvestPrior,
  type ProtectedArea,
  type VillreinArea,
  type WildlifeArea,
} from './inputs.js';
import type { DeriveModel, ModelResult } from './models.js';

/**
 * The adapter between NIBIO's, Kartverket's, Miljødirektoratet's and SSB's data
 * and `@atlas/potential`'s hunt model.
 *
 * Everything geographic and everything administrative happens here — projecting
 * polygons onto the cell raster, painting water and disturbance, deciding which
 * surveyed areas belong to which quarry, and turning a cell centre into a
 * kommune's harvest figures. The engine sees only grids, a tree-line elevation
 * and a row of weights.
 *
 * **The hunt surface says more in words than either fishing surface does**, and
 * that is deliberate: hunting ground carries legal weight that terrain does not.
 * The protected-area advisory and permission reminder help read the map.
 * Neither affects the habitat score.
 */

/** Every quarry/tactic is a target — the model is one arithmetic, nine weightings. */
const HUNT_TARGETS = QUARRIES;

function project(raster: CellRaster, [lng, lat]: readonly [number, number]): [number, number] {
  const [x, y] = projectToRaster(raster, lng, lat);
  return [x, y];
}

/** Fill one feature's rings into `into`, projected onto the cell raster. */
function fillFeature(
  raster: CellRaster,
  rings: readonly (readonly (readonly [number, number])[])[],
  into: Mask,
): void {
  fillRings(
    into,
    rings.map((ring) => ring.map((c) => project(raster, c))),
  );
}

/**
 * How much a surveyed area is worth, 0..1 — `verdi` graded by what the area is
 * *for*.
 *
 * Naturbase's own value scale carries most of it (A svært viktig … D ikke
 * verdisatt), but the function matters too: a capercaillie lek or a calving
 * ground is a place animals return to, where a `trekkvei` is a line they cross.
 */
const AREA_VALUE: Readonly<Record<string, number>> = { A: 1, B: 0.85, C: 0.7, D: 0.6 };
const AREA_FUNCTION: Readonly<Record<number, number>> = {
  1: 0.95, // beiteområde
  2: 0.7, // trekkvei
  3: 1, // hiområde
  4: 0.8, // myte/hårfelling
  5: 0.8, // overnatting
  6: 0.75, // rasteområde
  7: 1, // spill/parringsområde — the storfugl lek
  8: 1, // yngleområde
  9: 0.85, // leveområde
};

/**
 * A surveyed area's contribution, kept **above the middle of the range on
 * purpose**.
 *
 * This term is evidence *for* ground, never against it: a polygon somebody
 * walked and graded C must not score lower than the unsurveyed forest beside
 * it, or being surveyed becomes a penalty — which is exactly the presence-only
 * rule the whole input is governed by. So the grade moves the bonus between 0.6
 * and 1.0 rather than across the full scale.
 */
export function wildlifeAreaValue(area: WildlifeArea): number {
  const value = AREA_VALUE[(area.value ?? '').toUpperCase()] ?? 0.7;
  const purpose = area.functionCode === null ? 0.8 : (AREA_FUNCTION[area.functionCode] ?? 0.8);
  return 0.6 + 0.4 * value * purpose;
}

/** Surveyed areas for this quarry, painted; nodata everywhere unsurveyed. */
function paintWildlife(
  raster: CellRaster,
  areas: readonly WildlifeArea[],
  quarry: Quarry,
): { grid: Grid | null; areas: WildlifeArea[] } {
  // `norskNavn` carries the plain Norwegian species name — `Elg`, `Storfugl`,
  // `Lirype` — which is the same string the quarry table already holds, so the
  // join needs no mapping table that could rot.
  const mine = areas.filter(
    (a) => (a.species ?? '').toLowerCase() === quarry.nameNo.toLowerCase() && a.rings.length > 0,
  );
  if (mine.length === 0) return { grid: null, areas: [] };

  const grid = createGrid(raster.size, raster.size, raster.cellSizeM);
  const scratch = createMask(raster.size, raster.size, raster.cellSizeM);
  for (const area of mine) {
    scratch.data.fill(0);
    fillFeature(raster, area.rings, scratch);
    const value = wildlifeAreaValue(area);
    for (let i = 0; i < scratch.data.length; i++) {
      // Overlapping surveys keep the stronger grade rather than averaging: two
      // surveys of the same ground are two pieces of evidence, not a dilution.
      if (scratch.data[i] === 1 && !(grid.data[i]! >= value)) grid.data[i] = value;
    }
  }
  return { grid, areas: mine };
}

/**
 * The quarry's mapped range on the raster, and the area that covers most of
 * the cell — whose harvest is the absolute tier, since a villrein area's quota
 * and its bag are set for the area as a whole.
 */
function paintRange(
  raster: CellRaster,
  areas: readonly VillreinArea[],
): { mask: Mask; main: VillreinArea | null; inside: VillreinArea[] } {
  const mask = createMask(raster.size, raster.size, raster.cellSizeM);
  const scratch = createMask(raster.size, raster.size, raster.cellSizeM);
  let main: VillreinArea | null = null;
  let mainPixels = 0;
  const inside: VillreinArea[] = [];
  for (const area of areas) {
    if (area.rings.length === 0) continue;
    scratch.data.fill(0);
    fillFeature(raster, area.rings, scratch);
    let pixels = 0;
    for (let i = 0; i < scratch.data.length; i++) {
      if (scratch.data[i] !== 1) continue;
      mask.data[i] = 1;
      pixels++;
    }
    if (pixels === 0) continue;
    inside.push(area);
    if (pixels > mainPixels) {
      main = area;
      mainPixels = pixels;
    }
  }
  return { mask, main, inside };
}

/** Lakes and real channels — not huntable, and the water signal's source. */
function paintWater(raster: CellRaster, inputs: CellInputs): Mask {
  const water = createMask(raster.size, raster.size, raster.cellSizeM);
  for (const lake of inputs.lakes) fillFeature(raster, lake.rings, water);
  for (const stream of inputs.streams) {
    if (stream.ltema !== STREAM_REAL_CHANNEL) continue;
    burnPaths(raster, stream.paths, water);
  }
  return water;
}

/**
 * Roads and dwellings, read off AR5's own `Bebygd` and `Samferdsel` classes.
 *
 * Not from OSM, which would be the obvious source: the derive service has no
 * vector-tile reader and adding one for a single term would buy a dependency
 * chain to answer a question AR5 already answers nationally, in a raster we
 * fetch anyway, as the actual mapped *footprint* of the road rather than a
 * centreline.
 *
 * The known cost is thin features: a forest track narrower than the 9.6 m cell
 * loses the majority vote and drops out. That matters less than it sounds —
 * disturbance is measured over hundreds of metres, so a road detected on half
 * its length produces the same field as one detected whole — and the tracks it
 * misses are the quiet ones a hunter walks in on, not the ones traffic runs on.
 */
function paintDisturbance(raster: CellRaster, landCover: Grid | null): Mask {
  if (!landCover) return createMask(raster.size, raster.size, raster.cellSizeM);
  return classMask(landCover, AR5_DEVELOPED);
}

/**
 * Turn AR5 + SR16 into the two hard inputs a shooting-lane trace needs.
 *
 * Forest whose SR16 height is absent stays unknown/closed, never magically
 * open. Outside forest the height is zero: myr, farmland and open fastmark are
 * exactly the long views this planner is meant to find. Water/developed ground
 * may be looked across but is never offered as a place to stand.
 */
function standGeometry(
  landCover: Grid,
  treeHeight: Grid | null,
): {
  screenHeightM: Grid;
  standable: Mask;
} {
  const screenHeightM = createGrid(landCover.width, landCover.height, landCover.cellSizeM);
  const standable = createMask(landCover.width, landCover.height, landCover.cellSizeM);
  for (let i = 0; i < landCover.data.length; i++) {
    const cover = landCover.data[i]!;
    if (!Number.isFinite(cover)) continue;
    const forest = AR5_FOREST.includes(cover);
    screenHeightM.data[i] = forest ? (treeHeight?.data[i] ?? Number.NaN) : 0;
    standable.data[i] = !AR5_WATER.includes(cover) && !AR5_DEVELOPED.includes(cover) ? 1 : 0;
  }
  return { screenHeightM, standable };
}

/**
 * Hunt potential — the Fish & Hunt profile's dry-ground surface.
 *
 * The target is a quarry because the same hillside is read completely
 * differently for each: a roe deer's day is spent within 100 m of a field edge,
 * a capercaillie's within one old pine stand, a ptarmigan's in a band around
 * the tree line that no lowland cell contains at all. The engine branches on
 * none of them — a target selects a row of weights, two bands and a buffer.
 */
export const huntModel: DeriveModel = {
  layer: 'hunt',
  label: 'Hunt potential',
  targets: HUNT_TARGETS.map((q: Quarry) => ({
    value: q.id,
    label: quarryLabel(q),
    caption: weightsCaption(q.nameEn, q.weights, 'terrain and cover', q.modelNote),
    group: q.group,
  })),
  // v3: every hunt cell also persists hunter-side terrain/canopy sight lines
  // and their pairing with the quarry-specific habitat surface (E8).
  rev: 5,
  catalog: true,
  inputs: {
    terrain: true,
    lakes: true,
    streams: true,
    landCover: true,
    treeHeight: true,
    treeSpecies: true,
    wildlifeAreas: true,
    protectedAreas: true,
    harvest: true,
  },
  // A range is fetched only for the quarry scored inside it: every other
  // target's cell would otherwise wait on a service it never reads.
  targetInputs(target) {
    return findQuarry(target)?.range?.id === 'villrein' ? { villreinAreas: true } : {};
  },
  vocabulary: 'hunt',
  describeSignal(key, value, target) {
    const quarry: Quarry = findQuarry(target) ?? HUNT_TARGETS[0]!;
    return describeHuntSignal(key as HuntSignalKey, value, { quarry });
  },
  run(inputs: CellInputs, target: string): ModelResult {
    const { raster } = inputs;
    const quarry: Quarry = findQuarry(target) ?? HUNT_TARGETS[0]!;

    // AR5 decides three separate things here — which ground is huntable at all,
    // where the edges are, and where the forest stops — so a *failed* fetch
    // cannot be treated like AR5's ordinary silence above the tree line. Failing
    // the cell sends it down the path the queue already has (`jobs.ts` → status
    // `failed`, re-asked by the client) instead of drawing a confident surface
    // over ground nothing was read from.
    if (inputFailed(inputs, 'landCover')) {
      const reason = inputs.records.find((r) => r.id === 'landCover')?.detail ?? 'no answer';
      throw new Error(`cannot read the land cover this surface rests on (${reason})`);
    }

    // The range decides whether the quarry is scored at all, so a range that
    // did not answer fails the cell — "outside the villrein areas" is a claim
    // only a successful fetch may make.
    if (quarry.range && inputFailed(inputs, 'villreinAreas')) {
      const reason = inputs.records.find((r) => r.id === 'villreinAreas')?.detail ?? 'no answer';
      throw new Error(`cannot read ${quarry.range.label} this quarry is scored inside (${reason})`);
    }
    const range = quarry.range ? paintRange(raster, inputs.villreinAreas) : null;

    const water = paintWater(raster, inputs);
    const { grid: artfunksjon, areas } = paintWildlife(raster, inputs.wildlifeAreas, quarry);
    const treeLine =
      inputs.landCover && inputs.terrain
        ? treeLineElevationM(classMask(inputs.landCover, AR5_FOREST), inputs.terrain)
        : null;

    const modelInputs: HuntInputs = {
      landCover: inputs.landCover,
      terrain: inputs.terrain,
      treeHeightM: inputs.treeHeight,
      treeSpecies: inputs.treeSpecies,
      water,
      disturbance: paintDisturbance(raster, inputs.landCover),
      artfunksjon,
      treeLineM: treeLine?.elevationM ?? null,
      range: range?.mask ?? null,
    };
    const surface = huntSurface(modelInputs, { quarry });
    const geometry =
      inputs.landCover && inputs.terrain
        ? standGeometry(inputs.landCover, inputs.treeHeight)
        : null;
    const standPlan =
      geometry && inputs.terrain
        ? huntStandPlan(
            {
              habitat: surface.score,
              terrain: inputs.terrain,
              screenHeightM: geometry.screenHeightM,
              standable: geometry.standable,
            },
            { distanceBandM: quarry.standDistanceBandM },
          )
        : undefined;

    // A ranged quarry's bag is published per range area, not per kommune.
    const felt = range
      ? (range.main?.felt ?? null)
      : (inputs.harvest?.felt[quarry.harvestKey ?? quarry.id] ?? null);
    return {
      score: surface.score,
      absolute: huntQuality({ harvest: felt, strongHarvest: quarry.strongHarvest }),
      notes: [
        ...surface.notes,
        ...describeCell(inputs, quarry, {
          treeLineReason: treeLine?.reason ?? null,
          areas,
          harvest: inputs.harvest,
          range: range?.inside ?? null,
        }),
      ],
      terms: surface.terms,
      standPlan,
    };
  },
};

/**
 * Plain-language notes for the manifest describing the inputs and advisories.
 */
function describeCell(
  inputs: CellInputs,
  quarry: Quarry,
  ctx: {
    treeLineReason: string | null;
    areas: readonly WildlifeArea[];
    harvest: HarvestPrior | null;
    /** Range areas covering this cell, for a range-gated quarry; else null. */
    range: readonly VillreinArea[] | null;
  },
): string[] {
  const notes: string[] = [];

  if (quarry.modelNote) notes.push(quarry.modelNote);
  if (ctx.treeLineReason) notes.push(ctx.treeLineReason);

  if (ctx.areas.length > 0) {
    const leks = ctx.areas.filter((a) => a.functionCode === 7).length;
    notes.push(
      `${ctx.areas.length} surveyed ${quarry.nameNo.toLowerCase()} area${ctx.areas.length === 1 ? '' : 's'} here` +
        (leks > 0 ? `, including ${leks} spillplass${leks === 1 ? '' : 'er'}` : '') +
        ' (Naturbase). Surveys are presence-only: unmapped ground has not been looked at.',
    );
  } else if (inputFailed(inputs, 'wildlifeAreas')) {
    // The distinction the river model paid for: an upstream that did not answer
    // must never be reported as ground nobody surveyed.
    notes.push('The surveyed-areas layer did not answer, so none could be counted here.');
  }

  // Protection is advisory and never a signal, but silence about it is not an
  // option either — and "no protected areas here" is a claim only a *successful*
  // fetch may make.
  if (inputFailed(inputs, 'protectedAreas')) {
    notes.push('Protected areas could not be checked for this area — check Naturbase yourself.');
  } else if (inputs.protectedAreas.length > 0) {
    notes.push(describeProtection(inputs.protectedAreas));
  }

  const harvestKey = quarry.harvestKey ?? quarry.id;
  const felt = ctx.harvest?.felt[harvestKey] ?? null;
  const harvestSeason = ctx.harvest?.seasons?.[harvestKey] ?? ctx.harvest?.season ?? null;
  if (ctx.range) {
    notes.push(...describeRange(quarry, ctx.range));
  } else if (ctx.harvest?.kommuneName && felt !== null) {
    const smallGame = harvestKey in SMALL_GAME_HARVEST_CODES;
    notes.push(
      `${ctx.harvest.kommuneName} felled ${felt} ${quarry.nameNo.toLowerCase()} in ${harvestSeason ?? 'the latest published season'} (SSB). ` +
        'A kommune-wide count, so it sets how good the ground is *at all*, never where in it.' +
        (smallGame ? ' Small-game figures are rounded to the nearest 10.' : ''),
    );
  } else if (ctx.harvest?.kommuneName && quarry.strongHarvest !== null) {
    notes.push(
      `SSB has no usable ${quarry.nameNo.toLowerCase()} figure for ${ctx.harvest.kommuneName}; suppressed or unavailable figures stay unknown and do not lower the tier.`,
    );
  }

  notes.push(HUNT_PERMISSION_NOTE);
  return notes;
}

/**
 * The range areas this cell lies in, with each area's own bag and link. The
 * bag is per area (SSB 08528): the area board sets the quota, so a kommune
 * figure would describe the wrong thing.
 */
function describeRange(quarry: Quarry, areas: readonly VillreinArea[]): string[] {
  const name = quarry.nameNo.toLowerCase();
  return areas.slice(0, 3).map((area) => {
    const label = area.name ?? 'An unnamed villrein area';
    const kind = area.national ? ', a national villrein area' : '';
    const bag =
      area.felt !== null
        ? ` Felled ${area.felt} ${name} in ${area.season ?? 'the latest published season'} (SSB, per area).`
        : ' SSB has no usable figure for this area, which leaves the tier unknown.';
    return `${label}${kind}.${bag}${area.infoUrl ? ` ${area.infoUrl}` : ''}`;
  });
}

/** Name the protected areas and link the forskrift that actually governs each. */
export function describeProtection(areas: readonly ProtectedArea[]): string {
  const named = areas.slice(0, 3).map((a) => {
    const kind = a.kind ? ` (${a.kind.toLowerCase()})` : '';
    return `${a.name ?? 'unnamed area'}${kind}${a.regulationUrl ? ` — ${a.regulationUrl}` : ''}`;
  });
  const more = areas.length > named.length ? ` and ${areas.length - named.length} more` : '';
  return (
    `Protected area${areas.length === 1 ? '' : 's'} here: ${named.join('; ')}${more}. ` +
    'What each verneforskrift allows is not derivable from the map — read it before hunting.'
  );
}
