import { encodePolyline } from '@atlas/core';
import { describe, expect, it } from 'vitest';

import { fetchTransitNearby, fetchTransitService } from './client.js';
import {
  buildEnturNearbyRequest,
  parseEnturNearbyResponse,
  parseEnturServiceResponse,
} from './entur.js';
import type { TransitDeparture } from './model.js';
import {
  departureInLabel,
  departureIsLive,
  headingArrow,
  laterDeparturesLabel,
  nearbyStatusLabel,
  nearbyStopFeatures,
  nearbyStopsFrame,
  pickServiceEntries,
  serviceEntryLabel,
  serviceEntryNote,
  serviceRouteFeatures,
  serviceRouteFrame,
  serviceRouteLines,
  stopGroups,
  stopWalkLabel,
  transitNotices,
  type TransitNearbyStop,
  type TransitServiceRoute,
} from './nearby.js';

const NOW = Date.parse('2026-12-23T11:00:00+01:00');
const inMinutes = (minutes: number) => NOW + minutes * 60_000;

function departure(
  code: string,
  minutes: number,
  over: Partial<TransitDeparture> = {},
): TransitDeparture {
  const ms = inMinutes(minutes);
  return {
    id: `${code}-${minutes}-${over.destination ?? 'Sentrum'}`,
    mode: 'bus',
    aimedDepartureMs: ms,
    expectedDepartureMs: ms,
    realtime: true,
    cancelled: false,
    destination: 'Sentrum',
    direction: 'inbound',
    line: { id: `RUT:Line:${code}`, publicCode: code },
    quay: { id: 'NSR:Quay:1', publicCode: 'A' },
    situations: [],
    ...over,
  };
}

const stop = (
  id: string,
  distanceM: number,
  ...departures: TransitDeparture[]
): TransitNearbyStop => ({
  stop: { id, name: id, position: { lat: 59.91, lng: 10.71 }, distanceM },
  departures,
});

const codes = (groups: ReturnType<typeof stopGroups>) =>
  groups.map(({ stop: { id }, entries }) => [
    id,
    ...entries.map((entry) => `${entry.line.publicCode} ${entry.destination}`),
  ]);

describe('stopGroups', () => {
  it('keeps directions, short runs and other operators apart under one number', () => {
    const groups = stopGroups(
      [
        stop(
          'Solli',
          199,
          departure('30', 2, { destination: 'Nydalen' }),
          departure('30', 4, { destination: 'Bygdøy', direction: 'outbound' }),
          departure('30', 9, { destination: 'Nydalen' }),
          departure('30', 11, { destination: 'Majorstuen' }),
          departure('30', 12, {
            destination: 'Nydalen',
            line: { id: 'BRA:Line:30', publicCode: '30' },
          }),
        ),
      ],
      NOW,
    );
    expect(groups[0]!.entries).toHaveLength(4);
    const nydalen = groups[0]!.entries.find((e) => e.key.includes('RUT:Line:30|inbound|nydalen'))!;
    expect(nydalen.departures).toHaveLength(2);
  });

  it('orders rows by line, not by the clock, so a refresh does not shuffle them', () => {
    const rows = stopGroups(
      [stop('Solli', 10, departure('21', 1), departure('3', 8), departure('13', 2))],
      NOW,
    )[0]!.entries.map((entry) => entry.line.publicCode);
    expect(rows).toEqual(['3', '13', '21']);
  });

  it('drops what has left and skips a cancelled run for the next time', () => {
    const [group] = stopGroups(
      [
        stop(
          'Solli',
          10,
          departure('21', -2),
          departure('21', 3, { cancelled: true }),
          departure('21', 9),
        ),
      ],
      NOW,
    );
    expect(group!.entries[0]!.departures).toHaveLength(2);
    expect(group!.entries[0]!.next?.expectedDepartureMs).toBe(inMinutes(9));
  });
});

describe('pickServiceEntries', () => {
  const busy = stop(
    'Solli',
    199,
    ...['13', '21', '30', '31', '15'].map((code, index) => departure(code, index + 1)),
  );

  it('leaves room for the next stop and never repeats a service farther away', () => {
    const groups = stopGroups(
      [busy, stop('Niels Juels gate', 329, departure('15', 1), departure('12', 6))],
      NOW,
    );
    expect(codes(pickServiceEntries(groups))).toEqual([
      ['Solli', '13 Sentrum', '21 Sentrum', '30 Sentrum', '31 Sentrum'],
      ['Niels Juels gate', '12 Sentrum'],
    ]);
  });

  it('does not let a distant stop displace the nearest one', () => {
    const groups = stopGroups([busy, stop('Far', 1200, departure('99', 1))], NOW);
    expect(codes(pickServiceEntries(groups))).toEqual([
      ['Solli', '13 Sentrum', '15 Sentrum', '21 Sentrum', '30 Sentrum', '31 Sentrum'],
    ]);
  });

  it('starts at the first stop that has anything', () => {
    const groups = stopGroups([stop('Empty', 100), stop('Far', 900, departure('99', 1))], NOW);
    expect(codes(pickServiceEntries(groups))).toEqual([['Far', '99 Sentrum']]);
  });

  it('keeps the rows already shown when something else leaves sooner', () => {
    const groups = stopGroups([busy], NOW);
    const late = groups[0]!.entries.find((entry) => entry.line.publicCode === '15')!;
    expect(codes(pickServiceEntries(groups, 1, [late.key]))).toEqual([['Solli', '15 Sentrum']]);
  });
});

describe('times', () => {
  it('counts minutes, then gives the clock', () => {
    expect(departureInLabel(inMinutes(0.9), NOW)).toBe('Now');
    expect(departureInLabel(inMinutes(4.5), NOW)).toBe('4 min');
    expect(departureInLabel(inMinutes(60), NOW)).toBe('12:00');
  });

  it('writes the later ones as one run', () => {
    const entry = (...minutes: number[]) =>
      stopGroups([stop('S', 0, ...minutes.map((m) => departure('1', m)))], NOW)[0]!.entries[0]!;
    expect(laterDeparturesLabel(entry(4, 12, 22), NOW)).toBe('12, 22 min');
    expect(laterDeparturesLabel(entry(4, 50, 90), NOW)).toBe('50 min, 12:30');
    expect(laterDeparturesLabel(entry(4), NOW)).toBeNull();
  });

  it('stops calling a time live once the board is stale', () => {
    const live = departure('1', 4);
    expect(departureIsLive(live)).toBe(true);
    expect(departureIsLive(live, true)).toBe(false);
    expect(departureIsLive({ ...live, realtime: false })).toBe(false);
    expect(nearbyStatusLabel(NOW, true)).toContain('Could not update');
  });

  it('gives the walk from the place, and none when the place is the stop', () => {
    expect(stopWalkLabel(stop('S', 199).stop)).toBe('200 m · 3 min walk');
    expect(stopWalkLabel(stop('S', 5).stop)).toBeNull();
  });

  it('says in words what the row shows by colour and place', () => {
    const [group] = stopGroups([stop('S', 0, departure('21', 4), departure('21', 9))], NOW);
    expect(serviceEntryLabel(group!.entries[0]!, NOW)).toBe(
      'Line 21 towards Sentrum, platform A, 4 min, live, then 9 min',
    );
  });
});

it('lists a notice once, urgent before planned', () => {
  const planned = { id: '1', summary: 'Works', severity: 'warning' as const, planned: true };
  const urgent = { id: '2', summary: 'Fault', severity: 'warning' as const };
  expect(
    transitNotices([{ situations: [planned] }, { situations: [planned, urgent] }]).map(
      ({ key, active }) => [key, active],
    ),
  ).toEqual([
    ['2', true],
    ['1', false],
  ]);
});

const wireStop = (id: string, calls: object[] = []) => ({
  id: `NSR:StopPlace:${id}`,
  name: `Stop ${id}`,
  latitude: 59.9,
  longitude: 10.7,
  estimatedCalls: calls,
});

describe('nearby stops on the wire', () => {
  const edges = (...ids: string[]) =>
    ids.map((id, index) => ({ node: { distance: 100 * (index + 1), place: wireStop(id) } }));

  it('asks for one stop too many to learn whether there are more', () => {
    const at = { lat: 59.9, lng: 10.7 };
    expect(buildEnturNearbyRequest(at).variables).toMatchObject({ stops: 7, exact: false });
    const parsed = parseEnturNearbyResponse(
      { data: { nearest: { edges: edges('1', '2', '3') } } },
      { ...at, stops: 2 },
    );
    expect(parsed.stops.map(({ stop: { id } }) => id)).toEqual([
      'NSR:StopPlace:1',
      'NSR:StopPlace:2',
    ]);
    expect(parsed.more).toBe(true);
  });

  it('leads with the stop the place is, once', () => {
    const parsed = parseEnturNearbyResponse(
      { data: { stopPlace: wireStop('2'), nearest: { edges: edges('1', '2') } } },
      { lat: 59.9, lng: 10.7, stopId: 'NSR:StopPlace:2' },
    );
    expect(parsed.stops.map(({ stop: { id } }) => id)).toEqual([
      'NSR:StopPlace:2',
      'NSR:StopPlace:1',
    ]);
    expect(parsed.stops[0]!.stop.distanceM).toBeUndefined();
  });

  it('keeps the ids that find the exact run again', () => {
    const parsed = parseEnturNearbyResponse(
      {
        data: {
          nearest: {
            edges: [
              {
                node: {
                  distance: 1,
                  place: wireStop('1', [
                    {
                      date: '2026-12-22',
                      stopPositionInPattern: 4,
                      aimedDepartureTime: '2026-12-23T00:20:00+01:00',
                      destinationDisplay: { frontText: 'Nydalen' },
                      quay: { id: 'NSR:Quay:9', latitude: 59.91, longitude: 10.71 },
                      serviceJourney: {
                        id: 'RUT:ServiceJourney:1',
                        transportMode: 'bus',
                        directionType: 'inbound',
                        line: { id: 'RUT:Line:30', publicCode: '30' },
                      },
                    },
                  ]),
                },
              },
            ],
          },
        },
      },
      { lat: 59.9, lng: 10.7 },
    );
    expect(parsed.stops[0]!.departures[0]).toMatchObject({
      serviceJourneyId: 'RUT:ServiceJourney:1',
      serviceDate: '2026-12-22',
      stopPosition: 4,
      direction: 'inbound',
      quay: { id: 'NSR:Quay:9', position: { lat: 59.91, lng: 10.71 } },
    });
  });

  it('reads "no stop near here" as an empty list, not a failure', () => {
    expect(
      parseEnturNearbyResponse(
        { errors: [{ message: 'LOCATION_NOT_FOUND', path: ['nearest'] }], data: null },
        { lat: 61.6, lng: 8.3 },
      ),
    ).toEqual({ stops: [], more: false });
  });
});

describe('one run on the wire', () => {
  /** Stops 1 km apart going north. */
  const lat = (index: number) => 59.9 + index * 0.009;
  const quay = (index: number) => ({
    id: `NSR:Quay:${index}`,
    name: `Stop ${index}`,
    latitude: lat(index),
    longitude: 10.7,
  });
  const bent = (from: number) => [
    { lat: lat(from), lng: 10.7 },
    { lat: lat(from) + 0.004, lng: 10.705 },
    { lat: lat(from + 1), lng: 10.7 },
  ];
  const straight = (from: number) => [
    { lat: lat(from), lng: 10.7 },
    { lat: lat(from + 1), lng: 10.7 },
  ];
  const wire = (hops: { lat: number; lng: number }[][], quays = hops.length + 1) => ({
    data: {
      serviceJourney: {
        id: 'RUT:ServiceJourney:1',
        transportMode: 'bus',
        line: { id: 'RUT:Line:30', publicCode: '30' },
        journeyPattern: {
          id: 'RUT:JourneyPattern:1',
          stopToStopGeometries: hops.map((points, index) => ({
            pointsOnLink: { length: points.length, points: encodePolyline(points, 5) },
            fromQuay: { id: `NSR:Quay:${index}` },
            toQuay: { id: `NSR:Quay:${index + 1}` },
          })),
        },
        estimatedCalls: Array.from({ length: quays }, (_, index) => ({
          stopPositionInPattern: index,
          aimedArrivalTime: '2026-12-23T11:00:00+01:00',
          aimedDepartureTime: '2026-12-23T11:01:00+01:00',
          destinationDisplay: { frontText: 'Nydalen' },
          quay: quay(index),
        })),
      },
    },
  });
  const boardAt = (index: number) => ({
    serviceJourneyId: 'RUT:ServiceJourney:1',
    quayId: `NSR:Quay:${index}`,
  });

  it('starts at the boarding platform and joins the hops after it', () => {
    const route = parseEnturServiceResponse(wire([bent(0), bent(1), bent(2)]), boardAt(1));
    expect(route.calls.map((call) => call.name)).toEqual(['Stop 1', 'Stop 2', 'Stop 3']);
    const lines = serviceRouteLines(route);
    expect(lines).toHaveLength(1);
    expect(lines[0]![0]!.lat).toBeCloseTo(lat(1), 4);
  });

  it('takes the position over the platform where a loop calls twice', () => {
    const route = parseEnturServiceResponse(wire([bent(0), bent(1), bent(2)]), {
      ...boardAt(0),
      stopPosition: 2,
    });
    expect(route.calls[0]!.name).toBe('Stop 2');
  });

  it('draws nothing when every hop is only a straight line between stops', () => {
    const route = parseEnturServiceResponse(wire([straight(0), straight(1)]), boardAt(0));
    expect(route.calls).toHaveLength(3);
    expect(route.shapes).toEqual([null, null]);
    expect(serviceRouteLines(route)).toEqual([]);
  });

  it('believes a short straight hop in a surveyed run, and breaks at a missing one', () => {
    const body = wire([bent(0), straight(1), bent(2)]);
    expect(serviceRouteLines(parseEnturServiceResponse(body, boardAt(0)))).toHaveLength(1);
    const links = body.data.serviceJourney.journeyPattern.stopToStopGeometries;
    (links[1] as { pointsOnLink: unknown }).pointsOnLink = null;
    expect(serviceRouteLines(parseEnturServiceResponse(body, boardAt(0)))).toHaveLength(2);
  });

  it('says when the run is gone', () => {
    expect(() => parseEnturServiceResponse({ data: { serviceJourney: null } }, boardAt(0))).toThrow(
      /no longer in the timetable/,
    );
  });

  describe('on the map', () => {
    const route: TransitServiceRoute = parseEnturServiceResponse(
      wire(Array.from({ length: 9 }, (_, index) => bent(index))),
      boardAt(0),
    );
    const view = { colour: '#e60000', route, boarding: null, walk: null, selected: 2 };

    it('marks the platform, the stops and the chosen one', () => {
      const kinds = serviceRouteFeatures(view).features.map(({ properties }) => properties.kind);
      expect(kinds.filter((kind) => kind === 'ride')).toHaveLength(1);
      expect(kinds.filter((kind) => kind === 'stop')).toHaveLength(9);
      expect(kinds.at(-1)).toBe('board');
      expect(
        serviceRouteFeatures(view).features.find(({ properties }) => properties.selected)
          ?.properties.name,
      ).toBe('Stop 2');
    });

    it('can show where to board before the run has loaded', () => {
      const early = { ...view, route: null, boarding: { lat: 59.9, lng: 10.7 } };
      expect(serviceRouteFeatures(early).features).toHaveLength(1);
    });

    it('frames the boarding end first and the whole run when asked', () => {
      const place = { lat: 59.899, lng: 10.7 };
      const near = serviceRouteFrame(place, view);
      expect(near.south).toBe(59.899);
      expect(near.north).toBeCloseTo(lat(2), 3);
      expect(serviceRouteFrame(place, view, true).north).toBeCloseTo(lat(9), 3);
    });
  });
});

describe('through the Atlas proxy', () => {
  const answering = (body: unknown, status = 200) => {
    const seen: string[] = [];
    const fetchImpl = (async (url: string) => {
      seen.push(String(url));
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
    return { seen, fetchImpl };
  };

  it('asks for stops around the place', async () => {
    const { seen, fetchImpl } = answering({ stops: [], more: false });
    await fetchTransitNearby(
      { lat: 59.9, lng: 10.7, stopId: 'NSR:StopPlace:1', stops: 12 },
      { baseUrl: 'https://atlas.test', fetchImpl },
    );
    const url = new URL(seen[0]!);
    expect(url.pathname).toBe('/api/transit/nearby');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      lat: '59.9',
      lon: '10.7',
      stopId: 'NSR:StopPlace:1',
      stops: '12',
    });
  });

  it('refuses a place outside Norway without asking', async () => {
    const { seen, fetchImpl } = answering({});
    await expect(fetchTransitNearby({ lat: 52.52, lng: 13.4 }, { fetchImpl })).rejects.toThrow(
      /within Norway/,
    );
    expect(seen).toEqual([]);
  });

  it('passes on what the server said went wrong', async () => {
    const { fetchImpl } = answering({ error: 'route unavailable' }, 502);
    await expect(
      fetchTransitService({ serviceJourneyId: 'RUT:ServiceJourney:1' }, { fetchImpl }),
    ).rejects.toThrow('route unavailable');
  });
});

describe('which way a row goes', () => {
  const entryOf = (over: Partial<TransitDeparture>) =>
    stopGroups([stop('Solli', 10, departure('31', 3, over), departure('31', 13))], NOW)[0]!
      .entries[0]!;

  it('points one of eight ways', () => {
    const labels = [0, 22, 23, 90, 181, 300, 337, 338, 359].map(
      (heading) => headingArrow({ heading })!.label,
    );
    expect(labels).toEqual([
      'north',
      'north',
      'north-east',
      'east',
      'south',
      'north-west',
      'north-west',
      'north',
      'north',
    ]);
    expect(headingArrow({ heading: 359 })!.degrees).toBe(0);
    expect(headingArrow({})).toBeNull();
    expect(headingArrow(undefined)).toBeNull();
  });

  it('puts the via before the platform, and manages without either', () => {
    const quay = { publicCode: 'B' };
    expect(serviceEntryNote(entryOf({ via: ['Skøyen', 'Lysaker'], quay }))).toBe(
      'Via Skøyen, Lysaker · Platform\u00a0B',
    );
    expect(serviceEntryNote(entryOf({ quay }))).toBe('Platform\u00a0B');
    expect(serviceEntryNote(entryOf({ quay: {} }))).toBeNull();
  });

  it('is about the next run that is not cancelled, and is read out', () => {
    const entry = stopGroups(
      [
        stop(
          'Solli',
          10,
          departure('31', 3, { cancelled: true, heading: 0, via: ['Nowhere'] }),
          departure('31', 13, { heading: 268, via: ['Skøyen', 'Lysaker'] }),
          departure('31', 23),
        ),
      ],
      NOW,
    )[0]!.entries[0]!;
    expect(serviceEntryNote(entry)).toContain('Via Skøyen, Lysaker');
    expect(serviceEntryLabel(entry, NOW)).toBe(
      'Line 31 towards Sentrum, via Skøyen and Lysaker, heading west, platform A, 13 min, live, then 23 min',
    );
  });
});

describe('the listed stops on the map', () => {
  const groups = stopGroups(
    [
      stop('Solli', 199, departure('30', 2)),
      {
        stop: { id: 'Vika', name: 'Vika', position: { lat: 59.92, lng: 10.73 } },
        departures: [],
      },
    ],
    NOW,
  );

  it('draws the highlighted one last, over its neighbours', () => {
    const drawn = nearbyStopFeatures(groups, 'Solli').features;
    expect(drawn.map(({ properties }) => [properties.id, properties.selected])).toEqual([
      ['Vika', false],
      ['Solli', true],
    ]);
    expect(drawn[1]!.geometry.coordinates).toEqual([10.71, 59.91]);
  });

  it('frames the place together with every stop', () => {
    expect(nearbyStopsFrame({ lat: 59.9, lng: 10.72 }, groups)).toEqual({
      west: 10.71,
      south: 59.9,
      east: 10.73,
      north: 59.92,
    });
  });
});
