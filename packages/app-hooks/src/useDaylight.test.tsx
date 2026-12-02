import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { useDaylight } from './useDaylight.js';

const NOW = Date.parse('2026-12-02T10:07:00Z');

afterEach(() => {
  vi.useRealTimers();
});

describe('useDaylight', () => {
  it('draws nothing while off', () => {
    const { result } = renderHook(() => useDaylight(false, { now: () => NOW }));
    expect(result.current.features).toBeNull();
    expect(result.current.playing).toBe(false);
  });

  it('follows now until scrubbed, and goes back to it', () => {
    const { result } = renderHook(() => useDaylight(true, { now: () => NOW }));
    expect(result.current.followingNow).toBe(true);
    expect(result.current.timeMs).toBe(NOW);
    expect(result.current.features?.features.length).toBeGreaterThan(4);
    act(() => result.current.selectFrame(8));
    expect(result.current.followingNow).toBe(false);
    expect(new Date(result.current.timeMs).toISOString()).toBe('2026-12-02T12:00:00.000Z');
    act(() => result.current.goToNow());
    expect(result.current.timeMs).toBe(NOW);
  });

  it('plays forward a quarter hour per step and loops after a pause at the end', () => {
    vi.useFakeTimers();
    const { result } = renderHook(() => useDaylight(true, { now: () => NOW }));
    act(() => result.current.togglePlaying());
    act(() => vi.advanceTimersByTime(250 * 3));
    expect(result.current.frameIndex).toBe(3);
    act(() => result.current.selectFrame(result.current.frames.length - 1));
    act(() => vi.advanceTimersByTime(250 * 4));
    expect(result.current.frameIndex).toBe(result.current.frames.length - 1);
    act(() => vi.advanceTimersByTime(250));
    expect(result.current.frameIndex).toBe(0);
    act(() => result.current.togglePlaying());
    expect(result.current.playing).toBe(false);
  });
});
