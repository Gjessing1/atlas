import type { PotentialSpotsQuery } from '@atlas/app-hooks';
import type { PotentialSpot, PotentialSpotsResponse } from '@atlas/potential';
import { expect, it, vi } from 'vitest';

const { files } = vi.hoisted(() => ({ files: new Map<string, string>() }));

vi.mock('expo-file-system/legacy', () => ({
  documentDirectory: 'file:///documents/',
  async readAsStringAsync(uri: string) {
    const content = files.get(uri);
    if (content === undefined) throw new Error('Missing file');
    return content;
  },
  async writeAsStringAsync(uri: string, content: string) {
    files.set(uri, content);
  },
  async moveAsync({ from, to }: { from: string; to: string }) {
    files.set(to, files.get(from)!);
    files.delete(from);
  },
}));

const frame: PotentialSpotsQuery = {
  origin: 'https://atlas.example',
  layer: 'lake-fishing',
  target: 'orret',
  bbox: [10.4, 59.84, 10.44, 59.88],
  limit: 8,
};

const spot = (id: string, lng: number): PotentialSpot => ({
  id,
  position: { lat: 59.86, lng },
  cell: '11/1083/596',
  rank: 0.98,
  cellRank: 0.97,
  score: 98,
  band: 'prime',
  bandLabel: 'Prime structure',
  reason: 'Inflow mouth.',
  factors: [],
  access: null,
  stand: null,
});

it('preserves two writes across a restart and crops only within saved fishing views', async () => {
  const { recentPotentialSpotsCache } = await import('./fishingCache');
  const result: PotentialSpotsResponse = {
    layer: frame.layer,
    target: frame.target,
    vocabulary: 'fishing',
    mode: 'habitat',
    spots: [spot('inlet', 10.421), spot('shore', 10.435)],
    pending: 0,
    flat: 0,
    accessAvailable: false,
    note: null,
  };
  const elsewhere = { ...frame, bbox: [10, 60, 10.03, 60.02] } satisfies PotentialSpotsQuery;
  await Promise.all([
    recentPotentialSpotsCache.write(frame, result),
    recentPotentialSpotsCache.write(elsewhere, { ...result, spots: [] }),
  ]);

  vi.resetModules();
  const restored = (await import('./fishingCache')).recentPotentialSpotsCache;
  expect(await restored.read(elsewhere)).toMatchObject({ spots: [] });
  expect(await restored.read({ ...frame, bbox: [10.414, 59.85, 10.429, 59.87] })).toMatchObject({
    spots: [result.spots[0]],
  });
  expect(await restored.read({ ...frame, bbox: [10.41, 59.82, 10.44, 59.85] })).toBeNull();
  expect(await restored.read({ ...frame, origin: 'https://other.example' })).toBeNull();
  expect(await restored.read({ ...frame, target: 'abbor' })).toBeNull();
  // About a second of real raster work, several on a busy host.
}, 30_000);
