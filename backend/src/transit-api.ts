import {
  buildEnturDeparturesRequest,
  buildEnturNearbyRequest,
  buildEnturServiceRequest,
  buildEnturRequest,
  buildEnturVehiclesRequest,
  commuteEmptyReason,
  commuteRefreshAtMs,
  commuteSegmentQueries,
  commuteSegmentWidgetBoard,
  commuteCommitQuery,
  commuteConnectionBreak,
  commuteJourney,
  commuteSpliceTrip,
  commuteSubstituteQuery,
  commuteSubstituteTrip,
  commuteTransitQueries,
  commuteWidgetV2Board,
  commuteWidgetV2Queries,
  defaultCommuteDirection,
  findCommittedTrip,
  resolveCommuteV2Directions,
  departureWidgetRow,
  emptyDirectionNote,
  filterCommuteResult,
  isTransitLineId,
  isTransitStopId,
  commuteWidgetBoard,
  parseEnturDeparturesResponse,
  parseEnturNearbyResponse,
  parseEnturServiceResponse,
  parseEnturResponse,
  parseEnturGeocoderResponse,
  parseEnturStopLinesResponse,
  parseEnturVehiclesResponse,
  transitCoverage,
  transitCoversPoint,
  widgetCheckedLabel,
  widgetSourceLabel,
  widgetStatusLine,
  ENTUR_STOP_LINES_QUERY,
  TransitError,
  MINUTES_PER_DAY,
  RIDE_MODES,
  parseTransitPreferences,
  SEARCH_WINDOW_RETRY_MINUTES,
  WIDE_SEARCH_WINDOW_MINUTES,
} from '@atlas/transit';
import type {
  CommuteConnectionReplacement,
  CommuteEmptyReason,
  TransitCommuteDirection,
  TransitCommutePlace,
  TransitCommuteQuery,
  TransitCommuteTime,
  TransitDeparturesResult,
  TransitLineRef,
  TransitLocation,
  TransitMode,
  TransitPreferences,
  TransitQuery,
  TransitResult,
  TransitTrip,
  TransitWeekday,
  TransitWidgetBoard,
  TransitWidgetV2Commit,
  TransitWidgetV2Place,
  TransitWidgetV2Selector,
} from '@atlas/transit';
import type { LayerMeta, UpstreamQuota } from '@atlas/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { StatusRegistry } from './status.js';
import { RouteHints } from './transit-hints.js';
import {
  gatedFetch,
  retryAfterSeconds,
  sendBusy,
  UpstreamBusyError,
  UpstreamGate,
  UpstreamHttpError,
  upstreamReporter,
  type UpstreamGateOptions,
} from './upstream.js';

/**
 * POST /api/transit — public transport journey planning for Norway, proxied
 * from Entur's Journey Planner v3 (the national planner behind every Norwegian
 * operator's app, free under NLOD, **no API key**).
 *
 * Why proxy rather than call from the browser:
 *  - Entur's one requirement is an identifying `ET-Client-Name` header; callers
 *    who omit it are throttled hard. Setting it in exactly one place means a
 *    client can't forget it — the same argument as met.no's User-Agent.
 *  - The endpoint stays behind our own rate limiter and single origin.
 *  - Each Entur service has a gate sized to its published limits for an
 *    identified client (DATA-SOURCES.md → *Entur*): trip queries 500/min, other
 *    queries 1000/min. A 429, a 503 or a dead connection rests that service,
 *    honouring Entur's `Rate-Limit-Expiry-Time` ("do not retry before");
 *    meanwhile callers get 503 + `Retry-After` instead of another call. Any
 *    other error status is about the one question and rests nothing.
 *
 * The route answers in the *Atlas* trip model, not Entur's GraphQL shape, so
 * the wire mapping lives in `@atlas/transit` (tested against recorded
 * fixtures) rather than here. This module is a thin adapter, per the rule that
 * business logic never lives in the backend.
 *
 * An empty `trips` array is a 200, not an error: "nothing runs at 01:00" is a
 * real answer and the UI distinguishes it from a failure.
 */

const ENTUR_URL = 'https://api.entur.io/journey-planner/v3/graphql';
const ENTUR_GEOCODER_URL = 'https://api.entur.io/geocoder/v1/autocomplete';
const ENTUR_VEHICLES_URL = 'https://api.entur.io/realtime/v2/vehicles/graphql';
const TRANSIT_PROBE = 'entur';
const VEHICLES_PROBE = 'entur-vehicles';
/** Entur asks consumers to identify themselves; this is that identity. */
const CLIENT_NAME = 'atlas-journeyplanner';
const UPSTREAM_TIMEOUT_MS = 10_000;
/**
 * Rows per per-leg board. Five is what the spec draws and what fits a phone
 * without scrolling past the journeys above it; each costs one cheap `trip`
 * call, so the whole dashboard is two via-journeys (~3 s, the expensive half)
 * plus four hops (~0.4 s) in parallel.
 */
const COMMUTE_SEGMENT_ROWS = 5;

export interface TransitApiOptions {
  /** Entur Journey Planner GraphQL endpoint (ENTUR_URL to override). */
  enturUrl?: string;
  /** Entur autocomplete endpoint (ENTUR_GEOCODER_URL to override). */
  geocoderUrl?: string;
  /** Entur realtime vehicle GraphQL endpoint. */
  vehicleUrl?: string;
  /** Value for the mandatory ET-Client-Name header (ENTUR_CLIENT_NAME to override). */
  clientName?: string;
  /** Test seam: upstream HTTP. */
  fetchImpl?: typeof fetch;
  /** Health registry: Entur is one probed source. */
  status?: StatusRegistry;
  /** Test seam: pacing and rest for the Entur gates. */
  upstream?: UpstreamGateOptions;
}

/**
 * When Entur says to come back: `Retry-After` if sent, else its quota header
 * `Rate-Limit-Expiry-Time` (an instant — epoch seconds or ms, or an HTTP-date —
 * or, small enough, seconds from now). Capped at an hour so a misread header
 * cannot shut transit off for the day.
 */
/** Entur's per-minute quota from its response headers, or null when it sent none. */
export function enturQuota(headers: Headers): UpstreamQuota | null {
  const allowed = Number(headers.get('rate-limit-allowed'));
  const available = Number(headers.get('rate-limit-available'));
  if (!headers.has('rate-limit-allowed') || !Number.isFinite(allowed) || allowed <= 0) return null;
  if (!headers.has('rate-limit-available') || !Number.isFinite(available)) return null;
  return { used: Math.max(0, allowed - available), limit: allowed, period: 'minute' };
}

export function enturRetryAfterS(headers: Headers, now = Date.now()): number | undefined {
  const retry = retryAfterSeconds(headers.get('retry-after'), now);
  if (retry) return retry;
  const expiry = headers.get('rate-limit-expiry-time')?.trim();
  if (!expiry) return undefined;
  const n = Number(expiry);
  const seconds = Number.isFinite(n)
    ? n < 1e9
      ? n
      : ((n > 1e12 ? n : n * 1000) - now) / 1000
    : (Date.parse(expiry) - now) / 1000;
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(Math.ceil(seconds), 3600) : undefined;
}

/** Standing, optional map layer; every request is bounded to the visible map. */
export function transitVehicleLayerMeta(): LayerMeta {
  return {
    id: 'transit-vehicles',
    rev: 1,
    title: 'Live public transport',
    description: 'Current positions, delays and occupancy from participating Norwegian feeds.',
    group: 'Travel',
    attribution: 'Data made available by Entur (NLOD)',
    metadataUrl: 'https://developer.entur.org/pages-real-time-vehicle/',
    minzoom: 8,
    maxzoom: 18,
    defaultOpacity: 1,
    identify: false,
    coverageNote:
      'Norway only; an internet connection is required. Operators without live positions are absent.',
    vector: true,
  };
}

function vehicleBounds(
  value: unknown,
): { west: number; south: number; east: number; north: number } | null {
  if (typeof value !== 'string') return null;
  const values = value.split(',').map(Number);
  if (values.length !== 4 || values.some((part) => !Number.isFinite(part))) return null;
  const [west, south, east, north] = values as [number, number, number, number];
  if (
    west < -180 ||
    east > 180 ||
    south < -90 ||
    north > 90 ||
    west >= east ||
    south >= north ||
    (east - west) * (north - south) > 100
  ) {
    return null;
  }
  return { west, south, east, north };
}

function parsePoint(value: unknown): TransitLocation | null {
  if (!value || typeof value !== 'object') return null;
  const { lat, lng, stopId } = value as { lat?: unknown; lng?: unknown; stopId?: unknown };
  if (typeof lat !== 'number' || typeof lng !== 'number') return null;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180) return null;
  return {
    lat,
    lng,
    ...(isTransitStopId(stopId) ? { stopId } : {}),
  };
}

/** Narrow an untrusted body to a TransitQuery, or explain what's wrong with it. */
function parseQuery(body: unknown): { query: TransitQuery } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'expected a JSON object' };
  const raw = body as Record<string, unknown>;
  const from = parsePoint(raw.from);
  const to = parsePoint(raw.to);
  if (!from || !to) return { error: 'from and to must be {lat, lng} coordinates' };
  const via = Array.isArray(raw.via) ? raw.via.map(parsePoint) : [];
  if (via.some((point) => point === null) || via.length > 8) {
    return { error: 'via must contain at most 8 valid coordinates' };
  }
  const validVia = via as TransitLocation[];
  if (!transitCoverage(from, to) || validVia.some((point) => !transitCoversPoint(point))) {
    // The defined non-Norway behaviour: say so plainly instead of forwarding a
    // query the national planner cannot answer.
    return { error: 'public transport is available for journeys within Norway only' };
  }
  const query: TransitQuery = { from, to };
  if (validVia.length > 0) query.via = validVia;
  if (typeof raw.dateTimeMs === 'number' && Number.isFinite(raw.dateTimeMs)) {
    query.dateTimeMs = raw.dateTimeMs;
  }
  if (raw.arriveBy === true) query.arriveBy = true;
  if (typeof raw.limit === 'number' && Number.isFinite(raw.limit)) query.limit = raw.limit;
  if (typeof raw.walkSpeedMps === 'number' && raw.walkSpeedMps > 0 && raw.walkSpeedMps <= 5) {
    query.walkSpeedMps = raw.walkSpeedMps;
  }
  if (raw.preferences !== undefined) {
    const preferences = parseTransitPreferences(raw.preferences);
    if (!preferences)
      return { error: 'preferences must be a valid public transport preference object' };
    query.preferences = preferences as TransitPreferences;
  }
  // An explicit window means the caller is doing its own paging and does not
  // want the empty-answer retry below second-guessing it. Capped at a day —
  // beyond that the planner is being asked to do unbounded work.
  if (
    typeof raw.searchWindowMinutes === 'number' &&
    raw.searchWindowMinutes > 0 &&
    raw.searchWindowMinutes <= WIDE_SEARCH_WINDOW_MINUTES
  ) {
    query.searchWindowMinutes = Math.trunc(raw.searchWindowMinutes);
  }
  // Unknown mode names are dropped rather than rejected: a newer client asking
  // for a mode this build hasn't heard of should get a journey, not a 400.
  // `coach` is accepted although it is not a chip — it is a real wire mode, and
  // an older client that still sends it explicitly must keep working.
  if (Array.isArray(raw.modes)) {
    const allowed = [...RIDE_MODES, 'coach' as TransitMode];
    const modes = raw.modes.filter((mode): mode is TransitMode =>
      allowed.includes(mode as TransitMode),
    );
    if (modes.length > 0) query.modes = modes;
  }
  // An opaque cursor from a previous answer. Length-capped rather than parsed:
  // it is Entur's own token, and the only thing this proxy must guarantee is
  // that an absurd string never reaches them on our client name.
  if (typeof raw.pageCursor === 'string' && raw.pageCursor.length > 0) {
    if (raw.pageCursor.length > 512) return { error: 'pageCursor is not a cursor we issued' };
    query.pageCursor = raw.pageCursor;
  }
  return { query };
}

function parseCommutePlace(value: unknown): TransitCommutePlace | null {
  const point = parsePoint(value);
  if (!point || !value || typeof value !== 'object') return null;
  const name = (value as { name?: unknown }).name;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) return null;
  return { ...point, name: name.trim() };
}

const text = (value: unknown, maxLength: number): string | undefined =>
  typeof value === 'string' && value.trim() && value.trim().length <= maxLength
    ? value.trim()
    : undefined;

/**
 * A picked line. The id is the only field that reaches Entur; the rest is what
 * the client will render, kept so a board can label a chip without re-asking
 * the stop. Anything without a valid id is dropped rather than rejected — a
 * newer client sending a shape this build does not know should still get a
 * board, and a line that cannot be filtered on is not a filter.
 */
function parseLineRef(value: unknown): TransitLineRef | null {
  if (!value || typeof value !== 'object') return null;
  const raw = value as Record<string, unknown>;
  if (!isTransitLineId(raw.id)) return null;
  const mode = RIDE_MODES.includes(raw.mode as TransitMode) ? (raw.mode as TransitMode) : 'unknown';
  return {
    id: raw.id,
    publicCode: text(raw.publicCode, 24) ?? raw.id,
    mode,
    ...(text(raw.name, 120) ? { name: text(raw.name, 120)! } : {}),
    ...(text(raw.operator, 60) ? { operator: text(raw.operator, 60)! } : {}),
    ...(text(raw.towards, 60) ? { towards: text(raw.towards, 60)! } : {}),
  };
}

function parseLineRefs(value: unknown, maxItems: number): TransitLineRef[] {
  if (!Array.isArray(value)) return [];
  return value
    .flatMap((item) => {
      const line = parseLineRef(item);
      return line ? [line] : [];
    })
    .slice(0, maxItems);
}

function parseCommuteTime(value: unknown): TransitCommuteTime {
  const raw = (value ?? {}) as Record<string, unknown>;
  const minutes = raw.minutesOfDay;
  const valid =
    typeof minutes === 'number' &&
    Number.isFinite(minutes) &&
    minutes >= 0 &&
    minutes < MINUTES_PER_DAY;
  return {
    minutesOfDay: valid ? Math.trunc(minutes) : null,
    arriveBy: raw.arriveBy === true,
  };
}

function parseWeekdays(value: unknown): TransitWeekday[] {
  if (!Array.isArray(value)) return [];
  const days = value.filter(
    (day): day is TransitWeekday =>
      typeof day === 'number' && Number.isInteger(day) && day >= 1 && day <= 7,
  );
  return [...new Set(days)].sort((a, b) => a - b);
}

function parseCommuteQuery(body: unknown): { query: TransitCommuteQuery } | { error: string } {
  if (!body || typeof body !== 'object') return { error: 'expected a JSON object' };
  const raw = body as Record<string, unknown>;
  const from = parseCommutePlace(raw.from);
  const to = parseCommutePlace(raw.to);
  const via = Array.isArray(raw.via) ? raw.via.map(parseCommutePlace) : [];
  if (!from || !to || via.some((place) => place === null) || via.length > 8) {
    return { error: 'commute places must be named, valid coordinates' };
  }
  const allPlaces = [from, ...(via as TransitCommutePlace[]), to];
  if (allPlaces.some((place) => !transitCoversPoint(place))) {
    return { error: 'public transport is available for journeys within Norway only' };
  }
  const rawFilter = (raw.filter ?? {}) as Record<string, unknown>;
  // No mode ban by default: the previous board hard-coded bus+rail, which
  // silently deleted every journey finishing on the T-bane.
  const modes = Array.isArray(rawFilter.modes)
    ? rawFilter.modes.filter((mode): mode is TransitMode =>
        RIDE_MODES.includes(mode as TransitMode),
      )
    : [];
  return {
    query: {
      from,
      via: via as TransitCommutePlace[],
      to,
      filter: {
        select: parseLineRefs(rawFilter.select, 20),
        exclude: parseLineRefs(rawFilter.exclude, 20),
        modes,
      },
      outboundTime: parseCommuteTime(raw.outboundTime),
      inboundTime: parseCommuteTime(raw.inboundTime),
      days: parseWeekdays(raw.days),
      ...(typeof raw.limit === 'number' && Number.isFinite(raw.limit)
        ? { limit: Math.min(Math.max(Math.trunc(raw.limit), 1), 10) }
        : {}),
    },
  };
}

// ------------------------------------------------- the v2 widget's request ---
//
// docs/TRANSIT.md §W1–§W7. Everything a v2 instance sends beyond the saved commute is
// parsed here, defensively and in one place: it arrives from a
// `SharedPreferences` blob written by an APK that may be older than this
// backend, so an unrecognised value must degrade to the default rather than
// 400 a home screen into permanent "Couldn't refresh".

/** The selector's setting. Anything else uses the automatic compatibility default. */
function parseV2Selector(raw: unknown): TransitWidgetV2Selector {
  return raw === 'outbound' || raw === 'interchange' || raw === 'inbound' ? raw : 'auto';
}

/**
 * The cached coarse fix, which may choose AUTO's *presentation* and nothing
 * else. Absent is the normal case — the widget never asks for a fix of its own,
 * and the app writes one only when it happens to be in the foreground.
 */
function parseV2Place(raw: unknown): TransitWidgetV2Place | null {
  return raw === 'home' || raw === 'interchange' || raw === 'away' || raw === 'unknown'
    ? raw
    : null;
}

/**
 * The journey the user tapped — TRANSIT.md §W2 tier 1.
 *
 * Rejected rather than repaired when any part is missing: a half-read
 * commitment would be a commitment to *something*, and an invented one is the
 * single failure mode §W3 calls out as having no visible cause.
 */
function parseV2Commit(raw: unknown): TransitWidgetV2Commit | null {
  if (!raw || typeof raw !== 'object') return null;
  const entry = raw as Record<string, unknown>;
  const direction = entry.direction;
  const departureMs = entry.departureMs;
  const line = entry.line;
  if (direction !== 'outbound' && direction !== 'inbound') return null;
  if (typeof departureMs !== 'number' || !Number.isFinite(departureMs)) return null;
  if (typeof line !== 'string' || !line) return null;
  return {
    direction,
    departureMs,
    line: line.slice(0, 20),
    ...(typeof entry.committedAtMs === 'number' && Number.isFinite(entry.committedAtMs)
      ? { committedAtMs: entry.committedAtMs }
      : {}),
    // Where the committed journey starts (TRANSIT.md §13). Absent — and anything not
    // this exact word — means the commute's own end, which is what every
    // commitment made before the board could start at the interchange was.
    ...(entry.origin === 'interchange' ? { origin: 'interchange' as const } : {}),
  };
}

/**
 * A one-stop widget board, in the same shape as the commute one so the widget
 * renders both with one code path. The refresh follows the next departure just
 * as the commute board does — the point of this kind is that it costs one
 * upstream call, not that it is checked less carefully.
 */
function stopWidgetBoard({
  departures,
  label,
  nowMs,
  maxRows,
}: {
  departures: TransitDeparturesResult;
  label: string;
  nowMs: number;
  maxRows: number;
}): TransitWidgetBoard {
  const rows = departures.departures.slice(0, maxRows).map((d) => departureWidgetRow(d));
  const name = departures.stop?.name || label || 'Stop';
  const note = rows.length === 0 ? emptyDirectionNote('upstream') : null;
  const source = widgetSourceLabel(rows.length > 0, note);
  return {
    route: name,
    directions: [{ key: 'outbound', label: name, rows, note }],
    checkedMs: nowMs,
    source,
    checked: widgetCheckedLabel(nowMs),
    status: widgetStatusLine(source, nowMs),
    // No saved commute window here, so an empty board is simply asked again
    // later; the shared helper's floor and ceiling still apply.
    nextRefreshMs: commuteRefreshAtMs(
      {
        from: { name, lat: 0, lng: 0 },
        via: [],
        to: { name, lat: 0, lng: 0 },
        filter: { select: [], exclude: [], modes: [] },
        outboundTime: { minutesOfDay: null, arriveBy: false },
        inboundTime: { minutesOfDay: null, arriveBy: false },
        days: [],
      },
      rows,
      nowMs,
    ),
  };
}

export function registerTransitApi(app: FastifyInstance, opts: TransitApiOptions = {}): void {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const status = opts.status;
  status?.register(TRANSIT_PROBE, 'Entur (public transport)', 'Public transport');
  status?.register(VEHICLES_PROBE, 'Entur live vehicles', 'Public transport');
  const enturUrl = opts.enturUrl ?? process.env.ENTUR_URL ?? ENTUR_URL;
  const geocoderUrl = opts.geocoderUrl ?? process.env.ENTUR_GEOCODER_URL ?? ENTUR_GEOCODER_URL;
  const vehicleUrl = opts.vehicleUrl ?? process.env.ENTUR_VEHICLES_URL ?? ENTUR_VEHICLES_URL;
  const clientName = opts.clientName ?? process.env.ENTUR_CLIENT_NAME ?? CLIENT_NAME;

  // Trip queries: ≤ 8 starts a second is ≤ 500 a minute sustained, Entur's
  // quota for them. A commute board is two to eight calls at once.
  const plannerGate = new UpstreamGate({
    maxConcurrent: 6,
    minGapMs: 120,
    baseBackoffMs: 10_000,
    maxBackoffMs: 10 * 60_000,
    ...opts.upstream,
  });
  // Autocomplete and vehicles fall under "other requests", 1000 a minute.
  const geocoderGate = new UpstreamGate({
    maxConcurrent: 4,
    minGapMs: 60,
    baseBackoffMs: 10_000,
    maxBackoffMs: 10 * 60_000,
    ...opts.upstream,
  });
  const vehiclesGate = new UpstreamGate({
    maxConcurrent: 2,
    minGapMs: 60,
    baseBackoffMs: 10_000,
    maxBackoffMs: 10 * 60_000,
    ...opts.upstream,
  });
  // A 500/502/504 on a trip query is usually that query (a wide search window
  // timing out); resting the planner on it would take down the other hops of
  // the same commute board, so only 429/503/no connection rest (`gatedFetch`).
  const gated = (gate: UpstreamGate) => gatedFetch(fetchImpl, gate, enturRetryAfterS);
  /**
   * Entur reports its own count on every answer (`Rate-Limit-Allowed` /
   * `Rate-Limit-Available`, per minute): shown on the row as used / allowed.
   * Only the planner's and the vehicles' — autocomplete is in another bucket,
   * and two buckets writing one row would flicker between them.
   */
  const metered =
    (gate: UpstreamGate, probe: string) =>
    async (input: string | URL, init?: RequestInit): Promise<Response> => {
      const res = await gated(gate)(input, init);
      const quota = enturQuota(res.headers);
      if (quota) status?.setQuota(probe, quota);
      return res;
    };
  const planner = metered(plannerGate, TRANSIT_PROBE);
  const geocoder = gated(geocoderGate);
  const vehicles = metered(vehiclesGate, VEHICLES_PROBE);
  const hints = new RouteHints(async (body, signal) => {
    const response = await planner(enturUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'ET-Client-Name': clientName,
      },
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return response.json();
  });
  const reportPlanner = upstreamReporter(status, TRANSIT_PROBE, plannerGate);
  const reportGeocoder = upstreamReporter(status, TRANSIT_PROBE, geocoderGate);
  const reportVehicles = upstreamReporter(status, VEHICLES_PROBE, vehiclesGate);
  /** A failure line that says when the planner will be asked again. */
  const plannerFailure = (message: string) => {
    const rest = plannerGate.retryAfterS();
    return rest ? `${message}; backing off ${rest} s` : message;
  };

  app.get('/api/overlay/transit-vehicles/features', async (request, reply) => {
    const raw = request.query as { bbox?: unknown };
    const bounds = vehicleBounds(raw.bbox);
    if (!bounds) {
      return reply.code(400).send({ error: 'bbox must be west,south,east,north within 100 deg²' });
    }
    try {
      const response = await vehicles(vehicleUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'ET-Client-Name': clientName,
        },
        body: JSON.stringify(buildEnturVehiclesRequest(bounds)),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!response.ok) {
        status?.record(VEHICLES_PROBE, false, `HTTP ${response.status}`);
        return reply.code(502).send({ error: 'live vehicle positions unavailable' });
      }
      const body: unknown = await response.json();
      if (
        body !== null &&
        typeof body === 'object' &&
        Array.isArray((body as { errors?: unknown }).errors) &&
        (body as { errors: unknown[] }).errors.length > 0
      ) {
        status?.record(VEHICLES_PROBE, false, 'GraphQL error');
        return reply.code(502).send({ error: 'live vehicle positions unavailable' });
      }
      const features = parseEnturVehiclesResponse(body);
      status?.record(VEHICLES_PROBE, true);
      status?.setDetail(VEHICLES_PROBE, `${features.features.length} vehicles in last viewport`);
      return reply
        .header('cache-control', 'public, max-age=10, stale-while-revalidate=20')
        .send(features);
    } catch (error) {
      if (error instanceof UpstreamBusyError) {
        return sendBusy(reply, error, 'live vehicle positions are backing off');
      }
      request.log.error({ err: error }, 'Entur live vehicles unreachable');
      reportVehicles(false, error);
      status?.setDetail(VEHICLES_PROBE, null);
      return reply.code(502).send({ error: 'live vehicle positions unavailable' });
    }
  });

  app.get('/api/transit/stops', async (request, reply) => {
    const raw = request.query as {
      q?: unknown;
      limit?: unknown;
      lat?: unknown;
      lon?: unknown;
    };
    if (typeof raw.q !== 'string' || raw.q.trim().length < 2 || raw.q.trim().length > 100) {
      return reply.code(400).send({ error: 'q must be between 2 and 100 characters' });
    }
    const requestedLimit =
      typeof raw.limit === 'string' && /^\d+$/.test(raw.limit) ? Number(raw.limit) : 6;
    const limit = Math.min(Math.max(requestedLimit, 1), 10);
    const lat = typeof raw.lat === 'string' ? Number(raw.lat) : NaN;
    const lon = typeof raw.lon === 'string' ? Number(raw.lon) : NaN;
    const hasBias =
      Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;

    const url = new URL(geocoderUrl);
    url.searchParams.set('text', raw.q.trim());
    url.searchParams.set('lang', 'en');
    url.searchParams.set('size', String(limit));
    url.searchParams.set('layers', 'venue');
    url.searchParams.set('boundary.country', 'NOR');
    url.searchParams.set('multiModal', 'parent');
    if (hasBias) {
      url.searchParams.set('focus.point.lat', String(lat));
      url.searchParams.set('focus.point.lon', String(lon));
    }

    try {
      const response = await geocoder(url, {
        headers: {
          Accept: 'application/json',
          'ET-Client-Name': clientName,
        },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!response.ok) {
        request.log.error({ status: response.status }, 'entur geocoder error');
        status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${response.status}`));
        return reply.code(502).send({ error: 'public transport stop search unavailable' });
      }
      const results = parseEnturGeocoderResponse(await response.json());
      status?.record(TRANSIT_PROBE, true);
      // NSR stop identities are stable; a short browser cache keeps
      // autocomplete responsive without making a changed name linger all day.
      reply.header('cache-control', 'private, max-age=300');
      return { results };
    } catch (err) {
      if (err instanceof UpstreamBusyError) {
        return sendBusy(reply, err, 'stop search is backing off');
      }
      request.log.error({ err }, 'entur geocoder unreachable');
      reportGeocoder(false, err);
      return reply.code(502).send({ error: 'public transport stop search unavailable' });
    }
  });

  /** One planner question whose upstream trouble is reported the same way each time. */
  const askPlanner = async <T>(
    request: FastifyRequest,
    reply: FastifyReply,
    body: object,
    parse: (json: unknown) => T | Promise<T>,
    failed: string,
  ): Promise<T | FastifyReply> => {
    try {
      const response = await planner(enturUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'ET-Client-Name': clientName,
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!response.ok) {
        request.log.error({ status: response.status }, failed);
        status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${response.status}`));
        return reply.code(502).send({ error: failed });
      }
      const result = await parse(await response.json());
      status?.record(TRANSIT_PROBE, true);
      // Live estimates: absorb a rapid reopen, never outlive a missed bus.
      reply.header('cache-control', 'private, max-age=15');
      return result;
    } catch (err) {
      if (err instanceof UpstreamBusyError) {
        return sendBusy(reply, err, 'public transport is backing off');
      }
      // Entur answered; it just no longer runs this departure.
      if (err instanceof TransitError && err.status === 404) {
        return reply.code(404).send({ error: err.message });
      }
      request.log.error({ err }, failed);
      reportPlanner(false, err);
      return reply.code(502).send({ error: failed });
    }
  };

  // The stops around a place, each with a few departures per line and direction.
  app.get('/api/transit/nearby', async (request, reply) => {
    const raw = request.query as Record<string, unknown>;
    const lat = typeof raw.lat === 'string' ? Number(raw.lat) : NaN;
    const lng = typeof raw.lon === 'string' ? Number(raw.lon) : NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return reply.code(400).send({ error: 'lat and lon must be valid coordinates' });
    }
    if (!transitCoversPoint({ lat, lng })) {
      return reply.code(400).send({ error: 'departure boards are available within Norway only' });
    }
    if (raw.stopId !== undefined && !isTransitStopId(raw.stopId)) {
      return reply.code(400).send({ error: 'stopId must be an NSR StopPlace id' });
    }
    if (raw.stops !== undefined && !/^\d{1,2}$/.test(String(raw.stops))) {
      return reply.code(400).send({ error: 'stops must be a small whole number' });
    }
    const query = {
      lat,
      lng,
      ...(typeof raw.stopId === 'string' ? { stopId: raw.stopId } : {}),
      ...(raw.stops === undefined ? {} : { stops: Number(raw.stops) }),
    };
    return askPlanner(
      request,
      reply,
      buildEnturNearbyRequest(query),
      (json) =>
        hints.add(parseEnturNearbyResponse(json, query), (err) =>
          request.log.warn({ err }, 'departure directions unavailable'),
        ),
      'departure board unavailable',
    );
  });

  // One run from the platform it is boarded at: its stops, times and route line.
  app.get('/api/transit/service', async (request, reply) => {
    const raw = request.query as Record<string, unknown>;
    if (typeof raw.id !== 'string' || !/^[A-Z]{3}:ServiceJourney:[^\s"\\]{1,120}$/.test(raw.id)) {
      return reply.code(400).send({ error: 'id must be a ServiceJourney id' });
    }
    if (raw.date !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(String(raw.date))) {
      return reply.code(400).send({ error: 'date must be YYYY-MM-DD' });
    }
    if (raw.quayId !== undefined && !/^NSR:Quay:\d+$/.test(String(raw.quayId))) {
      return reply.code(400).send({ error: 'quayId must be an NSR Quay id' });
    }
    if (raw.position !== undefined && !/^\d{1,3}$/.test(String(raw.position))) {
      return reply.code(400).send({ error: 'position must be a whole number' });
    }
    const query = {
      serviceJourneyId: raw.id,
      ...(raw.date === undefined ? {} : { serviceDate: String(raw.date) }),
      ...(raw.quayId === undefined ? {} : { quayId: String(raw.quayId) }),
      ...(raw.position === undefined ? {} : { stopPosition: Number(raw.position) }),
    };
    return askPlanner(
      request,
      reply,
      buildEnturServiceRequest(query),
      (json) => parseEnturServiceResponse(json, query),
      'route unavailable',
    );
  });

  // The single nearest stop. App bundles from before v0.304.0 still ask for it.
  app.get('/api/transit/departures', async (request, reply) => {
    const raw = request.query as {
      lat?: unknown;
      lon?: unknown;
      stopId?: unknown;
      startTimeMs?: unknown;
      limit?: unknown;
    };
    const lat = typeof raw.lat === 'string' ? Number(raw.lat) : NaN;
    const lng = typeof raw.lon === 'string' ? Number(raw.lon) : NaN;
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      Math.abs(lat) > 90 ||
      Math.abs(lng) > 180
    ) {
      return reply.code(400).send({ error: 'lat and lon must be valid coordinates' });
    }
    if (!transitCoversPoint({ lat, lng })) {
      return reply.code(400).send({ error: 'departure boards are available within Norway only' });
    }
    if (raw.stopId !== undefined && !isTransitStopId(raw.stopId)) {
      return reply.code(400).send({ error: 'stopId must be an NSR StopPlace id' });
    }
    const startTimeMs =
      typeof raw.startTimeMs === 'string' && raw.startTimeMs.trim()
        ? Number(raw.startTimeMs)
        : undefined;
    if (startTimeMs !== undefined && !Number.isFinite(startTimeMs)) {
      return reply.code(400).send({ error: 'startTimeMs must be an epoch timestamp' });
    }
    const requestedLimit =
      typeof raw.limit === 'string' && /^\d+$/.test(raw.limit) ? Number(raw.limit) : undefined;
    const query = {
      lat,
      lng,
      ...(typeof raw.stopId === 'string' ? { stopId: raw.stopId } : {}),
      ...(startTimeMs === undefined ? {} : { startTimeMs }),
      ...(requestedLimit === undefined ? {} : { limit: requestedLimit }),
    };

    try {
      const response = await planner(enturUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'ET-Client-Name': clientName,
        },
        body: JSON.stringify(buildEnturDeparturesRequest(query)),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!response.ok) {
        request.log.error({ status: response.status }, 'entur departure board error');
        status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${response.status}`));
        return reply.code(502).send({ error: 'departure board unavailable' });
      }
      const result = parseEnturDeparturesResponse(await response.json());
      status?.record(TRANSIT_PROBE, true);
      // These are live estimates. Absorb rapid reopen/refresh taps, but never
      // let a shared cache turn a missed bus into a believable departure.
      reply.header('cache-control', 'private, max-age=15');
      return result;
    } catch (err) {
      if (err instanceof UpstreamBusyError) {
        return sendBusy(reply, err, 'public transport is backing off');
      }
      request.log.error({ err }, 'entur departure board unreachable');
      reportPlanner(false, err);
      return reply.code(502).send({ error: 'departure board unavailable' });
    }
  });

  app.post('/api/transit', async (request, reply) => {
    const parsed = parseQuery(request.body);
    if ('error' in parsed) return reply.code(400).send({ error: parsed.error });

    const ask = (query: TransitQuery) =>
      planner(enturUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'ET-Client-Name': clientName,
        },
        body: JSON.stringify(buildEnturRequest(query)),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

    try {
      const res = await ask(parsed.query);
      if (!res.ok) {
        request.log.error({ status: res.status }, 'entur error');
        status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${res.status}`));
        return reply.code(502).send({ error: 'journey planner unavailable' });
      }
      let result = parseEnturResponse(await res.json());
      // Entur's default look-ahead is a dynamic few hours. On a sparse route
      // that reports "no service" when the next departure is simply tomorrow
      // morning — measured: Å i Lofoten → Svolvær at 23:30 returns nothing,
      // though a 04:24 bus exists. So an empty answer is widened before it is
      // believed. The retry is deliberately not the first attempt: a wide window
      // costs the planner real work, and on a busy corridor the default already
      // answers — which is also why it steps (see SEARCH_WINDOW_RETRY_MINUTES)
      // rather than opening a full day straight away, a query slow enough to
      // reach UPSTREAM_TIMEOUT_MS and turn "tomorrow morning" into a 502.
      // Not when paging: a cursor already carries the planner's own window, and
      // widening it would re-answer a different question than the one the
      // Later button asked.
      if (
        result.trips.length === 0 &&
        parsed.query.searchWindowMinutes === undefined &&
        parsed.query.pageCursor === undefined
      ) {
        for (const searchWindowMinutes of SEARCH_WINDOW_RETRY_MINUTES) {
          const retry = await ask({ ...parsed.query, searchWindowMinutes });
          if (!retry.ok) break;
          result = parseEnturResponse(await retry.json());
          if (result.trips.length > 0) break;
        }
      }
      status?.record(TRANSIT_PROBE, true);
      // Timetables move: a short cache absorbs a double-click without ever
      // showing a departure time that has quietly gone stale.
      reply.header('cache-control', 'private, max-age=30');
      return result;
    } catch (err) {
      if (err instanceof UpstreamBusyError) {
        return sendBusy(reply, err, 'public transport is backing off');
      }
      request.log.error({ err }, 'entur unreachable');
      reportPlanner(false, err);
      return reply.code(502).send({ error: 'journey planner unavailable' });
    }
  });

  /**
   * One direction of a saved commute, asked *as* the commute.
   *
   * The lines are in the question (`trip(filters:)`), so there is normally one
   * upstream call per direction where the previous board made up to three:
   * unfiltered, then 6 h, then a 24 h window measured at 7.5 s, discarding most
   * of each answer locally. The widening retry survives only for a commute with
   * no time of day — "leave now" on a sparse route genuinely can mean tomorrow
   * morning — and never when a time was asked about, because "nothing runs at
   * 07:10" is then the true answer rather than a window too narrow.
   */
  const askDirection = async (
    query: TransitQuery,
    filter: TransitCommuteQuery['filter'],
  ): Promise<
    | { ok: true; result: TransitResult; emptyReason: CommuteEmptyReason }
    | { ok: false; status: number }
  > => {
    const ask = (attempt: TransitQuery) =>
      planner(enturUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'ET-Client-Name': clientName,
        },
        body: JSON.stringify(buildEnturRequest(attempt)),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });

    let upstream: TransitResult;
    try {
      const first = await ask(query);
      if (!first.ok) return { ok: false, status: first.status };
      upstream = parseEnturResponse(await first.json());
      if (upstream.trips.length === 0 && query.dateTimeMs === undefined) {
        for (const searchWindowMinutes of SEARCH_WINDOW_RETRY_MINUTES) {
          const wider = await ask({ ...query, searchWindowMinutes });
          if (!wider.ok) return { ok: false, status: wider.status };
          upstream = parseEnturResponse(await wider.json());
          if (upstream.trips.length > 0) break;
        }
      }
    } catch (err) {
      // A 429/503 stays a failed direction, as before the gate: a dashboard
      // drops one dead hop rather than failing whole. A resting gate is
      // still thrown, so the route can say when to come back.
      if (err instanceof UpstreamHttpError) return { ok: false, status: err.status };
      throw err;
    }
    const result = filterCommuteResult(upstream, filter);
    const reason = commuteEmptyReason(result, filter, upstream.trips.length);
    return { ok: true, result, emptyReason: reason };
  };

  /**
   * The re-planned rest of a committed journey — TRANSIT.md §W4.
   *
   * **One extra upstream call, and only when the numbers say the change is
   * gone.** A normal refresh costs exactly what it costs today; this one lands
   * on the worst morning of the year, so every way it can fail — a dead
   * upstream, an empty answer, nothing splice-able — degrades to v0.182.0's
   * behaviour, which is the break stated and no replacement offered. The
   * announcement is the half that must never be wrong; the substitute is the
   * half worth doing without.
   */
  const commuteSubstitution = async (
    query: TransitCommuteQuery,
    direction: TransitCommuteDirection,
    trip: TransitTrip,
    nowMs: number,
  ): Promise<{ trip: TransitTrip; replaced: CommuteConnectionReplacement } | null> => {
    const journey = commuteJourney(trip, nowMs);
    const broken = commuteConnectionBreak(journey, nowMs);
    if (!broken) return null;
    const question = commuteSubstituteQuery(query, direction, journey, broken, nowMs);
    if (!question) return null;
    try {
      const answer = await askDirection(question, query.filter);
      if (!answer.ok) return null;
      // The same floor the question was asked from: a "substitute" leaving
      // before the traveller can be standing there is not one.
      const substitute = commuteSubstituteTrip(answer.result, question.dateTimeMs ?? nowMs, nowMs);
      if (!substitute) return null;
      const spliced = commuteSpliceTrip(trip, substitute, broken.index);
      return spliced ? { trip: spliced, replaced: { at: broken.at, index: broken.index } } : null;
    } catch (err) {
      app.log.warn({ err }, 'entur commute substitute unreachable');
      return null;
    }
  };

  /**
   * Drop leg geometry from a commute answer.
   *
   * Measured on the live Engelsrud ↔ Nationaltheatret board (2026-08-25): the
   * full dashboard response is 704 KB, of which **614 KB — 87% — is
   * `leg.points`**, the decoded polyline of every leg of every option. The
   * commute board has no map on either client (only the *planner's* trip is
   * drawn, by `useTransitLayers`), so every one of those bytes crosses a phone's
   * link on each refresh to be parsed and thrown away. Stripping them takes the
   * same board to 90 KB.
   *
   * Deliberately not done on `/api/transit`, where the geometry is the answer:
   * that endpoint's journeys *are* drawn.
   */
  const withoutGeometry = (result: TransitResult): TransitResult => ({
    ...result,
    trips: result.trips.map((trip) => ({
      ...trip,
      legs: trip.legs.map((leg) => ({ ...leg, points: [] })),
    })),
  });

  app.post('/api/transit/commute', async (request, reply) => {
    const parsed = parseCommuteQuery(request.body);
    if ('error' in parsed) return reply.code(400).send({ error: parsed.error });
    const nowMs = Date.now();
    const queries = commuteTransitQueries(parsed.query, nowMs);
    // The dashboard's per-leg boards are fanned out here, so clients never
    // need to construct the individual hop queries. Current clients ask for
    // them separately to draw door journeys as soon as those are ready; older
    // clients may still request a combined answer.
    const wantSegments = (request.body as { segments?: unknown } | null)?.segments === true;
    const segmentsOnly = (request.body as { segmentsOnly?: unknown } | null)?.segmentsOnly === true;
    const segmentQueries = wantSegments
      ? commuteSegmentQueries(parsed.query, COMMUTE_SEGMENT_ROWS)
      : segmentsOnly
        ? commuteSegmentQueries(parsed.query, COMMUTE_SEGMENT_ROWS)
        : [];
    // TRANSIT.md §7. The board carries the same commitment the home-screen widget
    // does, and needs the same one extra call for the same reason: a board
    // asked "from now" cannot contain a journey that has already left, which is
    // precisely the journey a traveller mid-commute is asking about. Costs
    // nothing on a board nobody has committed to.
    const commit = parseV2Commit((request.body as { commit?: unknown } | null)?.commit);

    try {
      if (segmentsOnly) {
        const answers = await Promise.all(
          segmentQueries.map((hop) => askDirection(hop.query, parsed.query.filter)),
        );
        reply.header('cache-control', 'private, max-age=30');
        return {
          segments: segmentQueries.flatMap((hop, index) => {
            const answer = answers[index];
            return answer?.ok
              ? [{ id: hop.segment.id, result: withoutGeometry(answer.result) }]
              : [];
          }),
        };
      }
      const [committed, outbound, inbound, ...segmentAnswers] = await Promise.all([
        commit
          ? askDirection(commuteCommitQuery(parsed.query, commit), parsed.query.filter)
          : Promise.resolve(null),
        askDirection(queries.outbound, parsed.query.filter),
        askDirection(queries.inbound, parsed.query.filter),
        ...segmentQueries.map((hop) => askDirection(hop.query, parsed.query.filter)),
      ]);
      // Checked one at a time so each stays narrowed: `!a.ok || !b.ok` tells
      // TypeScript nothing about `b` inside the branch.
      const unavailable = (statusCode: number) => {
        request.log.error({ status: statusCode }, 'entur commute error');
        status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${statusCode}`));
        return reply.code(502).send({ error: 'commute board unavailable' });
      };
      if (!outbound.ok) return unavailable(outbound.status);
      if (!inbound.ok) return unavailable(inbound.status);
      status?.record(TRANSIT_PROBE, true);
      // The committed journey, re-planned if its change has gone (TRANSIT.md §W4) —
      // the same two steps, in the same order, as the v2 widget below. A
      // commitment the upstream no longer offers, or one whose extra call
      // failed, comes back absent and the board releases it rather than
      // freezing on a plan nothing will run.
      const committedTrip =
        commit && committed?.ok ? findCommittedTrip(committed.result, commit, nowMs) : null;
      const substitution =
        commit && committedTrip
          ? await commuteSubstitution(parsed.query, commit.direction, committedTrip, nowMs)
          : null;
      const committedAnswer = substitution?.trip ?? committedTrip;
      reply.header('cache-control', 'private, max-age=30');
      return {
        outbound: withoutGeometry(outbound.result),
        inbound: withoutGeometry(inbound.result),
        ...(committedAnswer
          ? {
              committed: {
                trip: withoutGeometry({ trips: [committedAnswer], problems: [] }).trips[0]!,
                replaced: substitution?.replaced ?? null,
              },
            }
          : {}),
        // Which nothing it was, per direction, so a board can offer the way out
        // of its own filter instead of blaming the timetable.
        emptyReason: { outbound: outbound.emptyReason, inbound: inbound.emptyReason },
        // A hop that failed is dropped rather than failing the whole dashboard:
        // the journeys above it are the answer people came for, and one dead
        // per-leg board is worth strictly less than the board it sits under.
        ...(wantSegments
          ? {
              segments: segmentQueries.flatMap((hop, index) => {
                const answer = segmentAnswers[index];
                return answer?.ok
                  ? [{ id: hop.segment.id, result: withoutGeometry(answer.result) }]
                  : [];
              }),
            }
          : {}),
      };
    } catch (err) {
      if (err instanceof UpstreamBusyError) {
        return sendBusy(reply, err, 'public transport is backing off');
      }
      request.log.error({ err }, 'entur commute unreachable');
      reportPlanner(false, err);
      return reply.code(502).send({ error: 'commute board unavailable' });
    }
  });

  /**
   * GET /api/transit/stop-lines?stopId=NSR:StopPlace:3369 — every line calling
   * at one stop, so a commute's services are *ticked* rather than typed. A
   * `publicCode` is not a line: `lines(publicCode:"280")` matches three of them
   * nationally, and Engelsrud's "71" is Brakar's `BRA:Line:4_6071`.
   *
   * The one transit answer worth a real cache: a stop's line set changes with
   * the timetable, not the minute.
   */
  app.get('/api/transit/stop-lines', async (request, reply) => {
    const raw = request.query as { stopId?: unknown };
    if (!isTransitStopId(raw.stopId)) {
      return reply.code(400).send({ error: 'stopId must be an NSR StopPlace id' });
    }
    try {
      const response = await planner(enturUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'ET-Client-Name': clientName,
        },
        body: JSON.stringify({ query: ENTUR_STOP_LINES_QUERY, variables: { id: raw.stopId } }),
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      });
      if (!response.ok) {
        request.log.error({ status: response.status }, 'entur stop lines error');
        status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${response.status}`));
        return reply.code(502).send({ error: 'stop lines unavailable' });
      }
      const result = parseEnturStopLinesResponse(await response.json());
      status?.record(TRANSIT_PROBE, true);
      reply.header('cache-control', 'private, max-age=21600');
      return result;
    } catch (err) {
      if (err instanceof UpstreamBusyError) {
        return sendBusy(reply, err, 'public transport is backing off');
      }
      request.log.error({ err }, 'entur stop lines unreachable');
      reportPlanner(false, err);
      return reply.code(502).send({ error: 'stop lines unavailable' });
    }
  });

  /**
   * POST /api/transit/widget — the home-screen widget's rows, rendered here.
   *
   * The widget used to format its own with `SimpleDateFormat`, a second
   * implementation of `tripSummary` in Kotlin that dropped the delay, the
   * cancellation, the platform and every situation notice the trip model
   * already carried. Now the rows arrive ready to paint — which also means the
   * times are Norwegian wall-clock times computed by `@atlas/transit` rather
   * than by a container whose own clock is UTC.
   *
   * Two board kinds, one response shape, because the widget renders them
   * identically:
   *  - `commute` — the saved board. `direction` says which part of it: a
   *    direction (`outbound` / `inbound` / `both` / absent for whichever is
   *    next), one `trip` call each; or one *hop* of the corridor by its id
   *    (`outbound-0`), which is TRANSIT.md §5's individual departure board and costs one
   *    call whatever the commute's shape.
   *  - `stop` — "when is my next 280", which is one line-filtered
   *    `estimatedCalls` call instead of two to six `trip` calls.
   */
  app.post('/api/transit/widget', async (request, reply) => {
    const body = (request.body ?? {}) as Record<string, unknown>;
    const nowMs = Date.now();
    const maxRows =
      typeof body.maxRows === 'number' && Number.isFinite(body.maxRows)
        ? Math.min(Math.max(Math.trunc(body.maxRows), 1), 6)
        : 3;

    if (body.kind === 'stop') {
      const point = parsePoint(body.stop);
      if (!point) return reply.code(400).send({ error: 'stop must be {lat, lng, stopId?}' });
      if (!transitCoversPoint(point)) {
        return reply.code(400).send({ error: 'departure boards are available within Norway only' });
      }
      const lines = Array.isArray(body.lines)
        ? body.lines.filter((line): line is string => isTransitLineId(line)).slice(0, 20)
        : [];
      const label = typeof body.label === 'string' ? body.label.trim().slice(0, 100) : '';
      try {
        const response = await planner(enturUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Accept: 'application/json',
            'ET-Client-Name': clientName,
          },
          body: JSON.stringify(
            buildEnturDeparturesRequest({
              ...point,
              limit: maxRows,
              // A board filtered to one line has to look past the next hour:
              // four 280s from Engelsrud span nearly three.
              ...(lines.length > 0 ? { lines, timeRangeSeconds: 6 * 3600 } : {}),
            }),
          ),
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        });
        if (!response.ok) {
          request.log.error({ status: response.status }, 'entur widget stop error');
          status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${response.status}`));
          return reply.code(502).send({ error: 'departure board unavailable' });
        }
        const departures = parseEnturDeparturesResponse(await response.json());
        status?.record(TRANSIT_PROBE, true);
        reply.header('cache-control', 'private, max-age=15');
        return stopWidgetBoard({ departures, label, nowMs, maxRows });
      } catch (err) {
        if (err instanceof UpstreamBusyError) {
          return sendBusy(reply, err, 'public transport is backing off');
        }
        request.log.error({ err }, 'entur widget stop unreachable');
        reportPlanner(false, err);
        return reply.code(502).send({ error: 'departure board unavailable' });
      }
    }

    const parsed = parseCommuteQuery(body.commute);
    if ('error' in parsed) return reply.code(400).send({ error: parsed.error });

    // The **v2** board — docs/TRANSIT.md §W1–§W7, and a second widget rather than a new
    // version of the one below it. Its whole difference is that the *commute*
    // is the unit: the instance carries both directions behind a selector and
    // shows the part of the journey the traveller is in, which is why the
    // request carries a commitment and a selector where v1 carries only
    // "which board".
    if (body.variant === 'v2') {
      const selector = parseV2Selector(body.selector);
      const commit = parseV2Commit(body.commit);
      const resolution = resolveCommuteV2Directions({
        query: parsed.query,
        selector,
        pinnedAtMs: typeof body.pinnedAtMs === 'number' ? body.pinnedAtMs : 0,
        commit,
        place: parseV2Place(body.place),
        nowMs,
      });
      // Almost the v1 questions, with one v2 difference the package owns: the
      // direction you are committed to is asked *from now*, because a traveller
      // mid-journey needs "what leaves next", not the saved 07:00 departure
      // resolved to tomorrow.
      const queries = commuteWidgetV2Queries({
        query: parsed.query,
        directions: resolution.directions,
        interchange: resolution.reason === 'interchange',
        commit,
        nowMs,
        maxRows,
      });
      try {
        // The committed journey is asked for *separately*, around its own
        // departure: a board asked "from now" cannot contain a journey that has
        // already left, and that same call is what brings back the published
        // record the TRANSIT.md §W2 ladder's tier 2 rests on.
        const [committed, answers] = await Promise.all([
          commit
            ? askDirection(commuteCommitQuery(parsed.query, commit), parsed.query.filter)
            : Promise.resolve(null),
          Promise.all(
            queries.map(async ({ key, query, label }) => ({
              key,
              ...(label ? { label } : {}),
              answer: await askDirection(query, parsed.query.filter),
            })),
          ),
        ]);
        const failed = answers.find((entry) => !entry.answer.ok);
        if (failed && !failed.answer.ok) {
          request.log.error({ status: failed.answer.status }, 'entur widget v2 error');
          status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${failed.answer.status}`));
          return reply.code(502).send({ error: 'commute board unavailable' });
        }
        status?.record(TRANSIT_PROBE, true);
        reply.header('cache-control', 'private, max-age=15');
        // A commitment whose journey the upstream no longer offers comes back
        // null, and the board releases it rather than freezing on a plan
        // nothing will run. The failure of that one extra call is treated the
        // same way, deliberately: the timetable is still worth showing.
        const committedTrip =
          commit && committed?.ok ? findCommittedTrip(committed.result, commit, nowMs) : null;
        // TRANSIT.md §W4. The *journey the ladder runs on* is replaced rather than the
        // ladder being taught about substitutions: the original leg 2 goes on
        // publishing its own `actualStartMs`, so a phase derived from it would
        // read "riding" on a vehicle nobody boarded.
        const substitution =
          commit && committedTrip
            ? await commuteSubstitution(parsed.query, commit.direction, committedTrip, nowMs)
            : null;
        return commuteWidgetV2Board({
          query: parsed.query,
          results: answers.flatMap(({ key, label, answer }) =>
            answer.ok
              ? [
                  {
                    key,
                    result: answer.result,
                    emptyReason: answer.emptyReason,
                    ...(label ? { label } : {}),
                  },
                ]
              : [],
          ),
          resolution,
          selector,
          commit,
          committedTrip: substitution?.trip ?? committedTrip,
          replaced: substitution?.replaced ?? null,
          nowMs,
          maxRows,
        });
      } catch (err) {
        if (err instanceof UpstreamBusyError) {
          return sendBusy(reply, err, 'public transport is backing off');
        }
        request.log.error({ err }, 'entur widget v2 unreachable');
        reportPlanner(false, err);
        return reply.code(502).send({ error: 'commute board unavailable' });
      }
    }

    const requested = body.direction;

    // A widget pointed at one *hop* of the corridor rather than at a whole
    // journey — TRANSIT.md §5, for the reader who is already on the bus and
    // only wants to know when the train leaves Asker. `direction` carries the
    // hop id (`"outbound-0"`) because it is the same question the field always
    // answered: which board is this instance showing.
    //
    // A `find` that misses is not an error to report: a home screen keeps the
    // hop it was pointed at, and the commute under it can be re-saved with the
    // interchange gone. It falls through to the direction path, where a widget
    // that answers the whole journey — saying so in its own title — is worth
    // more at 07:40 than one that says "couldn't refresh".
    const hop = commuteSegmentQueries(parsed.query, maxRows).find(
      (entry) => entry.segment.id === requested,
    );
    if (hop) {
      try {
        const answer = await askDirection(hop.query, parsed.query.filter);
        if (!answer.ok) {
          request.log.error({ status: answer.status }, 'entur widget segment error');
          status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${answer.status}`));
          return reply.code(502).send({ error: 'departure board unavailable' });
        }
        status?.record(TRANSIT_PROBE, true);
        reply.header('cache-control', 'private, max-age=15');
        return commuteSegmentWidgetBoard({
          query: parsed.query,
          segment: hop.segment,
          result: answer.result,
          emptyReason: answer.emptyReason,
          nowMs,
          maxRows,
        });
      } catch (err) {
        if (err instanceof UpstreamBusyError) {
          return sendBusy(reply, err, 'public transport is backing off');
        }
        request.log.error({ err }, 'entur widget segment unreachable');
        reportPlanner(false, err);
        return reply.code(502).send({ error: 'departure board unavailable' });
      }
    }

    // "auto" is the honest default for a widget: before the outbound time it
    // shows the way out, after it the way home — which is what a glance at 16:30
    // is for. A widget configured for one direction costs one upstream call.
    const directions: TransitCommuteDirection[] =
      requested === 'outbound' || requested === 'inbound'
        ? [requested]
        : requested === 'both'
          ? ['outbound', 'inbound']
          : [defaultCommuteDirection(parsed.query, nowMs)];
    const queries = commuteTransitQueries({ ...parsed.query, limit: maxRows }, nowMs);

    try {
      const answers = await Promise.all(
        directions.map(async (key) => ({
          key,
          answer: await askDirection(queries[key], parsed.query.filter),
        })),
      );
      const failed = answers.find((entry) => !entry.answer.ok);
      if (failed && !failed.answer.ok) {
        request.log.error({ status: failed.answer.status }, 'entur widget commute error');
        status?.record(TRANSIT_PROBE, false, plannerFailure(`HTTP ${failed.answer.status}`));
        return reply.code(502).send({ error: 'commute board unavailable' });
      }
      status?.record(TRANSIT_PROBE, true);
      reply.header('cache-control', 'private, max-age=15');
      return commuteWidgetBoard({
        query: parsed.query,
        results: answers.flatMap(({ key, answer }) =>
          answer.ok ? [{ key, result: answer.result, emptyReason: answer.emptyReason }] : [],
        ),
        nowMs,
        maxRows,
      });
    } catch (err) {
      if (err instanceof UpstreamBusyError) {
        return sendBusy(reply, err, 'public transport is backing off');
      }
      request.log.error({ err }, 'entur widget commute unreachable');
      reportPlanner(false, err);
      return reply.code(502).send({ error: 'commute board unavailable' });
    }
  });
}
