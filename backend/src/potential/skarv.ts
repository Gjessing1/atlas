import {
  applyMask,
  createGrid,
  createMask,
  describeSkarvSignal,
  fillRings,
  huntQuality,
  SKARV_ACCESS_NOTE,
  SKARV_ACT_URL,
  SKARV_RULES_END,
  SKARV_RULES_ENDED,
  SKARV_SEASON_URL,
  SKARV_SPECIES,
  skarvRule,
  skarvSpecies,
  skarvSurface,
  weightsCaption,
  type PotentialScopeReason,
  type SkarvSignalKey,
  type SkarvSpecies,
} from '@atlas/potential';
import { projectToRaster } from './cells.js';
import { describeProtection } from './hunt.js';
import { inputFailed, type CellInputs, type ProtectedArea } from './inputs.js';
import type { DeriveModel, ModelResult } from './models.js';
import { chartGaps, UNCHARTED } from './shoreModel.js';

/**
 * Skarv along the coast, on the sea chart the shore fishing surface reads.
 *
 * The vocabulary is `habitat`: the hunt vocabulary plans stands and sight lines over open ground,
 * which says nothing about a bird passing a skerry. What a hunter needs beside the map is the law,
 * so the season, the access and the reserves are part of every answer.
 */

const FALLBACK = SKARV_SPECIES[0]!;

/**
 * Protection that exists for the animals or the place itself. On the coast most of these are seabird
 * reserves, and many ban hunting, landing or both. Atlas cannot read the regulation, so it ranks
 * nothing inside one instead of pointing a hunter there. Landscape areas, national parks and marine
 * protected areas usually allow hunting: they are named, and stay scored.
 */
const RESERVE = /naturreservat|dyre(livs)?fredning|biotopvern/i;

const OPEN_WATER: PotentialScopeReason = {
  key: 'open-water',
  label: 'Open water',
  text: 'Away from any shore or skerry. This surface reads only the water along land.',
};

const reserveReason = (area: ProtectedArea): PotentialScopeReason => ({
  key: 'reserve',
  label: 'Protected area',
  text:
    `${area.name ?? 'A protected area'} is protected for its wildlife or nature, so nothing is ranked here. ` +
    'Hunting, and often landing, may be banned: read its regulation.',
});

export const skarvModel: DeriveModel = {
  layer: 'skarv',
  label: 'Skarv along the coast',
  targets: SKARV_SPECIES.map((species) => ({
    value: species.id,
    label: species.nameNo,
    caption: weightsCaption(
      species.nameEn,
      species.weights,
      'skerries and depth',
      species.modelNote,
    ),
    group: species.group,
  })),
  rev: 1,
  catalog: true,
  attribution: '© Kartverket (sea chart), Miljødirektoratet and SSB data',
  inputs: { seaChart: true, protectedAreas: true, harvest: true },
  vocabulary: 'habitat',
  describeSignal: (key, value, target) =>
    describeSkarvSignal(key as SkarvSignalKey, value, skarvSpecies(target) ?? FALLBACK),
  run(inputs, target): ModelResult {
    const { raster, seaChart: chart } = inputs;
    const species = skarvSpecies(target) ?? FALLBACK;
    // Each decides what may be ranked. Without one, the cell would point at a reserve, or at a
    // protected species, so it fails and is asked for again.
    const required = [
      'seaChart',
      'protectedAreas',
      ...(species.id === 'toppskarv' ? ['harvest'] : []),
    ];
    for (const record of inputs.records) {
      if (record.ok || !required.includes(record.id)) continue;
      throw new Error(`${record.label} did not answer (${record.detail})`);
    }
    if (!chart) throw new Error('no sea chart');

    const now = Date.now();
    const ended = now >= SKARV_RULES_END;
    const kommune = inputs.harvest?.kommuneNumber ?? null;
    const rule = skarvRule(species, kommune, now);
    const validUntil = ended ? undefined : SKARV_RULES_END;
    const nothing = (...notes: string[]): ModelResult => ({
      score: createGrid(raster.size, raster.size, raster.cellSizeM),
      notes,
      validUntil,
    });
    const season =
      rule?.text ??
      (ended
        ? SKARV_RULES_ENDED
        : 'The season here could not be worked out. Check it before you hunt.');
    // Toppskarv is protected in most of the country, and its places there are not for a hunting map.
    // So it is ranked only where a season is known to exist, not wherever none is known to be missing.
    if (species.id === 'toppskarv' && !rule?.open) return nothing(season, SKARV_SEASON_URL);

    const surface = skarvSurface(
      { width: raster.size, height: raster.size, cellSizeM: raster.cellSizeM, chart },
      species,
    );
    if (!surface.sea.data.includes(1)) {
      return nothing('The sea chart shows no coast in this area.');
    }

    const reasons: PotentialScopeReason[] = [];
    const scope = createGrid(raster.size, raster.size, raster.cellSizeM);
    const keep = createMask(raster.size, raster.size, raster.cellSizeM);
    keep.data.set(surface.strip.data);
    const explain = (reason: PotentialScopeReason, where: (i: number) => boolean) => {
      let any = false;
      for (let i = 0; i < scope.data.length; i++) {
        if (!where(i)) continue;
        scope.data[i] = reasons.length + 1;
        keep.data[i] = 0;
        any = true;
      }
      if (any) reasons.push(reason);
    };
    explain(OPEN_WATER, (i) => surface.sea.data[i] === 1 && surface.strip.data[i] === 0);
    const gaps = chartGaps(chart.kind, surface.sea);
    explain(UNCHARTED, (i) => gaps.data[i] === 1);
    /** Areas that touch the shore this surface reads, reserves first: the note names only a few. */
    const onShore: { area: ProtectedArea; reserve: boolean }[] = [];
    for (const area of inputs.protectedAreas) {
      const reserve = RESERVE.test(area.kind ?? '');
      const inside = createMask(raster.size, raster.size, raster.cellSizeM);
      for (const polygon of area.polygons) {
        const one = createMask(raster.size, raster.size, raster.cellSizeM);
        fillRings(
          one,
          polygon.map((ring) => ring.map(([lng, lat]) => projectToRaster(raster, lng, lat))),
        );
        for (let i = 0; i < one.data.length; i++) if (one.data[i] === 1) inside.data[i] = 1;
      }
      if (inside.data.some((v, i) => v === 1 && surface.strip.data[i] === 1)) {
        onShore.push({ area, reserve });
      }
      if (!reserve) continue;
      // Its land too: a tap on the islet itself deserves the same answer.
      explain(reserveReason(area), (i) => inside.data[i] === 1);
    }

    const score = applyMask(surface.score, keep);
    const scored = score.data.some(Number.isFinite);
    const felt = species.harvestKey ? (inputs.harvest?.felt[species.harvestKey] ?? null) : null;
    return {
      score,
      ...(species.strongHarvest === null
        ? {}
        : { absolute: huntQuality({ harvest: felt, strongHarvest: species.strongHarvest }) }),
      notes: [
        season,
        ...(scored ? [] : ['No shore outside the protected areas to rank in this area.']),
        ...(onShore.length > 0
          ? [
              describeProtection(
                [...onShore]
                  .sort((a, b) => Number(b.reserve) - Number(a.reserve))
                  .map(({ area }) => area),
              ),
            ]
          : []),
        SKARV_ACCESS_NOTE,
        ...harvestNote(inputs, species, felt),
        species.modelNote,
        `Season: ${SKARV_SEASON_URL} · Hunting act: ${SKARV_ACT_URL}`,
      ],
      terms: scored
        ? surface.terms.map((term) => ({ ...term, grid: applyMask(term.grid, keep) }))
        : [],
      shorePlan: {
        scope,
        reasons,
        // No cast to describe: empty planes, which every client reads as nothing to say.
        bearing: createGrid(raster.size, raster.size, raster.cellSizeM),
        depthM: createGrid(raster.size, raster.size, raster.cellSizeM),
      },
      validUntil,
    };
  },
};

/** The kommune's bag, a rough sign of how common the hunt is there. */
function harvestNote(inputs: CellInputs, species: SkarvSpecies, felt: number | null): string[] {
  const name = inputs.harvest?.kommuneName;
  if (!name || !species.harvestKey || felt === null || inputFailed(inputs, 'harvest')) return [];
  const season = inputs.harvest?.seasons[species.harvestKey] ?? 'the latest published season';
  return [
    `${name} reported ${felt} ${species.nameNo.toLowerCase()} shot in ${season} (SSB, rounded to the nearest 10), fresh water included.`,
  ];
}
