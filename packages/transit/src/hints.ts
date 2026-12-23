/**
 * Which way a departure goes, and what it passes on the way: the arrow and the
 * "Via …" on a departure row.
 *
 * Both come from the run's journey pattern (its stops and published line), which
 * changes with the timetable rather than the minute, so the backend looks patterns
 * and stops up beside the board and keeps them.
 */
import { bearingDeg, decodePolyline, haversineM, type LatLng } from '@atlas/core';

import { isSurveyed, publishedShape, toPosition, TransitError } from './entur.js';
import type { TransitDeparture } from './model.js';
import type { TransitNearbyResult } from './nearby.js';

/** One stopping pattern, reduced to what a row can use. */
export interface TransitPattern {
  id: string;
  stops: {
    name: string;
    at: LatLng;
    /** The stop, and the interchange it is part of. */
    stopId: string;
    placeId: string;
    /** What the operators' own interchange priority adds to its score. */
    priority: number;
    /** Degrees from north in which a run leaves it; null at the end of the line. */
    heading: number | null;
  }[];
}

/** How well connected a place is; a bigger number is a bigger interchange. */
export type TransitHubScore = (placeId: string) => number | undefined;

/**
 * How far along the line the arrow points. Past the turn out of a terminal or round
 * the block, and still about this street rather than the far end of the line.
 */
const HEADING_M = 500;
/** Trains leave stations on long curves, and nothing about them is about a street. */
const RAIL_HEADING_M = 2000;
/** A run that ends closer than this has no direction worth an arrow. */
const MIN_HEADING_M = 100;

const VIA_STOPS = 2;
/** From this score a stop is somewhere people know without living there. */
const HUB_SCORE = 10;
/** Past this many lines, more of them no longer make a place better known. */
const MAX_LINES = 20;
const NAMED_HUB = /stasjon|terminal|lufthavn|sykehus|sjukehus/i;
/** Two stops this close are one place to a traveller. */
const SAME_PLACE_M = 400;

type Wire = Record<string, unknown>;
const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const list = (value: unknown): Wire[] => (Array.isArray(value) ? (value as Wire[]) : []);

/** The patterns on a board, each with a run that can be asked about it. */
export function nearbyPatterns(result: TransitNearbyResult): Map<string, string> {
  const wanted = new Map<string, string>();
  for (const { journeyPatternId, serviceJourneyId } of result.stops.flatMap((s) => s.departures)) {
    if (journeyPatternId && serviceJourneyId) wanted.set(journeyPatternId, serviceJourneyId);
  }
  return wanted;
}

/** Entur has no query for a pattern by id, so each is reached through one of its runs. */
export function buildEnturPatternsRequest(serviceJourneyIds: readonly string[]): {
  query: string;
  variables: Record<string, unknown>;
} {
  const names = serviceJourneyIds.map((_, index) => `$j${index}:String!`);
  const fields = serviceJourneyIds.map(
    (_, index) => `j${index}:serviceJourney(id:$j${index}){...P}`,
  );
  return {
    query: `query Patterns(${names.join(',')}){${fields.join(' ')}}
fragment P on ServiceJourney{ transportMode journeyPattern{ id
 quays{ latitude longitude stopPlace{ id name stopInterchangePriority parent{id name} } }
 stopToStopGeometries{ pointsOnLink{length points} }
}}`,
    variables: Object.fromEntries(serviceJourneyIds.map((id, index) => [`j${index}`, id])),
  };
}

function dataOf(body: unknown, otherwise: string): Wire {
  const root = body as { errors?: { message?: unknown }[]; data?: Wire | null } | null;
  // One run that is gone fails its own field; the rest of the answer still counts.
  if (!root?.data && Array.isArray(root?.errors) && root.errors.length > 0) {
    throw new TransitError(text(root.errors[0]?.message) || otherwise);
  }
  return root?.data ?? {};
}

export function parseEnturPatternsResponse(body: unknown): TransitPattern[] {
  return Object.values(dataOf(body, 'route pattern lookup error')).flatMap((wire) => {
    const journey = wire as Wire | null;
    const pattern = journey?.journeyPattern as Wire | null | undefined;
    const quays = list(pattern?.quays);
    const at = quays.map(toPosition);
    const links = list(pattern?.stopToStopGeometries);
    const surveyed = links.length === quays.length - 1 && isSurveyed(links);
    const hops = quays.slice(0, -1).map((_, index) => {
      const shape = publishedShape(links[index], surveyed, at[index], at[index + 1]);
      return shape ? decodePolyline(shape, 5).map(([lat, lng]) => ({ lat, lng })) : [];
    });
    const reach = journey?.transportMode === 'rail' ? RAIL_HEADING_M : HEADING_M;
    const stops = quays.flatMap((quay, index) => {
      const position = at[index];
      const place = quay.stopPlace as Wire | null | undefined;
      const parent = place?.parent as Wire | null | undefined;
      const stopId = text(place?.id);
      if (!position || !stopId) return [];
      const priority = place?.stopInterchangePriority;
      return [
        {
          name: text(parent?.name) || text(place?.name),
          at: position,
          stopId,
          placeId: text(parent?.id) || stopId,
          priority: priority === 'preferred' ? 10 : priority === 'recommended' ? 6 : 0,
          heading: headingFrom(at, hops, index, reach),
        },
      ];
    });
    // Positions index into the whole list, so one with a gap cannot be used at all.
    const whole = text(pattern?.id) !== '' && stops.length > 1 && stops.length === quays.length;
    return whole ? [{ id: text(pattern?.id), stops }] : [];
  });
}

/**
 * The way a run leaves a stop, along its line or failing that by its next stops.
 * Never by where it ends: a line that starts out west can finish in the east.
 */
function headingFrom(
  stops: readonly (LatLng | undefined)[],
  hops: readonly (readonly LatLng[])[],
  position: number,
  reach: number,
): number | null {
  const from = stops[position];
  if (!from) return null;
  let end = from;
  for (let hop = position; hop < hops.length; hop++) {
    for (end of [...hops[hop]!, stops[hop + 1] ?? end]) {
      if (haversineM(from, end) >= reach) return bearingDeg(from, end);
    }
  }
  return haversineM(from, end) >= MIN_HEADING_M ? bearingDeg(from, end) : null;
}

export function buildEnturHubsRequest(placeIds: readonly string[]): {
  query: string;
  variables: Record<string, unknown>;
} {
  return {
    query: `query Hubs($ids:[String]!){ stopPlaces(ids:$ids){ id name quays{ lines{id} } } }`,
    variables: { ids: [...placeIds] },
  };
}

/**
 * A score per stop. The number of lines calling there says most: ordinary stops
 * have one to seven, Lysaker 48 (measured 2026-12-23).
 */
export function parseEnturHubsResponse(body: unknown): Map<string, number> {
  const scores = new Map<string, number>();
  for (const stop of list(dataOf(body, 'stop lookup error').stopPlaces)) {
    if (!stop || !text(stop.id)) continue;
    const lines = new Set(list(stop.quays).flatMap((quay) => list(quay.lines).map(({ id }) => id)));
    scores.set(
      text(stop.id),
      Math.min(lines.size, MAX_LINES) + (NAMED_HUB.test(text(stop.name)) ? 8 : 0),
    );
  }
  return scores;
}

/** "Lierbyen bussterminal" and "Lierbyen" are one place on a sign. */
const signName = (name: string) =>
  name
    .toLowerCase()
    .replace(/\s+(stasjon|skysstasjon|bussterminal|busstasjon|terminal|t)$/, '')
    .trim();

/**
 * One or two stops that say which way round a run goes. The places with the most
 * lines win, in the order they are passed. With none on the way, the one best
 * connected stop still beats saying nothing. The end of the line is left out, and so
 * is any place the sign already names.
 */
export function viaStops(
  { stops }: TransitPattern,
  position: number,
  departure: Pick<TransitDeparture, 'destination' | 'mode'>,
  hubScore: TransitHubScore,
): string[] {
  const sign = departure.destination.toLowerCase();
  const known = new Set([stops[position]?.placeId, stops.at(-1)?.placeId]);
  const passed = stops
    .map((stop, index) => ({
      ...stop,
      index,
      score: (hubScore(stop.placeId) ?? 0) + stop.priority,
    }))
    .slice(position + 1, -1)
    .filter((stop) => {
      if (stop.score === 0 || known.has(stop.placeId)) return false;
      known.add(stop.placeId);
      return !sign.includes(signName(stop.name));
    })
    .sort((a, b) => b.score - a.score || a.index - b.index);
  const chosen: typeof passed = [];
  const apart = (a: (typeof passed)[number], b: (typeof passed)[number]) =>
    haversineM(a.at, b.at) > SAME_PLACE_M &&
    !a.name.startsWith(b.name) &&
    !b.name.startsWith(a.name);
  for (const stop of passed) {
    if (chosen.length === VIA_STOPS) break;
    if (chosen.length > 0 && stop.score < HUB_SCORE) break;
    if (chosen.every((other) => apart(other, stop))) chosen.push(stop);
  }
  return chosen
    .sort((a, b) => a.index - b.index)
    .map(({ name }) => (departure.mode === 'rail' ? name.replace(/ stasjon$/, '') : name));
}

/**
 * The board with an arrow and a via on every departure whose pattern is known. One
 * that is not, or that does not name the boarding stop where the departure says it
 * is, leaves the row without either rather than with a guess.
 */
export function withRouteHints(
  result: TransitNearbyResult,
  patternOf: (id: string) => TransitPattern | undefined,
  hubScore: TransitHubScore,
): TransitNearbyResult {
  return {
    ...result,
    stops: result.stops.map(({ stop, departures }) => ({
      stop,
      departures: departures.map((departure) => {
        const { journeyPatternId, stopPosition } = departure;
        const pattern = journeyPatternId ? patternOf(journeyPatternId) : undefined;
        const boarding = stopPosition === undefined ? undefined : pattern?.stops[stopPosition];
        if (!pattern || stopPosition === undefined || !boarding) return departure;
        if (boarding.stopId !== stop.id && boarding.placeId !== stop.id) return departure;
        const via = viaStops(pattern, stopPosition, departure, hubScore);
        return {
          ...departure,
          ...(boarding.heading === null ? {} : { heading: Math.round(boarding.heading) % 360 }),
          ...(via.length > 0 ? { via } : {}),
        };
      }),
    })),
  };
}
