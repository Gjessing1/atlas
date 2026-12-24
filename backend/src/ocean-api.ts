import type { OceanForecast, OceanPoint } from '@atlas/conditions';
import type { FastifyInstance } from 'fastify';

import {
  assertOk,
  sendBusy,
  UpstreamBusyError,
  UpstreamCache,
  type UpstreamGate,
} from './upstream.js';

/**
 * Waves, current and water temperature from MET Oceanforecast, a sibling of the
 * weather proxy (weather-api.ts) that shares its gate and its client name: MET
 * counts requests per client, not per product.
 */
const URL = 'https://api.met.no/weatherapi/oceanforecast/2.0/complete';
const CACHE_CAP = 500;
/** On land the model has nothing to say, today or tomorrow. */
const NO_WATER_TTL_MS = 24 * 60 * 60_000;
const DEFAULT_TTL_MS = 30 * 60_000;

export interface OceanApiOptions {
  fetchImpl: typeof fetch;
  userAgent: string;
  gate: UpstreamGate;
  report: (ok: boolean, error?: unknown) => void;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

interface MetOcean {
  geometry?: { coordinates?: unknown[] };
  properties?: {
    meta?: { updated_at?: unknown; error?: unknown };
    timeseries?: { time: string; data?: { instant?: { details?: Record<string, unknown> } } }[];
  };
}

export function normaliseOcean(lat: number, lon: number, body: unknown): OceanForecast {
  const { geometry, properties } = body as MetOcean;
  const series = (properties?.timeseries ?? []).map((step): OceanPoint => {
    const d = step.data?.instant?.details ?? {};
    return {
      time: step.time,
      waveHeight: num(d['sea_surface_wave_height']),
      waveFromDir: num(d['sea_surface_wave_from_direction']),
      currentSpeed: num(d['sea_water_speed']),
      currentToDir: num(d['sea_water_to_direction']),
      waterTemp: num(d['sea_water_temperature']),
    };
  });
  // Outside the model MET answers 200 with an empty series and says so in
  // `meta.error`; empty without that is a broken answer.
  if (series.length === 0 && !/no data/i.test(String(properties?.meta?.error ?? ''))) {
    throw new Error('ocean forecast has no time series');
  }
  const updated = properties?.meta?.updated_at;
  const at = series.length > 0 ? (geometry?.coordinates ?? []) : [];
  return {
    lat,
    lon,
    gridLat: num(at[1]),
    gridLon: num(at[0]),
    updatedAt: typeof updated === 'string' ? updated : null,
    series,
  };
}

export function registerOceanApi(app: FastifyInstance, opts: OceanApiOptions): void {
  const cache = new UpstreamCache<string, OceanForecast>({
    gate: opts.gate,
    maxEntries: CACHE_CAP,
    report: opts.report,
  });
  const round = (n: number) => Math.round(n * 100) / 100;

  app.get<{ Querystring: { lat?: string; lon?: string } }>(
    '/api/weather/ocean',
    async (request, reply) => {
      const { lat: a, lon: o } = request.query;
      const lat = a ? round(Number(a)) : NaN;
      const lon = o ? round(Number(o)) : NaN;
      if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90) {
        return reply.code(400).send({ error: 'valid lat and lon required' });
      }
      try {
        const forecast = await cache.get(`${lat},${lon}`, async () => {
          const res = assertOk(
            await opts.fetchImpl(`${URL}?lat=${lat}&lon=${lon}`, {
              headers: { 'User-Agent': opts.userAgent },
              signal: AbortSignal.timeout(8000),
            }),
            'Oceanforecast',
          );
          const value = normaliseOcean(lat, lon, await res.json());
          const expires = Date.parse(res.headers.get('expires') ?? '') - Date.now();
          return {
            value,
            ttlMs:
              value.series.length === 0
                ? NO_WATER_TTL_MS
                : Number.isFinite(expires)
                  ? Math.max(60_000, expires)
                  : DEFAULT_TTL_MS,
          };
        });
        return reply.header('cache-control', 'public, max-age=900').send(forecast);
      } catch (error) {
        if (error instanceof UpstreamBusyError) {
          return sendBusy(reply, error, 'sea forecast is busy upstream; try again shortly');
        }
        request.log.error({ err: error }, 'ocean forecast failed');
        return reply.code(502).send({ error: 'sea forecast unavailable' });
      }
    },
  );
}
