import {
  parsePolyFile,
  tileCoverageFromPolygon,
  type BBox,
  type RegionPackManifest,
} from '@atlas/core';
import { describe, expect, it } from 'vitest';

import type { LocalPack } from '../regions/packs';
import { packCoveringView, packHoldsTiles } from './useTileSource';

const oslo: BBox = { sw: { lat: 59.8, lng: 10.5 }, ne: { lat: 60.1, lng: 11.0 } };
const bergen: BBox = { sw: { lat: 60.2, lng: 5.1 }, ne: { lat: 60.5, lng: 5.6 } };

const file = { path: 'x', bytes: 1, sha256: '' };

function pack(
  name: string,
  bbox: BBox,
  files: RegionPackManifest['files'] = { basemap: file, assets: file },
): LocalPack {
  return {
    dir: `file:///packs/${name}`,
    manifest: { id: name, name, bbox, version: 1, builtAt: 0, files },
  };
}

describe('packCoveringView', () => {
  const packs = [pack('Oslo', oslo), pack('Bergen', bergen)];

  it('picks the pack the map is looking at', () => {
    expect(packCoveringView(packs, { lat: 59.91, lng: 10.75 })?.manifest.name).toBe('Oslo');
    expect(packCoveringView(packs, { lat: 60.39, lng: 5.32 })?.manifest.name).toBe('Bergen');
  });

  it('gives up outside every pack, where its tiles would draw a blank map', () => {
    expect(packCoveringView(packs, { lat: 63.43, lng: 10.4 })).toBeUndefined();
  });

  it('ignores packs that cannot draw a complete map on their own', () => {
    const here = { lat: 59.91, lng: 10.75 };
    expect(packCoveringView([pack('Oslo', oslo, {})], here)).toBeUndefined();
    // Tiles but no glyphs/sprites: a label-less map is worse than streaming.
    expect(packCoveringView([pack('Oslo', oslo, { basemap: file })], here)).toBeUndefined();
  });

  it('has nothing to cover before the camera has settled', () => {
    expect(packCoveringView(packs, null)).toBeUndefined();
  });
});

describe('pack coverage beyond the rectangle', () => {
  // Østlandet's box overhangs Sweden; its region stops at the border (~12°E).
  const ostlandet: BBox = { sw: { lat: 58.5, lng: 7 }, ne: { lat: 62.75, lng: 13 } };
  const region = parsePolyFile(
    `no\n1\n 7 58.5\n 12 58.5\n 12 62.75\n 7 62.75\n 7 58.5\nEND\nEND\n`,
  )!;
  const withCoverage = (name: string, bbox: BBox): LocalPack => {
    const base = pack(name, bbox);
    return {
      ...base,
      manifest: { ...base.manifest, coverage: tileCoverageFromPolygon(region, bbox) },
    };
  };
  const torsby = { lat: 60.13, lng: 12.99 };
  const hamar = { lat: 60.79, lng: 11.07 };

  it('holds tiles inside the region and not across the border', () => {
    const east = withCoverage('Østlandet', ostlandet);
    expect(packHoldsTiles(east, hamar)).toBe(true);
    expect(packHoldsTiles(east, torsby)).toBe(false);
  });

  it('still returns the rectangle match across the border, for when nothing can stream', () => {
    expect(packCoveringView([withCoverage('Østlandet', ostlandet)], torsby)?.manifest.name).toBe(
      'Østlandet',
    );
  });

  it('prefers an overlapping pack that actually holds the place', () => {
    const wide: BBox = { sw: { lat: 59.5, lng: 11 }, ne: { lat: 61, lng: 13.5 } };
    const sweden = parsePolyFile(
      `se\n1\n 11 59.5\n 13.5 59.5\n 13.5 61\n 11 61\n 11 59.5\nEND\nEND\n`,
    )!;
    const base = pack('Border', wide);
    const border: LocalPack = {
      ...base,
      manifest: { ...base.manifest, coverage: tileCoverageFromPolygon(sweden, wide) },
    };
    const packs = [withCoverage('Østlandet', ostlandet), border];
    expect(packCoveringView(packs, torsby)?.manifest.name).toBe('Border');
    expect(packCoveringView(packs, hamar)?.manifest.name).toBe('Østlandet');
  });

  it('keeps the whole rectangle for a pack built before coverage existed', () => {
    expect(packHoldsTiles(pack('Østlandet', ostlandet), torsby)).toBe(true);
  });
});
