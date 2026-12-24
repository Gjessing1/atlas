import type { RegionPackManifest } from '@atlas/core';
import { DepthUnavailableError } from '@atlas/navigation';
import { zxyToTileId } from 'pmtiles';
import { describe, expect, it, vi } from 'vitest';

import type { LocalPack } from '../regions/packs';
import {
  depthTileReader,
  keptDepthUri,
  openArchive,
  packForView,
  packsWithDepths,
} from './keptDepths';

/** Outer Oslofjord: 10.591–10.635 E, 59.423–59.445 N. */
const [Z, X, Y] = [13, 4337, 2404];
const INSIDE = { lat: 59.43, lng: 10.6 };

const varint = (value: number): number[] =>
  value < 128 ? [value] : [(value % 128) + 128, ...varint(Math.floor(value / 128))];

/** An archive with this one tile in it, uncompressed. */
function archive(tile: Uint8Array): Uint8Array {
  const directory = [1, ...varint(zxyToTileId(Z, X, Y)), 1, ...varint(tile.length), 1];
  const json = [...new TextEncoder().encode('{"dataDate":"2026-12-21"}')];
  const header = new Uint8Array(127);
  header.set(new TextEncoder().encode('PMTiles'));
  header[7] = 3;
  const view = new DataView(header.buffer);
  const end = 127 + directory.length + json.length;
  const spans: [at: number, offset: number, length: number][] = [
    [8, 127, directory.length],
    [24, 127 + directory.length, json.length],
    [40, end, 0],
    [56, end, tile.length],
  ];
  for (const [at, offset, length] of spans) {
    view.setUint32(at, offset, true);
    view.setUint32(at + 8, length, true);
  }
  header.set([1, 1, 1, 6, 13], 97);
  return new Uint8Array([...header, ...directory, ...json, ...tile]);
}

const TILE = new Uint8Array([1, 2, 3, 4]);
const FILE = archive(TILE);

function pack(id: string, over: Partial<RegionPackManifest> = {}, depths = true): LocalPack {
  return {
    dir: `file:///doc/packs/${id}/`,
    manifest: {
      id,
      name: id,
      bbox: { sw: { lat: 59.4, lng: 10.5 }, ne: { lat: 59.5, lng: 10.7 } },
      version: 1,
      builtAt: 0,
      files: {
        layers: depths
          ? [
              {
                path: 'depth-1.pmtiles',
                bytes: FILE.length,
                kind: 'depth',
                layer: 'shallow-water',
                minzoom: 6,
                maxzoom: 13,
              },
            ]
          : [],
      },
      ...over,
    },
  };
}

const read = (_uri: string, offset: number, length: number) =>
  Promise.resolve(FILE.slice(offset, offset + length));
const broken = () => Promise.reject(new Error('damaged'));

describe('depths from a kept area', () => {
  it('reads a tile and the date out of the file', async () => {
    const server = vi.fn();
    const tiles = depthTileReader([pack('oslofjord')], read, server);
    expect(await tiles(Z, X, Y)).toEqual(TILE);
    expect(server).not.toHaveBeenCalled();
    expect(await openArchive('file:///x', read).getMetadata()).toEqual({ dataDate: '2026-12-21' });
  });

  it('does not ask the server for what the kept area shows is not there', async () => {
    const server = vi.fn();
    expect(await depthTileReader([pack('oslofjord')], read, server)(Z, X + 1, Y)).toBeNull();
    expect(server).not.toHaveBeenCalled();
  });

  it('asks the server outside the kept area, and says so when there is none', async () => {
    const server = vi.fn(() => Promise.resolve(TILE));
    const away = [Z, 4300, 2300] as const;
    expect(await depthTileReader([pack('oslofjord')], read, server)(...away)).toEqual(TILE);
    await expect(depthTileReader([pack('oslofjord')], read, null)(...away)).rejects.toThrow(
      DepthUnavailableError,
    );
  });

  it('never takes a damaged file for empty water', async () => {
    await expect(depthTileReader([pack('oslofjord')], broken, null)(Z, X, Y)).rejects.toThrow(
      DepthUnavailableError,
    );
    const server = vi.fn(() => Promise.resolve(TILE));
    expect(await depthTileReader([pack('oslofjord')], broken, server)(Z, X, Y)).toEqual(TILE);
  });
});

describe('the kept area to draw', () => {
  const older = pack('older', { builtAt: 1 });
  const newer = pack('newer', { builtAt: 2 });
  const wide = pack('wide', { bbox: { sw: { lat: 59, lng: 10 }, ne: { lat: 60, lng: 11 } } });

  it('leaves out charts kept without depths, and takes the newest first', () => {
    const packs = packsWithDepths([older, pack('chart', { builtAt: 9 }, false), newer]);
    expect(packs.map(({ manifest }) => manifest.id)).toEqual(['newer', 'older']);
    expect(keptDepthUri(newer)).toBe('file:///doc/packs/newer/depth-1.pmtiles');
  });

  it('prefers one that fills the view, and says when none does', () => {
    const near = { sw: { lat: 59.42, lng: 10.55 }, ne: { lat: 59.44, lng: 10.65 } };
    const far = { sw: { lat: 59.2, lng: 10.3 }, ne: { lat: 59.9, lng: 10.8 } };
    expect(packForView([newer, wide], INSIDE, near)).toEqual({ pack: newer, whole: true });
    expect(packForView([newer, wide], INSIDE, far)).toEqual({ pack: wide, whole: true });
    expect(packForView([newer], INSIDE, far)).toEqual({ pack: newer, whole: false });
    expect(packForView([newer, wide], { lat: 63, lng: 10 }, null)).toBeNull();
  });
});
