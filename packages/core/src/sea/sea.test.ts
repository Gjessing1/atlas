import { describe, expect, it } from 'vitest';

import { decodeEntities, htmlText, inRings, wedgeRing, type LngLat } from './geometry.js';
import { SEA_LAYERS, seaPaint, seaTapLayers } from './seaLayers.js';
import {
  clipRing,
  encodeSpeedLimitRing,
  speedLimitCellBbox,
  speedLimitCellOf,
  speedLimitCellsNear,
  speedLimitRing,
} from './speedLimits.js';
import {
  compassPoint,
  DANGEROUS_WAVE_AREAS,
  dangerousWaveIdentify,
  directionList,
} from './waves.js';

const SQUARE: LngLat[] = [[10, 59], [11, 59], [11, 60], [10, 60], [10, 59]]; // prettier-ignore

describe('geometry', () => {
  it('counts a hole as outside', () => {
    const hole: LngLat[] = [[10.4, 59.4], [10.6, 59.4], [10.6, 59.6], [10.4, 59.6], [10.4, 59.4]]; // prettier-ignore
    expect(inRings({ lat: 59.2, lng: 10.2 }, [SQUARE, hole])).toBe(true);
    expect(inRings({ lat: 59.5, lng: 10.5 }, [SQUARE, hole])).toBe(false);
    expect(inRings({ lat: 58, lng: 10.5 }, [SQUARE])).toBe(false);
  });

  it('draws a wedge across north, clockwise', () => {
    const at = { lat: 59, lng: 10 };
    const ring = wedgeRing(at, 350, 10, 1000);
    expect(ring[0]).toEqual([10, 59]);
    expect(inRings({ lat: 59.005, lng: 10 }, [ring])).toBe(true);
    expect(inRings({ lat: 58.995, lng: 10 }, [ring])).toBe(false);
  });

  it('turns agency HTML into lines', () => {
    expect(htmlText('<p>Str&oslash;m &#176; <b>3</b> kn</p><ul><li>one</li><li>two</li></ul>')).toBe('Strøm ° 3 kn\n• one\n• two'); // prettier-ignore
    expect(decodeEntities('a &unknown; &#x41;')).toBe('a &unknown; A');
  });
});

describe('speed limit cells', () => {
  const boat = { lat: 59.4, lng: 10.6 };

  it('puts a position in the cell whose box holds it', () => {
    const [w, s, e, n] = speedLimitCellBbox(speedLimitCellOf(boat));
    expect(w <= boat.lng && boat.lng < e && s <= boat.lat && boat.lat < n).toBe(true);
    // About ten kilometres across here: small enough to send to a phone.
    expect((n - s) * 111).toBeGreaterThan(7);
    expect((n - s) * 111).toBeLessThan(12);
  });

  it('asks for the neighbours before the boat reaches them', () => {
    const [w, s, e] = speedLimitCellBbox(speedLimitCellOf(boat));
    const corner = speedLimitCellsNear({ lat: s + 0.001, lng: w + 0.001 });
    expect(corner.length).toBeGreaterThanOrEqual(4);
    expect(corner).toContainEqual(speedLimitCellOf({ lat: s - 0.001, lng: e - 0.02 }));
  });

  it('cuts a ring at the edge, closed, or drops it', () => {
    const cut = clipRing(SQUARE, [10.5, 59.5, 12, 61]);
    expect(cut[0]).toEqual(cut.at(-1));
    expect(inRings({ lat: 59.7, lng: 10.7 }, [cut])).toBe(true);
    expect(cut.every(([lng, lat]) => lng >= 10.5 && lat >= 59.5)).toBe(true);
    expect(clipRing(SQUARE, [12, 59, 13, 60])).toEqual([]);
  });

  it('carries an outline to about a metre', () => {
    const ring: LngLat[] = [[10.12345, 59.54321], [10.2, 59.6], [10.12345, 59.54321]]; // prettier-ignore
    const back = speedLimitRing(encodeSpeedLimitRing(ring));
    back.forEach(([lng, lat], i) => {
      expect(lng).toBeCloseTo(ring[i]![0], 6);
      expect(lat).toBeCloseTo(ring[i]![1], 6);
    });
  });
});

describe('dangerous waves', () => {
  it('holds every area, with a direction only where its own text names one', () => {
    expect(DANGEROUS_WAVE_AREAS).toHaveLength(24);
    // A phrase that no longer matches drops the direction; this fails when an update does that.
    expect(DANGEROUS_WAVE_AREAS.filter((a) => a.from.length > 0)).toHaveLength(19);
    for (const area of DANGEROUS_WAVE_AREAS) {
      const [lng, lat] = area.rings[0]![0]!;
      expect(lat).toBeGreaterThan(56);
      expect(lng).toBeLessThan(33);
    }
  });

  it('names directions in words', () => {
    expect([0, 22, 44, 359, -45].map(compassPoint)).toEqual(['N', 'N', 'NE', 'N', 'NW']);
    expect(directionList(['SW', 'W', 'NW'])).toBe('southwest, west or northwest');
    expect(dangerousWaveIdentify({ name: 'Lista', from: '', text: 'x' })!.properties['Worst with']).toMatch(/^No single direction/); // prettier-ignore
  });
});

describe('SEA_LAYERS', () => {
  it('gives every layer something to tap and unique ids', () => {
    const ids = SEA_LAYERS.flatMap((layer) => layer.layers.map((spec) => spec.id));
    expect(new Set(ids).size).toBe(ids.length);
    for (const layer of SEA_LAYERS) expect(seaTapLayers(layer)).not.toEqual([]);
  });

  it('follows the opacity slider in every opacity it has', () => {
    for (const spec of SEA_LAYERS.flatMap((layer) => layer.layers)) {
      const half = seaPaint(spec, 0.5);
      const opacities = Object.keys(half).filter((key) => key.endsWith('-opacity'));
      expect(opacities, spec.id).not.toEqual([]);
      for (const key of opacities) expect(half[key]).toBe((spec.paint[key] as number) / 2);
    }
  });

  it('answers one feature drawn by two layers with one card', () => {
    const waves = SEA_LAYERS.find((layer) => layer.id === 'dangerous-waves')!;
    const hit = { id: 'a', name: 'Lista', text: 'x', from: '' };
    expect(waves.identify([hit, hit, null], 0)).toHaveLength(1);
  });
});
