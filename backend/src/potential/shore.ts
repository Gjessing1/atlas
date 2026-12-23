import type { TideEvent } from '@atlas/conditions';
import { nextShoreTides, type ShoreTides } from '@atlas/potential';
import type { FastifyInstance } from 'fastify';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const LIVE_TIMEOUT_MS = 3_500;
const MAX_CACHED_PLACES = 200;

/** Where bundles older than the shore surface, which send no position, are asking about. */
const PILOT = { lat: 59.35048, lng: 10.4743 };

// Keep the UTC offsets supplied by Kartverket. Its prediction document also
// contains station metadata and can return an XML error with HTTP 200.
export function parseShoreTides(xml: string): ShoreTides | null {
  const station = /<location\b[^>]*\bname="([^"]+)"/.exec(xml)?.[1];
  const prediction =
    /<data\b(?=[^>]*\btype="prediction")(?=[^>]*\bunit="cm")[^>]*>([\s\S]*?)<\/data>/.exec(
      xml,
    )?.[1];
  if (!station || !prediction || !/<reflevelcode>CD<\/reflevelcode>/.test(xml)) return null;
  const events: TideEvent[] = [];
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

/** Predicted high and low water at a coastal position, from the day before to three days on. */
export function registerShoreConditions(
  app: FastifyInstance,
  opts: { fetchImpl: typeof fetch; now: () => number; userAgent: string },
) {
  const cache = new Map<string, { until: number; tides: Promise<ShoreTides | null> }>();

  async function read(lat: number, lng: number): Promise<ShoreTides | null> {
    const now = opts.now();
    const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
    const utc = (stamp: number) => new Date(stamp).toISOString().slice(0, 16);
    const url = new URL('https://vannstand.kartverket.no/tideapi.php');
    url.search = new URLSearchParams({
      lat: String(lat),
      lon: String(lng),
      // The turn before now is needed too: a tide is read between two of them.
      fromtime: utc(dayStart - DAY_MS),
      totime: utc(dayStart + 3 * DAY_MS),
      datatype: 'tab',
      refcode: 'cd',
      dst: '0',
      tzone: '0',
      tide_request: 'locationdata',
    }).toString();
    try {
      const response = await opts.fetchImpl(url, {
        signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
        headers: { 'user-agent': opts.userAgent },
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const tides = parseShoreTides(await response.text());
      if (!tides || nextShoreTides(tides, now).length < 2) {
        throw new Error('Missing high or low tide prediction');
      }
      return tides;
    } catch (err) {
      app.log.warn({ err }, 'tide prediction unavailable');
      return null;
    }
  }

  app.get<{ Querystring: { lat?: string; lng?: string } }>(
    '/api/potential/shore/conditions',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const pilot = request.query.lat === undefined && request.query.lng === undefined;
      const lat = pilot ? PILOT.lat : Number(request.query.lat || NaN);
      const lng = pilot ? PILOT.lng : Number(request.query.lng || NaN);
      if (!(Math.abs(lat) <= 85) || !(Math.abs(lng) <= 180)) {
        return reply.code(400).send({ error: 'invalid point' });
      }
      reply.header('cache-control', 'no-store');
      // The tide is the same along a kilometre of shore, so neighbours share one request.
      const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
      let entry = cache.get(key);
      if (!entry || entry.until <= opts.now()) {
        const tides = read(lat, lng);
        const fresh = { tides, until: opts.now() + 20 * MINUTE_MS };
        entry = fresh;
        cache.delete(key);
        cache.set(key, fresh);
        if (cache.size > MAX_CACHED_PLACES) cache.delete(cache.keys().next().value!);
        void tides.then((value) => {
          if (!value) fresh.until = opts.now() + MINUTE_MS;
        });
      }
      const tides = await entry.tides;
      return pilot ? { tides, walks: {} } : { tides };
    },
  );
}
