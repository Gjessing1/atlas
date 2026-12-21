import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { writeArrayBuffer } from 'geotiff';
import { PNG } from 'pngjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { beaverModel } from './beaver.js';
import { cellRaster, type Cell } from './cells.js';
import { deriveCell } from './derive.js';
import type { PotentialContext } from './inputs.js';

/** The beaver adapter against stubbed upstreams: gates, lengths and wording. */

const CELL: Cell = { z: 11, x: 1083, y: 596 };
const RASTER = cellRaster(CELL);
const [, SOUTH, , NORTH] = RASTER.cellBounds;
const STREAM_LNG = 10.44;
const TARGET = 'demning';

let terrainCache: ArrayBuffer | null = null;
/** Falls south at about 2 %. */
async function terrain(): Promise<ArrayBuffer> {
  if (terrainCache) return terrainCache;
  const { size } = RASTER;
  const values = new Float32Array(size * size);
  for (let i = 0; i < values.length; i++) values[i] = 300 - Math.floor(i / size) * 0.2;
  terrainCache = (await writeArrayBuffer(values, { width: size, height: size })) as ArrayBuffer;
  return terrainCache;
}

const pngs = new Map<string, Buffer>();
/** One colour for the north half, another for the south. */
function png(top: readonly number[], bottom: readonly number[] = top): Buffer {
  const key = `${top.join()}/${bottom.join()}`;
  const hit = pngs.get(key);
  if (hit) return hit;
  const { size } = RASTER;
  const image = new PNG({ width: size, height: size });
  for (let i = 0; i < size * size; i++) {
    const rgb = i < (size * size) / 2 ? top : bottom;
    image.data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
  }
  const buffer = PNG.sync.write(image);
  pngs.set(key, buffer);
  return buffer;
}

const FOREST = [158, 204, 115];
const SPRUCE = [82, 176, 56];
const BIRCH = [255, 220, 130];

const stream = {
  type: 'Feature',
  geometry: {
    type: 'LineString',
    // Past both edges of the cell, so the padding would inflate the length.
    coordinates: [
      [STREAM_LNG, NORTH + 0.01],
      [STREAM_LNG, SOUTH - 0.01],
    ],
  },
  properties: { ltema: 3211, elveordenstrahler: 3, elvenavnhierarki: 'Bekken', vatnlnr: null },
};

/** On the stream, near the middle of the cell. */
const record = {
  TaxonId: 31052,
  East: 244800,
  North: 6644634,
  Precision: '10',
  CollectedDate: '12.05.2024',
};

interface StubOptions {
  readonly observations?: unknown[];
  readonly dead?: string;
  readonly species?: Buffer;
}

function context(over: StubOptions = {}): PotentialContext {
  const features = (list: unknown[]) =>
    Response.json({ type: 'FeatureCollection', features: list });
  const image = (body: Buffer) =>
    new Response(new Uint8Array(body), { headers: { 'content-type': 'image/png' } });
  return {
    fetchImpl: vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      const url = String(input instanceof Request ? input.url : input);
      if (over.dead && url.includes(over.dead)) throw new Error('UNABLE_TO_VERIFY_LEAF_SIGNATURE');
      if (url.includes('wcs.hoyde-dtm')) return new Response(await terrain());
      if (url.includes('Innsjodatabase2')) return features([]);
      if (url.includes('Nedborfelt2')) return features([]);
      if (url.includes('Elvenett1')) return features([stream]);
      if (url.includes('cgi-bin/ar5')) return image(png(FOREST));
      if (url.includes('cgi-bin/sr16')) return image(over.species ?? png(SPRUCE, BIRCH));
      if (url.includes('artskart')) {
        return Response.json({ Observations: over.observations ?? [record], TotalPages: 1 });
      }
      if (url.includes('kommuneinfo')) {
        return Response.json({ kommunenummer: '3203', kommunenavn: 'Asker' });
      }
      if (url.endsWith('/14380')) {
        const { query } = JSON.parse(String(init?.body)) as {
          query: { code: string; selection: { values: string[] } }[];
        };
        const codes = query.find((q) => q.code === 'Smaviltjakt')!.selection.values;
        return Response.json({
          value: codes.map((code) => (code === '18' ? 30 : 990)),
          dimension: {
            Smaviltjakt: { category: { index: Object.fromEntries(codes.map((c, i) => [c, i])) } },
            Tid: { category: { index: { '2024-2025': 0 } } },
          },
        });
      }
      if (url.includes('data.ssb.no')) return Response.json({ value: [1] });
      throw new Error(`unstubbed upstream: ${url}`);
    }),
    cacheDir: path.join(root, 'cache'),
    userAgent: 'atlas-test',
    record: () => {},
    log: { warn: () => {} },
  };
}

let root: string;
beforeEach(async () => {
  root = await mkdtemp(path.join(tmpdir(), 'atlas-beaver-'));
});
afterEach(async () => {
  await rm(root, { recursive: true, force: true });
});

const derive = async (over?: StubOptions) =>
  (await deriveCell(path.join(root, 'data'), beaverModel, TARGET, CELL, context(over))).manifest;

describe('the beaver adapter', () => {
  it('scores a corridor and reports kilometres of stream inside the cell', async () => {
    const manifest = await derive();
    expect(manifest.vocabulary).toBe('habitat');
    expect(manifest.coverage).toBeGreaterThan(0);
    expect(manifest.coverage).toBeLessThan(0.05);
    expect(manifest.contrast.standout).toBe(true);
    // A habitat surface plans no stands.
    expect(manifest.signals!.standPlan).toBeUndefined();

    const lengths = /^([\d.]+) of ([\d.]+) km of stream .*; ([\d.]+) km of that/.exec(
      manifest.notes[0]!,
    )!;
    const cellKm = ((NORTH - SOUTH) * 111.4).toFixed(1);
    expect(Number(lengths[2])).toBeCloseTo(Number(cellKm), 0);
    expect(Number(lengths[1])).toBeGreaterThan(9);
    // One record speaks for at most a kilometre either way.
    expect(Number(lengths[3])).toBeGreaterThan(1);
    expect(Number(lengths[3])).toBeLessThanOrEqual(2.1);
  });

  it('reads the beaver figure out of the shared harvest reply, as a hint only', async () => {
    const manifest = await derive();
    const notes = manifest.notes.join('\n');
    expect(manifest.tier).toBe('Excellent');
    expect(notes).toContain('Asker felled 30 bever in 2024-2025');
    expect(notes).toContain('does not say that it is now');
    expect(notes).toContain('Hunting requires local permission.');
  });

  it('scores nothing without a precise record, and leads with the reason', async () => {
    for (const observations of [
      [],
      [{ ...record, Precision: 500 }],
      // Unknown precision is not perfect precision.
      [{ ...record, Precision: null }],
    ]) {
      await rm(path.join(root, 'cache'), { recursive: true, force: true });
      const manifest = await derive({ observations });
      expect(manifest.coverage).toBe(0);
      expect(manifest.notes[0]).toMatch(/No precise Artskart record of bever/);
    }
  });

  it('leads with the refusal when hardly any deciduous woodland is mapped', async () => {
    const manifest = await derive({ species: png(SPRUCE) });
    expect(manifest.coverage).toBe(0);
    expect(manifest.notes[0]).toMatch(/Hardly any deciduous woodland/);
  });

  it.each([
    ['artskart', /beaver records/],
    ['cgi-bin/sr16', /tree-species map/],
    ['cgi-bin/ar5', /land cover/],
    ['wcs.hoyde-dtm', /elevation/],
    ['Elvenett1', /river network/],
  ])('fails the cell when %s does not answer', async (dead, message) => {
    await expect(derive({ dead })).rejects.toThrow(message);
  });
});
