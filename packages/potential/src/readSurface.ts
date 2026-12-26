import {
  destinationPoint,
  haversineM,
  type LatLng,
  type LngLatBbox,
  type StandProtection,
  tr,
} from '@atlas/core';
import {
  cellId,
  type Cell,
  type FishingFrom,
  type PotentialCellManifest,
  type PotentialExplainResponse,
  type PotentialLakeVerdict,
  type PotentialSpot,
  type PotentialSpotsResponse,
  type PotentialStandPlan,
  type PotentialScopeReason,
} from './api.js';
import {
  pointInBbox,
  polygonContains,
  type PotentialArea,
  type PotentialPolygons,
} from './areas.js';
import {
  contributingFactors,
  distinctFactors,
  explainPoint,
  type PotentialExplanation,
} from './explain.js';
import { flatLakeReason, heatColor } from './local.js';
import { createGrid, localMaxima, percentileRank, type CombineTerm, type Grid } from './raster.js';
import { outlineSamples, spotArea } from './spotArea.js';
import {
  HUNT_STAND_MIN_SEPARATION_M,
  SPOT_MIN_RANK,
  SPOT_MIN_SEPARATION_M,
  thinSpots,
} from './spots.js';
import { HUNT_PERMISSION_NOTE, seasonAt, seasonName, splitTarget } from './species.js';
import { decodeStandVantage } from './stands.js';
import { bandForRank, BAND_LABELS } from './surface.js';

/** Surface samples are quantized once by the server and read by both clients. */
export type DescribeSignal = (key: string, value: number) => string | undefined;

/**
 * Edge, in pixels, of the per-cell signal planes kept for the explain card.
 *
 * A quarter of the cell's own resolution — ~38 m per sample. The card answers
 * "why is this water good?", and a mean over the 38 m around the tap is both
 * cheaper to store and a *steadier* answer than one 9.6 m pixel, which can sit
 * on the edge of a drop-off band and report the wrong side of it. Storing the
 * full-resolution planes would multiply a cell's footprint by sixteen to make
 * the answer twitchier.
 */
export const SIGNAL_PIXELS = 256;

export const CELL_PIXELS = 1024;
export const SIGNAL_NODATA = 255;

/** Read one sample out of a plane; NaN for nodata or an out-of-range index. */
export function readSignal(planes: Uint8Array, planeIndex: number, sx: number, sy: number): number {
  if (sx < 0 || sy < 0 || sx >= SIGNAL_PIXELS || sy >= SIGNAL_PIXELS) return Number.NaN;
  const offset = planeIndex * SIGNAL_PIXELS * SIGNAL_PIXELS + sy * SIGNAL_PIXELS + sx;
  const raw = planes[offset];
  if (raw === undefined || raw === SIGNAL_NODATA) return Number.NaN;
  return raw / (SIGNAL_NODATA - 1);
}

/**
 * Read a whole plane back as a grid — what "best spots in view" ranks over.
 *
 * The planes were stored to answer *why is this point good?* one sample at a
 * time; the shortlist asks *which points are good?* of all 65 536 at once, and
 * re-running the model to find out would be both slow and a second
 * implementation of the arithmetic that drew the pixels. `cellSizeM` is the
 * ground size of a **signal** sample (four derive pixels), so a separation
 * measured in metres means the same thing here as everywhere else.
 */
export function readPlane(planes: Uint8Array, planeIndex: number, cellSizeM: number): Grid {
  const grid = createGrid(SIGNAL_PIXELS, SIGNAL_PIXELS, cellSizeM);
  const base = planeIndex * SIGNAL_PIXELS * SIGNAL_PIXELS;
  for (let i = 0; i < SIGNAL_PIXELS * SIGNAL_PIXELS; i++) {
    const raw = planes[base + i];
    grid.data[i] =
      raw === undefined || raw === SIGNAL_NODATA ? Number.NaN : raw / (SIGNAL_NODATA - 1);
  }
  return grid;
}

/** Which signal sample covers a coordinate. Values outside 0..pixels are off-cell. */
export function sampleIndexAt(
  manifest: PotentialCellManifest,
  at: LatLng,
): { readonly sx: number; readonly sy: number } {
  const [west, south, east, north] = manifest.bounds;
  const pixels = manifest.signals?.pixels ?? SIGNAL_PIXELS;
  return {
    sx: Math.floor(((at.lng - west) / (east - west)) * pixels),
    sy: Math.floor(((north - at.lat) / (north - south)) * pixels),
  };
}

/**
 * The centre of a signal sample, in WGS84.
 *
 * The *centre*, not the corner: a spot marker sits where the map draws the
 * hottest pixel, and half a sample (~19 m) of systematic offset toward the
 * north-west would be visible on a shoreline at z13.
 */
export function sampleCentre(manifest: PotentialCellManifest, sx: number, sy: number): LatLng {
  const [west, south, east, north] = manifest.bounds;
  const pixels = manifest.signals?.pixels ?? SIGNAL_PIXELS;
  return {
    lng: west + ((sx + 0.5) / pixels) * (east - west),
    lat: north - ((sy + 0.5) / pixels) * (north - south),
  };
}

/** The scored pixel a sample stands for: its strongest one, or its middle on a surface without them. */
export function samplePeak(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
): LatLng {
  const peak = manifest.signals?.peak;
  const code = peak ? readCode(manifest, blob, peak.plane, sx, sy) : null;
  if (!peak || code === null) return sampleCentre(manifest, sx, sy);
  const x = ((code % peak.step) + 0.5) / peak.step - 0.5;
  const y = (Math.floor(code / peak.step) + 0.5) / peak.step - 0.5;
  return sampleCentre(manifest, sx + x, sy + y);
}

/**
 * Explain one signal sample, in the weather card's factor shape.
 *
 * A 1×1 grid per term so `explainPoint` — the same function the golden tests
 * drive — does the weighting, the renormalisation over present factors and the
 * wording. The `describe` closure cannot be persisted, so each term's sentence
 * is re-derived from its key and value; `derivedAt` is passed because a seasonal
 * band shifts, and the card must describe the surface that was *built*.
 */
export function explainSample(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
  describeSignal?: DescribeSignal,
): PotentialExplanation {
  const one = (value: number): Grid => ({
    width: 1,
    height: 1,
    cellSizeM: manifest.cellSizeM,
    data: Float32Array.of(value),
  });
  const terms: CombineTerm[] = (manifest.signals?.terms ?? []).map((term, i) => ({
    key: term.key,
    label: term.label,
    weight: term.weight,
    // Plane 0 is the rank, so the terms start at 1.
    grid: one(readSignal(blob, i + 1, sx, sy)),
    ...(term.exclusive ? { exclusive: true } : {}),
    describe: (value) =>
      describeSignal?.(term.key, value) ?? `${term.label}: ${Math.round(value * 100)} %`,
  }));
  return explainPoint(terms, 0, 0, {
    rank: one(readSignal(blob, 0, sx, sy)),
    vocabulary: manifest.vocabulary,
  });
}

/** A code plane at one sample, or null where it says nothing. */
function readCode(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  plane: string,
  sx: number,
  sy: number,
): number | null {
  const index = planeIndex(manifest, plane);
  if (index < 0) return null;
  const raw = blob[index * SIGNAL_PIXELS * SIGNAL_PIXELS + sy * SIGNAL_PIXELS + sx];
  return raw === undefined || raw === SIGNAL_NODATA ? null : raw;
}

/** The verdict on the lake at one sample, on a surface that ranks lakes one by one. */
function lakeVerdict(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
): PotentialLakeVerdict | null {
  const plane = manifest.signals?.lake;
  if (!plane) return null;
  return manifest.lakes?.[readCode(manifest, blob, plane, sx, sy) ?? -1] ?? null;
}

/** "Cast west: about 15 m deep within 60 m." Shore fishing only. */
function castSentence(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
): string | null {
  const shore = manifest.signals?.shore;
  if (!shore) return null;
  const bearing = shore.bearings[readCode(manifest, blob, shore.bearing, sx, sy) ?? -1];
  const depth = readSignal(blob, planeIndex(manifest, shore.depth), sx, sy) * shore.maxDepthM;
  if (!bearing || !Number.isFinite(depth)) return null;
  const deep =
    depth >= shore.maxDepthM * 0.99
      ? tr('{depth} m or deeper', { depth: shore.maxDepthM })
      : depth < 1
        ? tr('under 1 m deep')
        : tr('about {depth} m deep', { depth: Math.round(depth) });
  return tr('Cast {bearing}: {deep} within {castM} m.', { bearing, deep, castM: shore.castM });
}

/** Why this point carries no score, when the model left it out on purpose. */
function unscoredReason(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
): PotentialScopeReason | null {
  const { shore, scope } = manifest.signals ?? {};
  const codes = shore ? { plane: shore.scope, reasons: shore.reasons } : scope;
  if (!codes) return null;
  return codes.reasons[(readCode(manifest, blob, codes.plane, sx, sy) ?? 0) - 1] ?? null;
}

/**
 * Said when a model's inputs have gone out of date. The server derives such a cell again, but an
 * offline download stays as it was, and closures it left open may be closed by now.
 */
function expiredNote(manifests: readonly PotentialCellManifest[]): string | null {
  // Lakes expire to pick up new map data. Nothing in them is a rule that could have changed.
  if (manifests.some((m) => m.lakes)) return null;
  const expired = manifests.filter((m) => m.validUntil !== undefined && m.validUntil < Date.now());
  if (expired.length === 0) return null;
  const built = Math.min(...expired.map((m) => m.derivedAt));
  return tr(
    'Closed areas were last checked {toISOString} and may have changed. Check the rules before you go.',
    { toISOString: new Date(built).toISOString().slice(0, 10) },
  );
}

/**
 * Said when the scores belong to another season than today's. The server keeps one surface per
 * season, so this is an offline copy, which cannot be worked out again on the phone.
 */
function seasonNote(manifests: readonly PotentialCellManifest[]): string | null {
  const now = seasonAt(new Date());
  const other = manifests.find(
    (m) => m.season !== undefined && m.season !== (splitTarget(m.target).season ?? now),
  );
  return other
    ? tr(
        'Worked out for {season}, not for the season it is now. Go online to update it before you trust the spots.',
        { season: seasonName(other.season!) },
      )
    : null;
}

/** Depth from the survey at one sample, or null without one. */
function depthAt(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
): number | null {
  const depth = manifest.signals?.depth;
  if (!depth) return null;
  const share = readSignal(blob, planeIndex(manifest, depth.plane), sx, sy);
  return Number.isFinite(share) ? Math.round(share * depth.maxM) : null;
}

/** A cast from land, with a little to spare. Further out takes a boat. */
export const CAST_REACH_M = 60;

/** Maxima read per place in the list, before those that share a stretch are dropped. */
const LAKE_CANDIDATES = 4;

/** Metres from land at one sample, or null on a surface that does not say. */
function bankDistanceAt(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
): number | null {
  const bank = manifest.signals?.bank;
  if (!bank) return null;
  const share = readSignal(blob, planeIndex(manifest, bank.plane), sx, sy);
  return Number.isFinite(share) ? share * bank.maxM : null;
}

/** Estimated fall of the bottom off the bank at one sample, or null without one. */
function bankGradeAt(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
): number | null {
  const grade = manifest.signals?.grade;
  if (!grade) return null;
  const share = readSignal(blob, planeIndex(manifest, grade.plane), sx, sy);
  return share > 0 ? share * grade.max : null;
}

/** What each signal reads on average over the lake at one sample, or null outside a lake. */
function typicalInLake(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
): Record<string, number> | null {
  const plane = manifest.signals?.lake;
  const code = plane ? readCode(manifest, blob, plane, sx, sy) : null;
  if (!plane || code === null) return null;
  const size = SIGNAL_PIXELS * SIGNAL_PIXELS;
  const base = planeIndex(manifest, plane) * size;
  const samples: number[] = [];
  for (let i = 0; i < size; i++) if (blob[base + i] === code) samples.push(i);
  return Object.fromEntries(
    manifest.signals!.terms.map((term, index) => {
      let sum = 0;
      let known = 0;
      for (const i of samples) {
        const raw = blob[(index + 1) * size + i]!;
        if (raw === SIGNAL_NODATA) continue;
        sum += raw;
        known++;
      }
      return [term.key, known ? Math.round((sum / known / (SIGNAL_NODATA - 1)) * 1000) / 1000 : 0];
    }),
  );
}

/** Heat a stronger spot must be ahead by, and reach, to be worth walking to. */
const BETTER_BY = 0.15;
const BETTER_MIN = 0.7;

/** The nearest spot in the same lake that is clearly stronger than this one, or null. */
function betterInLake(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  sx: number,
  sy: number,
): LatLng | null {
  const plane = manifest.signals?.lake;
  const code = plane ? readCode(manifest, blob, plane, sx, sy) : null;
  const own = readSignal(blob, 0, sx, sy);
  if (!plane || code === null || !Number.isFinite(own)) return null;
  const base = planeIndex(manifest, plane) * SIGNAL_PIXELS * SIGNAL_PIXELS;
  const heatAt = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < SIGNAL_PIXELS && blob[base + y * SIGNAL_PIXELS + x] === code
      ? readSignal(blob, 0, x, y)
      : Number.NaN;
  let best = 0;
  for (let y = 0; y < SIGNAL_PIXELS; y++) {
    for (let x = 0; x < SIGNAL_PIXELS; x++) best = Math.max(best, heatAt(x, y) || 0);
  }
  const wanted = Math.max(own + BETTER_BY, best * 0.9, BETTER_MIN);
  if (best < wanted) return null;
  let near: { x: number; y: number; distance: number } | null = null;
  for (let y = 0; y < SIGNAL_PIXELS; y++) {
    for (let x = 0; x < SIGNAL_PIXELS; x++) {
      if (!(heatAt(x, y) >= wanted)) continue;
      const distance = Math.hypot(x - sx, y - sy);
      if (!near || distance < near.distance) near = { x, y, distance };
    }
  }
  if (!near) return null;
  // The nearest strong sample is the edge of a strong stretch, so walk on to the best of it.
  let { x, y } = near;
  for (;;) {
    let next = { x, y, heat: heatAt(x, y) };
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const heat = heatAt(x + dx, y + dy);
        if (heat > next.heat) next = { x: x + dx, y: y + dy, heat };
      }
    }
    if (next.x === x && next.y === y) return samplePeak(manifest, blob, x, y);
    ({ x, y } = next);
  }
}

/** A tap and its cell context, read from the same planes as the map and shortlist. */
export function explainSurfacePoint(
  manifest: PotentialCellManifest,
  blob: Uint8Array | null,
  at: LatLng,
  describeSignal?: DescribeSignal,
): PotentialExplainResponse {
  const { sx, sy } = sampleIndexAt(manifest, at);
  const explanation = blob
    ? explainSample(manifest, blob, sx, sy, describeSignal)
    : {
        score: Number.NaN,
        band: null,
        bandLabel: null,
        factors: [],
        missing: [],
        summary: manifest.contrast.reason,
      };
  // A lake surface fades out before it ends, and faint water it cannot judge is not low-ranked water.
  const unscored =
    blob && (explanation.band === null || manifest.lakes)
      ? unscoredReason(manifest, blob, sx, sy)
      : null;
  const expired = expiredNote([manifest]);
  const lake = blob ? lakeVerdict(manifest, blob, sx, sy) : null;
  const depthM = blob && lake ? depthAt(manifest, blob, sx, sy) : null;
  const bankGrade = blob && lake && depthM === null ? bankGradeAt(manifest, blob, sx, sy) : null;
  const typical = blob && lake ? typicalInLake(manifest, blob, sx, sy) : null;
  const better = blob && lake ? betterInLake(manifest, blob, sx, sy) : null;
  const otherSeason = seasonNote([manifest]);
  const cast = blob && explanation.band !== null ? castSentence(manifest, blob, sx, sy) : null;
  return {
    ...explanation,
    ...(cast ? { summary: `${explanation.summary} ${cast}` } : {}),
    ...(unscored
      ? {
          band: null,
          bandLabel: unscored.label,
          summary: unscored.text,
          factors: [],
          missing: [],
          unscored,
        }
      : {}),
    cell: manifest.cell,
    layer: manifest.layer,
    target: manifest.target,
    vocabulary: manifest.vocabulary,
    tier: lake?.tier ?? manifest.tier,
    ...(lake ? { lake } : {}),
    ...(depthM === null ? {} : { depthM }),
    ...(bankGrade === null ? {} : { bankGrade }),
    ...(typical ? { typical } : {}),
    ...(better ? { better } : {}),
    ...(manifest.season ? { season: manifest.season } : {}),
    standout: lake?.standout ?? manifest.contrast.standout,
    contrast: lake && !lake.standout ? flatLakeReason() : manifest.contrast.reason,
    // Older derived cells and offline downloads still carry the two generic links.
    notes:
      manifest.layer === 'hunt'
        ? manifest.notes
            .filter((note) => !note.startsWith('Se jakttider for kommunen'))
            .map((note) =>
              note.startsWith('The map is never permission:') ? HUNT_PERMISSION_NOTE : note,
            )
        : [
            ...[otherSeason, expired].filter((note) => note !== null),
            // The cell's notes count lakes over ~10 km. This card is about one of them.
            ...(lake ? [] : manifest.notes),
          ],
    inputs: manifest.inputs,
  };
}

/** A candidate before the merge — a maximum of one cell's rank plane. */
interface Candidate {
  readonly position: LatLng;
  /** Rank inside the requested view — the shortlist's actual question. */
  readonly rank: number;
  /** Rank inside the full ~78 km² derive cell — what the heatmap colours mean. */
  readonly cellRank: number;
  readonly cell: Cell;
  readonly sx: number;
  readonly sy: number;
  readonly stand: PotentialStandPlan | null;
  /** Lakes: the samples of the stretch this is the best of. */
  readonly area?: ReadonlySet<number>;
}

/**
 * Restrict a plane before finding or ranking maxima.
 *
 * This order is the Sleikebekk fix: spending the eight-candidate limit on the
 * whole 78 km² cell and filtering afterwards returned zero points in a 7.7 km²
 * permit area. A rank plane is monotonic with the raw score, so ranking its
 * clipped values again gives the honest order inside the requested area.
 */
function rankInsideView(
  grid: ReturnType<typeof readPlane>,
  manifest: PotentialCellManifest,
  bbox: LngLatBbox,
  contains?: (point: LatLng) => boolean,
  reachable?: (x: number, y: number) => boolean,
) {
  const clipped = createGrid(grid.width, grid.height, grid.cellSizeM);
  for (let y = 0; y < grid.height; y++) {
    for (let x = 0; x < grid.width; x++) {
      if (reachable && !reachable(x, y)) continue;
      const at = sampleCentre(manifest, x, y);
      if (pointInBbox(at, bbox) && (!contains || contains(at))) {
        clipped.data[y * grid.width + x] = grid.data[y * grid.width + x]!;
      }
    }
  }
  return percentileRank(clipped);
}

/**
 * The maxima of one derived cell, already filtered to the viewport.
 *
 * The cell's own contrast verdict is binding and is *not* recomputed here: the
 * gate (D5) judges the raw score, and a percentile plane has been flattened by
 * construction — every cell has a top 5 %, including a featureless pond. Asking
 * the rank plane whether it has structure would therefore always say yes, which
 * is precisely the failure the gate exists to prevent. Lake surfaces are the exception: see below.
 */
function cellCandidates(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  cell: Cell,
  bbox: LngLatBbox,
  limit: number,
  contains: ((point: LatLng) => boolean) | undefined,
  from: FishingFrom,
): Candidate[] {
  // An even lake still has a best place to start, and someone standing at it wants to know which. Its
  // spots are offered and described as what they are (`describeCandidate`).
  if (!manifest.signals || !(manifest.contrast.standout || manifest.lakes)) return [];
  const pixels = manifest.signals.pixels;
  // A signal sample covers several derive pixels; separation in metres is what
  // makes it comparable with the cross-cell merge below.
  const sampleSizeM = (manifest.cellSizeM * CELL_PIXELS) / pixels;
  const cellRank = readPlane(blob, 0, sampleSizeM);
  const lakes = manifest.lakes !== undefined;
  const reachable = (x: number, y: number) =>
    from === 'boat' || !((bankDistanceAt(manifest, blob, x, y) ?? 0) > CAST_REACH_M);
  const rank = rankInsideView(cellRank, manifest, bbox, contains, lakes ? reachable : undefined);
  const lakeCode = (x: number, y: number) =>
    manifest.signals?.lake ? readCode(manifest, blob, manifest.signals.lake, x, y) : null;
  return localMaxima(rank, {
    minSeparationCells: Math.max(1, SPOT_MIN_SEPARATION_M / sampleSizeM),
    minValue: SPOT_MIN_RANK,
    // Several maxima can be one stretch, and one lake must not use up the places of the next.
    limit: lakes ? limit * LAKE_CANDIDATES : limit,
  }).map((max) => ({
    ...(lakes
      ? {
          area: spotArea(
            (x, y) =>
              lakeCode(x, y) === lakeCode(max.x, max.y) && reachable(x, y)
                ? readSignal(blob, 0, x, y)
                : Number.NaN,
            max,
            { width: pixels, sampleM: sampleSizeM },
          ),
        }
      : {}),
    position: samplePeak(manifest, blob, max.x, max.y),
    rank: max.value,
    cellRank: cellRank.data[max.y * cellRank.width + max.x]!,
    cell,
    sx: max.x,
    sy: max.y,
    stand: null,
  }));
}

function planeIndex(manifest: PotentialCellManifest, name: string): number {
  return manifest.signals?.planes.indexOf(name) ?? -1;
}

function laneSummary(lanes: PotentialStandPlan['lanes']): string {
  const open = lanes.filter((lane) => lane.rangeM >= 80);
  if (open.length === 0) return tr('No long lane');
  const best = Math.max(...open.map((lane) => lane.rangeM));
  return tr('Open {open} to {best} m', { open: open.map((lane) => lane.label).join('–'), best });
}

/** Filter stands and their paired habitat before ranking, then find separated maxima. */
function standCandidates(
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  cell: Cell,
  bbox: LngLatBbox,
  limit: number,
  contains: readonly ((at: LatLng) => boolean)[],
): Candidate[] {
  const plan = manifest.signals?.standPlan;
  if (!manifest.contrast.standout || !plan || !manifest.signals) return [];
  const pixels = manifest.signals.pixels;
  const sampleSizeM = (manifest.cellSizeM * CELL_PIXELS) / pixels;
  const scoreIndex = planeIndex(manifest, plan.score);
  const vantageIndex = planeIndex(manifest, plan.vantage);
  if (scoreIndex < 0 || vantageIndex < 0) return [];
  const directions = plan.directions.map((direction) => ({
    ...direction,
    laneIndex: planeIndex(manifest, direction.lane),
    pairIndex: planeIndex(manifest, direction.pair),
    aimIndex: planeIndex(manifest, direction.aim),
  }));
  function bestPair(x: number, y: number, position: LatLng, areas: typeof contains) {
    let best = null;
    for (const direction of directions) {
      const pair = readSignal(blob, direction.pairIndex, x, y);
      if (!(pair > (best?.pair ?? 0))) continue;
      const distanceM =
        Math.round((readSignal(blob, direction.aimIndex, x, y) * plan!.maxRangeM) / 5) * 5;
      if (!(distanceM > 0)) continue;
      const aim = destinationPoint(position, direction.bearing, distanceM);
      if (areas.length && !areas.some((area) => area(aim))) continue;
      best = { direction, pair, distanceM, aim };
    }
    return best;
  }

  const raw = readPlane(blob, scoreIndex, sampleSizeM);
  const cellRank = percentileRank(raw);
  let viewRank;
  const pairs = new Map<number, NonNullable<ReturnType<typeof bestPair>>>();
  if (contains.length) {
    const clipped = createGrid(raw.width, raw.height, sampleSizeM);
    for (let y = 0; y < raw.height; y++) {
      for (let x = 0; x < raw.width; x++) {
        const index = y * raw.width + x;
        if (!Number.isFinite(raw.data[index])) continue;
        const position = sampleCentre(manifest, x, y);
        if (!pointInBbox(position, bbox)) continue;
        const areas = contains.filter((area) => area(position));
        if (!areas.length) continue;
        const paired = bestPair(x, y, position, areas);
        if (!paired) continue;
        const vantage = readSignal(blob, vantageIndex, x, y);
        clipped.data[index] = paired.pair * (0.65 + 0.35 * vantage);
        pairs.set(index, paired);
      }
    }
    viewRank = percentileRank(clipped);
  } else {
    viewRank = rankInsideView(raw, manifest, bbox);
  }

  return localMaxima(viewRank, {
    minSeparationCells: Math.max(1, HUNT_STAND_MIN_SEPARATION_M / sampleSizeM),
    minValue: SPOT_MIN_RANK,
    limit,
  }).flatMap((max): Candidate[] => {
    const position = sampleCentre(manifest, max.x, max.y);
    const index = max.y * raw.width + max.x;
    const paired = pairs.get(index) ?? bestPair(max.x, max.y, position, []);
    if (!paired) return [];
    const lanes = directions.map(({ key, label, bearing, laneIndex }) => {
      const value = readSignal(blob, laneIndex, max.x, max.y);
      return {
        key,
        label,
        bearing,
        rangeM: Number.isFinite(value) ? Math.round((value * plan.maxRangeM) / 5) * 5 : 0,
      };
    });
    const vantageM = Math.round(decodeStandVantage(readSignal(blob, vantageIndex, max.x, max.y)));
    return [
      {
        position,
        rank: max.value,
        cellRank: cellRank.data[index]!,
        cell,
        sx: max.x,
        sy: max.y,
        stand: {
          maxRangeM: plan.maxRangeM,
          vantageM,
          lanes,
          aim: {
            label: paired.direction.label,
            bearing: paired.direction.bearing,
            distanceM: paired.distanceM,
            position: paired.aim,
          },
          warning: tr(
            'Estimated from terrain and mapped canopy. Check sight lines, shooting direction and backstop on site.',
          ),
        },
      },
    ];
  });
}

/** A heat's map colour at full strength, for a marker. */
function heatHex(heat: number): string {
  return `#${heatColor(Math.max(heat, 0.6))
    .slice(0, 3)
    .map((channel) => channel.toString(16).padStart(2, '0'))
    .join('')}`;
}

function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Turn a surviving candidate into the wire shape, with its reasoning attached. */
function describeCandidate(
  candidate: Candidate,
  manifest: PotentialCellManifest,
  blob: Uint8Array,
  describeSignal?: DescribeSignal,
): PotentialSpot {
  const explanation = explainSample(manifest, blob, candidate.sx, candidate.sy, describeSignal);
  // On a lake surface the heat already weighs the lake's quality, so the word follows it rather than
  // the place in the list: the best spot in a marginal lake is not "prime" for being first.
  const heat = manifest.lakes !== undefined;
  const lake = lakeVerdict(manifest, blob, candidate.sx, candidate.sy);
  const band = bandForRank(heat ? candidate.cellRank : candidate.rank).key;
  const offshoreM = bankDistanceAt(manifest, blob, candidate.sx, candidate.sy) ?? 0;
  const typical = lake ? typicalInLake(manifest, blob, candidate.sx, candidate.sy) : null;
  const reasons = typical ? distinctFactors(explanation.factors, typical) : [];
  return {
    id: `${cellId(candidate.cell)}/${candidate.sx}/${candidate.sy}`,
    position: candidate.position,
    cell: cellId(candidate.cell),
    rank: candidate.rank,
    cellRank: candidate.cellRank,
    score: Math.round(candidate.rank * 100),
    band,
    bandLabel: candidate.stand
      ? tr('Calling stand')
      : lake && !lake.standout
        ? tr('Best guess, small differences')
        : BAND_LABELS[manifest.vocabulary][band],
    // The strongest factor's own sentence. `explainPoint` sorts by weighted
    // contribution, so this is the reason the point is hot, not the first term
    // the model happened to declare. Capitalised here because the model writes
    // these to be *embedded* ("Prime. The bank is strongly steep…") and a list
    // row is a sentence of its own.
    reason: candidate.stand
      ? tr('{laneSummary}; habitat {distanceM} m {label}.', {
          laneSummary: laneSummary(candidate.stand.lanes),
          distanceM: candidate.stand.aim.distanceM,
          label: candidate.stand.aim.label,
        })
      : // Where to cast first: a list row has room for two lines and cuts the rest.
        [
          castSentence(manifest, blob, candidate.sx, candidate.sy),
          capitalise(
            // A lake's rows say what sets each apart. Habitat rows plan nothing, so their places often share the strongest reason; the
            // second one tells them apart.
            (reasons.length ? reasons : contributingFactors(explanation.factors))
              .slice(0, manifest.vocabulary === 'habitat' || reasons.length ? 2 : 1)
              .map((factor) => factor.detail)
              .join('; ') || explanation.summary,
          ),
        ]
          .filter(Boolean)
          .join(' '),
    factors: explanation.factors,
    access: null,
    stand: candidate.stand,
    ...(heat ? { color: heatHex(candidate.cellRank) } : {}),
    ...(candidate.area ? { area: areaRings(manifest, candidate.area) } : {}),
    ...(offshoreM > CAST_REACH_M ? { offshoreM: Math.round(offshoreM / 10) * 10 } : {}),
    ...(lake?.name ? { lake: lake.name } : {}),
    ...(lake?.fish ? { fish: lake.fish } : {}),
  };
}

/** A stretch's outline on the map. Five decimals are about a metre. */
function areaRings(
  manifest: PotentialCellManifest,
  area: ReadonlySet<number>,
): NonNullable<PotentialSpot['area']> {
  const [west, south, east, north] = manifest.bounds;
  const pixels = manifest.signals?.pixels ?? SIGNAL_PIXELS;
  const round = (degrees: number) => Math.round(degrees * 1e5) / 1e5;
  return outlineSamples(area, pixels).map((ring) =>
    ring.map(([x, y]) => [
      round(west + (x / pixels) * (east - west)),
      round(north - (y / pixels) * (north - south)),
    ]),
  );
}

/** Most places one lake may take while other lakes in view have good water too. */
const PER_LAKE = 3;

interface Found {
  readonly candidate: Candidate;
  readonly manifest: PotentialCellManifest;
  readonly blob: Uint8Array;
  readonly describeSignal?: DescribeSignal;
}

/**
 * Lake spots that are different places: never two in one stretch, and not all of them in one lake
 * when there are others. A lake the species is not known from comes after those it may live in.
 */
function chooseLakeSpots(found: readonly Found[], limit: number, oneLake: boolean): Found[] {
  const about = ({ candidate: { sx, sy, cell }, manifest, blob }: Found) => {
    const verdict = lakeVerdict(manifest, blob, sx, sy);
    const code = readCode(manifest, blob, manifest.signals!.lake!, sx, sy);
    return {
      doubtful: verdict?.fish !== undefined && verdict.fish.status !== 'found',
      lake: verdict?.name ?? `${cellId(cell)}/${code}`,
    };
  };
  const ranked = found
    .map((entry) => ({ entry, ...about(entry) }))
    .sort(
      (a, b) =>
        Number(a.doubtful) - Number(b.doubtful) ||
        b.entry.candidate.rank - a.entry.candidate.rank ||
        b.entry.candidate.cellRank - a.entry.candidate.cellRank,
    );
  const kept: typeof ranked = [];
  const sameStretch = (a: Candidate, b: Candidate) =>
    haversineM(a.position, b.position) < SPOT_MIN_SEPARATION_M ||
    (cellId(a.cell) === cellId(b.cell) &&
      [...(b.area ?? [])].some((sample) => a.area?.has(sample)));
  for (const most of oneLake ? [limit] : [PER_LAKE, limit]) {
    for (const next of ranked) {
      if (kept.length >= limit) break;
      if (kept.includes(next)) continue;
      if (kept.filter(({ lake }) => lake === next.lake).length >= most) continue;
      if (kept.some(({ entry }) => sameStretch(entry.candidate, next.entry.candidate))) continue;
      kept.push(next);
    }
  }
  return kept
    .sort(
      (a, b) =>
        Number(a.doubtful) - Number(b.doubtful) || b.entry.candidate.rank - a.entry.candidate.rank,
    )
    .map(({ entry }) => entry);
}

/**
 * What "nothing to show" means here — a finding, never a blank list on its own.
 *
 * Every branch names *which* nothing it is: outside the country the engine
 * reads, not built yet, built and deliberately flat, or built with nothing in
 * this particular viewport. "No spots" with no reason is the message that makes
 * a working surface look broken.
 */
function spotsNote(counts: {
  spots: number;
  cells: number;
  pending: number;
  flat: number;
  derived: number;
  hunt: boolean;
  lake?: PotentialArea;
}): string | null {
  const what = counts.hunt ? 'ground' : 'water';
  const areas = counts.pending === 1 ? 'area' : 'areas';
  if (counts.spots > 0) {
    return counts.pending > 0
      ? tr('Still reading {pending} more {areas}.', { pending: counts.pending, areas })
      : null;
  }
  // Norway-only, stated as an absence rather than an error (the Norway-only rule).
  if (counts.cells === 0) return tr('Derived surfaces cover Norway only.');
  if (counts.lake) {
    return counts.pending > 0
      ? tr('Still reading {name}.', { name: counts.lake.name })
      : tr('No standout fishing spots on {name}.', { name: counts.lake.name });
  }
  if (counts.derived === 0) {
    return counts.pending > 0
      ? tr('Still reading the {what} in view.', { what })
      : tr('Nothing derived for this view yet.');
  }
  if (counts.flat === counts.derived) {
    return tr('No standout {what} in view — this area reads much the same throughout.', { what });
  }
  return tr('Nothing stands out in view. Try panning to more {what}.', { what });
}

export interface SurfaceRead {
  readonly cell: Cell;
  readonly manifest: PotentialCellManifest;
  readonly blob: Uint8Array | null;
  readonly describeSignal?: DescribeSignal;
}

/** Rank a framed area from previously prepared surfaces, on the server or on-device. */
export function readShortlist(opts: {
  readonly layer: string;
  readonly target: string;
  readonly vocabulary: PotentialSpotsResponse['vocabulary'];
  readonly bbox: LngLatBbox;
  readonly limit: number;
  readonly cells: number;
  readonly surfaces: readonly SurfaceRead[];
  readonly areas?: readonly PotentialArea[];
  readonly lake?: PotentialArea;
  /** Lakes: leaves out what cannot be reached. From land unless said otherwise. */
  readonly from?: FishingFrom;
}): PotentialSpotsResponse {
  const { bbox, limit, surfaces, cells, layer, target, vocabulary, areas = [], lake } = opts;
  const { from = 'bank' } = opts;
  const hunt = vocabulary === 'hunt';
  const contains = hunt ? areas.map((area) => polygonContains(area.polygons)) : [];
  const inLake = lake ? polygonContains(lake.polygons) : undefined;
  const candidates = surfaces.flatMap(({ manifest, blob, cell, describeSignal }) => {
    if (!blob) return [];
    const found = hunt
      ? standCandidates(manifest, blob, cell, bbox, limit, contains)
      : cellCandidates(manifest, blob, cell, bbox, limit, inLake, from);
    return found.map((candidate) => ({
      candidate,
      manifest,
      blob,
      describeSignal,
      position: candidate.position,
      rank: candidate.rank,
    }));
  });
  const chosen = surfaces.some(({ manifest }) => manifest.lakes)
    ? chooseLakeSpots(candidates, limit, lake !== undefined)
    : thinSpots(candidates, {
        limit,
        ...(hunt ? { minSeparationM: HUNT_STAND_MIN_SEPARATION_M } : {}),
      });
  const spots = chosen.map(({ candidate, manifest, blob, describeSignal }) =>
    describeCandidate(candidate, manifest, blob, describeSignal),
  );
  const pending = cells - surfaces.length;
  const flat = surfaces.filter(
    ({ manifest }) => !manifest.contrast.standout && !manifest.lakes,
  ).length;
  const note = spotsNote({
    spots: spots.length,
    cells,
    pending,
    flat,
    derived: surfaces.length,
    hunt,
    lake,
  });
  const areaNote = contains.length
    ? tr('Ranked inside saved areas: {areas}.', {
        areas: areas.map((area) => area.name).join(', '),
      })
    : null;
  return {
    layer,
    target,
    vocabulary,
    mode: hunt ? 'stands' : 'habitat',
    spots,
    pending,
    flat,
    accessAvailable: false,
    note:
      [
        seasonNote(surfaces.map((s) => s.manifest)),
        expiredNote(surfaces.map((s) => s.manifest)),
        areaNote,
        note,
      ]
        .filter(Boolean)
        .join(' ') || null,
  };
}

export interface PackedPotentialCell {
  readonly manifest: PotentialCellManifest;
  /** Wording indexed by term and quantized value so offline and online explanations agree. */
  readonly descriptions: Readonly<Record<string, readonly (string | null)[]>>;
  readonly protection?: readonly ProtectedPotentialArea[] | null;
}

export interface ProtectedPotentialArea extends StandProtection {
  readonly polygons: PotentialPolygons;
}

export function standProtection(
  at: LatLng,
  areas: readonly ProtectedPotentialArea[] | null,
): readonly StandProtection[] | null {
  return (
    areas?.flatMap(({ polygons, ...area }) => (polygonContains(polygons)(at) ? [area] : [])) ?? null
  );
}
