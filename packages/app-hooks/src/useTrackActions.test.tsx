import type { TrackData } from '@atlas/gpx';
import type { TrackRecord } from '@atlas/storage';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  useShowTrackWhenListed,
  useTrackActions,
  type TrackActionsInput,
} from './useTrackActions.js';

const track = (id: string, tags: string[] = []): TrackRecord =>
  ({ id, name: 'Ridge', tags }) as unknown as TrackRecord;
const line = (n: number): TrackData =>
  ({
    name: 'Ridge',
    segments: [Array.from({ length: n }, (_, i) => ({ lat: 60 + i * 0.01, lng: 10 }))],
    waypoints: [],
  }) as unknown as TrackData;

function setup(data: TrackData | null, active = false) {
  const calls: string[] = [];
  const route = {
    active,
    profile: 'bike' as const,
    restore: vi.fn(() => void calls.push('restore')),
    stop: vi.fn(() => void calls.push('stop')),
  };
  const input: TrackActionsInput = {
    getTrackData: () => Promise.resolve(data),
    route,
    nav: { follow: vi.fn(() => (calls.push('follow'), Promise.resolve())) },
    garmin: {
      startCourseEdit: vi.fn(() => Promise.resolve(null)),
      cancelCourseEdit: vi.fn(),
    },
    onPlan: () => calls.push('onPlan'),
    onFollow: () => calls.push('onFollow'),
  };
  return { calls, input, route };
}

describe('useTrackActions', () => {
  it('clears the way, then plans the saved line under the track’s name', async () => {
    const { calls, input, route } = setup(line(5));
    const { result } = renderHook(() => useTrackActions(input));
    await act(async () => result.current.planTrack(track('t')));
    expect(calls).toEqual(['onPlan', 'restore']);
    const plan = route.restore.mock.calls[0] as unknown as [
      { profile: string; waypoints: { name?: string }[] },
    ];
    expect(plan[0].profile).toBe('bike');
    expect(plan[0].waypoints[0]?.name).toBe('Ridge start');
    expect(plan[0].waypoints.at(-1)?.name).toBe('Ridge finish');
  });

  it('closes the planner before following the line', async () => {
    const { calls, input } = setup(line(5));
    const { result } = renderHook(() => useTrackActions(input));
    await act(() => result.current.followTrack(track('t')));
    expect(calls).toEqual(['onFollow', 'stop', 'follow']);
  });

  it('leaves everything as it was for a track with no line', async () => {
    const { calls, input } = setup(null);
    const { result } = renderHook(() => useTrackActions(input));
    await act(async () => result.current.planTrack(track('t')));
    await act(() => result.current.followTrack(track('t')));
    expect(calls).toEqual([]);
  });

  it('ends a Garmin edit when the planner closes, not while it is still closed', () => {
    const { input } = setup(null);
    const { rerender } = renderHook(
      ({ active }) => useTrackActions({ ...input, route: { ...input.route, active } }),
      { initialProps: { active: false } },
    );
    expect(input.garmin.cancelCourseEdit).not.toHaveBeenCalled();
    rerender({ active: true });
    expect(input.garmin.cancelCourseEdit).not.toHaveBeenCalled();
    rerender({ active: false });
    expect(input.garmin.cancelCourseEdit).toHaveBeenCalledTimes(1);
  });
});

describe('useShowTrackWhenListed', () => {
  it('waits for the track to reach the list, then shows it once', () => {
    const show = vi.fn();
    const { result, rerender } = renderHook(({ tracks }) => useShowTrackWhenListed(tracks, show), {
      initialProps: { tracks: [track('a')] },
    });
    act(() => result.current('b'));
    expect(show).not.toHaveBeenCalled();
    rerender({ tracks: [track('a'), track('b')] });
    expect(show).toHaveBeenCalledTimes(1);
    rerender({ tracks: [track('b')] });
    expect(show).toHaveBeenCalledTimes(1);
  });
});
