import { haversineM, type LatLng } from '@atlas/core';

import type { RouteEnrichment, RouteEnrichmentSegment } from './enrich.js';
import type { VariableSpeedRule } from './nvdbVariable.js';

/**
 * NVDB speed-limit conflation — layering Vegvesen's authoritative Norwegian
 * speed limits over the base route enrichment (which comes from the tiles via
 * Valhalla `/trace_attributes`, see enrich.ts).
 *
 * This is the "spatial side-dataset" conflation: NVDB's own
 * geometry is matched onto the chosen route by nearest-segment distance, never
 * baked into the routing graph. The mechanism is deliberately the same on both
 * platforms — the web backend runs {@link nvdbSpeedOverrides} against a
 * server-side NVDB SQLite, the Android app runs it against the pack's copy —
 * and the client-side merge {@link applyNvdbSpeedLimits} is identical either
 * way. Nothing here is Norway-aware in code: outside Norway the side dataset
 * simply has no segments near the route, so no overrides are produced and the
 * OSM/tile limits stand — exactly the graceful degradation the Norway-only rule wants.
 */

/**
 * One posted-limit stretch of Norwegian road from NVDB (object type 105
 * Fartsgrense, egenskap 2021), as a polyline with its constant limit.
 */
export interface NvdbSpeedSegment {
  /** Posted limit in km/h (NVDB stores a small enum: 30, 40, 50, …, 110). */
  limitKph: number;
  /** The stretch geometry, in order. Two points or more. */
  points: LatLng[];
  /** Which way along `points` the limit binds traffic. Absent means both. */
  direction?: NvdbTravelDirection;
}

/**
 * Travel a stretch applies to, relative to its stored geometry: `1` along it,
 * `-1` against it, `0` both ways. NVDB records divided roads on one shared axis
 * with a separate limit per direction, so without this a car can be given the
 * opposite carriageway's limit at an identical distance.
 */
export type NvdbTravelDirection = -1 | 0 | 1;

/** A time-dependent limit (NVDB 721) and the road it applies to. */
export interface NvdbVariableSegment {
  rule: VariableSpeedRule;
  points: LatLng[];
  direction?: NvdbTravelDirection;
}

/**
 * A speed limit that NVDB asserts over one distance range of the chosen route.
 * Ranges are sorted by `startM` and never overlap.
 */
export interface SpeedLimitOverride {
  startM: number;
  endM: number;
  limitKph: number;
  /** Time-dependent limits on this range, resolved against the clock when shown. */
  variable?: VariableSpeedRule[];
  /**
   * Another stretch with a different limit lies along the same line here, so
   * the register cannot say which applies and no limit should be shown.
   */
  unsure?: boolean;
}

export interface NvdbSpeedOptions {
  /**
   * A route vertex counts as "on" an NVDB stretch when the nearest point of
   * that stretch is within this many metres. Kept tight because NVDB and our
   * routing geometry are both derived from the surveyed centreline, so a real
   * match is metres apart; a loose tolerance would let a parallel road's limit
   * bleed across a central reservation.
   */
  toleranceM?: number;
  /** Time-dependent limits to attach to the matched ranges. */
  variable?: NvdbVariableSegment[];
}

const DEFAULT_TOLERANCE_M = 15;
// A sparsely noded straight can have route vertices hundreds of metres apart,
// and a sign between two of them would otherwise appear only at the next one.
const SAMPLE_GAP_M = 40;
const BOUNDARY_RESOLUTION_M = 5;
// A road crossing or leaving the route can pass within the match tolerance, but
// its limit is not the one the car is under.
const MAX_ALIGNMENT_DEG = 45;
// Two conflicting stretches this close together cannot be told apart by position.
const AMBIGUOUS_MARGIN_M = 2;
// Shorter conflicts are junction geometry; blanking them would only flicker the sign.
const MIN_UNSURE_RUN_M = 30;

/** Cumulative distance (m) at each point (`[0]` is always 0). */
function cumulative(points: LatLng[]): number[] {
  const cum = new Array<number>(points.length).fill(0);
  for (let i = 1; i < points.length; i++) {
    cum[i] = cum[i - 1]! + haversineM(points[i - 1]!, points[i]!);
  }
  return cum;
}

/**
 * Metres-per-degree scale at a latitude, for a local equirectangular
 * projection. Exact enough for the sub-kilometre distances this file measures
 * (a route vertex is only ever compared to nearby NVDB geometry).
 */
function scaleAt(lat: number): { mx: number; my: number } {
  const my = 111_320;
  const mx = 111_320 * Math.cos((lat * Math.PI) / 180);
  return { mx, my };
}

/** Squared distance (m²) from `p` to the segment `a`–`b`, in a local plane at `p`. */
function pointSegDist2(p: LatLng, a: LatLng, b: LatLng): number {
  const { mx, my } = scaleAt(p.lat);
  const px = 0;
  const py = 0;
  const ax = (a.lng - p.lng) * mx;
  const ay = (a.lat - p.lat) * my;
  const bx = (b.lng - p.lng) * mx;
  const by = (b.lat - p.lat) * my;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = 0;
  if (len2 > 0) {
    t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
  }
  const cx = ax + t * dx;
  const cy = ay + t * dy;
  return (px - cx) * (px - cx) + (py - cy) * (py - cy);
}

/** Nearest distance (m) from `p` to a polyline, and the edge (end index) it falls on. */
function nearestOnPolyline(p: LatLng, line: LatLng[]): { distanceM: number; edge: number } {
  let best = Infinity;
  let edge = 1;
  for (let i = 1; i < line.length; i++) {
    const d2 = pointSegDist2(p, line[i - 1]!, line[i]!);
    if (d2 < best) {
      best = d2;
      edge = i;
    }
  }
  return { distanceM: Math.sqrt(best), edge };
}

/** Compass bearing from `a` to `b`, or null for a zero-length edge. */
function bearingDeg(a: LatLng, b: LatLng): number | null {
  const x = (b.lng - a.lng) * Math.cos((a.lat * Math.PI) / 180);
  const y = b.lat - a.lat;
  if (x === 0 && y === 0) return null;
  return ((Math.atan2(x, y) * 180) / Math.PI + 360) % 360;
}

/** Whether a stretch's limit binds a car travelling on `travelDeg` at this edge. */
function servesTravel(
  segment: { points: LatLng[]; direction?: NvdbTravelDirection },
  edge: number,
  travelDeg: number | null,
): boolean {
  if (travelDeg === null) return true;
  const edgeDeg = bearingDeg(segment.points[edge - 1]!, segment.points[edge]!);
  if (edgeDeg === null) return true;
  const offset = Math.abs(((edgeDeg - travelDeg + 540) % 360) - 180);
  if (Math.min(offset, 180 - offset) > MAX_ALIGNMENT_DEG) return false;
  const direction = segment.direction ?? 0;
  if (direction === 0) return true;
  return direction === 1 ? offset <= 90 : offset > 90;
}

/** Whether `p` lies along a stretch rather than at one of its two ends. */
function isInterior(p: LatLng, line: LatLng[], distanceM: number): boolean {
  const toEnd = Math.min(haversineM(p, line[0]!), haversineM(p, line[line.length - 1]!));
  return toEnd > distanceM + 1;
}

/** Axis-aligned bounds of a polyline. */
interface Bounds {
  minLat: number;
  maxLat: number;
  minLng: number;
  maxLng: number;
}

function boundsOf(line: LatLng[]): Bounds {
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLng = Infinity;
  let maxLng = -Infinity;
  for (const p of line) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  }
  return { minLat, maxLat, minLng, maxLng };
}

/**
 * A uniform grid over NVDB segment bounds so matching one route vertex touches
 * only the handful of stretches near it, not every stretch in the corridor.
 * A cross-country route's bbox can hold tens of thousands of segments; without
 * this the per-vertex nearest search would be quadratic and unusable.
 */
class SpeedGrid<T extends { points: LatLng[]; direction?: NvdbTravelDirection }> {
  private readonly cells = new Map<string, number[]>();
  private readonly bounds: Bounds[] = [];
  // ~1 km cells: large enough that a segment lands in few cells, small enough
  // that a vertex's own cell holds only local geometry.
  private readonly cellDeg = 0.01;

  constructor(private readonly segments: T[]) {
    segments.forEach((seg, idx) => {
      if (seg.points.length < 2) return;
      const b = boundsOf(seg.points);
      this.bounds[idx] = b;
      for (let gx = this.cell(b.minLng); gx <= this.cell(b.maxLng); gx++) {
        for (let gy = this.cell(b.minLat); gy <= this.cell(b.maxLat); gy++) {
          const key = `${gx}:${gy}`;
          const bucket = this.cells.get(key);
          if (bucket) bucket.push(idx);
          else this.cells.set(key, [idx]);
        }
      }
    });
  }

  private cell(deg: number): number {
    return Math.floor(deg / this.cellDeg);
  }

  /**
   * Every stretch within `toleranceM` of `p` that binds this travel direction.
   * Scans the vertex's own cell plus its eight neighbours — the tolerance is
   * far smaller than a cell, so a nearer stretch can only sit one cell away.
   */
  private near(
    p: LatLng,
    toleranceM: number,
    travelDeg: number | null,
  ): { index: number; distanceM: number }[] {
    const gx = this.cell(p.lng);
    const gy = this.cell(p.lat);
    const { mx, my } = scaleAt(p.lat);
    const padLat = toleranceM / my;
    const padLng = toleranceM / mx;
    const out: { index: number; distanceM: number }[] = [];
    const seen = new Set<number>();
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const bucket = this.cells.get(`${gx + dx}:${gy + dy}`);
        if (!bucket) continue;
        for (const idx of bucket) {
          if (seen.has(idx)) continue;
          seen.add(idx);
          const b = this.bounds[idx]!;
          if (
            p.lat < b.minLat - padLat ||
            p.lat > b.maxLat + padLat ||
            p.lng < b.minLng - padLng ||
            p.lng > b.maxLng + padLng
          ) {
            continue;
          }
          const segment = this.segments[idx]!;
          const hit = nearestOnPolyline(p, segment.points);
          if (hit.distanceM > toleranceM || !servesTravel(segment, hit.edge, travelDeg)) continue;
          out.push({ index: idx, distanceM: hit.distanceM });
        }
      }
    }
    return out;
  }

  /** Indexes of every stretch that binds this travel direction at `p`. */
  allNear(p: LatLng, toleranceM: number, travelDeg: number | null): number[] {
    return this.near(p, toleranceM, travelDeg).map((hit) => hit.index);
  }

  /** The stretch nearest `p` that binds this travel direction, or undefined. */
  matchNear(
    p: LatLng,
    toleranceM: number,
    travelDeg: number | null,
    preferredIndex?: number,
    conflicts?: (a: T, b: T) => boolean,
  ): { index: number; segment: T; ambiguous: boolean } | undefined {
    let best = toleranceM;
    let bestIndex: number | undefined;
    let preferredDistance = Infinity;
    const hits = this.near(p, toleranceM, travelDeg);
    for (const hit of hits) {
      if (hit.index === preferredIndex) preferredDistance = hit.distanceM;
      if (hit.distanceM < best) {
        best = hit.distanceM;
        bestIndex = hit.index;
      }
    }
    // Parallel carriageways and dense junction geometry can put conflicting
    // stretches inside the same 15 m corridor. Keep the previous match until
    // another centreline is materially closer; sub-metre survey noise must not
    // make the displayed limit alternate while the car stays on one road.
    const chosen =
      preferredIndex !== undefined &&
      preferredDistance <= toleranceM &&
      (bestIndex === undefined || preferredDistance <= best + 4)
        ? preferredIndex
        : bestIndex;
    if (chosen === undefined) return undefined;
    const segment = this.segments[chosen]!;
    const chosenDistance = hits.find((hit) => hit.index === chosen)!.distanceM;
    // Stretches that merely meet at a sign share an end point there. Only two
    // that run alongside each other leave the limit genuinely undecided.
    const ambiguous =
      conflicts !== undefined &&
      isInterior(p, segment.points, chosenDistance) &&
      hits.some((hit) => {
        if (hit.index === chosen) return false;
        const other = this.segments[hit.index]!;
        return (
          conflicts(segment, other) &&
          Math.abs(hit.distanceM - chosenDistance) <= AMBIGUOUS_MARGIN_M &&
          isInterior(p, other.points, hit.distanceM)
        );
      });
    return { index: chosen, segment, ambiguous };
  }
}

/** Drop conflicts too short to matter, and rejoin what they had split. */
function settleUnsure(ranges: SpeedLimitOverride[]): SpeedLimitOverride[] {
  const sameLimit = (a: SpeedLimitOverride, b: SpeedLimitOverride): boolean =>
    a.limitKph === b.limitKph && JSON.stringify(a.variable) === JSON.stringify(b.variable);
  const isShort = (range: SpeedLimitOverride): boolean =>
    range.endM - range.startM < MIN_UNSURE_RUN_M;
  const coalesce = (list: SpeedLimitOverride[]): SpeedLimitOverride[] => {
    const out: SpeedLimitOverride[] = [];
    for (const range of list) {
      const previous = out[out.length - 1];
      if (
        previous &&
        previous.endM === range.startM &&
        sameLimit(previous, range) &&
        Boolean(previous.unsure) === Boolean(range.unsure)
      ) {
        previous.endM = range.endM;
      } else {
        out.push({ ...range });
      }
    }
    return out;
  };

  // Two parallel stretches read as sure at their shared ends, where neither is
  // "alongside" the other. Those slivers belong to the conflict they bound.
  const widened = ranges.map((range, index) => {
    if (range.unsure || !isShort(range)) return range;
    const before = ranges[index - 1];
    const after = ranges[index + 1];
    const bounded =
      (before?.unsure && before.endM === range.startM && sameLimit(before, range)) ||
      (after?.unsure && after.startM === range.endM && sameLimit(after, range));
    return bounded ? { ...range, unsure: true } : range;
  });
  return coalesce(
    coalesce(widened).map((range) => {
      if (!range.unsure || !isShort(range)) return range;
      const { unsure: _dropped, ...sure } = range;
      return sure;
    }),
  );
}

/** One position read along the route while building override ranges. */
interface RouteProbe {
  point: LatLng;
  alongM: number;
  index: number | undefined;
  limitKph: number | undefined;
  rules: VariableSpeedRule[] | undefined;
  unsure: boolean;
  /** Equal keys mean the same limit, certainty and time-dependent rules. */
  key: string;
}

/**
 * Match NVDB speed stretches onto a chosen route, producing the distance ranges
 * where NVDB overrides the base limit. Pure and platform-neutral: the backend
 * feeds it segments read from the server DB, Android from the pack DB.
 *
 * The route is read at least every {@link SAMPLE_GAP_M}, and a change between
 * two readings is bisected to {@link BOUNDARY_RESOLUTION_M}, so a sign on a long
 * straight takes effect where it stands rather than at the next route vertex.
 * Each reading takes the nearest stretch that binds the direction of travel. A
 * reading with none nearby (a gap in NVDB, or off the Norwegian network) yields
 * no override there, so the base limit shows through.
 */
export function nvdbSpeedOverrides(
  routePoints: LatLng[],
  segments: NvdbSpeedSegment[],
  opts: NvdbSpeedOptions = {},
): SpeedLimitOverride[] {
  if (routePoints.length < 2 || segments.length === 0) return [];
  const tolerance = opts.toleranceM ?? DEFAULT_TOLERANCE_M;
  const grid = new SpeedGrid(segments);
  const variable = opts.variable ?? [];
  const variableGrid = variable.length > 0 ? new SpeedGrid(variable) : null;
  // One object split over several road links repeats the same rule, and must
  // not read as a change of rules at each join.
  const ruleIds = variable.map((segment) => JSON.stringify(segment.rule));
  const rulesByKey = new Map<string, VariableSpeedRule[]>();
  const cum = cumulative(routePoints);

  const probe = (
    point: LatLng,
    alongM: number,
    travelDeg: number | null,
    previousIndex: number | undefined,
  ): RouteProbe => {
    const match = grid.matchNear(
      point,
      tolerance,
      travelDeg,
      previousIndex,
      (a, b) => a.limitKph !== b.limitKph,
    );
    if (!match) {
      return {
        point,
        alongM,
        index: undefined,
        limitKph: undefined,
        rules: undefined,
        unsure: false,
        key: '',
      };
    }
    const limitKph = match.segment.limitKph;
    const unsure = match.ambiguous;
    const ids = new Map<string, VariableSpeedRule>();
    for (const idx of variableGrid?.allNear(point, tolerance, travelDeg) ?? []) {
      ids.set(ruleIds[idx]!, variable[idx]!.rule);
    }
    const ruleKey = [...ids.keys()].sort().join('\n');
    let rules: VariableSpeedRule[] | undefined;
    if (ids.size > 0) {
      rules = rulesByKey.get(ruleKey);
      if (!rules) {
        rules = [...ids.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, rule]) => rule);
        rulesByKey.set(ruleKey, rules);
      }
    }
    return {
      point,
      alongM,
      index: match.index,
      limitKph,
      rules,
      unsure,
      key: `${limitKph}|${unsure ? '?' : ''}|${ruleKey}`,
    };
  };

  const probes: RouteProbe[] = [];
  /** Insert readings between `a` and `b` until any change is pinned down. */
  const refine = (a: RouteProbe, b: RouteProbe, travelDeg: number | null): void => {
    if (a.key === b.key || b.alongM - a.alongM <= BOUNDARY_RESOLUTION_M) return;
    const point = {
      lat: (a.point.lat + b.point.lat) / 2,
      lng: (a.point.lng + b.point.lng) / 2,
    };
    const mid = probe(point, (a.alongM + b.alongM) / 2, travelDeg, a.index);
    refine(a, mid, travelDeg);
    probes.push(mid);
    refine(mid, b, travelDeg);
  };

  let previous: RouteProbe | null = null;
  let previousTravel: number | null = null;
  const visit = (point: LatLng, alongM: number, travelDeg: number | null) => {
    const current = probe(point, alongM, travelDeg, previous?.index);
    if (previous) refine(previous, current, previousTravel);
    probes.push(current);
    previous = current;
    previousTravel = travelDeg;
  };
  for (let i = 0; i + 1 < routePoints.length; i++) {
    const a = routePoints[i]!;
    const b = routePoints[i + 1]!;
    const lengthM = cum[i + 1]! - cum[i]!;
    const travelDeg = bearingDeg(a, b);
    const steps = Math.max(1, Math.ceil(lengthM / SAMPLE_GAP_M));
    for (let step = 0; step < steps; step++) {
      const t = step / steps;
      visit(
        { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t },
        cum[i]! + lengthM * t,
        travelDeg,
      );
    }
  }
  const lastIndex = routePoints.length - 1;
  visit(
    routePoints[lastIndex]!,
    cum[lastIndex]!,
    bearingDeg(routePoints[lastIndex - 1]!, routePoints[lastIndex]!),
  );

  const out: SpeedLimitOverride[] = [];
  let run: RouteProbe | null = null;
  const flush = (endM: number) => {
    if (!run || run.limitKph === undefined || endM <= run.alongM) return;
    out.push({
      startM: run.alongM,
      endM,
      limitKph: run.limitKph,
      ...(run.rules ? { variable: run.rules } : {}),
      ...(run.unsure ? { unsure: true } : {}),
    });
  };
  for (const reading of probes) {
    if (run && reading.key === run.key) continue;
    // The road *into* this reading still carried the previous run's limit, so
    // that run ends here and the new one starts here.
    flush(reading.alongM);
    run = reading;
  }
  flush(cum[lastIndex]!);
  return settleUnsure(out);
}

/** The override covering `m`, or null (overrides are sorted, non-overlapping). */
function overrideAt(overrides: SpeedLimitOverride[], m: number): SpeedLimitOverride | null {
  let lo = 0;
  let hi = overrides.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const o = overrides[mid]!;
    if (m < o.startM) hi = mid - 1;
    else if (m >= o.endM) lo = mid + 1;
    else return o;
  }
  return null;
}

/** The base segment covering `m`, or null. */
function segmentAt(segments: RouteEnrichmentSegment[], m: number): RouteEnrichmentSegment | null {
  let lo = 0;
  let hi = segments.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const s = segments[mid]!;
    if (m < s.startM) hi = mid - 1;
    else if (m > s.endM) lo = mid + 1;
    else return s;
  }
  return null;
}

/** Two adjacent enrichment segments carrying identical attributes draw as one. */
function sameAttributes(a: RouteEnrichmentSegment, b: RouteEnrichmentSegment): boolean {
  return (
    a.speedLimitKph === b.speedLimitKph &&
    a.tunnel === b.tunnel &&
    a.roadClass === b.roadClass &&
    a.name === b.name &&
    a.speedLimitUnsure === b.speedLimitUnsure &&
    JSON.stringify(a.variableLimits) === JSON.stringify(b.variableLimits)
  );
}

/**
 * Merge NVDB speed overrides into the base enrichment. Inside an override range
 * the NVDB limit wins — it is the road authority's own register, authoritative
 * where the tile limit is crowd-derived — while every other attribute (tunnel,
 * road class, name) is carried through unchanged. Ranges NVDB covers but the
 * base enrichment does not become speed-only segments, widening roundel
 * coverage without inventing tunnel or class data.
 *
 * The display path is untouched: the result is an ordinary {@link
 * RouteEnrichment}, so `speedLimitKphAt` and friends keep working exactly as
 * before — only the number behind the roundel changes, and only in Norway.
 */
export function applyNvdbSpeedLimits(
  enrichment: RouteEnrichment,
  overrides: SpeedLimitOverride[],
): RouteEnrichment {
  const base = enrichment.segments;
  if (overrides.length === 0) return enrichment;

  // Sweep the union of every base and override boundary; each sub-interval is
  // homogeneous in both base attributes and override limit.
  const bounds = new Set<number>();
  for (const s of base) {
    bounds.add(s.startM);
    bounds.add(s.endM);
  }
  for (const o of overrides) {
    bounds.add(o.startM);
    bounds.add(o.endM);
  }
  const cuts = [...bounds].sort((a, b) => a - b);

  const merged: RouteEnrichmentSegment[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const startM = cuts[i]!;
    const endM = cuts[i + 1]!;
    const mid = (startM + endM) / 2;
    const baseSeg = segmentAt(base, mid);
    const ov = overrideAt(overrides, mid);
    if (!baseSeg && !ov) continue;
    const seg: RouteEnrichmentSegment = baseSeg ? { ...baseSeg, startM, endM } : { startM, endM };
    if (ov) {
      seg.speedLimitKph = ov.limitKph;
      if (ov.variable) seg.variableLimits = ov.variable;
      if (ov.unsure) seg.speedLimitUnsure = true;
    }
    merged.push(seg);
  }

  // Collapse touching segments left identical by the override.
  const coalesced: RouteEnrichmentSegment[] = [];
  for (const seg of merged) {
    const prev = coalesced[coalesced.length - 1];
    if (prev && sameAttributes(prev, seg) && seg.startM <= prev.endM + 1) {
      prev.endM = Math.max(prev.endM, seg.endM);
      continue;
    }
    coalesced.push(seg);
  }
  return { segments: coalesced };
}
