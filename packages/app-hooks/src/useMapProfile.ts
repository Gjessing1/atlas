import { DEFAULT_MAP_PROFILE, canonicalProfileId, mapProfile, type MapProfile } from '@atlas/core';
import { useCallback, useEffect, useMemo, useState } from 'react';

// Which activity you're doing is a per-device choice, like the layer panel
// state — a phone in a ski bag and a desktop planning a drive disagree on
// purpose, so this never syncs (`local.` keys are excluded from sync).
const PROFILE_SETTING = 'local.map.profile';

export interface MapProfileSettings {
  status: string;
  getSetting: (key: string) => Promise<string | null>;
  setSetting: (key: string, value: string) => void;
}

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
  const [id, setId] = useState<string>(DEFAULT_MAP_PROFILE);
  const { status, getSetting, setSetting } = settings;

  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    void getSetting(PROFILE_SETTING).then((raw) => {
      // An unknown id (downgrade, hand-edited setting) falls back to Explore
      // rather than hiding the contextual catalog behind a dead profile; a
      // retired one (Run) resolves to its successor.
      const canonical = canonicalProfileId(raw);
      if (!cancelled && canonical) setId(canonical);
    });
    return () => {
      cancelled = true;
    };
  }, [status, getSetting]);

  const setProfile = useCallback(
    (next: string) => {
      const canonical = canonicalProfileId(next);
      if (!canonical) return;
      setId(canonical);
      setSetting(PROFILE_SETTING, canonical);
    },
    [setSetting],
  );

  const profile = useMemo(
    () => profiles.find((entry) => entry.id === id) ?? mapProfile(id),
    [profiles, id],
  );
  return { profile, setProfile };
}
