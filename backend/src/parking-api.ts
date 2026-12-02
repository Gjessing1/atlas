import {
  IDENTIFY_CARD_GROUPS,
  metresPerPixel,
  PARKING_AREAS_ID,
  parkingAreaFeatureCollection,
  parkingAreaRows,
  parkingAreasNear,
  type LayerMeta,
  type OverlayIdentifyResponse,
  type ParkingAreaFeatureCollection,
} from '@atlas/core';
import type { FastifyInstance } from 'fastify';

import type { StatusRegistry } from './status.js';
import {
  assertOk,
  sendBusy,
  UpstreamBusyError,
  UpstreamCache,
  UpstreamGate,
  UpstreamHttpError,
  upstreamReporter,
  type UpstreamGateOptions,
} from './upstream.js';

/**
 * Statens vegvesen's parking register (`@atlas/core` parking.ts has what it is
 * and is not). The map draws the country's active areas from one 8 MB list;
 * a tap asks this backend, which looks up the areas under it and fetches each
 * one's counts from the register on demand.
 *
 * The identify is answered here, not on the clients, because the counts are
 * per-area requests: a phone doing them itself would reveal every tap to a
 * third party and repeat what the next phone on the same street also asks.
 */
const API =
  'https://parkreg-open.atlas.vegvesen.no/ws/no/vegvesen/veg/parkeringsomraade/parkeringsregisteret/v1';
const PROBE = 'parking-register';
/** Areas open and close over weeks; operators report changes in batches. */
const LIST_TTL_MS = 12 * 60 * 60_000;
const DETAIL_TTL_MS = 12 * 60 * 60_000;
/** 8.0 MB on 2026-12-02 for 23 060 areas; room for the register to double. */
const MAX_LIST_BYTES = 40 * 1024 * 1024;
/** A tap's answer may wait this long for an area's counts before naming it without them. */
const DETAIL_TIMEOUT_MS = 4_000;
/** The clients' own tap box is ±10 px; a little more, since a register point is not the lot's centre. */
const TAP_RADIUS_PX = 14;

export interface ParkingApiOptions {
  fetchImpl?: typeof fetch;
  status?: StatusRegistry;
  upstream?: UpstreamGateOptions;
  /** Pull the list at startup; off under test, where every app build would pull 8 MB. */
  warm?: boolean;
}

export function parkingAreasLayerMeta(): LayerMeta {
  return {
    id: PARKING_AREAS_ID,
    rev: 1,
    title: 'Parking',
    description:
      'Registered parking areas from Statens vegvesen’s parking register — garages, car ' +
      'parks and paid street parking. Tap one for its paid, free, EV-charging and ' +
      'accessible spaces.',
    group: 'Driving',
    attribution: '© Statens vegvesen (NLOD)',
    metadataUrl: 'https://www.vegvesen.no/fag/trafikk/parkering/parkeringsregisteret/',
    minzoom: 12,
    maxzoom: 18,
    defaultOpacity: 1,
    identify: true,
    coverageNote:
      'Only parking an operator must register: paid or enforced areas. Free, unenforced ' +
      'lots — trailheads, many shops — are not in it, so an empty street is not proof ' +
      'there is nowhere to park. Counts are what the operator reported, not live ' +
      'availability.',
    profiles: ['driving'],
    vector: true,
  };
}

export function registerParkingApi(app: FastifyInstance, opts: ParkingApiOptions = {}): LayerMeta {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const status = opts.status;
  status?.register(PROBE, 'Vegvesen parking register', 'Map data');

  // One open host, no published limit: two calls at once is what a tap on a
  // crowded street (three areas' counts) needs, and no more.
  const gate = new UpstreamGate({
    maxConcurrent: 2,
    baseBackoffMs: 60_000,
    maxBackoffMs: 30 * 60_000,
    ...opts.upstream,
  });
  const report = upstreamReporter(status, PROBE, gate);
  const list = new UpstreamCache<'list', ParkingAreaFeatureCollection>({
    gate,
    maxEntries: 1,
    report: (ok, error) => {
      report(ok, error);
      const current = list.peek('list');
      if (ok && current) status?.setDetail(PROBE, `${current.features.length} active areas`);
    },
  });
  // A detail failure is the tap's problem, not the layer's: it is not reported
  // on the status row, whose job is to say whether the map can draw.
  const details = new UpstreamCache<number, unknown>({ gate, maxEntries: 3000 });

  const headers = {
    Accept: 'application/json',
    'User-Agent': 'Atlas/1.0 (https://atlas.gjessing.io)',
  };

  const areas = () =>
    list.get('list', async () => {
      const res = assertOk(
        await fetchImpl(`${API}/parkeringsomraade?datafelter=kart`, {
          headers,
          signal: AbortSignal.timeout(60_000),
        }),
        'Parking register',
      );
      if (Number(res.headers.get('content-length') ?? 0) > MAX_LIST_BYTES) {
        await res.body?.cancel().catch(() => {});
        throw new Error('Parking register list exceeds size limit');
      }
      const body = await res.text();
      if (body.length > MAX_LIST_BYTES) throw new Error('Parking register list exceeds size limit');
      const collection = parkingAreaFeatureCollection(JSON.parse(body));
      // An empty answer is a broken one: the register has never had fewer than
      // thousands of active areas, and caching "none" would blank the layer for 12 h.
      if (collection.features.length === 0) throw new Error('Parking register list is empty');
      return { value: collection, ttlMs: LIST_TTL_MS };
    });

  const detail = (id: number) =>
    details.get(id, async () => {
      const res = await fetchImpl(`${API}/parkeringsomraade/${id}`, {
        headers,
        signal: AbortSignal.timeout(DETAIL_TIMEOUT_MS),
      });
      // Closed since the list was pulled: remembered as "no counts", not retried per tap.
      if (res.status === 404) {
        await res.body?.cancel().catch(() => {});
        return { value: null, ttlMs: DETAIL_TTL_MS };
      }
      assertOk(res, 'Parking register area');
      return { value: (await res.json()) as unknown, ttlMs: DETAIL_TTL_MS };
    });

  // What a client draws: positions and ids only. Names, addresses and
  // operators are read here, by the identify below, so shipping them to every
  // phone would be a megabyte of text nobody's map shows (2.5 MB → 0.8 MB).
  type Drawn = {
    type: 'FeatureCollection';
    features: {
      type: 'Feature';
      geometry: ParkingAreaFeatureCollection['features'][number]['geometry'];
      properties: { id: number };
    }[];
  };
  const drawn = new WeakMap<ParkingAreaFeatureCollection, Drawn>();
  const forClients = (collection: ParkingAreaFeatureCollection): Drawn => {
    let slim = drawn.get(collection);
    if (!slim) {
      slim = {
        type: 'FeatureCollection',
        features: collection.features.map((feature) => ({
          type: 'Feature',
          geometry: feature.geometry,
          properties: { id: feature.properties.id },
        })),
      };
      drawn.set(collection, slim);
    }
    return slim;
  };

  app.get('/api/overlay/parking-areas/features', async (request, reply) => {
    try {
      return reply
        .header('cache-control', 'public, max-age=3600, stale-while-revalidate=86400')
        .send(forClients(await areas()));
    } catch (error) {
      if (error instanceof UpstreamBusyError)
        return sendBusy(reply, error, 'parking register is backing off');
      request.log.error({ err: error }, 'parking register list failed');
      return reply.code(502).send({ error: 'parking register unavailable' });
    }
  });

  // Registered beside the generic `/api/overlay/:id/identify` (WMS only); the
  // static path wins the match.
  app.get<{ Querystring: { lat?: string; lng?: string; zoom?: string } }>(
    '/api/overlay/parking-areas/identify',
    async (request, reply) => {
      const lat = Number(request.query.lat);
      const lng = Number(request.query.lng);
      const zoom = Number(request.query.zoom);
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 85) {
        return reply.code(400).send({ error: 'invalid coordinates' });
      }
      // Below the layer's minzoom nothing is drawn, so nothing is answered:
      // a card about a car park the reader cannot see is a riddle.
      if (Number.isFinite(zoom) && zoom < (parkingAreasLayerMeta().minzoom ?? 0)) {
        return reply.send({ results: [], distancesM: [] } satisfies OverlayIdentifyResponse);
      }
      let collection: ParkingAreaFeatureCollection;
      try {
        collection = await areas();
      } catch (error) {
        if (error instanceof UpstreamBusyError)
          return sendBusy(reply, error, 'parking register is backing off');
        return reply.code(502).send({ error: 'parking register unavailable' });
      }
      const z = Number.isFinite(zoom) ? Math.min(20, Math.max(10, zoom)) : 16;
      const radiusM = Math.min(150, Math.max(8, TAP_RADIUS_PX * metresPerPixel(z, lat)));
      const near = parkingAreasNear(collection, { lat, lng }, radiusM);
      const shown = near.slice(0, IDENTIFY_CARD_GROUPS);
      const results = await Promise.all(
        shown.map(async ({ properties }) => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          const counts = await Promise.race([
            detail(properties.id).catch((error: unknown) => {
              if (!(error instanceof UpstreamBusyError || error instanceof UpstreamHttpError)) {
                request.log.warn({ err: error, id: properties.id }, 'parking area lookup failed');
              }
              return null;
            }),
            // The lookup carries on and is cached for the next tap; this one
            // names the area without its counts rather than keep the card waiting.
            new Promise<null>((resolve) => {
              timer = setTimeout(() => resolve(null), DETAIL_TIMEOUT_MS);
            }),
          ]).finally(() => clearTimeout(timer));
          return parkingAreaRows(properties, counts);
        }),
      );
      const body: OverlayIdentifyResponse = {
        results,
        distancesM: shown.map(({ distanceM }) => Math.round(distanceM)),
        ...(near.length > shown.length
          ? { more: { count: near.length - shown.length, withinM: Math.round(radiusM) } }
          : {}),
      };
      return reply.send(body);
    },
  );

  // Warm the list so the first person to switch the layer on is not the one
  // who waits five seconds for it.
  if (opts.warm ?? process.env.NODE_ENV !== 'test') {
    void areas().catch((error: unknown) =>
      app.log.warn({ err: error }, 'initial parking register fetch failed'),
    );
  }
  return parkingAreasLayerMeta();
}
