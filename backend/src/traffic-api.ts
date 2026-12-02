import { decodePolyline, type LayerMeta, type LatLng } from '@atlas/core';
import {
  closuresNearRoute,
  parseDatexSnapshot,
  parseForecastRoadWeather,
  parseMeasuredRoadWeather,
  parseRoadCameraSites,
  parseRoadCameraStatus,
  parseRoadWeatherSites,
  roadCameraFeatureCollection,
  roadCameraUpstreamUrl,
  roadWeatherFeatureCollection,
  roadWeatherForRoute,
  trafficFeatureCollection,
  type DatexSnapshot,
  type RoadCamera,
  type RoadCameraStatus,
  type RoadWeatherReading,
  type RoadWeatherSite,
} from '@atlas/traffic';
import type { FastifyInstance } from 'fastify';

import type { StatusRegistry } from './status.js';
import {
  assertOk,
  failureReason,
  gatedFetch,
  LruMap,
  sendBusy,
  SingleFlight,
  UpstreamBusyError,
  UpstreamGate,
  type UpstreamGateOptions,
} from './upstream.js';

const DATEX_BASE = 'https://datex-server-get-v3-1.atlas.vegvesen.no/datexapi';
const SITUATION_URL = `${DATEX_BASE}/GetSituation/pullsnapshotdata`;
const ROAD_WEATHER_SITES_URL = `${DATEX_BASE}/GetMeasurementWeatherSiteTable/pullsnapshotdata`;
const ROAD_WEATHER_MEASURED_URL = `${DATEX_BASE}/GetMeasuredWeatherData/pullsnapshotdata`;
const ROAD_WEATHER_FORECAST_URL = `${DATEX_BASE}/GetForecastPointData/pullsnapshotdata`;
const CAMERA_SITES_URL = `${DATEX_BASE}/GetCCTVSiteTable/pullsnapshotdata`;
const CAMERA_STATUS_URL = `${DATEX_BASE}/GetCCTVStatus/pullsnapshotdata`;
/** Cameras are added and moved by hand; the table changes over weeks. */
const CAMERA_SITES_TTL_MS = 6 * 60 * 60_000;
/** Cameras report every minute; a fault shows within two. */
const CAMERA_STATUS_TTL_MS = 2 * 60_000;
/** Most cameras take a still every 60 s (897 of 923 on 2026-12-02). */
const CAMERA_IMAGE_TTL_MS = 50_000;
/** An 800×600 still is 40–120 kB; anything this large is not one. */
const MAX_CAMERA_IMAGE_BYTES = 2 * 1024 * 1024;
const CACHE_TTL_MS = 3 * 60_000;
/** The station table changes with the road network, not with the weather. */
const ROAD_WEATHER_SITES_TTL_MS = 6 * 60 * 60_000;
const ROAD_WEATHER_MEASURED_TTL_MS = 3 * 60_000;
const ROAD_WEATHER_FORECAST_TTL_MS = 30 * 60_000;
const MAX_XML_BYTES = 50 * 1024 * 1024;

export interface TrafficApiOptions {
  username?: string;
  password?: string;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  cacheTtlMs?: number;
  /** Test seam: rest after a failed pull. */
  upstream?: UpstreamGateOptions;
}

/** Live traffic catalog row. It only ships when both DATEX secrets are configured. */
export function trafficLayerMeta(): LayerMeta {
  return {
    id: 'traffic',
    rev: 1,
    title: 'Traffic and road closures',
    description: 'Current road closures, roadworks and incidents from Statens vegvesen.',
    group: 'Driving',
    attribution: '© Statens vegvesen (NLOD)',
    metadataUrl: 'https://www.vegvesen.no/fag/teknologi/nasjonal-vegdatabank/',
    minzoom: 6,
    maxzoom: 18,
    defaultOpacity: 1,
    identify: false,
    coverageNote: 'Live Norwegian traffic only; an internet connection is required.',
    profiles: ['driving'],
    vector: true,
  };
}

/** NPRA's road cameras: where they are, and the latest still on a tap. */
export function roadCamerasLayerMeta(): LayerMeta {
  return {
    id: 'road-cameras',
    rev: 1,
    title: 'Road cameras',
    description:
      'Statens vegvesen’s roadside cameras. Tap one for its latest picture — what a pass, ' +
      'a ferry queue or a mountain crossing looks like right now.',
    group: 'Driving',
    attribution: '© Statens vegvesen (NLOD)',
    metadataUrl: 'https://www.vegvesen.no/trafikk/kart/',
    minzoom: 6,
    maxzoom: 18,
    defaultOpacity: 1,
    identify: false,
    coverageNote:
      'Norwegian roads only; an internet connection is required. Pictures refresh about once ' +
      'a minute, and a camera Vegvesen reports out of order shows no picture.',
    profiles: ['driving'],
    vector: true,
  };
}

/** Live road-surface observations, with the forecast filling future route checks. */
export function roadWeatherLayerMeta(): LayerMeta {
  return {
    id: 'road-weather',
    rev: 1,
    title: 'Road weather',
    description: 'Measured road temperature and surface condition from Statens vegvesen.',
    group: 'Driving',
    attribution: '© Statens vegvesen (NLOD)',
    metadataUrl: 'https://www.vegvesen.no/trafikkinformasjon/reiseinformasjon/vaer-og-fore/',
    minzoom: 6,
    maxzoom: 18,
    defaultOpacity: 1,
    identify: false,
    coverageNote:
      'Selected Norwegian road-weather stations; an internet connection is required. Missing warnings do not prove a road is ice-free.',
    profiles: ['driving'],
    vector: true,
  };
}

const routeShape = (raw: unknown, encoded?: unknown): LatLng[] => {
  const decoded =
    typeof encoded === 'string' && encoded.length <= 500_000
      ? decodePolyline(encoded, 6).map(([lat, lng]) => ({ lat, lng }))
      : raw;
  return Array.isArray(decoded)
    ? decoded
        .filter(
          (point): point is LatLng =>
            typeof point === 'object' &&
            point !== null &&
            typeof (point as LatLng).lat === 'number' &&
            Number.isFinite((point as LatLng).lat) &&
            Math.abs((point as LatLng).lat) <= 90 &&
            typeof (point as LatLng).lng === 'number' &&
            Number.isFinite((point as LatLng).lng) &&
            Math.abs((point as LatLng).lng) <= 180,
        )
        .slice(0, 20_000)
    : [];
};

/** Authenticated DATEX proxy, parsed cache, map features and route closures. */
export function registerTrafficApi(
  app: FastifyInstance,
  status: StatusRegistry,
  options: TrafficApiOptions = {},
): { enabled: boolean; metas: LayerMeta[] } {
  const username = options.username ?? process.env.DATEX_USERNAME;
  const password = options.password ?? process.env.DATEX_PASSWORD;
  if (!username || !password) return { enabled: false, metas: [] };

  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => new Date());
  const cacheTtlMs = options.cacheTtlMs ?? CACHE_TTL_MS;
  status.register('datex', 'DATEX traffic', 'Routing');
  status.register('datex-road-weather', 'DATEX road weather', 'Routing');
  status.register('datex-cameras', 'DATEX road cameras', 'Routing');

  const pull = async (url: string, maxBytes = MAX_XML_BYTES): Promise<string> => {
    const response = await fetchImpl(url, {
      headers: {
        Authorization: `Basic ${Buffer.from(`${username}:${password}`).toString('base64')}`,
        Accept: 'application/xml, text/xml',
        'User-Agent': 'Atlas/1.0 (https://atlas.gjessing.io)',
      },
      signal: AbortSignal.timeout(90_000),
    });
    assertOk(response, 'DATEX');
    const declaredBytes = Number(response.headers.get('content-length') ?? 0);
    if (declaredBytes > maxBytes) throw new Error('DATEX snapshot exceeds size limit');
    const xml = await response.text();
    if (xml.length > maxBytes) throw new Error('DATEX snapshot exceeds size limit');
    return xml;
  };

  /**
   * One cache shape for every publication: serve the last good parse
   * while a refresh runs, and never let two refreshes race. It matters most
   * for the 24 MB situation feed, whose parse takes seconds — a request
   * arriving mid-refresh must get the previous answer, not wait for it.
   *
   * Each publication has its own gate: one call at a time, and a rest after a
   * failure during which the stale copy is served and nothing is pulled. Before
   * the gate, every request that found the copy stale started another pull of
   * a 24–38 MB feed while DATEX was failing. Separate gates because the feeds
   * fail separately: the forecast outgrowing its size cap must not stop the
   * closures a route check needs.
   */
  const cachedFeed = <T>(
    id: string,
    ttlMs: number,
    load: () => Promise<T>,
    onFailure: (reason: string) => void,
  ) => {
    const gate = new UpstreamGate({
      baseBackoffMs: 60_000,
      maxBackoffMs: 30 * 60_000,
      ...options.upstream,
    });
    let cached: { value: T; fetchedAt: number } | null = null;
    let inflight: Promise<T> | null = null;
    const refresh = (): Promise<T> => {
      inflight ??= gate
        .run(load)
        .then((value) => {
          cached = { value, fetchedAt: Date.now() };
          return value;
        })
        .catch((error: unknown) => {
          if (!(error instanceof UpstreamBusyError)) {
            onFailure(`${failureReason(error)}; backing off ${gate.retryAfterS()} s`);
          }
          throw error;
        })
        .finally(() => {
          inflight = null;
        });
      return inflight;
    };
    return {
      refresh,
      /** Resting after a failed pull, and serving a stale copy meanwhile. */
      failing: () => gate.retryAfterS() > 0,
      async get(): Promise<T> {
        if (!cached) return refresh();
        if (Date.now() - cached.fetchedAt >= ttlMs && !gate.retryAfterS()) {
          void refresh().catch((error) => app.log.warn({ err: error, id }, 'DATEX refresh failed'));
        }
        return cached.value;
      },
    };
  };

  const situations = cachedFeed(
    'datex',
    cacheTtlMs,
    async (): Promise<DatexSnapshot> => {
      const parsed = parseDatexSnapshot(await pull(SITUATION_URL), now());
      status.record('datex', true);
      // The count goes through setDetail, not record: `record` keeps its
      // message only for failures, so a healthy source described that way says
      // nothing at all on the status page.
      status.setDetail('datex', `${parsed.situations.length} current situations`);
      return parsed;
    },
    (reason) => {
      status.record('datex', false, reason);
      status.setDetail('datex', null);
    },
  );

  const roadWeatherFailed = (what: string) => (reason: string) => {
    status.record('datex-road-weather', false, `${what}: ${reason}`);
    status.setDetail('datex-road-weather', null);
  };
  const roadWeatherSites = cachedFeed(
    'datex-road-weather-sites',
    ROAD_WEATHER_SITES_TTL_MS,
    async (): Promise<RoadWeatherSite[]> =>
      parseRoadWeatherSites(await pull(ROAD_WEATHER_SITES_URL)).sites,
    roadWeatherFailed('station table'),
  );
  const measuredRoadWeather = cachedFeed(
    'datex-road-weather-measured',
    ROAD_WEATHER_MEASURED_TTL_MS,
    async (): Promise<RoadWeatherReading[]> =>
      parseMeasuredRoadWeather(await pull(ROAD_WEATHER_MEASURED_URL)).readings,
    roadWeatherFailed('measurements'),
  );
  const forecastRoadWeather = cachedFeed(
    'datex-road-weather-forecast',
    ROAD_WEATHER_FORECAST_TTL_MS,
    // 38 MB on 2026-09-14 — stations × 25 hourly rows, already three
    // quarters of the shared cap, and it grows with every new station.
    async (): Promise<RoadWeatherReading[]> =>
      parseForecastRoadWeather(await pull(ROAD_WEATHER_FORECAST_URL, 4 * MAX_XML_BYTES)).readings,
    roadWeatherFailed('forecast'),
  );

  const roadWeather = async () => {
    const [sites, measured, forecast] = await Promise.all([
      roadWeatherSites.get(),
      measuredRoadWeather.get(),
      forecastRoadWeather.get(),
    ]);
    // A feed serving its stale copy has already said why it failed; a
    // success here would wipe that off the status row.
    if (![roadWeatherSites, measuredRoadWeather, forecastRoadWeather].some((f) => f.failing())) {
      status.record('datex-road-weather', true);
      status.setDetail(
        'datex-road-weather',
        `${measured.length} stations measuring; ${forecast.length} hourly forecasts`,
      );
    }
    return { sites, measured, forecast };
  };

  const camerasFailed = (what: string) => (reason: string) => {
    status.record('datex-cameras', false, `${what}: ${reason}`);
    status.setDetail('datex-cameras', null);
  };
  const cameraSites = cachedFeed(
    'datex-camera-sites',
    CAMERA_SITES_TTL_MS,
    async (): Promise<Map<string, RoadCamera>> =>
      new Map(
        parseRoadCameraSites(await pull(CAMERA_SITES_URL)).cameras.map((camera) => [
          camera.id,
          camera,
        ]),
      ),
    camerasFailed('camera table'),
  );
  const cameraStatus = cachedFeed(
    'datex-camera-status',
    CAMERA_STATUS_TTL_MS,
    async (): Promise<Map<string, RoadCameraStatus>> =>
      parseRoadCameraStatus(await pull(CAMERA_STATUS_URL)),
    camerasFailed('camera status'),
  );
  const cameras = async () => {
    const [sites, statuses] = await Promise.all([cameraSites.get(), cameraStatus.get()]);
    if (!cameraSites.failing() && !cameraStatus.failing()) {
      status.record('datex-cameras', true);
      const out = [...statuses.values()].filter((entry) => !entry.available).length;
      status.setDetail('datex-cameras', `${sites.size} cameras; ${out} out of order`);
    }
    return { sites, statuses };
  };

  // Stills come from Vegvesen's open image host, not DATEX, so they have a gate
  // of their own: a camera host in trouble must not stop closures or weather.
  // Only overload (429/503) and unreachability rest it — one camera's 404 is
  // that camera's problem.
  const imageGate = new UpstreamGate({
    maxConcurrent: 4,
    baseBackoffMs: 15_000,
    maxBackoffMs: 10 * 60_000,
    ...options.upstream,
  });
  const imageFetch = gatedFetch(fetchImpl, imageGate);
  const images = new LruMap<string, { body: Buffer; type: string; fetchedAt: number }>(400, {
    maxBytes: 48 * 1024 * 1024,
    sizeOf: (entry) => entry.body.length,
  });
  const imageFlights = new SingleFlight<
    string,
    { body: Buffer; type: string; fetchedAt: number }
  >();
  const loadImage = (id: string) =>
    imageFlights.run(id, async () => {
      const response = await imageFetch(roadCameraUpstreamUrl(id), {
        headers: { Accept: 'image/jpeg', 'User-Agent': 'Atlas/1.0 (https://atlas.gjessing.io)' },
        signal: AbortSignal.timeout(20_000),
      });
      assertOk(response, 'Camera image');
      const type = response.headers.get('content-type') ?? '';
      if (!type.startsWith('image/')) {
        await response.body?.cancel().catch(() => {});
        throw new Error(`Camera image is ${type || 'untyped'}`);
      }
      if (Number(response.headers.get('content-length') ?? 0) > MAX_CAMERA_IMAGE_BYTES) {
        await response.body?.cancel().catch(() => {});
        throw new Error('Camera image exceeds size limit');
      }
      const body = Buffer.from(await response.arrayBuffer());
      if (body.length > MAX_CAMERA_IMAGE_BYTES) throw new Error('Camera image exceeds size limit');
      const entry = { body, type, fetchedAt: Date.now() };
      images.set(id, entry);
      return entry;
    });

  const snapshot = () => situations.get();

  app.get('/api/overlay/traffic/features', async (request, reply) => {
    try {
      const current = await snapshot();
      return reply
        .header('cache-control', 'public, max-age=60, stale-while-revalidate=180')
        .send(trafficFeatureCollection(current.situations));
    } catch (error) {
      if (error instanceof UpstreamBusyError)
        return sendBusy(reply, error, 'traffic is backing off');
      request.log.error({ err: error }, 'DATEX snapshot failed');
      return reply.code(502).send({ error: 'traffic unavailable' });
    }
  });

  app.get('/api/overlay/road-weather/features', async (request, reply) => {
    try {
      const current = await roadWeather();
      return reply
        .header('cache-control', 'public, max-age=120, stale-while-revalidate=300')
        .send(
          roadWeatherFeatureCollection(current.sites, current.measured, current.forecast, now()),
        );
    } catch (error) {
      if (error instanceof UpstreamBusyError)
        return sendBusy(reply, error, 'road weather is backing off');
      request.log.error({ err: error }, 'DATEX road-weather snapshot failed');
      return reply.code(502).send({ error: 'road weather unavailable' });
    }
  });

  app.get('/api/overlay/road-cameras/features', async (request, reply) => {
    try {
      const current = await cameras();
      return reply
        .header('cache-control', 'public, max-age=60, stale-while-revalidate=120')
        .send(roadCameraFeatureCollection([...current.sites.values()], current.statuses));
    } catch (error) {
      if (error instanceof UpstreamBusyError)
        return sendBusy(reply, error, 'road cameras are backing off');
      request.log.error({ err: error }, 'DATEX camera snapshot failed');
      return reply.code(502).send({ error: 'road cameras unavailable' });
    }
  });

  // The `v` query (the status feed's image time) only busts caches on the way;
  // the newest still is served whatever it says.
  app.get<{ Params: { id: string } }>(
    '/api/overlay/road-cameras/images/:id',
    async (request, reply) => {
      const { id } = request.params;
      // Only cameras the site table lists: this route must never become a way
      // to make the server fetch arbitrary paths from the image host.
      let sites: Map<string, RoadCamera>;
      try {
        sites = await cameraSites.get();
      } catch (error) {
        if (error instanceof UpstreamBusyError)
          return sendBusy(reply, error, 'road cameras are backing off');
        return reply.code(502).send({ error: 'road cameras unavailable' });
      }
      if (!sites.has(id)) return reply.code(404).send({ error: 'unknown camera' });
      const cached = images.get(id);
      let entry = cached && Date.now() - cached.fetchedAt < CAMERA_IMAGE_TTL_MS ? cached : null;
      if (!entry) {
        try {
          entry = await loadImage(id);
        } catch (error) {
          // A stale still beats none while the host rests; the age header
          // below says how stale.
          if (cached) entry = cached;
          else if (error instanceof UpstreamBusyError) {
            return sendBusy(reply, error, 'camera images are backing off');
          } else {
            request.log.warn({ err: error, id }, 'camera image failed');
            return reply.code(502).send({ error: 'camera image unavailable' });
          }
        }
      }
      return reply
        .header('content-type', entry.type)
        .header('cache-control', 'public, max-age=60')
        .header('age', String(Math.max(0, Math.round((Date.now() - entry.fetchedAt) / 1000))))
        .send(entry.body);
    },
  );

  app.post<{ Body: { points?: unknown; shape?: unknown } }>(
    '/api/traffic/closures',
    async (request, reply) => {
      const points = routeShape(request.body?.points, request.body?.shape);
      if (points.length < 2) return reply.code(400).send({ error: 'route points are required' });
      try {
        const current = await snapshot();
        return reply.send({ closures: closuresNearRoute(current.closures, points) });
      } catch (error) {
        if (error instanceof UpstreamBusyError)
          return sendBusy(reply, error, 'traffic is backing off');
        request.log.error({ err: error }, 'DATEX closure lookup failed');
        return reply.code(502).send({ error: 'traffic unavailable' });
      }
    },
  );

  app.post<{
    Body: { points?: unknown; shape?: unknown; durationMs?: unknown; traveledM?: unknown };
  }>('/api/traffic/road-weather', async (request, reply) => {
    const points = routeShape(request.body?.points, request.body?.shape);
    const durationMs = Number(request.body?.durationMs);
    // Metres already driven along `points`; mid-drive checks time each station from there.
    const traveledM = Number(request.body?.traveledM ?? 0);
    if (points.length < 2) return reply.code(400).send({ error: 'route points are required' });
    if (!Number.isFinite(durationMs) || durationMs < 0 || durationMs > 7 * 24 * 60 * 60_000) {
      return reply.code(400).send({ error: 'valid route duration is required' });
    }
    if (!Number.isFinite(traveledM) || traveledM < 0) {
      return reply.code(400).send({ error: 'traveled distance must not be negative' });
    }
    try {
      const current = await roadWeather();
      return reply.send(
        roadWeatherForRoute(
          points,
          durationMs,
          current.sites,
          current.measured,
          current.forecast,
          now(),
          traveledM,
        ),
      );
    } catch (error) {
      if (error instanceof UpstreamBusyError)
        return sendBusy(reply, error, 'road weather is backing off');
      request.log.error({ err: error }, 'DATEX route weather lookup failed');
      return reply.code(502).send({ error: 'road weather unavailable' });
    }
  });

  // Warm without blocking server startup; the first client normally arrives
  // later.
  void situations
    .refresh()
    .catch((error) => app.log.warn({ err: error }, 'initial DATEX fetch failed'));
  void roadWeather().catch((error) =>
    app.log.warn({ err: error }, 'initial DATEX road-weather fetch failed'),
  );
  void cameras().catch((error) =>
    app.log.warn({ err: error }, 'initial DATEX camera fetch failed'),
  );
  return {
    enabled: true,
    metas: [trafficLayerMeta(), roadWeatherLayerMeta(), roadCamerasLayerMeta()],
  };
}
