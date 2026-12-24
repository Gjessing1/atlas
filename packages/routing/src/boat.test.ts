import { haversineM, knotsToMps } from '@atlas/core';
import { buildGpx, parseGpx } from '@atlas/gpx';
import { describe, expect, it, vi } from 'vitest';

import {
  boatRouteStops,
  buildTraceAttributesRequest,
  buildTraceRouteRequest,
  buildValhallaRequest,
  defaultRoutePreferences,
  ENGINE_PROFILES,
  fetchRoute,
  followPath,
  routeMixedPlan,
  routeOptionsFor,
  routePathToTrackData,
  RoutingError,
  roundTripOffered,
  type PlanLeg,
  type RouteQuery,
} from './index.js';

const A = { lat: 59.88, lng: 10.7 };
const B = { lat: 59.8, lng: 10.6 };
const C = { lat: 59.7, lng: 10.62 };
const signal = new AbortController().signal;

async function plan(query: Partial<RouteQuery> = {}, legs: PlanLeg[] = []) {
  const route = vi.fn();
  const elevations = vi.fn();
  const result = await routeMixedPlan(
    { profile: 'boat', points: [A, B, C], details: true, alternatives: true, ...query },
    legs,
    route,
    elevations,
    signal,
  );
  expect(route).not.toHaveBeenCalled();
  expect(elevations).not.toHaveBeenCalled();
  expect(result.paths).toHaveLength(1);
  return result.paths[0]!;
}

describe('a boat plan', () => {
  it('is the points placed, timed at the cruising speed, with nothing asked of anyone', async () => {
    const path = await plan({ cruiseKn: 5 });
    expect(path.points).toEqual([A, B, C]);
    expect(path.distanceM).toBeCloseTo(haversineM(A, B) + haversineM(B, C), -1);
    expect(path.timeMs).toBeCloseTo((path.distanceM / knotsToMps(5)) * 1000, 3);
    expect(path.ascentM).toBe(0);
    expect(path.straightRanges).toBeUndefined();
    expect(path.enrichment).toBeUndefined();
  });

  it('ignores a loop and a leg marked direct, which mean nothing at sea', async () => {
    const path = await plan({ roundTrip: { distanceM: 9000 } }, ['straight', 'route']);
    expect(path.points).toEqual([A, B, C]);
  });

  it('keeps the shape of a saved line between two points', async () => {
    const bend = { lat: 59.84, lng: 10.7, ele: 41 };
    const path = await plan({}, [{ track: [bend] }, 'route']);
    expect(path.points).toEqual([A, { lat: 59.84, lng: 10.7 }, B, C]);
    expect(path.stops?.map((s) => s.index)).toEqual([0, 2, 3]);
  });

  it('goes to a file as named route points and comes back as the same plan', async () => {
    const bend = { lat: 59.84, lng: 10.7 };
    const path = await plan({ pointNames: ['Aker Brygge', undefined, 'Drøbak'] }, [
      { track: [bend] },
      'route',
    ]);
    const gpx = buildGpx(routePathToTrackData(path, 'Outer fjord'));
    expect(gpx.match(/<rtept/g)).toHaveLength(4);
    expect(gpx).toContain('<name>Aker Brygge</name>');
    expect(gpx).toContain('<name>Point 2</name>');
    const data = parseGpx(gpx);
    // Whatever reads tracks still gets the line.
    expect(data.segments).toEqual([path.points]);
    // The number was the file's, so the point is still unnamed here.
    expect(boatRouteStops(data.route!)).toEqual([
      { pos: A, name: 'Aker Brygge', trackAfter: [bend] },
      { pos: B },
      { pos: C, name: 'Drøbak' },
    ]);
  });

  it('takes every point of a foreign route without names as placed', () => {
    expect(boatRouteStops([A, B, C]).map((s) => s.pos)).toEqual([A, B, C]);
  });

  it('can never be turned into a request', async () => {
    const query: RouteQuery = { profile: 'boat', points: [A, B] };
    expect(() => buildValhallaRequest(query)).toThrow(RoutingError);
    expect(() => buildTraceRouteRequest([A, B], 'boat')).toThrow(RoutingError);
    expect(() => buildTraceAttributesRequest([A, B], 'boat')).toThrow(RoutingError);
    const fetchImpl = vi.fn();
    await expect(fetchRoute(query, { fetchImpl })).rejects.toThrow(RoutingError);
    const trace = vi.fn();
    await followPath([A, B, C], 'boat', { trace });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(trace).not.toHaveBeenCalled();
  });

  it('is offered no road terms', () => {
    expect(ENGINE_PROFILES.map((p) => p.id)).toEqual(['car', 'bike', 'foot', 'hike', 'run']);
    expect(routeOptionsFor('boat')).toEqual([]);
    expect(roundTripOffered('boat')).toBe(false);
    expect(defaultRoutePreferences('boat').avoidTolls).toBe(false);
  });
});
