import type { SearchablePlace, SearchResult } from '@atlas/core';
import type { TrackRecord } from '@atlas/storage';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useSearch, type SearchFn, type SearchHits } from './useSearch.js';

const HOME: SearchablePlace = { name: 'Home', lat: 59.92, lng: 10.75 };
const hit = (name: string, lat = 59.91): SearchResult => ({
  name,
  label: 'Norway',
  position: { lat, lng: 10.75 },
});
const answer = (results: SearchResult[], offline = false): SearchHits => ({ results, offline });
const track = (id: string, name: string, tags: string[] = []): TrackRecord => ({
  id,
  name,
  tags,
  notes: '',
  stats: {},
  collectionId: null,
  area: null,
  contentVersion: 1,
  visible: false,
  createdAt: 0,
  updatedAt: 0,
});

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => vi.useRealTimers());

async function debounce(ms = 300): Promise<void> {
  await act(async () => vi.advanceTimersByTimeAsync(ms));
}

describe('useSearch', () => {
  it('offers saved tracks and folders before the remote search, and keeps them offline', async () => {
    const search = vi.fn<SearchFn>().mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() =>
      useSearch({
        search,
        places: [],
        tracks: [track('track-1', 'Autumn ridge')],
        folders: [{ id: 'folder-1', name: 'Autumn hikes' }],
      }),
    );

    act(() => result.current.setQuery('Autumn'));
    expect(result.current.results.map((row) => row.label)).toEqual(['Saved track', 'Saved folder']);
    await debounce();
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.results).toHaveLength(2);
    expect(result.current.statusText).toBe('Saved results · online search unavailable');
  });

  it('intersects the kind and sport filters before limiting hits and searches only saved data', async () => {
    const search = vi.fn<SearchFn>().mockResolvedValue(answer([hit('Ridge café')]));
    const tracks = [
      ...Array.from({ length: 5 }, (_, i) => track(`track-${i}`, `Ridge track ${i}`)),
      track('running-course', 'Ridge run course', ['garmin-course:7', 'running']),
      track('bike-course', 'Ridge bike course', ['garmin-course:8', 'cycling']),
      track('activity', 'Ridge run recording', ['garmin:9', 'running']),
      track('area', 'Ridge permit', ['iNatur permit']),
    ];
    const { result } = renderHook(() =>
      useSearch({
        search,
        places: [HOME],
        tracks,
        folders: [{ id: 'folder', name: 'Ridge trips' }],
      }),
    );
    act(() => result.current.setQuery('Ridge'));
    act(() => result.current.setKind('course'));
    act(() => result.current.setSport('Running'));
    await debounce();
    expect(search).not.toHaveBeenCalled();
    expect(result.current.results.map((row) => row.name)).toEqual(['Ridge run course']);
    expect(result.current.results[0]?.label).toBe('Garmin course · Running');
    expect(result.current.followableTrack(result.current.results[0]!)?.id).toBe('running-course');

    act(() => result.current.setKind('activity'));
    expect(result.current.sport).toBe('Running');
    expect(result.current.results.map((row) => row.name)).toEqual(['Ridge run recording']);
    act(() => result.current.setKind('folder'));
    expect(result.current.sport).toBeNull();
    expect(result.current.results.map((row) => row.name)).toEqual(['Ridge trips']);
    act(() => result.current.setKind('area'));
    expect(result.current.followableTrack(result.current.results[0]!)).toBeUndefined();
  });

  it('shows saved matches immediately while the remote answer is loading', async () => {
    const search = vi.fn<SearchFn>().mockResolvedValue(answer([hit('Homely cafe')]));
    const { result } = renderHook(() => useSearch({ search, places: [HOME] }));

    act(() => result.current.setQuery('Home'));

    expect(result.current.results.map((row) => row.name)).toEqual(['Home']);
    expect(result.current.status).toBe('loading');
    expect(search).not.toHaveBeenCalled();

    await debounce();
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.results.map((row) => row.name)).toEqual(['Home', 'Homely cafe']);
  });

  it('clears the previous query before asking for the next one', async () => {
    const search = vi.fn<SearchFn>().mockResolvedValue(answer([hit('Oslo')]));
    const { result } = renderHook(() => useSearch({ search, places: [] }));

    act(() => result.current.setQuery('Oslo'));
    await debounce();
    await waitFor(() => expect(result.current.results[0]?.name).toBe('Oslo'));

    act(() => result.current.setQuery('Bergen'));
    expect(result.current.results).toEqual([]);
    expect(result.current.statusText).toBe('Searching…');
  });

  it('distinguishes empty, offline and failed searches', async () => {
    const search = vi.fn<SearchFn>().mockResolvedValueOnce(answer([]));
    const { result } = renderHook(() => useSearch({ search, places: [] }));

    act(() => result.current.setQuery('Nowhere'));
    await debounce();
    await waitFor(() => expect(result.current.status).toBe('empty'));
    expect(result.current.statusText).toBe('No matches found.');

    search.mockResolvedValueOnce(answer([], true));
    act(() => result.current.setQuery('Offline'));
    await debounce();
    await waitFor(() => expect(result.current.status).toBe('offline'));
    expect(result.current.statusText).toBe('No matches in downloaded regions.');

    search.mockRejectedValueOnce(new Error('unavailable'));
    act(() => result.current.setQuery('Failure'));
    await debounce();
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.statusText).toBe('Search is unavailable.');
  });

  it('keeps local matches and labels them honestly when online search fails', async () => {
    const search = vi.fn<SearchFn>().mockRejectedValue(new Error('unavailable'));
    const { result } = renderHook(() => useSearch({ search, places: [HOME] }));

    act(() => result.current.setQuery('Home'));
    await debounce();

    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.results.map((row) => row.name)).toEqual(['Home']);
    expect(result.current.statusText).toBe('Saved results · online search unavailable');
  });

  it('ignores an old response even when its provider ignores AbortSignal', async () => {
    let resolveOslo!: (hits: SearchHits) => void;
    let resolveBergen!: (hits: SearchHits) => void;
    const search = vi.fn<SearchFn>(({ text }) => {
      return new Promise((resolve) => {
        if (text === 'Oslo') resolveOslo = resolve;
        else resolveBergen = resolve;
      });
    });
    const { result } = renderHook(() => useSearch({ search, places: [] }));

    act(() => result.current.setQuery('Oslo'));
    await debounce();
    act(() => result.current.setQuery('Bergen'));
    await debounce();

    await act(async () => resolveBergen(answer([hit('Bergen', 60.39)])));
    await waitFor(() => expect(result.current.results[0]?.name).toBe('Bergen'));
    await act(async () => resolveOslo(answer([hit('Oslo')])));
    expect(result.current.results[0]?.name).toBe('Bergen');
  });

  it('answers coordinate queries locally without calling the index', () => {
    const search = vi.fn<SearchFn>().mockResolvedValue(answer([]));
    const { result } = renderHook(() => useSearch({ search, places: [] }));

    act(() => result.current.setQuery('59.91, 10.75'));

    expect(result.current.results[0]?.label).toBe('Coordinates');
    expect(result.current.status).toBe('ready');
    expect(search).not.toHaveBeenCalled();
  });
});
