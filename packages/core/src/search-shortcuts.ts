/**
 * The row of saved-place shortcuts under the empty search box.
 *
 * Four slots, each empty or pointing at one saved place with an icon of the
 * user's choosing. A slot holds the place's id, never a copy of it, so a
 * renamed or moved place stays right. Nothing is preset: which places deserve a
 * shortcut is personal, and a "Work" button nobody asked for is clutter.
 */

import { isLucideIconId, type LucideIconId } from './lucide-icons.js';
import { jsonSetting } from './persisted.js';
import { DEFAULT_PLACE_ICON } from './places.js';

/** One row on the narrowest phone, at a comfortable distance between targets. */
export const SEARCH_SHORTCUT_SLOTS = 4;

export interface SearchShortcut {
  placeId: string;
  icon: LucideIconId;
}

/** Always {@link SEARCH_SHORTCUT_SLOTS} long; null is an empty slot. */
export type SearchShortcutSlots = readonly (SearchShortcut | null)[];

function parseSlot(value: unknown): SearchShortcut | null {
  if (!value || typeof value !== 'object') return null;
  const { placeId, icon } = value as Partial<SearchShortcut>;
  if (typeof placeId !== 'string' || !placeId) return null;
  // A newer release may know more icons; the shortcut itself still works.
  return { placeId, icon: isLucideIconId(icon) ? icon : 'star' };
}

/** Synced: the place ids it points at are the same on every device of the account. */
export const SEARCH_SHORTCUTS_SETTING = jsonSetting<SearchShortcutSlots>({
  key: 'search.shortcuts',
  scope: 'synced',
  defaultValue: Array.from({ length: SEARCH_SHORTCUT_SLOTS }, () => null),
  parse: (value) =>
    Array.isArray(value)
      ? Array.from({ length: SEARCH_SHORTCUT_SLOTS }, (_, i) => parseSlot(value[i]))
      : undefined,
});

/** Whole words, Norwegian and English, that say what a saved place is. */
const ICON_WORDS: readonly [LucideIconId, RegExp][] = [
  ['house', /^(home|hjem|hjemme)$/],
  ['briefcase', /^(work|office|jobb|jobben|arbeid|kontor|kontoret)$/],
  ['church', /^(church|chapel|kapell|\p{L}*(kirke|kirken|kirka))$/u],
  ['school', /^(school|university|barnehage|barnehagen|universitet|\p{L}*(skole|skolen))$/u],
  ['tree-pine', /^(cabin|\p{L}*(hytte|hytta))$/u],
  ['waves-horizontal', /^(beach|badeplass|badeplassen|\p{L}*(strand|stranda|stranden))$/u],
  ['dumbbell', /^(gym|treningssenter)$/],
];

/** What the user already said with the place's own pin. */
const PIN_ICONS: Readonly<Record<string, LucideIconId>> = {
  '🏠': 'house',
  '🏢': 'briefcase',
  '⛪': 'church',
  '❤️': 'heart',
  '🏫': 'school',
  '🛖': 'tree-pine',
  '🏔️': 'mountain',
  '⛺': 'tent',
  '🏖️': 'umbrella',
  '🏊': 'waves-ladder',
  '🌊': 'waves-horizontal',
  '🛒': 'shopping-cart',
  '🍽️': 'utensils',
  '☕': 'coffee',
  '🏥': 'hospital',
  '✈️': 'plane',
  '🚉': 'train-front',
  '🚌': 'bus',
  '🅿️': 'square-letter-p',
  '⚓': 'anchor',
  '🚤': 'ship',
  '🛶': 'kayak',
  '🎣': 'fishing-rod',
  '🐟': 'fish',
  '🌲': 'tree-pine',
};

/** A starting icon for a newly chosen place, from its name or pin; the user can change it. */
export function suggestSearchShortcutIcon(place: { name: string; icon: string }): LucideIconId {
  const words = place.name.toLocaleLowerCase().match(/\p{L}+/gu) ?? [];
  return (
    ICON_WORDS.find(([, pattern]) => words.some((word) => pattern.test(word)))?.[0] ??
    (isLucideIconId(place.icon) && place.icon !== DEFAULT_PLACE_ICON ? place.icon : undefined) ??
    PIN_ICONS[place.icon] ??
    'star'
  );
}

/** `slots` with one slot replaced. */
export function setSearchShortcut(
  slots: SearchShortcutSlots,
  index: number,
  shortcut: SearchShortcut | null,
): SearchShortcutSlots {
  return slots.map((slot, i) => (i === index ? shortcut : slot));
}

/** Take a slot out and put it back at `to`; the ones between shift over, as in any dragged list. */
export function moveSearchShortcut(
  slots: SearchShortcutSlots,
  from: number,
  to: number,
): SearchShortcutSlots {
  if (from === to || !(from in slots) || !(to in slots)) return slots;
  const next = [...slots];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}
