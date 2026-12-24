import {
  encodeSpeedLimitRing,
  NM_M,
  rhumbDestination,
  speedLimitCellOf,
  type LngLat,
  type SeaNotice,
  type SeaSpeedLimitArea,
} from '@atlas/core';
import { describe, expect, it } from 'vitest';

import { noticesInOrder, speedLimitLine, type BoatNotice } from './notice.js';
import { boatSeaNotices, noticesAlongRoute } from './notices.js';
import {
  boatSpeedLimit,
  overSeaSpeedLimit,
  seaSpeedLimitApplies,
  seaSpeedLimitAt,
  seaSpeedLimitPeriod,
} from './speedLimit.js';

const at = { lat: 59.4, lng: 10.6 };
const box = (d: number): LngLat[] => [
  [at.lng - d, at.lat - d],
  [at.lng + d, at.lat - d],
  [at.lng + d, at.lat + d],
  [at.lng - d, at.lat + d],
  [at.lng - d, at.lat - d],
];
const area = (over: Partial<SeaSpeedLimitArea> = {}): SeaSpeedLimitArea => ({
  id: 'a',
  knots: 5,
  from: '01.01',
  to: '31.12',
  regulation: 'Forskrift',
  polygons: [[encodeSpeedLimitRing(box(0.01))]],
  ...over,
});
const cell = (...areas: SeaSpeedLimitArea[]) => ({ ...speedLimitCellOf(at), asOf: '2026-12-24', areas }); // prettier-ignore
const JULY = Date.UTC(2026, 6, 10, 12);
const DECEMBER = Date.UTC(2026, 11, 10, 12);

describe('seaSpeedLimitAt', () => {
  it('keeps "none registered" and "not loaded" apart', () => {
    expect(seaSpeedLimitAt(at, JULY, [])).toEqual({ kind: 'unknown' });
    expect(seaSpeedLimitAt(at, JULY, [cell()])).toMatchObject({ kind: 'none' });
    expect(boatSpeedLimit({ kind: 'unknown' }, 5)).toMatchObject({ knots: null, text: 'Not loaded', exceeded: false }); // prettier-ignore
    expect(boatSpeedLimit({ kind: 'none', asOf: '' }, 5)).toMatchObject({ knots: null, text: 'None registered' }); // prettier-ignore
  });

  it('takes the lowest of overlapping limits, and an unstated one never hides a number', () => {
    const cells = [cell(area({ knots: 8 }), area({ knots: 5 }), area({ knots: null }))];
    expect(seaSpeedLimitAt(at, JULY, cells)).toMatchObject({ kind: 'limit', knots: 5 });
    expect(seaSpeedLimitAt(at, JULY, [cell(area({ knots: null }))])).toMatchObject({ kind: 'unstated' }); // prettier-ignore
  });

  it('does not apply inside a hole or outside the season', () => {
    const holed = area({ polygons: [[box(0.01), box(0.001)].map(encodeSpeedLimitRing)] });
    expect(seaSpeedLimitAt(at, JULY, [cell(holed)]).kind).toBe('none');
    const summer = [cell(area({ from: '01.05', to: '20.08' }))];
    expect(seaSpeedLimitAt(at, JULY, summer).kind).toBe('limit');
    const winter = seaSpeedLimitAt(at, DECEMBER, summer);
    expect(winter).toMatchObject({
      kind: 'none',
      seasonal: { knots: 5, period: '1 May to 20 Aug' },
    });
    expect(boatSpeedLimit(winter, 9)).toMatchObject({ note: '5 kn, 1 May to 20 Aug', exceeded: false }); // prettier-ignore
  });

  it('counts a season on Norway’s calendar, over new year, and to its last day', () => {
    const last = { from: '01.05', to: '20.08' };
    expect(seaSpeedLimitApplies(last, Date.UTC(2026, 7, 20, 21, 30))).toBe(true);
    expect(seaSpeedLimitApplies(last, Date.UTC(2026, 7, 20, 22, 30))).toBe(false);
    expect(seaSpeedLimitApplies({ from: '01.10', to: '31.03' }, DECEMBER)).toBe(true);
    expect(seaSpeedLimitApplies({ from: '01.10', to: '31.03' }, JULY)).toBe(false);
    expect(seaSpeedLimitApplies({ from: '', to: '' }, JULY)).toBe(true);
    expect(seaSpeedLimitPeriod({ from: '01.01', to: '31.12' })).toBe('All year');
  });

  it('is over the limit only by more than the speed wanders, and never at an unknown speed', () => {
    const answer = seaSpeedLimitAt(at, JULY, [cell(area())]);
    expect(overSeaSpeedLimit(answer, 5.2)).toBe(false);
    expect(overSeaSpeedLimit(answer, 5.6)).toBe(true);
    expect(boatSpeedLimit(answer, null).exceeded).toBe(false);
    expect(boatSpeedLimit(answer, 3.2)).toMatchObject({ knots: 5, text: '5 kn', exceeded: true });
  });
});

const notice = (id: string, p: { lat: number; lng: number }, over: Partial<SeaNotice> = {}): SeaNotice => ({
  id,
  kind: 'warning',
  title: id,
  text: '',
  ref: id,
  publishedAt: 0,
  geometry: { type: 'MultiPoint', coordinates: [[p.lng, p.lat]] },
  ...over,
}); // prettier-ignore
const east = (nm: number, offNm = 0) =>
  rhumbDestination(rhumbDestination(at, 90, nm * NM_M), 0, offNm * NM_M);
const region = (nm: number): SeaNotice['geometry'] => {
  const c = east(nm);
  const ring = box(0.02).map(([lng, lat]): LngLat => [lng - at.lng + c.lng, lat - at.lat + c.lat]);
  return { type: 'MultiPolygon', coordinates: [[ring]] };
};

describe('noticesAlongRoute', () => {
  const route = [at, east(6), east(12)];

  it('lists what is near the line in the order the boat meets it, with times', () => {
    const found = noticesAlongRoute(
      route,
      [notice('far', east(5, 2)), notice('second', east(9, 0.3)), notice('first', east(3))],
      { speedKn: 6, departAt: JULY },
    );
    expect(found.map((f) => f.notice.id)).toEqual(['first', 'second']);
    expect(found[1]!.distanceM / NM_M).toBeCloseTo(9, 1);
    expect(found[1]!.offM / NM_M).toBeCloseTo(0.3, 2);
    expect((found[1]!.at! - JULY) / 3_600_000).toBeCloseTo(1.5, 1);
  });

  it('counts an area the route runs through although no corner is near', () => {
    const [hit] = noticesAlongRoute(route, [notice('area', at, { geometry: region(8) })]);
    expect(hit!.offM).toBe(0);
    expect(hit!.distanceM / NM_M).toBeGreaterThan(6.5);
    expect(hit!.distanceM / NM_M).toBeLessThan(8);
  });

  it('leaves out what is over, not begun, or already in the chart', () => {
    const ids = (over: Partial<SeaNotice>, corrections = false) =>
      noticesAlongRoute(route, [notice('n', east(3), over)], { speedKn: 6, departAt: JULY, corrections }).length; // prettier-ignore
    expect(ids({ endsAt: JULY - 1 })).toBe(0);
    // Over by the time the boat is there.
    expect(ids({ endsAt: JULY + 60_000 })).toBe(0);
    expect(ids({ startsAt: JULY + 9e9 })).toBe(0);
    expect(ids({ kind: 'correction' })).toBe(0);
    expect(ids({ kind: 'correction' }, true)).toBe(1);
  });

  it('has nothing to say about a single point', () => {
    expect(noticesAlongRoute([at], [notice('n', at)])).toEqual([]);
  });
});

describe('boatSeaNotices', () => {
  it('says what is within a mile, nearest first, and nothing that would keep changing', () => {
    const found = boatSeaNotices(
      at,
      [
        notice('near', east(0.8)),
        notice('here', at, { geometry: region(0), kind: 'firing' }),
        notice('beyond', east(1.4)),
        notice('plan', east(0.1), { kind: 'preliminary' }),
      ],
      JULY,
    );
    expect(found.map((n) => [n.id, n.detail])).toEqual([
      ['sea-here', 'Firing exercise here · here'],
      ['sea-near', 'Navigational warning within 1 nm · near'],
    ]);
  });
});

it('has a line for why there is no number, and for a season', () => {
  const line = (kind: 'none' | 'unknown') => speedLimitLine(boatSpeedLimit(kind === 'none' ? { kind, asOf: '' } : { kind }, null)); // prettier-ignore
  expect(line('none')).toBe('Speed limit: none registered. Signs on the water decide');
  expect(line('unknown')).toBe('Speed limit: not loaded. A limit can apply here');
  expect(speedLimitLine({ knots: 5, text: '5 kn', exceeded: false })).toBeNull();
  expect(speedLimitLine({ knots: 5, text: '5 kn', note: '1 May to 20 Aug', exceeded: false })).toBe('Speed limit: 1 May to 20 Aug'); // prettier-ignore
});

it('puts several lookups in one list, the most urgent first', () => {
  const n = (id: string, level: BoatNotice['level']): BoatNotice => ({ id, level, title: id, atMs: 0 }); // prettier-ignore
  const merged = noticesInOrder(
    [n('a', 'info'), n('b', 'warning')],
    [n('rock', 'danger'), n('a', 'info'), n('c', 'warning')],
  );
  expect(merged.map((m) => m.id)).toEqual(['rock', 'b', 'c', 'a']);
});
