import { tideMovement, type TideEvent } from '@atlas/conditions';
import type { ShoreTides } from '@atlas/potential';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;
const LIVE_TIMEOUT_MS = 3_500;
const MAX_CACHED_PLACES = 200;

// Keep the UTC offsets supplied by Kartverket. Its prediction document also
// contains station metadata and can return an XML error with HTTP 200.
export function parseTides(xml: string): ShoreTides | null {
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

/**
 * The predicted turns of the tide at a position, from the day before to three days on.
 *
 * `null` is an answer: Kartverket predicts no tide there (inland, the open sea, another country).
 * A rejection means nobody could be asked, which a caller must not present as "no tide here".
 */
export type TideReader = (lat: number, lng: number) => Promise<ShoreTides | null>;

export function createTideReader(opts: {
  fetchImpl: typeof fetch;
  now: () => number;
  userAgent: string;
  /** Called once per failed request, not once per caller waiting on it. */
  onError?: (err: unknown) => void;
}): TideReader {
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
    const response = await opts.fetchImpl(url, {
      signal: AbortSignal.timeout(LIVE_TIMEOUT_MS),
      headers: { 'user-agent': opts.userAgent },
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const xml = await response.text();
    if (/<nodata\b/.test(xml)) return null;
    const tides = parseTides(xml);
    const ahead = tides?.events.filter((event) => event.at >= now) ?? [];
    if (!tides || new Set(ahead.map((event) => event.kind)).size < 2) {
      throw new Error('Missing high or low tide prediction');
    }
    return tides;
  }

  return (lat, lng) => {
    // The tide is the same along a kilometre of shore, so neighbours share one request.
    const key = `${lat.toFixed(2)},${lng.toFixed(2)}`;
    const cached = cache.get(key);
    if (cached && cached.until > opts.now()) return cached.tides;
    const fresh = { tides: read(lat, lng), until: opts.now() + 20 * MINUTE_MS };
    cache.delete(key);
    cache.set(key, fresh);
    if (cache.size > MAX_CACHED_PLACES) cache.delete(cache.keys().next().value!);
    fresh.tides.catch((err: unknown) => {
      fresh.until = opts.now() + MINUTE_MS;
      opts.onError?.(err);
    });
    return fresh.tides;
  };
}

/** The server runs in UTC and the card is text, so Norwegian time is spelled out here. */
const OSLO_CLOCK = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Oslo',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
const OSLO_WEEKDAY = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Oslo',
  weekday: 'short',
});

/**
 * A tap on the nautical chart, answered with the tide: which way it is going and the next four
 * turns in the order they come. Heights are above chart datum, the zero the chart's own soundings
 * are measured from, so the two add up to the depth under the keel.
 */
export function tideCardRows(tides: ShoreTides, now: number): Record<string, string> {
  const rows: Record<string, string> = {};
  const ahead = tides.events.filter((event) => event.at >= now);
  const movement = tideMovement(tides.events, now);
  if (movement && ahead[0]) {
    rows['Tide'] =
      `${movement.rising ? 'Rising' : 'Falling'} until ${OSLO_CLOCK.format(ahead[0].at)}`;
  }
  const seen = new Set<TideEvent['kind']>();
  for (const event of ahead.slice(0, 4)) {
    const label = `${seen.has(event.kind) ? 'Then' : 'Next'} ${event.kind} water`;
    seen.add(event.kind);
    rows[label] =
      `${OSLO_WEEKDAY.format(event.at)} ${OSLO_CLOCK.format(event.at)} · ${Math.round(event.heightCm)} cm`;
  }
  rows['Heights'] = `Above chart datum, predicted from ${tides.station}`;
  return rows;
}
