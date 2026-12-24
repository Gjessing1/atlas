import { tr } from '@atlas/core';
import type { LatLng } from '@atlas/core';

import type { TransitWeekday } from './clock.js';

/**
 * Public transport is a *travel mode*, not a fifth `RoutingProfile`, and this
 * file is where that decision lives. A transit journey is an ordered set of
 * timed legs alternating walk and ride — "walk 5 min to Bondi, board the 280 at
 * quay C 07:42, alight Asker 08:01, walk to track 3, R14 to Nationaltheatret" —
 * and none of that survives a `RoutePath`, which holds one geometry and one
 * duration. Three further properties separate it from routing proper:
 *
 *  - **Timetable-bound.** Every other profile answers "how do I get there".
 *    This one answers "how do I get there *leaving at 07:30*", and the answer
 *    expires. Times, not distances, are the primary quantity.
 *  - **Online-only** — a genuine, deliberate exception to Atlas's offline-first
 *    rule. A cached timetable is a lie the moment a bus is cancelled, so the
 *    absence of network must be *stated* by the UI, never papered over.
 *  - **Norway-only**, because Entur is a national planner. Per the NVDB
 *    precedent every such feature needs a defined non-Norway behaviour; here
 *    it is `transitCoverage()` below — the mode is offered only where it can
 *    answer, and is otherwise absent rather than shown-and-failing.
 */

/**
 * How a leg is travelled. `foot` is the walk to, from and between stops; the
 * rest are Entur transport modes folded into the set Atlas renders an icon for.
 * Unrecognised wire values become `unknown` rather than being dropped — a leg
 * with no icon still has a departure time worth showing.
 */
export type TransitMode =
  | 'foot'
  | 'bicycle'
  | 'bike_rental'
  | 'bus'
  | 'coach'
  | 'tram'
  | 'metro'
  | 'rail'
  | 'water'
  | 'air'
  | 'funicular'
  | 'cableway'
  | 'unknown';

/** Modes that are ridden rather than walked — the legs that carry a line and a quay. */
export function isRideMode(mode: TransitMode): boolean {
  return mode !== 'foot' && mode !== 'bicycle' && mode !== 'bike_rental';
}

/** How the traveller reaches, leaves and transfers around public transport. */
export type TransitAccessMode = 'foot' | 'bicycle' | 'bike_rental';

/**
 * Account-synced journey-planner preferences. These are domain values rather
 * than Entur field names so a second planner can map the same intent later.
 */
export interface TransitPreferences {
  accessMode: TransitAccessMode;
  walkSpeedMps: number;
  walkReluctance: number;
  transferSlackSeconds: number;
  maximumTransfers: number;
  bikeSpeedMps: number;
  bikeReluctance: number;
  bikeOptimisation: 'quick' | 'safe' | 'flat';
  /** Empty accepts every city-bike network published by the planner. */
  bikeRentalNetworks: readonly string[];
}

/**
 * A boarding or alighting point. `quay` is the specific platform/track/stand —
 * the part travellers actually need ("track 3"), and the part most journey
 * planners bury. Absent for walk-leg endpoints that are just coordinates.
 */
export interface TransitPlace {
  /** Stop place name, e.g. `"Asker stasjon"`. Origin/destination legs use the query's own label. */
  name: string;
  position: LatLng;
  quay?: TransitQuay;
}

/** A platform, track or bus stand within a stop place. */
export interface TransitQuay {
  /** Stable NSR id, e.g. `"NSR:Quay:11234"` — safe to persist and re-query. */
  id?: string;
  /** What the sign says: `"2"`, `"3"`, `"C"`. The only part worth rendering large. */
  publicCode?: string;
  name?: string;
  /** Where the platform itself is. Only the nearby and route views ask for it. */
  position?: LatLng;
}

/** The service being ridden. */
export interface TransitLine {
  /**
   * Entur's line id, e.g. `"RUT:Line:280"` — the only unambiguous name a line
   * has, and what a saved commute filters on. Absent only when the wire omitted
   * it.
   */
  id?: string;
  /** What the traveller calls it and what is on the front of the vehicle: `"280"`, `"R14"`. */
  publicCode: string;
  /** Full line name, e.g. `"Asker-Oslo S-Kongsvinger"`. */
  name?: string;
  /** Operating authority, e.g. `"Ruter"`, `"Vy"`. */
  operator?: string;
  /** Where the vehicle is headed — disambiguates direction at a two-way stop. */
  headsign?: string;
  /** Official line colour as `#RRGGBB` (Entur sends it bare; normalised here). */
  colour?: string;
  /** Legible foreground for `colour`, also `#RRGGBB`. */
  textColour?: string;
}

/**
 * A line as something a user can *pick*, rather than type.
 *
 * The identity is `id`. A `publicCode` is not a line: probed on 2026-07-30,
 * `lines(publicCode:"280")` returns three — `RUT:Line:280` (Asker–Dikemark),
 * `TRO:Line:1_280` (Harstad) and `FIN:Line:6280` (Nuorgam–Tana bru) — and the
 * "71" calling at Engelsrud is `BRA:Line:4_6071`, not the Ruter 71 anyone would
 * guess. So a saved commute stores ids and shows codes, and the code is display
 * only: it can be re-labelled by an operator without breaking the filter.
 */
export interface TransitLineRef {
  /** `"RUT:Line:280"`. Stable, and what `filters` on the wire takes. */
  id: string;
  /** `"280"`, `"RE10"` — how it is labelled everywhere a human reads it. */
  publicCode: string;
  mode: TransitMode;
  /**
   * The line's own name, which in Norway is its corridor:
   * `"Asker - Dikemark - Heggedal"`. The picker's second line of text — it is
   * what tells two lines sharing a code apart.
   */
  name?: string;
  operator?: string;
  /**
   * Where a *particular* departure on it was headed. Only ever from a
   * departure's `destinationDisplay`: a line's own `journeyPatterns` are not
   * reliably named — Ruter publishes `"Dikemark-Asker stasjon"`, Brakar
   * publishes `"2-1x"` — so there is no honest per-line direction label, and a
   * board that needs one reads it off the calls.
   */
  towards?: string;
}

/** Every line calling at one stop, for a picker that offers only real services. */
export interface TransitStopLines {
  stop: TransitDepartureStop | null;
  lines: TransitLineRef[];
}

/**
 * Lines a journey may and may not be built from, as ids on the wire.
 *
 * Measured against Entur's `trip(filters:)` on 2026-07-30, because the
 * semantics are not what the field names suggest:
 *  - `select` is **not** "contains one of these". *Every* ride leg must match:
 *    selecting only `RUT:Line:280` on Engelsrud → Nationaltheatret answers
 *    `noTransitConnection`, because the train at the other end is not in the
 *    list. That is exactly the allow-list a commute wants, but it means an
 *    incomplete selection returns nothing rather than something partial.
 *  - `exclude` (`not:` on the wire) composes with it: select the bus plus all
 *    five rail lines and exclude `VYG:Line:R13`, and the R13 journeys vanish
 *    while the rest stay.
 */
export interface TransitLineFilter {
  select?: readonly string[];
  exclude?: readonly string[];
}

/**
 * How badly a disruption bites. Entur's `Severity` enum has eight values, most
 * of which no operator distinguishes in practice; they are folded into the
 * three a traveller acts on differently — read later, read now, this journey
 * may not happen.
 */
export type TransitSeverity = 'info' | 'warning' | 'severe';

/**
 * A disruption notice attached to a leg: cancelled trains, replacement buses,
 * a closed platform. Entur carries these on every ride leg and Atlas ignored
 * them until now, which is the worst failure mode a journey planner has — a
 * confident departure time for a service that has been cancelled since
 * midnight. `summary` is the headline; `advice` is what the operator wants you
 * to *do*, and is usually the only actionable sentence.
 */
export interface TransitSituation {
  /** Entur's situation number, stable enough to dedupe repeats across legs. */
  id?: string;
  summary: string;
  description?: string;
  advice?: string;
  severity: TransitSeverity;
  /**
   * Entur's `reportType: general` — engineering work announced weeks ahead
   * rather than something that has just happened (`incident`). The distinction
   * is the traveller's: a planned closure is read once and remembered, an
   * incident is read now. It is also the *only* classification the wire
   * carries; see `commuteDisruption` for what that does and does not allow.
   */
  planned?: boolean;
  /** Operator's own page about the disruption, when they published one. */
  url?: string;
}

/** How a bookable service is booked, in the words a traveller needs. */
export type TransitBookingMethod = 'callDriver' | 'callOffice' | 'online' | 'phoneAtStop' | 'text';

/**
 * Booking requirements for flexible transport — Norway's `bestillingstransport`,
 * where the bus only runs if someone rings ahead. Rendering such a leg as an
 * ordinary departure is a promise the timetable cannot keep: turn up at the
 * stop without booking and nothing comes. Present only on legs that need it.
 */
export interface TransitBooking {
  methods: TransitBookingMethod[];
  /** Free-text instructions from the operator. */
  note?: string;
  phone?: string;
  url?: string;
  /** Latest clock time a booking is accepted, e.g. `"14:00"`. */
  latestTime?: string;
  /** How many days before departure `latestTime` refers to; 0 means same day. */
  latestDayOffset?: number;
}

/** One leg of a journey: a walk, or a ride on one vehicle. */
export interface TransitLeg {
  mode: TransitMode;
  distanceM: number;
  durationMs: number;
  /**
   * Timetabled and real-time-adjusted departure/arrival, both epoch ms. They
   * are equal when nothing is known to be off schedule; the difference is the
   * delay, which is why both are kept rather than collapsed to one.
   */
  aimedStartMs: number;
  expectedStartMs: number;
  aimedEndMs: number;
  expectedEndMs: number;
  /** True when `expected*` is backed by a live feed rather than just echoing the timetable. */
  realtime: boolean;
  /** Entur warns that the live departure prediction is too uncertain to trust precisely. */
  startPredictionInaccurate?: boolean;
  /** The same warning for the arrival prediction at the end of this leg. */
  endPredictionInaccurate?: boolean;
  /**
   * When the vehicle *actually* left and arrived — the operator's own record of
   * a departure that has already happened, not a prediction about one that has
   * not.
   *
   * This is the one fact that tells "the bus has gone" apart from "the bus is
   * two minutes late", and it is published rather than sensed, which is why the
   * v2 widget's state ladder (TRANSIT.md §W2, tier 2) rests on it instead of on
   * a location permission. Absent until the event happens, and absent for good
   * on a service with no live feed — every reader must fall back to the clock.
   *
   * Measured before it was scoped, as TRANSIT.md §W2 asks: past calls at Jernbanetorget on
   * 2026-08-27 carried it on 20/20 Ruter buses, 9/9 trams and 11/11 metros, and
   * at Oslo S on 27/28 Vy trains — and a `trip()` asked with a `dateTime` in the
   * past returns the departed journey with both fields set (the 280 that left
   * Engelsrud at 22:44:24 and reached Asker at 23:02:00), which is what makes a
   * committed journey re-readable after it has left.
   */
  actualStartMs?: number;
  actualEndMs?: number;
  from: TransitPlace;
  to: TransitPlace;
  /**
   * The operator has cancelled the departure this leg boards. Rare in a journey
   * answer — the planner normally stops offering a cancelled service rather than
   * returning it — but not impossible while the cancellation is still
   * propagating, and a board that renders it as an ordinary departure is the one
   * failure a journey planner must not have.
   */
  cancelled?: boolean;
  /**
   * This leg is a *replacement* for the service the timetable names — Entur's
   * `railReplacementBus` / `replacementRailService` submodes, the bus that turns
   * up where a train was booked. Kept as its own flag rather than folded into
   * `mode`: the leg genuinely is a bus, and the news is that it was meant to be
   * a train.
   */
  replacement?: boolean;
  /** Present on ride legs only. */
  line?: TransitLine;
  /** Stops passed through without a change — for an expandable "12 stops" row. */
  intermediateStops: TransitPlace[];
  /** Leg geometry, for drawing the journey on the map. */
  points: LatLng[];
  /** Live disruption notices for this leg; empty when the service is running normally. */
  situations: TransitSituation[];
  /** Present only when the leg must be booked in advance to run at all. */
  booking?: TransitBooking;
}

/** The worst severity anywhere in a journey — what a summary row should warn at. */
export function tripSeverity(trip: TransitTrip): TransitSeverity | null {
  const rank: Record<TransitSeverity, number> = { info: 0, warning: 1, severe: 2 };
  let worst: TransitSeverity | null = null;
  for (const leg of trip.legs) {
    for (const situation of leg.situations) {
      if (!worst || rank[situation.severity] > rank[worst]) worst = situation.severity;
    }
  }
  return worst;
}

/** Whether any leg has to be booked ahead — a journey-level caveat, not a leg detail. */
export function tripNeedsBooking(trip: TransitTrip): boolean {
  return trip.legs.some((leg) => leg.booking !== undefined);
}

/** One complete door-to-door journey option. */
export interface TransitTrip {
  /** Epoch ms, real-time adjusted — when the traveller must actually leave. */
  startMs: number;
  endMs: number;
  durationMs: number;
  /** Total metres on foot across all walk legs — the number that decides comfort. */
  walkDistanceM: number;
  /**
   * Grams of CO₂ per passenger for the whole journey, when the planner can
   * account for every service on it. Absent means "not known", never "none":
   * only a figure the operator data actually supports is worth quoting next to
   * a mode comparison that a car would otherwise win by feel.
   */
  co2Grams?: number;
  legs: TransitLeg[];
}

/** West/south/east/north extent used to frame a journey on either map. */
export type TransitTripBounds = [west: number, south: number, east: number, north: number];

/**
 * Bounds of every leg geometry, falling back to the named leg endpoints when
 * a planner omits a shape. The fallback keeps “Show on map” useful for sparse
 * timetable answers without inventing a route line that was never supplied.
 */
export function transitTripBounds(trip: TransitTrip): TransitTripBounds | null {
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const leg of trip.legs) {
    const points = leg.points.length > 0 ? leg.points : [leg.from.position, leg.to.position];
    for (const point of points) {
      west = Math.min(west, point.lng);
      south = Math.min(south, point.lat);
      east = Math.max(east, point.lng);
      north = Math.max(north, point.lat);
    }
  }
  return Number.isFinite(west) && west !== east && south !== north
    ? [west, south, east, north]
    : null;
}

/** Departure delay against the timetable, in ms. Negative means running early. */
export function legDelayMs(leg: TransitLeg): number {
  return leg.expectedStartMs - leg.aimedStartMs;
}

/** Number of vehicle changes — ride legs minus one, and 0 for an all-walk trip. */
export function transferCount(trip: TransitTrip): number {
  const rides = trip.legs.filter((leg) => isRideMode(leg.mode)).length;
  return rides > 0 ? rides - 1 : 0;
}

/**
 * The line codes in ride order, e.g. `["280", "R14"]` — the one-line summary a
 * result list leads with, because it is how people describe the journey to
 * themselves.
 */
export function tripLineCodes(trip: TransitTrip): string[] {
  return trip.legs.flatMap((leg) => (leg.line ? [leg.line.publicCode] : []));
}

/**
 * One end of a journey. Coordinates are always retained for coverage checks,
 * map framing and a safe fallback; `stopId` pins the query to the exact NSR
 * StopPlace selected in Entur search instead of re-snapping that coordinate.
 */
export interface TransitLocation extends LatLng {
  stopId?: string;
}

/**
 * One departure shown on a stop board. This deliberately reuses the same line,
 * quay and disruption models as a ride leg: "R14 to Kongsvinger, platform 2,
 * six minutes late" must mean the same thing before and after a destination is
 * chosen.
 */
export interface TransitDeparture {
  /** Stable-enough row identity: service journey + quay + aimed departure. */
  id: string;
  mode: TransitMode;
  aimedDepartureMs: number;
  expectedDepartureMs: number;
  realtime: boolean;
  /** The live feed exists, but Entur considers this prediction inaccurate. */
  predictionInaccurate?: boolean;
  cancelled: boolean;
  destination: string;
  line: TransitLine;
  quay: TransitQuay;
  situations: TransitSituation[];
  /**
   * What the route view needs to ask for this exact run. The service date is not
   * the calendar date: a 00:20 departure belongs to the day before.
   */
  serviceJourneyId?: string;
  serviceDate?: string;
  /** Which call of the run this is; a loop can call at one platform twice. */
  stopPosition?: number;
  /** Entur's `directionType`, when it says one: `inbound`, `outbound`, `clockwise`… */
  direction?: string;
  /** The stopping pattern this run follows, shared by every run that makes the same stops. */
  journeyPatternId?: string;
  /** Degrees from north in which it leaves this stop; absent when the route is not known. */
  heading?: number;
  /** One or two places it passes on the way, in order; absent when there are none to name. */
  via?: string[];
}

/** The stop whose board was selected, either exactly by NSR id or nearest to a coordinate. */
export interface TransitDepartureStop {
  id: string;
  name: string;
  position: LatLng;
  /** Present only for a nearest-stop lookup; exact stop selections are already at their stop. */
  distanceM?: number;
}

/**
 * A stop-board request. `stopId` wins when present; coordinates remain required
 * for Norway coverage and are the explicit fallback for pins, saved places and
 * other targets that do not carry National Stop Register identity.
 */
export interface TransitDeparturesQuery extends TransitLocation {
  /** Start of the board window; omitted means Entur's current time. */
  startTimeMs?: number;
  /** Maximum rows returned after time filtering (default 30, capped at 50). */
  limit?: number;
  /**
   * How far ahead to look, in seconds (default one hour, capped at a day). An
   * unfiltered board only ever wants the next hour; a board filtered to one
   * line needs longer, because four 280s can span three.
   */
  timeRangeSeconds?: number;
  /**
   * Line ids to restrict the board to. This is the cheap way to answer "when is
   * my next 280": one `estimatedCalls` call with `whiteListed` returns four
   * upcoming 280s with their realtime flags, where a trip board costs two to six
   * `trip` calls.
   */
  lines?: readonly string[];
}

/** The next-hour board for one stop. `stop: null` means no stop was found nearby. */
export interface TransitDeparturesResult {
  stop: TransitDepartureStop | null;
  departures: TransitDeparture[];
}

/** A journey request in app terms, decoupled from Entur's GraphQL. */
export interface TransitQuery {
  from: TransitLocation;
  to: TransitLocation;
  /**
   * Ordered places the journey must visit. Unlike a visual waypoint, each one
   * is sent to the timetable planner, so a saved commute through an
   * interchange (for example Asker) cannot silently bypass it.
   */
  via?: readonly TransitLocation[];
  /**
   * Epoch ms to plan around; defaults to now at the server. Interpreted as the
   * desired *departure* unless `arriveBy` is set, in which case it is the
   * latest acceptable arrival.
   */
  dateTimeMs?: number;
  arriveBy?: boolean;
  /** How many journey options to return (default 5, capped at 10 by the client). */
  limit?: number;
  /**
   * Walking speed in m/s (default 1.3). Worth exposing: the difference between
   * 1.0 and 1.5 changes which connections are reachable at all.
   */
  walkSpeedMps?: number;
  /** Walking, transfer and bicycle choices applied to this journey. */
  preferences?: TransitPreferences;
  /**
   * Ride modes the traveller will accept, e.g. `['bus', 'tram']` — omitted or
   * empty means all of them. `foot` is not listed: walking to and between stops
   * is part of every journey and cannot be excluded, which is exactly what
   * separates this mode from the `foot` routing profile.
   */
  modes?: readonly TransitMode[];
  /**
   * Exact lines to plan with, by id — asked *inside* the question instead of
   * filtered out of the answer. A saved commute is a question about two or
   * three named services, and letting the planner apply that turns up to three
   * widening retries per direction into one 0.6 s call.
   */
  lineFilter?: TransitLineFilter;
  /**
   * How far past `dateTimeMs` to look for departures, in minutes. Omitted means
   * "let the planner decide", which is a dynamic window of a few hours — fine
   * on a busy corridor, but on a sparse route it reports *no service* when the
   * next bus is simply tomorrow morning. See `WIDE_SEARCH_WINDOW_MINUTES`.
   */
  searchWindowMinutes?: number;
  /**
   * An opaque cursor from a previous answer's `nextCursor`/`previousCursor`,
   * for paging to later or earlier departures. Strictly better than re-querying
   * at a nudged time, which is what Atlas used to do: the planner knows where
   * its own page ended, so nothing is skipped or shown twice at the seam. When
   * set, the planner ignores `dateTimeMs`, `arriveBy` and `searchWindowMinutes`.
   */
  pageCursor?: string;
}

/**
 * One end (or interchange) of a saved commute. `stopId` is what the picker
 * produces — a commute between two *stops* is planned from the platform, not
 * from a house coordinate several minutes' walk away — while the coordinates
 * remain for coverage checks and for the ends a user picked off the map.
 */
export interface TransitCommutePlace extends TransitLocation {
  name: string;
}

/**
 * The service filter for a regular commute: ticked lines, not typed codes, and
 * no mode ban.
 *
 * The predecessor of this type allow-listed *bus codes* and excluded trains by
 * a substring of a stop name, then rejected every leg that was not bus or rail —
 * which silently deleted any journey finishing on the T-bane or a trikk, the
 * normal way to arrive at Nationaltheatret. Modes are now a plain selection
 * (empty = all of them) and the line lists carry identity, so "not the local
 * train that stops everywhere" is stated as "not L1 or L2" and enforced by the
 * planner.
 */
export interface TransitCommuteFilter {
  /** Lines the journey must be built from; empty means any line. */
  select: readonly TransitLineRef[];
  /** Lines no leg may use; applied on top of `select`. */
  exclude: readonly TransitLineRef[];
  /** Ride modes accepted; empty means all of them, which is the default. */
  modes: readonly TransitMode[];
}

/**
 * When one direction of a commute is travelled. A commute is defined by a time
 * of day, so the evening board can answer about tomorrow's 07:12 by *asking*
 * about it rather than by widening a search window until yesterday's answer
 * falls out.
 */
export interface TransitCommuteTime {
  /** Minutes past local midnight (07:10 → 430); null means "leave now". */
  minutesOfDay: number | null;
  /** Treat the time as the latest acceptable arrival instead of the departure. */
  arriveBy: boolean;
}

/** Which direction of a commute a board is about. */
export type TransitCommuteDirection = 'outbound' | 'inbound';

/** One saved, reversible commute. */
export interface TransitCommuteQuery {
  from: TransitCommutePlace;
  via: readonly TransitCommutePlace[];
  to: TransitCommutePlace;
  filter: TransitCommuteFilter;
  outboundTime: TransitCommuteTime;
  inboundTime: TransitCommuteTime;
  /**
   * ISO weekdays the commute runs (1 = Monday); empty means every day. Used to
   * resolve "tomorrow's 07:12" onto a day it actually runs, and to stop the
   * widget asking all night and all weekend.
   */
  days: readonly TransitWeekday[];
  /** Journey options per direction. */
  limit?: number;
}

/**
 * Why a direction has no journeys, told apart from each other. `upstream` is
 * the planner saying nothing runs; `filtered` is the commute's own line
 * selection having removed every option — two answers that call for opposite
 * reactions and were previously rendered as one sentence.
 */
export type CommuteEmptyReason = 'none' | 'upstream' | 'filtered';

/** One directed hop of the corridor, answered as its own small board. */
export interface TransitCommuteSegmentResult {
  /** `"outbound-0"` — matches the `CommuteSegment` id the clients derive. */
  id: string;
  result: TransitResult;
}

/** Upcoming journeys in both directions. */
export interface TransitCommuteResult {
  outbound: TransitResult;
  inbound: TransitResult;
  /** Which nothing it was, per direction; absent from an older backend. */
  emptyReason?: Record<TransitCommuteDirection, CommuteEmptyReason>;
  /**
   * Per-leg boards, when the caller asked for them and the commute has an
   * interchange to have legs at. Absent — not empty — from a backend that
   * predates them, so a client can tell "not supported" from "nothing runs".
   */
  segments?: TransitCommuteSegmentResult[];
  /**
   * The journey the board is committed to, asked for around its own departure
   * — TRANSIT.md §7.
   *
   * Separate from `outbound`/`inbound` because it cannot be in either: those
   * are asked "from now", and a commitment is worth having exactly while the
   * journey it names is *under way*. Absent when nothing was committed, when
   * the upstream no longer offers that journey, or from a backend that predates
   * this — all three release the commitment rather than freezing the board on a
   * plan nothing will run.
   */
  committed?: {
    trip: TransitTrip;
    /** Set when a broken change was re-planned into it (TRANSIT.md §W4). */
    replaced: { at: string; index: number } | null;
  };
}

/**
 * Ride modes that one filter chip stands for. Entur separates `bus` from
 * `coach` because the operators sell them separately, but nobody plans a
 * journey wanting local buses and refusing the long-distance coach that runs
 * the same corridor — as a *control* it is one button, so the chip labelled
 * Bus sends both. The distinction survives in `TransitMode` and on the wire,
 * so a coach leg still says which it was.
 */
const FILTER_MEMBERS: Partial<Record<TransitMode, readonly TransitMode[]>> = {
  bus: ['bus', 'coach'],
};

/** The wire modes a chip selection means, expanding grouped chips like Bus. */
export function expandModeFilter(modes: readonly TransitMode[]): TransitMode[] {
  return modes.flatMap((mode) => FILTER_MEMBERS[mode] ?? [mode]);
}

/** The chip a leg's mode belongs under, so a coach leg lights up the Bus chip. */
export function filterModeOf(mode: TransitMode): TransitMode {
  for (const [chip, members] of Object.entries(FILTER_MEMBERS)) {
    if (members.includes(mode)) return chip as TransitMode;
  }
  return mode;
}

/**
 * The ride modes a filter should offer, in presentation order.
 *
 * Deliberately *not* every value of `TransitMode`: a filter chip is a promise
 * that unticking it changes the answer, so a mode with no Norwegian services
 * behind it is a dead control. Measured against Entur's `lines(transportModes:)`
 * on 2026-07-21 — bus 4160, water 257, air 104 (all Avinor), rail 50, coach 47,
 * tram 9, metro 5, cableway 1, **funicular 0**. So `funicular` is absent here
 * while remaining in `TransitMode` and the wire parser: Fløibanen and its kin
 * are registered under other modes today, and a leg that ever does arrive as
 * one must still render rather than fall through to `unknown`.
 *
 * `taxi`, `trolleybus` and `monorail` exist in Entur's enum but are likewise
 * not offered — the first is demand-responsive rather than timetabled, the
 * other two have no Norwegian services at all.
 *
 * `coach` is absent as a *chip* but present in the filter: see `FILTER_MEMBERS`.
 * `air` stays despite looking exotic on a map app — those 104 lines are real
 * scheduled Avinor-served flights, and on a Bodø–Tromsø query the planner
 * genuinely answers with one.
 */
export const RIDE_MODES: readonly TransitMode[] = [
  'bus',
  'tram',
  'metro',
  'rail',
  'water',
  'air',
  'cableway',
];

/**
 * Why the planner returned nothing. Entur distinguishes nine cases and they
 * call for different reactions from the traveller — "no service in this search
 * window" means try another time, "no stops in range" means walk somewhere
 * else, "outside service period" means the timetable does not reach that date
 * yet. Folding them all into "no departures found" sends people hunting for a
 * departure that was never going to exist.
 */
export type TransitProblemCode =
  | 'locationNotFound'
  | 'noStopsInRange'
  | 'noTransitConnection'
  | 'noTransitConnectionInSearchWindow'
  | 'outsideBounds'
  | 'outsideServicePeriod'
  | 'walkingBetterThanTransit'
  | 'unknown';

export interface TransitProblem {
  code: TransitProblemCode;
  /** Which end of the query it concerns, when the planner says. */
  inputField?: 'from' | 'to' | 'dateTime';
}

/**
 * A journey answer. `trips` is empty when the planner found nothing — a normal
 * outcome at 01:00, not an error, and the UI must say "no departures" rather
 * than "something went wrong". `problems` says *which* nothing it was.
 */
export interface TransitResult {
  trips: TransitTrip[];
  problems: TransitProblem[];
  /** Cursors for the Later / Earlier controls; absent when the planner has no more pages. */
  nextCursor?: string;
  previousCursor?: string;
}

/**
 * A traveller-facing sentence for an empty answer. Returns null when the
 * planner gave no reason, leaving the caller's own generic wording in place.
 */
export function transitProblemMessage(problems: readonly TransitProblem[]): string | null {
  const codes = new Set(problems.map((p) => p.code));
  if (codes.has('outsideBounds') || codes.has('locationNotFound')) {
    return tr('One of the stops is outside the area the Norwegian journey planner covers.');
  }
  if (codes.has('noStopsInRange')) {
    return tr('No stops within walking distance of one of the ends. Try a nearby street or town.');
  }
  if (codes.has('outsideServicePeriod')) {
    return tr('The timetable does not reach that date yet. Try a date closer to today.');
  }
  if (codes.has('noTransitConnectionInSearchWindow')) {
    return tr('Nothing runs at that time, though the route is served at others. Try another time.');
  }
  if (codes.has('noTransitConnection')) {
    return tr('No public transport connects these two places.');
  }
  if (codes.has('walkingBetterThanTransit')) {
    return tr('Walking is faster than any departure here.');
  }
  return null;
}

/**
 * Mainland Norway, generously boxed (Lindesnes to Nordkapp, Utsira to the
 * Russian border). Deliberately excludes Svalbard and Jan Mayen: Entur has no
 * journey-planner coverage there, so offering the mode would be a promise the
 * planner cannot keep.
 */
const NORWAY_BBOX = { minLat: 57.5, maxLat: 71.4, minLng: 4.0, maxLng: 31.6 } as const;

/**
 * Whether one point is somewhere the planner can answer for. Exported because
 * a UI must decide whether to *offer* the mode before both endpoints exist:
 * "we don't know your destination yet" and "this is outside Norway" are
 * different answers, and hiding the mode for the first reads as the app having
 * no public transport at all.
 */
export function transitCoversPoint(point: LatLng): boolean {
  return (
    point.lat >= NORWAY_BBOX.minLat &&
    point.lat <= NORWAY_BBOX.maxLat &&
    point.lng >= NORWAY_BBOX.minLng &&
    point.lng <= NORWAY_BBOX.maxLng
  );
}

const inNorway = transitCoversPoint;

/**
 * The look-ahead used when the planner's own window came back empty: a full day,
 * so "nothing runs then" only ever means nothing runs in the next 24 hours.
 * Not used on the first attempt — a wide window costs the planner real work,
 * and on a busy corridor the default already answers.
 */
export const WIDE_SEARCH_WINDOW_MINUTES = 24 * 60;

/**
 * The look-ahead escalation for an empty answer, widest last.
 *
 * Measured against live Entur (Engelsrud → Nationaltheatret, asked 22:30, the
 * evening case that made this necessary): the default window costs 1.2 s and
 * finds nothing, 6 h costs 1.2 s, 12 h costs 3.3 s and a full day costs 7.5 s —
 * all three returning the *same* first journey, 03:20. Cost scales with the
 * width, so jumping straight to 24 h pays six times over for an answer a few
 * hours out and lands close enough to the proxy's 10 s upstream timeout to fail
 * intermittently. Stepping asks the cheap question first and keeps the full day
 * as the backstop for a genuinely sparse route (Å i Lofoten → Svolvær), where
 * the next departure really is tomorrow.
 */
export const SEARCH_WINDOW_RETRY_MINUTES: readonly number[] = [6 * 60, WIDE_SEARCH_WINDOW_MINUTES];

/**
 * Whether a transit answer is possible for these endpoints — the defined
 * non-Norway behaviour the NVDB precedent requires. A bounding box is
 * intentionally coarse: it over-covers Sweden's and Finland's border regions,
 * where Entur genuinely does return cross-border journeys, and the honest
 * failure for a spurious hit is an empty result the UI already handles. The
 * alternative (silently offering a mode that always fails abroad) is worse.
 */
export function transitCoverage(from: LatLng, to: LatLng): boolean {
  return inNorway(from) && inNorway(to);
}
