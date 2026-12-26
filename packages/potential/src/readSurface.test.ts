import { describe, expect, it } from 'vitest';

import {
  cellId,
  explainSurfacePoint,
  SIGNAL_NODATA,
  SIGNAL_PIXELS,
  readShortlist,
  standProtection,
  type PotentialCellManifest,
} from './index.js';

const cell = { z: 11, x: 1084, y: 594 };
const bounds: [number, number, number, number] = [10.5, 60, 10.6, 60.05];
const planes = [
  'rank',
  'score',
  'vantage',
  'east-lane',
  'east-pair',
  'east-aim',
  'west-lane',
  'west-pair',
  'west-aim',
];
const manifest: PotentialCellManifest = {
  cell: cellId(cell),
  bounds,
  layer: 'hunt',
  target: 'radyr',
  vocabulary: 'hunt',
  rev: 1,
  engineRev: 1,
  derivedAt: 1,
  cellSizeM: 10,
  tier: null,
  etag: '',
  coverage: 1,
  contrast: { standout: true, validCells: 100, spread: 0.9, reason: '' },
  notes: [],
  inputs: [],
  signals: {
    pixels: SIGNAL_PIXELS,
    planes,
    terms: [],
    standPlan: {
      maxRangeM: 150,
      score: 'score',
      vantage: 'vantage',
      directions: [
        {
          key: 'e',
          label: 'E',
          bearing: 90,
          lane: 'east-lane',
          pair: 'east-pair',
          aim: 'east-aim',
        },
        {
          key: 'w',
          label: 'W',
          bearing: 270,
          lane: 'west-lane',
          pair: 'west-pair',
          aim: 'west-aim',
        },
      ],
    },
  },
};
const ring = (west: number, east: number, south: number, north: number) =>
  [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ] as const;

it('removes generic hunting-rule links from previously downloaded cell explanations', () => {
  const protection = 'Protected area here: Example reserve — https://example.org/reserve.';
  const legacy = {
    ...manifest,
    notes: [
      protection,
      'Se jakttider for kommunen (Asker) — https://lovdata.no/dokument/SF/forskrift/2022-01-21-128.',
      'The map is never permission: hunting in Norway needs the landowner’s, everywhere. Viltressursloven https://lovdata.no/dokument/NL/lov/2025-06-20-102.',
    ],
  };
  expect(explainSurfacePoint(legacy, null, { lat: 60, lng: 10.5 }).notes).toEqual([
    protection,
    'Hunting requires local permission.',
  ]);
});

it('ranks a lakeshore before limiting candidates, with other lakes and island holes excluded', () => {
  const fishing = {
    ...manifest,
    layer: 'lake-fishing',
    target: 'orret',
    vocabulary: 'fishing' as const,
    signals: { pixels: SIGNAL_PIXELS, planes: ['rank'], terms: [] },
  };
  const blob = new Uint8Array(SIGNAL_PIXELS ** 2).fill(SIGNAL_NODATA);
  for (let x = 5; x < 55; x++) blob[135 * SIGNAL_PIXELS + x] = 120;
  blob[135 * SIGNAL_PIXELS + 70] = 250; // Island hole
  blob[135 * SIGNAL_PIXELS + 99] = 230; // Best within the lake
  blob[135 * SIGNAL_PIXELS + 170] = 254; // Better in the adjacent lake
  const query = {
    layer: fishing.layer,
    target: fishing.target,
    vocabulary: fishing.vocabulary,
    bbox: bounds,
    limit: 1,
    cells: 1,
    surfaces: [{ cell, manifest: fishing, blob }],
  };
  const lake = {
    name: 'Testvatnet',
    polygons: [[ring(10.501, 10.54, 60.005, 60.045), ring(10.526, 10.532, 60.02, 60.03)]],
  };
  expect(readShortlist(query).spots[0]?.id).toMatch(/\/170\/135$/);
  expect(readShortlist({ ...query, lake }).spots[0]?.id).toMatch(/\/99\/135$/);
});

describe('lake shortlist', () => {
  const planes = ['rank', 'lake', 'bank'];
  const at = (x: number, y: number) => y * SIGNAL_PIXELS + x;
  const surface = () => {
    const blob = new Uint8Array(planes.length * SIGNAL_PIXELS ** 2).fill(SIGNAL_NODATA);
    const put = (x: number, y: number, heat: number, lake: number, bankM = 10) => {
      blob[at(x, y)] = Math.round(heat * 254);
      blob[SIGNAL_PIXELS ** 2 + at(x, y)] = lake - 1;
      blob[2 * SIGNAL_PIXELS ** 2 + at(x, y)] = Math.round((bankM / 500) * 254);
    };
    return { blob, put };
  };
  const fishing: PotentialCellManifest = {
    ...manifest,
    layer: 'lake-fishing',
    target: 'orret',
    vocabulary: 'fishing',
    signals: {
      pixels: SIGNAL_PIXELS,
      planes,
      terms: [],
      lake: 'lake',
      bank: { plane: 'bank', maxM: 500 },
    },
    lakes: [
      { name: 'Storvatnet', tier: 'Good', basis: 'shore', standout: true },
      {
        name: 'Tomvatnet',
        tier: 'Good',
        basis: 'shore',
        standout: true,
        fish: { status: 'lost', year: 1996 },
      },
      { name: 'Lillevatnet', tier: 'Good', basis: 'shore', standout: true },
    ],
  };
  const ask = (blob: Uint8Array, over: Partial<Parameters<typeof readShortlist>[0]> = {}) =>
    readShortlist({
      layer: fishing.layer,
      target: fishing.target,
      vocabulary: 'fishing',
      bbox: bounds,
      limit: 8,
      cells: 1,
      surfaces: [{ cell, manifest: fishing, blob }],
      ...over,
    }).spots;

  it('offers one place per stretch of good water, outlined as an area', () => {
    const { blob, put } = surface();
    // One long good bank with two almost equal tops, and a separate bay.
    for (let x = 40; x < 60; x++) put(x, 100, x === 44 || x === 54 ? 0.97 : 0.9, 1);
    for (let x = 60; x < 120; x++) put(x, 100, 0.2, 1);
    for (let x = 120; x < 124; x++) put(x, 100, 0.95, 1);
    const spots = ask(blob);
    expect(spots).toHaveLength(2);
    for (const spot of spots) {
      const ring = spot.area![0]!;
      expect(ring[0]).toEqual(ring.at(-1));
      const lngs = ring.map(([lng]) => lng);
      expect(Math.min(...lngs)).toBeLessThan(spot.position.lng);
      expect(Math.max(...lngs)).toBeGreaterThan(spot.position.lng);
    }
  });

  it('leaves out water a cast cannot reach, unless there is a boat', () => {
    const { blob, put } = surface();
    for (let x = 0; x < 250; x++) put(x, 40, 0.1, 1);
    for (let x = 40; x < 44; x++) put(x, 100, 0.85, 1);
    for (let x = 120; x < 124; x++) put(x, 100, 0.99, 1, 200);
    expect(ask(blob).map((spot) => spot.offshoreM)).toEqual([undefined]);
    expect(ask(blob, { from: 'boat' }).some((spot) => spot.offshoreM === 200)).toBe(true);
  });

  it('spreads over the lakes in view, and puts a lake that lost its fish last', () => {
    const { blob, put } = surface();
    for (let x = 0; x < 250; x++) for (let y = 30; y < 34; y++) put(x, y, 0.1, 1);
    for (let i = 0; i < 5; i++) for (let x = 0; x < 3; x++) put(20 + i * 30 + x, 60, 0.98, 1);
    for (let x = 100; x < 103; x++) put(x, 120, 0.99, 2);
    for (let x = 100; x < 103; x++) put(x, 180, 0.9, 3);
    const lakes = ask(blob, { limit: 5 }).map((spot) => spot.lake);
    expect(lakes.filter((name) => name === 'Storvatnet')).toHaveLength(3);
    expect(lakes).toContain('Lillevatnet');
    expect(lakes.at(-1)).toBe('Tomvatnet');
  });
});

describe('stand shortlist', () => {
  it('ranks in the polygon before thinning and chooses habitat inside the same polygon', () => {
    const pixels = SIGNAL_PIXELS ** 2;
    const blob = new Uint8Array(pixels * planes.length).fill(SIGNAL_NODATA);
    const put = (x: number, y: number, values: readonly number[]) =>
      values.forEach((value, plane) => {
        blob[plane * pixels + y * SIGNAL_PIXELS + x] = value;
      });
    // 50 low viable samples in the permit, one stronger stand in its hole and
    // one valid stand with its strongest aim just outside the east boundary.
    for (let i = 0; i < 50; i++) put(5 + i, 135, [120, 100, 127, 200, 120, 170, 0, 0, 0]);
    put(70, 135, [254, 220, 127, 200, 230, 170, 0, 0, 0]);
    put(99, 135, [250, 175, 127, 200, 220, 230, 190, 195, 180]);
    // Highest stand in the whole view is outside the permit.
    put(170, 130, [245, 240, 127, 200, 250, 170, 0, 0, 0]);
    const query = {
      layer: manifest.layer,
      target: manifest.target,
      vocabulary: manifest.vocabulary,
      bbox: bounds,
      limit: 1,
      cells: 1,
      surfaces: [{ cell, manifest, blob }],
    };
    expect(readShortlist(query).spots[0]?.id).toMatch(/\/170\/130$/);
    const clipped = readShortlist({
      ...query,
      areas: [
        {
          name: 'Permit with a hole',
          polygons: [[ring(10.501, 10.54, 60.005, 60.045), ring(10.526, 10.532, 60.02, 60.03)]],
        },
      ],
    });
    expect(clipped.spots[0]?.id).toMatch(/\/99\/135$/);
    expect(clipped.spots[0]?.stand?.aim.label).toBe('W');
  });

  it('distinguishes protected ground, holes, and unavailable source coverage', () => {
    const area = {
      name: 'Reserve',
      kind: 'Nature reserve',
      regulationUrl: 'https://example.org/reserve',
      polygons: [
        [ring(10.51, 10.56, 60.01, 60.04), ring(10.52, 10.53, 60.02, 60.03)],
        [ring(10.57, 10.59, 60.02, 60.03)],
      ],
    };
    expect(standProtection({ lat: 60.025, lng: 10.525 }, [area])).toEqual([]);
    expect(standProtection({ lat: 60.025, lng: 10.575 }, [area])).toEqual([
      {
        name: area.name,
        kind: area.kind,
        regulationUrl: area.regulationUrl,
      },
    ]);
    expect(standProtection({ lat: 60.025, lng: 10.575 }, null)).toBeNull();
  });
});
