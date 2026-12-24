import type { LatLng } from '@atlas/core';
import { DepthUnavailableError, type BoatFix, type DepthSource } from '@atlas/navigation';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useBoatDepth, useDepthWatch, useRouteDepths } from './useBoatDepth.js';

const HERE: LatLng = { lat: 59.1, lng: 10.6 };

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.UTC(2026, 6, 1, 10));
});
afterEach(() => {
  vi.useRealTimers();
});

const world = (lat: number, lng: number): [number, number] => {
  const sin = Math.sin((lat * Math.PI) / 180);
  return [lng / 360 + 0.5, 0.5 - (0.25 * Math.log((1 + sin) / (1 - sin))) / Math.PI];
};
const area = (minM: number, south: number, north: number) => {
  const [w, n] = world(north, 10);
  const [e, s] = world(south, 11);
  return {
    kind: 'depth' as const,
    minM,
    maxM: minM + 5,
    rings: [Float64Array.from([w, n, e, n, e, s, w, s])],
    bounds: [w, n, e, s] as const,
  };
};
/** Shallow from 59.103 (330 m north of the boat), deep around it. */
const SHOAL_AHEAD = [area(20, 58, 59.103), area(0.5, 59.103, 60)];
const sourceOf = (areas: ReturnType<typeof area>[]): DepthSource => ({
  near: vi.fn(() => Promise.resolve({ areas, surveys: [], points: [] })),
});
const broken: DepthSource = { near: () => Promise.reject(new DepthUnavailableError()) };

const fixAt = (at: LatLng, over: Partial<BoatFix> = {}): BoatFix => ({
  ...at,
  accuracyM: 5,
  speedMps: 2.6,
  courseDeg: 0,
  averageMps: 2.6,
  atMs: Date.now(),
  ...over,
});

function settingsOf(stored: Record<string, string>) {
  return {
    status: 'ready',
    getSetting: (key: string) => Promise.resolve(stored[key] ?? null),
    setSetting: (key: string, value: string) => {
      stored[key] = value;
      return Promise.resolve(true);
    },
  };
}

async function watch(
  source: DepthSource | null,
  stored: Record<string, string> = { 'boat.draftM': '0.9' },
) {
  const settings = settingsOf(stored);
  const speak = vi.fn();
  const hook = renderHook(
    ({ fix, live }: { fix: BoatFix; live: boolean }) => {
      const depth = useBoatDepth(settings);
      return { depth, ...useDepthWatch({ on: true, live, fix, source, depth, speak }) };
    },
    { initialProps: { fix: fixAt(HERE), live: true } },
  );
  const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)));
  await settle();
  const sail = async (lat: number, seconds = 3, live = true) => {
    await act(async () => void (await vi.advanceTimersByTimeAsync(seconds * 1000)));
    hook.rerender({ fix: fixAt({ lat, lng: HERE.lng }), live });
    await settle();
  };
  return { ...hook, sail, speak, stored, settle };
}

describe('useDepthWatch', () => {
  it('warns of a shoal ahead, raises it when near, and says it once', async () => {
    const { result, sail, speak } = await watch(sourceOf(SHOAL_AHEAD));
    expect(result.current.notices).toMatchObject([
      { id: 'depth-shallow', level: 'warning', title: 'Shallow: 0.5–5.5 m' },
    ]);
    const { atMs } = result.current.notices[0]!;
    expect(speak).not.toHaveBeenCalled();
    await sail(59.102);
    await sail(59.1022);
    expect(result.current.notices[0]).toMatchObject({ level: 'danger', atMs });
    expect(speak.mock.calls).toEqual([['Shallow water ahead.']]);
  });

  it('judges by draft plus margin', async () => {
    const { result } = await watch(sourceOf(SHOAL_AHEAD), {
      'boat.draftM': '0.3',
      'boat.depthMarginM': '0.1',
    });
    expect(result.current.depth.safeM).toBe(0.4);
    expect(result.current.notices).toEqual([]);
    expect(result.current.line).toMatch(/nothing found in this data$/);
  });

  it('checks nothing without a draft, and says so', async () => {
    const source = sourceOf(SHOAL_AHEAD);
    const { result, settle } = await watch(source, {});
    expect(result.current.line).toMatch(/Nothing is being checked/);
    expect(source.near).not.toHaveBeenCalled();
    act(() => result.current.depth.setDraftM(0.9));
    await settle();
    expect(result.current.notices).toHaveLength(1);
  });

  it('says when the data cannot be read, or there is none here', async () => {
    const unread = await watch(broken);
    expect(unread.result.current.notices[0]?.title).toBe('Depth data could not be read');
    const empty = await watch(sourceOf([]));
    expect(empty.result.current.notices[0]?.title).toBe('No depth data: depth unknown');
    expect(empty.speak).not.toHaveBeenCalled();
  });

  it('gives no warning from an old position', async () => {
    const { result, sail } = await watch(sourceOf(SHOAL_AHEAD));
    await sail(59.1, 12, false);
    expect(result.current.notices).toEqual([]);
    expect(result.current.line).toMatch(/waiting for a position/);
  });

  it('is silent where Atlas has no depth data to offer', async () => {
    const { result } = await watch(null);
    expect(result.current.line).toBeNull();
  });
});

describe('useBoatDepth', () => {
  it('holds what is set to its range and can forget the draft', async () => {
    const { result, stored, settle } = await watch(null);
    act(() => result.current.depth.setDraftM(99));
    act(() => result.current.depth.setMarginM(-1));
    await settle();
    expect(result.current.depth).toMatchObject({ draftM: 10, marginM: 0, safeM: 10 });
    act(() => result.current.depth.setDraftM(null));
    await settle();
    expect(result.current.depth.safeM).toBeNull();
    expect(stored['boat.draftM']).toBe('');
  });
});

describe('useRouteDepths', () => {
  const LEGS = [[HERE, { lat: 59.11, lng: 10.6 }]];
  const plan = async (source: DepthSource | null, safeM: number | null) => {
    const hook = renderHook(
      ({ legs }: { legs: LatLng[][] | null }) => useRouteDepths(source, legs, [1112], safeM),
      { initialProps: { legs: LEGS as LatLng[][] | null } },
    );
    const settle = () => act(async () => void (await vi.advanceTimersByTimeAsync(500)));
    return { ...hook, settle };
  };

  it('checks a plan once it has settled, and again when it changes', async () => {
    const { result, rerender, settle } = await plan(sourceOf(SHOAL_AHEAD), 1.9);
    expect(result.current.state).toBe('checking');
    await settle();
    expect(result.current).toMatchObject({
      state: 'done',
      report: { title: '1 place to look at' },
    });
    rerender({ legs: [[HERE, { lat: 59.101, lng: 10.6 }]] });
    expect(result.current.state).toBe('checking');
    await settle();
    expect(result.current).toMatchObject({ report: { state: 'nothing-found' } });
    rerender({ legs: null });
    expect(result.current.state).toBe('off');
  });

  it('asks for the draft, and says when a route was not checked', async () => {
    expect((await plan(sourceOf(SHOAL_AHEAD), null)).result.current.state).toBe('no-draft');
    const unread = await plan(broken, 1.9);
    await unread.settle();
    expect(unread.result.current).toMatchObject({ report: { state: 'unavailable' } });
    expect((await plan(null, 1.9)).result.current.state).toBe('off');
  });
});
