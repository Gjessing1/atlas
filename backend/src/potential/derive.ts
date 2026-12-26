import {
  CAST_LABELS,
  createGrid,
  flatLakeReason,
  lakeHeat,
  lakeReferences,
  mapValues,
  mergeReferences,
  packReference,
  qualityTier,
  QUALITY_TIER_LABELS,
  refineHeat,
  renderHeat,
  SHORE_CAST_M,
  SIGNAL_NODATA,
  SIGNAL_PIXELS,
  renderRamp,
  averageWithinLakes,
  smoothWithinLakes,
  STAND_DIRECTIONS,
  STAND_MAX_RANGE_M,
  summariseSurface,
  unpackReference,
  type Grid,
  type LakeReference,
  type OwnerIndex,
  type PotentialCellManifest,
} from '@atlas/potential';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { mkdir, readFile, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import {
  CELL_MAX_TILE_ZOOM,
  CELL_PIXELS,
  CELL_ZOOM,
  cellId,
  cellRaster,
  type Cell,
} from './cells.js';
import { gatherInputs, type PotentialContext } from './inputs.js';
import { LAKE_REFRESH_MS } from './lakeBodies.js';
import { resolveTarget, type DeriveModel, type LakeSurfacePlan } from './models.js';

/**
 * One cell, derived: fetch the inputs, run the model, rank the surface, emit the
 * z11–z13 tiles and write the manifest.
 *
 * Everything model-specific is behind `DeriveModel`; everything here is the same
 * for a lake, a river or a hillside. The order matters and is not arbitrary —
 * the contrast gate (D5) runs on the **raw** score before ranking, because
 * ranking always manufactures a top decile and the gate is its counterweight.
 */

/**
 * Pipeline revision, independent of each model's own `rev`. Bump it when the
 * *shared* arithmetic changes (ranking, ramp, tile geometry) so every cell of
 * every layer re-derives, rather than serving new tiles built by old rules.
 */
export const ENGINE_REV = 2;
export { SIGNAL_PIXELS, readPlane, readSignal } from '@atlas/potential';

/** Reserved plane name for the ranked surface itself. */
const RANK_PLANE = 'rank';

/** Which lake each sample belongs to. */
const LAKE_PLANE = 'lake';

/** Why water has no estimate (`ModelResult.scope`). */
const SCOPE_PLANE = 'scope';

/** Surveyed lake depth. Half-metre steps; deeper water than this reads as the ceiling. */
const DEPTH_PLANE = 'depth';
const LAKE_MAX_DEPTH_M = 120;
const GRADE_PLANE = 'bank-grade';
const BANK_PLANE = 'bank-distance';
const PEAK_PLANE = 'peak';
const PEAK_STEP = CELL_PIXELS / SIGNAL_PIXELS;
/** Steeper than this off the bank says the same: too deep to fish within a cast. */
const MAX_BANK_GRADE = 1;
/** Further out than this it is simply far. */
const MAX_BANK_M = 500;

/**
 * A derived cell's manifest. **The shape is the wire contract** — the same type
 * the clients read from `/api/potential/…/cell/x/y.json` and carry in a prepare
 * response — so it lives in `@atlas/potential` and is only named here.
 */
export type CellManifest = PotentialCellManifest;

/** Where a derived layer's artefacts live under the data dir. */
export function cellDir(
  dataDir: string,
  model: DeriveModel,
  target: string,
  variant = currentVariant(model, target),
): string {
  const root = path.join(dataDir, 'potential', model.layer, target, `v${model.rev}.${ENGINE_REV}`);
  return variant ? path.join(root, variant) : root;
}

/**
 * What a model's scores depend on besides target and place: the season, for a lake. It is part of
 * every path, so asking for a cell finds this season's or none, and never last season's.
 */
export function currentVariant(
  model: DeriveModel,
  target: string,
  now = Date.now(),
): string | undefined {
  return model.variantAt?.(now, target);
}

export function tilePath(
  dataDir: string,
  model: DeriveModel,
  target: string,
  z: number,
  x: number,
  y: number,
  variant = currentVariant(model, target),
): string {
  return path.join(cellDir(dataDir, model, target, variant), String(z), String(x), `${y}.png`);
}

export function manifestPath(
  dataDir: string,
  model: DeriveModel,
  target: string,
  cell: Cell,
  variant = currentVariant(model, target),
): string {
  return path.join(
    cellDir(dataDir, model, target, variant),
    'cell',
    String(cell.x),
    `${cell.y}.json`,
  );
}

/** Where a cell's quantised signal planes live — beside its manifest. */
export function signalsPath(
  dataDir: string,
  model: DeriveModel,
  target: string,
  cell: Cell,
  variant = currentVariant(model, target),
): string {
  return path.join(
    cellDir(dataDir, model, target, variant),
    'cell',
    String(cell.x),
    `${cell.y}.signals.gz`,
  );
}

/**
 * Quantise one grid to a `SIGNAL_PIXELS`² byte plane by **block mean over the
 * valid samples**, so a block that is half nodata reports the half it knows
 * rather than being dragged toward zero — the same "missing means unknown" rule
 * the combine uses, applied to storage.
 */
export function quantisePlane(grid: Grid): Uint8Array {
  const out = new Uint8Array(SIGNAL_PIXELS * SIGNAL_PIXELS).fill(SIGNAL_NODATA);
  const step = Math.max(1, Math.round(grid.width / SIGNAL_PIXELS));
  for (let sy = 0; sy < SIGNAL_PIXELS; sy++) {
    for (let sx = 0; sx < SIGNAL_PIXELS; sx++) {
      let sum = 0;
      let n = 0;
      for (let dy = 0; dy < step; dy++) {
        const y = sy * step + dy;
        if (y >= grid.height) break;
        for (let dx = 0; dx < step; dx++) {
          const x = sx * step + dx;
          if (x >= grid.width) break;
          const v = grid.data[y * grid.width + x]!;
          if (Number.isFinite(v)) {
            sum += v;
            n++;
          }
        }
      }
      if (n === 0) continue;
      const mean = Math.max(0, Math.min(1, sum / n));
      out[sy * SIGNAL_PIXELS + sx] = Math.round(mean * (SIGNAL_NODATA - 1));
    }
  }
  return out;
}

/**
 * Quantise a grid of **codes** by taking the commonest one in each block. Codes are labels, so
 * their mean is a different label.
 */
export function quantiseCodes(grid: Grid): Uint8Array {
  const out = new Uint8Array(SIGNAL_PIXELS * SIGNAL_PIXELS).fill(SIGNAL_NODATA);
  const step = Math.max(1, Math.round(grid.width / SIGNAL_PIXELS));
  const votes = new Uint16Array(SIGNAL_NODATA);
  for (let sy = 0; sy < SIGNAL_PIXELS; sy++) {
    for (let sx = 0; sx < SIGNAL_PIXELS; sx++) {
      votes.fill(0);
      let best = SIGNAL_NODATA;
      let most = 0;
      for (let y = sy * step; y < Math.min(grid.height, (sy + 1) * step); y++) {
        for (let x = sx * step; x < Math.min(grid.width, (sx + 1) * step); x++) {
          const code = grid.data[y * grid.width + x]!;
          if (!(code >= 0 && code < SIGNAL_NODATA)) continue;
          const count = ++votes[code]!;
          if (count > most) {
            most = count;
            best = code;
          }
        }
      }
      out[sy * SIGNAL_PIXELS + sx] = best;
    }
  }
  return out;
}

/**
 * Where each block of a grid is strongest, as `row * step + column`: a pixel that was scored, which
 * the middle of the block need not be.
 */
export function peakPlane(grid: Grid): Uint8Array {
  const out = new Uint8Array(SIGNAL_PIXELS * SIGNAL_PIXELS).fill(SIGNAL_NODATA);
  const step = PEAK_STEP;
  for (let sy = 0; sy < SIGNAL_PIXELS; sy++) {
    for (let sx = 0; sx < SIGNAL_PIXELS; sx++) {
      let best = Number.NEGATIVE_INFINITY;
      for (let code = 0; code < step * step; code++) {
        const x = sx * step + (code % step);
        const y = sy * step + Math.floor(code / step);
        const value = grid.data[y * grid.width + x]!;
        if (!(value > best)) continue;
        best = value;
        out[sy * SIGNAL_PIXELS + sx] = code;
      }
    }
  }
  return out;
}

/** Depth plane ceiling: past this the card says "or deeper". */
const SHORE_MAX_DEPTH_M = 50;

/** Read a cell's manifest, or null when it has not been derived at this revision. */
export async function readManifest(
  dataDir: string,
  model: DeriveModel,
  target: string,
  cell: Cell,
  variant = currentVariant(model, target),
): Promise<CellManifest | null> {
  try {
    return JSON.parse(
      await readFile(manifestPath(dataDir, model, target, cell, variant), 'utf8'),
    ) as CellManifest;
  } catch {
    return null;
  }
}

async function writeAtomic(file: string, data: Buffer | string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
  await writeFile(tmp, data);
  await rename(tmp, file);
}

/**
 * Crop the padded derive raster back to the cell's own extent.
 *
 * The margin existed so focal operations had neighbours; keeping it would tile
 * the country with a visible grid of edge artefacts.
 */
export function cropToCell(grid: Grid, pad: number): Grid {
  const out = createGrid(CELL_PIXELS, CELL_PIXELS, grid.cellSizeM);
  for (let y = 0; y < CELL_PIXELS; y++) {
    const from = (y + pad) * grid.width + pad;
    out.data.set(grid.data.subarray(from, from + CELL_PIXELS), y * CELL_PIXELS);
  }
  return out;
}

/**
 * One 256² tile of a cell's ranked surface, coloured by `render`.
 *
 * Ranks are averaged over the block a tile pixel covers and *then* coloured,
 * never the other way round: the ramp is stepped so that the legend's words mean
 * exactly what the pixels mean, and averaging colours would invent shades that
 * are on no band. Blocks with no valid rank stay NaN and render transparent.
 */
export function tileFromRank(
  rank: Grid,
  offsetX: number,
  offsetY: number,
  scale: number,
  render: (tile: Grid) => Uint8ClampedArray = renderRamp,
): Buffer {
  const tile = createGrid(256, 256, rank.cellSizeM * scale);
  const step = Math.max(1, Math.round(scale));
  for (let ty = 0; ty < 256; ty++) {
    for (let tx = 0; tx < 256; tx++) {
      let sum = 0;
      let n = 0;
      for (let dy = 0; dy < step; dy++) {
        const sy = offsetY + ty * step + dy;
        if (sy >= rank.height) break;
        for (let dx = 0; dx < step; dx++) {
          const sx = offsetX + tx * step + dx;
          if (sx >= rank.width) break;
          const v = rank.data[sy * rank.width + sx]!;
          if (Number.isFinite(v)) {
            sum += v;
            n++;
          }
        }
      }
      tile.data[ty * 256 + tx] = n > 0 ? sum / n : Number.NaN;
    }
  }
  const png = new PNG({ width: 256, height: 256 });
  png.data = Buffer.from(render(tile));
  return PNG.sync.write(png);
}

/** The owner index without the raster's margin. */
function cropOwner(owner: OwnerIndex, size: number, pad: number): OwnerIndex {
  const out = new Int32Array(CELL_PIXELS * CELL_PIXELS);
  for (let y = 0; y < CELL_PIXELS; y++) {
    const from = (y + pad) * size + pad;
    out.set(owner.subarray(from, from + CELL_PIXELS), y * CELL_PIXELS);
  }
  return out;
}

interface CountedCell {
  readonly score: Grid;
  readonly owner: OwnerIndex;
  readonly references: readonly LakeReference[];
}

/** Smooth a lake score, cut the margin off and count each lake's distribution. */
function countLakes(raw: Grid, plan: LakeSurfacePlan, pad: number): CountedCell {
  const score = cropToCell(smoothWithinLakes(raw, plan.owner), pad);
  const owner = cropOwner(plan.owner, raw.width, pad);
  return { score, owner, references: lakeReferences(score, owner, plan.bodies.length) };
}

type StoredReferences = Record<string, [number, number][]>;

function referencesPath(
  dataDir: string,
  model: DeriveModel,
  target: string,
  cell: Cell,
  variant: string | undefined,
): string {
  return path.join(
    cellDir(dataDir, model, target, variant),
    'lakes',
    String(cell.x),
    `${cell.y}.json`,
  );
}

/** The distributions of the lakes that reach out of a cell, for the cells they reach into. */
function sharedReferences(
  plan: LakeSurfacePlan,
  references: readonly LakeReference[],
): StoredReferences {
  return Object.fromEntries(
    plan.bodies.flatMap((body, i) =>
      body.cells ? [[body.key, packReference(references[i]!)] as const] : [],
    ),
  );
}

/** Neighbours being scored right now, so two cells side by side do not both do it. */
const scoring = new Map<string, Promise<StoredReferences | null>>();

/**
 * How the lakes shared with `cell` are distributed there, scoring that cell first if nobody has.
 * Null when it cannot be read; the caller then ranks the lake on the part it has.
 */
async function neighbourReferences(
  dataDir: string,
  model: DeriveModel,
  target: string,
  cell: Cell,
  now: number,
  ctx: PotentialContext,
): Promise<StoredReferences | null> {
  const file = referencesPath(dataDir, model, target, cell, currentVariant(model, target, now));
  const running = scoring.get(file);
  if (running) return running;
  const work = (async () => {
    const fresh = await stat(file)
      .then((s) => now - s.mtimeMs < LAKE_REFRESH_MS)
      .catch(() => false);
    const stored = fresh ? await readFile(file, 'utf8').catch(() => null) : null;
    if (stored) return JSON.parse(stored) as StoredReferences;
    const raster = cellRaster(cell);
    const inputs = await gatherInputs(raster, inputsFor(model, target), ctx);
    const result = model.run(inputs, target, now);
    if (!result.lakePlan) return null;
    const { references } = countLakes(result.score, result.lakePlan, raster.pad);
    const shared = sharedReferences(result.lakePlan, references);
    // Counted with an input missing: good enough for now, not to be kept.
    if (inputs.records.every((r) => r.ok)) await writeAtomic(file, JSON.stringify(shared));
    return shared;
  })()
    .catch((err: unknown) => {
      ctx.log.warn({ err, cell: cellId(cell) }, 'could not score a lake’s neighbouring cell');
      return null;
    })
    .finally(() => scoring.delete(file));
  scoring.set(file, work);
  return work;
}

const inputsFor = (model: DeriveModel, target: string) =>
  model.targetInputs ? { ...model.inputs, ...model.targetInputs(target) } : model.inputs;

/** Codes 0–253 fit a plane beside its nodata value. */
const MAX_LAKE_CODES = 250;

/** Rank every lake against the whole of itself, and say what each one amounts to. */
async function summariseLakes(
  dataDir: string,
  model: DeriveModel,
  target: string,
  cell: Cell,
  raw: Grid,
  plan: LakeSurfacePlan,
  pad: number,
  now: number,
  ctx: PotentialContext,
) {
  const { score, owner, references } = countLakes(raw, plan, pad);
  const self = cellId(cell);
  const whole = await Promise.all(
    plan.bodies.map(async (body, i) => {
      const own = references[i]!;
      // Even a sliver is drawn beside the rest of its lake, so it takes the whole lake's scale too.
      if (!body.cells || own.count === 0) return own;
      const parts = await Promise.all(
        body.cells.map(async (other) => {
          if (cellId(other) === self) return own;
          const shared = await neighbourReferences(dataDir, model, target, other, now, ctx);
          const packed = shared?.[body.key];
          return packed ? unpackReference(packed) : null;
        }),
      );
      const merged = mergeReferences(parts.filter((part) => part !== null));
      return merged.count > 0 ? merged : own;
    }),
  );
  const { heat, contrasts } = lakeHeat(
    score,
    owner,
    plan.bodies.map((body, i) => ({ reference: whole[i]!, quality: body.quality })),
    cropToCell(plan.fade, pad),
  );

  const coded = plan.bodies
    .map((_, i) => i)
    .filter((i) => references[i]!.count > 0)
    .sort((a, b) => references[b]!.count - references[a]!.count)
    .slice(0, MAX_LAKE_CODES);
  const codeOf = new Map(coded.map((body, code) => [body + 1, code]));
  const codes = createGrid(CELL_PIXELS, CELL_PIXELS, score.cellSizeM);
  for (let i = 0; i < codes.data.length; i++) {
    const code = Number.isFinite(score.data[i]!) ? codeOf.get(owner[i]!) : undefined;
    if (code !== undefined) codes.data[i] = code;
  }
  return {
    score,
    heat,
    codes,
    lakes: coded.map((i) => ({
      ...(plan.bodies[i]!.name ? { name: plan.bodies[i]!.name } : {}),
      tier: QUALITY_TIER_LABELS[qualityTier(plan.bodies[i]!.quality)],
      basis: plan.bodies[i]!.charted ? ('depth' as const) : ('shore' as const),
      standout: contrasts[i]!.standout,
      ...(plan.bodies[i]!.flags.length > 0 ? { flags: plan.bodies[i]!.flags } : {}),
      ...(plan.bodies[i]!.fish ? { fish: plan.bodies[i]!.fish } : {}),
    })),
    shared: sharedReferences(plan, references),
  };
}

export interface DeriveResult {
  readonly manifest: CellManifest;
  /** How many tiles were written (21 for a full z11–z13 pyramid). */
  readonly tiles: number;
}

export interface DeriveOptions {
  /**
   * This is a **repair** of a cell that already exists, and the value is the
   * attempt number (1 for the first). It only reaches the manifest, where it is
   * the backoff's clock: a cell that keeps coming back incomplete must be
   * retried more slowly each time, and the manifest is the only thing that
   * survives a restart to remember how often it has been tried.
   */
  readonly repairAttempt?: number;
}

/**
 * Derive one cell end to end. Throws only on a *pipeline* failure; an upstream
 * that did not answer is recorded in the manifest and left to the model, because
 * a missing input must read as "unknown", never as "bad ground".
 */
export async function deriveCell(
  dataDir: string,
  model: DeriveModel,
  requestedTarget: string,
  cell: Cell,
  ctx: PotentialContext,
  options: DeriveOptions = {},
): Promise<DeriveResult> {
  const target = resolveTarget(model, requestedTarget);
  const raster = cellRaster(cell);
  // One moment for the whole derive, so a cell that runs past midnight belongs to one season.
  const now = Date.now();
  const variant = currentVariant(model, target, now);
  const inputs = await gatherInputs(raster, inputsFor(model, target), ctx);
  const unanswered = inputs.records.filter((r) => !r.ok);
  if (model.heat && options.repairAttempt !== undefined && unanswered.length > 0) {
    // Refreshing a complete surface with an incomplete one would be a step back.
    const before = await readManifest(dataDir, model, target, cell, variant);
    if (before?.inputs.every((r) => r.ok)) {
      throw new Error(`kept the surface already there: no ${unanswered[0]!.id}`);
    }
  }
  const result = model.run(inputs, target, now);
  if (result.score.width !== raster.size || result.score.height !== raster.size) {
    throw new Error(
      `model ${model.layer} returned ${result.score.width}×${result.score.height}, expected ${raster.size}²`,
    );
  }

  const plan = result.lakePlan;
  const local = plan
    ? await summariseLakes(dataDir, model, target, cell, result.score, plan, raster.pad, now, ctx)
    : null;
  const score = local?.score ?? cropToCell(result.score, raster.pad);
  // The gate judges the raw score; ranking is what the ramp draws.
  const summary = summariseSurface(score, { absolute: result.absolute });
  const rank = local?.heat ?? summary.rank;
  const contrast =
    local && local.lakes.length > 0
      ? {
          standout: local.lakes.some((lake) => lake.standout),
          reason: local.lakes.some((lake) => lake.standout)
            ? summary.contrast.reason
            : flatLakeReason(),
        }
      : summary.contrast;
  if (local && inputs.records.every((r) => r.ok)) {
    await writeAtomic(
      referencesPath(dataDir, model, target, cell, variant),
      JSON.stringify(local.shared),
    );
  }

  const etag = createHash('sha256')
    .update(Buffer.from(rank.data.buffer, rank.data.byteOffset, rank.data.byteLength))
    .digest('hex')
    .slice(0, 16);

  let written = 0;
  const maxZoom = model.maxTileZoom ?? CELL_MAX_TILE_ZOOM;
  for (let z = CELL_ZOOM; z <= maxZoom; z++) {
    const factor = 2 ** (z - CELL_ZOOM);
    // Past the raster's own resolution, draw from one refined to the shoreline.
    const pixels = Math.max(CELL_PIXELS, factor * 256);
    const surface = pixels > CELL_PIXELS && plan ? refineHeat(rank, plan.water(pixels)) : rank;
    const covered = surface.width / factor;
    for (let ty = 0; ty < factor; ty++) {
      for (let tx = 0; tx < factor; tx++) {
        const png = tileFromRank(
          surface,
          tx * covered,
          ty * covered,
          covered / 256,
          local ? renderHeat : renderRamp,
        );
        await writeAtomic(
          tilePath(dataDir, model, target, z, cell.x * factor + tx, cell.y * factor + ty, variant),
          png,
        );
        written++;
      }
    }
  }

  // The signals that produced the pixels, kept so the surface can later say
  // *why* (D4). Written before the manifest for the same reason the tiles are:
  // a manifest on disk promises that everything it describes is already there.
  const terms = result.terms ?? [];
  const standPlanes = result.standPlan
    ? [
        { name: 'stand-score', grid: result.standPlan.score },
        { name: 'stand-vantage', grid: result.standPlan.vantage },
        ...STAND_DIRECTIONS.flatMap((direction) => [
          { name: `stand-lane-${direction.key}`, grid: result.standPlan!.lanes[direction.key] },
          { name: `stand-pair-${direction.key}`, grid: result.standPlan!.pairs[direction.key] },
          { name: `stand-aim-${direction.key}`, grid: result.standPlan!.aims[direction.key] },
        ]),
      ]
    : [];
  const shorePlan = result.shorePlan;
  const signals: CellManifest['signals'] =
    terms.length === 0 && !shorePlan && !result.scope
      ? null
      : {
          pixels: SIGNAL_PIXELS,
          planes: [
            RANK_PLANE,
            ...terms.map((t) => t.key),
            ...standPlanes.map((p) => p.name),
            ...(shorePlan ? ['shore-scope', 'cast-bearing', 'cast-depth'] : []),
            ...(local ? [LAKE_PLANE, PEAK_PLANE] : []),
            ...(plan?.depthM ? [DEPTH_PLANE] : []),
            ...(plan?.bankGrade ? [GRADE_PLANE] : []),
            ...(plan ? [BANK_PLANE] : []),
            ...(result.scope ? [SCOPE_PLANE] : []),
          ],
          ...(local ? { lake: LAKE_PLANE, peak: { plane: PEAK_PLANE, step: PEAK_STEP } } : {}),
          ...(result.scope ? { scope: { plane: SCOPE_PLANE, reasons: result.scope.reasons } } : {}),
          ...(plan?.depthM ? { depth: { plane: DEPTH_PLANE, maxM: LAKE_MAX_DEPTH_M } } : {}),
          ...(plan?.bankGrade ? { grade: { plane: GRADE_PLANE, max: MAX_BANK_GRADE } } : {}),
          ...(plan ? { bank: { plane: BANK_PLANE, maxM: MAX_BANK_M } } : {}),
          terms: terms.map((t) => ({
            key: t.key,
            label: t.label,
            weight: t.weight,
            ...(t.exclusive ? { exclusive: true } : {}),
          })),
          ...(result.standPlan
            ? {
                standPlan: {
                  maxRangeM: STAND_MAX_RANGE_M,
                  score: 'stand-score',
                  vantage: 'stand-vantage',
                  directions: STAND_DIRECTIONS.map((direction) => ({
                    ...direction,
                    lane: `stand-lane-${direction.key}`,
                    pair: `stand-pair-${direction.key}`,
                    aim: `stand-aim-${direction.key}`,
                  })),
                },
              }
            : {}),
          ...(shorePlan
            ? {
                shore: {
                  scope: 'shore-scope',
                  reasons: shorePlan.reasons,
                  bearing: 'cast-bearing',
                  bearings: CAST_LABELS,
                  depth: 'cast-depth',
                  maxDepthM: SHORE_MAX_DEPTH_M,
                  castM: SHORE_CAST_M,
                },
              }
            : {}),
        };
  if (signals) {
    const planes = [
      rank,
      ...terms.map((t) =>
        cropToCell(plan ? averageWithinLakes(t.grid, plan.owner) : t.grid, raster.pad),
      ),
      ...standPlanes.map((plane) => cropToCell(plane.grid, raster.pad)),
    ].map(quantisePlane);
    if (shorePlan) {
      planes.push(
        quantiseCodes(cropToCell(shorePlan.scope, raster.pad)),
        quantiseCodes(cropToCell(shorePlan.bearing, raster.pad)),
        quantisePlane(
          mapValues(cropToCell(shorePlan.depthM, raster.pad), (v) => v / SHORE_MAX_DEPTH_M),
        ),
      );
    }
    if (local) planes.push(quantiseCodes(local.codes), peakPlane(rank));
    if (plan?.depthM) {
      planes.push(
        quantisePlane(mapValues(cropToCell(plan.depthM, raster.pad), (v) => v / LAKE_MAX_DEPTH_M)),
      );
    }
    if (plan?.bankGrade) {
      planes.push(
        quantisePlane(mapValues(cropToCell(plan.bankGrade, raster.pad), (v) => v / MAX_BANK_GRADE)),
      );
    }
    if (plan) {
      planes.push(
        quantisePlane(
          mapValues(cropToCell(plan.toLand, raster.pad), (v) => Math.min(1, v / MAX_BANK_M)),
        ),
      );
    }
    if (result.scope) planes.push(quantiseCodes(cropToCell(result.scope.codes, raster.pad)));
    const blob = Buffer.alloc(planes.length * SIGNAL_PIXELS * SIGNAL_PIXELS);
    planes.forEach((plane, i) => blob.set(plane, i * SIGNAL_PIXELS * SIGNAL_PIXELS));
    await writeAtomic(signalsPath(dataDir, model, target, cell, variant), gzipSync(blob));
  }

  const valid = summary.contrast.validCells / (CELL_PIXELS * CELL_PIXELS);
  // A repair that came back whole clears the counter by omitting it: the field
  // describes a gap that is still there, not a scar.
  const unreadInputs = inputs.records.some((r) => !r.ok);
  const repairs = unreadInputs ? (options.repairAttempt ?? 0) : 0;
  const manifest: CellManifest = {
    cell: `${cell.z}/${cell.x}/${cell.y}`,
    layer: model.layer,
    target,
    rev: model.rev,
    engineRev: ENGINE_REV,
    derivedAt: now,
    cellSizeM: Math.round(raster.cellSizeM * 100) / 100,
    bounds: raster.cellBounds,
    inputs: inputs.records,
    contrast: {
      standout: contrast.standout,
      validCells: summary.contrast.validCells,
      spread: Math.round(summary.contrast.spread * 1000) / 1000,
      reason: contrast.reason,
    },
    tier: summary.tierLabel,
    ...(local ? { lakes: local.lakes } : {}),
    notes: result.notes,
    coverage: Math.round(valid * 1000) / 1000,
    etag,
    ...(repairs > 0 ? { repairs } : {}),
    ...(result.season ? { season: result.season } : {}),
    ...(result.validUntil === undefined ? {} : { validUntil: result.validUntil }),
    vocabulary: model.vocabulary,
    signals,
  };
  // Written last, so a manifest on disk always means the tiles beside it are
  // complete: the routes treat its presence as "this cell is ready".
  await writeAtomic(
    manifestPath(dataDir, model, target, cell, variant),
    JSON.stringify(manifest, null, 2),
  );
  return { manifest, tiles: written };
}
