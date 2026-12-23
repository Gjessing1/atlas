/**
 * Public transport around a place: which stops, which way each service goes, and
 * when it next leaves. Also the shape of one run from the boarding platform on.
 *
 * Everything both apps must agree about lives here: how departures are grouped,
 * which few the place card shows, the words for a time, and the map features.
 * The apps only choose how a row looks.
 */
import { decodePolyline, fmtDistanceM, haversineM, type LatLng } from '@atlas/core';

import { norwayClock } from './clock.js';
import type {
  TransitDeparture,
  TransitDepartureStop,
  TransitLine,
  TransitLocation,
  TransitMode,
  TransitQuay,
  TransitSituation,
} from './model.js';

export interface TransitNearbyQuery extends TransitLocation {
  /** How many stops to ask for; the server caps it. */
  stops?: number;
}

export interface TransitNearbyStop {
  stop: TransitDepartureStop;
  departures: TransitDeparture[];
}

export interface TransitNearbyResult {
  /** Closest first; a stop the place itself is comes before all others. */
  stops: TransitNearbyStop[];
  /** Asking for more stops would find more. */
  more: boolean;
}

/** One exact run, boarded at one exact platform. */
export interface TransitServiceQuery {
  serviceJourneyId: string;
  serviceDate?: string;
  quayId?: string;
  stopPosition?: number;
}

export interface TransitServiceCall {
  position: number;
  name: string;
  at: LatLng;
  quay: TransitQuay;
  aimedArrivalMs: number;
  expectedArrivalMs: number;
  aimedDepartureMs: number;
  expectedDepartureMs: number;
  realtime: boolean;
  cancelled: boolean;
  /** False where the vehicle only picks up. */
  alighting: boolean;
  situations: TransitSituation[];
}

export interface TransitServiceRoute {
  serviceJourneyId: string;
  journeyPatternId?: string;
  mode: TransitMode;
  line: TransitLine;
  destination: string;
  /** The boarding stop first, then every stop after it. */
  calls: TransitServiceCall[];
  /**
   * One precision-5 polyline per hop, or null where nobody has published the
   * route. Kept encoded because a long train is 18,000 points.
   */
  shapes: (string | null)[];
}

/** One line in one direction from one stop: a row in every list here. */
export interface TransitServiceEntry {
  key: string;
  stop: TransitDepartureStop;
  line: TransitLine;
  mode: TransitMode;
  destination: string;
  /** Upcoming, in expected order, cancelled ones included. */
  departures: TransitDeparture[];
  /** The first one that runs; null when every one listed is cancelled. */
  next: TransitDeparture | null;
}

export interface TransitStopGroup {
  stop: TransitDepartureStop;
  entries: TransitServiceEntry[];
}

/** What the place card shows before "View all departures". */
export const COMPACT_ENTRIES = 5;
/** Kept a moment after it was due, so a row does not vanish as the bus pulls in. */
const GONE_AFTER_MS = 30_000;
const WALK_M_PER_MIN = 80;
/** Beyond this a second stop has to wait until the nearest one has had its say. */
const SECOND_STOP_M = 700;

/**
 * The service, without the stop. A line number alone is not one: the same number
 * runs both ways, turns short on some runs, and is reused by other operators, so
 * the line id, the direction and the sign on the front all count.
 */
function serviceKey(departure: TransitDeparture): string {
  return [
    departure.line.id ?? `${departure.mode}:${departure.line.publicCode}`,
    departure.direction ?? '',
    departure.destination.trim().toLowerCase(),
  ].join('|');
}

/** Line order as a stop's own sign has it: 2 before 11, both ways together. */
function byLine(a: TransitServiceEntry, b: TransitServiceEntry): number {
  return (
    a.line.publicCode.localeCompare(b.line.publicCode, 'nb', { numeric: true }) ||
    a.key.localeCompare(b.key)
  );
}

/**
 * Departures as rows, grouped by stop, line and direction.
 *
 * The order never depends on the clock. Rows that swap places on a refresh move
 * out from under a finger, and the times already say what leaves first.
 */
export function stopGroups(stops: readonly TransitNearbyStop[], nowMs: number): TransitStopGroup[] {
  return stops.map(({ stop, departures }) => {
    const byKey = new Map<string, TransitServiceEntry>();
    for (const departure of departures) {
      if (departure.expectedDepartureMs < nowMs - GONE_AFTER_MS) continue;
      const key = `${stop.id}|${serviceKey(departure)}`;
      const entry = byKey.get(key);
      if (entry) {
        entry.departures.push(departure);
        if (!departure.cancelled) entry.next ??= departure;
        continue;
      }
      byKey.set(key, {
        key,
        stop,
        line: departure.line,
        mode: departure.mode,
        destination: departure.destination,
        departures: [departure],
        next: departure.cancelled ? null : departure,
      });
    }
    return { stop, entries: [...byKey.values()].sort(byLine) };
  });
}

/**
 * The few rows the place card has room for.
 *
 * A service calling at several stops is offered from the closest one only. The
 * nearest stop gets three rows before the next one is heard, so a busy
 * interchange does not hide the tram round the corner. `keep` holds the rows
 * already on screen: soonest-first would otherwise reshuffle the card each time
 * something leaves.
 */
export function pickServiceEntries(
  groups: readonly TransitStopGroup[],
  limit = COMPACT_ENTRIES,
  keep: readonly string[] = [],
): TransitStopGroup[] {
  const seen = new Set<string>();
  const offered = groups.map(({ stop, entries }, index) => ({
    index,
    near: index === 0 || (stop.distanceM ?? 0) <= SECOND_STOP_M,
    entries: entries
      .filter((entry) => {
        const service = entry.key.slice(stop.id.length);
        if (!entry.next || seen.has(service)) return false;
        seen.add(service);
        return true;
      })
      .sort((a, b) => a.next!.expectedDepartureMs - b.next!.expectedDepartureMs),
  }));
  const first = offered.findIndex(({ entries }) => entries.length > 0);
  const picked = new Set<string>();
  const add = (entries: readonly TransitServiceEntry[]) => {
    for (const entry of entries) if (picked.size < limit) picked.add(entry.key);
  };
  add(offered.flatMap(({ entries }) => entries.filter(({ key }) => keep.includes(key))));
  for (const { index, near, entries } of offered) {
    if (index !== first && !near) continue;
    const room = (index === first ? 3 : 2) - entries.filter(({ key }) => picked.has(key)).length;
    add(entries.filter(({ key }) => !picked.has(key)).slice(0, Math.max(0, room)));
  }
  for (const { entries } of offered) add(entries);
  return groups
    .map(({ stop, entries }) => ({ stop, entries: entries.filter(({ key }) => picked.has(key)) }))
    .filter(({ entries }) => entries.length > 0);
}

/** "Now", "4 min", and past an hour the clock, which is easier to plan with. */
export function departureInLabel(expectedMs: number, nowMs: number): string {
  const minutes = Math.floor((expectedMs - nowMs) / 60_000);
  if (minutes < 1) return 'Now';
  return minutes < 60 ? `${minutes} min` : norwayClock(expectedMs);
}

/** The ones after the next, as "then 12, 22 min"; null when there are none. */
export function laterDeparturesLabel(
  entry: TransitServiceEntry,
  nowMs: number,
  limit = 3,
): string | null {
  const later = entry.departures
    .filter((departure) => !departure.cancelled && departure !== entry.next)
    .slice(0, limit)
    .map((departure) => departureInLabel(departure.expectedDepartureMs, nowMs));
  if (later.length === 0) return null;
  // One unit for a run of minutes: "12, 22 min", not "12 min, 22 min".
  const text = later
    .map((label, index) =>
      label.endsWith(' min') && later[index + 1]?.endsWith(' min') ? label.slice(0, -4) : label,
    )
    .join(', ');
  return `then ${text}`;
}

/** Whether the time is a live prediction. A board that stopped updating has none. */
export function departureIsLive(departure: TransitDeparture, stale = false): boolean {
  return departure.realtime && !departure.predictionInaccurate && !departure.cancelled && !stale;
}

/** An estimate from the walking distance, never zero. */
export function walkMinutes(distanceM: number): number {
  return Math.max(1, Math.ceil(distanceM / WALK_M_PER_MIN));
}

/** "199 m · 3 min walk"; null for a stop the place itself is. */
export function stopWalkLabel(stop: TransitDepartureStop): string | null {
  if (stop.distanceM === undefined || stop.distanceM < 15) return null;
  return `${fmtDistanceM(stop.distanceM)} · ${walkMinutes(stop.distanceM)} min walk`;
}

export interface TransitNotice {
  key: string;
  situation: TransitSituation;
  /** Worth the warning colour; otherwise planned work or plain information. */
  active: boolean;
}

/** Each notice once, however many departures repeat it, the urgent ones first. */
export function transitNotices(
  sources: readonly { situations: readonly TransitSituation[] }[],
): TransitNotice[] {
  const byKey = new Map<string, TransitNotice>();
  for (const situation of sources.flatMap((source) => source.situations)) {
    const key = situation.id ?? situation.summary;
    if (byKey.has(key)) continue;
    const active =
      situation.severity === 'severe' || (!situation.planned && situation.severity !== 'info');
    byKey.set(key, { key, situation, active });
  }
  return [...byKey.values()].sort((a, b) => Number(b.active) - Number(a.active));
}

/** What a screen reader says for a row, where the eye gets colour and position. */
export function serviceEntryLabel(
  entry: TransitServiceEntry,
  nowMs: number,
  stale = false,
): string {
  const { next } = entry;
  const spoken = next ? departureInLabel(next.expectedDepartureMs, nowMs) : 'cancelled';
  const notices = transitNotices(entry.departures);
  return [
    `Line ${entry.line.publicCode} towards ${entry.destination}`,
    next?.quay.publicCode ? `platform ${next.quay.publicCode}` : null,
    next ? `${spoken}, ${departureIsLive(next, stale) ? 'live' : 'scheduled'}` : spoken,
    laterDeparturesLabel(entry, nowMs),
    notices.length > 0 ? 'has a service notice' : null,
  ]
    .filter(Boolean)
    .join(', ');
}

/** The one line under a list that says how far the times can be trusted. */
export function nearbyStatusLabel(updatedMs: number | null, stale: boolean): string {
  if (updatedMs === null) return 'Entur';
  const at = norwayClock(updatedMs);
  return stale
    ? `Could not update. Scheduled times from ${at}, Entur`
    : `Green times are live. Entur, checked ${at}`;
}

/* ---- the route on the map ---- */

export const SERVICE_FALLBACK_COLOUR = '#7048c9';

export interface TransitWalk {
  points: LatLng[];
  distanceM: number;
  timeMs: number;
}

export interface ServiceRouteView {
  colour: string;
  /** Where to board. Known from the departure before the run itself has loaded. */
  boarding: LatLng | null;
  /** The sign at that platform, written on its marker. */
  platform?: string;
  route: TransitServiceRoute | null;
  walk: TransitWalk | null;
  /** The chosen stop, as an index into `route.calls`. */
  selected: number | null;
}

type RouteFeature = {
  type: 'Feature';
  properties: Record<string, string | number | boolean>;
  geometry:
    | { type: 'LineString'; coordinates: [number, number][] }
    | { type: 'Point'; coordinates: [number, number] };
};

const at = ({ lat, lng }: LatLng): [number, number] => [lng, lat];

/** The published route as unbroken stretches; a hop without a shape ends one. */
export function serviceRouteLines(route: TransitServiceRoute): LatLng[][] {
  const lines: LatLng[][] = [];
  let open: LatLng[] | null = null;
  for (const shape of route.shapes) {
    if (!shape) {
      open = null;
      continue;
    }
    const points = decodePolyline(shape, 5).map(([lat, lng]) => ({ lat, lng }));
    if (open) open.push(...points);
    else lines.push((open = points));
  }
  return lines.filter((line) => line.length > 1);
}

/**
 * Everything the route view draws, as one collection told apart by `kind`:
 * `walk`, `ride`, `stop`, `board`. Direction comes from the ride's point order.
 */
export function serviceRouteFeatures(view: ServiceRouteView): {
  type: 'FeatureCollection';
  features: RouteFeature[];
} {
  const { colour, route, walk, boarding, selected } = view;
  const features: RouteFeature[] = [];
  const line = (kind: string, points: readonly LatLng[]) =>
    features.push({
      type: 'Feature',
      properties: { kind, colour },
      geometry: { type: 'LineString', coordinates: points.map(at) },
    });
  if (walk && walk.points.length > 1) line('walk', walk.points);
  if (route) for (const points of serviceRouteLines(route)) line('ride', points);
  route?.calls.forEach((call, index) => {
    if (index === 0) return;
    features.push({
      type: 'Feature',
      properties: {
        kind: 'stop',
        colour,
        index,
        name: call.name,
        selected: index === selected,
        last: index === route.calls.length - 1,
      },
      geometry: { type: 'Point', coordinates: at(call.at) },
    });
  });
  const board = route?.calls[0]?.at ?? boarding;
  if (board) {
    features.push({
      type: 'Feature',
      properties: {
        kind: 'board',
        colour,
        index: 0,
        name: route?.calls[0]?.name ?? '',
        platform: route?.calls[0]?.quay.publicCode ?? view.platform ?? '',
        selected: selected === 0,
      },
      geometry: { type: 'Point', coordinates: at(board) },
    });
  }
  return { type: 'FeatureCollection', features };
}

const ONWARD_M = 3000;

/**
 * What the camera should hold. At first the walk, the platform and the next few
 * stops: a train to the far side of the country framed whole would hide where to
 * board it. `whole` is the run to its end.
 */
export function serviceRouteFrame(
  place: LatLng,
  view: ServiceRouteView,
  whole = false,
): { west: number; south: number; east: number; north: number } {
  const board = view.route?.calls[0]?.at ?? view.boarding;
  const points: LatLng[] = [place, ...(view.walk?.points ?? [])];
  if (board) points.push(board);
  view.route?.calls.slice(1).forEach((call, index) => {
    if (whole || index === 0 || (board && haversineM(board, call.at) <= ONWARD_M)) {
      points.push(call.at);
    }
  });
  if (whole && view.route) points.push(...serviceRouteLines(view.route).flat());
  // Folded, not spread: a long run has more points than a call has arguments.
  return points.reduce(
    (box, { lat, lng }) => ({
      west: Math.min(box.west, lng),
      south: Math.min(box.south, lat),
      east: Math.max(box.east, lng),
      north: Math.max(box.north, lat),
    }),
    { west: Infinity, south: Infinity, east: -Infinity, north: -Infinity },
  );
}
