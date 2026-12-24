import { trn, tr } from '@atlas/core';
import type { LatLng } from '@atlas/core';

import { cumulative, routeBearingAt, wrapDeg } from './cameras.js';
import { osloClock } from './nvdbVariable.js';

/**
 * Toll prices for a driving route, from Statens vegvesen's NVDB toll stations
 * (object type 45 `Bomstasjon`) matched onto the route Atlas actually drew.
 *
 * Why not Vegvesen's own route planner, which returns a toll total: it prices
 * the route *it* plans, not ours, and it adds up every station it passes —
 * Oslo→Drammen on 2026-11-29 came back as 124 kr, while two of its three
 * stations share a one-hour group, so one of them is free (84 kr on Atlas's
 * route). It also takes no vehicle class or fuel. NVDB carries the same rates the planner does
 * (identical station ids and figures), so pricing them here costs nothing in
 * accuracy and gains the hour rule, rush hours and the vehicle.
 *
 * The figure is an estimate with named assumptions, never a quote:
 * - NVDB's rates are list prices. An AutoPASS agreement takes 20 % off a small
 *   vehicle's charge; without one an electric car pays the petrol rate and a
 *   heavy M1 vehicle pays the large-vehicle rate (AutoPASS takstretningslinjer).
 * - Most schemes give electric cars a reduced rate that NVDB does not publish
 *   (5 of 435 AutoPASS stations carry `Takst liten elbil`, measured
 *   2026-11-29). Where it is missing, the petrol/diesel rate stands in, and the
 *   estimate says how many stations that happened at.
 * - Rush hour is the station's own window, applied Monday to Friday; NVDB
 *   gives the hours but not the days.
 * - Monthly passage caps and ferry fares are not part of a trip's price.
 */

/** One NVDB toll station, as the dataset stores it. */
export interface TollStation {
  /** NVDB vegobjekt id — stable across rebuilds. */
  id: number;
  name: string;
  /** The toll company or package ("Fjellinjen AS"), when NVDB names one. */
  scheme: string | null;
  lat: number;
  lng: number;
  /**
   * Compass bearing of the charged travel direction, resolved at import from
   * the road link and `Innkrevningsretning`. Null when the station charges
   * both ways, or its direction could not be resolved (then it charges both,
   * which errs towards a higher figure rather than a missed one).
   */
  bearingDeg: number | null;
  /**
   * The road's bearing at the station, whichever way it charges. Used to
   * reject a route that only crosses the tolled road on a bridge or under it;
   * null when unknown.
   */
  axisDeg: number | null;
  rates: TollRates;
  /** Rush windows in Norwegian wall-clock time, `HH:MM`, both ends inclusive. */
  rush: { from: string; to: string }[];
  /** `Timesregel`: within the window, pay the first passage or the dearest. */
  hourRule: 'first' | 'highest' | null;
  /** `Timesregel, varighet` in minutes (60 almost everywhere). */
  hourRuleMinutes: number | null;
  /** `Timesregel, passeringsgruppe`: stations sharing an hour window. */
  group: number | null;
}

/** NOK per passage. Null where NVDB publishes no figure. */
export interface TollRates {
  small: number | null;
  smallEv: number | null;
  large: number | null;
  rushSmall: number | null;
  rushSmallEv: number | null;
  rushLarge: number | null;
}

/**
 * What a toll operator needs to know about the vehicle. Separate from
 * `VehicleProfile` (height, width, speed — what routing needs) because every
 * car has a toll class and a fuel, while only a tall or slow one needs a
 * routing profile.
 */
export interface TollVehicle {
  /**
   * AutoPASS takstgruppe: `small` is up to 3500 kg permitted total weight, and
   * also an M1 (passenger) vehicle above it, such as most motorhomes — but the
   * latter only with an AutoPASS agreement. `large` is everything else.
   */
  size: 'small' | 'large';
  /** Electric and hydrogen count alike; a plug-in hybrid is `fossil`. */
  fuel: 'fossil' | 'electric';
  /** Has an AutoPASS agreement and tag: 20 % off a small vehicle's rate. */
  autopass: boolean;
  /**
   * A small-class vehicle that is only small by the M1 rule. Without an
   * agreement it pays as large; with one, as small.
   */
  heavyM1?: boolean;
}

/** An ordinary petrol or diesel car with an AutoPASS tag — the common case. */
export const DEFAULT_TOLL_VEHICLE: TollVehicle = { size: 'small', fuel: 'fossil', autopass: true };

/** The tag-and-agreement discount every AutoPASS project gives takstgruppe 1. */
export const AUTOPASS_DISCOUNT = 0.2;

/** Narrow an untrusted toll vehicle (a restored or synced setting). */
export function normalizeTollVehicle(value: unknown): TollVehicle {
  if (!value || typeof value !== 'object') return { ...DEFAULT_TOLL_VEHICLE };
  const raw = value as Record<string, unknown>;
  const vehicle: TollVehicle = {
    size: raw['size'] === 'large' ? 'large' : 'small',
    fuel: raw['fuel'] === 'electric' ? 'electric' : 'fossil',
    autopass: raw['autopass'] !== false,
  };
  if (raw['heavyM1'] === true && vehicle.size === 'small') vehicle.heavyM1 = true;
  return vehicle;
}

/** A toll station the route drives through, in the charged direction. */
export interface RouteTollPassage {
  /** Distance along the route, in metres. */
  atM: number;
  station: TollStation;
}

export interface TollMatchOptions {
  /** Farthest a station's surveyed point may sit from the route. */
  toleranceM?: number;
  /** Largest angle between route travel and the charged (or road) direction. */
  headingToleranceDeg?: number;
}

const DEFAULT_TOLERANCE_M = 40;
const DEFAULT_HEADING_TOLERANCE_DEG = 60;
/** Two near points farther apart than this along the route are two passages. */
const SEPARATE_PASSAGE_M = 300;

/** Metres per degree on a local plane at `lat`. */
function scaleAt(lat: number): { mx: number; my: number } {
  return { mx: 111_320 * Math.cos((lat * Math.PI) / 180), my: 111_320 };
}

/**
 * Every place the route comes within `toleranceM` of `p`, one per pass: an
 * out-and-back trip through the same station passes it twice, and both
 * passages may be charged.
 */
function passesNear(p: LatLng, points: LatLng[], cum: number[], toleranceM: number) {
  const { mx, my } = scaleAt(p.lat);
  const latPad = toleranceM / my;
  const lngPad = toleranceM / Math.max(1, mx);
  const passes: { alongM: number; distM: number }[] = [];
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!;
    const b = points[i]!;
    if (
      (a.lat < p.lat - latPad && b.lat < p.lat - latPad) ||
      (a.lat > p.lat + latPad && b.lat > p.lat + latPad) ||
      (a.lng < p.lng - lngPad && b.lng < p.lng - lngPad) ||
      (a.lng > p.lng + lngPad && b.lng > p.lng + lngPad)
    ) {
      continue;
    }
    const ax = (a.lng - p.lng) * mx;
    const ay = (a.lat - p.lat) * my;
    const dx = (b.lng - p.lng) * mx - ax;
    const dy = (b.lat - p.lat) * my - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2)) : 0;
    const distM = Math.hypot(ax + t * dx, ay + t * dy);
    if (distM > toleranceM) continue;
    const alongM = cum[i - 1]! + Math.sqrt(len2) * t;
    const last = passes[passes.length - 1];
    if (last && alongM - last.alongM < SEPARATE_PASSAGE_M) {
      if (distM < last.distM) passes[passes.length - 1] = { alongM, distM };
    } else {
      passes.push({ alongM, distM });
    }
  }
  return passes;
}

/**
 * The toll stations a route drives through, in the direction each one
 * charges, sorted by distance along the route. Pure and platform-neutral like
 * `conflateCameras`: the backend feeds it the stations in the route's bounding
 * box, and an offline pack can do the same on the device.
 *
 * A station on a road the route only crosses is rejected by the road's own
 * bearing, so a bridge over the E18 does not pay the E18's toll.
 */
export function matchTollStations(
  routePoints: LatLng[],
  stations: TollStation[],
  opts: TollMatchOptions = {},
): RouteTollPassage[] {
  if (routePoints.length < 2 || stations.length === 0) return [];
  const toleranceM = opts.toleranceM ?? DEFAULT_TOLERANCE_M;
  const headingTol = opts.headingToleranceDeg ?? DEFAULT_HEADING_TOLERANCE_DEG;
  const cum = cumulative(routePoints);
  const out: RouteTollPassage[] = [];
  for (const station of stations) {
    for (const pass of passesNear(station, routePoints, cum, toleranceM)) {
      const travel = routeBearingAt(routePoints, cum, pass.alongM);
      if (travel !== null) {
        if (station.bearingDeg !== null) {
          if (Math.abs(wrapDeg(travel - station.bearingDeg)) > headingTol) continue;
        } else if (station.axisDeg !== null) {
          // Charged both ways: either direction along the road, never across it.
          const off = Math.abs(wrapDeg(travel - station.axisDeg));
          if (Math.min(off, 180 - off) > headingTol) continue;
        }
      }
      out.push({ atM: pass.alongM, station });
    }
  }
  return out.sort((a, b) => a.atM - b.atM);
}

/** One charged (or waived) passage in an estimate. */
export interface TollCharge {
  name: string;
  scheme: string | null;
  atM: number;
  /** When the route is expected to pass, ms since epoch. */
  atMs: number;
  /** What this passage adds to the total, NOK. */
  nok: number;
  /** The rush-hour rate applied. */
  rush: boolean;
  /** Free, or only topped up, because an earlier passage opened the hour window. */
  hourRule: boolean;
  /** An electric car paid the petrol rate here because NVDB has no EV rate. */
  evRateMissing: boolean;
  /** No rate at all for this vehicle class: counted as 0 and reported. */
  unpriced: boolean;
}

export interface TollEstimate {
  /** Whole NOK, the sum of every charge. */
  totalNok: number;
  charges: TollCharge[];
  /** The class the operator would charge, after the M1/agreement rule. */
  size: 'small' | 'large';
  vehicle: TollVehicle;
  /** The AutoPASS discount was applied to at least one charge. */
  discounted: boolean;
  /** At least one charge used a rush-hour rate. */
  rush: boolean;
  /** How many charges an electric car paid at the petrol rate for want of an EV rate. */
  evRateMissing: number;
  /** How many passages had no rate for this class. */
  unpriced: number;
  departAtMs: number;
}

export interface TollEstimateOptions {
  vehicle: TollVehicle;
  /** Departure, ms since epoch. */
  departAtMs: number;
  /** The route's travel time and length, to time each passage. */
  routeTimeMs: number;
  routeDistanceM: number;
}

/** `HH:MM` inside `[from, to]`, both inclusive; a window may cross midnight. */
function inWindow(time: string, from: string, to: string): boolean {
  return from <= to ? time >= from && time <= to : time >= from || time <= to;
}

/** The weekday codes `osloClock` returns, never shown and so never translated. */
const WORKDAYS = new Set(['Mon', 'Tue', 'Wed', 'Thu', 'Fri']);

function isRush(station: TollStation, atMs: number): boolean {
  if (station.rush.length === 0) return false;
  const clock = osloClock(atMs);
  if (!WORKDAYS.has(clock.weekday)) return false;
  return station.rush.some((w) => inWindow(clock.time, w.from, w.to));
}

/** The list price of one passage, before the agreement discount and the hour rule. */
function passagePrice(
  station: TollStation,
  size: 'small' | 'large',
  electric: boolean,
  rush: boolean,
): { nok: number | null; evRateMissing: boolean; rush: boolean } {
  const r = station.rates;
  if (size === 'large') {
    const nok = rush && r.rushLarge !== null ? r.rushLarge : r.large;
    return { nok, evRateMissing: false, rush: rush && r.rushLarge !== null };
  }
  if (electric) {
    const ev = rush ? (r.rushSmallEv ?? r.smallEv) : r.smallEv;
    if (ev !== null) return { nok: ev, evRateMissing: false, rush: rush && r.rushSmallEv !== null };
  }
  const nok = rush && r.rushSmall !== null ? r.rushSmall : r.small;
  return { nok, evRateMissing: electric, rush: rush && r.rushSmall !== null };
}

/**
 * Price a route's toll passages for one vehicle and departure. Each passage is
 * timed by its share of the route's distance — the same assumption the ETA
 * makes — so a trip that runs into rush hour pays the rush rate where it
 * reaches it.
 *
 * The hour rule follows NVDB's passage groups: a charged passage opens a
 * window of `hourRuleMinutes`; later passages in the same group inside it are
 * free (`first`) or charge only the difference to the dearest so far
 * (`highest`).
 */
export function estimateTolls(
  passages: RouteTollPassage[],
  opts: TollEstimateOptions,
): TollEstimate {
  const vehicle = normalizeTollVehicle(opts.vehicle);
  // An M1 vehicle above 3500 kg is small only under an agreement.
  const size =
    vehicle.size === 'small' && vehicle.heavyM1 && !vehicle.autopass ? 'large' : vehicle.size;
  // The EV rate is an agreement benefit: without one, an EV pays the petrol rate.
  const electric = vehicle.fuel === 'electric' && vehicle.autopass;
  const discount = size === 'small' && vehicle.autopass;
  const speed = opts.routeDistanceM > 0 ? opts.routeTimeMs / opts.routeDistanceM : 0;

  const windows = new Map<
    number,
    { untilMs: number; paidNok: number; rule: 'first' | 'highest' }
  >();
  const charges: TollCharge[] = [];
  for (const { atM, station } of passages) {
    const atMs = opts.departAtMs + atM * speed;
    const price = passagePrice(station, size, electric, isRush(station, atMs));
    if (price.nok === null) {
      charges.push({
        name: station.name,
        scheme: station.scheme,
        atM,
        atMs,
        nok: 0,
        rush: false,
        hourRule: false,
        evRateMissing: false,
        unpriced: true,
      });
      continue;
    }
    // The discount is on the list price; a published EV rate is left as it is,
    // because the five stations that carry one give no sign which it is.
    const list =
      discount && !(electric && !price.evRateMissing)
        ? price.nok * (1 - AUTOPASS_DISCOUNT)
        : price.nok;
    let nok = list;
    let byHourRule = false;
    // A station with an hour rule but no passage group (22 of 435) shares its
    // window only with itself — the cautious reading, since the scheme-wide
    // grouping is what NVDB left out.
    const key = station.group ?? (station.hourRule ? -station.id : null);
    const open = key !== null ? windows.get(key) : undefined;
    if (open && atMs <= open.untilMs) {
      byHourRule = true;
      if (open.rule === 'first') {
        nok = 0;
      } else {
        nok = Math.max(0, list - open.paidNok);
        open.paidNok = Math.max(open.paidNok, list);
      }
    } else if (key !== null && station.hourRule && station.hourRuleMinutes) {
      windows.set(key, {
        untilMs: atMs + station.hourRuleMinutes * 60_000,
        paidNok: list,
        rule: station.hourRule,
      });
    }
    charges.push({
      name: station.name,
      scheme: station.scheme,
      atM,
      atMs,
      nok,
      rush: price.rush,
      hourRule: byHourRule,
      evRateMissing: price.evRateMissing,
      unpriced: false,
    });
  }
  const total = charges.reduce((sum, c) => sum + c.nok, 0);
  return {
    totalNok: Math.round(total),
    charges,
    size,
    vehicle,
    discounted: discount && charges.some((c) => !c.unpriced && c.nok > 0),
    rush: charges.some((c) => c.rush && c.nok > 0),
    evRateMissing: charges.filter((c) => c.evRateMissing && c.nok > 0).length,
    unpriced: charges.filter((c) => c.unpriced).length,
    departAtMs: opts.departAtMs,
  };
}

/** The route-summary line: "Tolls ≈ 82 kr" — null when the route passes no station. */
export function tollSummaryLabel(estimate: TollEstimate | null): string | null {
  if (!estimate || estimate.charges.length === 0) return null;
  const n = estimate.charges.filter((c) => !c.unpriced).length;
  const stations = trn(n, '{n} toll station', '{n} toll stations');
  return tr('Tolls ≈ {totalNok} kr · {stations}', { totalNok: estimate.totalNok, stations });
}

/**
 * The assumptions behind the figure, in one short sentence a reader can check
 * against their own AutoPASS invoice. Every clause names something the number
 * depends on; nothing here is decoration.
 */
export function tollAssumptionsLabel(estimate: TollEstimate): string {
  const v = estimate.vehicle;
  const parts: string[] = [];
  const kind = estimate.size === 'large' ? tr('Large vehicle (over 3.5 t)') : tr('Small vehicle');
  parts.push(
    v.fuel === 'electric'
      ? tr('{kind}, electric', { kind })
      : tr('{kind}, petrol/diesel', { kind }),
  );
  parts.push(
    v.autopass
      ? estimate.size === 'small'
        ? tr('AutoPASS agreement −20 %')
        : tr('AutoPASS agreement')
      : tr('no AutoPASS agreement'),
  );
  // The clock matters: the same trip half an hour earlier can be rush hour.
  const leaving = tr('leaving {time}', { time: osloClock(estimate.departAtMs).time });
  parts.push(estimate.rush ? tr('{leaving}, rush-hour rates', { leaving }) : leaving);
  let text = parts.join(' · ');
  if (estimate.evRateMissing > 0) {
    text += tr(
      '. No EV rate is published for {count} of these stations, so the petrol rate is shown there — an EV usually pays less',
      { count: estimate.evRateMissing },
    );
  }
  if (estimate.unpriced > 0) {
    text += `. ${trn(estimate.unpriced, '{n} station has no published rate', '{n} stations have no published rate')}`;
  }
  return `${text}.`;
}

/**
 * One row of the breakdown: "34 kr", "34 kr · rush hour", "free · within the
 * hour", "+8 kr · within the hour", "no rate published".
 */
export function tollChargeLabel(charge: TollCharge): string {
  if (charge.unpriced) return tr('no rate published');
  const nok = Math.round(charge.nok);
  if (charge.hourRule)
    return nok === 0 ? tr('free · within the hour') : tr('+{nok} kr · within the hour', { nok });
  return charge.rush ? tr('{nok} kr · rush hour', { nok }) : `${nok} kr`;
}
