import type { TransitNearbyResult } from '@atlas/transit';
import { describe, expect, it, vi } from 'vitest';

import { RouteHints } from './transit-hints.js';

const quay = (name: string, longitude: number) => ({
  latitude: 59.9,
  longitude,
  stopPlace: { id: `S:${name}`, name, parent: null },
});
const patterns = {
  data: {
    j0: {
      transportMode: 'bus',
      journeyPattern: {
        id: 'P1',
        quays: [quay('A', 10.7), quay('Torget', 10.72), quay('C', 10.74)],
        stopToStopGeometries: [],
      },
    },
  },
};
const hubs = {
  data: {
    stopPlaces: [{ id: 'S:Torget', name: 'Torget', quays: [{ lines: [{ id: 'L1' }] }] }],
  },
};

const board: TransitNearbyResult = {
  more: false,
  stops: [
    {
      stop: { id: 'S:A', name: 'A', position: { lat: 59.9, lng: 10.7 } },
      departures: [
        {
          id: 'd',
          mode: 'bus',
          aimedDepartureMs: 0,
          expectedDepartureMs: 0,
          realtime: false,
          cancelled: false,
          destination: 'C',
          line: { publicCode: '1' },
          quay: {},
          situations: [],
          serviceJourneyId: 'J1',
          journeyPatternId: 'P1',
          stopPosition: 0,
        },
      ],
    },
  ],
};
const answer = async (body: object): Promise<unknown> =>
  (body as { query: string }).query.includes('Patterns') ? patterns : hubs;
const row = (result: TransitNearbyResult) => result.stops[0]!.departures[0]!;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('RouteHints', () => {
  it('asks about a board once, and again when the timetable may have changed', async () => {
    let now = 1;
    const ask = vi.fn(answer);
    const hints = new RouteHints(ask, 1000, () => now);
    const onError = vi.fn();
    expect(row(await hints.add(board, onError))).toMatchObject({ heading: 90, via: ['Torget'] });
    expect(ask).toHaveBeenCalledTimes(2);
    await hints.add(board, onError);
    expect(ask).toHaveBeenCalledTimes(2);
    now += 7 * 60 * 60_000;
    await hints.add(board, onError);
    expect(ask).toHaveBeenCalledTimes(4);
    expect(onError).not.toHaveBeenCalled();
  });

  it('does not hold the departures up, and has the answer ready for the next refresh', async () => {
    let arrive = () => {};
    const slow = new Promise<void>((resolve) => (arrive = resolve));
    const hints = new RouteHints(async (body) => {
      await slow;
      return answer(body);
    }, 5);
    expect(row(await hints.add(board, () => {}))).not.toHaveProperty('heading');
    arrive();
    await settle();
    expect(row(await hints.add(board, () => {}))).toMatchObject({ heading: 90, via: ['Torget'] });
  });

  it('forgets a failure but remembers that a run has no pattern', async () => {
    const ask = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue({ data: {} });
    const hints = new RouteHints(ask, 1000);
    const onError = vi.fn();
    expect(row(await hints.add(board, onError))).toEqual(row(board));
    expect(onError).toHaveBeenCalledTimes(1);
    await hints.add(board, onError);
    expect(ask).toHaveBeenCalledTimes(2);
    await hints.add(board, onError);
    expect(ask).toHaveBeenCalledTimes(2);
  });
});
