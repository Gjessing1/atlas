import {
  DEFAULT_MAP_PROFILE,
  canonicalProfileId,
  defineSetting,
  mapProfile,
  type MapProfile,
} from '@atlas/core';
import { useCallback, useMemo } from 'react';
import { usePersistedSetting, type SettingsAccess } from './usePersistedSetting.js';

// Which activity you're doing is a per-device choice, like the layer panel
// state — a phone in a ski bag and a desktop planning a drive disagree on
// purpose, so this never syncs (`local.` keys are excluded from sync).
const PROFILE_SETTING = defineSetting<string>({
  key: 'local.map.profile',
  scope: 'local',
  defaultValue: DEFAULT_MAP_PROFILE,
  // An unknown id (downgrade, hand-edited setting) falls back to Explore
  // rather than hiding the contextual catalog behind a dead profile; a
  // retired one (Run) resolves to its successor.
  decode: (raw) => canonicalProfileId(raw) ?? undefined,
  encode: (id) => id,
});

export type MapProfileSettings = SettingsAccess;

export interface MapProfileController {
  profile: MapProfile;
  setProfile: (id: string) => void;
}

/**
 * The active map profile, persisted per device.
 *
 * Switching profiles is deliberately cheap and reversible: it changes which
 * contextual overlays are offered and the travel mode new routes default to,
 * and nothing else — no saved data moves, and layers the user had switched on
 * keep their on-state for when they come back.
 *
 * `profiles` is the user's resolved list (`useMapProfilePreferences().profiles`),
 * which is where a custom profile's name and icon come from. Until it holds the
 * stored id — synced preferences still loading, or the profile deleted on
 * another device — the profile is drawn as its base, which is what it behaves
 * as anyway.
 */
export function useMapProfile(
  settings: MapProfileSettings,
  profiles: readonly MapProfile[] = [],
): MapProfileController {
  const { value: id, setValue } = usePersistedSetting(settings, PROFILE_SETTING);
  const setProfile = useCallback(
    (next: string) => {
      const canonical = canonicalProfileId(next);
      if (canonical) void setValue(canonical);
    },
    [setValue],
  );

  const profile = useMemo(
    () => profiles.find((entry) => entry.id === id) ?? mapProfile(id),
    [profiles, id],
  );
  return { profile, setProfile };
}
