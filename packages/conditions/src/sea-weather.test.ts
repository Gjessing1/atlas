import { KNOT_MPS, NM_M, rhumbDestination, type LatLng } from '@atlas/core';
import { describe, expect, it } from 'vitest';

import {
  dangerousWavesOnRoute,
  seaLegWeather,
  seaLegWords,
  seaRouteHeadline,
  seaRouteSamples,
  seaWeatherAt,
  sideOfBoat,
  type OceanForecast,
  type SeaRoutePlan,
} from './sea-weather.js';
import type { WeatherForecast } from './weather.js';

const HOUR = 3_600_000;
const T0 = Date.UTC(2026, 6, 1, 6);
const iso = (hours: number) => new Date(T0 + hours * HOUR).toISOString();

const start: LatLng = { lat: 59, lng: 10 };
/** Due north, so a bearing and a side read the same. */
const north = (nm: number, from = start) => rhumbDestination(from, 0, nm * NM_M);
const plan = (...points: LatLng[]): SeaRoutePlan => ({ points, speedKn: 6, departAt: T0 });

const wind = (knots: number, fromDir: number, gust: number | null = null, hours = [0, 1, 2, 3]) =>
  ({
    series: hours.map((h) => ({
      time: iso(h),
      windSpeed: knots * KNOT_MPS,
      windFromDir: fromDir,
      windGust: gust === null ? null : gust * KNOT_MPS,
    })),
  }) as unknown as WeatherForecast;
const ocean = (waveHeight: number | null, waveFromDir: number | null, kn = 0, toDir = 0) =>
  ({
    series: [0, 1, 2, 3].map((h) => ({
      time: iso(h),
      waveHeight,
      waveFromDir,
      currentSpeed: kn * KNOT_MPS,
      currentToDir: toDir,
      waterTemp: null,
    })),
  }) as unknown as OceanForecast;

describe('seaRouteSamples', () => {
  it('asks at every turn, every hour between, and at the end', () => {
    const samples = seaRouteSamples(plan(start, north(12), north(15)));
    expect(samples.map((s) => Math.round(s.distanceM / NM_M))).toEqual([0, 6, 12, 15]);
    expect(samples.map((s) => (s.at - T0) / HOUR)).toEqual([
      expect.closeTo(0, 3),
      expect.closeTo(1, 3),
      expect.closeTo(2, 3),
      expect.closeTo(2.5, 3),
    ]);
    expect(samples.map((s) => s.leg)).toEqual([0, 0, 1, 1]);
  });

  it('thins a long route evenly and keeps both ends', () => {
    const samples = seaRouteSamples(plan(start, north(200)));
    expect(samples).toHaveLength(12);
    expect(samples[0]!.distanceM).toBe(0);
    expect(samples.at(-1)!.distanceM / NM_M).toBeCloseTo(200, 1);
  });

  it('asks nothing without a line or a speed', () => {
    expect(seaRouteSamples(plan(start))).toEqual([]);
    expect(seaRouteSamples({ ...plan(start, north(5)), speedKn: 0 })).toEqual([]);
    expect(seaRouteSamples(plan(start, start))).toEqual([]);
  });
});

it('knows which side something comes from', () => {
  expect(sideOfBoat(0, 0)).toBe('ahead');
  expect(sideOfBoat(350, 80)).toBe('left');
  expect(sideOfBoat(180, 0)).toBe('behind');
  expect(sideOfBoat(10, 325)).toBe('ahead-right');
});

describe('seaWeatherAt', () => {
  const [sample] = seaRouteSamples(plan(start, north(5)));

  it('reads a current by where it goes, and wind against it', () => {
    // Heading north. Current setting south holds the boat back; a southerly wind meets it.
    const w = seaWeatherAt(sample!, wind(15, 180), ocean(1.2, 200, 1, 180));
    expect(w.current!.alongKnots).toBeCloseTo(-1, 5);
    expect(w.current!.againstWind).toBe(true);
    expect(w.wind!.side).toBe('behind');
    // A northerly wind runs with that current.
    const with_ = seaWeatherAt(sample!, wind(15, 0), ocean(1.2, 0, 1, 180));
    expect(with_.current!.againstWind).toBe(false);
  });

  it('says nothing where there is no forecast, or none for that hour', () => {
    expect(seaWeatherAt(sample!, null, ocean(null, null))).toMatchObject({
      wind: null,
      waves: null,
    });
    const late = { ...sample!, at: T0 + 24 * HOUR };
    expect(seaWeatherAt(late, wind(10, 0), ocean(1, 0))).toMatchObject({ wind: null, waves: null });
  });
});

describe('in words', () => {
  const samples = seaRouteSamples(plan(start, north(6), north(12)));
  const weather = [
    seaWeatherAt(samples[0]!, wind(8, 0, 10), ocean(0.3, 0)),
    seaWeatherAt(samples[1]!, wind(14, 45, 22), ocean(0.8, 0, 0.5, 180)),
    seaWeatherAt(samples[2]!, wind(12, 45), null),
  ];

  it('gives each leg its worst', () => {
    const legs = seaLegWeather(plan(start, north(6), north(12)), weather);
    expect(legs).toHaveLength(2);
    expect(seaLegWords(legs[0]!)).toBe('8 kn wind, from ahead · 0.3 m waves');
    expect(seaLegWords(legs[1]!)).toBe('14 kn wind, gusts 22, ahead on the right · 0.8 m waves · 0.5 kn current against you'); // prettier-ignore
    expect(legs.map((l) => l.incomplete)).toEqual([false, true]);
  });

  it('does not print a flat sea as 0.0 m', () => {
    const flat = [seaWeatherAt(samples[0]!, wind(8, 0, 10), ocean(0.02, 0))];
    expect(seaRouteHeadline(flat)).toBe('Wind up to 8 kn · waves under 0.1 m');
    const legs = seaLegWeather(plan(start, north(6)), [flat[0]!, flat[0]!]);
    expect(seaLegWords(legs[0]!)).toBe('8 kn wind, from ahead · under 0.1 m waves');
  });

  it('names what is not forecast', () => {
    expect(seaLegWords({ wind: null, waves: null, current: null, againstWind: false })).toBe('No wind forecast · no wave forecast'); // prettier-ignore
    expect(seaRouteHeadline([])).toBeNull();
    expect(seaRouteHeadline(weather)).toBe('Wind up to 14 kn, gusts 22 · waves up to 0.8 m');
    expect(seaRouteHeadline([{ ...weather[0]!, waves: null }])).toBe('Wind up to 8 kn · no wave forecast'); // prettier-ignore
  });

  it('gives a leg that lost its sample the nearest one, on its own course', () => {
    const back = plan(start, north(6), start);
    const legs = seaLegWeather(back, [weather[0]!]);
    expect(legs[1]!.wind!.side).toBe('behind');
  });
});

describe('dangerousWavesOnRoute', () => {
  // Across Stadhavet, warned for southwest over west and north.
  const across = plan({ lat: 62.25, lng: 4.6 }, { lat: 62.25, lng: 5.2 });
  const judged = (w: WeatherForecast | null, o: OceanForecast | null) => {
    const weather = seaRouteSamples(across).map((s) => seaWeatherAt(s, w, o));
    return dangerousWavesOnRoute(across, weather).find((d) => d.area.name === 'Stadhavet');
  };

  it('warns when the forecast is what the area is known for', () => {
    const hit = judged(wind(5, 90), ocean(2.1, 270))!;
    expect(hit.forecast).toBe('match');
    expect(hit.title).toBe('Stadhavet: dangerous waves possible');
    expect(hit.reason).toBe('Forecast 2.1 m waves from west, a direction this area is warned for.');
  });

  it('still names the area in other weather, and without a forecast', () => {
    expect(judged(wind(20, 90), ocean(0.4, 270))).toMatchObject({
      forecast: 'no-match',
      reason: expect.stringMatching(/^Worst with wind or waves from southwest/) as string,
    });
    expect(judged(null, null)).toMatchObject({
      forecast: 'unknown',
      reason: expect.stringMatching(/No forecast for when you are there\.$/) as string,
    });
  });

  it('leaves out areas the route does not cross', () => {
    expect(dangerousWavesOnRoute(plan(start, north(5)), [])).toEqual([]);
  });
});
