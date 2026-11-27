import {
  MAX_CUSTOM_PROFILES,
  MAX_PROFILE_LABEL,
  baseProfileId,
  defaultMapProfilePreferences,
  newCustomProfileId,
  preferredLayersForProfile,
  resolveMapProfiles,
  sanitizeMapProfilePreferences,
  type MapProfile,
  type MapProfileIcon,
  type MapProfilePreferences,
} from '@atlas/core';
import { useCallback, useEffect, useMemo, useState } from 'react';

// Unlike the active `local.map.profile`, layout preferences intentionally sync:
// a signed-in user's switcher order, own profiles and profile overlays follow them.
const PREFERENCES_SETTING = 'map.profile-preferences';

export interface MapProfilePreferenceSettings {
  status: string;
  getSetting: (key: string) => Promise<string | null>;
  setSetting: (key: string, value: string) => void;
}

export interface NewMapProfile {
  label: string;
  icon: MapProfileIcon;
  /** The built-in profile it behaves as. */
  base: string;
}

export interface MapProfilePreferencesController {
  value: MapProfilePreferences;
  /** Every profile, built-in and custom, in the user's order. */
  profiles: readonly MapProfile[];
  /** The profiles offered in the one-tap switcher, in the user's order. */
  visibleProfiles: readonly MapProfile[];
  preferredLayers: (profileId: string) => readonly string[];
  /** Whether this profile has an explicit user selection rather than Atlas defaults. */
  customizedLayers: (profileId: string) => boolean;
  setVisible: (profileId: string, visible: boolean) => void;
  /** Move a profile one place up (-1) or down (+1) in the switcher. */
  move: (profileId: string, delta: -1 | 1) => void;
  setPreferredLayers: (profileId: string, layerIds: readonly string[]) => void;
  /** Make a profile of the user's own; returns its id, or null at the limit. */
  createCustom: (profile: NewMapProfile) => string | null;
  updateCustom: (profileId: string, patch: Partial<Pick<NewMapProfile, 'label' | 'icon'>>) => void;
  deleteCustom: (profileId: string) => void;
  /** Return one profile's layer choice to its defaults (a custom one: its base's). */
  resetProfile: (profileId: string) => void;
  reset: () => void;
}

/** Shared, syncable activity-profile layout used by both clients. */
export function useMapProfilePreferences(
  settings: MapProfilePreferenceSettings,
): MapProfilePreferencesController {
  const [value, setValue] = useState<MapProfilePreferences>(defaultMapProfilePreferences);
  const { status, getSetting, setSetting } = settings;

  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    void getSetting(PREFERENCES_SETTING).then((stored) => {
      if (cancelled || !stored) return;
      try {
        setValue(sanitizeMapProfilePreferences(JSON.parse(stored)));
      } catch {
        // Corrupt synced preference: retain Atlas defaults.
      }
    });
    return () => {
      cancelled = true;
    };
  }, [status, getSetting]);

  const update = useCallback(
    (mutate: (current: MapProfilePreferences) => MapProfilePreferences) => {
      setValue((current) => {
        const next = sanitizeMapProfilePreferences(mutate(current));
        setSetting(PREFERENCES_SETTING, JSON.stringify(next));
        return next;
      });
    },
    [setSetting],
  );

  const setVisible = useCallback(
    (profileId: string, visible: boolean) => {
      update((current) => {
        if (!current.order.includes(profileId)) return current;
        // The stored intent is the *hidden* set (see `MapProfilePreferences`),
        // so switching a profile on is removing it from that set rather than
        // adding it to a list — which is what keeps a profile added in a later
        // release visible for a user who edited this layout in an earlier one.
        const hidden = new Set(current.hidden);
        if (visible) hidden.delete(profileId);
        else if (current.visible.length > 1) hidden.add(profileId);
        return { ...current, hidden: [...hidden] };
      });
    },
    [update],
  );

  const move = useCallback(
    (profileId: string, delta: -1 | 1) => {
      update((current) => {
        const order = [...current.order];
        const from = order.indexOf(profileId);
        const to = from + delta;
        if (from < 0 || to < 0 || to >= order.length) return current;
        [order[from], order[to]] = [order[to]!, order[from]!];
        return { ...current, order };
      });
    },
    [update],
  );

  const setPreferredLayers = useCallback(
    (profileId: string, layerIds: readonly string[]) => {
      update((current) =>
        current.order.includes(profileId)
          ? { ...current, layers: { ...current.layers, [profileId]: [...layerIds] } }
          : current,
      );
    },
    [update],
  );

  const createCustom = useCallback(
    (profile: NewMapProfile): string | null => {
      const label = profile.label.trim().slice(0, MAX_PROFILE_LABEL);
      if (!label || value.custom.length >= MAX_CUSTOM_PROFILES) return null;
      const base = baseProfileId(profile.base);
      const id = newCustomProfileId(base);
      update((current) => {
        // Placed right after its base: that is where someone scanning the
        // switcher for "my hike" will look first.
        const order = [...current.order];
        order.splice(order.indexOf(base) + 1, 0, id);
        return {
          ...current,
          order,
          custom: [...current.custom, { id, label, icon: profile.icon, base }],
          // Starts as a copy of what its base currently opens with, so a new
          // profile is a variation on a known map rather than an empty one.
          layers: { ...current.layers, [id]: [...preferredLayersForProfile(current, base)] },
        };
      });
      return id;
    },
    [update, value.custom.length],
  );

  const updateCustom = useCallback(
    (profileId: string, patch: Partial<Pick<NewMapProfile, 'label' | 'icon'>>) => {
      update((current) => ({
        ...current,
        custom: current.custom.map((entry) =>
          entry.id === profileId
            ? {
                ...entry,
                ...(patch.label?.trim()
                  ? { label: patch.label.trim().slice(0, MAX_PROFILE_LABEL) }
                  : {}),
                ...(patch.icon ? { icon: patch.icon } : {}),
              }
            : entry,
        ),
      }));
    },
    [update],
  );

  const deleteCustom = useCallback(
    (profileId: string) => {
      update((current) => {
        const layers = { ...current.layers };
        delete layers[profileId];
        return {
          ...current,
          order: current.order.filter((id) => id !== profileId),
          hidden: current.hidden.filter((id) => id !== profileId),
          custom: current.custom.filter((entry) => entry.id !== profileId),
          layers,
        };
      });
    },
    [update],
  );

  const resetProfile = useCallback(
    (profileId: string) => {
      update((current) => {
        const layers = { ...current.layers };
        delete layers[profileId];
        return { ...current, layers };
      });
    },
    [update],
  );

  const reset = useCallback(() => {
    const next = defaultMapProfilePreferences();
    setValue(next);
    setSetting(PREFERENCES_SETTING, JSON.stringify(next));
  }, [setSetting]);

  const profiles = useMemo(() => resolveMapProfiles(value), [value]);
  const visibleProfiles = useMemo(
    () => profiles.filter((profile) => value.visible.includes(profile.id)),
    [profiles, value.visible],
  );
  const preferredLayers = useCallback(
    (profileId: string) => preferredLayersForProfile(value, profileId),
    [value],
  );
  const customizedLayers = useCallback(
    (profileId: string) => Object.hasOwn(value.layers, profileId),
    [value.layers],
  );

  return {
    value,
    profiles,
    visibleProfiles,
    preferredLayers,
    customizedLayers,
    setVisible,
    move,
    setPreferredLayers,
    createCustom,
    updateCustom,
    deleteCustom,
    resetProfile,
    reset,
  };
}
