import { describe, expect, it } from 'vitest';
import { assessConditions, assessShoreBite } from './conditions.js';
import { buildPlanner } from './planner.js';
import { tideMovement, type TideEvent } from './tide.js';
import type { WeatherForecast, WeatherPoint } from './weather.js';

const HOUR = 3600_000;
const T0 = Date.parse('2026-06-10T00:00:00Z');
const turns = (rangeCm: number): TideEvent[] =>
  [0, 6, 12, 18, 24, 30].map((hour, i) => ({
    kind: i % 2 ? 'high' : 'low',
    at: T0 + hour * HOUR,
    heightCm: i % 2 ? rangeCm : 0,
  }));

const point = (time: number): WeatherPoint =>
  ({
    time: new Date(time).toISOString(),
    airTemp: 12,
    windSpeed: 4,
    windFromDir: 200,
    cloud: 100,
    precip: 0,
    pressure: 1010,
    humidity: 70,
  }) as unknown as WeatherPoint;

describe('tide movement', () => {
  it('stands still at the turn and runs hardest between two', () => {
    const events = turns(200);
    expect(tideMovement(events, T0)!.flow).toBeCloseTo(0);
    expect(tideMovement(events, T0 + 3 * HOUR)).toMatchObject({ rising: true, rangeCm: 200 });
    expect(tideMovement(events, T0 + 3 * HOUR)!.flow).toBeCloseTo(1);
    expect(tideMovement(events, T0 + 9 * HOUR)!.rising).toBe(false);
  });

  it('answers nothing outside the predictions or across a missing turn', () => {
    const events = turns(200);
    expect(tideMovement(events, T0 - HOUR)).toBeNull();
    expect(tideMovement(events, T0 + 40 * HOUR)).toBeNull();
    expect(tideMovement([events[0]!, events[2]!], T0 + HOUR)).toBeNull();
    expect(tideMovement([], T0)).toBeNull();
  });
});

describe('shore bite', () => {
  const at = (flow: number, rangeCm: number) =>
    assessShoreBite({
      point: point(T0),
      sunAltitudeDeg: 30,
      tide: { flow, rangeCm, rising: true },
    });

  it('lets the tide decide where it is large and hardly count where it is small', () => {
    const swing = (rangeCm: number) => at(1, rangeCm).score - at(0, rangeCm).score;
    expect(swing(240)).toBeGreaterThan(2 * swing(30));
    expect(at(0, 30).factors.find((f) => f.key === 'tide')!.detail).toMatch(/small tide/);
  });

  it('replaces the lake factors, and leaves an unknown tide out', () => {
    const keys = (tide: null | undefined) =>
      assessConditions('fishing', { point: point(T0), sunAltitudeDeg: 5, tide }).factors.map(
        (f) => f.key,
      );
    expect(keys(null)).toEqual(['light', 'wind']);
    expect(keys(undefined)).not.toEqual(keys(null));
  });

  it('warns about swell in strong wind', () => {
    const { factors } = assessShoreBite({
      point: { ...point(T0), windSpeed: 12 },
      sunAltitudeDeg: 5,
      tide: null,
    });
    expect(factors.find((f) => f.key === 'wind')).toMatchObject({ rating: 'poor' });
  });

  it('puts the best hour mid-tide on a coast with a real tide', () => {
    const forecast = {
      lat: 68,
      lng: 14,
      series: Array.from({ length: 24 }, (_, h) => point(T0 + h * HOUR)),
    } as unknown as WeatherForecast;
    const rows = buildPlanner(forecast, {
      kind: 'fishing',
      tides: turns(250),
      now: new Date(T0),
    });
    const score = (hour: number) => rows[hour]!.assessment!.score;
    expect(score(8)).toBeGreaterThan(score(5));
    expect(score(8)).toBeGreaterThan(score(12));
  });
});
