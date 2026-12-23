import { spawn } from 'node:child_process';
import { DatabaseSync } from 'node:sqlite';
import { chartTileCount, chartTileRanges, CHART_PACK_MINZOOM, type BBox } from '@atlas/core';
import type { OverlayLayer } from './overlay/catalog.js';
import { retryAfterSeconds } from './upstream.js';

/**
 * Copying an area of a chart the user asked to keep, straight from its source.
 *
 * Kartverket states no rate for its tile cache, so the pace is ours: four tiles
 * at a time and at most ten a second, and everyone waits when it says it is
 * busy. A copy with a missing tile is never published. On a chart, a hole looks
 * like open water.
 */

/** Where a layer the user may keep an area of comes from. */
export interface ChartSource {
  layer: string;
  title: string;
  attribution: string;
  /** `{z}/{x}/{y}` template at the source itself, not the overlay proxy's cache. */
  template: string;
  maxzoom: number;
}

/** The catalog layers that offer it (`LayerMeta.offlineArea`). */
export function chartSources(layers: readonly OverlayLayer[]): ChartSource[] {
  return layers.flatMap(({ meta, upstream }) =>
    meta.offlineArea && upstream.kind === 'xyz' && upstream.cache !== 'upstream'
      ? [
          {
            layer: meta.id,
            title: meta.title,
            attribution: meta.attribution,
            template: upstream.template,
            maxzoom: meta.offlineArea.maxzoom,
          },
        ]
      : [],
  );
}

export interface ChartCopyOptions {
  fetchImpl: typeof fetch;
  signal: AbortSignal;
  onProgress?: (done: number, total: number) => void;
  /** Test seams. */
  gapMs?: number;
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const CONCURRENCY = 4;
const GAP_MS = 100;
const ATTEMPTS = 5;
const TILE_TIMEOUT_MS = 20_000;
/** A source that asks for longer than this is asked again another day. */
const MAX_REST_MS = 120_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason as Error);
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason as Error);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, ms);
    signal.addEventListener('abort', abort, { once: true });
  });

/** Copies every tile over `bbox` into a new MBTiles file, or throws. */
export async function copyChartTiles(
  source: ChartSource,
  bbox: BBox,
  output: string,
  options: ChartCopyOptions,
): Promise<void> {
  const { fetchImpl, signal, gapMs = GAP_MS, sleep = pause } = options;
  const total = chartTileCount(bbox, source.maxzoom);
  const tiles = (function* () {
    for (const range of chartTileRanges(bbox, source.maxzoom)) {
      for (let x = range.minX; x <= range.maxX; x++) {
        for (let y = range.minY; y <= range.maxY; y++) yield { z: range.z, x, y };
      }
    }
  })();

  let nextStartAt = 0;
  let restUntil = 0;
  /** Waits for this request's turn; one shared clock paces all the workers. */
  const turn = async () => {
    for (;;) {
      const now = Date.now();
      const at = Math.max(nextStartAt, restUntil);
      if (at <= now) {
        nextStartAt = now + gapMs;
        return;
      }
      await sleep(at - now, signal);
    }
  };

  const read = async (tile: { z: number; x: number; y: number }): Promise<Buffer> => {
    const url = source.template
      .replace('{z}', String(tile.z))
      .replace('{x}', String(tile.x))
      .replace('{y}', String(tile.y));
    let problem = '';
    for (let attempt = 1; attempt <= ATTEMPTS; attempt++) {
      await turn();
      signal.throwIfAborted();
      let restMs = 1_000 * 2 ** attempt;
      try {
        const response = await fetchImpl(url, {
          headers: { 'user-agent': 'atlas-maps/1.0' },
          signal: AbortSignal.any([signal, AbortSignal.timeout(TILE_TIMEOUT_MS)]),
        });
        if (response.ok) {
          const data = Buffer.from(await response.arrayBuffer());
          if (data.subarray(0, 8).equals(PNG_SIGNATURE)) return data;
          problem = 'an answer that is no picture';
        } else {
          await response.body?.cancel();
          problem = `HTTP ${response.status}`;
          const asked = (retryAfterSeconds(response.headers.get('retry-after')) ?? 0) * 1000;
          if (asked > MAX_REST_MS) break;
          restMs = Math.max(restMs, asked);
        }
      } catch (error) {
        if (signal.aborted) throw error;
        problem = 'no answer';
      }
      restUntil = Math.max(restUntil, Date.now() + restMs);
    }
    throw new Error(
      `${source.attribution.replace(/^©\s*/, '')} did not deliver the whole chart (${problem}) — try again later`,
    );
  };

  const db = new DatabaseSync(output);
  try {
    db.exec(`
      PRAGMA journal_mode = OFF;
      PRAGMA synchronous = OFF;
      CREATE TABLE metadata (name TEXT, value TEXT);
      CREATE TABLE tiles (zoom_level INTEGER, tile_column INTEGER, tile_row INTEGER, tile_data BLOB);
      CREATE UNIQUE INDEX tile_index ON tiles (zoom_level, tile_column, tile_row);
    `);
    const meta = db.prepare('INSERT INTO metadata VALUES (?, ?)');
    for (const [key, value] of Object.entries({
      name: source.title,
      format: 'png',
      type: 'overlay',
      minzoom: String(CHART_PACK_MINZOOM),
      maxzoom: String(source.maxzoom),
      bounds: [bbox.sw.lng, bbox.sw.lat, bbox.ne.lng, bbox.ne.lat].join(','),
      attribution: source.attribution,
    })) {
      meta.run(key, value);
    }
    const insert = db.prepare('INSERT INTO tiles VALUES (?, ?, ?, ?)');
    let done = 0;
    let failed: unknown;
    const worker = async () => {
      for (const tile of tiles) {
        if (failed) return;
        try {
          const data = await read(tile);
          // MBTiles rows count from the south.
          insert.run(tile.z, tile.x, 2 ** tile.z - 1 - tile.y, data);
          done += 1;
          options.onProgress?.(done, total);
        } catch (error) {
          failed ??= error;
          return;
        }
      }
    };
    await Promise.all(Array.from({ length: CONCURRENCY }, worker));
    if (failed) throw failed as Error;
    if (done !== total) throw new Error(`copied ${done} of ${total} chart tiles`);
  } finally {
    db.close();
  }
}

/** MBTiles → PMTiles, with the go-pmtiles binary in the image. */
export async function convertToPmtiles(
  input: string,
  output: string,
  tmpdir: string,
  signal: AbortSignal,
): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn('pmtiles', ['convert', input, output, `--tmpdir=${tmpdir}`], {
      stdio: ['ignore', 'ignore', 'pipe'],
      signal,
    });
    let error = '';
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', (chunk: string) => {
      error = (error + chunk).slice(-4000);
    });
    child.once('error', reject);
    child.once('exit', (code) => {
      if (code === 0) resolve();
      else
        reject(new Error(`pmtiles convert exited ${code ?? 'without a status'}: ${error.trim()}`));
    });
  });
}
