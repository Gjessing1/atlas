import {
  layerIsContextual,
  normalizeLayerOptions,
  optionChoiceSections,
  overlayTileUrl,
} from '@atlas/core';
import { describe, expect, it } from 'vitest';
import { derivedLayerMeta, derivedLayerMetas, POTENTIAL_PROFILE_TAG } from './catalog.js';
import { beaverModel } from './beaver.js';
import { huntModel } from './hunt.js';
import { lakeModel } from './lake.js';
import { diagnosticModel, DERIVE_MODELS } from './models.js';
import { riverModel } from './river.js';
import { skarvModel } from './skarv.js';

describe('derived layers in the catalog', () => {
  it('offers the models with an opinion and withholds the diagnostic one', () => {
    const ids = derivedLayerMetas().map((meta) => meta.id);
    expect(ids).toContain('lake-fishing');
    expect(ids).not.toContain(diagnosticModel.layer);
    // Guard against a future model shipping to users by forgetting the flag.
    expect(derivedLayerMetas(DERIVE_MODELS).length).toBe(
      DERIVE_MODELS.filter((m) => m.catalog).length,
    );
  });

  it('carries the target as a layer option, defaulting to the model’s first', () => {
    const meta = derivedLayerMeta(lakeModel);
    const option = meta.options?.find((o) => o.key === 'target');
    expect(option?.defaultValue).toBe(lakeModel.targets[0]!.value);
    expect(option?.choices.map((c) => c.value)).toEqual(lakeModel.targets.map((t) => t.value));
    // The chip teaches what it tunes; a bare species name teaches nothing.
    expect(option?.choices[0]?.caption).toMatch(/weigh heaviest/);
  });

  it('offers rut and general roe deer as adjacent, distinct targets', () => {
    const option = derivedLayerMeta(huntModel).options?.find(
      (candidate) => candidate.key === 'target',
    );
    expect(option?.choices.slice(0, 2)).toEqual([
      expect.objectContaining({ value: 'radyr', label: 'Roe deer ▸ rut' }),
      expect.objectContaining({ value: 'radyr-generell', label: 'Roe deer ▸ general' }),
    ]);
  });

  it('groups every target under a picker heading, in contiguous runs', () => {
    for (const meta of derivedLayerMetas()) {
      const choices = meta.options!.find((o) => o.key === 'target')!.choices;
      expect(choices.every((c) => typeof c.group === 'string')).toBe(true);
      const sections = optionChoiceSections(choices);
      // Contiguous: each heading appears once, so no group is split in two.
      expect(new Set(sections.map((s) => s.group)).size).toBe(sections.length);
    }
    const hunt = derivedLayerMeta(huntModel).options!.find((o) => o.key === 'target')!;
    expect(optionChoiceSections(hunt.choices).map((s) => s.group)).toEqual([
      'Deer',
      'Forest grouse',
      'Ptarmigan',
      'Small game',
    ]);
  });

  it('offers the added species and quarries, each saying what it cannot see', () => {
    const values = (meta: ReturnType<typeof derivedLayerMeta>) =>
      meta.options!.find((o) => o.key === 'target')!.choices;
    const lake = values(derivedLayerMeta(lakeModel));
    for (const id of ['harr', 'sik', 'gjors', 'lake']) {
      expect(lake.map((c) => c.value)).toContain(id);
    }
    expect(lake.find((c) => c.value === 'gjors')!.caption).toMatch(/Artskart record/);
    const river = values(derivedLayerMeta(riverModel)).map((c) => c.value);
    expect(river).toEqual(expect.arrayContaining(['harr', 'lake', 'sjoroye']));
    expect(river).not.toContain('sik');
    const hunt = values(derivedLayerMeta(huntModel));
    for (const id of ['jerpe', 'rugde', 'rodrev', 'ringdue', 'villrein']) {
      expect(hunt.map((c) => c.value)).toContain(id);
    }
    expect(hunt.find((c) => c.value === 'ringdue')!.caption).toMatch(/not the crop/);
    expect(hunt.find((c) => c.value === 'villrein')!.caption).toMatch(/24 villrein areas/);
  });

  it('offers skarv as habitat, with both species and what the surface cannot know', () => {
    const meta = derivedLayerMeta(skarvModel);
    expect(derivedLayerMetas().map((m) => m.id)).toContain('skarv');
    expect(meta.derived?.vocabulary).toBe('habitat');
    const { choices } = meta.options!.find((o) => o.key === 'target')!;
    expect(choices.map((c) => c.label)).toEqual(['Great cormorant', 'European shag']);
    expect(choices[0]!.caption).toMatch(/resting rocks and diving depth .*not where birds are/);
  });

  it('offers beaver as habitat, never as a stand plan or fishing water', () => {
    const meta = derivedLayerMeta(beaverModel);
    expect(derivedLayerMetas().map((m) => m.id)).toContain('beaver');
    expect(meta.derived?.vocabulary).toBe('habitat');
    expect(meta.derived?.legend.map((band) => band.label)).toEqual([
      'Less suited',
      'Possible habitat',
      'Good habitat',
      'Best habitat here',
    ]);
    const [choice] = meta.options!.find((o) => o.key === 'target')!.choices;
    expect(choice).toMatchObject({ value: 'demning', label: 'Beaver ▸ dams' });
    expect(choice!.caption).toMatch(/Dam habitat only/);
  });

  it('names the ramp in the model’s own vocabulary', () => {
    const legend = derivedLayerMeta(lakeModel).derived?.legend ?? [];
    expect(legend.map((band) => band.label)).toEqual([
      'Quiet',
      'Worth a cast',
      'Promising water',
      'Prime',
    ]);
    expect(legend.every((band) => band.color.startsWith('rgba('))).toBe(true);
    expect(derivedLayerMeta(lakeModel).derived?.ramp?.length).toBeGreaterThan(8);
    expect(derivedLayerMeta(riverModel).derived?.ramp).toBeUndefined();
  });

  it('is drawn from the derive service, not the overlay proxy', () => {
    const meta = derivedLayerMeta(lakeModel);
    const options = normalizeLayerOptions(meta.options, { target: 'gjedde' });
    expect(overlayTileUrl('', meta, options)).toBe(
      '/api/potential/lake-fishing/gjedde/{z}/{x}/{y}.png',
    );
    // A tap is answered by the explain endpoint, which returns reasoning —
    // the overlay identify route knows nothing about derived layers.
    expect(meta.identify).toBe(false);
  });

  /**
   * The tag is still the guard that keeps a device on an older bundle — which
   * hid every tagged row outside its profile — from listing a row it would
   * request from `/api/overlay/…` and render permanently blank. Current
   * bundles offer the rows everywhere; the tag makes them lead Fish & Hunt's
   * list and scopes its quarry switch.
   */
  it('belongs to Fish & Hunt and no other profile', () => {
    for (const meta of derivedLayerMetas()) {
      expect(layerIsContextual(meta, 'fishhunt')).toBe(true);
      for (const profile of ['explore', 'drive', 'bike', 'hike', 'run', 'ski', 'curiosities']) {
        expect(layerIsContextual(meta, profile)).toBe(false);
      }
    }
    expect(derivedLayerMeta(lakeModel).profiles).toEqual([POTENTIAL_PROFILE_TAG]);
  });

  it('draws only where cells exist, and says so rather than reading as empty', () => {
    const meta = derivedLayerMeta(lakeModel);
    expect(meta.minzoom).toBe(11);
    // A lake's shoreline is drawn again from its polygon, one zoom past the other surfaces.
    expect(meta.maxzoom).toBe(14);
    expect(derivedLayerMeta(riverModel).maxzoom).toBe(13);
    // Said to whoever opens the text about the estimates, not under every switched-on layer.
    expect(meta.coverageNote).toBeUndefined();
    expect(meta.derived?.about?.join(' ')).toMatch(/not covered/);
    expect(meta.derived?.seasons?.map((s) => s.value)).toEqual([
      'spring',
      'summer',
      'autumn',
      'winter',
    ]);
    expect(derivedLayerMeta(riverModel).derived?.seasons).toBeUndefined();
  });
});
