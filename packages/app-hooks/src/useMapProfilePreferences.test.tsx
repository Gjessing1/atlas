import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  useMapProfilePreferences,
  type MapProfilePreferenceSettings,
} from './useMapProfilePreferences.js';

function settings(stored: string | null): MapProfilePreferenceSettings {
  return {
    status: 'ready',
    getSetting: vi.fn(() => Promise.resolve(stored)),
    setSetting: vi.fn(),
  };
}

describe('useMapProfilePreferences', () => {
  it('restores synced visibility and preferred layers', async () => {
    const store = settings(
      JSON.stringify({
        visible: ['drive', 'hike'],
        layers: { hike: ['trails-hiking', 'weather'] },
      }),
    );
    const { result } = renderHook(() => useMapProfilePreferences(store));

    await waitFor(() =>
      expect(result.current.visibleProfiles.map((profile) => profile.id)).toEqual([
        'drive',
        'hike',
        'boat',
        'curiosities',
      ]),
    );
    expect(result.current.preferredLayers('hike')).toEqual(['trails-hiking', 'weather']);
    expect(result.current.customizedLayers('hike')).toBe(true);
  });

  it('keeps at least one quick profile and persists edits as a synced setting', async () => {
    const store = settings(null);
    const { result } = renderHook(() => useMapProfilePreferences(store));

    for (const id of ['drive', 'bike', 'hike', 'run', 'ski', 'boat', 'fishhunt', 'curiosities']) {
      act(() => result.current.setVisible(id, false));
    }
    act(() => result.current.setVisible('explore', false));
    expect(result.current.visibleProfiles.map((profile) => profile.id)).toEqual(['explore']);

    act(() => result.current.setPreferredLayers('drive', ['traffic']));
    expect(result.current.preferredLayers('drive')).toEqual(['traffic']);
    await waitFor(() =>
      expect(store.setSetting).toHaveBeenLastCalledWith(
        'map.profile-preferences',
        expect.stringContaining('"drive":["traffic"]'),
      ),
    );
  });

  it('reorders the switcher and keeps the order within bounds', async () => {
    const store = settings(null);
    const { result } = renderHook(() => useMapProfilePreferences(store));

    act(() => result.current.move('ski', -1));
    expect(result.current.visibleProfiles.map((p) => p.id).slice(3, 5)).toEqual(['ski', 'hike']);
    // Already first: nothing moves.
    act(() => result.current.move('explore', -1));
    expect(result.current.value.order[0]).toBe('explore');
    await waitFor(() =>
      expect(store.setSetting).toHaveBeenLastCalledWith(
        'map.profile-preferences',
        expect.stringContaining('"order":["explore","drive","bike","ski","hike"'),
      ),
    );
  });

  it('creates, edits, resets and deletes a custom profile', () => {
    const store = settings(null);
    const { result } = renderHook(() => useMapProfilePreferences(store));

    act(() => result.current.setPreferredLayers('hike', ['trails-hiking']));
    let id: string | null = null;
    act(() => {
      id = result.current.createCustom({ label: ' Trail run ', icon: 'run', base: 'hike' });
    });
    expect(id).toMatch(/^hike~/);
    const created = result.current.profiles.find((p) => p.id === id)!;
    expect(created).toMatchObject({ label: 'Trail run', icon: 'run', base: 'hike', custom: true });
    // Placed right after its base, and starting from the base's current layers.
    const order = result.current.value.order;
    expect(order[order.indexOf('hike') + 1]).toBe(id);
    expect(result.current.preferredLayers(id!)).toEqual(['trails-hiking']);

    act(() => result.current.updateCustom(id!, { label: 'Intervals', icon: 'bike' }));
    expect(result.current.profiles.find((p) => p.id === id)).toMatchObject({
      label: 'Intervals',
      icon: 'bike',
    });

    act(() => result.current.setPreferredLayers(id!, ['hillshade']));
    act(() => result.current.resetProfile(id!));
    // Reset returns it to its base's Atlas defaults.
    expect(result.current.preferredLayers(id!)).toEqual(['trails-hiking', 'topo-footpaths']);
    expect(result.current.customizedLayers(id!)).toBe(false);

    act(() => result.current.deleteCustom(id!));
    expect(result.current.profiles.some((p) => p.id === id)).toBe(false);
    expect(result.current.value.order).not.toContain(id);
  });

  it('refuses a custom profile without a name', () => {
    const { result } = renderHook(() => useMapProfilePreferences(settings(null)));
    let id: string | null = 'unset';
    act(() => {
      id = result.current.createCustom({ label: '   ', icon: 'pin', base: 'drive' });
    });
    expect(id).toBeNull();
    expect(result.current.value.custom).toEqual([]);
  });
});
