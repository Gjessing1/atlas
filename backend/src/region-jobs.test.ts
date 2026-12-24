import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  chartTileCount,
  parsePolyFile,
  tileCoverageContains,
  tileCoverageFromPolygon,
  type RegionPackJob,
  type RegionPackManifest,
} from '@atlas/core';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';

const BBOX = {
  sw: { lat: 59.8, lng: 10.5 },
  ne: { lat: 60.05, lng: 10.95 },
};

async function fixture(): Promise<{
  app: FastifyInstance;
  dataDir: string;
  extracted: { bbox?: unknown };
}> {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'atlas-region-jobs-'));
  await mkdir(path.join(dataDir, 'tiles'), { recursive: true });
  await writeFile(path.join(dataDir, 'tiles', 'norway.pmtiles'), 'master');
  const baseDir = path.join(dataDir, 'packs', 'east');
  await mkdir(baseDir, { recursive: true });
  const eastBox = { sw: { lat: 57.5, lng: 4 }, ne: { lat: 63, lng: 14 } };
  // A border at 10.8°E, inside the custom selection: west of it is the region.
  const region = parsePolyFile('r\n1\n 4 57.5\n 10.8 57.5\n 10.8 63\n 4 63\n 4 57.5\nEND\nEND\n')!;
  const manifest: RegionPackManifest = {
    id: 'east',
    name: 'Eastern Norway',
    bbox: eastBox,
    version: 1,
    builtAt: 1,
    coverage: tileCoverageFromPolygon(region, eastBox),
    files: {
      basemap: { path: 'basemap.pmtiles', bytes: 4 },
      search: { path: 'search.sqlite', bytes: 6 },
      routing: { path: 'valhalla.tar', bytes: 7 },
      assets: { path: 'assets.zip', bytes: 6 },
    },
  };
  await writeFile(path.join(baseDir, 'pack.json'), JSON.stringify(manifest));
  await writeFile(path.join(baseDir, 'basemap.pmtiles'), 'base');
  await writeFile(path.join(baseDir, 'search.sqlite'), 'search');
  await writeFile(path.join(baseDir, 'valhalla.tar'), 'routing');
  await writeFile(path.join(baseDir, 'assets.zip'), 'assets');
  const largerDir = path.join(dataDir, 'packs', 'norway');
  await mkdir(largerDir, { recursive: true });
  await writeFile(
    path.join(largerDir, 'pack.json'),
    JSON.stringify({
      ...manifest,
      id: 'norway',
      name: 'All Norway',
      bbox: { sw: { lat: 55, lng: 2 }, ne: { lat: 72, lng: 32 } },
      files: {
        basemap: { path: 'basemap.pmtiles', bytes: 4 },
        search: { path: 'search.sqlite', bytes: 13 },
        routing: { path: 'valhalla.tar', bytes: 19 },
        assets: { path: 'assets.zip', bytes: 13 },
      },
    } satisfies RegionPackManifest),
  );
  await writeFile(path.join(largerDir, 'basemap.pmtiles'), 'base');
  await writeFile(path.join(largerDir, 'search.sqlite'), 'larger-search');
  await writeFile(path.join(largerDir, 'valhalla.tar'), 'much-larger-routing');
  await writeFile(path.join(largerDir, 'assets.zip'), 'larger-assets');
  const extracted: { bbox?: unknown } = {};
  const app = await buildApp({
    dataDir,
    globalRateLimit: 0,
    regionJobs: {
      extract: async (_input, output, bbox) => {
        extracted.bbox = bbox;
        await writeFile(output, 'custom tiles');
      },
    },
  });
  return { app, dataDir, extracted };
}

const cleanup: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const fn of cleanup.splice(0)) await fn();
});

describe('custom offline-region jobs', () => {
  it('extracts tiles and reuses the smallest enclosing routing/search pack', async () => {
    const { app, dataDir, extracted } = await fixture();
    cleanup.push(async () => {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    });

    const create = await app.inject({
      method: 'POST',
      url: '/api/region-jobs',
      payload: { name: 'Weekend map', bbox: BBOX },
    });
    expect(create.statusCode).toBe(200);
    const id = create.json<RegionPackJob>().id;

    let job: RegionPackJob | undefined;
    await vi.waitFor(async () => {
      job = (await app.inject({ url: `/api/region-jobs/${id}` })).json<RegionPackJob>();
      expect(job.status).toBe('done');
    });
    expect(extracted.bbox).toEqual(BBOX);
    expect(job?.manifest?.downloadBase).toBe(`/region-jobs/files/${id}`);
    expect(job?.manifest?.custom).toBe(true);
    expect(job?.manifest?.files.routing?.bytes).toBe(7);
    // The enclosing pack's border knowledge, cut to the custom box.
    const coverage = job?.manifest?.coverage;
    expect(coverage).toBeDefined();
    expect(tileCoverageContains(coverage!, { lat: 59.9, lng: 10.6 })).toBe(true);
    expect(tileCoverageContains(coverage!, { lat: 59.9, lng: 10.9 })).toBe(false);
    expect(tileCoverageContains(coverage!, { lat: 61, lng: 6 })).toBe(false);
    // Every file carries a digest so the device can verify before swapping.
    const digestOf = (s: string) => createHash('sha256').update(s).digest('hex');
    expect(job?.manifest?.files.basemap?.sha256).toBe(digestOf('custom tiles'));
    expect(job?.manifest?.files.routing?.sha256).toBe(digestOf('routing'));

    const tiles = await app.inject({ url: `/region-jobs/files/${id}/basemap.pmtiles` });
    expect(tiles.statusCode).toBe(200);
    expect(tiles.body).toBe('custom tiles');
    expect(
      await readFile(path.join(dataDir, 'pack-jobs', 'artifacts', id, 'search.sqlite'), 'utf8'),
    ).toBe('search');
  });

  it('rejects selections outside the published routing packs', async () => {
    const { app, dataDir } = await fixture();
    cleanup.push(async () => {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    });
    const response = await app.inject({
      method: 'POST',
      url: '/api/region-jobs',
      payload: {
        name: 'Outside',
        bbox: { sw: { lat: 73, lng: 20 }, ne: { lat: 73.2, lng: 20.3 } },
      },
    });
    expect(response.statusCode).toBe(400);
    expect(response.json()).toEqual({
      error: 'no published offline region fully contains this selection',
    });
  });
});

describe('keeping an area of the nautical chart', () => {
  const HARBOUR = { sw: { lat: 60.38, lng: 5.28 }, ne: { lat: 60.42, lng: 5.36 } };
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

  async function chartApp(
    answer: (url: string, nth: number) => Response,
    depths: 'none' | 'there' | 'broken' = 'none',
  ) {
    const dataDir = await mkdtemp(path.join(tmpdir(), 'atlas-chart-jobs-'));
    if (depths !== 'none') {
      await mkdir(path.join(dataDir, 'tiles'), { recursive: true });
      await writeFile(path.join(dataDir, 'tiles', 'depth.pmtiles'), 'every depth');
    }
    const asked: string[] = [];
    const app = await buildApp({
      dataDir,
      globalRateLimit: 0,
      regionJobs: {
        chartGapMs: 0,
        fetchImpl: ((url: string) => Promise.resolve(answer(url, asked.push(url)))) as typeof fetch,
        convert: async (input, output) => copyFile(input, output),
        extract: async (_input, output, bbox) => {
          if (depths === 'broken') throw new Error('no such tool');
          await writeFile(output, `depths for ${bbox.sw.lat}`);
        },
      },
    });
    cleanup.push(async () => {
      await app.close();
      await rm(dataDir, { recursive: true, force: true });
    });
    const post = (payload: object) =>
      app.inject({ method: 'POST', url: '/api/chart-jobs', payload });
    const settled = async (id: string) => {
      let job: RegionPackJob | undefined;
      await vi.waitFor(
        async () => {
          job = (await app.inject({ url: `/api/region-jobs/${id}` })).json<RegionPackJob>();
          expect(['done', 'failed']).toContain(job.status);
        },
        { timeout: 10_000 },
      );
      return job!;
    };
    return { app, dataDir, asked, post, settled };
  }
  const ok = () => new Response(PNG);
  const request = { name: 'Harbour', bbox: HARBOUR, layer: 'nautical-chart' };

  it('copies every tile from the source itself, without a region or a basemap', async () => {
    const { dataDir, asked, post, settled } = await chartApp(ok);
    const created = await post(request);
    expect(created.statusCode).toBe(200);
    const job = await settled(created.json<RegionPackJob>().id);
    expect(job.status).toBe('done');
    expect(asked).toHaveLength(chartTileCount(HARBOUR, 15));
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked.every((url) => url.startsWith('https://cache.kartverket.no/'))).toBe(true);
    const manifest = job.manifest!;
    const file = `chart-${manifest.version}.pmtiles`;
    expect(manifest).toMatchObject({
      id: job.id,
      name: 'Harbour',
      bbox: HARBOUR,
      compat: { minRuntime: 2 },
      downloadBase: `/region-jobs/files/${job.id}`,
      files: {
        layers: [{ kind: 'imagery', layer: 'nautical-chart', path: file, maxzoom: 15 }],
      },
    });
    expect(manifest.files.basemap).toBeUndefined();

    const db = new DatabaseSync(path.join(dataDir, 'pack-jobs', 'artifacts', job.id, file), {
      readOnly: true,
    });
    // The source counts rows from the north, MBTiles from the south.
    const [, z, y, x] = /webmercator\/(\d+)\/(\d+)\/(\d+)\.png$/.exec(asked.at(-1)!)!;
    expect(
      db
        .prepare(
          'SELECT count(*) AS n FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?',
        )
        .get(Number(z), Number(x), 2 ** Number(z) - 1 - Number(y)),
    ).toEqual({ n: 1 });
    db.close();
  });

  it('keeps the charted depths of the same area beside it', async () => {
    const { app, post, settled } = await chartApp(ok, 'there');
    const job = await settled((await post(request)).json<RegionPackJob>().id);
    const [chart, depth, ...rest] = job.manifest!.files.layers!;
    expect(rest).toEqual([]);
    expect(chart?.kind).toBe('imagery');
    const cut = 'depths for 60.38';
    expect(depth).toMatchObject({
      kind: 'depth',
      layer: 'shallow-water',
      bytes: cut.length,
      sha256: createHash('sha256').update(cut).digest('hex'),
      maxzoom: 13,
    });
    const file = await app.inject({ url: `/region-jobs/files/${job.id}/${depth!.path}` });
    expect(file.body).toBe(cut);
  });

  it('is kept without the depths when there are none, or they cannot be cut', async () => {
    for (const depths of ['none', 'broken'] as const) {
      const { post, settled } = await chartApp(ok, depths);
      const job = await settled((await post(request)).json<RegionPackJob>().id);
      expect(job.status).toBe('done');
      expect(job.manifest!.files.layers!.map(({ kind }) => kind)).toEqual(['imagery']);
    }
  });

  it('gives a refreshed copy the id of the one it replaces', async () => {
    const { post, settled } = await chartApp(ok);
    const replaces = 'custom-00000000-0000-4000-8000-000000000000';
    const created = await post({ ...request, replaces });
    const job = await settled(created.json<RegionPackJob>().id);
    expect(job.manifest?.id).toBe(replaces);
    expect(job.manifest?.downloadBase).toBe(`/region-jobs/files/${job.id}`);
    expect((await post({ ...request, replaces: '../east' })).statusCode).toBe(400);
  });

  it('waits when the source is busy, then goes on', async () => {
    const { asked, post, settled } = await chartApp((_url, nth) =>
      nth === 3 ? new Response('', { status: 503 }) : ok(),
    );
    const job = await settled((await post(request)).json<RegionPackJob>().id);
    expect(job.status).toBe('done');
    expect(asked).toHaveLength(chartTileCount(HARBOUR, 15) + 1);
  });

  it('publishes nothing when a tile cannot be had', async () => {
    const { app, post, settled } = await chartApp((_url, nth) =>
      nth === 3 ? new Response('', { status: 429, headers: { 'retry-after': '3600' } }) : ok(),
    );
    const job = await settled((await post(request)).json<RegionPackJob>().id);
    expect(job).toMatchObject({ status: 'failed', error: expect.stringContaining('Kartverket') });
    expect(job.manifest).toBeUndefined();
    const file = await app.inject({ url: `/region-jobs/files/${job.id}/pack.json` });
    expect(file.statusCode).toBe(404);
  });

  it('refuses the whole coast, and layers that may not be copied', async () => {
    const { asked, post } = await chartApp(ok);
    const coast = { sw: { lat: 58, lng: 5 }, ne: { lat: 62, lng: 7 } };
    expect((await post({ ...request, bbox: coast })).json()).toEqual({
      error: 'That area is too large to keep — zoom in and try again.',
    });
    expect((await post({ ...request, layer: 'satellite-2025' })).statusCode).toBe(400);
    expect(asked).toEqual([]);
  });
});
