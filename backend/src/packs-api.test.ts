import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AppVersionResponse, RegionsResponse } from '@atlas/core';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from './app.js';

let dataDir: string;
let app: FastifyInstance;

const manifest = {
  id: 'ignored-by-server',
  name: 'Oslo',
  bbox: { sw: { lat: 59.7, lng: 10.4 }, ne: { lat: 60.1, lng: 11.0 } },
  version: 3,
  builtAt: 1_784_000_000_000,
  files: {
    basemap: { path: 'basemap.pmtiles', bytes: 17 },
    search: { path: 'search.sqlite', bytes: 5 },
  },
};

beforeAll(async () => {
  dataDir = await mkdtemp(path.join(tmpdir(), 'atlas-packs-test-'));
  const oslo = path.join(dataDir, 'packs', 'oslo');
  await mkdir(oslo, { recursive: true });
  await writeFile(path.join(oslo, 'pack.json'), JSON.stringify(manifest));
  await writeFile(path.join(oslo, 'basemap.pmtiles'), 'PMTiles-pack-fixture');
  await writeFile(path.join(oslo, 'search.sqlite'), 'sqlDB');
  // A directory without a manifest must be skipped, not break the listing.
  await mkdir(path.join(dataDir, 'packs', 'incomplete'), { recursive: true });

  const appDir = path.join(dataDir, 'app');
  await mkdir(appDir, { recursive: true });
  await writeFile(
    path.join(appDir, 'version.json'),
    JSON.stringify({ versionCode: 7, versionName: '0.2.0', file: 'atlas-0.2.0.apk' }),
  );
  await writeFile(path.join(appDir, 'atlas-0.2.0.apk'), 'apk-bytes');
  await writeFile(path.join(appDir, 'notes.txt'), 'not an apk');

  app = await buildApp({ dataDir });
});

afterAll(async () => {
  await app.close();
  await rm(dataDir, { recursive: true, force: true });
});

describe('/api/regions', () => {
  it('lists pack manifests with the directory as id', async () => {
    const res = await app.inject({ url: '/api/regions' });
    expect(res.statusCode).toBe(200);
    const body = res.json<RegionsResponse>();
    expect(body.regions).toHaveLength(1);
    expect(body.regions[0].id).toBe('oslo');
    expect(body.regions[0].name).toBe('Oslo');
    expect(body.regions[0].files.basemap?.path).toBe('basemap.pmtiles');
  });

  it('serves pack files with range support', async () => {
    const res = await app.inject({
      url: '/packs/oslo/basemap.pmtiles',
      headers: { range: 'bytes=0-6' },
    });
    expect(res.statusCode).toBe(206);
    expect(res.body).toBe('PMTiles');
  });
});

describe('/api/app/version', () => {
  it('reports the published APK', async () => {
    const res = await app.inject({ url: '/api/app/version' });
    expect(res.statusCode).toBe(200);
    const body = res.json<AppVersionResponse>();
    expect(body.versionCode).toBe(7);
    expect(body.versionName).toBe('0.2.0');
    expect(body.apkUrl).toBe('/api/app/download');
    expect(body.bytes).toBe(9);
    expect(body.sha256).toBe(createHash('sha256').update('apk-bytes').digest('hex'));
  });
});

describe('/api/app/download', () => {
  it('downloads the advertised release with its filename and APK content type', async () => {
    const version = (await app.inject({ url: '/api/app/version' })).json<AppVersionResponse>();
    const download = await app.inject({ url: version.apkUrl });
    expect(download.statusCode).toBe(200);
    expect(download.headers['content-type']).toBe('application/vnd.android.package-archive');
    expect(download.headers['content-disposition']).toMatch(
      /^attachment; filename=("?)atlas-0\.2\.0\.apk\1$/,
    );
    expect(download.headers['cache-control']).toBe('no-store');
    expect(download.headers['content-length']).toBe(String(version.bytes));
    expect(createHash('sha256').update(download.rawPayload).digest('hex')).toBe(version.sha256);
  });

  it('supports HEAD and range requests', async () => {
    const head = await app.inject({ method: 'HEAD', url: '/api/app/download' });
    expect(head.statusCode).toBe(200);
    expect(head.headers['content-length']).toBe('9');
    expect(head.body).toBe('');

    const partial = await app.inject({
      url: '/api/app/download',
      headers: { range: 'bytes=0-2' },
    });
    expect(partial.statusCode).toBe(206);
    expect(partial.headers['content-range']).toBe('bytes 0-2/9');
    expect(partial.body).toBe('apk');
  });

  it('hashes a republished APK again', async () => {
    const file = path.join(dataDir, 'app', 'atlas-0.2.0.apk');
    await writeFile(file, 'apk-bytes-v2');
    try {
      const body = (await app.inject({ url: '/api/app/version' })).json<AppVersionResponse>();
      expect(body.bytes).toBe(12);
      expect(body.sha256).toBe(createHash('sha256').update('apk-bytes-v2').digest('hex'));
    } finally {
      await writeFile(file, 'apk-bytes');
    }
  });

  it('serves only .apk files from the app dir', async () => {
    const apk = await app.inject({ url: '/app/atlas-0.2.0.apk' });
    expect(apk.statusCode).toBe(200);
    const other = await app.inject({ url: '/app/notes.txt' });
    expect(other.statusCode).toBe(404);
  });
});

describe('optional publication', () => {
  it('returns 404 until a valid release is published, and follows subsequent publications', async () => {
    const bare = await mkdtemp(path.join(tmpdir(), 'atlas-bare-test-'));
    const bareApp = await buildApp({ dataDir: bare });
    try {
      const regions = await bareApp.inject({ url: '/api/regions' });
      expect(regions.statusCode).toBe(200);
      expect(regions.json<RegionsResponse>().regions).toEqual([]);
      const releaseRoutes = ['/api/app/version', '/api/app/download'];
      for (const url of releaseRoutes) {
        expect((await bareApp.inject({ url })).statusCode).toBe(404);
      }

      const appDir = path.join(bare, 'app');
      await mkdir(appDir);
      const metadataPath = path.join(appDir, 'version.json');
      const release = { versionCode: 7, versionName: '0.2.0', file: 'atlas.apk' };
      await writeFile(path.join(appDir, release.file), 'first');
      await writeFile(path.join(appDir, 'empty.apk'), '');
      await mkdir(path.join(appDir, 'directory.apk'));
      await symlink(release.file, path.join(appDir, 'symlink.apk'));
      const invalid = [
        '{',
        'null',
        JSON.stringify({ ...release, versionCode: 0 }),
        JSON.stringify({ ...release, versionName: '' }),
        ...[
          '../atlas.apk',
          'version.json',
          'missing.apk',
          'empty.apk',
          'directory.apk',
          'symlink.apk',
        ].map((file) => JSON.stringify({ ...release, file })),
      ];
      for (const metadata of invalid) {
        await writeFile(metadataPath, metadata);
        for (const url of releaseRoutes) {
          expect((await bareApp.inject({ url })).statusCode, `${url} with ${metadata}`).toBe(404);
        }
      }

      await writeFile(metadataPath, JSON.stringify(release));
      expect((await bareApp.inject({ url: '/api/app/download' })).body).toBe('first');
      const next = { versionCode: 8, versionName: '0.3.0', file: 'atlas-next.apk' };
      await writeFile(path.join(appDir, next.file), 'next');
      await writeFile(metadataPath, JSON.stringify(next));
      const version = (
        await bareApp.inject({ url: '/api/app/version' })
      ).json<AppVersionResponse>();
      expect(version).toMatchObject({ versionCode: 8, apkUrl: '/api/app/download' });
      expect((await bareApp.inject({ url: version.apkUrl })).body).toBe('next');
    } finally {
      await bareApp.close();
      await rm(bare, { recursive: true, force: true });
    }
  });
});
