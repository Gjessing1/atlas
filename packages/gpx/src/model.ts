import { drainSteps, simplifyLineSteps, type BBox, type Steps } from '@atlas/core';

/** A single point of a recorded or planned track. */
export interface TrackPoint {
  lat: number;
  lng: number;
  /** Elevation in meters above sea level. */
  ele?: number;
  /** Timestamp in epoch milliseconds. */
  time?: number;
}

/** A standalone named point (GPX `<wpt>`, KML Point placemark). */
export interface Waypoint {
  lat: number;
  lng: number;
  ele?: number;
  name?: string;
  /** Postal/street address for an exported favorite. */
  address?: string;
  /**
   * The saved place's own notes. Exported because a hunting stand's plan — the
   * way it faces, its rose, the walk-in verdict — lives here in sentences, and
   * a GPX that carried only the pin's name would strip the reason it exists
   * (rule: everything exportable).
   */
  notes?: string;
  /** What kind of place it is ("Viewpoint"): a saved place's category, GPX `<type>`. */
  type?: string;
}

/** One point of a planned route (GPX `<rtept>`), named when somebody named it. */
export interface RoutePoint {
  lat: number;
  lng: number;
  ele?: number;
  name?: string;
}

/** Parsed contents of a track file, normalized across GPX/KML/KMZ. */
export interface TrackData {
  name?: string;
  description?: string;
  /** Track segments; routes (`<rte>`) are normalized into segments too. */
  segments: TrackPoint[][];
  waypoints: Waypoint[];
  /**
   * The same line as `segments[0]`, as route points with their names: set when
   * the file *is* one planned route and nothing else. It is what a chart
   * plotter reads and writes, so a boat plan is saved this way and keeps the
   * points that were placed. Written back as `<rte>` instead of a track —
   * never both, or a reader that merges them would sail the line twice.
   */
  route?: RoutePoint[] | undefined;
}

/** Summary statistics for a track, cheap to store alongside it. */
export interface TrackStats {
  /** Total number of track points. */
  points: number;
  distanceM: number;
  ascentM: number;
  descentM: number;
  minEleM?: number;
  maxEleM?: number;
  /** Epoch ms of the first/last timestamped points, when the file has times. */
  startTime?: number;
  endTime?: number;
  durationMs?: number;
}

/** Smallest bounding box containing every point of the track, or null when empty. */
export function trackBounds(data: TrackData): BBox | null {
  let minLat = Infinity;
  let minLng = Infinity;
  let maxLat = -Infinity;
  let maxLng = -Infinity;
  const extend = (p: { lat: number; lng: number }) => {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lng < minLng) minLng = p.lng;
    if (p.lng > maxLng) maxLng = p.lng;
  };
  for (const segment of data.segments) for (const p of segment) extend(p);
  for (const w of data.waypoints) extend(w);
  if (!Number.isFinite(minLat)) return null;
  return { sw: { lat: minLat, lng: minLng }, ne: { lat: maxLat, lng: maxLng } };
}

/**
 * A track's segments as `[lng, lat]` lines for a map source, thinned by
 * `toleranceM` (0 keeps every point). A 1 Hz activity has a point every few
 * metres, and a map holding a few hundred of them at full resolution is what
 * made Android slow; the thinned copy is ink only — stats, profiles and the
 * selected track's own line keep the full geometry.
 */
export function* trackLineSteps(data: TrackData, toleranceM = 0): Steps<number[][][]> {
  const lines: number[][][] = [];
  for (const segment of data.segments) {
    const kept = toleranceM > 0 ? yield* simplifyLineSteps(segment, toleranceM) : segment;
    if (kept.length >= 2) lines.push(kept.map((p) => [p.lng, p.lat]));
  }
  return lines;
}

export const trackLineCoordinates = (data: TrackData, toleranceM = 0): number[][][] =>
  drainSteps(trackLineSteps(data, toleranceM));
