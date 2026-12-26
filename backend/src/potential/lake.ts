import {
  altitudePlausible,
  AR5_WATER,
  createGrid,
  createMask,
  describeLakeSignal,
  distanceToMask,
  distanceTransform,
  fillRings,
  FISH_SPECIES,
  fishSpecies,
  LAKE_MAX_TILE_ZOOM,
  lakeProductivity,
  lakeRegulation,
  lakeSurface,
  LAKE_FISHING_LAYER,
  magnitudeFromStrahler,
  SHORE_BAND_M,
  SHORE_SURE_M,
  speciesInSentence,
  targetSeason,
  weightsCaption,
  type FishSpecies,
  type LakeFlag,
  type Grid,
  type LakeInputs,
  type Mask,
} from '@atlas/potential';
import { burnPaths, projectToRaster, type CellRaster } from './cells.js';
import { LAKE_REFRESH_MS, lakeBodies, referenceCells } from './lakeBodies.js';
import {
  inputFailed,
  STREAM_REAL_CHANNEL,
  type CellInputs,
  type DepthContour,
  type LakeFeature,
  type SpeciesObservation,
  type StreamFeature,
} from './inputs.js';
import type { DeriveModel, LakeSurfacePlan, ModelResult } from './models.js';

/**
 * The adapter between NVE's vectors and `@atlas/potential`'s lake model.
 *
 * Everything geographic happens here — projecting lon/lat onto the cell raster,
 * filling lake polygons, deciding which end of a stream is the outlet,
 * interpolating a bathymetry out of digitised contours. The engine sees only
 * grids and masks, which is what keeps the opinions unit-testable and, one day,
 * runnable on a phone.
 *
 * The model *choice* is a single attribute, not a heuristic: lake register
 * layer 5's `dybdekart='J'`. nodemap probed for "≥8 soundings or ≥8 contour
 * vertices" with two paged queries; NVE answers it in a field, for all 267 194
 * lakes, and only 607 of them say yes.
 */

/**
 * How far from a lake the end of a channel may lie and still be a mouth in it. The river network and
 * the lake register draw the shoreline a few metres apart, so a channel that ends *on* the shore is
 * as often outside the lake's pixels as in them.
 */
const MOUTH_TOLERANCE_M = 25;

/** Channel ends in one lake closer than this are one mouth, split where the network has a node. */
const SAME_MOUTH_M = 50;

/** A channel shorter than the full sample still says which way it falls, from here up. */
const MIN_DESCENT_SAMPLE_M = 40;

/** How far along a channel, away from the water, the descent test samples. */
const DESCENT_SAMPLE_M = 120;

/** A descent smaller than this is DTM noise rather than a flowing outlet. */
const MIN_DESCENT_M = 0.5;

/**
 * Contour levels interpolated per lake. A survey with more levels than this is
 * thinned evenly rather than refused — the cost is one distance transform per
 * level, and past a dozen the extra detail is below the raster's own resolution.
 */
const MAX_DEPTH_LEVELS = 12;

/** Lakes the surface can be tuned for: the species with lake weights at all. */
const LAKE_TARGETS = FISH_SPECIES.filter((s) => Object.keys(s.lakeWeights).length > 0);

/** Paint each lake's own polygon, and record which lake owns each pixel. */
interface PaintedLakes {
  readonly water: Mask;
  /** Index into `lakes`, plus one; 0 means "not water". */
  readonly owner: Int32Array;
  /** Pixels burned per lake — the honest weight for a lake clipped by the cell. */
  readonly pixels: number[];
}

function paintLakes(raster: CellRaster, lakes: readonly LakeFeature[]): PaintedLakes {
  const water = createMask(raster.size, raster.size, raster.cellSizeM);
  const owner = new Int32Array(raster.size * raster.size);
  const pixels = lakes.map(() => 0);
  const scratch = createMask(raster.size, raster.size, raster.cellSizeM);
  for (let index = 0; index < lakes.length; index++) {
    scratch.data.fill(0);
    fillRings(
      scratch,
      lakes[index]!.rings.map((ring) => ring.map((c) => project(raster, c))),
    );
    for (let i = 0; i < scratch.data.length; i++) {
      if (scratch.data[i] !== 1) continue;
      water.data[i] = 1;
      owner[i] = index + 1;
      pixels[index]!++;
    }
  }
  return { water, owner, pixels };
}

function project(raster: CellRaster, [lng, lat]: readonly [number, number]): [number, number] {
  const [x, y] = projectToRaster(raster, lng, lat);
  return [x, y];
}

/** One place where a channel meets one lake. */
interface Mouth {
  /** Owner index of the lake, plus one. */
  readonly lake: number;
  /** The lake's own pixel nearest to where the channel meets it. */
  readonly pixel: number;
  readonly order: number | null;
  /** Metres the channel falls over `DESCENT_SAMPLE_M` away from the lake; NaN when unknown. */
  readonly descent: number;
}

/**
 * Where channels meet lakes, and which mouth of each lake is its outlet.
 *
 * Counted per place and per lake, never per channel: a channel between two lakes leaves one and
 * enters the other. The outlet is where the water runs away from the lake, so elevation decides it:
 * the mouth whose channel falls the most. The river network adds one rule that holds everywhere:
 * the streams join in the lake, so no inflow has a higher Strahler order than the outlet.
 */
function findMouths(
  raster: CellRaster,
  streams: readonly StreamFeature[],
  owner: Int32Array,
  lakes: readonly LakeFeature[],
  terrain: Grid | null,
): { inflows: Mouth[]; outflows: Mouth[] } {
  const water = createMask(raster.size, raster.size, raster.cellSizeM);
  for (let i = 0; i < owner.length; i++) water.data[i] = owner[i]! > 0 ? 1 : 0;
  const { nearest, distanceM } = distanceTransform(water);
  const pixelOf = ([px, py]: readonly [number, number]): number => {
    const x = Math.floor(px);
    const y = Math.floor(py);
    return x < 0 || y < 0 || x >= raster.size || y >= raster.size ? -1 : y * raster.size + x;
  };

  const found: Mouth[] = [];
  for (const stream of streams) {
    if (stream.ltema !== STREAM_REAL_CHANNEL) continue;
    for (const path of stream.paths) {
      const points = path.map((c) => project(raster, c));
      const pixels = points.map(pixelOf);
      const last = points.length - 1;
      const lakeAt = (i: number): number => {
        const pixel = pixels[i]!;
        if (pixel < 0 || nearest[pixel]! < 0) return 0;
        // Along the way it has to touch the water: a stream running beside a lake is no mouth.
        const reach = i === 0 || i === last ? MOUTH_TOLERANCE_M : 0;
        return distanceM.data[pixel]! <= reach ? owner[nearest[pixel]!]! : 0;
      };
      const at = (i: number, away: -1 | 1): void => {
        const lake = lakeAt(i);
        found.push({
          lake,
          pixel: nearest[pixels[i]!]!,
          order: stream.strahler,
          descent: terrain
            ? descentAlong(points, i, away, terrain, raster, lakes[lake - 1]!, owner)
            : Number.NaN,
        });
      };
      for (let i = 0; i <= last; i++) {
        const lake = lakeAt(i);
        if (lake === 0) continue;
        if (i > 0 && lakeAt(i - 1) !== lake) at(i, -1);
        if (i < last && lakeAt(i + 1) !== lake) at(i, 1);
      }
    }
  }

  // The network has a node wherever two streams join, also on the last metres to the shore.
  const mouths: Mouth[] = [];
  const near = SAME_MOUTH_M / raster.cellSizeM;
  for (const mouth of found.sort((a, b) => (b.order ?? 0) - (a.order ?? 0))) {
    const x = mouth.pixel % raster.size;
    const y = Math.floor(mouth.pixel / raster.size);
    const same = mouths.some(
      (other) =>
        other.lake === mouth.lake &&
        Math.hypot((other.pixel % raster.size) - x, Math.floor(other.pixel / raster.size) - y) <=
          near,
    );
    if (!same) mouths.push(mouth);
  }

  const outlets = new Set<Mouth>();
  for (const lake of new Set(mouths.map((mouth) => mouth.lake))) {
    const own = mouths.filter((mouth) => mouth.lake === lake);
    const highest = Math.max(...own.map((mouth) => mouth.order ?? 0));
    const candidates = own.filter((mouth) => (mouth.order ?? 0) === highest);
    const falling = candidates.filter((mouth) => Number.isFinite(mouth.descent));
    const steepest = falling.reduce<Mouth | null>(
      (best, mouth) => (best && best.descent >= mouth.descent ? best : mouth),
      null,
    );
    // Without elevation only the order can tell, and only when one mouth has the highest.
    const outlet = terrain
      ? steepest
      : candidates.length === 1 && own.length > 1
        ? candidates[0]!
        : null;
    // Some lakes in a cell only have inflows, because their outlet is outside it.
    if (outlet && (!terrain || outlet.descent >= MIN_DESCENT_M)) outlets.add(outlet);
  }
  return {
    inflows: mouths.filter((mouth) => !outlets.has(mouth)),
    outflows: [...outlets],
  };
}

/**
 * Elevation drop from the lake surface to a point along the channel, going one way from the mouth.
 *
 * The sample must be **outside the water**, which is not a detail: the DTM over
 * a lake is not reliably the water surface, so a sample taken along the part of
 * the channel that Elvenett draws *through* the lake can report a metre of fall
 * that is really just bathymetry or noise — and every inflow would then look
 * like an outlet.
 */
function descentAlong(
  points: readonly (readonly [number, number])[],
  from: number,
  away: -1 | 1,
  terrain: Grid,
  raster: CellRaster,
  lake: LakeFeature,
  owner: Int32Array,
): number {
  const elevationAt = (px: number, py: number): number => {
    const x = Math.floor(px);
    const y = Math.floor(py);
    if (x < 0 || y < 0 || x >= raster.size || y >= raster.size) return Number.NaN;
    const index = y * raster.size + x;
    return owner[index]! > 0 ? Number.NaN : terrain.data[index]!;
  };
  const surface = lake.elevationM ?? terrain.data[pixelIndex(raster, points[from]!)] ?? Number.NaN;
  if (!Number.isFinite(surface)) return Number.NaN;

  let travelled = 0;
  let drop = Number.NaN;
  for (let i = from; i + away >= 0 && i + away < points.length; i += away) {
    const [ax, ay] = points[i]!;
    const [bx, by] = points[i + away]!;
    travelled += Math.hypot(bx - ax, by - ay) * raster.cellSizeM;
    if (travelled < MIN_DESCENT_SAMPLE_M) continue;
    const elevation = elevationAt(bx, by);
    if (Number.isFinite(elevation)) drop = surface - elevation;
    if (Number.isFinite(drop) && travelled >= DESCENT_SAMPLE_M) break;
  }
  return drop;
}

function pixelIndex(raster: CellRaster, [px, py]: readonly [number, number]): number {
  const x = Math.max(0, Math.min(raster.size - 1, Math.floor(px)));
  const y = Math.max(0, Math.min(raster.size - 1, Math.floor(py)));
  return y * raster.size + x;
}

/**
 * Depth below the surface, interpolated from digitised contours — the
 * bathymetric model's input, built one lake at a time.
 *
 * **Per lake, and inverse-distance between whole contour *lines*, not their
 * vertices.** Both halves are lessons paid for elsewhere: interpolating from
 * vertices makes the bottom bead around each one, so the drop-off signal lights
 * up as concentric scalloped rings; and interpolating across lakes together
 * would drag a shallow pond toward a deep neighbour's contours simply because
 * they are near each other on the raster.
 *
 * The shoreline is the 0 m level, which is what makes a single mapped contour
 * enough to produce a gradient at all — and a gradient is the whole point,
 * because a drop-off is where the levels crowd together.
 */
function interpolateDepth(
  raster: CellRaster,
  painted: PaintedLakes,
  lakes: readonly LakeFeature[],
  contours: readonly DepthContour[],
): { depth: Grid | null; surveyed: number } {
  const surveyedIndices = lakes
    .map((lake, index) => ({ lake, index }))
    .filter(({ lake }) => lake.surveyed && painted.pixels[lakes.indexOf(lake)]! > 0);
  if (surveyedIndices.length === 0) return { depth: null, surveyed: 0 };

  const depth = createGrid(raster.size, raster.size, raster.cellSizeM);
  let surveyed = 0;

  for (const { lake, index } of surveyedIndices) {
    // Contours carry `vatnlnr`, so they join to their own lake exactly; a lake
    // whose contours did not come back simply has no bathymetry here.
    const own = contours.filter((c) => c.vatnlnr !== null && c.vatnlnr === lake.vatnlnr);
    if (own.length === 0) continue;

    const levels = new Map<number, Mask>();
    /** The shoreline is depth 0 — the level every survey has for free. */
    const shore = createMask(raster.size, raster.size, raster.cellSizeM);
    for (const ring of lake.rings) {
      burnPaths(raster, [ring], shore);
    }
    levels.set(0, shore);

    const distinct = [...new Set(own.map((c) => c.depthM))].sort((a, b) => a - b);
    const step = Math.max(1, Math.ceil(distinct.length / MAX_DEPTH_LEVELS));
    const kept = new Set(distinct.filter((_, i) => i % step === 0 || i === distinct.length - 1));
    for (const contour of own) {
      if (!kept.has(contour.depthM)) continue;
      let mask = levels.get(contour.depthM);
      if (!mask) {
        mask = createMask(raster.size, raster.size, raster.cellSizeM);
        levels.set(contour.depthM, mask);
      }
      burnPaths(raster, contour.paths, mask);
    }
    if (levels.size < 2) continue;

    // One exact distance transform per level: inverse-square weighting between
    // them is smooth, has no vertex artefacts, and steepens exactly where the
    // contours crowd — which is the drop-off the model is looking for.
    const fields = [...levels].map(([value, mask]) => ({ value, distance: distanceToMask(mask) }));
    for (let i = 0; i < depth.data.length; i++) {
      if (painted.owner[i] !== index + 1) continue;
      let weighted = 0;
      let weights = 0;
      let exact = Number.NaN;
      for (const field of fields) {
        const d = field.distance.data[i]!;
        if (d <= 0) {
          exact = field.value;
          break;
        }
        if (!Number.isFinite(d)) continue;
        const w = 1 / (d * d);
        weighted += w * field.value;
        weights += w;
      }
      depth.data[i] = Number.isFinite(exact)
        ? exact
        : weights > 0
          ? weighted / weights
          : Number.NaN;
    }
    surveyed++;
  }

  return surveyed > 0 ? { depth, surveyed } : { depth: null, surveyed: 0 };
}

/** Paint one 0..1 value per lake over that lake's own pixels. */
function perLakeGrid(
  raster: CellRaster,
  painted: PaintedLakes,
  valueOf: (lake: LakeFeature) => number,
  lakes: readonly LakeFeature[],
): Grid {
  const values = lakes.map(valueOf);
  const grid = createGrid(raster.size, raster.size, raster.cellSizeM);
  for (let i = 0; i < grid.data.length; i++) {
    const owner = painted.owner[i]!;
    if (owner > 0) grid.data[i] = values[owner - 1]!;
  }
  return grid;
}

/**
 * Lake fishing potential — the Fish & Hunt profile's headline surface.
 *
 * The target is a species, because a surface with no declared target is
 * meaningless: gjedde want the weedy cove that ørret ignore, and røye hold 20 m
 * below both. The engine does not branch on any of them — a target selects a row
 * of weights and a depth band, which is what makes this reviewable by someone
 * who fishes rather than someone who reads TypeScript.
 */
export const lakeModel: DeriveModel = {
  layer: LAKE_FISHING_LAYER,
  label: 'Lake fishing potential',
  targets: LAKE_TARGETS.map((s: FishSpecies) => ({
    value: s.id,
    label: s.nameEn,
    caption: weightsCaption(s.nameEn, s.lakeWeights, 'shoreline structure', s.modelNote),
    group: s.group,
  })),
  rev: 5,
  catalog: true,
  heat: true,
  variantAt: (now, target) => targetSeason(target, new Date(now)),
  maxTileZoom: LAKE_MAX_TILE_ZOOM,
  inputs: { terrain: true, lakes: true, streams: true, depthContours: true, landCover: true },
  targetInputs(target) {
    const species = fishSpecies(target);
    return species?.presenceTaxonId ? { observationsTaxonId: species.presenceTaxonId } : {};
  },
  vocabulary: 'fishing',
  describeSignal(key, value, target, derivedAt) {
    const species: FishSpecies = fishSpecies(target) ?? LAKE_TARGETS[0]!;
    return describeLakeSignal(key as Parameters<typeof describeLakeSignal>[0], value, {
      species,
      season: targetSeason(target, new Date(derivedAt)),
    });
  },
  run(inputs: CellInputs, target: string, now: number): ModelResult {
    const { raster } = inputs;
    const species: FishSpecies = fishSpecies(target) ?? LAKE_TARGETS[0]!;
    const empty = createGrid(raster.size, raster.size, raster.cellSizeM);

    let lakes = inputs.lakes.filter((l) => l.rings.length > 0);
    if (lakes.length === 0) {
      return {
        score: empty,
        notes: ['No mapped lakes in this area.'],
        ...waterScope(raster, inputs, [], [], null),
      };
    }

    const registered = lakes;
    let painted = paintLakes(raster, lakes);
    let observed = observedLakes(raster, painted, inputs.observations);

    // A presence-gated target is scored only in lakes with a record. One that states no precision
    // counts: Artskart leaves it out of three in four gjørs records, and refusing those would blank
    // most lakes known to hold them. The note says how many there are.
    // Artskart not answering fails the cell rather than leaving it blank: an
    // immutable cell that says "no gjørs here" because of a network blip would
    // keep saying it.
    if (species.presenceRequired) {
      if (inputFailed(inputs, 'observations')) {
        const reason = inputs.records.find((r) => r.id === 'observations')?.detail ?? 'no answer';
        throw new Error(`cannot check where ${species.nameNo} has been recorded (${reason})`);
      }
      const kept = lakes.filter((_, index) => observed.indexes.has(index));
      if (kept.length === 0) {
        return {
          score: empty,
          notes: [
            `No lake here has a usable Artskart record of ${speciesInSentence(species)}, so nothing is scored. ` +
              'It is scored only where it has been recorded; an unrecorded lake is not proof it holds none.',
          ],
          ...waterScope(raster, inputs, registered, [], null),
        };
      }
      lakes = kept;
      painted = paintLakes(raster, lakes);
      observed = observedLakes(raster, painted, inputs.observations);
    }
    const parts = lakeParts(lakes, (lake) => lakeFlags(lake, species, observed, lakes));
    const bodies = paintLakes(
      raster,
      parts.map(({ lake, rings }) => ({ ...lake, rings })),
    );
    const { inflows, outflows } = findMouths(
      raster,
      inputs.streams,
      bodies.owner,
      parts.map(({ lake }) => lake),
      inputs.terrain,
    );
    const inflowMask = createMask(raster.size, raster.size, raster.cellSizeM);
    const outflowMask = createMask(raster.size, raster.size, raster.cellSizeM);
    const mouthMagnitude = createGrid(raster.size, raster.size, raster.cellSizeM);
    for (const [mouths, mask] of [
      [inflows, inflowMask],
      [outflows, outflowMask],
    ] as const) {
      for (const { pixel, order } of mouths) {
        mask.data[pixel] = 1;
        if (order !== null) mouthMagnitude.data[pixel] = magnitudeFromStrahler(order);
      }
    }
    const hasMagnitude = mouthMagnitude.data.some((v) => Number.isFinite(v));

    const { depth, surveyed } = interpolateDepth(raster, painted, lakes, inputs.depthContours);

    const modelInputs: LakeInputs = {
      water: painted.water,
      terrain: inputs.terrain,
      depthM: depth,
      inflows: inflowMask,
      outflows: outflowMask,
      mouthMagnitude: hasMagnitude ? mouthMagnitude : null,
      landCover: inputs.landCover,
      productivity: perLakeGrid(raster, painted, lakeProductivity, lakes),
      regulated: perLakeGrid(raster, painted, (l) => lakeRegulation(l.kind), lakes),
    };

    const season = targetSeason(target, new Date(now));
    const surface = lakeSurface(modelInputs, { species, season });

    return {
      score: surface.score,
      ...waterScope(raster, inputs, registered, lakes, surface.score, depth),
      absolute: absoluteTier(lakes, painted),
      notes: [
        ...surface.notes,
        ...describeCell(inputs, lakes, species, surveyed, surface.depthBandLabel, observed),
      ],
      terms: surface.terms,
      lakePlan: lakePlan(raster, parts, bodies, depth, surface.bankGrade),
      season,
      validUntil: now + LAKE_REFRESH_MS,
    };
  },
};

/** Why water in this layer has no estimate, in the order the codes are painted. */
const NO_ESTIMATE = [
  {
    key: 'not-a-lake',
    label: 'Not covered',
    text: 'This water is not in the national lake register, so it has no estimate. Rivers, the sea and some ponds are left out. That is not a verdict on the fishing.',
  },
  {
    key: 'no-record',
    label: 'Not estimated for this species',
    text: 'The species has no usable record in this lake, so it has no estimate. That is not proof there are none.',
  },
  {
    key: 'too-little-data',
    label: 'Too little data',
    text: 'There is too little map data here for an estimate. That is not the same as poor fishing.',
  },
  {
    key: 'open-water',
    label: 'Too far from the bank to say',
    text: 'This lake has no depth contours, so only the water near the bank can be judged. Out here nothing is known. That is not the same as poor fishing.',
  },
] as const;

const SHORELINE_MISMATCH_M = 40;

/** Halfway through the fade: from here out an uncharted lake is not judged at all. */
const OPEN_WATER_M = (SHORE_SURE_M + SHORE_BAND_M) / 2;

/** Marks the water without a score, so a tap can tell it apart from water that scored low. */
function waterScope(
  raster: CellRaster,
  inputs: CellInputs,
  registered: readonly LakeFeature[],
  /** Those of them the species was read in. */
  read: readonly LakeFeature[],
  score: Grid | null,
  depth: Grid | null = null,
): Pick<ModelResult, 'scope'> {
  const { water } = paintLakes(raster, registered);
  const readWater = paintLakes(raster, read).water;
  const toLake = distanceToMask(water);
  const land = createMask(raster.size, raster.size, raster.cellSizeM);
  for (let i = 0; i < land.data.length; i++) land.data[i] = water.data[i] === 1 ? 0 : 1;
  const toLand = distanceToMask(land);
  const codes = createGrid(raster.size, raster.size, raster.cellSizeM);
  for (let i = 0; i < codes.data.length; i++) {
    if (water.data[i] === 1) {
      const scored = Number.isFinite(score?.data[i] ?? Number.NaN);
      const charted = Number.isFinite(depth?.data[i] ?? Number.NaN);
      if (readWater.data[i] !== 1) codes.data[i] = 2;
      else if (!charted && toLand.data[i]! > OPEN_WATER_M) codes.data[i] = 4;
      // 0 has no reason to give, and still counts when a sample takes the commonest code in it.
      else codes.data[i] = scored ? 0 : 3;
    } else if (
      AR5_WATER.includes(inputs.landCover?.data[i] ?? 0) &&
      // The two maps draw a shoreline a few metres apart. That strip is still the lake.
      !(toLake.data[i]! < SHORELINE_MISMATCH_M)
    ) {
      codes.data[i] = 1;
    }
  }
  return { scope: { codes, reasons: NO_ESTIMATE } };
}

/** What the card should say about one lake, on top of its score. */
function lakeFlags(
  lake: LakeFeature,
  species: FishSpecies,
  observed: ObservedLakes,
  lakes: readonly LakeFeature[],
): LakeFlag[] {
  const recorded = observed.indexes.has(lakes.indexOf(lake));
  return [
    ...(lake.reservoirPurpose?.includes('Vannforsyning') ? (['drinking-water'] as const) : []),
    ...(recorded ? (['recorded'] as const) : []),
    ...(lake.elevationM !== null &&
    !altitudePlausible(species, lake.elevationM, recorded ? true : undefined)
      ? (['unlikely'] as const)
      : []),
  ];
}

/** One connected body of water, with the register entry it came from. */
interface LakePart {
  readonly key: string;
  readonly rings: LakeFeature['rings'];
  readonly lake: LakeFeature;
  readonly name: string | null;
  readonly flags: LakeFlag[];
}

/**
 * Per connected **body** of water rather than per register entry: an entry can hold several outlines,
 * and someone standing at one of them is not choosing between them all.
 */
function lakeParts(
  lakes: readonly LakeFeature[],
  flagsOf: (lake: LakeFeature) => LakeFlag[],
): LakePart[] {
  return lakes.flatMap((lake) => {
    const bodies = lakeBodies(lake);
    // One register name over several waters is right for one of them, and nothing says which.
    const name = bodies.length === 1 ? lake.name : null;
    const flags = flagsOf(lake);
    return bodies.map((body) => ({ ...body, lake, name, flags }));
  });
}

/** Everything the derive needs to rank each lake against itself. */
function lakePlan(
  raster: CellRaster,
  parts: readonly LakePart[],
  { owner, pixels }: PaintedLakes,
  depth: Grid | null,
  bankGrade: Grid | null,
): LakeSurfacePlan {
  const charted = new Set<number>();
  // An uncharted lake is only read within the shore band. Fading over its last stretch says the
  // reading runs out, where a hard edge would look like something in the water.
  const land = createMask(raster.size, raster.size, raster.cellSizeM);
  for (let i = 0; i < land.data.length; i++) land.data[i] = owner[i]! > 0 ? 0 : 1;
  const toLand = distanceToMask(land);
  const fade = createGrid(raster.size, raster.size, raster.cellSizeM);
  for (let i = 0; i < fade.data.length; i++) {
    if (owner[i] === 0) continue;
    if (depth && Number.isFinite(depth.data[i]!)) {
      charted.add(owner[i]!);
      fade.data[i] = 1;
    } else {
      fade.data[i] = Math.max(
        0,
        Math.min(1, (SHORE_BAND_M - toLand.data[i]!) / (SHORE_BAND_M - SHORE_SURE_M)),
      );
    }
  }
  return {
    owner,
    bodies: parts.map(({ key, rings, lake, name, flags }, index) => ({
      key,
      ...(name ? { name } : {}),
      flags,
      quality: lakeProductivity(lake) * (0.5 + 0.5 * lakeRegulation(lake.kind)),
      charted: charted.has(index + 1),
      cells: pixels[index]! > 0 && lake.vatnlnr !== null ? referenceCells(rings, raster) : null,
    })),
    fade,
    water: (size) => {
      const mask = createMask(
        size,
        size,
        (raster.cellSizeM * (raster.size - 2 * raster.pad)) / size,
      );
      const [west, south, east, north] = raster.cellBounds;
      for (const { rings } of parts) {
        fillRings(
          mask,
          rings.map((ring) =>
            ring.map(
              ([lng, lat]) =>
                [
                  ((lng - west) / (east - west)) * size,
                  ((north - lat) / (north - south)) * size,
                ] as const,
            ),
          ),
        );
      }
      return mask;
    },
    depthM: depth,
    bankGrade,
  };
}

/**
 * The cell's absolute water quality, weighted by how much of each lake is
 * actually in it — a lake clipped to one corner should not decide the tier for
 * the water beside it.
 */
function absoluteTier(lakes: readonly LakeFeature[], painted: PaintedLakes): number | undefined {
  let weighted = 0;
  let weights = 0;
  for (let i = 0; i < lakes.length; i++) {
    const pixels = painted.pixels[i]!;
    if (pixels === 0) continue;
    weighted += pixels * lakeProductivity(lakes[i]!);
    weights += pixels;
  }
  return weights > 0 ? weighted / weights : undefined;
}

interface ObservedLakes {
  readonly indexes: ReadonlySet<number>;
  readonly observations: readonly SpeciesObservation[];
}

/** Assign precise point records to the lake polygons already painted for scoring. */
function observedLakes(
  raster: CellRaster,
  painted: PaintedLakes,
  observations: readonly SpeciesObservation[],
): ObservedLakes {
  const indexes = new Set<number>();
  const inside: SpeciesObservation[] = [];
  for (const observation of observations) {
    const [px, py] = project(raster, observation.position);
    const x = Math.round(px);
    const y = Math.round(py);
    if (x < 0 || y < 0 || x >= raster.size || y >= raster.size) continue;
    const owner = painted.owner[y * raster.size + x]!;
    if (owner === 0) continue;
    indexes.add(owner - 1);
    inside.push(observation);
  }
  return { indexes, observations: inside };
}

/** Plain-language notes for the manifest — coverage, model choice, caveats. */
function describeCell(
  inputs: CellInputs,
  lakes: readonly LakeFeature[],
  species: FishSpecies,
  surveyed: number,
  depthBandLabel: string | null,
  observed: ObservedLakes,
): string[] {
  const notes: string[] = [];
  if (species.modelNote) notes.push(species.modelNote);
  notes.push(
    surveyed > 0
      ? `${surveyed} of ${lakes.length} lakes have an NVE depth survey; the rest are read from their shores.`
      : `None of the ${lakes.length} lakes here has an NVE depth survey, so the shore model is reading the banks. That is the normal case — only 607 of Norway's 267 194 lakes are surveyed.`,
  );
  if (depthBandLabel) notes.push(depthBandLabel);

  // Altitude is only the fallback for target plausibility, and it is stated
  // rather than silently applied: presence-only data means a lake with no
  // recorded observation proves nothing either way.
  const implausible = lakes.filter(
    (l, index) =>
      l.elevationM !== null &&
      !altitudePlausible(species, l.elevationM, observed.indexes.has(index) ? true : undefined),
  );
  if (
    implausible.length > 0 &&
    implausible.length === lakes.filter((l) => l.elevationM !== null).length
  ) {
    notes.push(
      `${species.nameEn} is unlikely this high — these lakes sit above ${species.plausibleMaxAltitudeM} m. Try brown trout or Arctic char.`,
    );
  }

  if (observed.observations.length > 0) {
    const unstated = observed.observations.filter((o) => o.precisionM === null).length;
    const years = observed.observations
      .map((observation) => observation.observedYear)
      .filter((year): year is number => year !== null);
    const newest = years.length > 0 ? Math.max(...years) : null;
    notes.push(
      `Artskart has ${observed.observations.length} ${unstated > 0 ? '' : 'precise '}${speciesInSentence(species)} record${observed.observations.length === 1 ? '' : 's'} inside ${observed.indexes.size} lake${observed.indexes.size === 1 ? '' : 's'} here${newest ? ` (newest ${newest})` : ''}` +
        `${unstated > 0 ? `, ${unstated} without a stated precision, so possibly from another lake nearby` : ''}. This ${unstated < observed.observations.length ? 'confirms' : 'suggests'} presence; an unrecorded lake would not prove absence.`,
    );
  } else if (species.presenceTaxonId && inputFailed(inputs, 'observations')) {
    notes.push('Artskart did not answer, so target plausibility uses the altitude fallback only.');
  }

  const reservoirs = lakes.filter((l) => l.reservoirPurpose?.includes('Vannforsyning'));
  if (reservoirs.length > 0) {
    notes.push(
      'One or more lakes here are drinking-water reservoirs, where fishing and boating are often banned. Check locally.',
    );
  }
  return notes;
}
