import type { LatLng } from '@atlas/core';
import { RoutingError, type RouteQuery, type RouteResult } from '@atlas/routing';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { routePlanState, useRoute, type RouteFn } from './useRoute.js';

const A: LatLng = { lat: 59.91, lng: 10.75 };
const B: LatLng = { lat: 60.39, lng: 5.32 };
const C: LatLng = { lat: 63.43, lng: 10.4 };

function pathFor(query: RouteQuery): RouteResult {
  return {
    paths: [
      {
        points: query.points.map((p) => ({ ...p })),
        distanceM: 1000 * query.points.length,
        timeMs: 60_000,
        ascentM: 0,
        descentM: 0,
      },
    ],
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

/** Flush the 250ms re-route debounce plus the async route call. */
async function settle(): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(300);
  });
}

describe('useRoute', () => {
  it('routes once two waypoints are set and clears when deactivated', async () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start(A));
    await settle();
    expect(result.current.paths).toBeNull(); // one point is not routable

    act(() => result.current.addWaypoint(B));
    await settle();
    expect(result.current.paths).toHaveLength(1);
    expect(result.current.paths![0]!.points).toEqual([A, B]);
    expect(route.mock.calls[0]![0].alternatives).toBe(true); // 2 points → ask for alts

    act(() => result.current.stop());
    expect(result.current.active).toBe(false);
    expect(result.current.paths).toBeNull();
  });

  it('aborts a superseded query so a stale result never paints', async () => {
    const seen: AbortSignal[] = [];
    const route = vi.fn<RouteFn>((q, signal) => {
      seen.push(signal);
      return new Promise((resolve) => setTimeout(() => resolve(pathFor(q)), 1000));
    });
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start(A));
    act(() => result.current.addWaypoint(B));
    await settle(); // first query in flight (resolves at t+1000)
    act(() => result.current.addWaypoint(C)); // supersedes it
    await settle();
    expect(seen[0]!.aborted).toBe(true);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    // Only the 3-point result painted; the aborted 2-point one was dropped.
    expect(result.current.paths![0]!.points).toEqual([A, B, C]);
  });

  it('plans a loop from its anchor, re-rolls the seed, and takes stops on the way', async () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start(A));
    act(() => result.current.setRoundTrip(true));
    act(() => result.current.setRoundTripKm(25));
    await settle();
    const q1 = route.mock.calls.at(-1)![0];
    expect(q1.roundTrip).toEqual({ distanceM: 25_000, seed: 0, direction: 'either' });

    act(() => result.current.setRoundTripDirection('counterclockwise'));
    await settle();
    expect(route.mock.calls.at(-1)![0].roundTrip?.direction).toBe('counterclockwise');

    act(() => result.current.newLoop());
    await settle();
    const q2 = route.mock.calls.at(-1)![0];
    expect(q2.roundTrip?.seed).toBe(1);

    // A loop takes stops like any other plan: B is somewhere to go by way of,
    // not a replacement anchor, and the query carries both points.
    act(() => result.current.addWaypoint(B));
    await settle();
    expect(result.current.waypoints.map((w) => w.pos)).toEqual([A, B]);
    const q3 = route.mock.calls.at(-1)![0];
    expect(q3.points).toEqual([A, B]);
    expect(q3.roundTrip?.distanceM).toBe(25_000);
  });

  it('turns a loop into a route from its anchor when a destination is added', async () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start(A));
    act(() => result.current.setRoundTrip(true));
    await settle();

    // "Directions to B" while a loop is planned: the anchor is where the
    // traveller is, so it becomes the start rather than being overwritten.
    // Both halves in one commit — setRoundTrip(false) then addWaypoint(B)
    // would still take the loop branch and drop A.
    act(() => result.current.addDestination(B, 'Bergen'));
    await settle();
    expect(result.current.roundTrip).toBe(false);
    expect(result.current.waypoints.map((w) => w.pos)).toEqual([A, B]);
    expect(result.current.waypoints[1]!.name).toBe('Bergen');
    expect(route.mock.calls.at(-1)![0].points).toEqual([A, B]);
    expect(route.mock.calls.at(-1)![0].roundTrip).toBeUndefined();
  });

  it('keeps a Directions destination last when its start is entered later', async () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start());
    act(() => result.current.addDestination(B, 'Bergen'));
    expect(result.current.missingStart).toBe(true);
    expect(result.current.waypoints.map((w) => w.pos)).toEqual([B]);

    // Search, a map tap and the late GPS fill all use these same planner
    // operations, so the first point supplied becomes the origin.
    act(() => result.current.addWaypoint(A, 'Oslo'));
    await settle();
    expect(result.current.missingStart).toBe(false);
    expect(result.current.waypoints.map((w) => w.pos)).toEqual([A, B]);
    expect(route.mock.calls.at(-1)![0].points).toEqual([A, B]);
  });

  it('routes every mode in the background so the picker can show trip times', async () => {
    const timeByProfile: Record<string, number> = {
      car: 1_440_000,
      bike: 4_200_000,
      foot: 10_800_000,
    };
    const route = vi.fn<RouteFn>((q) => {
      // Hike has no route here — its chip must read "no time", not a stale one.
      if (q.profile === 'hike') return Promise.reject(new RoutingError('no hike route'));
      return Promise.resolve({
        paths: [
          {
            points: q.points.map((p) => ({ ...p })),
            distanceM: 1000,
            timeMs: timeByProfile[q.profile] ?? 60_000,
            ascentM: 0,
            descentM: 0,
          },
        ],
      });
    });
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start(A));
    act(() => result.current.addWaypoint(B));
    // Main re-route debounce (250) then the background mode-times pass (400).
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });

    expect(result.current.modeTimes.car).toBe(1_440_000);
    expect(result.current.modeTimes.bike).toBe(4_200_000);
    expect(result.current.modeTimes.foot).toBe(10_800_000);
    expect(result.current.modeTimes.hike).toBe('none'); // rejection → no time to show

    // The background pass is lightweight — no alternatives, no instructions —
    // and covers all five road profiles once.
    const bgProfiles = route.mock.calls
      .filter(([q]) => q.alternatives === false && q.instructions === false)
      .map(([q]) => q.profile)
      .sort();
    expect(bgProfiles).toEqual(['bike', 'car', 'foot', 'hike', 'run']);

    // A loop is not comparable across modes, so the times stand down.
    act(() => result.current.setRoundTrip(true));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
    expect(result.current.modeTimes).toEqual({});
  });

  it('does not churn when handed a fresh route callback on every render', async () => {
    const impl = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    // A brand-new closure each render — the identity the hook must not react to.
    // Before the ref hardening this drove the background mode-times pass into a
    // render/request loop that exhausted the heap.
    const { result, rerender } = renderHook(() => useRoute((q, s) => impl(q, s)));

    act(() => result.current.start(A));
    act(() => result.current.addWaypoint(B));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });

    for (let i = 0; i < 5; i++) {
      rerender();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1000);
      });
    }

    // One main query plus a single four-mode background pass. Re-renders with a
    // new callback add nothing — a loop would put this in the hundreds.
    expect(impl.mock.calls.length).toBeLessThan(12);
    expect(result.current.modeTimes.car).toBe(60_000);
  });

  it('surfaces RoutingError messages and a generic fallback', async () => {
    let fail: Error = new RoutingError('No route between these points');
    const route = vi.fn<RouteFn>(() => Promise.reject(fail));
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start(A));
    act(() => result.current.addWaypoint(B));
    await settle();
    expect(result.current.error).toBe('No route between these points');
    expect(result.current.paths).toBeNull();

    fail = new Error('ECONNREFUSED');
    act(() => result.current.addWaypoint(C));
    await settle();
    expect(result.current.error).toBe('Routing service unavailable');
  });

  it('keeps waypoint identity through insert/move/reorder/optimize', async () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start(A));
    act(() => result.current.addWaypoint(B));
    const [wa, wb] = result.current.waypoints;
    act(() => result.current.insertWaypoint(1, C));
    expect(result.current.waypoints.map((w) => w.pos)).toEqual([A, C, B]);
    // The pre-existing waypoints kept their ids across the insert.
    expect(result.current.waypoints[0]!.id).toBe(wa!.id);
    expect(result.current.waypoints[2]!.id).toBe(wb!.id);

    act(() => result.current.moveWaypointTo(wa!.id, C));
    expect(result.current.waypoints[0]!.pos).toEqual(C);

    act(() => result.current.reorderWaypoint(0, 2));
    expect(result.current.waypoints[2]!.id).toBe(wa!.id);

    act(() => result.current.reverse());
    expect(result.current.waypoints[0]!.id).toBe(wa!.id);

    act(() => result.current.removeWaypoint(wa!.id));
    expect(result.current.waypoints.find((w) => w.id === wa!.id)).toBeUndefined();
  });

  it('undoes a whole drag, restores removed points, and keeps direct legs in a saved plan', () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));
    act(() => result.current.start(A));
    act(() => result.current.addWaypoint(B));
    const id = result.current.waypoints[0]!.id;
    act(() => result.current.setLegStraight(id, true));
    expect(result.current.plan?.waypoints[0]?.straightAfter).toBe(true);
    act(() => result.current.previewWaypointMove(id, C));
    act(() => result.current.previewWaypointMove(id, B));
    act(() => result.current.finishWaypointMove(id, C));
    expect(result.current.waypoints[0]?.pos).toEqual(C);
    act(() => result.current.undo());
    expect(result.current.waypoints[0]?.pos).toEqual(A);
    expect(result.current.waypoints[0]?.straightAfter).toBe(true);
    act(() => result.current.redo());
    expect(result.current.waypoints[0]?.pos).toEqual(C);
    act(() => result.current.removeWaypoint(id));
    expect(result.current.waypoints).toHaveLength(1);
    act(() => result.current.undo());
    expect(result.current.waypoints[0]?.id).toBe(id);
    act(() => result.current.clear());
    expect(result.current.canUndo).toBe(false);
  });

  it('labels stops, and refuses labels that no longer describe the stop', async () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start(A));
    let id = 0;
    act(() => {
      id = result.current.addWaypoint(B, 'Oslo S');
    });
    expect(result.current.waypoints[1]!.name).toBe('Oslo S');
    expect(result.current.waypoints[0]!.name).toBeUndefined();

    // A late lookup for an unnamed stop still applies.
    const wa = result.current.waypoints[0]!;
    act(() => result.current.nameWaypoint(wa.id, 'Home', A));
    expect(result.current.waypoints[0]!.name).toBe('Home');

    // …but not over a name the stop already has.
    act(() => result.current.nameWaypoint(id, 'Somewhere else', B));
    expect(result.current.waypoints[1]!.name).toBe('Oslo S');

    // Moving a stop drops its label; a lookup for the old spot is stale and
    // must not be applied to the new one.
    act(() => result.current.moveWaypointTo(id, C));
    expect(result.current.waypoints[1]!.name).toBeUndefined();
    act(() => result.current.nameWaypoint(id, 'Oslo S', B));
    expect(result.current.waypoints[1]!.name).toBeUndefined();

    // A lookup matching where the stop actually is now does apply.
    act(() => result.current.nameWaypoint(id, 'Bergen', C));
    expect(result.current.waypoints[1]!.name).toBe('Bergen');

    // A label for a removed stop is a no-op, not a crash.
    act(() => result.current.removeWaypoint(id));
    act(() => result.current.nameWaypoint(id, 'Ghost', C));
    expect(result.current.waypoints).toHaveLength(1);
  });
  it('exposes the plan for storage and restores it verbatim', () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));

    expect(result.current.plan).toBeNull(); // route mode closed

    act(() => result.current.start(A, 'Home'));
    act(() => void result.current.addWaypoint(B, 'Oslo S', 'NSR:StopPlace:59872'));
    act(() => result.current.setProfile('bike'));
    act(() => result.current.setPreference('preferTrails', true));

    expect(result.current.plan).toEqual({
      profile: 'bike',
      waypoints: [
        { pos: A, name: 'Home' },
        { pos: B, name: 'Oslo S', transitStopId: 'NSR:StopPlace:59872' },
      ],
      preferences: { preferTrails: true },
    });

    // A fresh planner (the reload) comes back to the same stops and profile.
    const reloaded = renderHook(() => useRoute(route));
    act(() => reloaded.result.current.restore(result.current.plan!));
    expect(reloaded.result.current.active).toBe(true);
    expect(reloaded.result.current.profile).toBe('bike');
    expect(reloaded.result.current.preferences.preferTrails).toBe(true);
    expect(reloaded.result.current.waypoints.map((w) => w.pos)).toEqual([A, B]);
    expect(reloaded.result.current.waypoints[0]!.name).toBe('Home');
    expect(reloaded.result.current.waypoints[1]!.transitStopId).toBe('NSR:StopPlace:59872');
    // Restored stops still get distinct ids, so markers and rows stay keyed.
    expect(reloaded.result.current.waypoints[0]!.id).not.toBe(
      reloaded.result.current.waypoints[1]!.id,
    );

    // A legacy/default plan must not inherit a customization from the plan
    // that happened to be open before it.
    act(() =>
      reloaded.result.current.restore({
        profile: 'bike',
        waypoints: [{ pos: A }, { pos: C }],
      }),
    );
    expect(reloaded.result.current.preferences.preferTrails).toBe(false);
  });

  it('round-trips a loop plan, stops and all', () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));

    act(() => result.current.start(A));
    act(() => result.current.setRoundTrip(true));
    act(() => result.current.setRoundTripKm(25));
    expect(result.current.plan).toEqual({
      profile: 'car',
      waypoints: [{ pos: A }],
      roundTripKm: 25,
      roundTripDirection: 'either',
    });

    const reloaded = renderHook(() => useRoute(route));
    // A shared loop keeps the places it was planned through — dropping them
    // would reopen the link as a different trip of the same length.
    act(() =>
      reloaded.result.current.restore({
        profile: 'foot',
        waypoints: [{ pos: A }, { pos: B }],
        roundTripKm: 8,
      }),
    );
    expect(reloaded.result.current.roundTrip).toBe(true);
    expect(reloaded.result.current.roundTripKm).toBe(8);
    expect(reloaded.result.current.waypoints.map((w) => w.pos)).toEqual([A, B]);
  });

  it('ignores a restore with no stops', () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));
    act(() => result.current.restore({ profile: 'car', waypoints: [] }));
    expect(result.current.active).toBe(false);
    expect(result.current.waypoints).toEqual([]);
  });
});

describe('useRoute — saved-line legs', () => {
  // A track's stops A, M, Z with the saved line between them.
  const M: LatLng = { lat: 59.92, lng: 10.76 };
  const Z: LatLng = { lat: 59.93, lng: 10.77 };
  const lineAM = [
    { lat: 59.913, lng: 10.752 },
    { lat: 59.917, lng: 10.757 },
  ];
  const lineMZ = [
    { lat: 59.923, lng: 10.764 },
    { lat: 59.927, lng: 10.766 },
  ];
  const restored = () => ({
    profile: 'hike' as const,
    waypoints: [{ pos: A, trackAfter: lineAM }, { pos: M, trackAfter: lineMZ }, { pos: Z }],
  });

  it('draws the saved line between its stops without routing them', async () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));
    act(() => result.current.restore(restored()));
    await settle();
    expect(route).not.toHaveBeenCalled();
    expect(result.current.paths![0]!.points).toEqual([A, ...lineAM, M, ...lineMZ, Z]);
    expect(result.current.paths![0]!.straightRanges).toEqual([]);
    // Kept in the stored plan, so a reload draws the same line.
    expect(result.current.plan!.waypoints[0]!.trackAfter).toEqual(lineAM);
  });

  it('routes only the legs whose ends an edit moved', async () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));
    act(() => result.current.restore(restored()));
    const moved = { lat: 59.95, lng: 10.8 };
    act(() => result.current.moveWaypointTo(result.current.waypoints[2]!.id, moved));
    await settle();
    expect(result.current.waypoints[0]!.trackAfter).toEqual(lineAM);
    expect(result.current.waypoints[1]!.trackAfter).toBeUndefined();
    expect(route).toHaveBeenCalledTimes(1);
    expect(route.mock.calls[0]![0].points).toEqual([M, moved]);
    expect(result.current.paths![0]!.points).toEqual([A, ...lineAM, M, moved]);
  });

  it('joins the line through a removed stop and splits it at an inserted one', () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));
    act(() => result.current.restore(restored()));
    act(() => result.current.removeWaypoint(result.current.waypoints[1]!.id));
    expect(result.current.waypoints).toHaveLength(2);
    expect(result.current.waypoints[0]!.trackAfter).toEqual([...lineAM, M, ...lineMZ]);

    // Dropped a few metres off the line: it lands on the line, both halves kept.
    act(() => result.current.insertWaypoint(1, { lat: 59.917, lng: 10.7571 }));
    const [first, inserted] = result.current.waypoints;
    expect(inserted!.pos).toEqual(lineAM[1]);
    expect(first!.trackAfter).toEqual([lineAM[0]]);
    expect(inserted!.trackAfter).toEqual([M, ...lineMZ]);

    // Far from it, the leg is planned through the new stop instead.
    act(() => result.current.insertWaypoint(1, { lat: 60.5, lng: 11 }));
    expect(result.current.waypoints[0]!.trackAfter).toBeUndefined();
  });

  it('reverses the saved line with the plan and drops it on reorder', () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));
    act(() => result.current.restore(restored()));
    act(() => result.current.reverse());
    expect(result.current.waypoints.map((w) => w.pos)).toEqual([Z, M, A]);
    expect(result.current.waypoints[0]!.trackAfter).toEqual([...lineMZ].reverse());
    expect(result.current.waypoints[1]!.trackAfter).toEqual([...lineAM].reverse());
    act(() => result.current.reorderWaypoint(0, 2));
    expect(result.current.waypoints.some((w) => w.trackAfter)).toBe(false);
  });

  it('lets a saved leg become a routed or a direct one', () => {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const { result } = renderHook(() => useRoute(route));
    act(() => result.current.restore(restored()));
    act(() => result.current.setLegStraight(result.current.waypoints[0]!.id, false));
    expect(result.current.waypoints[0]!.trackAfter).toBeUndefined();
    expect(result.current.waypoints[0]!.straightAfter).toBeUndefined();
    act(() => result.current.setLegStraight(result.current.waypoints[1]!.id, true));
    expect(result.current.waypoints[1]!.trackAfter).toBeUndefined();
    expect(result.current.waypoints[1]!.straightAfter).toBe(true);
  });
});

describe('a boat plan', () => {
  const HOLMEN: LatLng = { lat: 59.9, lng: 10.7 };
  const STEILENE: LatLng = { lat: 59.8, lng: 10.6 };
  const DROBAK: LatLng = { lat: 59.66, lng: 10.62 };

  function open(cruiseKn = 6) {
    const route = vi.fn<RouteFn>((q) => Promise.resolve(pathFor(q)));
    const elevations = vi.fn();
    const hook = renderHook(({ kn }) => useRoute(route, null, elevations, kn), {
      initialProps: { kn: cruiseKn },
    });
    act(() => hook.result.current.setProfile('boat'));
    act(() => hook.result.current.start(HOLMEN, 'Holmen'));
    act(() => void hook.result.current.addWaypoint(STEILENE));
    act(() => void hook.result.current.addWaypoint(DROBAK));
    return { route, elevations, ...hook };
  }

  it('is drawn at once from the points placed, and asks nobody anything', async () => {
    const { result, route, elevations, rerender } = open();
    expect(result.current.loading).toBe(false);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    const path = result.current.paths![0]!;
    expect(path.points).toEqual([HOLMEN, STEILENE, DROBAK]);
    expect(path.stops).toEqual([{ index: 0, name: 'Holmen' }, { index: 1 }, { index: 2 }]);
    const timeMs = path.timeMs;
    // The road modes have no time for points at sea; Boat has its own.
    expect(result.current.modeTimes).toEqual({
      car: 'none',
      bike: 'none',
      foot: 'none',
      hike: 'none',
      run: 'none',
      boat: timeMs,
    });

    rerender({ kn: 3 });
    await settle();
    expect(result.current.paths![0]!.timeMs).toBeCloseTo(timeMs * 2, 3);
    await settle();
    expect(route).not.toHaveBeenCalled();
    expect(elevations).not.toHaveBeenCalled();
  });

  it('puts a loop aside in Boat and takes it up again on land', async () => {
    const { result } = open();
    act(() => result.current.setRoundTrip(true));
    expect(result.current.roundTrip).toBe(false);
    act(() => result.current.setProfile('bike'));
    expect(result.current.roundTrip).toBe(true);
    await settle();
  });

  it('does not name a point at sea after the nearest address', () => {
    const { result } = open();
    const point = result.current.waypoints[1]!;
    act(() => result.current.nameWaypoint(point.id, 'Strandveien 4', point.pos));
    expect(result.current.waypoints[1]!.name).toBeUndefined();
    act(() => result.current.renameWaypoint(point.id, 'Steilene'));
    expect(result.current.waypoints[1]!.name).toBe('Steilene');
  });

  it('keeps the name a point was given when the point is moved', () => {
    const { result } = open();
    const [holmen] = result.current.waypoints;
    const near = { lat: 59.89, lng: 10.7 };
    act(() => result.current.previewWaypointMove(holmen!.id, near));
    act(() => result.current.finishWaypointMove(holmen!.id, near));
    expect(result.current.waypoints[0]).toMatchObject({ name: 'Holmen', pos: near });
    act(() => result.current.undo());
    expect(result.current.waypoints[0]).toMatchObject({ name: 'Holmen', pos: HOLMEN });
  });

  it('gives a land plan no boat time, and no request for one', async () => {
    const { result, route } = open();
    act(() => result.current.setProfile('car'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(result.current.modeTimes.boat).toBe('none');
    expect(result.current.modeTimes.car).toBe(60_000);
    expect(route.mock.calls.map(([q]) => q.profile)).not.toContain('boat');
  });

  it('is shared with the bends of a saved line, which nobody could route again', () => {
    const bend = { lat: 59.8, lng: 10.7 };
    const waypoints = [{ pos: HOLMEN, trackAfter: [bend] }, { pos: DROBAK }];
    expect(routePlanState({ profile: 'boat', waypoints }).points).toEqual([HOLMEN, bend, DROBAK]);
    expect(routePlanState({ profile: 'hike', waypoints }).points).toEqual([HOLMEN, DROBAK]);
  });
});
