import { encodePolyline } from '@atlas/core';
import { describe, expect, it } from 'vitest';

import {
  buildEnturPatternsRequest,
  nearbyPatterns,
  parseEnturHubsResponse,
  parseEnturPatternsResponse,
  viaStops,
  withRouteHints,
  type TransitPattern,
} from './hints.js';
import type { TransitDeparture } from './model.js';
import type { TransitNearbyResult } from './nearby.js';

const HOME = { lat: 59.9, lng: 10.7 };
/** Metres east and north of the boarding stop. */
const off = (east: number, north: number) => ({
  lat: HOME.lat + north / 111_320,
  lng: HOME.lng + east / (111_320 * Math.cos((HOME.lat * Math.PI) / 180)),
});

interface Stop {
  name: string;
  at: { lat: number; lng: number };
  parent?: string;
  priority?: string;
}
const stop = (name: string, east: number, north: number, over: Partial<Stop> = {}): Stop => ({
  name,
  at: off(east, north),
  ...over,
});

/** Entur's answer for one run; a hop is the points between its two stops, or a bare line. */
function journey(stops: Stop[], bends: ([number, number][] | null)[] = [], mode = 'bus') {
  return {
    data: {
      j0: {
        transportMode: mode,
        journeyPattern: {
          id: 'P1',
          quays: stops.map(({ name, at, parent, priority }) => ({
            latitude: at.lat,
            longitude: at.lng,
            stopPlace: {
              id: `S:${name}`,
              name,
              stopInterchangePriority: priority ?? 'allowed',
              parent: parent ? { id: `M:${parent}`, name: parent } : null,
            },
          })),
          stopToStopGeometries: stops.slice(0, -1).map(({ at }, index) => {
            const line = [
              at,
              ...(bends[index] ?? []).map(([e, n]) => off(e, n)),
              stops[index + 1]!.at,
            ];
            return {
              pointsOnLink: {
                length: line.length,
                points: encodePolyline(line, 5),
              },
            };
          }),
        },
      },
    },
  };
}

const parse = (...args: Parameters<typeof journey>): TransitPattern =>
  parseEnturPatternsResponse(journey(...args))[0]!;
const near = (degrees: number) => (value: number | null) =>
  value !== null && Math.abs(((value - degrees + 540) % 360) - 180) < 12;

describe('the heading of a run', () => {
  it('follows the line round the block, not the way it first pulls out', () => {
    const { stops } = parse(
      [stop('A', 0, 0), stop('B', 900, 0)],
      [
        [
          [0, 80],
          [-60, 80],
          [-60, -40],
          [400, -20],
        ],
      ],
    );
    expect(stops[0]!.heading).toSatisfy(near(90));
  });

  it('is where the run goes next, not where it ends', () => {
    const { stops } = parse(
      [stop('A', 0, 0), stop('B', -900, 0), stop('C', 5000, 0)],
      [[[-400, 10]]],
    );
    expect(stops[0]!.heading).toSatisfy(near(270));
  });

  it('uses the next stops where no line is published', () => {
    const { stops } = parse([stop('A', 0, 0), stop('B', 40, 200), stop('C', 0, 3000)]);
    expect(stops[0]!.heading).toSatisfy(near(0));
  });

  it('looks further ahead for a train than for a bus', () => {
    const line: Parameters<typeof journey> = [
      [stop('A', 0, 0), stop('B', 0, 9000)],
      [
        [
          [600, 0],
          [600, 3000],
        ],
      ],
    ];
    expect(parse(...line).stops[0]!.heading).toSatisfy(near(90));
    expect(parse(line[0], line[1], 'rail').stops[0]!.heading).toSatisfy(near(11));
  });

  it('is nothing at the end of the line, or where the next stop is across the street', () => {
    const { stops } = parse([stop('A', 0, 0), stop('B', 900, 0), stop('C', 950, 0)]);
    expect(stops.map(({ heading }) => heading === null)).toEqual([false, true, true]);
  });

  it('has no use for a pattern with a stop it cannot place', () => {
    const body = journey([stop('A', 0, 0), stop('B', 900, 0), stop('C', 1800, 0)]);
    (body.data.j0.journeyPattern.quays[1] as { latitude: unknown }).latitude = null;
    expect(parseEnturPatternsResponse(body)).toEqual([]);
  });

  it('keeps the runs Entur still has when one is gone', () => {
    const body = { ...journey([stop('A', 0, 0), stop('B', 900, 0)]), errors: [{ message: 'x' }] };
    expect(parseEnturPatternsResponse({ ...body, data: { ...body.data, j1: null } })).toHaveLength(
      1,
    );
    expect(() => parseEnturPatternsResponse({ errors: [{ message: 'down' }] })).toThrow('down');
  });
});

describe('hub scores', () => {
  it('count lines once, up to a point, and know a station by its name', () => {
    const place = (name: string, ...quays: string[][]) => ({
      id: name,
      name,
      quays: quays.map((lines) => ({ lines: lines.map((id) => ({ id })) })),
    });
    const many = Array.from({ length: 60 }, (_, i) => `L${i}`);
    const scores = parseEnturHubsResponse({
      data: {
        stopPlaces: [
          place('Bakken', ['1', '2'], ['2', '1']),
          place('Lysaker stasjon', ['1', '2']),
          place('Torget', many),
          null,
        ],
      },
    });
    expect([...scores.values()]).toEqual([2, 10, 20]);
  });
});

describe('viaStops', () => {
  const run = [
    stop('Solli', 0, 0),
    stop('Bakken', 800, 0),
    stop('Skøyen stasjon', 1600, 0),
    stop('Vika', 2400, 0),
    stop('Lysaker stasjon', 3200, 0),
    stop('Lysaker brygge', 3300, 0),
    stop('Fornebu', 5000, 0),
  ];
  const lines: Record<string, number> = {
    Solli: 30,
    Bakken: 2,
    'Skøyen stasjon': 18,
    Vika: 3,
    'Lysaker stasjon': 28,
    'Lysaker brygge': 20,
    Fornebu: 30,
  };
  const score = (id: string) => lines[id.slice(2)];
  const via = (
    stops: Stop[],
    destination = 'Snarøya',
    mode: 'bus' | 'rail' = 'bus',
    of: (id: string) => number | undefined = score,
  ) => viaStops(parse(stops), 0, { destination, mode }, of);

  it('names the best connected places in the order they are passed, each once', () => {
    expect(via(run)).toEqual(['Skøyen stasjon', 'Lysaker stasjon']);
    expect(via(run, 'Snarøya', 'rail')).toEqual(['Skøyen', 'Lysaker']);
  });

  it('leaves out what the sign already says, and the end of the line', () => {
    expect(via(run, 'Fornebu via Skøyen')).toEqual(['Lysaker stasjon']);
  });

  it('settles for one ordinary stop when there is no hub on the way', () => {
    expect(via([run[0]!, run[1]!, run[3]!, run[6]!])).toEqual(['Vika']);
  });

  it('names a loop’s stops neither twice nor as the place boarded at', () => {
    const loop = [run[0]!, run[2]!, stop('Solli', 10, 0), run[2]!, run[6]!];
    expect(via(loop)).toEqual(['Skøyen stasjon']);
  });

  it('counts the operators’ own priority, and says nothing about unknown stops', () => {
    const preferred = [run[0]!, run[1]!, stop('Vika', 2400, 0, { priority: 'preferred' }), run[6]!];
    expect(via(preferred)).toEqual(['Vika']);
    expect(via(run, 'Snarøya', 'bus', () => undefined)).toEqual([]);
  });
});

describe('withRouteHints', () => {
  const departure = (over: Partial<TransitDeparture> = {}): TransitDeparture => ({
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
    ...over,
  });
  const board = (id: string, ...departures: TransitDeparture[]): TransitNearbyResult => ({
    stops: [{ stop: { id, name: 'A', position: HOME }, departures }],
    more: false,
  });
  const pattern = parse([stop('A', 0, 0, { parent: 'A' }), stop('B', 900, 0), stop('C', 1800, 0)]);
  const hint = (result: TransitNearbyResult) =>
    withRouteHints(
      result,
      (id) => (id === 'P1' ? pattern : undefined),
      () => 12,
    ).stops[0]!.departures[0]!;

  it('works from the stop or the interchange it belongs to', () => {
    for (const id of ['S:A', 'M:A']) {
      expect(hint(board(id, departure()))).toMatchObject({ heading: 90, via: ['B'] });
    }
  });

  it('says nothing rather than guess when the pattern is unknown or boards elsewhere', () => {
    for (const [id, over] of [
      ['S:A', { journeyPatternId: 'P2' }],
      ['S:A', { journeyPatternId: undefined }],
      ['S:A', { stopPosition: 1 }],
      ['S:A', { stopPosition: 9 }],
      ['S:elsewhere', {}],
    ] as const) {
      const row = hint(board(id, departure(over)));
      expect(row).not.toHaveProperty('heading');
      expect(row).not.toHaveProperty('via');
    }
  });

  it('asks once per pattern, by any of its runs', () => {
    const wanted = nearbyPatterns(
      board('S:A', departure(), departure({ serviceJourneyId: 'J2' }), departure({ id: 'x' })),
    );
    expect([...wanted.keys()]).toEqual(['P1']);
    expect(buildEnturPatternsRequest([...wanted.values()]).variables).toEqual({ j0: 'J1' });
  });
});
