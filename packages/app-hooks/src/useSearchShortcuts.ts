/** The search box's four saved-place shortcuts, joined to the places they open. */

import {
  moveSearchShortcut,
  SEARCH_SHORTCUTS_SETTING,
  setSearchShortcut,
  suggestSearchShortcutIcon,
  type LucideIconId,
} from '@atlas/core';
import type { PlaceRecord } from '@atlas/storage';
import { useCallback, useMemo } from 'react';
import { isQuickAccess, libraryPlaceName } from './libraryViews.js';
import { usePersistedSetting, type SettingsAccess } from './usePersistedSetting.js';

export interface SearchShortcutSlot {
  place: PlaceRecord;
  name: string;
  icon: LucideIconId;
}

export interface SearchShortcuts {
  /** Null is an empty slot — never set, or its place is not (or no longer) on this device. */
  slots: (SearchShortcutSlot | null)[];
  /** Whether the stored row has been read; before that every slot looks empty. */
  loaded: boolean;
  setPlace: (index: number, place: PlaceRecord) => void;
  setIcon: (index: number, icon: LucideIconId) => void;
  move: (from: number, to: number) => void;
  remove: (index: number) => void;
}

/**
 * The saved places a shortcut can point at, narrowed by a typed filter. Pinned
 * places first: they are the ones already picked out as the usual few.
 */
export function searchShortcutChoices(
  places: readonly PlaceRecord[],
  filter: string,
): { place: PlaceRecord; name: string }[] {
  const wanted = filter.trim().toLocaleLowerCase();
  return places
    .map((place) => ({ place, name: libraryPlaceName(place) }))
    .filter(({ place, name }) => `${name} ${place.address}`.toLocaleLowerCase().includes(wanted))
    .sort(
      (a, b) =>
        Number(isQuickAccess(b.place)) - Number(isQuickAccess(a.place)) ||
        a.name.localeCompare(b.name),
    );
}

export function useSearchShortcuts(
  settings: SettingsAccess,
  places: readonly PlaceRecord[],
): SearchShortcuts {
  const { value, setValue, loaded } = usePersistedSetting(settings, SEARCH_SHORTCUTS_SETTING);

  // A slot whose place is missing reads as empty but keeps its row: settings
  // and places sync separately, so the place may simply not have arrived yet.
  const slots = useMemo(
    () =>
      value.map((shortcut) => {
        const place = shortcut && places.find((candidate) => candidate.id === shortcut.placeId);
        return place ? { place, name: libraryPlaceName(place), icon: shortcut.icon } : null;
      }),
    [value, places],
  );

  const setPlace = useCallback(
    (index: number, place: PlaceRecord) => {
      const before = slots[index];
      // An icon the user picked outlives a change of place; a suggested one follows it.
      const icon =
        before && before.icon !== suggestSearchShortcutIcon(before.place)
          ? before.icon
          : suggestSearchShortcutIcon(place);
      void setValue((current) => setSearchShortcut(current, index, { placeId: place.id, icon }));
    },
    [setValue, slots],
  );
  const setIcon = useCallback(
    (index: number, icon: LucideIconId) =>
      void setValue((current) => {
        const shortcut = current[index];
        return shortcut ? setSearchShortcut(current, index, { ...shortcut, icon }) : current;
      }),
    [setValue],
  );
  const move = useCallback(
    (from: number, to: number) => void setValue((current) => moveSearchShortcut(current, from, to)),
    [setValue],
  );
  const remove = useCallback(
    (index: number) => void setValue((current) => setSearchShortcut(current, index, null)),
    [setValue],
  );

  return { slots, loaded, setPlace, setIcon, move, remove };
}
