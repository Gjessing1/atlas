import type { NavActivity } from '@atlas/navigation';
import { renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { useNavProfileReturn, type NavProfileReturnInput } from './useNavProfileReturn.js';

const RETURN_KEY = 'local.nav.returnProfile';

function harness(
  stored: Record<string, string> = {},
  initial: Partial<NavProfileReturnInput> = {},
) {
  const values = new Map(Object.entries(stored));
  const settings = {
    status: 'ready',
    getSetting: vi.fn((key: string) => Promise.resolve(values.get(key) ?? null)),
    setSetting: vi.fn((key: string, value: string) => {
      values.set(key, value);
    }),
  };
  const setProfile = vi.fn();
  const base: NavProfileReturnInput = {
    activity: null,
    routingProfile: 'car',
    profileId: 'explore',
    resumeOffered: false,
    setProfile,
    ...initial,
  };
  const view = renderHook((props: NavProfileReturnInput) => useNavProfileReturn(settings, props), {
    initialProps: base,
  });
  const update = (next: Partial<NavProfileReturnInput>) => {
    Object.assign(base, next);
    view.rerender({ ...base });
  };
  return { settings, values, setProfile, update };
}

const settled = (h: ReturnType<typeof harness>) =>
  waitFor(() => expect(h.settings.getSetting).toHaveBeenCalledTimes(2));
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const guidance: NavActivity = 'guidance';

describe('useNavProfileReturn', () => {
  it('returns to the profile a drive took the map from', async () => {
    const h = harness({}, { profileId: 'hike' });
    await settled(h);
    await flush();
    h.update({ activity: guidance });
    await waitFor(() => expect(h.setProfile).toHaveBeenCalledWith('drive'));
    expect(h.values.get(RETURN_KEY)).toBe('hike');

    h.update({ profileId: 'drive' });
    expect(h.setProfile).not.toHaveBeenCalledWith('hike');
    h.update({ activity: null });
    expect(h.setProfile).toHaveBeenLastCalledWith('hike');
    expect(h.values.get(RETURN_KEY)).toBe('');
  });

  it('stays put when the trip needed no profile change', async () => {
    const h = harness({}, { profileId: 'drive' });
    await settled(h);
    await flush();
    h.update({ activity: guidance });
    h.update({ activity: null });
    expect(h.setProfile).not.toHaveBeenCalled();
  });

  it('keeps the original profile when the trip changes mode on the way', async () => {
    const h = harness({}, { profileId: 'hike' });
    await settled(h);
    await flush();
    h.update({ activity: guidance });
    await waitFor(() => expect(h.setProfile).toHaveBeenCalledWith('drive'));
    h.update({ profileId: 'drive', routingProfile: 'bike' });
    expect(h.values.get(RETURN_KEY)).toBe('hike');
    h.update({ profileId: 'cycle', activity: null });
    expect(h.setProfile).toHaveBeenLastCalledWith('hike');
  });

  it('waits through a resume offer and returns after the resumed trip', async () => {
    const trip = JSON.stringify({ destination: { lat: 60, lng: 10 }, atMs: Date.now() });
    const h = harness({ [RETURN_KEY]: 'hike', 'local.nav.trip': trip }, { profileId: 'drive' });
    await settled(h);
    await flush();
    h.update({});
    expect(h.setProfile).not.toHaveBeenCalledWith('hike');
    h.update({ resumeOffered: true });
    expect(h.setProfile).not.toHaveBeenCalledWith('hike');
    h.update({ resumeOffered: false, activity: guidance });
    expect(h.setProfile).not.toHaveBeenCalledWith('hike');
    h.update({ activity: null });
    expect(h.setProfile).toHaveBeenLastCalledWith('hike');
  });

  it('returns when an interrupted trip is declined', async () => {
    const trip = JSON.stringify({ destination: { lat: 60, lng: 10 }, atMs: Date.now() });
    const h = harness({ [RETURN_KEY]: 'hike', 'local.nav.trip': trip }, { profileId: 'drive' });
    await settled(h);
    await flush();
    h.update({ resumeOffered: true });
    h.update({ resumeOffered: false });
    await waitFor(() => expect(h.setProfile).toHaveBeenLastCalledWith('hike'));
  });

  it('returns at launch when the interrupted trip is too old to offer', async () => {
    const h = harness({ [RETURN_KEY]: 'hike' }, { profileId: 'drive' });
    await waitFor(() => expect(h.setProfile).toHaveBeenLastCalledWith('hike'));
    expect(h.values.get(RETURN_KEY)).toBe('');
  });
});
