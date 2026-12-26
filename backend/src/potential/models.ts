import {
  createMask,
  gridStats,
  mapValues,
  maxOf,
  proximityField,
  slopePercent,
  type CombineTerm,
  type OwnerIndex,
  type Grid,
  type HuntStandPlan,
  type LakeFish,
  type LakeFlag,
  type Mask,
  type PotentialScopeReason,
  type PotentialTarget,
  type Season,
  type SurfaceVocabulary,
  splitTarget,
} from '@atlas/potential';
import { burnPaths, type Cell } from './cells.js';
import { beaverModel } from './beaver.js';
import { huntModel } from './hunt.js';
import { lakeModel } from './lake.js';
import { riverModel } from './river.js';
import { shoreModel } from './shoreModel.js';
import { skarvModel } from './skarv.js';
import {
  STREAM_FICTITIOUS,
  STREAM_REAL_CHANNEL,
  type CellInputs,
  type InputRequest,
} from './inputs.js';

/**
 * The seam between the derive service and the engine.
 *
 * A model declares which inputs it needs and turns them into one raw score
 * surface. Everything after that — percentile ranking, the contrast gate, the
 * ramp, the PNG, the manifest — is the same for every model and lives in
 * `derive.ts`. So E3's lake model, E4's river model and E5's hunt model are each
 * a `DeriveModel` and nothing else; none of them touches HTTP, disk or tiles.
 */
export interface DeriveModel {
  /** URL and cache-path segment, e.g. `lake-fishing`. `[a-z0-9-]` only. */
  readonly layer: string;
  readonly label: string;
  /**
   * What the surface can be tuned for. A surface with no declared target is
   * meaningless (D4), so this is never empty; the first entry is the default.
   *
   * A target's `caption` is the one line the picker can teach with — what
   * choosing it actually changes about the arithmetic — and is rendered under
   * the chips on both clients.
   */
  readonly targets: readonly PotentialTarget[];
  /**
   * Offer this model as a layer row in `/api/layers`.
   *
   * False for the diagnostic surfaces: they must stay reachable over HTTP (they
   * are how the pipeline is verified against the live services) without being
   * offered to anyone as an opinion.
   */
  readonly catalog: boolean;
  /** Who the surface is derived from, where that is not the usual Kartverket, NVE and NIBIO. */
  readonly attribution?: string;
  /**
   * Model revision. Part of the cache path, so bumping it makes every cell
   * re-derive rather than serving arithmetic that no longer exists.
   */
  readonly rev: number;
  /** Drawn as a continuous heatmap from `ModelResult.lakePlan`. */
  readonly heat?: boolean;
  /** Deepest tile zoom, when the model can draw finer than the derive raster (`LakeSurfacePlan`). */
  readonly maxTileZoom?: number;
  readonly inputs: InputRequest;
  /** Target-specific inputs such as an Artskart taxon id, merged over `inputs`. */
  readonly targetInputs?: (target: string) => InputRequest;
  /** Vocabulary for the legend words — a fisher casts, a hunter looks. */
  readonly vocabulary: SurfaceVocabulary;
  /** Scored for one moment (epoch ms), which decides the season where a model has one. */
  run(inputs: CellInputs, target: string, now: number): ModelResult;
  /**
   * What the scores depend on besides target and place, as one path segment (`winter`). Anything
   * new that changes a score without being a target belongs in here, or cells made for one choice
   * are served for another.
   */
  readonly variantAt?: (now: number, target: string) => string;
  /**
   * The plain-language reason one persisted signal gives at a value.
   *
   * The explain card is rendered from planes on disk, long after the closure
   * that produced them is gone, so a model that wants its card to say more than
   * "Inflow mouth: 54 %" has to be able to re-derive the sentence from the key
   * and the value alone. `derivedAt` is passed because a seasonal band shifts:
   * the card must describe the surface that was *built*, not the one today
   * would build.
   */
  describeSignal?(
    key: string,
    value: number,
    target: string,
    derivedAt: number,
  ): string | undefined;
}

export interface ModelResult {
  /**
   * Raw 0..1 score on the **padded** raster. `NaN` means "nothing to score
   * here" and is preserved all the way to a transparent pixel — an unsurveyed
   * lake or unmapped ground must show the basemap, not a cool-coloured verdict.
   */
  readonly score: Grid;
  /**
   * How good this water or ground is *at all*, 0..1, from the model's own
   * priors — D5's second number. Omitted when the model has no honest prior;
   * inferring one from the surface's own mean would be circular.
   */
  readonly absolute?: number;
  /** Plain-language notes for the manifest and the coverage message. */
  readonly notes: readonly string[];
  /**
   * The weighted signals that produced `score`, on the same padded raster.
   *
   * Supplied so the derive can persist them and answer "why is this pixel hot?"
   * later (D4). The ranked surface alone cannot: it is one number per pixel, and
   * the whole point of the explain card is naming *which* signal put it there.
   * A model may omit them, in which case tapping the surface reports the rank
   * and nothing more.
   */
  readonly terms?: readonly CombineTerm[];
  /**
   * Hunter-side LOS/habitat pairing, persisted beside the explanation planes.
   * Only the hunt model supplies it; keeping the shape here lets the shared
   * derive pipeline store it without learning quarry arithmetic.
   */
  readonly standPlan?: HuntStandPlan;
  /** Along the shore: why unscored water is unscored, and for fishing the best cast (see the manifest). */
  readonly shorePlan?: ShorePlan;
  /** Water without an estimate, and why: 0 or nodata says nothing, n is `reasons[n - 1]`. */
  readonly scope?: { readonly codes: Grid; readonly reasons: readonly PotentialScopeReason[] };
  /** Lakes ranked each against itself and drawn as a heatmap, instead of one ranking per cell. */
  readonly lakePlan?: LakeSurfacePlan;
  /** Derive again after this (epoch ms): the inputs include something that goes out of date. */
  readonly validUntil?: number;
  /** The season the scores hold for, when they depend on it. */
  readonly season?: Season;
}

/** One body of water on the raster. */
export interface LakeBody {
  /** The same in every cell the body reaches into. */
  readonly key: string;
  /** Absolute 0..1 quality. */
  readonly quality: number;
  readonly charted: boolean;
  readonly name?: string;
  readonly flags: readonly LakeFlag[];
  readonly fish?: LakeFish;
  /**
   * The cells whose scores make up the body's distribution, or null when this cell holds all of it.
   * Every cell must arrive at the same list, or the colours would jump where two cells meet.
   */
  readonly cells: readonly Cell[] | null;
}

/** What the derive needs to rank lakes one by one. */
export interface LakeSurfacePlan {
  /** Index into `bodies` plus one, on the padded raster. */
  readonly owner: OwnerIndex;
  readonly bodies: readonly LakeBody[];
  /** 0..1 fade towards water the model cannot read. */
  readonly fade: Grid;
  /** Metres to the nearest land, padded. */
  readonly toLand: Grid;
  /** The lake polygons drawn on the unpadded cell at `pixels` × `pixels`. */
  water(pixels: number): Mask;
  /** Surveyed depth in metres, padded; null when no lake here has contours. */
  readonly depthM: Grid | null;
  /** Estimated fall of the bottom off the bank, metres per metre, padded; null without elevation. */
  readonly bankGrade: Grid | null;
}

/** Planes the shore model stores beside its signals. */
export interface ShorePlan {
  /** Codes into `reasons`, plus one; NaN where there is nothing to say. */
  readonly scope: Grid;
  readonly reasons: readonly PotentialScopeReason[];
  /** Index into `CAST_LABELS`. */
  readonly bearing: Grid;
  readonly depthM: Grid;
}

/** Scale a grid to 0..1 by its own range, preserving NaN. Diagnostics only. */
function normalise(grid: Grid): Grid {
  const stats = gridStats(grid);
  const span = stats.max - stats.min;
  if (!(span > 0)) return mapValues(grid, (v) => (Number.isFinite(v) ? 0 : v));
  return mapValues(grid, (v) => (Number.isFinite(v) ? (v - stats.min) / span : v));
}

/**
 * The `inputs` layer — **a diagnostic surface, not a potential surface.**
 *
 * It exists because the derive pipeline needs to be verifiable end to end
 * against the real services *before* any model's opinion is shipped, and
 * "verifiable" here means at the real surface, not only in the quality gate. Its
 * two targets answer the two questions that can go wrong in the plumbing:
 *
 * - **`terrain`** — did the Kartverket DTM arrive on the right grid? It renders
 *   normalised slope, so ridges and valley walls must line up with the basemap's
 *   contours. A blank or shifted result is a fetch or projection bug.
 * - **`water`** — did the NVE vectors rasterise onto the same grid? It renders
 *   proximity to lake shorelines and real channels, so the hot lines must sit on
 *   the basemap's water. This is where a wrong `maxAllowableOffset` unit or a
 *   mis-set envelope projection shows up immediately.
 *
 * It is deliberately **not** in the layer catalog: no user is offered a heatmap
 * of an opinion nobody has formed yet. E3–E5 add the real models beside it, and
 * this one keeps earning its place as the answer to "is the pipeline healthy, or
 * is the model wrong?" — the spatial complement to the N7 probes.
 */
export const diagnosticModel: DeriveModel = {
  layer: 'inputs',
  label: 'Engine inputs (diagnostic)',
  targets: [
    { value: 'terrain', label: 'Elevation & slope' },
    { value: 'water', label: 'Lakes & channels' },
  ],
  rev: 1,
  catalog: false,
  inputs: { terrain: true, lakes: true, streams: true },
  vocabulary: 'fishing',
  run(inputs, target) {
    const { raster } = inputs;
    if (target === 'water') {
      const shore = createMask(raster.size, raster.size, raster.cellSizeM);
      let rings = 0;
      for (const lake of inputs.lakes) rings += burnPaths(raster, lake.rings, shore);
      const channels = createMask(raster.size, raster.size, raster.cellSizeM);
      let segments = 0;
      for (const stream of inputs.streams) {
        // Fictitious connectors are imaginary water — scoring them would put the
        // surface on channels that do not exist.
        if (stream.ltema === STREAM_FICTITIOUS) continue;
        if (stream.ltema !== STREAM_REAL_CHANNEL) continue;
        segments += burnPaths(raster, stream.paths, channels);
      }
      const notes = [`${rings} lake rings burned`, `${segments} real channels burned`];
      if (rings === 0 && segments === 0) {
        notes.push('No mapped water in this cell.');
        return { score: mapValues(shoreScore(shore), () => Number.NaN), notes };
      }
      return {
        score: maxOf(
          proximityField(shore, { halfDistanceM: 120, maxDistanceM: 600 }),
          proximityField(channels, { halfDistanceM: 80, maxDistanceM: 400 }),
        ),
        notes,
      };
    }
    // `terrain`
    if (!inputs.terrain) {
      const empty = createMask(raster.size, raster.size, raster.cellSizeM);
      return {
        score: mapValues(shoreScore(empty), () => Number.NaN),
        notes: ['No elevation data for this cell.'],
      };
    }
    const stats = gridStats(inputs.terrain);
    return {
      score: normalise(slopePercent(inputs.terrain)),
      notes: [
        `elevation ${Math.round(stats.min)}–${Math.round(stats.max)} m`,
        `mean slope ${gridStats(slopePercent(inputs.terrain)).mean.toFixed(1)} %`,
      ],
    };
  },
};

/** A zero grid shaped like a mask — the "nothing here" carrier. */
function shoreScore(mask: Mask): Grid {
  return {
    width: mask.width,
    height: mask.height,
    cellSizeM: mask.cellSizeM,
    data: new Float32Array(mask.width * mask.height),
  };
}

/**
 * Every model this build can derive. The routes 404 for anything absent, so a
 * half-built model cannot be reached by guessing a URL.
 */
export const DERIVE_MODELS: readonly DeriveModel[] = [
  lakeModel,
  riverModel,
  shoreModel,
  huntModel,
  beaverModel,
  skarvModel,
  diagnosticModel,
];

export function deriveModel(layer: string): DeriveModel | undefined {
  return DERIVE_MODELS.find((m) => m.layer === layer);
}

/** Resolve a requested target to one the model declares (never trust the query). */
export function resolveTarget(model: DeriveModel, requested: string | undefined): string {
  const { id, season } = splitTarget(requested ?? '');
  const target = model.targets.some((t) => t.value === id) ? id : model.targets[0]!.value;
  return season && model.variantAt ? `${target}@${season}` : target;
}
