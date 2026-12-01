import { normalizePlate, parseVehicleRegistry, type VehicleRegistryRecord } from '@atlas/routing';
import type { FastifyInstance } from 'fastify';
import type { StatusRegistry } from './status.js';
import {
  failureReason,
  LruMap,
  SingleFlight,
  UpstreamBusyError,
  UpstreamGate,
  UpstreamHttpError,
  retryAfterSeconds,
  sendBusy,
} from './upstream.js';

/**
 * Registration-number lookup against Statens vegvesen's vehicle register
 * (`kjøretøyopplysninger`, `/api/vehicle/lookup?plate=EV12345`), so Settings
 * can fill a vehicle's dimensions, fuel and toll class instead of the user
 * typing them.
 *
 * The API key is a backend env var and never reaches a client; without it the
 * route answers 503 and the Settings field says lookup is unavailable. Only
 * the parsed `VehicleRegistryRecord` crosses the wire — the register's
 * response also carries the VIN and the approval history, none of which Atlas
 * has any use for.
 *
 * The register's terms cap daily lookups per key, and one Settings form is not
 * a reason to spend many: answers are cached for a day by plate (a vehicle's
 * dimensions do not change overnight), identical lookups in flight share one
 * call, at most two run at once, and the whole backend stops at
 * `DAILY_LOOKUP_CAP` a day so a stuck client cannot burn the key.
 */

const API = 'https://akfell-datautlevering.atlas.vegvesen.no/enkeltoppslag/kjoretoydata';
const PROBE = 'vehicle-registry';
const TTL_MS = 24 * 60 * 60_000;
/** Far below the register's own quota; Atlas has a handful of users. */
const DAILY_LOOKUP_CAP = 500;

export interface VehicleApiOptions {
  apiKey?: string;
  fetchImpl?: typeof fetch;
  status?: StatusRegistry;
  now?: () => number;
}

type Answer = { vehicle: VehicleRegistryRecord } | { notFound: true };

export function registerVehicleApi(app: FastifyInstance, options: VehicleApiOptions = {}): void {
  const apiKey = options.apiKey ?? process.env.VEGVESEN_VEHICLE_API_KEY;
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  const status = options.status;
  if (apiKey) status?.register(PROBE, 'Vehicle register (Vegvesen)', 'Routing');

  const cache = new LruMap<string, { at: number; answer: Answer }>(1000);
  const flights = new SingleFlight<string, Answer>();
  const gate = new UpstreamGate({ maxConcurrent: 2, minGapMs: 250, now });
  let day = '';
  let used = 0;

  const lookup = async (plate: string): Promise<Answer> => {
    const res = await fetchImpl(`${API}?kjennemerke=${encodeURIComponent(plate)}`, {
      headers: { 'SVV-Authorization': `Apikey ${apiKey}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    // An unknown plate is 204 No Content, not 404 (measured 2026-11-29).
    if (res.status === 204 || res.status === 404) return { notFound: true };
    if (!res.ok) {
      throw new UpstreamHttpError(
        res.status,
        `vehicle register ${res.status}`,
        retryAfterSeconds(res.headers.get('retry-after')),
      );
    }
    const vehicle = parseVehicleRegistry(await res.json());
    return vehicle ? { vehicle } : { notFound: true };
  };

  app.get<{ Querystring: { plate?: string } }>('/api/vehicle/lookup', async (request, reply) => {
    reply.header('cache-control', 'no-store');
    if (!apiKey) return reply.code(503).send({ error: 'vehicle lookup is not configured' });
    const plate = normalizePlate(request.query.plate ?? '');
    if (!plate) return reply.code(400).send({ error: 'not a Norwegian registration number' });

    const cached = cache.get(plate);
    let answer: Answer;
    if (cached && now() - cached.at < TTL_MS) {
      answer = cached.answer;
    } else {
      const today = new Date(now()).toISOString().slice(0, 10);
      if (today !== day) {
        day = today;
        used = 0;
        status?.setQuota(PROBE, { used, limit: DAILY_LOOKUP_CAP, period: 'day' });
      }
      if (used >= DAILY_LOOKUP_CAP) {
        return reply.code(429).send({ error: 'daily vehicle lookup limit reached' });
      }
      try {
        answer = await flights.run(plate, () =>
          gate.run(async () => {
            used++;
            // Our own cap stands in for the register's undocumented one; the
            // row shows how much of it is gone and warns before it runs out.
            status?.setQuota(PROBE, { used, limit: DAILY_LOOKUP_CAP, period: 'day' });
            const started = now();
            const result = await lookup(plate);
            status?.record(PROBE, true, undefined, now() - started);
            return result;
          }),
        );
      } catch (error) {
        if (error instanceof UpstreamBusyError) {
          return sendBusy(reply, error, 'vehicle register is backing off');
        }
        status?.record(PROBE, false, failureReason(error));
        request.log.warn({ err: error }, 'vehicle register lookup failed');
        return reply.code(502).send({ error: 'vehicle register unavailable' });
      }
      cache.set(plate, { at: now(), answer });
    }
    if ('notFound' in answer) return reply.code(404).send({ error: 'no vehicle with that plate' });
    return reply.send(answer);
  });
}
