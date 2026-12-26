import type { LngLatBbox } from '@atlas/core';
import {
  explainSurfacePoint,
  LAKE_FISHING_LAYER,
  SHORE_FISHING_LAYER,
  parsePotentialPolygons,
  readShortlist,
  SPOT_LIMIT,
  standProtection,
  type PotentialArea,
} from '@atlas/potential';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance } from 'fastify';
import type { StatusRegistry } from '../status.js';
import {
  CELL_MAX_TILE_ZOOM,
  CELL_ZOOM,
  cellAt,
  cellForTile,
  cellId,
  cellRaster,
  cellsForBbox,
  inNorway,
  parseCellId,
  type Cell,
} from './cells.js';
import { readManifest, tilePath, type CellManifest } from './derive.js';
import { loadSignals, signalDescription } from './explain.js';
import { repairVerdict } from './health.js';
import { lakeAt, readStandProtection, type PotentialContext } from './inputs.js';
import { DERIVE_MODELS, deriveModel, resolveTarget, type DeriveModel } from './models.js';
import { DeriveQueue, type CellState } from './jobs.js';
import { PotentialPackBuilder, PotentialPackError } from './packs.js';
import { assessHuntApproach, walkAccess } from './spots.js';
import { registerShoreConditions } from './shore.js';

/**
 * The derived-potential HTTP surface.
 *
 * Six routes, and the shape of them is the design:
 *
 * - `GET  /api/potential/layers` — which models this build can derive, and what
 *   each can be tuned for. A client never invents a target.
 * - `POST /api/potential/prepare` — "I am looking here": queue the cells under a
 *   viewport and answer with each one's state. This is what the preparation pill
 *   renders, and it is a POST because it starts work.
 * - `GET  /api/potential/:layer/:target/:z/:x/:y.png` — a derived tile.
 * - `GET  /api/potential/:layer/:target/cell/:x/:y.json` — a cell's manifest:
 *   the coverage verdict and the provenance of every input behind it.
 * - `GET  /api/potential/:layer/:target/explain?lat=&lng=` — why *this point*
 *   scores what it does, in the same factor shape the weather card renders.
 * - `GET  /api/potential/:layer/:target/spots?bbox=` — the numbered shortlist
 *   for what is on screen, each with its reason and its walk in from the road.
 * - `POST /api/potential/packs` — "keep this area offline": zip the cells the
 *   user has framed into a downloadable pack (packs.ts). Assembles only what is
 *   already derived, so it can refuse rather than queue a hundred derives.
 *
 * **Caching is revalidating, not long-lived**, and that is the one thing here
 * that was learned the hard way rather than designed: a re-derive rewrites the
 * *same* URL, so the overlay proxy's `max-age=7d` would keep showing the old
 * surface until the TTL lapsed — and a hard reload does not help, because map
 * tiles load lazily after the page. So derived tiles carry a content ETag and
 * `no-cache`: the client still gets a 304 on an unchanged cell, but never a
 * stale surface.
 */

export interface PotentialApiOptions {
  /** Durable root for derived cells (`<dataDir>/potential`). */
  dataDir: string;
  /** Disposable root for cached upstream input responses. */
  cacheDir: string;
  /** Test seam: upstream HTTP. */
  fetchImpl?: typeof fetch;
  /** Identifying UA, as the Norwegian services ask for. */
  userAgent?: string;
  /** N7 status registry: the engine inputs are probed sources. */
  status?: StatusRegistry;
  /**
   * Valhalla base URL, for the walk in from the nearest road on a spot.
   *
   * Optional on purpose: without it the shortlist still lists spots and simply
   * says nothing about access, which is the same degradation an unreachable
   * router gets. A missing walk time must never cost the feature.
   */
  valhallaUrl?: string;
  /** Test seam: replaces the registered models. */
  models?: readonly DeriveModel[];
  /** Cells derived at once. Deliberately low — see DeriveQueue. */
  concurrency?: number;
  /** Test seam: the clock offline packs are stamped and expired by. */
  now?: () => number;
}

/** 1×1 transparent PNG — a cell that is not ready yet renders as nothing. */
const TRANSPARENT_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAAC0lEQVR4nGNgAAIAAAUAAXpeqz8AAAAASUVORK5CYII=',
  'base64',
);

/** A bbox from the request body, or null. */
function parseBbox(raw: unknown): LngLatBbox | null {
  if (!Array.isArray(raw) || raw.length !== 4) return null;
  const [w, s, e, n] = raw.map(Number);
  if ([w, s, e, n].some((v) => !Number.isFinite(v))) return null;
  if (w! >= e! || s! >= n!) return null;
  if (w! < -180 || e! > 180 || s! < -85 || n! > 85) return null;
  return [w!, s!, e!, n!];
}

export async function registerPotentialApi(
  app: FastifyInstance,
  opts: PotentialApiOptions,
): Promise<DeriveQueue> {
  const models = opts.models ?? DERIVE_MODELS;
  const status = opts.status;
  const ctx: PotentialContext = {
    fetchImpl: opts.fetchImpl ?? fetch,
    cacheDir: opts.cacheDir,
    userAgent:
      opts.userAgent ??
      process.env.GEONORGE_USER_AGENT ??
      'atlas-maps/1.0 git.gjessing.io/gjessing1/atlas lars@gjessing.io',
    record: (id, ok, message) => status?.record(id, ok, message),
    log: { warn: (obj, msg) => app.log.warn(obj, msg) },
  };
  const queue = new DeriveQueue(opts.dataDir, models, ctx, { concurrency: opts.concurrency });
  registerShoreConditions(app, {
    fetchImpl: ctx.fetchImpl,
    now: opts.now ?? Date.now,
    userAgent: ctx.userAgent,
  });
  await queue.init();
  app.addHook('onClose', () => queue.close());

  // "Keep this area offline" (E7). Server-side artifacts are temporary — the
  // copy that matters is the one on the device — so they are swept on a timer
  // as well as at startup.
  const protectionReads = new Map<string, ReturnType<typeof readStandProtection>>();
  const protectionFor = (cell: Cell) => {
    const id = cellId(cell);
    const current = protectionReads.get(id);
    if (current) return current;
    const pending = readStandProtection(ctx, cellRaster(cell))
      .catch((err) => {
        ctx.log.warn({ err, cell: id }, 'stand protection unavailable');
        return null;
      })
      .finally(() => protectionReads.delete(id));
    protectionReads.set(id, pending);
    return pending;
  };
  const packs = new PotentialPackBuilder({
    dataDir: opts.dataDir,
    models,
    now: opts.now,
    protectionFor,
  });
  await packs.init();
  const packSweep = setInterval(() => void packs.expireOld(), 60 * 60 * 1000);
  packSweep.unref();
  app.addHook('onClose', () => clearInterval(packSweep));
  await app.register(fastifyStatic, {
    root: packs.artifactsDir,
    prefix: '/potential-packs/',
    decorateReply: false,
    // Each build gets an immutable download URL, but
    // the pack expires server-side, so this is a cache window rather than a
    // promise of permanence.
    maxAge: '1h',
  });

  const byLayer = (layer: string): DeriveModel | undefined =>
    opts.models ? opts.models.find((m) => m.layer === layer) : deriveModel(layer);

  app.get('/api/potential/layers', () => ({
    /** The pyramid a client may request; above it, overzoom the z13 tile. */
    cellZoom: CELL_ZOOM,
    maxTileZoom: CELL_MAX_TILE_ZOOM,
    layers: models.map((m) => ({
      layer: m.layer,
      label: m.label,
      rev: m.rev,
      targets: m.targets,
      vocabulary: m.vocabulary,
    })),
  }));

  app.get<{ Querystring: { lat?: string; lng?: string } }>(
    '/api/potential/lake',
    { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const lat = Number(request.query.lat || NaN);
      const lng = Number(request.query.lng || NaN);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        Math.abs(lat) > 85 ||
        Math.abs(lng) > 180
      ) {
        return reply.code(400).send({ error: 'invalid point' });
      }
      try {
        const lake = inNorway(cellAt(lat, lng)) ? await lakeAt(ctx, { lat, lng }) : null;
        return reply
          .header('cache-control', lake?.charted === null ? 'no-store' : 'public, max-age=3600')
          .send({ lake });
      } catch (err) {
        request.log.warn({ err }, 'lake register lookup failed');
        return reply.code(502).send({ error: 'lake register unavailable' });
      }
    },
  );

  /**
   * Is this ready cell worth deriving again, and is one already under way?
   *
   * The repair itself is silent: the cell stays `ready` and keeps serving the
   * surface it has, because a degraded surface is a usable one and the
   * alternative — reporting it as "working" — would tell a user their map is
   * unfinished when it is merely improvable. The flag exists so the client keeps
   * polling long enough to pick up the better tiles (health.ts).
   */
  const repairIfDue = async (
    model: DeriveModel,
    target: string,
    cell: Cell,
    manifest: CellManifest,
  ): Promise<boolean> => {
    // Only work that is still going to happen counts as in flight. A `done`
    // record lingers ten minutes after every derive, and reading it as "busy"
    // would mean a cell can never be repaired in the window it is most likely
    // to need it.
    const inFlight = queue.get(model.layer, target, cell);
    if (inFlight?.status === 'queued' || inFlight?.status === 'running') {
      return inFlight.repair === true;
    }
    // A repair that *threw* rewrote nothing, so the manifest's timestamp — the
    // backoff's whole clock — still says it is due, and the next poll two and a
    // half seconds later would queue it again. The failed job record is the only
    // memory that the attempt happened; while it stands, the cell is left alone.
    if (inFlight?.status === 'failed') return false;
    if (!status) return false;
    const verdict = repairVerdict(manifest, (id) => status.healthOf(id), Date.now());
    if (!verdict.repair) return false;
    const job = queue.request(model.layer, target, cell, { repair: true });
    if (!job) return false;
    app.log.info(
      { cell: cellId(cell), layer: model.layer, target },
      `repairing cell: ${verdict.reason}`,
    );
    return true;
  };

  /** State of one cell: ready (with its manifest), or whatever the queue says. */
  const stateOf = async (
    model: DeriveModel,
    target: string,
    cell: Cell,
    queueIt: boolean,
  ): Promise<CellState> => {
    const manifest = await readManifest(opts.dataDir, model, target, cell);
    if (manifest) {
      const repairing = queueIt && (await repairIfDue(model, target, cell, manifest));
      return { cell: cellId(cell), status: 'ready', ...(repairing ? { repairing } : {}), manifest };
    }
    const existing = queue.get(model.layer, target, cell);
    if (existing) {
      return {
        cell: cellId(cell),
        status: existing.status,
        ...(existing.error ? { error: existing.error } : {}),
      };
    }
    if (!queueIt) return { cell: cellId(cell), status: 'queued' };
    const job = queue.request(model.layer, target, cell);
    // A full queue reads as "still queued": the client asks again, and nothing
    // about the answer is a failure the user needs to see.
    return { cell: cellId(cell), status: job?.status ?? 'queued' };
  };

  app.post<{ Body: { layer?: string; target?: string; bbox?: unknown } }>(
    '/api/potential/prepare',
    // Each call can queue work against public services, so it is capped well
    // below the global limit — a client polling the pill must not be able to
    // turn a pan into a hundred derives.
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const model = byLayer(request.body?.layer ?? '');
      if (!model) return reply.code(404).send({ error: 'unknown layer' });
      const bbox = parseBbox(request.body?.bbox);
      if (!bbox) return reply.code(400).send({ error: 'invalid bbox' });
      const target = resolveTarget(model, request.body?.target);
      const cells = cellsForBbox(bbox);
      // Outside Norway there is nothing to derive, and per the Norway-only
      // precedent that is an *absence*, not an error: an empty cell list with
      // the reason stated, so the client can say so plainly.
      const states = await Promise.all(cells.map((cell) => stateOf(model, target, cell, true)));
      return {
        layer: model.layer,
        target,
        cellZoom: CELL_ZOOM,
        cells: states,
        ready: states.filter((s) => s.status === 'ready').length,
        // `working` must count only what is still *going to* change, because a
        // client polls while it is above zero. A failed cell is terminal until
        // something asks for it again, so counting it here left the preparation
        // pill announcing "1 of 2 areas" forever and re-asking every couple of
        // seconds — found by driving the real map, not by a test.
        working: states.filter((s) => s.status === 'queued' || s.status === 'running').length,
        failed: states.filter((s) => s.status === 'failed').length,
        // Ready, and about to get better. A client polls on this too, because
        // the repair rewrites the same tile URLs and the new ETags are what
        // move the surface on screen — but it changes no words in the pill.
        repairing: states.filter((s) => s.repairing).length,
        outsideCoverage: cells.length === 0,
      };
    },
  );

  app.get<{ Params: { layer: string; target: string; x: string; y: string } }>(
    '/api/potential/:layer/:target/cell/:x/:y.json',
    async (request, reply) => {
      const model = byLayer(request.params.layer);
      if (!model) return reply.code(404).send({ error: 'unknown layer' });
      const cell = parseCellId(`${CELL_ZOOM}/${request.params.x}/${request.params.y}`);
      if (!cell) return reply.code(400).send({ error: 'invalid cell' });
      const target = resolveTarget(model, request.params.target);
      const manifest = await readManifest(opts.dataDir, model, target, cell);
      if (!manifest) {
        const state = await stateOf(model, target, cell, false);
        return reply.code(404).send({ error: 'cell not derived', state });
      }
      return reply.header('cache-control', 'no-cache').send(manifest);
    },
  );

  /**
   * "Why is this water good?" — D4's *nothing scores without saying why*, at one
   * point.
   *
   * The answer is assembled from the signal planes the derive persisted, not
   * recomputed: re-running the model here would be both slow and a second
   * implementation that could drift from the one that drew the pixels. The
   * headline number is the **rank within this cell**, never a fake absolute —
   * "top 4 % of this area" is the only claim the model can honestly make.
   */
  app.get<{
    Params: { layer: string; target: string };
    Querystring: { lat?: string; lng?: string };
  }>('/api/potential/:layer/:target/explain', async (request, reply) => {
    const model = byLayer(request.params.layer);
    if (!model) return reply.code(404).send({ error: 'unknown layer' });
    const lat = Number(request.query.lat);
    const lng = Number(request.query.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85) {
      return reply.code(400).send({ error: 'invalid point' });
    }
    const target = resolveTarget(model, request.params.target);
    const cell = cellAt(lat, lng);
    // Nothing will ever be derived there, which is another answer than "not yet".
    if (!inNorway(cell)) return reply.code(404).send({ error: 'outside coverage', outside: true });
    const manifest = await readManifest(opts.dataDir, model, target, cell);
    if (!manifest) {
      const state = await stateOf(model, target, cell, false);
      return reply.code(404).send({ error: 'cell not derived', state });
    }

    const blob = await loadSignals(opts.dataDir, model, target, cell, manifest);
    return reply
      .header('cache-control', 'no-cache')
      .send(explainSurfacePoint(manifest, blob, { lat, lng }, signalDescription(model, manifest)));
  });

  /**
   * "Where do I go tonight?" — the numbered shortlist for what is on screen
   * (E6). Read-only over the cells `/prepare` already built: a viewport with
   * nothing derived answers `pending`, never a queue of fresh derives, because
   * panning with the list open would otherwise be a load generator.
   */
  app.route<{
    Params: { layer: string; target: string };
    Querystring: { bbox?: string; limit?: string; from?: string };
    Body:
      | { bbox?: unknown; limit?: unknown; areas?: unknown; lake?: unknown; from?: unknown }
      | undefined;
  }>({
    method: ['GET', 'POST'],
    url: '/api/potential/:layer/:target/spots',
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
    async handler(request, reply) {
      const model = byLayer(request.params.layer);
      if (!model) return reply.code(404).send({ error: 'unknown layer' });
      const bbox = parseBbox(request.body?.bbox ?? request.query.bbox?.split(','));
      if (!bbox) return reply.code(400).send({ error: 'invalid bbox' });
      const target = resolveTarget(model, request.params.target);
      const requested = Number(request.body?.limit ?? request.query.limit);
      const limit = Number.isInteger(requested)
        ? Math.max(1, Math.min(SPOT_LIMIT, requested))
        : SPOT_LIMIT;
      const areas: PotentialArea[] = [];
      let lake: PotentialArea | undefined;
      if (request.body?.lake !== undefined) {
        const input = request.body.lake as Partial<PotentialArea> | null;
        const polygons = parsePotentialPolygons(input?.polygons);
        if (model.layer !== LAKE_FISHING_LAYER || !polygons || typeof input?.name !== 'string') {
          return reply.code(400).send({ error: 'invalid fishing lake' });
        }
        lake = { name: input.name, polygons };
      }
      if (request.body?.areas !== undefined) {
        const input = request.body.areas;
        if (!Array.isArray(input) || model.vocabulary !== 'hunt') {
          return reply.code(400).send({ error: 'invalid stand planning areas' });
        }
        for (const area of input) {
          const polygons = parsePotentialPolygons(area?.polygons);
          if (!polygons || typeof area?.name !== 'string') {
            return reply.code(400).send({ error: 'invalid stand planning area' });
          }
          areas.push({ name: area.name, polygons });
        }
      }

      const cells = cellsForBbox(bbox);
      const surfaces = (
        await Promise.all(
          cells.map(async (cell) => {
            const manifest = await readManifest(opts.dataDir, model, target, cell);
            if (!manifest) return null;
            const blob = await loadSignals(opts.dataDir, model, target, cell, manifest);
            return { cell, manifest, blob, describeSignal: signalDescription(model, manifest) };
          }),
        )
      ).filter((entry) => entry !== null);
      const shortlist = readShortlist({
        layer: model.layer,
        target,
        vocabulary: model.vocabulary,
        bbox,
        limit,
        cells: cells.length,
        surfaces,
        areas,
        lake,
        from: (request.body?.from ?? request.query.from) === 'boat' ? 'boat' : 'bank',
      });
      const approachSurfaces = surfaces.flatMap(({ manifest, blob }) =>
        blob ? [{ manifest, blob }] : [],
      );
      const { spots } = shortlist;
      const protections =
        model.vocabulary === 'hunt'
          ? Promise.all(
              spots.map(async (spot) => {
                const cell = cellAt(spot.position.lat, spot.position.lng);
                return standProtection(spot.position, await protectionFor(cell));
              }),
            )
          : null;
      // Walk-in times last, and never fatal. Hunt stands also read the actual
      // route geometry against their persisted cover planes; an approximate
      // off-trail fallback is deliberately left unassessed.
      const access = opts.valhallaUrl
        ? await walkAccess(
            spots.map((spot) => spot.position),
            {
              valhallaUrl: opts.valhallaUrl,
              fetchImpl: ctx.fetchImpl,
              log: ctx.log,
              // The nearest road to a shore is often across the water, where a straight-line
              // walk would be a swim.
              ...(model.layer === SHORE_FISHING_LAYER || model.layer === 'skarv'
                ? { pathsOnlyWithinM: 40 }
                : {}),
              ...(model.layer === LAKE_FISHING_LAYER ? { measurePath: true } : {}),
              ...(model.vocabulary === 'hunt'
                ? {
                    assessApproach: (
                      path: Parameters<typeof assessHuntApproach>[0],
                      _spotIndex: number,
                      basis: Parameters<typeof assessHuntApproach>[2],
                    ) => assessHuntApproach(path, approachSurfaces, basis),
                  }
                : {}),
            },
          )
        : null;
      const protection = await protections;
      return reply.header('cache-control', 'no-cache').send({
        ...shortlist,
        spots: spots.map((spot, i) => ({
          ...spot,
          access: access?.[i] ?? null,
          stand: spot.stand ? { ...spot.stand, protection: protection?.[i] ?? null } : null,
        })),
        accessAvailable: access !== null,
        note:
          model.vocabulary === 'hunt' && spots.length > 0
            ? [
                shortlist.note,
                `The heatmap shows ${model.targets.find((candidate) => candidate.value === target)?.label ?? target} habitat. White spokes show modelled visibility and orange points toward paired habitat.`,
              ]
                .filter(Boolean)
                .join(' ')
            : shortlist.note,
      });
    },
  });

  /**
   * "Keep this area offline" (E7). Cheap — it zips tiles that already exist —
   * but it writes to disk, so it is capped like the other two write paths.
   */
  app.post<{ Body: Record<string, unknown> }>(
    '/api/potential/packs',
    { config: { rateLimit: { max: 12, timeWindow: '1 hour' } } },
    async (request, reply) => {
      try {
        return await packs.build(request.body ?? {});
      } catch (error) {
        if (error instanceof PotentialPackError) {
          return reply.code(error.statusCode).send({ error: error.message, ...error.detail });
        }
        throw error;
      }
    },
  );

  app.get<{ Params: { layer: string; target: string; z: string; x: string; y: string } }>(
    '/api/potential/:layer/:target/:z/:x/:y.png',
    async (request, reply) => {
      const model = byLayer(request.params.layer);
      if (!model) return reply.code(404).send({ error: 'unknown layer' });
      const z = Number(request.params.z);
      const x = Number(request.params.x);
      const y = Number(request.params.y);
      const located =
        Number.isInteger(x) && Number.isInteger(y) ? cellForTile(z, x, y, model.maxTileZoom) : null;
      if (!located) return reply.code(400).send({ error: 'invalid tile coordinates' });
      const target = resolveTarget(model, request.params.target);

      /** Not derived (or outside Norway): draw nothing, and do not cache that. */
      const blank = () =>
        reply
          .header('content-type', 'image/png')
          .header('cache-control', 'no-store')
          .send(TRANSPARENT_PNG);

      if (!inNorway(located.cell)) return blank();
      const manifest = await readManifest(opts.dataDir, model, target, located.cell);
      if (!manifest) return blank();

      // Content ETag + no-cache: the client revalidates every time (cheap, a 304
      // is empty) and can therefore never be shown a surface that has since been
      // re-derived under the same URL.
      const etag = `"${manifest.etag}-${z}-${x}-${y}"`;
      if (request.headers['if-none-match'] === etag) {
        return reply.code(304).header('etag', etag).header('cache-control', 'no-cache').send();
      }
      const file = tilePath(opts.dataDir, model, target, z, x, y);
      const png = await readFile(file).catch(() => null);
      if (!png) {
        // The manifest is written last, so this means the artefacts were removed
        // underneath us (a wiped data dir) rather than a half-finished derive.
        app.log.warn({ file }, 'derived tile missing for a manifested cell');
        return blank();
      }
      return reply
        .header('content-type', 'image/png')
        .header('etag', etag)
        .header('cache-control', 'no-cache')
        .send(png);
    },
  );

  return queue;
}

export { createCensusReporter } from './health.js';
export { cellsForBbox, cellId, CELL_ZOOM } from './cells.js';
export { DERIVE_MODELS } from './models.js';
export const POTENTIAL_TILE_PREFIX = path.posix.join('/api/potential');
