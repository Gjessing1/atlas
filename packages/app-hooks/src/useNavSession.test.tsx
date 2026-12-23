import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import type { NavController } from './useNavigationController.js';
import { useNavSession } from './useNavSession.js';

const destination = { lat: 60, lng: 10 };

function setup() {
  const values = new Map([
    ['local.nav.returnProfile', 'hike'],
    ['local.nav.trip', JSON.stringify({ destination, vias: [], profile: 'car', atMs: Date.now() })],
  ]);
  const settings = {
    status: 'ready',
    getSetting: (key: string) => Promise.resolve(values.get(key) ?? null),
    setSetting: (key: string, value: string) => void values.set(key, value),
  };
  const nav = {
    phase: 'idle',
    activity: null,
    destination: null,
    viaPoints: [],
    profile: 'car',
    preferences: null,
    state: null,
    tripProgress: null,
    followLine: null,
    resume: vi.fn(() => Promise.resolve()),
    setMuted: vi.fn(),
    setHeadingSource: vi.fn(),
  } as unknown as NavController;
  const setProfile = vi.fn();
  const fetchNearby = vi.fn(() => Promise.resolve([]));
  const { result } = renderHook(() =>
    useNavSession({ settings, nav, profileId: 'drive', setProfile, fetchNearby }),
  );
  return { result, setProfile };
}

describe('useNavSession', () => {
  it('gives the borrowed map profile back only once the interrupted trip is declined', async () => {
    const { result, setProfile } = setup();
    await waitFor(() => expect(result.current.resume.resumable?.destination).toEqual(destination));
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    expect(setProfile).not.toHaveBeenCalled();

    act(() => result.current.resume.dismiss());
    await waitFor(() => expect(setProfile).toHaveBeenCalledWith('hike'));
  });
});
