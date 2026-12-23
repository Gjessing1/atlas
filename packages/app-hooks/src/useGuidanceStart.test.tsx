import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useGuidanceStart } from './useGuidanceStart.js';
import type { RoutePlanner } from './useRoute.js';

const at = { lat: 60, lng: 10 };
const line = [at, { lat: 61, lng: 10 }];

function setup(over: Partial<RoutePlanner> = {}) {
  const calls: string[] = [];
  const done = (name: string) => vi.fn(() => (calls.push(name), Promise.resolve()));
  const nav = { start: done('start'), follow: done('follow'), explore: done('explore') };
  const route = {
    profile: 'hike',
    preferences: { avoidTolls: true },
    roundTrip: false,
    waypoints: [{ trackAfter: line }, {}],
    paths: [{ points: line }],
    selectedPath: 0,
    stop: () => calls.push('stop'),
    ...over,
  } as unknown as RoutePlanner;
  const { result } = renderHook(() => useGuidanceStart(nav, route, () => calls.push('onStart')));
  return { calls, nav, result };
}

describe('useGuidanceStart', () => {
  it('follows the drawn line of a plan that keeps a saved one', () => {
    const { calls, nav, result } = setup();
    result.current.startNavigation(at, []);
    expect(calls).toEqual(['onStart', 'stop', 'follow']);
    expect(nav.follow).toHaveBeenCalledWith(line, 'hike', { avoidTolls: true });
  });

  it('routes an ordinary plan and a round trip through their stops', () => {
    for (const over of [{ waypoints: [{}, {}] }, { roundTrip: true }]) {
      const { calls, nav, result } = setup(over as Partial<RoutePlanner>);
      result.current.startNavigation(at, line);
      expect(calls).toEqual(['onStart', 'stop', 'start']);
      expect(nav.start).toHaveBeenCalledWith(at, 'hike', { avoidTolls: true }, line);
    }
  });

  it('explores in the planner’s mode', () => {
    const { calls, nav, result } = setup();
    result.current.startExplorer();
    expect(calls).toEqual(['onStart', 'stop', 'explore']);
    expect(nav.explore).toHaveBeenCalledWith('hike');
  });
});
