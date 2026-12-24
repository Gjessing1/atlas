/**
 * Local-first text search, shared by the main search box and stop pickers.
 *
 * The platform supplies two seams: a synchronous local matcher (saved places,
 * coordinates) and an asynchronous index search (web proxy, or Android's
 * online-with-pack-fallback search). This hook owns the state transition so a
 * new query can never leave the previous query's rows or status on screen.
 */

import {
  coordinateSearchResult,
  isCollectionSearchResult,
  parseCoordinateQuery,
  savedCollectionResults,
  savedPlaceResults,
  type MainSearchResult,
  type SearchableFolder,
  type SearchablePlace,
  type SearchResult,
  tr,
} from '@atlas/core';
import type { TrackRecord } from '@atlas/storage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { isAreaTrack, librarySports, libraryTrackKind, libraryTrackSport } from './libraryViews.js';
import { canFollowTrack } from './libraryActions.js';

export type SearchStatus = 'idle' | 'loading' | 'ready' | 'empty' | 'offline' | 'error';

export interface SearchHits<T = SearchResult> {
  results: T[];
  /** True when the answer came from downloaded data rather than the server. */
  offline: boolean;
}

export interface SearchQuery {
  text: string;
  signal: AbortSignal;
}

/** Search the platform index — web proxy / Android packs-with-fallback. */
export type SearchFn = (query: SearchQuery) => Promise<SearchHits>;

export const SEARCH_LOADING = tr('Searching…');
export const SEARCH_EMPTY = tr('No matches found.');
export const SEARCH_OFFLINE = tr('Offline results');
export const SEARCH_OFFLINE_EMPTY = tr('No matches in downloaded regions.');
export const SEARCH_ERROR = tr('Search is unavailable.');
export const SEARCH_LOCAL_ERROR = tr('Saved results · online search unavailable');

export function searchStatusText(status: SearchStatus, resultCount: number): string | null {
  switch (status) {
    case 'loading':
      return SEARCH_LOADING;
    case 'empty':
      return SEARCH_EMPTY;
    case 'offline':
      return resultCount > 0 ? SEARCH_OFFLINE : SEARCH_OFFLINE_EMPTY;
    case 'error':
      return resultCount > 0 ? SEARCH_LOCAL_ERROR : SEARCH_ERROR;
    default:
      return null;
  }
}

interface LocalHits<T> {
  results: T[];
  /** The local answer is definitive (for example, a coordinate query). */
  complete?: boolean;
}

interface LocalFirstSearchOptions<T> {
  initialQuery?: string;
  debounceMs?: number;
  minLength?: number;
  /** Re-run the same text when a meaningful search option changes. */
  requestKey?: unknown;
  local: (text: string) => LocalHits<T>;
  remote: (query: SearchQuery) => Promise<SearchHits<T>>;
  merge: (local: T[], remote: T[]) => T[];
}

interface LocalFirstSearch<T> {
  query: string;
  setQuery: (text: string) => void;
  results: T[];
  status: SearchStatus;
  loading: boolean;
  offline: boolean;
  error: boolean;
  showEmpty: boolean;
  statusText: string | null;
  /** Keep picked text in the input without searching for it again. */
  settle: (text: string) => void;
  reset: () => void;
}

/** Read a changing platform seam without restarting every active debounce. */
function useLatest<T>(value: T): { current: T } {
  const ref = useRef(value);
  ref.current = value;
  return ref;
}

/**
 * Generic engine used by ordinary SearchResult rows and route StopHit rows.
 * It intentionally ignores a late answer even when its provider did not
 * honour AbortSignal: the aborted generation can never overwrite a new query.
 */
export function useLocalFirstSearch<T>({
  initialQuery = '',
  debounceMs = 250,
  minLength = 2,
  requestKey,
  local,
  remote,
  merge,
}: LocalFirstSearchOptions<T>): LocalFirstSearch<T> {
  const [query, setQueryState] = useState(initialQuery);
  const [results, setResults] = useState<T[]>([]);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const settledRef = useRef<string | null>(null);
  const localRef = useLatest(local);
  const remoteRef = useLatest(remote);
  const mergeRef = useLatest(merge);

  useEffect(() => {
    const text = query.trim();
    if (settledRef.current === text) {
      settledRef.current = null;
      return;
    }
    settledRef.current = null;
    if (text.length < minLength) {
      setResults([]);
      setStatus('idle');
      return;
    }

    const localHits = localRef.current(text);
    setResults(localHits.results);
    if (localHits.complete) {
      setStatus(localHits.results.length > 0 ? 'ready' : 'empty');
      return;
    }
    setStatus('loading');

    const controller = new AbortController();
    const timer = setTimeout(() => {
      void remoteRef
        .current({ text, signal: controller.signal })
        .then((found) => {
          if (controller.signal.aborted) return;
          const merged = mergeRef.current(localHits.results, found.results);
          setResults(merged);
          setStatus(found.offline ? 'offline' : merged.length > 0 ? 'ready' : 'empty');
        })
        .catch(() => {
          if (controller.signal.aborted) return;
          setResults(localHits.results);
          setStatus('error');
        });
    }, debounceMs);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [query, debounceMs, minLength, requestKey, localRef, remoteRef, mergeRef]);

  const setQuery = useCallback((text: string) => {
    settledRef.current = null;
    setQueryState(text);
  }, []);
  const settle = useCallback((text: string) => {
    const trimmed = text.trim();
    settledRef.current = trimmed;
    setQueryState(text);
    setResults([]);
    setStatus('idle');
  }, []);
  const reset = useCallback(() => settle(''), [settle]);

  return {
    query,
    setQuery,
    results,
    status,
    loading: status === 'loading',
    offline: status === 'offline',
    error: status === 'error',
    showEmpty: status === 'empty' || (status === 'offline' && results.length === 0),
    statusText: searchStatusText(status, results.length),
    settle,
    reset,
  };
}

const resultKey = (result: SearchResult): string =>
  `${result.name.toLocaleLowerCase()}|${result.position.lat}|${result.position.lng}`;

/** Saved/coordinate hits remain first; exact remote duplicates are discarded. */
export function mergeSearchResults(local: SearchResult[], remote: SearchResult[]): SearchResult[] {
  const seen = new Set(local.map(resultKey));
  return [
    ...local,
    ...remote.filter((result) => {
      const key = resultKey(result);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }),
  ];
}

export const SAVED_SEARCH_KINDS = [
  { key: 'place', label: tr('Saved places') },
  { key: 'track', label: tr('Routes & tracks') },
  { key: 'course', label: 'Garmin courses' },
  { key: 'activity', label: tr('Activities') },
  { key: 'folder', label: tr('Folders') },
  { key: 'area', label: tr('Saved areas') },
] as const;

export type SavedSearchKind = (typeof SAVED_SEARCH_KINDS)[number]['key'];
type SearchTrackKind = Exclude<SavedSearchKind, 'place' | 'folder'>;

const TRACK_SEARCH_LABELS: Record<SearchTrackKind, string> = {
  track: tr('Saved track'),
  course: tr('Garmin course'),
  activity: tr('Saved activity'),
  area: tr('Saved area'),
};

function searchTrackKind(track: TrackRecord): SearchTrackKind {
  return isAreaTrack(track) ? 'area' : libraryTrackKind(track);
}

const EMPTY_TRACKS: TrackRecord[] = [];

export interface SearchState extends LocalFirstSearch<MainSearchResult> {
  kind: SavedSearchKind | null;
  sport: string | null;
  sports: string[];
  setKind: (kind: SavedSearchKind | null) => void;
  setSport: (sport: string | null) => void;
  followableTrack: (result: MainSearchResult) => TrackRecord | undefined;
}

/** Main place search: coordinates and saved data now precede every network call. */
export function useSearch({
  search,
  places,
  tracks = EMPTY_TRACKS,
  folders = [],
  debounceMs = 250,
}: {
  search: SearchFn;
  places: SearchablePlace[];
  tracks?: TrackRecord[];
  folders?: SearchableFolder[];
  debounceMs?: number;
}): SearchState {
  const placesRef = useLatest(places);
  const foldersRef = useLatest(folders);
  const [kind, setKindState] = useState<SavedSearchKind | null>(null);
  const [selectedSport, setSport] = useState<string | null>(null);
  const trackById = useMemo(() => new Map(tracks.map((track) => [track.id, track])), [tracks]);
  const followableTrack = (result: MainSearchResult) => {
    if (!isCollectionSearchResult(result) || result.collectionTarget.kind !== 'track') return;
    const track = trackById.get(result.collectionTarget.id);
    return track && canFollowTrack(track) ? track : undefined;
  };
  const kindTracks = useMemo(
    () => (kind === null ? tracks : tracks.filter((track) => searchTrackKind(track) === kind)),
    [tracks, kind],
  );
  const sports = useMemo(
    () => librarySports(kindTracks.filter((track) => !isAreaTrack(track))),
    [kindTracks],
  );
  const sport = selectedSport && sports.includes(selectedSport) ? selectedSport : null;
  const setKind = (next: SavedSearchKind | null) => {
    if (
      sport &&
      next !== null &&
      !tracks.some((track) => searchTrackKind(track) === next && libraryTrackSport(track) === sport)
    ) {
      setSport(null);
    }
    setKindState(next);
  };
  const savedOnly = kind !== null || sport !== null;
  const state = useLocalFirstSearch<MainSearchResult>({
    debounceMs,
    requestKey: `${kind ?? ''}/${sport ?? ''}`,
    local: (text) => {
      const coordinate = !savedOnly && parseCoordinateQuery(text);
      if (coordinate) return { results: [coordinateSearchResult(coordinate)], complete: true };
      const matches = sport
        ? kindTracks.filter((track) => !isAreaTrack(track) && libraryTrackSport(track) === sport)
        : kindTracks;
      const saved = savedCollectionResults(
        matches,
        !sport && (kind === null || kind === 'folder') ? foldersRef.current : [],
        text,
      ).map((hit) => {
        if (hit.collectionTarget.kind !== 'track') return hit;
        const track = trackById.get(hit.collectionTarget.id)!;
        const trackKind = searchTrackKind(track);
        const sportLabel = trackKind === 'area' ? null : libraryTrackSport(track);
        return {
          ...hit,
          label: [TRACK_SEARCH_LABELS[trackKind], sportLabel].filter(Boolean).join(' · '),
        };
      });
      return {
        results: [
          ...(!sport && (kind === null || kind === 'place')
            ? savedPlaceResults(placesRef.current, text)
            : []),
          ...saved,
        ],
        complete: savedOnly,
      };
    },
    remote: search,
    merge: (local, remote) => {
      const positional = local.filter((hit): hit is SearchResult => 'position' in hit);
      const merged = mergeSearchResults(
        positional,
        remote.filter((hit): hit is SearchResult => 'position' in hit),
      );
      return [...local, ...merged.slice(positional.length)];
    },
  });
  return { ...state, kind, sport, sports, setKind, setSport, followableTrack };
}
