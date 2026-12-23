import { SATELLITES_ID, STARLINK_ID, type LatLng } from '@atlas/core';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import {
  useSatelliteSelection,
  useSelectedSatellite,
  type SatelliteSource,
} from './useSatelliteSelection.js';

const OSLO: LatLng = { lat: 59.91, lng: 10.75 };
const BERGEN: LatLng = { lat: 60.39, lng: 5.32 };
const source = (ids: number[], over: Partial<SatelliteSource> = {}): SatelliteSource => ({
  active: true,
  status: 'ready',
  elements: ids.map((NORAD_CAT_ID) => ({ NORAD_CAT_ID })),
  ...over,
});

function setup(locate: () => Promise<LatLng | null> = () => Promise.resolve(null)) {
  return renderHook(
    ({ satellites, starlink }) => {
      const controller = useSatelliteSelection(locate);
      return { controller, selected: useSelectedSatellite(controller, satellites, starlink) };
    },
    { initialProps: { satellites: source([25544]), starlink: source([50000]) } },
  );
}

describe('useSatelliteSelection', () => {
  it('tells only the layer that supplied the object what to draw', () => {
    const { result } = setup();
    act(() => {
      expect(result.current.selected.pick({ layerId: STARLINK_ID, noradId: 50000 }, OSLO)).toBe(
        true,
      );
    });
    expect(result.current.controller.layers[STARLINK_ID]).toEqual({
      noradId: 50000,
      footprint: { minElevationDeg: 10, observer: OSLO },
    });
    expect(result.current.controller.layers[SATELLITES_ID].noradId).toBeNull();
    expect(result.current.selected.element).toEqual({ NORAD_CAT_ID: 50000 });

    act(() => result.current.controller.setMinElevationDeg(25));
    expect(result.current.controller.layers[STARLINK_ID].footprint?.minElevationDeg).toBe(25);
  });

  it('ignores a hit its layer no longer has', () => {
    const { result } = setup();
    act(() => {
      expect(result.current.selected.pick({ layerId: SATELLITES_ID, noradId: 1 }, OSLO)).toBe(
        false,
      );
    });
    expect(result.current.controller.selection).toBeNull();
  });

  it('closes when the layer is switched off or drops the object, not while it reloads', () => {
    const { result, rerender } = setup();
    const pick = () =>
      act(() => {
        result.current.selected.pick({ layerId: SATELLITES_ID, noradId: 25544 }, OSLO);
      });
    pick();
    rerender({ satellites: source([], { status: 'loading' }), starlink: source([50000]) });
    expect(result.current.controller.selection).not.toBeNull();
    rerender({ satellites: source([1]), starlink: source([50000]) });
    expect(result.current.controller.selection).toBeNull();

    rerender({ satellites: source([25544]), starlink: source([50000]) });
    pick();
    rerender({ satellites: source([25544], { active: false }), starlink: source([50000]) });
    expect(result.current.controller.selection).toBeNull();
  });

  it('predicts for the position it is given, and says when there is none', async () => {
    const locate = vi.fn<() => Promise<LatLng | null>>().mockResolvedValueOnce(BERGEN);
    const { result } = setup(locate);
    act(() => {
      result.current.selected.pick({ layerId: SATELLITES_ID, noradId: 25544 }, OSLO);
    });
    await act(() => result.current.controller.observeFromMyLocation());
    expect(result.current.controller.selection).toMatchObject({
      observer: BERGEN,
      observerSource: 'location',
    });

    locate.mockResolvedValueOnce(null);
    await act(() => result.current.controller.observeFromMyLocation());
    expect(result.current.controller.locationError).toBe(true);
    expect(result.current.controller.locating).toBe(false);
    expect(result.current.controller.selection?.observer).toEqual(BERGEN);

    locate.mockRejectedValueOnce(new Error('no provider'));
    act(() => result.current.controller.observeFrom(OSLO));
    expect(result.current.controller.locationError).toBe(false);
    await act(() => result.current.controller.observeFromMyLocation());
    expect(result.current.controller.locationError).toBe(true);
  });
});
