import {
  TransitError,
  type TransitDeparture,
  type TransitNearbyResult,
  type TransitServiceRoute,
} from '@atlas/transit';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useNearbyTransit, type NearbyTransitSeams } from './useNearbyTransit.js';

const WORK = { lat: 59.9149, lng: 10.7153 };
const HOME = { lat: 59.83, lng: 10.43 };
const QUAY = { lat: 59.9148, lng: 10.7179 };

const departure = (code: string, minutes: number): TransitDeparture => ({
  id: `${code}:${minutes}`,
  serviceJourneyId: `RUT:ServiceJourney:${code}-${minutes}`,
  mode: 'bus',
  aimedDepartureMs: Date.now() + minutes * 60_000,
  expectedDepartureMs: Date.now() + minutes * 60_000,
  realtime: true,
  cancelled: false,
  destination: 'Sentrum',
  line: { id: code, publicCode: code, colour: '#e60000' },
  quay: { id: 'NSR:Quay:1', position: QUAY },
  situations: [],
});

function seams(over: Partial<NearbyTransitSeams> = {}) {
  const board = [departure('30', 5), departure('30', 15), departure('31', 7)];
  return {
    nearby: vi.fn(async (): Promise<TransitNearbyResult> => ({
      stops: [
        {
          stop: { id: 'S1', name: 'Solli', position: QUAY, distanceM: 199 },
          departures: board,
        },
      ],
      more: true,
    })),
    service: vi.fn(
      async ({ serviceJourneyId }: { serviceJourneyId: string }): Promise<TransitServiceRoute> => ({
        serviceJourneyId,
        mode: 'bus',
        line: { publicCode: '30' },
        destination: 'Sentrum',
        calls: [],
        shapes: [],
      }),
    ),
    walk: vi.fn(async () => ({ points: [WORK, QUAY], distanceM: 210, timeMs: 160_000 })),
    visible: () => true,
    ...over,
  };
}

const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

function render(platform: NearbyTransitSeams, place: typeof WORK | null = WORK) {
  return renderHook(({ at }) => useNearbyTransit(platform, at), {
    initialProps: { at: place as typeof WORK | null },
  });
}

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('useNearbyTransit', () => {
  it('asks nothing until opened, then keeps refreshing while it is seen', async () => {
    let seen = true;
    const platform = seams({ visible: () => seen });
    const { result } = render(platform);
    await wait(60_000);
    expect(platform.nearby).not.toHaveBeenCalled();
    act(() => result.current.setOpen(true));
    await wait(0);
    expect(result.current.groups?.[0]?.entries).toHaveLength(2);
    await wait(30_000);
    expect(platform.nearby).toHaveBeenCalledTimes(2);
    seen = false;
    await wait(120_000);
    expect(platform.nearby).toHaveBeenCalledTimes(2);
    seen = true;
    await wait(5_000);
    expect(platform.nearby).toHaveBeenCalledTimes(3);
  });

  it('returns from a route to where it was opened, through a refresh', async () => {
    const platform = seams();
    const { result } = render(platform);
    act(() => result.current.setOpen(true));
    await wait(0);
    act(() => result.current.showAll());
    act(() => result.current.openRoute(result.current.groups![0]!.entries[0]!));
    await wait(0);
    expect(result.current.route?.route?.serviceJourneyId).toBe('RUT:ServiceJourney:30-5');
    expect(result.current.route?.walk?.distanceM).toBe(210);
    expect(result.current.route?.features.features[0]?.properties.colour).toBe('#e60000');
    const { frameKey } = result.current.route!;
    expect(result.current.allOpen).toBe(true);
    act(() => result.current.selectStop(2));
    await wait(30_000);
    expect(platform.service).toHaveBeenCalledTimes(2);
    expect(platform.walk).toHaveBeenCalledTimes(1);
    expect(result.current.view).toBe('route');
    expect(result.current.route?.selectedStop).toBe(2);
    // The camera follows this key, so a refresh must not change it.
    expect(result.current.route?.frameKey).toBe(frameKey);
    act(() => result.current.back());
    expect(result.current.view).toBe('all');
    act(() => result.current.back());
    expect(result.current.view).toBe('card');
    expect(result.current.open).toBe(true);
    expect(result.current.groups).not.toBeNull();
  });

  it('moves to a later departure of the same service', async () => {
    const platform = seams();
    const { result } = render(platform);
    act(() => result.current.setOpen(true));
    await wait(0);
    const entry = result.current.groups![0]!.entries[0]!;
    act(() => result.current.openRoute(entry));
    await wait(0);
    act(() => result.current.selectDeparture(entry.departures[1]!));
    await wait(0);
    expect(result.current.route?.route?.serviceJourneyId).toBe('RUT:ServiceJourney:30-15');
  });

  it('keeps the rows but stops trusting them when a refresh fails', async () => {
    const platform = seams();
    const { result } = render(platform);
    act(() => result.current.setOpen(true));
    await wait(0);
    expect(result.current.stale).toBe(false);
    platform.nearby.mockRejectedValue(new TransitError('departure board unavailable'));
    await wait(30_000);
    expect(result.current.groups).not.toBeNull();
    expect(result.current.stale).toBe(true);
    expect(result.current.error).toBe('departure board unavailable');
  });

  it('still names the platform when the route and the walk cannot be had', async () => {
    const platform = seams({
      service: () => Promise.reject(new TransitError('route unavailable')),
      walk: () => Promise.reject(new Error('no path')),
    });
    const { result } = render(platform);
    act(() => result.current.setOpen(true));
    await wait(0);
    act(() => result.current.openRoute(result.current.groups![0]!.entries[0]!));
    await wait(0);
    expect(result.current.route?.error).toBe('route unavailable');
    expect(result.current.route?.walk).toBeNull();
    expect(result.current.route?.features.features).toHaveLength(1);
  });

  it('starts closed at the next place, and at the same one opened again', async () => {
    const { result, rerender } = render(seams());
    act(() => result.current.setOpen(true));
    await wait(0);
    rerender({ at: HOME });
    expect(result.current.open).toBe(false);
    expect(result.current.groups).toBeNull();
    act(() => result.current.setOpen(true));
    rerender({ at: null });
    rerender({ at: HOME });
    expect(result.current.open).toBe(false);
  });

  it('asks for more stops without dropping the ones shown', async () => {
    const platform = seams();
    const { result } = render(platform);
    act(() => result.current.setOpen(true));
    await wait(0);
    act(() => result.current.loadMore!());
    expect(result.current.groups).not.toBeNull();
    await wait(0);
    expect(platform.nearby).toHaveBeenLastCalledWith(
      expect.objectContaining({ stops: 12 }),
      expect.anything(),
    );
  });

  it('has the stops on the map while the list is open, framed once per list', async () => {
    const platform = seams();
    const { result } = render(platform);
    act(() => result.current.setOpen(true));
    await wait(0);
    expect(result.current.stops).toBeNull();
    act(() => result.current.showAll());
    const { frameKey, frame } = result.current.stops!;
    expect(result.current.stops!.features!.features).toHaveLength(1);
    expect(frame.west).toBeLessThan(frame.east);
    await wait(30_000);
    expect(result.current.stops!.frameKey).toBe(frameKey);

    // A route takes the map over; the list keeps its framing for the way back.
    act(() => result.current.openRoute(result.current.groups![0]!.entries[0]!));
    await wait(0);
    expect(result.current.stops).toMatchObject({ features: null, frameKey });
    act(() => result.current.back());
    expect(result.current.stops!.features).not.toBeNull();

    // More stops are only worth a new framing once they have arrived.
    act(() => result.current.loadMore!());
    expect(result.current.stops!.frameKey).toBe(frameKey);
    await wait(0);
    expect(result.current.stops!.frameKey).not.toBe(frameKey);
    act(() => result.current.back());
    expect(result.current.stops).toBeNull();
  });

  it('marks the stop in hand, and reveals one picked on the map every time', async () => {
    const { result } = render(seams());
    act(() => result.current.setOpen(true));
    await wait(0);
    act(() => result.current.showAll());
    act(() => result.current.highlightStop('S1'));
    expect(result.current.highlighted).toBe('S1');
    expect(result.current.revealed).toBeNull();
    expect(result.current.stops!.features!.features[0]!.properties.selected).toBe(true);
    act(() => result.current.revealStop('S1'));
    const first = result.current.revealed;
    act(() => result.current.revealStop('S1'));
    expect(result.current.revealed).not.toEqual(first);
    await wait(30_000);
    expect(result.current.highlighted).toBe('S1');
    act(() => result.current.back());
    expect(result.current.highlighted).toBeNull();
    expect(result.current.revealed).toBeNull();
  });
});
