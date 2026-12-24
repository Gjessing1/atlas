import {
  encodeSpeedLimitRing,
  KNOT_MPS,
  NM_M,
  rhumbDestination,
  speedLimitCellOf,
  type LatLng,
  type SeaNotice,
} from '@atlas/core';
import type { BoatNotice } from '@atlas/navigation';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { BoatController } from './useBoat.js';
import { useBoatSea } from './useBoatSea.js';
import { useSeaRoute } from './useSeaRoute.js';

const T0 = Date.UTC(2026, 6, 1, 10);
const A: LatLng = { lat: 59.4, lng: 10.6 };
const east = (nm: number) => rhumbDestination(A, 90, nm * NM_M);
const stops = [{ pos: A }, { pos: east(6) }];

const notice = (over: Partial<SeaNotice> = {}): SeaNotice => ({
  id: 'navco-1/2026',
  kind: 'warning',
  title: 'Barge adrift',
  text: 'BARGE ADRIFT.',
  ref: 'Navco 1/26',
  publishedAt: T0,
  geometry: { type: 'MultiPoint', coordinates: [[east(3).lng, east(3).lat]] },
  ...over,
});
const steps = (point: object) => ({
  series: [0, 1, 2].map((h) => ({ time: new Date(T0 + h * 3_600_000).toISOString(), ...point })),
});
const WIND = steps({ windSpeed: 7 * KNOT_MPS, windFromDir: 90, windGust: null });
const SEA = steps({ waveHeight: 0.6, waveFromDir: 90, currentSpeed: 0, currentToDir: 0 });

type Reply = object | null;
let replies: { wind: Reply; sea: Reply; notices: Reply; limits: Reply };
/** A new server each time: the newest notices are kept per server. */
let origin = '';
let servers = 0;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  origin = `http://server-${++servers}`;
  replies = {
    wind: WIND,
    sea: SEA,
    notices: { notices: [notice()], sources: [{ name: 'Kystverket warnings', asOf: T0 }], unplaced: [] }, // prettier-ignore
    limits: null,
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const reply = url.includes('/ocean')
        ? replies.sea
        : url.includes('/api/weather')
          ? replies.wind
          : url.includes('/speed-limits/')
            ? replies.limits
            : replies.notices;
      return reply ? new Response(JSON.stringify(reply)) : new Response('', { status: 503 });
    }),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(700)));

describe('useSeaRoute', () => {
  const show = async (props: { stops: { pos: LatLng }[] | null } = { stops }) => {
    const hook = renderHook((p: typeof props) => useSeaRoute(origin, p.stops, 6, T0), {
      initialProps: props,
    });
    await settle();
    return hook;
  };

  it('puts the forecast and the warnings of the way in words', async () => {
    const { result } = await show();
    expect(result.current).toMatchObject({
      loading: false,
      headline: 'Wind up to 7 kn · waves up to 0.6 m',
      legs: ['7 kn wind, from ahead · 0.6 m waves'],
      gaps: [],
    });
    expect(result.current.items).toHaveLength(1);
    expect(result.current.items[0]).toMatchObject({
      level: 'warning',
      title: 'Barge adrift',
      where: expect.stringMatching(/^3\.0 nm out, about .* · on the line$/) as string,
    });
  });

  it('says what could not be read, and does not call it calm', async () => {
    replies = { wind: null, sea: steps({ waveHeight: null }), notices: null, limits: null };
    const { result } = await show();
    expect(result.current).toMatchObject({
      loading: false,
      headline: null,
      items: [],
      clear: false,
      gaps: [
        'The wind forecast could not be read',
        'No wave forecast for this route',
        'Notices and warnings could not be read',
      ],
    });
  });

  it('calls the way clear only when every source answered', async () => {
    const asOf = Date.now();
    replies.notices = { notices: [], sources: [{ name: 'Navco', asOf }], unplaced: [] };
    expect((await show()).result.current).toMatchObject({ items: [], clear: true });
  });

  it('does not call the way clear when one source is silent', async () => {
    replies.notices = { notices: [], sources: [{ name: 'Navco', asOf: null }], unplaced: [] };
    const { result } = await show();
    expect(result.current).toMatchObject({ items: [], clear: false });
    expect(result.current.gaps).toContain('Navco did not answer');
  });

  it('quotes a warning that names no position', async () => {
    replies.notices = { notices: [], sources: [], unplaced: ['GPS JAMMING.'] };
    const { result } = await show();
    expect(result.current.gaps).toEqual(['A warning in force names no position: “GPS JAMMING.”']);
  });

  it('shows nothing of one route under another', async () => {
    const { result, rerender } = await show();
    rerender({ stops: [{ pos: A }, { pos: east(9) }] });
    expect(result.current).toMatchObject({ loading: true, headline: null, legs: [] });
    await settle();
    expect(result.current.loading).toBe(false);
  });

  it('asks nothing without a sea route', async () => {
    const { result } = await show({ stops: null });
    expect(result.current).toMatchObject({ loading: false, items: [], gaps: [] });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('useBoatSea', () => {
  const rock: BoatNotice = { id: 'rock', level: 'danger', title: 'Rock ahead', atMs: 0 };
  const boat = (over: object = {}) =>
    ({
      phase: 'on',
      fix: { ...east(3), speedMps: 7 * KNOT_MPS },
      status: { state: 'live' },
      notices: [rock],
      speedLimit: null,
      ...over,
    }) as unknown as BoatController;
  const show = async (b: BoatController, store?: Parameters<typeof useBoatSea>[2]) => {
    const hook = renderHook((p: BoatController) => useBoatSea(p, origin, store), {
      initialProps: b,
    });
    await settle();
    return hook;
  };
  const cellAt = (p: LatLng) => {
    const d = 0.01;
    const ring = [[-d, -d], [d, -d], [d, d], [-d, d], [-d, -d]].map(([x, y]): [number, number] => [p.lng + x!, p.lat + y!]); // prettier-ignore
    return {
      ...speedLimitCellOf(p),
      asOf: '2026-07-01',
      areas: [{ id: 'a', knots: 5, from: '01.01', to: '31.12', regulation: 'x', polygons: [[encodeSpeedLimitRing(ring)]] }], // prettier-ignore
    };
  };

  it('adds its warnings to those another lookup raised, dangers first', async () => {
    const { result } = await show(boat());
    expect(result.current.notices.map((n) => n.id)).toEqual(['rock', 'sea-navco-1/2026']);
  });

  it('says "not loaded" until it knows, then the limit', async () => {
    const { result } = await show(boat());
    expect(result.current.speedLimit).toMatchObject({ knots: null, text: 'Not loaded' });
    replies.limits = cellAt(east(3));
    await act(async () => void (await vi.advanceTimersByTimeAsync(31_000)));
    expect(result.current.speedLimit).toMatchObject({ knots: 5, text: '5 kn', exceeded: true });
  });

  it('does not accuse on a speed that is not live', async () => {
    replies.limits = cellAt(east(3));
    const { result } = await show(boat({ status: { state: 'stale' } }));
    expect(result.current.speedLimit).toMatchObject({ knots: 5, exceeded: false });
  });

  it('answers without coverage from what the device kept', async () => {
    const files: Record<string, string> = {
      'sea-notices': JSON.stringify(replies.notices),
      [`sea-speed-limits-${cellAt(east(3)).x}-${cellAt(east(3)).y}`]: JSON.stringify(
        cellAt(east(3)),
      ),
    };
    replies = { wind: null, sea: null, notices: null, limits: null };
    const store = { read: async (key: string) => files[key] ?? null, write: async () => {} };
    const { result } = await show(boat(), store);
    expect(result.current.speedLimit!.text).toBe('5 kn');
    expect(result.current.notices).toHaveLength(2);
  });

  it('says so when nothing at all is known of the warnings', async () => {
    replies.notices = null;
    const { result } = await show(boat());
    expect(result.current.notices.map((n) => n.title)).toEqual([
      'Rock ahead',
      'Warnings not loaded',
    ]);
  });

  it('asks nothing with the screen closed', async () => {
    const { result } = await show(boat({ phase: 'off', notices: [] }));
    expect(result.current).toMatchObject({ notices: [], speedLimit: null });
    expect(fetch).not.toHaveBeenCalled();
  });
});
