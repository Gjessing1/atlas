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
