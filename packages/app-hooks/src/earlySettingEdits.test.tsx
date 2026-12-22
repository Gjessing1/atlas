import { act, renderHook, waitFor } from '@testing-library/react';
import type { HeadingSource } from '@atlas/navigation';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';

import type { SettingsAccess } from './usePersistedSetting.js';
import { useMapProfile } from './useMapProfile.js';
import { useMapProfilePreferences } from './useMapProfilePreferences.js';
import { useMapStyleEditor } from './useMapStyleEditor.js';
import { useNavPrefs } from './useNavPrefs.js';
import { useThemeMode } from './useThemeMode.js';
import { useVehicleProfile } from './useVehicleProfile.js';

/**
 * The web map is usable a second or so before its database has opened. A setting
 * changed in that window used to be dropped: it held until the stored row was
 * read (or until the next reload) and was then gone, with nothing said.
 */
function openingStorage(stored: Record<string, string>) {
  const rows = new Map(Object.entries(stored));
  const seam = (status: string): SettingsAccess => ({
    status,
    getSetting,
    setSetting,
  });
  const getSetting = (key: string) => Promise.resolve(rows.get(key) ?? null);
  let open = false;
  const setSetting = (key: string, value: string) => {
    if (open) rows.set(key, value);
    return Promise.resolve(open);
  };
  return {
    rows,
    loading: seam('loading'),
    ready: () => {
      open = true;
      return seam('ready');
    },
  };
}

/** Edit through the hook while storage opens, then open it. */
async function editEarly<T>(
  stored: Record<string, string>,
  hook: (settings: SettingsAccess) => T,
  edit: (value: T) => void,
) {
  const store = openingStorage(stored);
  const view = renderHook(({ settings }) => hook(settings), {
    initialProps: { settings: store.loading },
  });
  act(() => edit(view.result.current));
  const settings = store.ready();
  await act(async () => view.rerender({ settings }));
  return { rows: store.rows, result: view.result };
}

function useNavPrefsWithController(settings: SettingsAccess) {
  const [muted, setMuted] = useState(false);
  const [headingSource, setHeadingSource] = useState<HeadingSource>('auto');
  const nav = { muted, setMuted, profile: 'car' as const, headingSource, setHeadingSource };
  return { nav, prefs: useNavPrefs(settings, nav) };
}

describe('a setting changed before storage has opened', () => {
  it('keeps the theme', async () => {
    const { rows, result } = await editEarly(
      { 'local.appearance.theme': 'light' },
      (settings) => useThemeMode(settings, 'light'),
      (theme) => theme.setMode('dark'),
    );
    await waitFor(() => expect(rows.get('local.appearance.theme')).toBe('dark'));
    expect(result.current.mode).toBe('dark');
  });

  it('keeps a map colour without losing the ones already saved', async () => {
    const { rows, result } = await editEarly(
      { 'local.map.style-overrides': '{"waterColor":"#abcdef","labelScale":1.25,"poiScale":1}' },
      useMapStyleEditor,
      (editor) => editor.setColor('landColor', '#123456'),
    );
    await waitFor(() =>
      expect(result.current.value).toMatchObject({
        landColor: '#123456',
        waterColor: '#abcdef',
        labelScale: 1.25,
      }),
    );
    expect(JSON.parse(rows.get('local.map.style-overrides')!)).toMatchObject({
      landColor: '#123456',
      waterColor: '#abcdef',
    });
  });

  it('keeps the activity profile', async () => {
    const { rows, result } = await editEarly(
      { 'local.map.profile': 'ski' },
      (settings) => useMapProfile(settings),
      (profiles) => profiles.setProfile('drive'),
    );
    await waitFor(() => expect(rows.get('local.map.profile')).toBe('drive'));
    expect(result.current.profile.id).toBe('drive');
  });

  it('keeps a profile layout edit on top of the saved layout', async () => {
    const { rows } = await editEarly(
      { 'map.profile-preferences': '{"layers":{"hike":["trails-hiking"]}}' },
      useMapProfilePreferences,
      (layout) => layout.setPreferredLayers('drive', ['traffic']),
    );
    await waitFor(() =>
      expect(JSON.parse(rows.get('map.profile-preferences')!).layers).toEqual({
        hike: ['trails-hiking'],
        drive: ['traffic'],
      }),
    );
  });

  it('keeps the vehicle', async () => {
    const van = { heightM: 2.8, widthM: 2.22, topSpeedKph: 80 };
    const { rows, result } = await editEarly({}, useVehicleProfile, (vehicle) =>
      vehicle.setVehicle(van),
    );
    await waitFor(() => expect(JSON.parse(rows.get('route.vehicle')!)).toEqual(van));
    expect(result.current.vehicle).toEqual(van);
  });

  it('keeps the direction-arrow source, orientation, mute and widgets', async () => {
    const { rows, result } = await editEarly(
      {
        'local.nav.heading-source': 'compass',
        'local.nav.muted': 'false',
        'local.nav.widgets': '["remaining"]',
      },
      useNavPrefsWithController,
      ({ nav, prefs }) => {
        prefs.setHeadingSource('gps');
        prefs.toggleFollowMode();
        prefs.toggleWidget('altitude');
        nav.setMuted(true);
      },
    );
    await waitFor(() => expect(rows.get('local.nav.muted')).toBe('true'));
    expect(Object.fromEntries(rows)).toMatchObject({
      'local.nav.heading-source': 'gps',
      'local.nav.follow': 'north',
      'local.nav.widgets': '["remaining","altitude"]',
    });
    expect(result.current.nav).toMatchObject({ muted: true, headingSource: 'gps' });
  });
});
