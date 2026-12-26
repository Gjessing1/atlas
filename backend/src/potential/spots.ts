import { decodePolyline, haversineM, type LatLng } from '@atlas/core';
import {
  readSignal,
  sampleIndexAt,
  type PotentialSpotAccess,
  type PotentialApproachAssessment,
} from '@atlas/potential';
import type { CellManifest } from './derive.js';

/**
 * Walking pace over rough ground, m/s (≈4.3 km/h).
 *
 * Used only as a **floor** under the router's answer — see `walkAccess`. It is
 * below Valhalla's default pedestrian speed on purpose: the stretch it covers is
 * the one with no path on it.
 */
const ROUGH_WALK_MS = 1.2;

/** The router gets a short leash: a shortlist must not wait on it. */
const ROUTER_TIMEOUT_MS = 8000;

/** One persisted sample is ~38 m; finer thresholds would be false precision. */
const APPROACH_SAMPLE_M = 20;
/** Upper-quartile habitat with at least moderate structural cover. */
const HOLDING_HABITAT_MIN_RANK = 0.75;
const HOLDING_COVER_MIN = 0.4;
/** Less than one signal pixel is treated as raster edge noise. */
const HOLDING_COVER_MIN_M = 40;
const HOLDING_COVER_HIGH_M = 100;

export interface HuntApproachSurface {
  readonly manifest: CellManifest;
  readonly blob: Buffer;
}

/** Read a persisted signal at one route sample, from whichever cell owns it. */
function approachSignalsAt(
  at: LatLng,
  surfaces: readonly HuntApproachSurface[],
): { rank: number; cover: number } | null {
  for (const { manifest, blob } of surfaces) {
    const [west, south, east, north] = manifest.bounds;
    if (at.lng < west || at.lng > east || at.lat < south || at.lat > north) continue;
    const { sx, sy } = sampleIndexAt(manifest, at);
    const rank = readSignal(blob, 0, sx, sy);
    // A point exactly on a shared east/south boundary may round outside this
    // cell; let the neighbouring surface own it instead of calling it unknown.
    if (!Number.isFinite(rank)) continue;
    const cover = ['cover-young', 'cover-mature'].reduce((best, key) => {
      const term = manifest.signals?.terms.findIndex((candidate) => candidate.key === key) ?? -1;
      if (term < 0) return best;
      const value = readSignal(blob, term + 1, sx, sy);
      return Number.isFinite(value) ? Math.max(best, value) : best;
    }, Number.NEGATIVE_INFINITY);
    return { rank, cover };
  }
  return null;
}

/**
 * Score an actual mapped walk-in against the roe-deer habitat planes.
 *
 * The route is resampled by distance rather than by its arbitrary vertex
 * density. "Holding cover" requires both a strong habitat rank and measured
 * young/mature structure: a path across an open prime field is activity ground,
 * but it is not mislabeled as the bedding cover this warning is about.
 */
export function assessHuntApproach(
  path: readonly LatLng[],
  surfaces: readonly HuntApproachSurface[],
  basis: PotentialApproachAssessment['basis'] = 'mapped-route',
): PotentialApproachAssessment | null {
  if (path.length < 2 || surfaces.length === 0) return null;
  let routeM = 0;
  let assessedM = 0;
  let holdingCoverM = 0;
  for (let i = 1; i < path.length; i++) {
    const from = path[i - 1]!;
    const to = path[i]!;
    const segmentM = haversineM(from, to);
    if (!(segmentM > 0)) continue;
    routeM += segmentM;
    const steps = Math.max(1, Math.ceil(segmentM / APPROACH_SAMPLE_M));
    const stepM = segmentM / steps;
    for (let step = 0; step < steps; step++) {
      const share = (step + 0.5) / steps;
      const sample = {
        lat: from.lat + (to.lat - from.lat) * share,
        lng: from.lng + (to.lng - from.lng) * share,
      };
      const signals = approachSignalsAt(sample, surfaces);
      if (!signals || !Number.isFinite(signals.cover)) continue;
      assessedM += stepM;
      if (signals.rank >= HOLDING_HABITAT_MIN_RANK && signals.cover >= HOLDING_COVER_MIN) {
        holdingCoverM += stepM;
      }
    }
  }
  // Do not turn a small covered tail into a verdict over a mostly unknown route.
  if (assessedM < HOLDING_COVER_MIN_M || assessedM < routeM * 0.5) return null;
  const coveredShare = holdingCoverM / assessedM;
  const risk =
    holdingCoverM < HOLDING_COVER_MIN_M
      ? 'clear'
      : holdingCoverM >= HOLDING_COVER_HIGH_M || coveredShare >= 0.3
        ? 'high'
        : 'caution';
  return {
    risk,
    basis,
    holdingCoverM: Math.round(holdingCoverM),
    assessedM: Math.round(assessedM),
  };
}

interface LocateEdge {
  correlated_lat?: number;
  correlated_lon?: number;
}
interface LocateResult {
  edges?: LocateEdge[];
}
interface MatrixEntry {
  distance?: number | null;
  time?: number | null;
  /** Present when Valhalla's selected matrix algorithm can return geometry. */
  shape?: string | null;
}
interface RouteResult {
  trip?: { legs?: { shape?: string }[] };
}

export interface WalkAccessOptions {
  readonly valhallaUrl: string;
  readonly fetchImpl: typeof fetch;
  readonly log?: { warn(obj: unknown, msg: string): void };
  /**
   * Answer only for spots with a walkable path this close, and leave the rest unknown instead of
   * estimating a straight line to them.
   */
  readonly pathsOnlyWithinM?: number;
  /** Also say how far each spot is from the nearest path, for shores the router only gets near. */
  readonly measurePath?: boolean;
  /** Hunting supplies this; fishing needs no route geometry beyond time/distance. */
  readonly assessApproach?: (
    path: readonly LatLng[],
    spotIndex: number,
    basis: PotentialApproachAssessment['basis'],
  ) => PotentialApproachAssessment | null;
}

/**
 * How far each spot is from the nearest road, on foot.
 *
 * Two Valhalla calls cover time and distance for the whole list: `/locate`
 * correlates every spot to the nearest **drivable** edge (where the car stops),
 * then one pedestrian matrix walks each road point to its own spot. Hunting
 * additionally needs the path: it uses matrix shapes when available, otherwise
 * one short `/route` call for each stand the matrix genuinely reached.
 *
 * The straight-line floor is the honest part. A lake shore usually has no
 * mapped path, so Valhalla snaps the *destination* to whatever edge is nearest —
 * sometimes the same road the walk started on, which routes in zero minutes and
 * would tell a user that a spot 900 m across a bog is roadside. So a route
 * shorter than the great-circle distance between its own endpoints is proof the
 * router never reached the spot: the answer falls back to the straight line at a
 * rough-ground pace and is flagged `approximate`, which both clients render.
 */
export async function walkAccess(
  spots: readonly LatLng[],
  opts: WalkAccessOptions,
): Promise<(PotentialSpotAccess | null)[] | null> {
  if (spots.length === 0) return [];
  const post = async (path: string, body: unknown): Promise<unknown> => {
    const res = await opts.fetchImpl(new URL(path, opts.valhallaUrl), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(ROUTER_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };

  try {
    const locations = spots.map((s) => ({ lat: s.lat, lon: s.lng }));
    const locate = async (costing: string) =>
      (await post('/locate', { locations, costing, verbose: false })) as LocateResult[];
    const [located, pedestrian] = await Promise.all([
      locate('auto'),
      opts.pathsOnlyWithinM === undefined && !opts.measurePath
        ? null
        : locate('pedestrian').catch(() => null),
    ]);
    const edgePosition = (result: LocateResult | undefined): LatLng | null => {
      const edge = result?.edges?.find(
        (e) => typeof e.correlated_lat === 'number' && typeof e.correlated_lon === 'number',
      );
      return edge ? { lat: edge.correlated_lat!, lng: edge.correlated_lon! } : null;
    };

    /** Spot index → the road point it is reached from, where one was found. */
    const roads = new Map<number, LatLng>();
    located.forEach((result, i) => {
      const road = edgePosition(result);
      if (road) roads.set(i, road);
    });
    if (roads.size === 0) return spots.map(() => null);

    const indices = [...roads.keys()];
    const matrix = (await post('/sources_to_targets', {
      sources: indices.map((i) => ({ lat: roads.get(i)!.lat, lon: roads.get(i)!.lng })),
      targets: indices.map((i) => ({ lat: spots[i]!.lat, lon: spots[i]!.lng })),
      costing: 'pedestrian',
      units: 'kilometers',
      // CostMatrix can answer these in the existing batched call. The server's
      // current TimeDistanceMatrix cannot, so hunting falls back to one short
      // /route request per reachable stand below.
      shape_format: opts.assessApproach ? 'polyline6' : 'no_shape',
    })) as { sources_to_targets?: MatrixEntry[][] };

    const accesses: (PotentialSpotAccess | null)[] = spots.map((spot, i) => {
      const road = roads.get(i);
      if (!road) return null;
      const row = indices.indexOf(i);
      const entry = matrix.sources_to_targets?.[row]?.[row];
      const straightM = haversineM(road, spot);
      const routeM = typeof entry?.distance === 'number' ? entry.distance * 1000 : null;
      const routeS = typeof entry?.time === 'number' ? entry.time : null;
      // A route cannot be shorter than the line between its endpoints, so a
      // shorter one means the snap moved them.
      const snapped = edgePosition(pedestrian?.[i]);
      const nearTarget =
        opts.pathsOnlyWithinM === undefined ||
        (snapped !== null && haversineM(snapped, spot) <= opts.pathsOnlyWithinM);
      const reached = nearTarget && routeM !== null && routeS !== null && routeM + 1 >= straightM;
      if (!reached && opts.pathsOnlyWithinM !== undefined) return null;
      return {
        distanceM: Math.round(reached ? routeM! : straightM),
        durationS: Math.round(reached ? routeS! : straightM / ROUGH_WALK_MS),
        approximate: !reached,
        ...(opts.measurePath && snapped ? { pathM: Math.round(haversineM(snapped, spot)) } : {}),
        from: road,
        approach: null,
      };
    });

    if (!opts.assessApproach) return accesses;
    return Promise.all(
      accesses.map(async (access, i) => {
        if (!access) return access;
        if (access.approximate) {
          return {
            ...access,
            approach: opts.assessApproach!([access.from, spots[i]!], i, 'direct-line'),
          };
        }
        const row = indices.indexOf(i);
        const entry = matrix.sources_to_targets?.[row]?.[row];
        let encoded = typeof entry?.shape === 'string' ? entry.shape : null;
        if (!encoded) {
          try {
            const route = (await post('/route', {
              locations: [
                { lat: access.from.lat, lon: access.from.lng },
                { lat: spots[i]!.lat, lon: spots[i]!.lng },
              ],
              costing: 'pedestrian',
              units: 'kilometers',
              shape_format: 'polyline6',
            })) as RouteResult;
            encoded = route.trip?.legs?.[0]?.shape ?? null;
          } catch (err) {
            opts.log?.warn({ err, spot: i }, 'walk-in geometry unavailable for hunting stand');
          }
        }
        if (!encoded) return access;
        const path = decodePolyline(encoded, 6).map(([lat, lng]) => ({ lat, lng }));
        return { ...access, approach: opts.assessApproach!(path, i, 'mapped-route') };
      }),
    );
  } catch (err) {
    // The shortlist is still worth having without walk times, so this degrades
    // to an absence rather than failing the request.
    opts.log?.warn({ err }, 'walk-in times unavailable for potential spots');
    return null;
  }
}
