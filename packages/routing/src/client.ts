import type { ElevationProfileResponse, LatLng } from '@atlas/core';

import type { RouteCameras } from './cameras.js';
import type { RoutePath, RouteQuery, RouteResult } from './model.js';
import type { SpeedLimitOverride } from './nvdb.js';
import type { LaneOverride } from './nvdbLanes.js';
import type { RouteTollPassage } from './tolls.js';
import type { VehicleRegistryRecord } from './vehicleRegistry.js';
import type { ValhallaTransport } from './provider.js';
import type { RouteElevationTransport } from './planning.js';
import { buildValhallaRequest, parseValhallaResponse } from './valhalla.js';

/**
 * Ask the Atlas backend which distance ranges of a route NVDB overrides the
 * speed limit on. Pair with {@link applyNvdbSpeedLimits}. Returns `[]` — not an
 * error — when the backend ships no NVDB dataset or the route leaves Norway, so
 * enrichment simply keeps the tile limits. The Android app produces the same
 * overrides locally from its pack instead of calling this.
 */
export type NvdbLimitTransport = (
  points: LatLng[],
  signal?: AbortSignal,
) => Promise<SpeedLimitOverride[]>;

/** {@link NvdbLimitTransport} backed by the backend's `/api/route/nvdb-limits`. */
export function httpNvdbLimits(opts: FetchRouteOptions = {}): NvdbLimitTransport {
  return async (points, signal) => {
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(`${opts.baseUrl ?? ''}/api/route/nvdb-limits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points }),
      signal: signal ?? opts.signal,
    });
    if (!res.ok) throw new RoutingError(`nvdb limits failed (HTTP ${res.status})`);
    const json = (await res.json()) as { overrides?: SpeedLimitOverride[] };
    return json.overrides ?? [];
  };
}

/** Dedicated Norwegian turn-lane rows matched to a route's maneuver indexes. */
export type NvdbLaneTransport = (
  route: Pick<RoutePath, 'points' | 'instructions'>,
  signal?: AbortSignal,
) => Promise<LaneOverride[]>;

/** {@link NvdbLaneTransport} backed by `/api/route/nvdb-lanes`. */
export function httpNvdbLanes(opts: FetchRouteOptions = {}): NvdbLaneTransport {
  return async (route, signal) => {
    const doFetch = opts.fetchImpl ?? fetch;
    const instructions = (route.instructions ?? []).map((instruction) => ({
      sign: instruction.sign,
      interval: instruction.interval,
      ...(typeof instruction.exitAngleDeg === 'number'
        ? { exitAngleDeg: instruction.exitAngleDeg }
        : {}),
    }));
    const res = await doFetch(`${opts.baseUrl ?? ''}/api/route/nvdb-lanes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points: route.points, instructions }),
      signal: signal ?? opts.signal,
    });
    if (!res.ok) throw new RoutingError(`nvdb lanes failed (HTTP ${res.status})`);
    const json = (await res.json()) as { overrides?: LaneOverride[] };
    return json.overrides ?? [];
  };
}

/**
 * Ask the Atlas backend which ATK speed cameras (points and average-speed
 * sections) the route passes. Pair with `NavigationSession.setCameras`. Same
 * contract as {@link NvdbLimitTransport}: an empty result — no dataset on the
 * server, or a route outside Norway — is a normal answer, never an error.
 */
export type NvdbCameraTransport = (points: LatLng[], signal?: AbortSignal) => Promise<RouteCameras>;

/** {@link NvdbCameraTransport} backed by the backend's `/api/route/nvdb-cameras`. */
export function httpNvdbCameras(opts: FetchRouteOptions = {}): NvdbCameraTransport {
  return async (points, signal) => {
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(`${opts.baseUrl ?? ''}/api/route/nvdb-cameras`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points }),
      signal: signal ?? opts.signal,
    });
    if (!res.ok) throw new RoutingError(`nvdb cameras failed (HTTP ${res.status})`);
    const json = (await res.json()) as { cameras?: RouteCameras };
    return json.cameras ?? { points: [], sections: [] };
  };
}

/**
 * Ask which NVDB toll stations a route drives through. Same contract as the
 * camera transport: no dataset, or a route outside Norway, answers `[]`.
 */
export type RouteTollTransport = (
  points: LatLng[],
  signal?: AbortSignal,
) => Promise<RouteTollPassage[]>;

/** {@link RouteTollTransport} backed by the backend's `/api/route/tolls`. */
export function httpRouteTolls(opts: FetchRouteOptions = {}): RouteTollTransport {
  return async (points, signal) => {
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(`${opts.baseUrl ?? ''}/api/route/tolls`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points: points.map(({ lat, lng }) => ({ lat, lng })) }),
      signal: signal ?? opts.signal,
    });
    if (!res.ok) throw new RoutingError(`route tolls failed (HTTP ${res.status})`);
    const json = (await res.json()) as { passages?: RouteTollPassage[] };
    return Array.isArray(json.passages) ? json.passages : [];
  };
}

export type VehicleLookupResult =
  { ok: true; vehicle: VehicleRegistryRecord } | { ok: false; message: string };

/**
 * Look a Norwegian registration number up through the backend's
 * `/api/vehicle/lookup`. Never throws: every failure comes back as a sentence
 * the Settings form can show as it is.
 */
export async function lookupVehicleRegistry(
  plate: string,
  opts: FetchRouteOptions = {},
): Promise<VehicleLookupResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(
      `${opts.baseUrl ?? ''}/api/vehicle/lookup?plate=${encodeURIComponent(plate)}`,
      { signal: opts.signal },
    );
  } catch {
    return { ok: false, message: 'Couldn’t reach the vehicle register. Check the connection.' };
  }
  if (res.ok) {
    const json = (await res.json().catch(() => null)) as { vehicle?: VehicleRegistryRecord } | null;
    return json?.vehicle
      ? { ok: true, vehicle: json.vehicle }
      : { ok: false, message: 'The vehicle register sent an answer Atlas could not read.' };
  }
  const message: Record<number, string> = {
    400: 'That isn’t a Norwegian registration number.',
    404: 'No vehicle is registered with that number.',
    429: 'Today’s vehicle lookups are used up. Try again tomorrow, or type the figures.',
    503: 'Vehicle lookup isn’t available right now. Type the figures instead.',
  };
  return {
    ok: false,
    message: message[res.status] ?? 'The vehicle register isn’t answering. Try again later.',
  };
}

/** A routing failure with a user-presentable message (e.g. "point 1 out of bounds"). */
export class RoutingError extends Error {}

export interface FetchRouteOptions {
  /** Origin of the Atlas backend; defaults to same-origin (browser). */
  baseUrl?: string;
  signal?: AbortSignal;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

/**
 * Transport that runs Valhalla `trace_attributes` requests through the Atlas
 * backend (`/api/route/attributes`). Pair with `enrichRoute`; the Android app
 * pairs the same function with its embedded engine instead.
 */
export function httpTraceTransport(opts: FetchRouteOptions = {}): ValhallaTransport {
  return async (request, signal) => {
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(`${opts.baseUrl ?? ''}/api/route/attributes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: signal ?? opts.signal,
    });
    if (!res.ok) throw new RoutingError(`route attributes failed (HTTP ${res.status})`);
    return (await res.json()) as unknown;
  };
}

/**
 * Transport that runs Valhalla `trace_route` requests through the Atlas backend
 * (`/api/route/trace`) — map matching a saved line, for the turn cues
 * `followPath` pins onto it. Android pairs the same function with its embedded
 * engine when a downloaded pack covers the line.
 */
export function httpTraceRouteTransport(opts: FetchRouteOptions = {}): ValhallaTransport {
  return async (request, signal) => {
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(`${opts.baseUrl ?? ''}/api/route/trace`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal: signal ?? opts.signal,
    });
    if (!res.ok) throw new RoutingError(`track matching failed (HTTP ${res.status})`);
    return (await res.json()) as unknown;
  };
}

/** Batch route elevations through the backend's Kartverket profile proxy. */
export function httpElevationProfile(opts: FetchRouteOptions = {}): RouteElevationTransport {
  return async (points, signal) => {
    const doFetch = opts.fetchImpl ?? fetch;
    const res = await doFetch(`${opts.baseUrl ?? ''}/api/elevation/profile`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ points }),
      signal: signal ?? opts.signal,
    });
    if (!res.ok) throw new RoutingError(`elevation profile failed (HTTP ${res.status})`);
    const json = (await res.json()) as ElevationProfileResponse;
    return json.samples.map((sample) => sample.elevationM);
  };
}

/**
 * Request a route from the Atlas backend (which proxies the Valhalla service —
 * the same engine that runs on-device, so online and offline routes agree).
 * Throws RoutingError for routing problems (unreachable points, service down)
 * and passes through AbortError so callers can ignore superseded requests.
 */
export async function fetchRoute(
  query: RouteQuery,
  opts: FetchRouteOptions = {},
): Promise<RouteResult> {
  const doFetch = opts.fetchImpl ?? fetch;
  const res = await doFetch(`${opts.baseUrl ?? ''}/api/route`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildValhallaRequest(query)),
    signal: opts.signal,
  });
  const json: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const message =
      json !== null && typeof json === 'object' && 'message' in json
        ? String((json as { message: unknown }).message)
        : `routing failed (HTTP ${res.status})`;
    throw new RoutingError(message);
  }
  try {
    return parseValhallaResponse(json);
  } catch (err) {
    throw new RoutingError(err instanceof Error ? err.message : String(err));
  }
}
