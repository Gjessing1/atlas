import { AVALANCHE_DANGER_ID, nextDay, normalizeVarsom, norwegianDay } from '@atlas/conditions';
import type { LayerMeta } from '@atlas/core';
import type { FastifyInstance } from 'fastify';
import type { StatusRegistry } from './status.js';
import {
  SingleFlight,
  UpstreamBusyError,
  UpstreamGate,
  UpstreamHttpError,
  sendBusy,
} from './upstream.js';

/**
 * NVE Varsom avalanche danger per warning region (`/api/overlay/avalanche-danger/
 * features`). The whole country is 46 regions, so the layer is one small
 * country-sized GeoJSON rather than a viewport feed; what the levels mean and
 * how they are drawn is `@atlas/conditions` (avalanche.ts).
 *
 * Two upstream calls, cached separately because they change at different
 * speeds: the region outlines (a few times a decade — a day's TTL) and the
 * day's warnings (published around 16:00 for the next day and occasionally
 * revised — 15 minutes). Either one failing keeps serving the last good copy.
 */

const API = 'https://api01.nve.no/hydrology/forecast/avalanche/v6.3.0/api';
const PROBE = 'varsom';
const REGIONS_TTL_MS = 24 * 60 * 60_000;
const WARNINGS_TTL_MS = 15 * 60_000;
/** English (Varsom LangKey 2): the app's UI language. */
const LANG = 2;

export interface AvalancheApiOptions {
  fetchImpl?: typeof fetch;
  status?: StatusRegistry;
  now?: () => number;
}

export function avalancheDangerLayerMeta(): LayerMeta {
  return {
    id: AVALANCHE_DANGER_ID,
    rev: 1,
    title: 'Avalanche danger',
    description:
      'NVE Varsom’s daily avalanche danger level (1–5) per warning region, with the main avalanche problems.',
    group: 'Terrain & geology',
    attribution: '© NVE / Varsom.no',
    metadataUrl: 'https://www.varsom.no/en/avalanches/avalanche-warnings/',
    maxzoom: 18,
    defaultOpacity: 1,
    identify: false,
    coverageNote:
      'Norway only; one rating per region, not per slope. A grey outline means not rated ' +
      'for the day — out of season, not yet published, or a region forecast only when ' +
      'danger is unusual. Never read it as safe.',
    profiles: ['ski', 'hiking'],
    vector: true,
  };
}

interface Cached<T> {
  at: number;
  data: T;
}

export function registerAvalancheApi(app: FastifyInstance, opts: AvalancheApiOptions = {}): void {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const status = opts.status;
  status?.register(PROBE, 'NVE Varsom (avalanche danger)', 'Terrain');

  // NVE publishes no rate limit; one call at a time with a short gap is what a
  // country-sized, 15-minute-cached feed needs anyway.
  // Real time, not the `now` seam: pacing waits on actual timers.
  const gate = new UpstreamGate({ maxConcurrent: 1, minGapMs: 500 });
  const flights = new SingleFlight<string, unknown>();
  let regions: Cached<unknown> | null = null;
  const warnings = new Map<string, Cached<unknown>>();

  const getJson = (path: string) =>
    flights.run(path, () =>
      gate.run(async () => {
        const res = await fetchImpl(`${API}${path}`, {
          headers: { accept: 'application/json' },
          signal: AbortSignal.timeout(15_000),
        });
        if (!res.ok) throw new UpstreamHttpError(res.status, `Varsom ${res.status}`);
        const body = (await res.json()) as unknown;
        if (!Array.isArray(body)) throw new Error('Varsom returned a non-list body');
        return body;
      }),
    );

  /** A cached copy while fresh; otherwise refetch, falling back to the stale copy. */
  const cachedOrFetch = async (
    cached: Cached<unknown> | null | undefined,
    ttl: number,
    path: string,
    store: (value: Cached<unknown>) => void,
    onStale: () => void,
  ): Promise<unknown> => {
    if (cached && now() - cached.at < ttl) return cached.data;
    try {
      const data = await getJson(path);
      store({ at: now(), data });
      return data;
    } catch (err) {
      if (!cached) throw err;
      onStale();
      return cached.data;
    }
  };

  app.get(`/api/overlay/${AVALANCHE_DANGER_ID}/features`, async (request, reply) => {
    const today = norwegianDay(now());
    let stale = false;
    const markStale = () => {
      stale = true;
    };
    try {
      const [regionList, summary] = await Promise.all([
        cachedOrFetch(
          regions,
          REGIONS_TTL_MS,
          '/Region',
          (value) => {
            regions = value;
          },
          markStale,
        ),
        cachedOrFetch(
          warnings.get(today),
          WARNINGS_TTL_MS,
          `/RegionSummary/Detail/${LANG}/${today}/${nextDay(today)}`,
          (value) => {
            // Only today's entry is ever read again.
            warnings.clear();
            warnings.set(today, value);
          },
          markStale,
        ),
      ]);
      // A stale answer is still the best one to draw, but the source is down.
      status?.record(PROBE, !stale, stale ? 'unreachable; serving the last good copy' : undefined);
      reply.header('cache-control', stale ? 'public, max-age=60' : 'public, max-age=300');
      return normalizeVarsom(regionList, summary, today);
    } catch (err) {
      status?.record(PROBE, false, 'unreachable');
      if (err instanceof UpstreamBusyError) {
        return sendBusy(reply, err, 'avalanche danger is backing off');
      }
      request.log.warn({ err }, 'Varsom avalanche danger failed');
      return reply.code(502).send({ error: 'avalanche danger is unavailable right now' });
    }
  });
}
