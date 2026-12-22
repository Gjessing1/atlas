// @vitest-environment jsdom
import type { PlaceRecord } from '@atlas/storage';
import { act, renderHook, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { quickAccessTags } from './libraryViews.js';
import { searchShortcutChoices, useSearchShortcuts } from './useSearchShortcuts.js';

const place = (id: string, name: string) =>
  ({
    id,
    name,
    address: '',
    category: '',
    notes: '',
    icon: '📍',
    tags: [],
  }) as unknown as PlaceRecord;
const home = place('h', 'Hjem');
const work = place('w', 'Jobb');

function store() {
  const saved = new Map<string, string>();
  return {
    status: 'ready',
    getSetting: async (key: string) => saved.get(key) ?? null,
    setSetting: async (key: string, value: string) => {
      saved.set(key, value);
      return true;
    },
  };
}

it('fills, re-points, reorders, restores and removes a shortcut', async () => {
  const settings = store();
  const places = [home, work];
  const first = renderHook(() => useSearchShortcuts(settings, places));
  await waitFor(() => expect(first.result.current.loaded).toBe(true));
  expect(first.result.current.slots).toEqual([null, null, null, null]);

  act(() => first.result.current.setPlace(0, home));
  expect(first.result.current.slots[0]).toMatchObject({ name: 'Hjem', icon: 'house' });
  // A suggested icon follows the place, a chosen one stays.
  act(() => first.result.current.setPlace(0, work));
  expect(first.result.current.slots[0]?.icon).toBe('briefcase');
  act(() => first.result.current.setIcon(0, 'heart'));
  act(() => first.result.current.setPlace(0, home));
  expect(first.result.current.slots[0]).toMatchObject({ name: 'Hjem', icon: 'heart' });
  act(() => first.result.current.move(0, 1));
  first.unmount();

  const again = renderHook(() => useSearchShortcuts(settings, places));
  await waitFor(() => expect(again.result.current.slots[1]?.place).toBe(home));
  expect(again.result.current.slots[0]).toBeNull();
  act(() => again.result.current.remove(1));
  expect(again.result.current.slots).toEqual([null, null, null, null]);
  again.unmount();
});

it('shows a slot as empty until its place is there', async () => {
  const settings = store();
  await settings.setSetting('search.shortcuts', JSON.stringify([{ placeId: 'h', icon: 'house' }]));
  const { result, rerender } = renderHook(({ places }) => useSearchShortcuts(settings, places), {
    initialProps: { places: [work] },
  });
  await waitFor(() => expect(result.current.loaded).toBe(true));
  expect(result.current.slots[0]).toBeNull();
  rerender({ places: [work, home] });
  expect(result.current.slots[0]?.name).toBe('Hjem');
});

it('offers pinned places first, then by name, and filters on name or address', () => {
  const cabin = { ...place('c', 'Hytta'), address: 'Norefjell' };
  const pinned = { ...work, tags: quickAccessTags(work) };
  const names = (filter: string) =>
    searchShortcutChoices([cabin, home, pinned], filter).map(({ name }) => name);
  expect(names('')).toEqual(['Jobb', 'Hjem', 'Hytta']);
  expect(names(' noreF')).toEqual(['Hytta']);
});
