import {
  nextShoreTides,
  OSLOFJORD_SHORE_SPOTS,
  type ShoreConditions,
  type ShoreTideEvent,
  type ShoreTides,
} from '@atlas/potential';
import type { FastifyInstance } from 'fastify';
import { walkAccess } from './spots.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const LIVE_TIMEOUT_MS = 3_500;

// Keep the UTC offsets supplied by Kartverket. Its prediction document also
// contains station metadata and can return an XML error with HTTP 200.
export function parseShoreTides(xml: string): ShoreTides | null {
  const station = /<location\b[^>]*\bname="([^"]+)"/.exec(xml)?.[1];
  const prediction =
    /<data\b(?=[^>]*\btype="prediction")(?=[^>]*\bunit="cm")[^>]*>([\s\S]*?)<\/data>/.exec(
      xml,
    )?.[1];
  if (!station || !prediction || !/<reflevelcode>CD<\/reflevelcode>/.test(xml)) return null;
  const events: ShoreTideEvent[] = [];
  for (const [tag] of prediction.matchAll(/<waterlevel\b[^>]*\/>/g)) {
    const kind = /\sflag="(high|low)"/.exec(tag)?.[1];
    const at = Date.parse(/\stime="([^"]*(?:Z|[+-]\d\d:\d\d))"/.exec(tag)?.[1] ?? '');
    const height = /\svalue="(-?\d+(?:\.\d+)?)"/.exec(tag)?.[1];
    if ((kind === 'high' || kind === 'low') && Number.isFinite(at) && height !== undefined) {
      events.push({ kind, at, heightCm: Number(height) });
    }
  }
  return events.length > 0 ? { station, events: events.sort((a, b) => a.at - b.at) } : null;
}

export function registerShoreConditions(
  app: FastifyInstance,
  opts: { fetchImpl: typeof fetch; valhallaUrl?: string; now: () => number; userAgent: string },
) {
  let cached: { until: number; value: ShoreConditions } | null = null;
  let pending: Promise<ShoreConditions> | null = null;

  async function read(): Promise<ShoreConditions> {
    const now = opts.now();
    const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
    const utc = (stamp: number) => new Date(stamp).toISOString().slice(0, 16);
    // All pilot sites were checked against the same corrected Viker prediction
    // zone, using points just offshore on both sides of the fjord.
    const url = new URL('https://vannstand.kartverket.no/tideapi.php');
    url.search = new URLSearchParams({
      lat: '59.35048',
      lon: '10.4743',
      fromtime: utc(dayStart),
      totime: utc(dayStart + 3 * DAY_MS),
      datatype: 'tab',
      refcode: 'cd',
      dst: '0',
      tzone: '0',
      tide_request: 'locationdata',
    }).toString();
    const signal = AbortSignal.timeout(LIVE_TIMEOUT_MS);
    const tidesPromise = opts
      .fetchImpl(url, { signal, headers: { 'user-agent': opts.userAgent } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const tides = parseShoreTides(await response.text());
        if (!tides || nextShoreTides(tides, now).length < 2) {
          throw new Error('Missing high or low tide prediction');
        }
        return tides;
      })
      .catch((err) => {
        app.log.warn({ err }, 'Oslofjord tides unavailable');
        return null;
      });
    const walksPromise = opts.valhallaUrl
      ? walkAccess(
          OSLOFJORD_SHORE_SPOTS.map((spot) => spot.position),
          {
            valhallaUrl: opts.valhallaUrl,
            maxTargetSnapM: 15,
            fetchImpl: (input, init) => opts.fetchImpl(input, { ...init, signal }),
            log: app.log,
          },
        )
      : null;
    const [tides, access] = await Promise.all([tidesPromise, walksPromise]);
    const walks = Object.fromEntries(
      OSLOFJORD_SHORE_SPOTS.map((spot, index) => [spot.id, access?.[index] ?? null]),
    );
    return { tides, walks };
  }

  app.get('/api/potential/shore/conditions', async (_request, reply) => {
    reply.header('cache-control', 'no-store');
    if (cached && cached.until > opts.now()) return cached.value;
    pending ??= read()
      .then((value) => {
        cached = { value, until: opts.now() + (value.tides ? 20 : 1) * MINUTE_MS };
        return value;
      })
      .finally(() => {
        pending = null;
      });
    return pending;
  });
}
