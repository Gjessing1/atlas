import { describe, expect, it } from 'vitest';
import {
  altitudePlausible,
  BEAVER_SIGNALS,
  depthBandFor,
  describeDepthBand,
  FISH_GROUPS,
  FISH_SPECIES,
  fishSpecies,
  HUNT_SIGNALS,
  LAKE_SIGNALS,
  QUARRIES,
  QUARRY_GROUPS,
  quarry,
  quarryByLabel,
  RIVER_SIGNALS,
  SEA_GROUPS,
  SEA_SIGNALS,
  SEA_SPECIES,
  seasonAt,
  signalMeta,
  weightsCaption,
} from './index.js';

describe('signal registries', () => {
  it('has unique keys across every registry', () => {
    const keys = [
      ...LAKE_SIGNALS,
      ...RIVER_SIGNALS,
      ...HUNT_SIGNALS,
      ...BEAVER_SIGNALS,
      ...SEA_SIGNALS,
    ].map((s) => s.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('gives every signal a label and a sentence behind it', () => {
    for (const signal of [
      ...LAKE_SIGNALS,
      ...RIVER_SIGNALS,
      ...HUNT_SIGNALS,
      ...BEAVER_SIGNALS,
      ...SEA_SIGNALS,
    ]) {
      expect(signal.label.length).toBeGreaterThan(2);
      expect(signal.about.length).toBeGreaterThan(10);
    }
    expect(signalMeta('inlet')?.label).toBe('Inflow mouth');
    expect(signalMeta('nope')).toBeUndefined();
  });
});

it('resolves a stand saved under the old Norwegian names', () => {
  expect(quarryByLabel('Elg')?.id).toBe(quarryByLabel('Moose')?.id);
  expect(quarryByLabel('Rådyr ▸ brunst')?.id).toBe('radyr');
  expect(quarryByLabel('Rådyr ▸ generell')?.id).toBe('radyr-generell');
});

describe('fish species', () => {
  it('weights only signals that exist', () => {
    const lake = new Set<string>(LAKE_SIGNALS.map((s) => s.key));
    const river = new Set<string>(RIVER_SIGNALS.map((s) => s.key));
    for (const species of FISH_SPECIES) {
      for (const [key, weight] of Object.entries(species.lakeWeights)) {
        expect(lake.has(key)).toBe(true);
        expect(weight).toBeGreaterThan(0);
      }
      for (const [key, weight] of Object.entries(species.riverWeights)) {
        expect(river.has(key)).toBe(true);
        expect(weight).toBeGreaterThan(0);
      }
    }
  });

  it('keeps depth bands ordered and plausible', () => {
    for (const species of FISH_SPECIES) {
      const band = species.depthBandM;
      if (!band) continue;
      expect(band.min).toBeLessThanOrEqual(band.peakMin);
      expect(band.peakMin).toBeLessThanOrEqual(band.peakMax);
      expect(band.peakMax).toBeLessThanOrEqual(band.max);
    }
    // Char hold deeper than trout — the distinction the bathymetric model turns on.
    expect(fishSpecies('roye')!.depthBandM!.peakMin).toBeGreaterThan(
      fishSpecies('orret')!.depthBandM!.peakMax,
    );
  });

  it('shifts the band for the season and says which band is in use', () => {
    const trout = fishSpecies('orret')!;
    expect(depthBandFor(trout, 'spring')).toEqual(trout.depthBandM);
    expect(depthBandFor(trout, 'summer')!.peakMin).toBe(4);
    expect(describeDepthBand(trout, 'summer')).toBe('Summer band 4–9 m');
    // River targets have no depth band at all, and say so rather than inventing one.
    expect(describeDepthBand(fishSpecies('laks')!, 'summer')).toBeNull();
  });

  it('picks the season from the date', () => {
    expect(seasonAt(new Date('2026-07-27T10:00:00Z'))).toBe('summer');
    expect(seasonAt(new Date('2026-01-05T10:00:00Z'))).toBe('winter');
    expect(seasonAt(new Date('2026-10-05T10:00:00Z'))).toBe('autumn');
    expect(seasonAt(new Date('2026-04-05T10:00:00Z'))).toBe('spring');
    // 1 September, 00:30 in Norway: still August on a server that keeps UTC.
    expect(seasonAt(new Date('2026-08-31T22:30:00Z'))).toBe('autumn');
  });

  it('lets an observation overrule the altitude rule in both directions', () => {
    const pike = fishSpecies('gjedde')!;
    expect(altitudePlausible(pike, 200)).toBe(true);
    expect(altitudePlausible(pike, 1100)).toBe(false);
    // Presence-only data: a recorded observation wins outright.
    expect(altitudePlausible(pike, 1100, true)).toBe(true);
    // And absence proves nothing, so the caller may still pass false.
    expect(altitudePlausible(fishSpecies('orret')!, 100, false)).toBe(false);
  });

  it('marks exactly the sea-run species anadromous', () => {
    expect(FISH_SPECIES.filter((s) => s.anadromous).map((s) => s.id)).toEqual([
      'laks',
      'sjoorret',
      'sjoroye',
    ]);
  });

  it('gates only rows that carry the evidence the gate needs', () => {
    for (const species of FISH_SPECIES as readonly FishSpeciesRow[]) {
      // A presence gate with no taxon to ask Artskart about would silence
      // every lake; a stock gate only means anything on sea-run water.
      if (species.presenceRequired) expect(species.presenceTaxonId).not.toBeNull();
      if (species.registeredStocksOnly) expect(species.anadromous).toBe(true);
    }
    expect(fishSpecies('gjors')!.presenceRequired).toBe(true);
    expect(fishSpecies('sjoroye')!.registeredStocksOnly).toBe(true);
  });

  it('reads each new species by the structure it is known for', () => {
    const leading = (weights: Readonly<Record<string, number | undefined>>) =>
      Object.entries(weights).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0]![0];
    // Grayling hold in current: at a lake's outflow, in a river's riffles.
    expect(leading(fishSpecies('harr')!.lakeWeights)).toBe('outlet');
    expect(leading(fishSpecies('harr')!.riverWeights)).toBe('riffle');
    // Burbot are bottom fish; zander follow productive lowland water.
    expect(leading(fishSpecies('lake')!.lakeWeights)).toBe('structure');
    expect(leading(fishSpecies('gjors')!.lakeWeights)).toBe('productivity');
    expect(leading(fishSpecies('sik')!.lakeWeights)).toBe('depth-band');
    expect(leading(fishSpecies('sjoroye')!.riverWeights)).toBe('pool');
    // Sik and lake hold deeper than trout; burbot come up to spawn in winter.
    expect(fishSpecies('sik')!.depthBandM!.peakMin).toBeGreaterThan(
      fishSpecies('orret')!.depthBandM!.peakMin,
    );
    expect(fishSpecies('lake')!.seasonalDepthShiftM.winter).toBeLessThan(0);
    expect(describeDepthBand(fishSpecies('lake')!, 'winter')).toBe('Winter band 3–18 m');
  });

  it('says in the caption what a coarse row cannot see', () => {
    const sik = fishSpecies('sik')!;
    const caption = weightsCaption(sik.nameEn, sik.lakeWeights, 'x', sik.modelNote);
    expect(caption).toMatch(/^Whitefish — holding depth and productivity weigh heaviest\. /);
    expect(caption).toContain('coarse model');
  });
});

type FishSpeciesRow = (typeof FISH_SPECIES)[number] & {
  readonly presenceRequired?: boolean;
  readonly registeredStocksOnly?: boolean;
};

describe('picker groups', () => {
  /** Groups as the picker meets them: contiguous runs, in declared order. */
  const runs = (rows: readonly { group: string }[]) =>
    rows.map((r) => r.group).filter((g, i, all) => i === 0 || all[i - 1] !== g);

  it('lists each group once, contiguously, in the declared order', () => {
    expect(runs(FISH_SPECIES)).toEqual([...FISH_GROUPS]);
    expect(runs(QUARRIES)).toEqual([...QUARRY_GROUPS]);
  });

  it('keeps the long-standing defaults first', () => {
    expect(FISH_SPECIES[0]!.id).toBe('orret');
    expect(QUARRIES[0]!.id).toBe('radyr');
  });
});

describe('quarry profiles', () => {
  it('weights only hunt signals that exist', () => {
    const hunt = new Set<string>(HUNT_SIGNALS.map((s) => s.key));
    for (const q of QUARRIES) {
      expect(Object.keys(q.weights).length).toBeGreaterThan(2);
      for (const [key, weight] of Object.entries(q.weights)) {
        expect(hunt.has(key)).toBe(true);
        expect(weight).toBeGreaterThan(0);
      }
    }
  });

  it('models the tree-line species relative to the tree line, not to an elevation', () => {
    // A fixed elevation would travel wrongly from Sørlandet to Finnmark.
    expect(quarry('lirype')!.treeLineBandM).not.toBeNull();
    expect(quarry('fjellrype')!.treeLineBandM!.peakMin).toBeGreaterThan(
      quarry('lirype')!.treeLineBandM!.peakMin,
    );
    expect(quarry('radyr')!.treeLineBandM).toBeNull();
    expect(quarry('radyr-generell')!.treeLineBandM).toBeNull();
  });

  it('keeps the shy quarry further from roads than the tolerant one', () => {
    expect(quarry('hjort')!.disturbanceBufferM).toBeGreaterThan(
      quarry('radyr')!.disturbanceBufferM,
    );
  });

  it('gives elg browse and storfugl mature pine as their leading signal', () => {
    const leading = (id: string) =>
      Object.entries(quarry(id)!.weights).sort((a, b) => b[1] - a[1])[0]![0];
    expect(leading('elg')).toBe('browse');
    expect(leading('storfugl')).toBe('pine-mature');
    expect(leading('radyr')).toBe('edge-farmland');
    expect(leading('radyr-generell')).toBe('edge-farmland');
  });

  it('reads each new quarry by the ground it is known for', () => {
    const leading = (id: string) =>
      Object.entries(quarry(id)!.weights).sort((a, b) => b[1] - a[1])[0]![0];
    expect(leading('jerpe')).toBe('cover-mature');
    expect(leading('rugde')).toBe('browse');
    expect(leading('rodrev')).toBe('edge-farmland');
    expect(leading('ringdue')).toBe('edge-farmland');
    expect(leading('villrein')).toBe('treeline');
    // Jerpe's ground is spruce with deciduous through it; pine is storfugl's.
    expect(quarry('jerpe')!.weights['pine-mature']).toBeUndefined();
    // A fox lives beside the farm, so disturbance is not held against it.
    expect(quarry('rodrev')!.weights.quiet).toBeUndefined();
    // Reindeer keep the widest berth of anything in the table.
    const buffers = QUARRIES.map((q) => q.disturbanceBufferM);
    expect(quarry('villrein')!.disturbanceBufferM).toBe(Math.max(...buffers));
  });

  it('confines villrein to its areas and says so wherever it is offered', () => {
    const villrein = quarry('villrein')!;
    expect(villrein.range?.id).toBe('villrein');
    expect(villrein.treeLineBandM).not.toBeNull();
    expect(weightsCaption(villrein.nameEn, villrein.weights, 'x', villrein.modelNote)).toContain(
      'only inside the 24 villrein areas',
    );
    // No other quarry is range-gated: a gate on ground the animal shares with
    // others would silently drop a surface somebody relies on.
    expect(QUARRIES.filter((q) => 'range' in q).map((q) => q.id)).toEqual(['villrein']);
  });

  it('never lets the ringdue row imply what grows on a field', () => {
    const ringdue = quarry('ringdue')!;
    expect(ringdue.modelNote).toContain('not the crop');
    // The heaviest term is the field edge, which AR5 does know.
    expect(Object.keys(ringdue.weights)).not.toContain('browse');
  });

  it('keeps rut calling distinct from the general roe-deer profile', () => {
    const rut = quarry('radyr')!;
    const general = quarry('radyr-generell')!;
    expect(rut.targetLabel).toBe('Roe deer ▸ rut');
    expect(general.targetLabel).toBe('Roe deer ▸ general');
    expect(rut.conditionsProfile).toBe('roe-rut');
    expect(rut.weights.warmth).toBeUndefined();
    expect(general.weights.warmth).toBeGreaterThan(0);
    expect(rut.standDistanceBandM.peakMax).toBe(60);
    expect(general.standDistanceBandM.peakMin).toBe(100);
  });
});

describe('quarry season data', () => {
  it('keeps regulatory dates out of habitat rows', () => {
    const data = JSON.stringify(QUARRIES);
    expect(data).not.toMatch(/jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|\d{4}-\d{2}-\d{2}/i);
    for (const q of QUARRIES) {
      expect(Object.keys(q)).not.toContain('season');
      expect(Object.keys(q)).not.toContain('seasonFrom');
      expect(Object.keys(q)).not.toContain('seasonTo');
    }
  });
});

describe('sea species', () => {
  it('weights only signals that exist, on ordered depth bands', () => {
    const known = new Set<string>(SEA_SIGNALS.map((s) => s.key));
    for (const { weights, depthBandM: band } of SEA_SPECIES) {
      expect(Object.keys(weights).every((key) => known.has(key))).toBe(true);
      expect(band.min).toBeLessThan(band.peakMin);
      expect(band.peakMin).toBeLessThan(band.peakMax);
      expect(band.peakMax).toBeLessThan(band.max);
    }
  });

  it('keeps ids apart from the freshwater rows, and groups contiguous', () => {
    const fresh = new Set<string>(FISH_SPECIES.map((s) => s.id));
    expect(SEA_SPECIES.filter((s) => fresh.has(s.id))).toEqual([]);
    const runs = SEA_SPECIES.map((s) => s.group).filter((g, i, all) => g !== all[i - 1]);
    expect(runs).toEqual([...SEA_GROUPS]);
  });

  it('applies the total ban to every target, and the cod ban to cod alone', () => {
    expect(SEA_SPECIES.every((s) => (s.closures as readonly string[]).includes('all'))).toBe(true);
    expect(
      SEA_SPECIES.filter((s) => (s.closures as readonly string[]).includes('cod')).map((s) => s.id),
    ).toEqual(['torsk']);
  });
});
