import { knotsToMps, NM_M, rhumbDestination, type LatLng } from '@atlas/core';
import { boatRoute, type Position } from '@atlas/navigation';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useBoat, type BoatPlatform } from './useBoat.js';
import { useBoatCruise } from './useBoatCruise.js';

const T0 = Date.UTC(2026, 6, 1, 10, 0, 0);
const A: LatLng = { lat: 59.8, lng: 10.6 };
const B = rhumbDestination(A, 0, NM_M);
const C = rhumbDestination(B, 90, NM_M);
const route = boatRoute([{ pos: A, name: 'Holmen' }, { pos: B }, { pos: C, name: 'Drøbak' }])!;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
});
afterEach(() => {
  vi.useRealTimers();
});

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));

async function setup(stored: Record<string, string> = {}) {
  const watch = {
    fix: null as ((fix: Position, atMs: number) => void) | null,
    fail: null as ((message: string) => void) | null,
    stopped: 0,
    refuse: null as Error | null,
  };
  const release = vi.fn();
  const platform: BoatPlatform = {
    watchFixes: (onFix, onError) => {
      if (watch.refuse) return Promise.reject(watch.refuse);
      watch.fix = onFix;
      watch.fail = onError;
      return Promise.resolve(() => void watch.stopped++);
    },
    keepAwake: vi.fn(() => release),
    speak: vi.fn(),
  };
  const settings = {
    status: 'ready',
    getSetting: (key: string) => Promise.resolve(stored[key] ?? null),
    setSetting: (key: string, value: string) => {
      stored[key] = value;
      return Promise.resolve(true);
    },
  };
  const hook = renderHook(() => useBoat({ ...platform }, settings, useBoatCruise(settings)));
  await flush();
  /** A second passes, then a fix measured now. */
  const sail = async (at: LatLng, over: Partial<Position> = {}, seconds = 1) => {
    await act(async () => void (await vi.advanceTimersByTimeAsync(seconds * 1000)));
    act(() =>
      watch.fix!(
        { ...at, accuracyM: 5, speedMps: knotsToMps(5), headingDeg: 0, ...over },
        Date.now(),
      ),
    );
  };
  const start = async (to?: typeof route) => {
    act(() => hook.result.current.start(to));
    await flush();
  };
  return { ...hook, watch, platform, release, stored, sail, start };
}

describe('useBoat', () => {
  it('watches and stays awake only while on', async () => {
    const { result, watch, platform, release, start } = await setup();
    expect(result.current.phase).toBe('off');
    expect(watch.fix).toBeNull();
    await start();
    expect(result.current.phase).toBe('on');
    expect(result.current.status.message).toBe('Waiting for position');
    expect(platform.keepAwake).toHaveBeenCalledTimes(1);
    act(() => result.current.stop());
    expect(result.current.phase).toBe('off');
    expect(watch.stopped).toBe(1);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('shows speed, course, the course line and the trip', async () => {
    const { result, sail, start } = await setup();
    await start();
    for (let i = 0; i <= 60; i++) await sail(rhumbDestination(A, 0, i * knotsToMps(5)));
    const { panel, courseLine, mapBearing, status } = result.current;
    expect(panel).toMatchObject({ speed: '5.0 kn', course: '000°', route: null });
    expect(panel.trip).toMatch(/^1[45]\d m$/);
    expect(status).toMatchObject({ state: 'live', message: null });
    expect(courseLine.features).toHaveLength(4);
    expect(mapBearing).toBeCloseTo(0, 6);
  });

  it('holds the map at rest, and leaves it alone before any course', async () => {
    const { result, sail, start, stored } = await setup();
    await start();
    expect(result.current.mapBearing).toBeNull();
    for (let i = 0; i < 5; i++) await sail(A, { headingDeg: 90 });
    expect(result.current.mapBearing).toBeCloseTo(90, 6);
    for (let i = 0; i < 20; i++) await sail(A, { speedMps: 0, headingDeg: 250 });
    expect(result.current.panel.course).toBe('–');
    expect(result.current.courseLine.features).toEqual([]);
    expect(result.current.mapBearing).toBeCloseTo(90, 0);
    act(() => result.current.setOrientation('north-up'));
    expect(result.current.mapBearing).toBe(0);
    expect(stored['local.boat.orientation']).toBe('north-up');
  });

  it('counts the age of a lost position by itself', async () => {
    const { result, sail, start } = await setup();
    await start();
    await sail(A);
    await act(async () => void (await vi.advanceTimersByTimeAsync(14_000)));
    expect(result.current.status).toMatchObject({
      state: 'stale',
      message: 'No position for 14 s',
    });
    expect(result.current.courseLine.features).toEqual([]);
  });

  it('says why there is no position, and asks again', async () => {
    const { result, watch, sail, start } = await setup();
    watch.refuse = new Error('Location is switched off.');
    await start();
    expect(result.current.error).toBe('Location is switched off.');
    watch.refuse = null;
    act(() => result.current.retry());
    await flush();
    expect(result.current.error).toBeNull();
    act(() => watch.fail!('Location permission was taken away.'));
    expect(result.current.error).toBe('Location permission was taken away.');
    await sail(A);
    expect(result.current.error).toBeNull();
  });

  it('steers a route point by point and says the new bearing', async () => {
    const { result, platform, sail, start } = await setup({ 'boat.cruiseKn': '4' });
    await start(route);
    expect(result.current.panel.route).toMatchObject({
      next: 'Holmen',
      bearing: '–',
      arrival: '–',
      arrivalBasis: '',
    });
    await sail(rhumbDestination(A, 0, 300));
    expect(result.current.panel.route).toMatchObject({
      next: 'Point 2',
      position: '2 of 3',
      bearing: '000°',
      distance: '0.84 nm',
      offLine: 'On line',
      arrivalBasis: 'at your speed, 5 kn',
    });
    expect(platform.speak).not.toHaveBeenCalled();
    await sail(rhumbDestination(A, 0, NM_M - 60), {}, 300);
    expect(result.current.panel.route!.next).toBe('Drøbak');
    expect(platform.speak).toHaveBeenLastCalledWith('Next point. Steer zero eight eight.');

    act(() => result.current.previousPoint());
    expect(result.current.panel.route!.next).toBe('Point 2');
    act(() => result.current.nextPoint());
    expect(result.current.canNext).toBe(false);

    await sail(rhumbDestination(C, 270, 40), { speedMps: 0 }, 600);
    expect(result.current.panel.route).toMatchObject({ arrival: 'Arrived', arrivalBasis: '' });
    expect(platform.speak).toHaveBeenLastCalledWith('Arrived.');
    act(() => result.current.endRoute());
    expect(result.current.phase).toBe('on');
    expect(result.current.panel.route).toBeNull();
  });

  it('does not decide where on the route it is from an old position', async () => {
    const { result, watch, sail, start } = await setup();
    await start(route);
    // The phone's last known place, from the end of the route yesterday.
    act(() => watch.fix!({ ...C, accuracyM: 5 }, T0 - 86_400_000));
    await sail(rhumbDestination(A, 0, 300));
    expect(result.current.panel.route!.next).toBe('Point 2');
  });

  it('offers an interrupted route back, no earlier than the point it had reached', async () => {
    const first = await setup();
    await first.start(route);
    await first.sail(rhumbDestination(B, 90, 200));
    expect(first.result.current.panel.route!.next).toBe('Drøbak');
    first.unmount();

    const second = await setup(first.stored);
    expect(second.result.current.phase).toBe('off');
    expect(second.result.current.resumable).toEqual(route);
    act(() => second.result.current.resume());
    await flush();
    expect(second.result.current.resumable).toBeNull();
    await second.sail(rhumbDestination(A, 0, 300));
    expect(second.result.current.panel.route!.next).toBe('Drøbak');
    act(() => second.result.current.stop());

    // Stopped on purpose, or long ago: nothing to offer.
    expect((await setup(second.stored)).result.current.resumable).toBeNull();
    const old = { route, next: 1, tripM: 0, atMs: T0 - 13 * 3_600_000 };
    const third = await setup({ 'local.boat.session': JSON.stringify(old) });
    expect(third.result.current.resumable).toBeNull();
  });

  it('does not offer the route again once the screen was ended with the offer open', async () => {
    const first = await setup();
    await first.start(route);
    first.unmount();

    const second = await setup(first.stored);
    await second.start();
    expect(second.result.current.resumable).toEqual(route);
    act(() => second.result.current.stop());
    await flush();
    expect(second.result.current.resumable).toBeNull();
    expect((await setup(second.stored)).result.current.resumable).toBeNull();
  });
});

describe('man overboard', () => {
  it('is stored in the same press, leads back, and holds the screen', async () => {
    const { result, stored, sail, start } = await setup();
    await start();
    await sail(A);
    act(() => result.current.markMob());
    expect(JSON.parse(stored['local.boat.mob']!)).toMatchObject({ position: A });
    await sail(rhumbDestination(A, 90, 500), {}, 60);
    expect(result.current.mob).toMatchObject({
      bearing: '270°',
      distance: '0.27 nm',
      elapsed: '1:00',
    });
    expect(result.current.mobShape.features).toHaveLength(2);

    // Neither a second press nor Stop may lose the place.
    act(() => result.current.markMob());
    act(() => result.current.stop());
    expect(result.current.phase).toBe('on');
    expect(result.current.mob!.mark.position).toEqual(A);

    act(() => result.current.clearMob());
    expect(result.current.mob).toBeNull();
    expect(stored['local.boat.mob']).toBe('null');
  });

  it('opens the screen, and marks the first position when there is none yet', async () => {
    const { result, stored, sail } = await setup();
    act(() => result.current.markMob());
    await flush();
    expect(result.current.phase).toBe('on');
    expect(result.current.mob!.note).toMatch(/No position yet/);
    await sail(A);
    expect(result.current.mob!.mark.position).toEqual(A);
    await sail(B);
    expect(result.current.mob!.mark.position).toEqual(A);
    expect(JSON.parse(stored['local.boat.mob']!).position).toEqual(A);
  });

  it('is there after a restart, with the screen open', async () => {
    const mark = { position: A, pressedAtMs: T0 - 252_000, fixAtMs: T0 - 252_000 };
    const { result, watch } = await setup({ 'local.boat.mob': JSON.stringify(mark) });
    await flush();
    expect(result.current.phase).toBe('on');
    expect(watch.fix).not.toBeNull();
    expect(result.current.mob!.elapsed).toBe('4:12');
  });
});

describe('useBoatCruise', () => {
  it('keeps the speed to what a boat does', async () => {
    const stored: Record<string, string> = {};
    const settings = {
      status: 'ready',
      getSetting: () => Promise.resolve(null),
      setSetting: (key: string, value: string) => void (stored[key] = value),
    };
    const { result } = renderHook(() => useBoatCruise(settings));
    await flush();
    expect(result.current.kn).toBe(6);
    act(() => result.current.setKn(90));
    expect(result.current.kn).toBe(40);
    expect(stored['boat.cruiseKn']).toBe('40');
  });
});
