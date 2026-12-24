import type { LayerMeta } from '@atlas/core';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import type { PotentialView } from './usePotential.js';
import { useSeaLayers } from './useSeaLayers.js';

const SHIPS = {
  meta: { id: 'ship-traffic', title: 'Ships', vector: true, minzoom: 7 } as unknown as LayerMeta,
  opacity: 1,
};
const OVERLAYS = [SHIPS];
const VIEW = { zoom: 11, bbox: [5, 60, 5.4, 60.4] } as unknown as PotentialView;

const answer = (status: number, body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify(body), { status })),
  );
const ships = (minutes: number) => ({
  type: 'FeatureCollection',
  features: [],
  listeningSince: Date.now() - minutes * 60_000,
});

afterEach(() => vi.unstubAllGlobals());

it('says that ships are still coming in while the stream is new', async () => {
  answer(200, ships(1));
  const { result } = renderHook(() => useSeaLayers('', OVERLAYS, VIEW));
  await waitFor(() => expect(result.current.gaps).toHaveLength(1));
  expect(result.current.gaps[0]).toMatch(/just started listening/);
});

it('is quiet once every ship has had time to report', async () => {
  answer(200, ships(20));
  const { result } = renderHook(() => useSeaLayers('', OVERLAYS, VIEW));
  await waitFor(() => expect(result.current.layers[0]?.data).toHaveProperty('listeningSince'));
  expect(result.current.gaps).toEqual([]);
});

it('says when a layer could not be loaded', async () => {
  answer(503, {});
  const { result } = renderHook(() => useSeaLayers('', OVERLAYS, VIEW));
  await waitFor(() => expect(result.current.gaps).toEqual(['Ships: not loaded here']));
});
