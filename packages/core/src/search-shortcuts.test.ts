import { describe, expect, it } from 'vitest';
import { readSetting, writeSetting } from './persisted.js';
import {
  moveSearchShortcut,
  SEARCH_SHORTCUTS_SETTING,
  setSearchShortcut,
  suggestSearchShortcutIcon,
} from './search-shortcuts.js';

const EMPTY = SEARCH_SHORTCUTS_SETTING.defaultValue;
const home = { placeId: 'a', icon: 'house' } as const;

describe('search shortcuts', () => {
  it('starts with four empty slots and round-trips a filled one', () => {
    expect(EMPTY).toEqual([null, null, null, null]);
    const slots = setSearchShortcut(EMPTY, 2, home);
    expect(
      readSetting(SEARCH_SHORTCUTS_SETTING, writeSetting(SEARCH_SHORTCUTS_SETTING, slots)),
    ).toEqual([null, null, home, null]);
  });

  it('keeps every usable slot of a damaged or foreign row', () => {
    const raw = JSON.stringify([{ placeId: '' }, { placeId: 'b', icon: 'rocket' }, 7, home, home]);
    expect(readSetting(SEARCH_SHORTCUTS_SETTING, raw)).toEqual([
      null,
      { placeId: 'b', icon: 'star' },
      null,
      home,
    ]);
    expect(readSetting(SEARCH_SHORTCUTS_SETTING, '{}')).toEqual(EMPTY);
  });

  it('moves a slot to where it was dropped, shifting the ones between', () => {
    const work = { placeId: 'b', icon: 'briefcase' } as const;
    const slots = [home, work, null, null];
    expect(moveSearchShortcut(slots, 0, 2)).toEqual([work, null, home, null]);
    expect(moveSearchShortcut(slots, 1, 0)).toEqual([work, home, null, null]);
    expect(moveSearchShortcut(slots, 0, -1)).toBe(slots);
    expect(moveSearchShortcut(slots, 3, 4)).toBe(slots);
  });

  it('suggests an icon from whole words in the name, then from the pin', () => {
    const suggest = (name: string, icon = '📍') => suggestSearchShortcutIcon({ name, icon });
    expect(suggest('Hjem')).toBe('house');
    expect(suggest('Jobb, Drammen')).toBe('briefcase');
    expect(suggest('Bragernes kirke')).toBe('church');
    expect(suggest('Fjellhytta')).toBe('tree-pine');
    expect(suggest('Badeplassen')).toBe('waves-horizontal');
    expect(suggest('Hjemmels gate 4')).toBe('star');
    expect(suggest('Kirkegata 9')).toBe('star');
    expect(suggest('Kirkegata 9', '🏠')).toBe('house');
    expect(suggest('Kirkegata 9', 'fish')).toBe('fish');
    // The default pin says nothing about the place.
    expect(suggest('Kirkegata 9', 'map-pin')).toBe('star');
  });
});
