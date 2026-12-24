import { describe, expect, it } from 'vitest';
import { viaInsertIndex } from './insert.js';
import { routePathToTrackData, type RoutePath } from './model.js';
import { trackToRoutePoints } from './track.js';
import { optimizeWaypointOrder } from './optimize.js';
import { sortRouteChoices } from './choices.js';
import {
  distanceToRouteM,
  photonBbox,
  routeSearchBounds,
  ROUTE_SEARCH_CORRIDOR_M,
} from './corridor.js';
import { pathViaLabels } from './via.js';

const oslo = { lat: 59.9139, lng: 10.7522 };
const sognsvann = { lat: 59.9706, lng: 10.7305 };

describe('route search corridor', () => {
  const route = [
    { lat: 60, lng: 10 },
    { lat: 60, lng: 11 },
  ];

  it('measures to the segment rather than only its vertices', () => {
    expect(distanceToRouteM({ lat: 60, lng: 10.5 }, route)).toBeLessThan(1);
    expect(distanceToRouteM({ lat: 60.02, lng: 10.5 }, route)).toBeCloseTo(2_224, -1);
    expect(distanceToRouteM({ lat: 60.1, lng: 12 }, route)).toBeGreaterThan(50_000);
  });

  it('pads a route for Photon while leaving precise filtering to the client', () => {
    const bounds = routeSearchBounds(route)!;
    expect(bounds.sw.lat).toBeLessThan(60);
    expect(bounds.ne.lat).toBeGreaterThan(60);
    expect(bounds.sw.lng).toBeLessThan(10);
    expect(bounds.ne.lng).toBeGreaterThan(11);
    expect(photonBbox(bounds).split(',').map(Number)).toEqual([
      bounds.sw.lng,
      bounds.sw.lat,
      bounds.ne.lng,
      bounds.ne.lat,
    ]);
    expect(routeSearchBounds([])).toBeNull();
    expect(ROUTE_SEARCH_CORRIDOR_M).toBe(5_000);
  });
});

describe('routePathToTrackData', () => {
  it('wraps the path as a single-segment track', () => {
    const path: RoutePath = {
      points: [oslo, { lat: 59.94, lng: 10.74 }, sognsvann],
      distanceM: 6400,
      timeMs: 4_800_000,
      ascentM: 0,
      descentM: 0,
    };
    const data = routePathToTrackData(path, 'Morning ride');
    expect(data.name).toBe('Morning ride');
    expect(data.segments).toHaveLength(1);
    expect(data.segments[0]).toHaveLength(3);
    expect(data.waypoints).toEqual([]);
  });
});

describe('trackToRoutePoints', () => {
  it('keeps endpoints and the shape-defining bends within the waypoint cap', () => {
    const points = Array.from({ length: 40 }, (_, i) => ({
      lat: i < 20 ? 60 : 60 + (i - 19) * 0.001,
      lng: 10 + Math.min(i, 19) * 0.001,
    }));
    const route = trackToRoutePoints({ segments: [points], waypoints: [] }, 6);
    expect(route).toHaveLength(6);
    expect(route[0]).toEqual(points[0]);
    expect(route.at(-1)).toEqual(points.at(-1));
    expect(route).toContainEqual(points[19]);
  });

  it('drops duplicate joins between GPX segments', () => {
    const a = { lat: 60, lng: 10 };
    const b = { lat: 60.1, lng: 10.1 };
    expect(
      trackToRoutePoints({
        segments: [
          [a, b],
          [b, { lat: 60.2, lng: 10.2 }],
        ],
        waypoints: [],
      }),
    ).toHaveLength(3);
  });
});

describe('viaInsertIndex', () => {
  // A straight west→east path with waypoints at both ends and one in the middle.
  const pathPoints = Array.from({ length: 11 }, (_, i) => ({ lat: 60, lng: 10 + i * 0.1 }));
  const waypoints = [
    { lat: 60, lng: 10.0 },
    { lat: 60, lng: 10.5 },
    { lat: 60, lng: 11.0 },
  ];

  it('inserts into the clicked route section', () => {
    // Clicked between start and the middle stop → insert before index 1.
    expect(viaInsertIndex(pathPoints, waypoints, { lat: 60.01, lng: 10.2 })).toBe(1);
    // Clicked between the middle stop and the end → insert before index 2.
    expect(viaInsertIndex(pathPoints, waypoints, { lat: 60.01, lng: 10.8 })).toBe(2);
  });

  it('falls back to before-the-end for degenerate input', () => {
    expect(viaInsertIndex([], waypoints, { lat: 60, lng: 10.2 })).toBe(2);
    expect(viaInsertIndex(pathPoints, [waypoints[0]!], { lat: 60, lng: 10.2 })).toBe(1);
  });

  it('finds the leg of a plan whose only vertices are its stops', () => {
    const a = { lat: 59, lng: 10 };
    const b = { lat: 59.1, lng: 10 };
    const c = { lat: 59.1, lng: 10.2 };
    // Just past b, on the way to c: nearest to b, but on the second leg.
    expect(viaInsertIndex([a, b, c], [a, b, c], { lat: 59.1, lng: 10.02 })).toBe(2);
    expect(viaInsertIndex([a, b, c], [a, b, c], { lat: 59.09, lng: 10 })).toBe(1);
  });

  it('tells the legs apart when the route returns to its start and goes on', () => {
    const a = { lat: 59, lng: 10 };
    const b = { lat: 59.1, lng: 10 };
    const c = { lat: 59.1, lng: 10.2 };
    const d = { lat: 58.9, lng: 10 };
    const stops = [a, b, c, a, d];
    expect(viaInsertIndex(stops, stops, { lat: 59.05, lng: 10.1 })).toBe(3);
    expect(viaInsertIndex(stops, stops, { lat: 58.95, lng: 10 })).toBe(4);
  });
});

describe('optimizeWaypointOrder', () => {
  it('returns identity for fewer than 4 points', () => {
    expect(optimizeWaypointOrder([oslo])).toEqual([0]);
    expect(optimizeWaypointOrder([oslo, sognsvann])).toEqual([0, 1]);
    expect(optimizeWaypointOrder([oslo, sognsvann, oslo])).toEqual([0, 1, 2]);
  });

  it('sorts shuffled stops along a line, keeping endpoints fixed', () => {
    // Points on a west→east line, intermediates shuffled: 0, (3, 1, 2), 4.
    const at = (lng: number) => ({ lat: 60, lng });
    const points = [at(10.0), at(10.3), at(10.2), at(10.1), at(10.4)];
    expect(optimizeWaypointOrder(points)).toEqual([0, 3, 2, 1, 4]);
  });

  it('untangles a crossing that nearest-neighbor alone would keep', () => {
    // Start west, end east, with two pairs of stops arranged so the greedy
    // pass zig-zags; 2-opt must produce a shorter tour than the greedy one.
    const points = [
      { lat: 60.0, lng: 10.0 },
      { lat: 60.05, lng: 10.5 },
      { lat: 59.95, lng: 10.52 },
      { lat: 60.05, lng: 10.54 },
      { lat: 59.95, lng: 10.5 },
      { lat: 60.0, lng: 11.0 },
    ];
    const order = optimizeWaypointOrder(points);
    expect(order[0]).toBe(0);
    expect(order[order.length - 1]).toBe(5);
    expect([...order].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});

describe('pathViaLabels', () => {
  const instr = (streetName: string, distanceM: number) => ({
    text: '',
    distanceM,
    timeMs: 0,
    sign: 0,
    interval: [0, 1] as [number, number],
    streetName,
  });
  const path = (distanceM: number, streets: [string, number][]): RoutePath => ({
    points: [oslo, sognsvann],
    distanceM,
    timeMs: 0,
    ascentM: 0,
    descentM: 0,
    instructions: streets.map(([name, m]) => instr(name, m)),
  });

  it('labels each path with the road the others do not use', () => {
    const e18 = path(45000, [
      ['Ring 1', 2000],
      ['E18', 38000],
      ['Sentrumsgata', 1000],
    ]);
    const e134 = path(52000, [
      ['Ring 1', 2000],
      ['E134', 44000],
      ['Sentrumsgata', 1000],
    ]);
    expect(pathViaLabels([e18, e134])).toEqual(['E18', 'E134']);
  });

  it('ignores shared trunk roads and picks the distinguishing stretch', () => {
    const viaDrammen = path(60000, [
      ['E18', 30000],
      ['Rv282', 12000],
    ]);
    const viaSandvika = path(55000, [
      ['E18', 34000],
      ['E16', 9000],
    ]);
    expect(pathViaLabels([viaDrammen, viaSandvika])).toEqual(['Rv282', 'E16']);
  });

  it('returns null without instructions or when the difference is trivial', () => {
    const bare: RoutePath = {
      points: [oslo, sognsvann],
      distanceM: 6000,
      timeMs: 0,
      ascentM: 0,
      descentM: 0,
    };
    expect(pathViaLabels([bare])).toEqual([null]);
    // Two paths differing only by a 300 m ramp: not worth a label.
    const a = path(40000, [
      ['E18', 39000],
      ['Ramp A', 300],
    ]);
    const b = path(40100, [
      ['E18', 39000],
      ['Ramp B', 400],
    ]);
    expect(pathViaLabels([a, b])).toEqual([null, null]);
  });

  it('labels a single path with its dominant road', () => {
    const only = path(45000, [
      ['Ring 1', 2000],
      ['E18', 38000],
    ]);
    expect(pathViaLabels([only])).toEqual(['E18']);
  });
});

describe('sortRouteChoices', () => {
  const choice = (timeMs: number): RoutePath => ({
    points: [oslo, sognsvann],
    distanceM: 1000,
    timeMs,
    ascentM: 0,
    descentM: 0,
  });

  it('offers the quickest choice first', () => {
    const sorted = sortRouteChoices([choice(420_000), choice(600_000), choice(540_000)]);
    expect(sorted.map((p) => p.timeMs)).toEqual([420_000, 540_000, 600_000]);
  });

  it('keeps the engine order on ties, so the primary stays first', () => {
    const primary = choice(300_000);
    const alt = choice(300_000);
    expect(sortRouteChoices([primary, alt])[0]).toBe(primary);
  });

  it('does not mutate the input', () => {
    const paths = [choice(600_000), choice(300_000)];
    sortRouteChoices(paths);
    expect(paths.map((p) => p.timeMs)).toEqual([600_000, 300_000]);
  });
});
