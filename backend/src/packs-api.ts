import { createHash } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { lstat, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type {
  AppVersionResponse,
  CreateChartJobRequest,
  CreateRegionPackJobRequest,
  RegionPackManifest,
  RegionsResponse,
} from '@atlas/core';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { RegionJobError, RegionJobManager, type RegionJobOptions } from './region-jobs.js';

/** SHA-256 of a file as lowercase hex, streamed so a 100 MB APK never sits in memory. */
async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(file)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

async function readPublishedApk(appDir: string, request: FastifyRequest) {
  try {
    const metadata = JSON.parse(await readFile(path.join(appDir, 'version.json'), 'utf8')) as {
      versionCode: number;
      versionName: string;
      file: string;
    } | null;
    if (
      !metadata ||
      !Number.isSafeInteger(metadata.versionCode) ||
      metadata.versionCode < 1 ||
      typeof metadata.versionName !== 'string' ||
      metadata.versionName.trim().length === 0 ||
      typeof metadata.file !== 'string' ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]*\.apk$/.test(metadata.file)
    ) {
      throw new Error('invalid version.json metadata');
    }
    const apkPath = path.join(appDir, metadata.file);
    const apk = await lstat(apkPath);
    if (!apk.isFile() || apk.size === 0) throw new Error('invalid published APK file');
    return { ...metadata, apkPath, apk };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      request.log.warn({ err }, 'app release unreadable');
    }
    return null;
  }
}

/**
 * Offline content for the Android app (Phase 6):
 *
 * - Region packs: `<dataDir>/packs/<id>/pack.json` manifests plus their files
 *   (basemap.pmtiles, search.sqlite, valhalla.tar), produced out-of-band by
 *   infrastructure/packs/build-pack.sh. Listed at /api/regions, downloaded
 *   from /packs/<id>/<file> (range requests supported for resume).
 * - App self-update: `<dataDir>/app/version.json` naming the newest .apk in
 *   the same directory. Queried at /api/app/version, fetched from /api/app/download.
 *
 * Everything is optional: without the directories the endpoints answer with
 * empty/404 responses and the app simply hides the corresponding UI.
 */
export async function registerPacksApi(
  app: FastifyInstance,
  dataDir: string,
  regionJobOptions?: RegionJobOptions,
): Promise<void> {
  const packsDir = path.join(dataDir, 'packs');
  const appDir = path.resolve(dataDir, 'app');
  const jobs = new RegionJobManager(dataDir, app.log, regionJobOptions);
  // The phone verifies the APK it downloads against this. Hashing ~100 MB costs
  // a fraction of a second, once per published file. The file identity and
  // timestamps also detect a replacement published under the same name.
  let apkHash: { key: string; sha256: Promise<string> } | null = null;
  await jobs.init();
  app.addHook('onClose', () => jobs.close());

  app.post<{ Body: CreateRegionPackJobRequest }>(
    '/api/region-jobs',
    {
      // The endpoint is intentionally available without an Atlas account, but
      // one client may not turn the host into an unlimited extraction service.
      config: { rateLimit: { max: 3, timeWindow: '1 day' } },
    },
    async (request, reply) => {
      try {
        return await jobs.create(request.body);
      } catch (error) {
        if (error instanceof RegionJobError) {
          return reply.code(error.statusCode).send({ error: error.message });
        }
        throw error;
      }
    },
  );

  // Its own allowance: a few areas refreshed once a fortnight must not use up
  // the day's region builds, nor the other way round.
  app.post<{ Body: CreateChartJobRequest }>(
    '/api/chart-jobs',
    { config: { rateLimit: { max: 10, timeWindow: '1 day' } } },
    async (request, reply) => {
      try {
        return await jobs.createChart(request.body);
      } catch (error) {
        if (error instanceof RegionJobError) {
          return reply.code(error.statusCode).send({ error: error.message });
        }
        throw error;
      }
    },
  );

  app.get<{ Params: { id: string } }>('/api/region-jobs/:id', async (request, reply) => {
    const job = jobs.get(request.params.id);
    return job ?? reply.code(404).send({ error: 'region job not found' });
  });

  // Custom artifacts are job-scoped and expire server-side; clients discover
  // the exact base from RegionPackManifest.downloadBase.
  await app.register(fastifyStatic, {
    root: jobs.artifactsDir,
    prefix: '/region-jobs/files/',
    decorateReply: false,
    maxAge: '1h',
  });

  app.get('/api/regions', async (request): Promise<RegionsResponse> => {
    if (!existsSync(packsDir)) return { regions: [] };
    const regions: RegionPackManifest[] = [];
    for (const entry of await readdir(packsDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const manifestPath = path.join(packsDir, entry.name, 'pack.json');
      try {
        const manifest = JSON.parse(await readFile(manifestPath, 'utf8')) as RegionPackManifest;
        // The directory is the id — a manifest can't claim someone else's URL space.
        regions.push({ ...manifest, id: entry.name });
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
          request.log.warn({ err, manifestPath }, 'unreadable pack manifest');
        }
      }
    }
    regions.sort((a, b) => a.name.localeCompare(b.name));
    return { regions };
  });

  if (existsSync(packsDir)) {
    await app.register(fastifyStatic, {
      root: packsDir,
      prefix: '/packs/',
      decorateReply: false,
      // Pack contents are immutable per version; clients re-check manifests instead.
      maxAge: '1h',
    });
  }

  app.get('/api/app/version', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const release = await readPublishedApk(appDir, request);
    if (!release) return reply.code(404).send({ error: 'no app build published' });
    const { versionCode, versionName, apkPath, apk } = release;
    try {
      const key = `${apkPath}:${apk.ino}:${apk.size}:${apk.mtimeMs}:${apk.ctimeMs}`;
      if (apkHash?.key !== key) {
        const sha256 = sha256File(apkPath);
        // A failed read must not stay cached as the answer for this file.
        sha256.catch(() => {
          if (apkHash?.key === key) apkHash = null;
        });
        apkHash = { key, sha256 };
      }
      const response: AppVersionResponse = {
        versionCode,
        versionName,
        apkUrl: '/api/app/download',
        bytes: apk.size,
        sha256: await apkHash.sha256,
      };
      return response;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        request.log.warn({ err }, 'published APK could not be hashed');
      }
      return reply.code(404).send({ error: 'no app build published' });
    }
  });

  // Encapsulate the static reply decorator so the web app can still use its own
  // static root. Resolve the current release at request time, including when
  // the first APK is published after startup.
  await app.register(async (downloads) => {
    await downloads.register(fastifyStatic, {
      serve: false,
      cacheControl: false,
      contentType: false,
    });
    downloads.get('/api/app/download', async (request, reply) => {
      reply.header('cache-control', 'no-store');
      const release = await readPublishedApk(appDir, request);
      if (!release) return reply.code(404).send({ error: 'no app build published' });
      reply.type('application/vnd.android.package-archive');
      return reply.download(release.apkPath, release.file);
    });
  });

  if (existsSync(appDir)) {
    await app.register(fastifyStatic, {
      root: appDir,
      prefix: '/app/',
      decorateReply: false,
      // .apk = self-update installs; updates/ = expo-updates OTA bundles
      // (immutable content-hashed exports, see updates-api.ts).
      allowedPath: (pathname) => pathname.endsWith('.apk') || pathname.startsWith('/updates/'),
      maxAge: '5m',
    });
  }
}
