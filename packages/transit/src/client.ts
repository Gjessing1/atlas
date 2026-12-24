import { tr } from '@atlas/core';
import { TransitError, parseEnturResponse } from './entur.js';
import type { LatLng, SearchResult } from '@atlas/core';
import { transitCoverage, transitCoversPoint } from './model.js';
import type { TransitWidgetV2Commit } from './widget-v2.js';
import type {
  TransitNearbyQuery,
  TransitNearbyResult,
  TransitServiceQuery,
  TransitServiceRoute,
} from './nearby.js';
import type {
  TransitCommuteQuery,
  TransitCommuteResult,
  TransitCommuteSegmentResult,
  TransitQuery,
  TransitResult,
  TransitStopLines,
} from './model.js';

export interface FetchTransitOptions {
  /** Origin of the Atlas backend; defaults to same-origin (browser). */
  baseUrl?: string;
  signal?: AbortSignal;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

export interface FetchTransitStopsOptions extends FetchTransitOptions {
  limit?: number;
  bias?: LatLng | null;
}

/**
 * Search Entur's National Stop Register through Atlas's identifying proxy.
 * Results carry `transitStopId`, which must stay attached to the selected route
 * waypoint so the subsequent journey query can use the exact StopPlace.
 */
export async function fetchTransitStops(
  text: string,
  opts: FetchTransitStopsOptions = {},
): Promise<SearchResult[]> {
  const params = new URLSearchParams({ q: text });
  if (opts.limit !== undefined) params.set('limit', String(opts.limit));
  if (opts.bias) {
    params.set('lat', String(opts.bias.lat));
    params.set('lon', String(opts.bias.lng));
  }
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(`${opts.baseUrl ?? ''}/api/transit/stops?${params}`, {
    signal: opts.signal,
  });
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      json !== null && typeof json === 'object' && 'error' in json
        ? String((json as { error: unknown }).error)
        : `stop search failed (HTTP ${res.status})`;
    throw new TransitError(message, res.status);
  }
  if (
    !json ||
    typeof json !== 'object' ||
    !Array.isArray((json as { results?: unknown }).results)
  ) {
    return [];
  }
  return (json as { results: SearchResult[] }).results;
}

/**
 * Ask the Atlas backend (`/api/transit`) to plan a public transport journey.
 * The backend owns the Entur endpoint, the `ET-Client-Name` header and the rate
 * limit; this side only knows the Atlas query and trip model.
 *
 * Throws `TransitError` when the planner is unreachable or refuses the query,
 * and passes AbortError through so callers can drop superseded requests. An
 * empty `trips` array is a *successful* answer meaning "nothing runs then".
 */
export async function fetchTransitTrips(
  query: TransitQuery,
  opts: FetchTransitOptions = {},
): Promise<TransitResult> {
  // Fail fast rather than spending a round trip to learn what the bounding box
  // already knows — and give the caller the reason, not an empty list that
  // looks like "no departures".
  if (!transitCoverage(query.from, query.to)) {
    throw new TransitError(tr('public transport is available for journeys within Norway only'));
  }
  if (query.via?.some((place) => !transitCoversPoint(place))) {
    throw new TransitError(tr('public transport is available for journeys within Norway only'));
  }
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(`${opts.baseUrl ?? ''}/api/transit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query),
    signal: opts.signal,
  });
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      json !== null && typeof json === 'object' && 'error' in json
        ? String((json as { error: unknown }).error)
        : `journey planning failed (HTTP ${res.status})`;
    throw new TransitError(message, res.status);
  }
  // The backend already speaks the Atlas model; parse defensively anyway so a
  // half-shaped payload becomes an empty result rather than a render crash.
  return json !== null && typeof json === 'object' && 'trips' in json
    ? (json as TransitResult)
    : parseEnturResponse(json);
}

async function getTransit<T>(path: string, opts: FetchTransitOptions, failed: string): Promise<T> {
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(`${opts.baseUrl ?? ''}${path}`, { signal: opts.signal });
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok || json === null) {
    const message =
      json !== null && typeof json === 'object' && 'error' in json
        ? String((json as { error: unknown }).error)
        : `${failed} (HTTP ${res.status})`;
    throw new TransitError(message, res.status);
  }
  return json as T;
}

/** The stops around a place and what leaves them, through the Atlas backend. */
export async function fetchTransitNearby(
  query: TransitNearbyQuery,
  opts: FetchTransitOptions = {},
): Promise<TransitNearbyResult> {
  if (!transitCoversPoint(query)) {
    throw new TransitError(tr('departure boards are available within Norway only'));
  }
  const params = new URLSearchParams({ lat: String(query.lat), lon: String(query.lng) });
  if (query.stopId) params.set('stopId', query.stopId);
  if (query.stops !== undefined) params.set('stops', String(query.stops));
  return getTransit(`/api/transit/nearby?${params}`, opts, 'departure board failed');
}

/** One run from its boarding platform to the end of the line. */
export async function fetchTransitService(
  query: TransitServiceQuery,
  opts: FetchTransitOptions = {},
): Promise<TransitServiceRoute> {
  const params = new URLSearchParams({ id: query.serviceJourneyId });
  if (query.serviceDate) params.set('date', query.serviceDate);
  if (query.quayId) params.set('quayId', query.quayId);
  if (query.stopPosition !== undefined) params.set('position', String(query.stopPosition));
  return getTransit(`/api/transit/service?${params}`, opts, 'route lookup failed');
}

/**
 * Every line calling at one stop, for the commute editor's line picker. A
 * stop's line set changes with the timetable rather than the minute, so this is
 * the one transit answer worth caching for hours.
 */
export async function fetchTransitStopLines(
  stopId: string,
  opts: FetchTransitOptions = {},
): Promise<TransitStopLines> {
  const params = new URLSearchParams({ stopId });
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(`${opts.baseUrl ?? ''}/api/transit/stop-lines?${params}`, {
    signal: opts.signal,
  });
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      json !== null && typeof json === 'object' && 'error' in json
        ? String((json as { error: unknown }).error)
        : `stop lines failed (HTTP ${res.status})`;
    throw new TransitError(message, res.status);
  }
  if (!json || typeof json !== 'object' || !Array.isArray((json as { lines?: unknown }).lines)) {
    return { stop: null, lines: [] };
  }
  return json as TransitStopLines;
}

export interface FetchTransitCommuteOptions extends FetchTransitOptions {
  /**
   * Also answer the corridor's per-leg boards (TRANSIT.md §5). Opt-in because the
   * widget wants only the two directions, and four extra `trip` calls for a
   * surface that will not draw them is upstream work spent on nothing.
   */
  segments?: boolean;
  /**
   * The journey the board is tracking, so the answer carries it even once it
   * has left (TRANSIT.md §7). Costs one upstream call, and only while something is
   * being tracked.
   */
  commit?: TransitWidgetV2Commit | null;
}

/** Fetch the saved commute's upcoming journeys in both directions. */
export async function fetchTransitCommute(
  query: TransitCommuteQuery,
  opts: FetchTransitCommuteOptions = {},
): Promise<TransitCommuteResult> {
  const places = [query.from, ...query.via, query.to];
  if (places.some((place) => !transitCoversPoint(place))) {
    throw new TransitError(tr('public transport is available for journeys within Norway only'));
  }
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(`${opts.baseUrl ?? ''}/api/transit/commute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      ...query,
      ...(opts.segments ? { segments: true } : {}),
      ...(opts.commit ? { commit: opts.commit } : {}),
    }),
    signal: opts.signal,
  });
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      json !== null && typeof json === 'object' && 'error' in json
        ? String((json as { error: unknown }).error)
        : `commute board failed (HTTP ${res.status})`;
    throw new TransitError(message, res.status);
  }
  if (!json || typeof json !== 'object' || !('outbound' in json) || !('inbound' in json)) {
    throw new TransitError('commute board returned an invalid response');
  }
  return json as TransitCommuteResult;
}

/** Fetch the interchange departure boards after the door-to-door answer is shown. */
export async function fetchTransitCommuteSegments(
  query: TransitCommuteQuery,
  opts: FetchTransitOptions = {},
): Promise<TransitCommuteSegmentResult[]> {
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(`${opts.baseUrl ?? ''}/api/transit/commute`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...query, segmentsOnly: true }),
    signal: opts.signal,
  });
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok || !json || typeof json !== 'object' || !('segments' in json)) {
    throw new TransitError('interchange board unavailable', res.status);
  }
  return (json as { segments: TransitCommuteSegmentResult[] }).segments;
}
