import {
  applyMask,
  CHART_LAND,
  CHART_UNKNOWN,
  createGrid,
  createMask,
  describeSeaSignal,
  distanceToMask,
  fillRings,
  magnitudeFromStrahler,
  maxOf,
  mapValues,
  mouthMask,
  proximityField,
  SEA_SPECIES,
  SHORE_FISHING_LAYER,
  shoreSurface,
  seaSpecies,
  weightsCaption,
  type Grid,
  type Mask,
  type PotentialScopeReason,
  type SeaClosureKind,
  type SeaSignalKey,
  type SeaSpecies,
} from '@atlas/potential';
import { norwayInstant, norwayTime } from '@atlas/transit';
import { burnPaths, projectToRaster } from './cells.js';
import {
  CLOSURES_TTL_MS,
  inputFailed,
  STREAM_REAL_CHANNEL,
  type CellInputs,
  type FishingClosure,
} from './inputs.js';
import type { DeriveModel, ModelResult } from './models.js';

/**
 * The adapter between the sea chart, the river network and the closure register, and
 * `@atlas/potential`'s shore model.
 *
 * What is special to it is saying **why water is blank**. Closed, uncharted and out-of-reach water
 * all draw nothing, and none of them means "poor fishing", so the reason is stored per pixel and a
 * tap reads it back.
 */

/**
 * Forskrift 2021-03-15-797 § 3: outside a river with sea-run fish, all fishing for sea-run and
 * saltwater fish is closed within 100 m of the mouth, except from land in the river's own season.
 */
const RIVER_MOUTH_CLOSED_M = 100;

/**
 * The official closures run all the way to land, but their edge is drawn up to tens of metres off
 * it. A strip's width of slack keeps slivers of a banned shore from being scored.
 */
const CLOSURE_SLACK_M = 80;

/** How near the shoreline a channel counts as running out there. */
const MOUTH_RING_M = 40;

/** A smaller blank in the chart is a seam, not a gap. */
const MIN_GAP_M2 = 20_000;

/** Streams below this order are ditches and trickles that sea trout do not gather off. */
const MIN_INFLOW_ORDER = 2;

const FALLBACK: SeaSpecies = SEA_SPECIES[0];

const CLOSURE_TEXT: Record<SeaClosureKind, (name: string) => PotentialScopeReason> = {
  all: (name) => ({
    key: 'closed',
    label: 'Closed to fishing',
    text: `${name} is closed to all fishing by the Directorate of Fisheries, so it is not scored.`,
  }),
  cod: (name) => ({
    key: 'closed-cod',
    label: 'Cod fishing banned',
    text: `Cod fishing is banned all year in ${name}, so nothing is scored for cod there.`,
  }),
  spawning: (name) => ({
    key: 'closed-spawning',
    label: 'Closed until 1 May',
    text: `${name} is a cod spawning ground, closed from 1 January to 30 April to all fishing except for salmon and sea trout.`,
  }),
};

const OUT_OF_REACH: PotentialScopeReason = {
  key: 'out-of-reach',
  label: 'Beyond a cast',
  text: 'Too far from shore to cast to. This surface reads only what can be reached from land.',
};
export const UNCHARTED: PotentialScopeReason = {
  key: 'uncharted',
  label: 'Not charted',
  text: 'Kartverket’s sea chart has a gap here, so this water is not modelled. That is no verdict on it.',
};
const ISLET: PotentialScopeReason = {
  key: 'islet',
  label: 'Skerry',
  text: 'Beside a skerry too small to count as a shore to fish from.',
};
const RIVER_MOUTH: PotentialScopeReason = {
  key: 'river-mouth',
  label: 'River mouth zone',
  text: 'Within 100 m of the mouth of a salmon, sea trout or char river. All fishing here is closed except from land during the river’s own season, so it is not scored. Check the river’s rules.',
};

/**
 * Is the January to April spawning closure in force, and when does that next change? The dates are
 * Norwegian ones, and the server keeps UTC: read there, the closure would start an hour late on
 * New Year's night and end two hours late on 1 May.
 */
export function spawningSeason(now: Date): { closed: boolean; changes: number } {
  const { year } = norwayTime(now.getTime());
  const reopens = norwayInstant(year, 4, 1, 0);
  return now.getTime() < reopens
    ? { closed: true, changes: reopens }
    : { closed: false, changes: norwayInstant(year + 1, 0, 1, 0) };
}

/** Pixels inside a closure, with the slack towards land. */
function closedWater(inputs: CellInputs, closure: FishingClosure): Mask {
  const { raster } = inputs;
  const area = createMask(raster.size, raster.size, raster.cellSizeM);
  fillRings(
    area,
    closure.rings.map((ring) => ring.map(([lng, lat]) => projectToRaster(raster, lng, lat))),
  );
  const distance = distanceToMask(area);
  for (let i = 0; i < area.data.length; i++) {
    area.data[i] = distance.data[i]! <= CLOSURE_SLACK_M ? 1 : 0;
  }
  return area;
}

/**
 * Holes in the charted sea. The chart also leaves out lakes and everything well inland, so a blank
 * counts only when it borders the sea, and is too big to be a seam between two areas.
 */
export function chartGaps(kind: Uint8Array, sea: Mask): Mask {
  const { width, height, cellSizeM } = sea;
  const gaps = createMask(width, height, cellSizeM);
  const seen = new Uint8Array(kind.length);
  const minCells = MIN_GAP_M2 / (cellSizeM * cellSizeM);
  for (let start = 0; start < kind.length; start++) {
    if (kind[start] !== CHART_UNKNOWN || seen[start]) continue;
    seen[start] = 1;
    const cells = [start];
    let bordersSea = false;
    for (let at = 0; at < cells.length; at++) {
      const i = cells[at]!;
      const x = i % width;
      for (const n of [
        x > 0 ? i - 1 : -1,
        x < width - 1 ? i + 1 : -1,
        i - width,
        i + width < kind.length ? i + width : -1,
      ]) {
        if (n < 0) continue;
        if (sea.data[n] === 1) bordersSea = true;
        if (kind[n] !== CHART_UNKNOWN || seen[n]) continue;
        seen[n] = 1;
        cells.push(n);
      }
    }
    if (bordersSea && cells.length >= minCells) for (const i of cells) gaps.data[i] = 1;
  }
  return gaps;
}

/** Freshwater influence at the mouths of streams, larger ones reaching full strength. */
function inflowField(inputs: CellInputs, sea: Mask): Grid | null {
  if (inputFailed(inputs, 'streams')) return null;
  const { raster } = inputs;
  const byOrder = new Map<number, Mask>();
  for (const stream of inputs.streams) {
    const order = Math.min(5, stream.strahler ?? 0);
    if (stream.ltema !== STREAM_REAL_CHANNEL || order < MIN_INFLOW_ORDER) continue;
    let mask = byOrder.get(order);
    if (!mask) {
      mask = createMask(raster.size, raster.size, raster.cellSizeM);
      byOrder.set(order, mask);
    }
    burnPaths(raster, stream.paths, mask);
  }
  const none = createGrid(raster.size, raster.size, raster.cellSizeM, 0);
  const fields = [...byOrder].map(([order, channels]) => {
    const size = 0.4 + 0.6 * Math.min(1, magnitudeFromStrahler(order) * 1.5);
    const mouths = mouthMask(channels, sea, { ringM: MOUTH_RING_M });
    return mapValues(
      proximityField(mouths, { halfDistanceM: 200, maxDistanceM: 800 }),
      (v) => v * size,
    );
  });
  return maxOf(none, ...fields);
}

export const shoreModel: DeriveModel = {
  layer: SHORE_FISHING_LAYER,
  label: 'Shore fishing potential',
  targets: SEA_SPECIES.map((s: SeaSpecies) => ({
    value: s.id,
    label: s.nameNo,
    caption: weightsCaption(s.nameEn, s.weights, 'shoreline structure', s.modelNote),
    group: s.group,
  })),
  rev: 1,
  catalog: true,
  attribution: '© Kartverket (sea chart), Fiskeridirektoratet, NVE and Miljødirektoratet data',
  inputs: { seaChart: true, streams: true, anadromous: true, fishingClosures: true },
  vocabulary: 'fishing',
  describeSignal: (key, value, target) =>
    describeSeaSignal(key as SeaSignalKey, value, seaSpecies(target) ?? FALLBACK),
  run(inputs, target): ModelResult {
    const { raster, seaChart: chart } = inputs;
    const species = seaSpecies(target) ?? FALLBACK;
    // Each of these silences water. A cell built without one would keep recommending a closed
    // shore, or calling a charted one uncharted, so the derive fails and is tried again.
    for (const id of ['seaChart', 'fishingClosures', 'anadromous']) {
      if (!inputFailed(inputs, id)) continue;
      const record = inputs.records.find((r) => r.id === id);
      throw new Error(`${record?.label ?? id} did not answer (${record?.detail ?? 'no reply'})`);
    }
    const empty = createGrid(raster.size, raster.size, raster.cellSizeM);
    if (!chart) throw new Error('no sea chart');

    const now = new Date();
    const season = spawningSeason(now);
    const validUntil = Math.min(now.getTime() + CLOSURES_TTL_MS, season.changes);
    const sea = createMask(raster.size, raster.size, raster.cellSizeM);
    for (let i = 0; i < sea.data.length; i++) {
      sea.data[i] = chart.kind[i] === CHART_UNKNOWN || chart.kind[i] === CHART_LAND ? 0 : 1;
    }
    if (!sea.data.includes(1)) {
      return { score: empty, notes: ['The sea chart shows no coast in this area.'], validUntil };
    }
    const surface = shoreSurface(
      {
        width: raster.size,
        height: raster.size,
        cellSizeM: raster.cellSizeM,
        chart,
        inflow: species.weights['sea-inflow'] ? inflowField(inputs, sea) : null,
      },
      species,
    );

    // Later entries overrule earlier ones: a closure is the reason that matters most.
    const reasons: PotentialScopeReason[] = [];
    const scope = createGrid(raster.size, raster.size, raster.cellSizeM);
    const keep = createMask(raster.size, raster.size, raster.cellSizeM);
    keep.data.set(surface.strip.data);
    const explain = (reason: PotentialScopeReason, where: (i: number) => boolean): boolean => {
      reasons.push(reason);
      const code = reasons.length;
      let any = false;
      for (let i = 0; i < scope.data.length; i++) {
        if (!where(i)) continue;
        scope.data[i] = code;
        if (keep.data[i] === 1) any = true;
        keep.data[i] = 0;
      }
      if (!any && !scope.data.includes(code)) reasons.pop();
      return any;
    };
    explain(OUT_OF_REACH, (i) => surface.sea.data[i] === 1 && surface.strip.data[i] === 0);
    explain(ISLET, (i) => surface.isletStrip.data[i] === 1);
    const gaps = chartGaps(chart.kind, sea);
    explain(UNCHARTED, (i) => gaps.data[i] === 1);

    const notes: string[] = [];
    const channels = createMask(raster.size, raster.size, raster.cellSizeM);
    for (const stretch of inputs.anadromous) burnPaths(raster, stretch.paths, channels);
    const toMouth = distanceToMask(mouthMask(channels, sea, { ringM: MOUTH_RING_M }));
    const mouths = explain(
      RIVER_MOUTH,
      (i) => surface.sea.data[i] === 1 && toMouth.data[i]! <= RIVER_MOUTH_CLOSED_M,
    );

    const spawning: string[] = [];
    for (const closure of inputs.fishingClosures) {
      if (!species.closures.includes(closure.kind)) continue;
      const reason = CLOSURE_TEXT[closure.kind](closure.name);
      if (closure.kind === 'spawning' && !season.closed) {
        spawning.push(closure.name);
        continue;
      }
      const area = closedWater(inputs, closure);
      if (explain(reason, (i) => surface.sea.data[i] === 1 && area.data[i] === 1)) {
        notes.push(reason.text);
      }
    }

    if (spawning.length > 0) {
      notes.push(
        `Cod spawning grounds here close from 1 January to 30 April: ${[...new Set(spawning)].join(', ')}.`,
      );
    }

    const score = applyMask(surface.score, keep);
    const scored = score.data.some(Number.isFinite);
    if (!scored && notes.length === 0) {
      notes.push('No shore within reach of a cast in this area.');
    }
    if (mouths) notes.push('Water within 100 m of a salmon, sea trout or char river is left out.');
    if (scored) {
      if (species.modelNote) notes.push(species.modelNote);
      if (inputFailed(inputs, 'streams') && species.weights['sea-inflow']) {
        notes.push('The river network did not answer, so river outflows are not counted.');
      }
      notes.push(
        'Reads the sea chart within a 60 m cast. No current is measured, and the footing, the access and local rules need checking on site. Not for navigation.',
      );
    }
    return {
      score,
      notes,
      terms: scored
        ? surface.terms.map((term) => ({ ...term, grid: applyMask(term.grid, keep) }))
        : [],
      shorePlan: {
        scope,
        reasons,
        bearing: applyMask(surface.castBearing, keep),
        depthM: applyMask(surface.castDepthM, keep),
      },
      validUntil,
    };
  },
};
