import {
  BEAVER_MODES,
  beaverMode,
  beaverSurface,
  createGrid,
  createMask,
  describeBeaverSignal,
  distanceToMask,
  fillRings,
  HUNT_PERMISSION_NOTE,
  huntQuality,
  resampleLine,
  weightsCaption,
  type BeaverMode,
  type BeaverSignalKey,
  type Mask,
} from '@atlas/potential';
import { projectToRaster, type CellRaster } from './cells.js';
import {
  inputFailed,
  STREAM_REAL_CHANNEL,
  type CellInputs,
  type SpeciesObservation,
  type StreamFeature,
} from './inputs.js';
import type { DeriveModel, ModelResult } from './models.js';
import { buildChannels, CHANNEL_SAMPLE_M, paintDischarge } from './river.js';

/**
 * Beaver dam habitat, on the river model's own channel fields.
 *
 * The vocabulary is `habitat`, not `hunt`: everything the hunt vocabulary turns
 * on — stands, sight lines, wind — plans a wait over open ground, and a reach of
 * stream is neither.
 */

/**
 * How far along a watercourse one record speaks for. A family's territory is
 * usually one to a few kilometres of bank, so this is the cautious end of it.
 */
const OCCUPIED_WITHIN_M = 1000;

/**
 * Inputs this surface cannot do without.
 *
 * Each decides what is scored at all, and an input that failed looks exactly
 * like ground that holds nothing. So the cell is failed and asked for again,
 * instead of storing "no beaver here" because of a network fault.
 */
const REQUIRED = [
  ['streams', 'the river network'],
  ['terrain', 'the elevation'],
  ['treeSpecies', 'the tree-species map'],
  ['landCover', 'the land cover'],
  ['observations', 'the beaver records'],
] as const;

/** Mark each record's own pixel. Records off the raster are ignored. */
function recordMask(raster: CellRaster, records: readonly SpeciesObservation[]): Mask {
  const mask = createMask(raster.size, raster.size, raster.cellSizeM);
  for (const { position } of records) {
    const [px, py] = projectToRaster(raster, position[0], position[1]);
    const x = Math.round(px);
    const y = Math.round(py);
    if (x >= 0 && y >= 0 && x < mask.width && y < mask.height) mask.data[y * mask.width + x] = 1;
  }
  return mask;
}

/**
 * Metres of channel inside the cell itself, and how many satisfy each test.
 *
 * Measured by walking the lines at the model's own spacing. Counting pixels
 * would shorten every diagonal reach by up to a third, and the raster's padding
 * is left out so neighbouring cells do not both claim the same water.
 */
function channelLengths(
  raster: CellRaster,
  streams: readonly StreamFeature[],
  tests: readonly ((index: number) => boolean)[],
): { readonly totalM: number; readonly matchingM: readonly number[] } {
  const matchingM = tests.map(() => 0);
  let totalM = 0;
  const from = raster.pad;
  const to = raster.size - raster.pad;
  for (const stream of streams) {
    for (const path of stream.paths) {
      const line = path.map(([lng, lat]) => {
        const [x, y] = projectToRaster(raster, lng, lat);
        return { x, y };
      });
      const samples = resampleLine(line, CHANNEL_SAMPLE_M / raster.cellSizeM);
      for (let i = 1; i < samples.length; i++) {
        const a = samples[i - 1]!;
        const b = samples[i]!;
        const x = Math.round((a.x + b.x) / 2);
        const y = Math.round((a.y + b.y) / 2);
        if (x < from || y < from || x >= to || y >= to) continue;
        const lengthM = Math.hypot(b.x - a.x, b.y - a.y) * raster.cellSizeM;
        totalM += lengthM;
        tests.forEach((test, t) => {
          if (test(y * raster.size + x)) matchingM[t]! += lengthM;
        });
      }
    }
  }
  return { totalM, matchingM };
}

const km = (metres: number): string => (metres / 1000).toFixed(1);

export const beaverModel: DeriveModel = {
  layer: 'beaver',
  label: 'Beaver habitat',
  targets: BEAVER_MODES.map((mode) => ({
    value: mode.id,
    label: mode.label,
    caption: weightsCaption(mode.nameEn, mode.weights, 'wood and water', mode.modelNote),
    group: mode.group,
  })),
  rev: 1,
  catalog: true,
  inputs: {
    terrain: true,
    lakes: true,
    streams: true,
    landCover: true,
    treeSpecies: true,
    catchments: true,
    harvest: true,
  },
  targetInputs(target) {
    return { observationsTaxonId: (beaverMode(target) ?? BEAVER_MODES[0]!).presenceTaxonId };
  },
  vocabulary: 'habitat',
  describeSignal(key, value) {
    return describeBeaverSignal(key as BeaverSignalKey, value);
  },
  run(inputs: CellInputs, target: string): ModelResult {
    const { raster } = inputs;
    const mode = beaverMode(target) ?? BEAVER_MODES[0]!;
    for (const [id, subject] of REQUIRED) {
      if (!inputFailed(inputs, id)) continue;
      const reason = inputs.records.find((r) => r.id === id)?.detail ?? 'no answer';
      throw new Error(`cannot read ${subject}: ${id} input failed (${reason})`);
    }
    const nothing = (note: string): ModelResult => ({
      score: createGrid(raster.size, raster.size, raster.cellSizeM),
      notes: [note],
    });

    // Presence decides whether the area is scored at all. The terrain signals
    // describe good dam water in valleys beavers have not returned to.
    const records = inputs.observations.filter((record) => record.precisionM !== null);
    if (records.length === 0) {
      return nothing(
        `No precise Artskart record of ${mode.nameNo.toLowerCase()} in this area, so nothing is scored. ` +
          'That means nobody has reported one here, not that there are none.',
      );
    }
    const streams = inputs.streams.filter(
      (s) => s.ltema === STREAM_REAL_CHANNEL && s.paths.length > 0,
    );
    if (streams.length === 0) return nothing('No mapped river or stream in this area.');

    const fields = buildChannels(
      raster,
      streams,
      inputs.terrain,
      paintDischarge(raster, inputs.catchments),
    );
    const lakes = createMask(raster.size, raster.size, raster.cellSizeM);
    for (const lake of inputs.lakes) {
      fillRings(
        lakes,
        lake.rings.map((ring) => ring.map(([lng, lat]) => projectToRaster(raster, lng, lat))),
      );
    }

    const surface = beaverSurface(
      {
        channel: fields.channel,
        gradientPercent: fields.gradientPercent,
        magnitude: fields.magnitude,
        lakes,
        landCover: inputs.landCover,
        treeSpecies: inputs.treeSpecies,
      },
      { mode },
    );

    const fromRecord = distanceToMask(recordMask(raster, records));
    const capable = (i: number): boolean => surface.capable.data[i] === 1;
    const { totalM, matchingM } = channelLengths(raster, streams, [
      capable,
      (i) => capable(i) && fromRecord.data[i]! <= OCCUPIED_WITHIN_M,
    ]);
    const lengthNote =
      `${km(matchingM[0]!)} of ${km(totalM)} km of stream here has a grade and size beavers can dam; ` +
      `${km(matchingM[1]!)} km of that is within ${OCCUPIED_WITHIN_M / 1000} km of a recorded beaver.`;

    const years = records.map((r) => r.observedYear).filter((year) => year !== null);
    const newest = years.length > 0 ? ` (newest ${Math.max(...years)})` : '';
    const presenceNote =
      `Artskart has ${records.length} precise ${mode.nameNo.toLowerCase()} record${records.length === 1 ? '' : 's'} in and around this area${newest}. ` +
      'Streams without a record have not necessarily been looked at.';

    return {
      score: surface.score,
      absolute: huntQuality({
        harvest: inputs.harvest?.felt[mode.harvestKey] ?? null,
        strongHarvest: mode.strongHarvest,
      }),
      // A surface that declined has to lead with why: the preparation pill shows
      // the first note when nothing in view is scored.
      notes: [
        ...(surface.terms.length > 0
          ? [lengthNote, ...surface.notes]
          : [...surface.notes, lengthNote]),
        presenceNote,
        ...harvestNotes(inputs, mode),
        mode.modelNote,
        HUNT_PERMISSION_NOTE,
      ],
      terms: surface.terms,
    };
  },
};

/** The kommune's bag: a rough sign of numbers, never of permission. */
function harvestNotes(inputs: CellInputs, mode: BeaverMode): string[] {
  const { harvest } = inputs;
  const felt = harvest?.felt[mode.harvestKey] ?? null;
  if (!harvest?.kommuneName || felt === null) return [];
  const season = harvest.seasons[mode.harvestKey] ?? 'the latest published season';
  return [
    `${harvest.kommuneName} felled ${felt} ${mode.nameNo.toLowerCase()} in ${season} (SSB, rounded to the nearest 10). ` +
      'The kommune decides whether hunting is open; this figure does not say that it is now.',
  ];
}
