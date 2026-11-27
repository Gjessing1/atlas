import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mapProfile, type MapProfile } from '@atlas/core';
import { useMapProfile, type MapProfileSettings } from './useMapProfile.js';

function settings(stored: string | null): MapProfileSettings {
  return {
    status: 'ready',
    getSetting: vi.fn(() => Promise.resolve(stored)),
    setSetting: vi.fn(),
  };
}

describe('useMapProfile', () => {
  it('restores the per-device profile and persists a valid pick', async () => {
    const store = settings('hike');
    const { result } = renderHook(() => useMapProfile(store));

    await waitFor(() => expect(result.current.profile.id).toBe('hike'));
    act(() => result.current.setProfile('drive'));

    expect(result.current.profile.id).toBe('drive');
    expect(store.setSetting).toHaveBeenCalledWith('local.map.profile', 'drive');
  });

  it('keeps Explore for an unknown stored or selected profile', async () => {
    const store = settings('rocket');
    const { result } = renderHook(() => useMapProfile(store));

    await waitFor(() => expect(store.getSetting).toHaveBeenCalled());
    expect(result.current.profile.id).toBe('explore');

    act(() => result.current.setProfile('rocket'));
    expect(result.current.profile.id).toBe('explore');
    expect(store.setSetting).not.toHaveBeenCalled();
  });

  it('reads a stored Run as Hike & Run', async () => {
    const { result } = renderHook(() => useMapProfile(settings('run')));
    await waitFor(() => expect(result.current.profile.id).toBe('hike'));
    expect(result.current.profile.label).toBe('Hike & Run');
  });

  it('wears a custom profile once the synced list names it, its base until then', async () => {
    const custom = {
      ...mapProfile('ski'),
      id: 'ski~abcd1234',
      label: 'Off-piste',
      icon: 'sparkle' as const,
      custom: true,
    };
    let profiles: MapProfile[] = [];
    const { result, rerender } = renderHook(() =>
      useMapProfile(settings('ski~abcd1234'), profiles),
    );
    await waitFor(() => expect(result.current.profile.id).toBe('ski'));
    profiles = [mapProfile('explore'), custom];
    rerender();
    expect(result.current.profile).toBe(custom);
  });
});
