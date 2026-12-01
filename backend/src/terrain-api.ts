import type { FastifyInstance } from 'fastify';
import type { StatusRegistry } from './status.js';
import {
  failureReason,
  gatedFetch,
  sendBusy,
  UpstreamBusyError,
  UpstreamGate,
  type UpstreamGateOptions,
} from './upstream.js';

const DEFAULT_TERRAIN_TILES = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
const TERRAIN_MAX_ZOOM = 17;

export interface TerrainApiOptions {
  fetchImpl?: typeof fetch;
  /** Test/deployment seam; must retain the z/x/y placeholders. */
  upstreamTemplate?: string;
  /** Test seam: pacing and rest for Mapterhorn. */
  upstream?: UpstreamGateOptions;
}

/**
 * Same-origin proxy for Mapterhorn's Terrarium DEM.
 *
 * The upstream already publishes week-long immutable-looking cache headers,
 * so Atlas forwards those instead of writing a second multi-gigabyte tile
 * cache. Keeping the URL behind `/api` still gives clients one trust boundary,
 * one health record and one place to replace the distribution later.
 *
 * Mapterhorn publishes no request limit (DATA-SOURCES.md → *Mapterhorn*). A 3D
 * view asks for a screenful of DEM tiles at once; eight at a time fills it,
 * and a 429/503/dead connection rests the proxy so callers get 503 +
 * `Retry-After` instead of piling onto a struggling host.
 */
export function registerTerrainApi(
  app: FastifyInstance,
  status: StatusRegistry,
  opts: TerrainApiOptions = {},
): void {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const template = opts.upstreamTemplate ?? DEFAULT_TERRAIN_TILES;
  status.register('terrain', 'Mapterhorn terrain', 'Terrain');
  const gate = new UpstreamGate({
    maxConcurrent: 8,
    baseBackoffMs: 10_000,
    maxBackoffMs: 10 * 60_000,
    ...opts.upstream,
  });
  const upstreamFetch = gatedFetch(fetchImpl, gate);

  app.get<{ Params: { z: string; x: string; y: string } }>(
    '/api/terrain/:z/:x/:y.webp',
    async (request, reply) => {
      const z = Number(request.params.z);
      const x = Number(request.params.x);
      const y = Number(request.params.y);
      const valid =
        Number.isInteger(z) &&
        Number.isInteger(x) &&
        Number.isInteger(y) &&
        z >= 0 &&
        z <= TERRAIN_MAX_ZOOM &&
        x >= 0 &&
        y >= 0 &&
        x < 2 ** z &&
        y < 2 ** z;
      if (!valid) return reply.code(400).send({ error: 'invalid tile coordinates' });

      const upstream = template
        .replace('{z}', String(z))
        .replace('{x}', String(x))
        .replace('{y}', String(y));
      try {
        const response = await upstreamFetch(upstream, { signal: AbortSignal.timeout(15_000) });
        const contentType = response.headers.get('content-type') ?? '';
        if (!response.ok || !contentType.startsWith('image/')) {
          status.record('terrain', false, `HTTP ${response.status}`);
          request.log.error(
            { status: response.status, contentType },
            'terrain upstream returned no image',
          );
          return reply.code(502).send({ error: 'terrain unavailable' });
        }
        status.record('terrain', true);
        return reply
          .header('content-type', contentType)
          .header('cache-control', response.headers.get('cache-control') ?? 'public, max-age=86400')
          .send(Buffer.from(await response.arrayBuffer()));
      } catch (err) {
        if (err instanceof UpstreamBusyError) return sendBusy(reply, err, 'terrain is backing off');
        status.record(
          'terrain',
          false,
          `${failureReason(err)}; backing off ${gate.retryAfterS()} s`,
        );
        request.log.error({ err }, 'terrain upstream unavailable');
        return reply.code(502).send({ error: 'terrain unavailable' });
      }
    },
  );
}
