import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { LAYER_GROUPS, SHALLOW_WATER_ID, type LayerMeta } from '@atlas/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';
import { createDepthCatalog, depthArchivePath } from './depth.js';

/** The smallest archive that carries metadata: a header, an empty directory and JSON. */
function archive(metadata: object): Buffer {
  const directory = Buffer.from([0]);
  const json = Buffer.from(JSON.stringify(metadata));
  const header = Buffer.alloc(127);
  header.write('PMTiles', 0, 'latin1');
  header[7] = 3;
  const span = (at: number, offset: number, length: number) => {
    header.writeBigUInt64LE(BigInt(offset), at);
    header.writeBigUInt64LE(BigInt(length), at + 8);
  };
  const end = 127 + directory.length + json.length;
  span(8, 127, directory.length);
  span(24, 127 + directory.length, json.length);
  span(40, end, 0);
  span(56, end, 0);
  header[97] = 1; // directories uncompressed
  header[98] = 2; // tiles gzipped
  header[99] = 1; // vector tiles
  header[100] = 6;
  header[101] = 13;
  return Buffer.concat([header, directory, json]);
}

let dataDir: string;
beforeEach(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'atlas-depth-'));
  await mkdir(path.join(dataDir, 'tiles'), { recursive: true });
});
afterEach(() => rm(dataDir, { recursive: true, force: true }));

describe('the depth archive in the catalog', () => {
  it('comes and goes with the file, without a restart', async () => {
    const app = await buildApp({ dataDir, globalRateLimit: 0 });
    const row = async () =>
      (await app.inject({ url: '/api/layers' }))
        .json<{ layers: LayerMeta[] }>()
        .layers.find(({ id }) => id === SHALLOW_WATER_ID);
    try {
      expect(await row()).toBeUndefined();
      await writeFile(
        depthArchivePath(dataDir),
        archive({ dataDate: '2026-12-21', wreckDate: '2026-05-15' }),
      );
      const meta = await row();
      expect(meta?.vectorTiles).toMatchObject({ dataDate: '2026-12-21', wreckDate: '2026-05-15' });
      expect(LAYER_GROUPS as readonly string[]).toContain(meta?.group);
    } finally {
      await app.close();
    }
  });

  it('shows a new date after the archive is replaced', async () => {
    const file = depthArchivePath(dataDir);
    const catalog = createDepthCatalog(file);
    await writeFile(file, archive({ dataDate: '2026-12-21' }));
    expect((await catalog())[0]?.vectorTiles?.dataDate).toBe('2026-12-21');
    await writeFile(`${file}.next`, archive({ dataDate: '2026-12-28', note: 'longer' }));
    await rename(`${file}.next`, file);
    expect((await catalog())[0]?.vectorTiles?.dataDate).toBe('2026-12-28');
  });

  it('is not offered when the data does not say how old it is, or cannot be read', async () => {
    const file = depthArchivePath(dataDir);
    await writeFile(file, archive({ name: 'Atlas Depth' }));
    expect(await createDepthCatalog(file)()).toEqual([]);
    await writeFile(file, 'not an archive');
    expect(await createDepthCatalog(file)()).toEqual([]);
  });
});
