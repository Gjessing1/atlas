import {
  compassPoint,
  compassWord,
  DANGEROUS_WAVE_AREAS,
  directionList,
  inRings,
  KNOT_MPS,
  knotsToMps,
  mpsToKnots,
  NM_M,
  rhumbBearingDeg,
  rhumbDestination,
  rhumbDistanceM,
  type DangerousWaveArea,
  type LatLng,
  tr,
} from '@atlas/core';

import type { WeatherForecast, WeatherPoint } from './weather.js';

/**
 * Wind, waves and current along a route at the time the boat gets there.
 *
 * Pure: route points, a speed and a departure give the places and times to ask
 * about; the forecasts for them give the answer. Everything MET does not say is
 * said to be missing. Never filled in from a neighbour or from calm.
 */

/** One step of MET Oceanforecast. Null where the model has no value. */
export interface OceanPoint {
  /** ISO-8601 UTC. */
  time: string;
  /** Significant wave height, m: the mean of the highest third. Single waves reach about twice it. */
  waveHeight: number | null;
  /** Where the waves come FROM, degrees. */
  waveFromDir: number | null;
  /** Current, m/s. */
  currentSpeed: number | null;
  /** Where the current goes TO, degrees: the opposite convention of wind and waves. */
  currentToDir: number | null;
  waterTemp: number | null;
}

/** `GET /api/weather/ocean`. An empty series: the sea model does not reach this point. */
export interface OceanForecast {
  lat: number;
  lon: number;
  /** The model cell that answered, which can be a kilometre from the point asked for. */
  gridLat: number | null;
  gridLon: number | null;
  updatedAt: string | null;
  series: OceanPoint[];
}

/** A place on the route and when the boat is there. */
export interface SeaRouteSample {
  position: LatLng;
  /** Epoch ms. */
  at: number;
  /** Metres sailed since the start. */
  distanceM: number;
  /** The leg it belongs to (0 = first); a turning point belongs to the leg it starts. */
  leg: number;
  /** Course on that leg, degrees true. */
  courseDeg: number;
}

export interface SeaRoutePlan {
  points: readonly LatLng[];
  speedKn: number;
  /** Epoch ms. */
  departAt: number;
}

/** Most places one route asks about: MET is a shared, free service. */
export const SEA_ROUTE_MAX_SAMPLES = 12;
/** An hour is the forecast's own step; closer samples would repeat it. */
const SAMPLE_EVERY_MS = 60 * 60_000;

/**
 * Where and when to ask: the start of every leg, the end, and a point per hour
 * in between, thinned evenly on a long route. Empty without a line or a speed.
 */
export function seaRouteSamples(
  plan: SeaRoutePlan,
  maxSamples = SEA_ROUTE_MAX_SAMPLES,
): SeaRouteSample[] {
  const mps = knotsToMps(plan.speedKn);
  if (!(mps > 0) || plan.points.length < 2) return [];
  const out: SeaRouteSample[] = [];
  let sailed = 0;
  const lastLeg = plan.points.length - 2;
  for (let leg = 0; leg <= lastLeg; leg++) {
    const from = plan.points[leg]!;
    const to = plan.points[leg + 1]!;
    const length = rhumbDistanceM(from, to);
    if (length < 1) continue;
    const courseDeg = rhumbBearingDeg(from, to);
    const steps = Math.max(1, Math.round(((length / mps) * 1000) / SAMPLE_EVERY_MS));
    for (let i = 0; i < steps; i++) {
      const along = (length * i) / steps;
      out.push({
        position: i === 0 ? from : rhumbDestination(from, courseDeg, along),
        at: plan.departAt + ((sailed + along) / mps) * 1000,
        distanceM: sailed + along,
        leg,
        courseDeg,
      });
    }
    sailed += length;
  }
  const last = out[out.length - 1];
  if (!last) return [];
  out.push({
    position: plan.points[plan.points.length - 1]!,
    at: plan.departAt + (sailed / mps) * 1000,
    distanceM: sailed,
    leg: last.leg,
    courseDeg: last.courseDeg,
  });
  if (out.length <= maxSamples) return out;
  return Array.from(
    { length: maxSamples },
    (_, i) => out[Math.round((i * (out.length - 1)) / (maxSamples - 1))]!,
  );
}

/** Where something comes from as seen from the wheel. */
export type SeaBearingSide =
  | 'ahead'
  | 'ahead-right'
  | 'right'
  | 'behind-right'
  | 'behind'
  | 'behind-left'
  | 'left'
  | 'ahead-left';

const SIDES: readonly SeaBearingSide[] = [
  'ahead',
  'ahead-right',
  'right',
  'behind-right',
  'behind',
  'behind-left',
  'left',
  'ahead-left',
];

export const SEA_SIDE_WORDS: Readonly<Record<SeaBearingSide, string>> = {
  ahead: tr('from ahead'),
  'ahead-right': tr('ahead on the right'),
  right: tr('from the right'),
  'behind-right': tr('behind on the right'),
  behind: tr('from behind'),
  'behind-left': tr('behind on the left'),
  left: tr('from the left'),
  'ahead-left': tr('ahead on the left'),
};

/** Which side of the boat a direction it comes FROM is on. */
export function sideOfBoat(fromDeg: number, courseDeg: number): SeaBearingSide {
  const relative = (((fromDeg - courseDeg) % 360) + 360) % 360;
  return SIDES[Math.round(relative / 45) % 8]!;
}

export interface SeaWeather {
  sample: SeaRouteSample;
  /** Null: no forecast for this place and time. */
  wind: {
    knots: number;
    gustKnots: number | null;
    fromDeg: number;
    side: SeaBearingSide;
  } | null;
  waves: { heightM: number; fromDeg: number | null; side: SeaBearingSide | null } | null;
  current: {
    knots: number;
    toDeg: number;
    /** Knots it adds to the boat's speed; negative when it holds it back. */
    alongKnots: number;
    /** Wind blowing against the current, which makes the sea short and steep. */
    againstWind: boolean;
  } | null;
}

/**
 * The step in force at a time: the nearest one, if the series is that dense
 * there. MET goes from hourly to six-hourly after about two and a half days.
 */
function stepAt<T extends { time: string }>(series: readonly T[], at: number): T | null {
  let best: T | null = null;
  let gap = Infinity;
  for (const step of series) {
    const d = Math.abs(Date.parse(step.time) - at);
    if (d < gap) {
      gap = d;
      best = step;
    }
  }
  return gap <= 3 * 60 * 60_000 ? best : null;
}

/** Below these the direction or the effect is noise. */
const AGAINST_WIND_MIN_KN = 10;
const AGAINST_CURRENT_MIN_KN = 0.5;

export function seaWeatherAt(
  sample: SeaRouteSample,
  weather: WeatherForecast | null | undefined,
  ocean: OceanForecast | null | undefined,
): SeaWeather {
  const w: WeatherPoint | null = weather ? stepAt(weather.series, sample.at) : null;
  const o = ocean ? stepAt(ocean.series, sample.at) : null;
  const wind = w
    ? {
        knots: mpsToKnots(w.windSpeed),
        gustKnots: w.windGust === null ? null : mpsToKnots(w.windGust),
        fromDeg: w.windFromDir,
        side: sideOfBoat(w.windFromDir, sample.courseDeg),
      }
    : null;
  let current: SeaWeather['current'] = null;
  if (o && o.currentSpeed !== null && o.currentToDir !== null) {
    const knots = o.currentSpeed / KNOT_MPS;
    const off = ((o.currentToDir - sample.courseDeg) * Math.PI) / 180;
    // Wind FROM and current TO the same bearing are head to head.
    const headOn = wind
      ? Math.abs(((((wind.fromDeg - o.currentToDir) % 360) + 540) % 360) - 180)
      : 180;
    current = {
      knots,
      toDeg: o.currentToDir,
      alongKnots: knots * Math.cos(off),
      againstWind:
        wind !== null &&
        wind.knots >= AGAINST_WIND_MIN_KN &&
        knots >= AGAINST_CURRENT_MIN_KN &&
        headOn <= 45,
    };
  }
  return {
    sample,
    wind,
    waves:
      o && o.waveHeight !== null
        ? {
            heightM: o.waveHeight,
            fromDeg: o.waveFromDir,
            side: o.waveFromDir === null ? null : sideOfBoat(o.waveFromDir, sample.courseDeg),
          }
        : null,
    current,
  };
}

/** Wind and waves that count as "this forecast sets the area off". */
export const DANGEROUS_WAVES_MIN_WIND_KN = 12;
export const DANGEROUS_WAVES_MIN_HEIGHT_M = 1;

export interface DangerousWavesOnRoute {
  area: DangerousWaveArea;
  /** When and how far along the boat enters it. */
  at: number;
  distanceM: number;
  /**
   * - `match`: the forecast there has wind or waves from a direction the area is
   *   warned for, at or above the thresholds.
   * - `no-match`: it does not. Not a promise of an easy sea.
   * - `unknown`: no forecast, or an area warned for without a direction.
   */
  forecast: 'match' | 'no-match' | 'unknown';
  /** "Stadhavet: dangerous waves possible". */
  title: string;
  /** Why it says so, in a sentence or two. */
  reason: string;
}

/** The dangerous-wave areas a route passes through, in the order the boat meets them. */
export function dangerousWavesOnRoute(
  plan: SeaRoutePlan,
  weather: readonly SeaWeather[],
): DangerousWavesOnRoute[] {
  const mps = knotsToMps(plan.speedKn);
  if (!(mps > 0)) return [];
  const spans = new Map<DangerousWaveArea, { from: number; to: number }>();
  let sailed = 0;
  for (let i = 1; i < plan.points.length; i++) {
    const a = plan.points[i - 1]!;
    const b = plan.points[i]!;
    const length = rhumbDistanceM(a, b);
    const course = rhumbBearingDeg(a, b);
    // The areas are kilometres wide; a quarter of a mile never steps over one.
    const steps = Math.max(1, Math.ceil(length / (NM_M / 4)));
    for (let s = 0; s <= steps; s++) {
      const along = (length * s) / steps;
      const p = s === 0 ? a : s === steps ? b : rhumbDestination(a, course, along);
      for (const area of DANGEROUS_WAVE_AREAS) {
        if (!inRings(p, area.rings)) continue;
        const span = spans.get(area);
        if (span) span.to = sailed + along;
        else spans.set(area, { from: sailed + along, to: sailed + along });
      }
    }
    sailed += length;
  }
  return [...spans]
    .sort((a, b) => a[1].from - b[1].from)
    .map(([area, { from, to }]) => {
      // Judged on the forecast inside the area, or the nearest one to it when a
      // short crossing falls between two samples.
      const inside = weather.filter((w) => w.sample.distanceM >= from && w.sample.distanceM <= to);
      const near = [...weather].sort(
        (a, b) => Math.abs(a.sample.distanceM - from) - Math.abs(b.sample.distanceM - from),
      )[0];
      const judged = inside.length > 0 ? inside : near ? [near] : [];
      const known = judged.filter((w) => w.wind !== null || w.waves !== null);
      const hit = known.flatMap((w) => reasonFor(area, w))[0];
      const direction =
        area.from.length > 0
          ? tr('Worst with wind or waves from {directionList}', {
              directionList: directionList(area.from),
            })
          : tr('No single worst direction');
      const forecast =
        area.from.length === 0 || known.length === 0 ? 'unknown' : hit ? 'match' : 'no-match';
      return {
        area,
        at: plan.departAt + (from / mps) * 1000,
        distanceM: from,
        forecast,
        title:
          forecast === 'match'
            ? tr('{name}: dangerous waves possible', { name: area.name })
            : tr('{name}: known for dangerous waves', { name: area.name }),
        reason:
          forecast === 'match'
            ? tr('Forecast {hit}, a direction this area is warned for.', { hit: hit! })
            : forecast === 'no-match'
              ? tr('{direction}. The forecast has no such wind or waves.', { direction })
              : `${direction}. ${known.length === 0 ? tr('No forecast for when you are there.') : tr('Judge it on the day.')}`,
      };
    });
}

function reasonFor(area: DangerousWaveArea, w: SeaWeather): string[] {
  const from = (deg: number) => area.from.includes(compassPoint(deg));
  const word = (deg: number) => compassWord(compassPoint(deg));
  return [
    ...(w.waves?.fromDeg != null &&
    w.waves.heightM >= DANGEROUS_WAVES_MIN_HEIGHT_M &&
    from(w.waves.fromDeg)
      ? [
          tr('{height} m waves from {direction}', {
            height: w.waves.heightM.toFixed(1),
            direction: word(w.waves.fromDeg),
          }),
        ]
      : []),
    ...(w.wind && w.wind.knots >= DANGEROUS_WAVES_MIN_WIND_KN && from(w.wind.fromDeg)
      ? [
          tr('{knots} kn wind from {word}', {
            knots: Math.round(w.wind.knots),
            word: word(w.wind.fromDeg),
          }),
        ]
      : []),
  ];
}

/** What one leg brings: its strongest wind, highest waves and least favourable current. */
export interface SeaLegWeather {
  leg: number;
  startsAt: number;
  endsAt: number;
  wind: SeaWeather['wind'];
  waves: SeaWeather['waves'];
  current: SeaWeather['current'];
  againstWind: boolean;
  /** Part of the leg has no wind or no sea forecast. */
  incomplete: boolean;
}

export function seaLegWeather(plan: SeaRoutePlan, weather: readonly SeaWeather[]): SeaLegWeather[] {
  const mps = knotsToMps(plan.speedKn);
  if (!(mps > 0)) return [];
  const legs: SeaLegWeather[] = [];
  let sailed = 0;
  for (let leg = 0; leg < plan.points.length - 1; leg++) {
    const length = rhumbDistanceM(plan.points[leg]!, plan.points[leg + 1]!);
    const from = sailed;
    sailed += length;
    if (length < 1) continue;
    let mine = weather.filter((w) => w.sample.leg === leg);
    if (mine.length === 0) {
      // A short leg on a long route may have lost its sample to the thinning.
      const middle = from + length / 2;
      const near = [...weather].sort(
        (a, b) => Math.abs(a.sample.distanceM - middle) - Math.abs(b.sample.distanceM - middle),
      )[0];
      const course = rhumbBearingDeg(plan.points[leg]!, plan.points[leg + 1]!);
      mine = near ? [onCourse(near, leg, course)] : [];
    }
    const top = <T>(pick: (w: SeaWeather) => T | null, value: (v: T) => number): T | null =>
      mine.reduce<T | null>((best, w) => {
        const v = pick(w);
        return v !== null && (best === null || value(v) > value(best)) ? v : best;
      }, null);
    legs.push({
      leg,
      startsAt: plan.departAt + (from / mps) * 1000,
      endsAt: plan.departAt + (sailed / mps) * 1000,
      wind: top(
        (w) => w.wind,
        (v) => v.knots,
      ),
      waves: top(
        (w) => w.waves,
        (v) => v.heightM,
      ),
      current: top(
        (w) => w.current,
        (v) => -v.alongKnots,
      ),
      againstWind: mine.some((w) => w.current?.againstWind),
      incomplete: mine.length === 0 || mine.some((w) => w.wind === null || w.waves === null),
    });
  }
  return legs;
}

/** The same weather met on another course. */
function onCourse(w: SeaWeather, leg: number, courseDeg: number): SeaWeather {
  return {
    sample: { ...w.sample, leg, courseDeg },
    wind: w.wind && { ...w.wind, side: sideOfBoat(w.wind.fromDeg, courseDeg) },
    waves: w.waves && {
      ...w.waves,
      side: w.waves.fromDeg === null ? null : sideOfBoat(w.waves.fromDeg, courseDeg),
    },
    current: w.current && {
      ...w.current,
      alongKnots: w.current.knots * Math.cos(((w.current.toDeg - courseDeg) * Math.PI) / 180),
    },
  };
}

/** "0.0 m" would read as a reading of nothing; the forecast only says it is very low. */
const waveText = (heightM: number): string =>
  heightM < 0.05 ? tr('under 0.1 m') : `${heightM.toFixed(1)} m`;

/**
 * One line for a leg: "14 kn wind, ahead on the left · 0.8 m waves · 0.4 kn
 * current against you". What is not forecast is named, never left out.
 */
export function seaLegWords(
  leg: Pick<SeaLegWeather, 'wind' | 'waves' | 'current' | 'againstWind'>,
) {
  const parts: string[] = [];
  if (leg.wind) {
    const gust =
      leg.wind.gustKnots !== null && leg.wind.gustKnots >= leg.wind.knots + 5
        ? tr(', gusts {gustKnots}', { gustKnots: Math.round(leg.wind.gustKnots) })
        : '';
    parts.push(
      tr('{knots} kn wind{gust}, {seaSideWords}', {
        knots: Math.round(leg.wind.knots),
        gust,
        seaSideWords: SEA_SIDE_WORDS[leg.wind.side],
      }),
    );
  } else parts.push(tr('No wind forecast'));
  if (leg.waves) parts.push(tr('{height} waves', { height: waveText(leg.waves.heightM) }));
  else parts.push(tr('no wave forecast'));
  if (leg.current && Math.abs(leg.current.alongKnots) >= 0.2) {
    parts.push(
      leg.current.alongKnots > 0
        ? tr('{knots} kn current with you', { knots: leg.current.alongKnots.toFixed(1) })
        : tr('{knots} kn current against you', {
            knots: Math.abs(leg.current.alongKnots).toFixed(1),
          }),
    );
  }
  if (leg.againstWind) parts.push(tr('wind against current, steeper sea'));
  return parts.join(' · ');
}

/**
 * The strongest and highest of the whole route: "Wind up to 14 kn, gusts 20 · waves
 * up to 0.8 m". Null when nothing at all is forecast. What part of the route has
 * no forecast is the caller's to say beside it.
 */
export function seaRouteHeadline(weather: readonly SeaWeather[]): string | null {
  const winds = weather.flatMap((w) => (w.wind ? [w.wind] : []));
  const waves = weather.flatMap((w) => (w.waves ? [w.waves.heightM] : []));
  if (winds.length === 0 && waves.length === 0) return null;
  const wind = Math.round(Math.max(...winds.map((w) => w.knots)));
  const gust = Math.round(Math.max(...winds.map((w) => w.gustKnots ?? 0)));
  return [
    winds.length === 0
      ? tr('No wind forecast')
      : tr('Wind up to {wind} kn{value}', {
          wind,
          value: gust >= wind + 5 ? tr(', gusts {gust}', { gust }) : '',
        }),
    waves.length === 0
      ? tr('no wave forecast')
      : Math.max(...waves) < 0.05
        ? tr('waves under 0.1 m')
        : tr('waves up to {waveText}', { waveText: waveText(Math.max(...waves)) }),
  ].join(' · ');
}
