import { DEFAULT_CRUISE_KN, haversineM, knotsToMps, type LatLng, tr } from '@atlas/core';
import { computeTrackStats, type TrackData, type TrackPoint } from '@atlas/gpx';

import { assertEngineProfile, isEngineProfile } from './model.js';
import type {
  RouteInstruction,
  RoutePath,
  RoutePreferences,
  RoutingProfile,
  VerbalInstruction,
} from './model.js';
import type { ValhallaTransport } from './provider.js';
import { directionsLanguage, parseValhallaResponse } from './valhalla.js';

/**
 * Following a saved line — a recorded hike, an imported GPX, a Garmin course —
 * means travelling *that* line, not a route the engine re-plans through a few
 * of its points. Re-planning picks the engine's idea of the best path between
 * those points, which leaves the trail wherever the trail is not the shortest
 * way, and that difference is the whole reason someone saved the line.
 *
 * So the saved geometry is the route here, unchanged. The engine is asked only
 * for what the line cannot say on its own — where the turns are — through
 * Valhalla's `trace_route` map matching, and each matched maneuver is pinned
 * back onto the saved line. Matching is best-effort by design: measured on a
 * noisy GPS trace, Valhalla splits the match into disconnected pieces at every
 * doubtful stretch (an out-and-back, a gap in the graph), and a line across a
 * lake matches nothing at all. A turn that cannot be placed on the line within
 * {@link TURN_SNAP_M} is dropped, and a line with no matched turns at all still
 * navigates: "follow the track" to the end, with off-track detection doing the
 * work turn cues would.
 */

/** Flat travel speeds for a line the engine did not time (m/s). */
export function travelSpeedMps(profile: RoutingProfile): number {
  switch (profile) {
    case 'car':
      return 13.9;
    case 'bike':
      return 4.2;
    case 'run':
      return 2.8;
    case 'foot':
    case 'hike':
      return 1.3;
    case 'boat':
      return knotsToMps(DEFAULT_CRUISE_KN);
  }
}

/** A track's segments as one line, consecutive duplicates removed, elevation kept. */
export function trackLine(data: TrackData): TrackPoint[] {
  const points: TrackPoint[] = [];
  for (const segment of data.segments) {
    for (const point of segment) {
      const previous = points[points.length - 1];
      if (!previous || previous.lat !== point.lat || previous.lng !== point.lng) {
        points.push(
          typeof point.ele === 'number'
            ? { lat: point.lat, lng: point.lng, ele: point.ele }
            : { lat: point.lat, lng: point.lng },
        );
      }
    }
  }
  return points;
}

/** Cumulative distance along a line, metres, one entry per vertex. */
export function cumulativeM(points: readonly LatLng[]): number[] {
  const cum = [0];
  for (let i = 1; i < points.length; i++)
    cum.push(cum[i - 1]! + haversineM(points[i - 1]!, points[i]!));
  return cum;
}

const EARTH_RADIUS_M = 6_371_008.8;

/** Distance from `p` to segment a→b and how far along it (0..1) the closest point lies. */
function toSegment(p: LatLng, a: LatLng, b: LatLng): { distanceM: number; t: number } {
  const cosLat = Math.max(Math.cos((p.lat * Math.PI) / 180), 1e-6);
  const x = (q: LatLng) =>
    ((((q.lng - p.lng + 540) % 360) - 180) * Math.PI * cosLat * EARTH_RADIUS_M) / 180;
  const y = (q: LatLng) => ((q.lat - p.lat) * Math.PI * EARTH_RADIUS_M) / 180;
  const ax = x(a);
  const ay = y(a);
  const dx = x(b) - ax;
  const dy = y(b) - ay;
  const lengthSquared = dx * dx + dy * dy;
  const t =
    lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared));
  return { distanceM: Math.hypot(ax + t * dx, ay + t * dy), t };
}

/**
 * The vertex of `points` nearest `at`, searching only the stretch whose
 * along-distance lies in `[fromAlongM, toAlongM]`. Bounding the search is what
 * keeps an out-and-back or a figure-of-eight honest: the same spot is on the
 * line twice, and only the pass the traveller is due to make is the answer.
 * The closer end of the nearest segment wins, the later one on a tie.
 */
export function nearestVertexAlong(
  points: readonly LatLng[],
  cum: readonly number[],
  at: LatLng,
  fromAlongM: number,
  toAlongM: number,
): { index: number; distanceM: number } | null {
  if (points.length === 0) return null;
  if (points.length === 1) return { index: 0, distanceM: haversineM(at, points[0]!) };
  let best: { index: number; distanceM: number } | null = null;
  for (let i = 0; i < points.length - 1; i++) {
    if (cum[i + 1]! < fromAlongM) continue;
    if (cum[i]! > toAlongM) break;
    const hit = toSegment(at, points[i]!, points[i + 1]!);
    if (!best || hit.distanceM < best.distanceM) {
      best = { index: hit.t < 0.5 ? i : i + 1, distanceM: hit.distanceM };
    }
  }
  return best;
}

/**
 * Turn a saved track into planner stops *and* the saved line between them.
 *
 * Stops are the same shape-defining points as before — endpoints always, then
 * the point that deviates most from the line kept so far — so every one is
 * still editable. What is new is `trackAfter`: the saved vertices between this
 * stop and the next, so the planner draws and exports the line that was saved
 * rather than whatever the router prefers between the stops.
 */
export function trackToRouteLegs(
  data: TrackData,
  maxPoints = 24,
): { pos: LatLng; trackAfter?: TrackPoint[] }[] {
  const points = trackLine(data);
  if (points.length === 0) return [];
  if (points.length === 1) return [{ pos: points[0]! }];
  const cap = Math.max(2, Math.floor(maxPoints));
  const selected = [0, points.length - 1];
  while (selected.length < cap && selected.length < points.length) {
    let bestIndex = -1;
    let bestDistance = -1;
    let insertAt = -1;
    for (let span = 1; span < selected.length; span++) {
      const from = selected[span - 1]!;
      const to = selected[span]!;
      for (let i = from + 1; i < to; i++) {
        const distance = toSegment(points[i]!, points[from]!, points[to]!).distanceM;
        if (distance > bestDistance) {
          bestDistance = distance;
          bestIndex = i;
          insertAt = span;
        }
      }
    }
    if (bestIndex < 0) break;
    selected.splice(insertAt, 0, bestIndex);
  }
  return selected.map((index, i) => {
    const pos = { lat: points[index]!.lat, lng: points[index]!.lng };
    const next = selected[i + 1];
    if (next === undefined) return { pos };
    // Every leg of a saved track carries its line, even one with no vertices
    // between its stops: an empty line is still "draw it as saved", which is
    // not the same thing as "let the router choose".
    return { pos, trackAfter: points.slice(index + 1, next) };
  });
}

/**
 * A line reduced to at most `maxPoints` vertices that stays within a few
 * metres of the original (Douglas–Peucker, loosening the tolerance from 2 m
 * until the cap holds). For storing a followed line compactly, not for
 * drawing it: endpoints are always kept.
 */
export function simplifyLine<T extends LatLng>(points: readonly T[], maxPoints = 1500): T[] {
  if (points.length <= Math.max(2, maxPoints)) return [...points];
  for (let toleranceM = 2; ; toleranceM *= 2) {
    const keep = new Uint8Array(points.length);
    keep[0] = 1;
    keep[points.length - 1] = 1;
    const stack: [number, number][] = [[0, points.length - 1]];
    while (stack.length > 0) {
      const [from, to] = stack.pop()!;
      let worst = -1;
      let worstM = toleranceM;
      for (let i = from + 1; i < to; i++) {
        const d = toSegment(points[i]!, points[from]!, points[to]!).distanceM;
        if (d > worstM) {
          worstM = d;
          worst = i;
        }
      }
      if (worst < 0) continue;
      keep[worst] = 1;
      stack.push([from, worst], [worst, to]);
    }
    const kept = points.filter((_, i) => keep[i] === 1);
    if (kept.length <= maxPoints) return kept;
  }
}

/** Thin a line to roughly `spacingM` between kept vertices, endpoints kept. */
function thin(points: readonly LatLng[], spacingM: number): number[] {
  const kept = [0];
  let last = points[0]!;
  for (let i = 1; i < points.length - 1; i++) {
    if (haversineM(last, points[i]!) >= spacingM) {
      kept.push(i);
      last = points[i]!;
    }
  }
  if (points.length > 1) kept.push(points.length - 1);
  return kept;
}

/** Map an Atlas profile onto the costing `trace_route` matches against. */
function traceCosting(profile: RoutingProfile): string {
  assertEngineProfile(profile);
  return profile === 'car' ? 'auto' : profile === 'bike' ? 'bicycle' : 'pedestrian';
}

/**
 * A Valhalla `trace_route` request for one stretch of a saved line.
 *
 * `gps_accuracy: 10` suits a phone recording; the high `turn_penalty_factor`
 * is what stops jitter on a straight trail from being matched as a string of
 * U-turns (measured on a noisy 3.5 km Sognsvann trace: without it the match
 * kept one U-turn and lost half the line).
 */
export function buildTraceRouteRequest(
  shape: readonly LatLng[],
  profile: RoutingProfile,
  preferences?: Partial<RoutePreferences>,
): Record<string, unknown> {
  const costing = traceCosting(profile);
  const body: Record<string, unknown> = {
    shape: shape.map((p) => ({ lat: p.lat, lon: p.lng })),
    costing,
    shape_match: 'map_snap',
    directions_options: { units: 'kilometers', language: directionsLanguage() },
    trace_options: { search_radius: 50, gps_accuracy: 10, turn_penalty_factor: 500 },
  };
  if (profile !== 'car' || preferences?.avoidFerries)
    body['costing_options'] = { [costing]: { use_ferry: 0 } };
  return body;
}

/** How far a matched maneuver may sit from the saved line and still be announced on it. */
export const TURN_SNAP_M = 40;
/** Thinned trace shape points per request — well inside Valhalla's `max_shape`. */
const TRACE_CHUNK = 1500;

interface PlacedTurn {
  index: number;
  instruction: RouteInstruction;
}

/** Matched maneuvers placed on the saved line, in order. Empty when nothing matched. */
async function tracedTurns(
  points: readonly TrackPoint[],
  cum: readonly number[],
  profile: RoutingProfile,
  trace: ValhallaTransport,
  preferences: Partial<RoutePreferences> | undefined,
  signal: AbortSignal | undefined,
): Promise<{ turns: PlacedTurn[]; depart: RouteInstruction | null }> {
  const kept = thin(points, 10);
  const chunks: number[][] = [];
  for (let start = 0; start < kept.length - 1; start += TRACE_CHUNK - 1) {
    chunks.push(kept.slice(start, start + TRACE_CHUNK));
  }
  const responses = await Promise.all(
    chunks.map(async (chunk) => {
      try {
        const json = await trace(
          buildTraceRouteRequest(
            chunk.map((i) => points[i]!),
            profile,
            preferences,
          ),
          signal,
        );
        return parseValhallaResponse(json).paths;
      } catch (error) {
        if (signal?.aborted) throw error;
        // One stretch the engine could not match costs only its turn cues.
        return [];
      }
    }),
  );
  const turns: PlacedTurn[] = [];
  let depart: RouteInstruction | null = null;
  let cursor = 0;
  responses.forEach((pieces, chunkIndex) => {
    const chunk = chunks[chunkIndex]!;
    const chunkFromM = cum[chunk[0]!]!;
    const chunkToM = cum[chunk[chunk.length - 1]!]!;
    // Valhalla returns the pieces of a broken match as the trip plus
    // "alternates"; order them by where each begins on the saved line.
    const placed = pieces
      .map((piece) => {
        const first = piece.points[0];
        const hit = first ? nearestVertexAlong(points, cum, first, chunkFromM, chunkToM) : null;
        return { piece, hit };
      })
      .filter((p): p is { piece: RoutePath; hit: { index: number; distanceM: number } } =>
        Boolean(p.hit && p.hit.distanceM <= TURN_SNAP_M),
      )
      .sort((a, b) => a.hit.index - b.hit.index);
    for (const { piece, hit } of placed) {
      const pieceCum = cumulativeM(piece.points);
      const pieceStartM = cum[hit.index]!;
      // Each turn is looked for from the last one placed. The search reaches
      // twice the matched distance between them (plus slack) along the saved
      // line, because a jittery recording is longer than the trail it walked —
      // measured from the line's start instead, that error grows with every
      // kilometre until the window misses the turn altogether.
      let fromIndex = Math.max(cursor, hit.index);
      let fromMatchedM = 0;
      const instructions = piece.instructions ?? [];
      instructions.forEach((instruction, i) => {
        // The engine's own start and finish belong to where its match began
        // and ended, not to the line; Atlas supplies both for the whole line.
        if (i === 0) {
          if (!depart && pieceStartM <= 30) depart = instruction;
          return;
        }
        if (instruction.sign === 4 || instruction.sign === 5) return;
        const at = piece.points[instruction.interval[0]];
        if (!at) return;
        const matchedM = pieceCum[instruction.interval[0]] ?? 0;
        const fromM = cum[fromIndex]!;
        const toM = fromM + 2 * Math.max(0, matchedM - fromMatchedM) + 300;
        const spot = nearestVertexAlong(points, cum, at, fromM, toM);
        if (!spot || spot.distanceM > TURN_SNAP_M) return;
        if (spot.index <= cursor || spot.index >= points.length - 1) return;
        cursor = spot.index;
        fromIndex = spot.index;
        fromMatchedM = matchedM;
        turns.push({ index: spot.index, instruction });
      });
    }
  });
  return { turns, depart };
}

const FOLLOW_VERBAL: VerbalInstruction = {
  pre: tr('Follow the track.'),
  succinct: tr('Follow the track.'),
};
const ARRIVE_VERBAL: VerbalInstruction = {
  alert: tr('You will arrive at the end of the track.'),
  pre: tr('You will arrive at the end of the track.'),
  succinct: tr('You have arrived at the end of the track.'),
};

/**
 * A navigable path along a saved line: the line itself as geometry, timed at
 * the profile's travel speed, with whatever turn cues map matching could place
 * on it. Without a transport (or when nothing matches) it is still a complete
 * route — a start, the line, and an arrival at its end.
 */
export async function followPath(
  line: readonly TrackPoint[],
  profile: RoutingProfile,
  opts: {
    trace?: ValhallaTransport | undefined;
    preferences?: Partial<RoutePreferences> | undefined;
    signal?: AbortSignal | undefined;
  } = {},
): Promise<RoutePath> {
  const points: TrackPoint[] = [];
  for (const p of line) {
    const previous = points[points.length - 1];
    if (!previous || previous.lat !== p.lat || previous.lng !== p.lng) points.push({ ...p });
  }
  if (points.length < 2) throw new Error(tr('a track needs two points to follow'));
  const cum = cumulativeM(points);
  const total = cum[cum.length - 1]!;
  const speed = travelSpeedMps(profile);
  let traced: { turns: PlacedTurn[]; depart: RouteInstruction | null } = {
    turns: [],
    depart: null,
  };
  if (opts.trace && isEngineProfile(profile))
    traced = await tracedTurns(points, cum, profile, opts.trace, opts.preferences, opts.signal);
  const last = points.length - 1;
  const starts = [0, ...traced.turns.map((t) => t.index), last];
  const span = (i: number): Pick<RouteInstruction, 'interval' | 'distanceM' | 'timeMs'> => {
    const from = starts[i]!;
    const to = starts[i + 1] ?? last;
    const distanceM = cum[to]! - cum[from]!;
    return { interval: [from, to], distanceM, timeMs: (distanceM / speed) * 1000 };
  };
  const departure = traced.depart as RouteInstruction | null;
  const instructions: RouteInstruction[] = [
    departure
      ? { ...departure, sign: 0, ...span(0) }
      : { text: tr('Follow the track'), sign: 0, verbal: FOLLOW_VERBAL, ...span(0) },
    ...traced.turns.map((turn, i) => ({ ...turn.instruction, ...span(i + 1) })),
    {
      text: tr('Arrive at the end of the track'),
      sign: 4,
      interval: [last, last],
      distanceM: 0,
      timeMs: 0,
      verbal: ARRIVE_VERBAL,
    },
  ];
  const stats = points.some((p) => typeof p.ele === 'number')
    ? computeTrackStats({ segments: [points], waypoints: [] })
    : null;
  return {
    points,
    distanceM: total,
    timeMs: (total / speed) * 1000,
    ascentM: stats?.ascentM ?? 0,
    descentM: stats?.descentM ?? 0,
    instructions,
  };
}

/**
 * The rest of a path from vertex `from` on. The maneuver already under way
 * there has been made, so it is restated as "follow the track" from the cut;
 * every later one keeps its own words.
 */
export function slicePath(path: RoutePath, from: number): RoutePath {
  if (from <= 0) return path;
  const last = path.points.length - 1;
  const cut = Math.min(from, Math.max(0, last - 1));
  const points = path.points.slice(cut);
  const cum = cumulativeM(path.points);
  const totalM = cum[last] ?? 0;
  const remainingM = totalM - cum[cut]!;
  const share = totalM > 0 ? remainingM / totalM : 0;
  const instructions: RouteInstruction[] = [];
  for (const instruction of path.instructions ?? []) {
    const [start, end] = instruction.interval;
    if (end <= cut && instruction.sign !== 4) continue;
    if (start < cut) {
      const distanceM = cum[Math.min(end, last)]! - cum[cut]!;
      instructions.push({
        text: tr('Follow the track'),
        sign: 0,
        verbal: FOLLOW_VERBAL,
        interval: [0, end - cut],
        distanceM,
        timeMs:
          instruction.distanceM > 0 ? (instruction.timeMs * distanceM) / instruction.distanceM : 0,
      });
      continue;
    }
    instructions.push({ ...instruction, interval: [start - cut, end - cut] });
  }
  const stats = points.some((p) => typeof p.ele === 'number')
    ? computeTrackStats({ segments: [points], waypoints: [] })
    : null;
  return {
    points,
    distanceM: remainingM,
    timeMs: path.timeMs * share,
    ascentM: stats?.ascentM ?? path.ascentM * share,
    descentM: stats?.descentM ?? path.descentM * share,
    instructions,
  };
}

/**
 * Join paths end to end into one. A shared joint vertex is kept once;
 * maneuver intervals, direct-leg ranges and attribute distances are shifted
 * into the joined geometry. Nothing is dropped — a caller that does not want
 * a part's arrival announced removes it before joining.
 */
export function joinPaths(parts: readonly RoutePath[]): RoutePath {
  const points: TrackPoint[] = [];
  const straightRanges: NonNullable<RoutePath['straightRanges']> = [];
  const instructions: RouteInstruction[] = [];
  const enrichment: NonNullable<RoutePath['enrichment']> = { segments: [] };
  let hasFerry = false;
  let distanceM = 0;
  let timeMs = 0;
  let ascentM = 0;
  let descentM = 0;
  for (const part of parts) {
    const previous = points[points.length - 1];
    const first = part.points[0];
    const shared = Boolean(
      previous && first && previous.lat === first.lat && previous.lng === first.lng,
    );
    const offset = shared ? points.length - 1 : points.length;
    points.push(...(shared ? part.points.slice(1) : part.points));
    for (const range of part.straightRanges ?? []) {
      straightRanges.push({ start: range.start + offset, end: range.end + offset });
    }
    for (const instruction of part.instructions ?? []) {
      instructions.push({
        ...instruction,
        interval: [instruction.interval[0] + offset, instruction.interval[1] + offset],
      });
    }
    for (const segment of part.enrichment?.segments ?? []) {
      enrichment.segments.push({
        ...segment,
        startM: segment.startM + distanceM,
        endM: segment.endM + distanceM,
      });
    }
    hasFerry ||= part.hasFerry === true;
    distanceM += part.distanceM;
    timeMs += part.timeMs;
    ascentM += part.ascentM;
    descentM += part.descentM;
  }
  return {
    points,
    distanceM,
    timeMs,
    ascentM,
    descentM,
    straightRanges,
    instructions,
    enrichment,
    hasFerry,
  };
}

/** A path without its arrival maneuver — for a part that another part continues. */
export function withoutArrival(path: RoutePath): RoutePath {
  return {
    ...path,
    instructions: (path.instructions ?? []).filter((i) => i.sign !== 4),
  };
}

/** A two-point direct path, for an approach the router cannot make. */
export function directPath(from: LatLng, to: LatLng, profile: RoutingProfile): RoutePath {
  const distanceM = haversineM(from, to);
  const timeMs = (distanceM / travelSpeedMps(profile)) * 1000;
  return {
    points: [
      { lat: from.lat, lng: from.lng },
      { lat: to.lat, lng: to.lng },
    ],
    distanceM,
    timeMs,
    ascentM: 0,
    descentM: 0,
    straightRanges: [{ start: 0, end: 1 }],
    instructions: [
      {
        text: tr('Head straight for the track'),
        sign: 0,
        interval: [0, 1],
        distanceM,
        timeMs,
        verbal: {
          pre: tr('Head straight for the track.'),
          succinct: tr('Head straight for the track.'),
        },
      },
    ],
  };
}
