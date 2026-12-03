import type { LngLatBbox } from '@atlas/core';
import {
  cellAt,
  cellBounds,
  cellId,
  potentialExplainUrl,
  SIGNAL_NODATA,
  SIGNAL_PIXELS,
  type PackedPotentialCell,
  type PotentialCellManifest,
} from '@atlas/potential';
import { gzipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import type { LocalPack } from './packs';

const { files } = vi.hoisted(() => ({ files: new Map<string, string>() }));
vi.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///documents/',
  EncodingType: { Base64: 'base64' },
  async readAsStringAsync(uri: string) {
    const data = files.get(uri);
    if (data === undefined) throw new Error('File missing');
    return data;
  },
}));

import { createPotentialResults } from './potentialResults';

it('opens fishing spots and a tapped explanation from an area download on first use', async () => {
  const cell = cellAt(59.86, 10.42);
  const id = cellId(cell);
  const bounds = cellBounds(cell);
  const [west, south, east, north] = bounds;
  const point = {
    lng: west + (east - west) * 0.5001,
    lat: north - (north - south) * 0.5001,
  };
  const layer = 'lake-fishing';
  const target = 'orret';
  const manifest: PotentialCellManifest = {
    cell: id,
    layer,
    target,
    bounds,
    vocabulary: 'fishing',
    cellSizeM: 10,
    derivedAt: 0,
    rev: 1,
    engineRev: 1,
    etag: '',
    tier: null,
    coverage: 0.5,
    notes: [],
    inputs: [],
    contrast: { standout: true, validCells: 100, spread: 0.9, reason: '' },
    signals: {
      pixels: SIGNAL_PIXELS,
      planes: ['rank', 'inflow'],
      terms: [{ key: 'inflow', label: 'Inflow', weight: 1 }],
    },
  };
  const values = new Uint8Array(SIGNAL_PIXELS ** 2 * 2).fill(SIGNAL_NODATA);
  // A broad low water band and a single high sample close to the frame centre.
  for (let x = 110; x < 155; x++) values[128 * SIGNAL_PIXELS + x] = x === 128 ? 250 : 100;
  values[SIGNAL_PIXELS ** 2 + 128 * SIGNAL_PIXELS + 128] = 250;
  const descriptions: (string | null)[] = Array.from({ length: 255 }, () => null);
  descriptions[250] = 'Near a mapped inflow.';
  const packed: PackedPotentialCell = { manifest, descriptions: { inflow: descriptions } };
  const dir = 'file:///documents/packs/example';
  const archive = 'potential-lake-fishing-orret';
  const base = `${dir}/${archive}/results-v1/${id}`;
  files.set(`${base}.json`, JSON.stringify(packed));
  files.set(`${base}.signals.gz`, Buffer.from(gzipSync(values)).toString('base64'));

  const pack: LocalPack = {
    dir,
    manifest: {
      id: 'example',
      name: 'Lake area',
      bbox: { sw: { lng: west, lat: south }, ne: { lng: east, lat: north } },
      version: 1,
      builtAt: 1,
      files: {
        layers: [
          {
            kind: 'potential',
            layer,
            target,
            path: `${archive}.zip`,
            bytes: 1,
            minzoom: 11,
            maxzoom: 13,
            cells: [id],
            offlineResults: 1,
          },
        ],
      },
    },
  };
  const reader = createPotentialResults([pack]);
  const answer = await reader.explain.read(
    potentialExplainUrl('https://atlas.example', layer, target, point),
  );
  expect(answer?.factors[0]?.detail).toBe('Near a mapped inflow.');
  const bbox: LngLatBbox = [point.lng - 0.02, point.lat - 0.01, point.lng + 0.02, point.lat + 0.01];
  const query = { origin: 'https://atlas.example', layer, target, bbox, limit: 8 };
  expect(await reader.spots.read(query)).toMatchObject({
    spots: [{ reason: 'Near a mapped inflow.' }],
    note: 'Ranked from your area download.',
    pending: 0,
  });
  expect(await createPotentialResults([]).spots.read(query)).toBeNull();
});
