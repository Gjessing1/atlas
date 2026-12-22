import {
  FOLLOW_TRACK_LABEL,
  libraryPlaceName,
  SAVED_SEARCH_KINDS,
  useRecentSearches,
  useSearch,
  type SavedSearchKind,
  type SearchFn,
} from '@atlas/app-hooks';
import {
  isCollectionSearchResult,
  type LatLng,
  type MainSearchResult,
  type SearchableFolder,
  type SearchablePlace,
  type SearchResult,
} from '@atlas/core';
import type { PlaceRecord, TrackRecord } from '@atlas/storage';
import { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { PlayIcon } from './icons.js';

interface SearchBoxProps {
  /** Called when the user picks a result. */
  onSelect: (result: MainSearchResult) => void;
  onFollowTrack: (track: TrackRecord) => void;
  /** Current map center, used to bias results towards the viewport. */
  getBias: () => LatLng | null;
  /** The user's saved places, matched locally and offered above geocoder hits. */
  places: SearchablePlace[];
  tracks: TrackRecord[];
  folders: SearchableFolder[];
  /**
   * The places pinned to Quick access, offered whenever the box is empty. They
   * were only reachable by opening Collections first, so a shortcut was a
   * detour for anyone who starts from the search box.
   */
  quickAccess: readonly PlaceRecord[];
  /** Show a Quick access place, as its tile in Collections does. */
  onPickPlace: (place: PlaceRecord) => void;
}

/** A row the empty-box dropdown can land on: a Quick access place or a recent pick. */
type ResultEntry =
  { kind: 'quick'; place: PlaceRecord } | { kind: 'result'; result: MainSearchResult };
type Entry = ResultEntry | { kind: 'follow'; track: TrackRecord };

/**
 * Recents are kept in `localStorage`, not in the OPFS database: they are a
 * convenience, and the database is single-tab (a second window has none), so
 * losing them there would be a worse trade than the one the platform seam
 * exists to allow. Android's half of the seam is a `local.` setting.
 */
const RECENT_KEY = 'atlas.search.recent';

export function SearchBox({
  onSelect,
  onFollowTrack,
  getBias,
  places,
  tracks,
  folders,
  quickAccess,
  onPickPlace,
}: SearchBoxProps) {
  const fetchSearch = useCallback<SearchFn>(
    async ({ text, signal }) => {
      const params = new URLSearchParams({ q: text });
      const bias = getBias();
      if (bias) {
        params.set('lat', String(bias.lat));
        params.set('lon', String(bias.lng));
      }
      const response = await fetch(`/api/search?${params}`, { signal });
      if (!response.ok) throw new Error(`search: HTTP ${response.status}`);
      return {
        results: ((await response.json()) as { results: SearchResult[] }).results,
        offline: false,
      };
    },
    [getBias],
  );
  const search = useSearch({ search: fetchSearch, places, tracks, folders });
  const {
    recent,
    remember,
    clear: clearRecentList,
  } = useRecentSearches(
    useMemo(
      () => ({
        load: () => localStorage.getItem(RECENT_KEY),
        save: (raw: string) => localStorage.setItem(RECENT_KEY, raw),
      }),
      [],
    ),
  );
  const [open, setOpen] = useState(false);
  const [highlighted, setHighlighted] = useState(0);

  // An empty (or too-short) query shows the recent picks instead of results.
  const showingRecent = search.query.trim().length < 2;
  const showFilters = !showingRecent || search.kind !== null || search.sport !== null;
  const quick: ResultEntry[] = showingRecent
    ? quickAccess.map((place) => ({ kind: 'quick', place }))
    : [];
  const results = (showingRecent ? recent : search.results).map((result) => {
    const entry: ResultEntry = { kind: 'result', result };
    const track = search.followableTrack(result);
    const follow: Entry | null = track ? { kind: 'follow', track } : null;
    return { entry, follow };
  });
  const shown = [
    ...quick,
    ...results.flatMap(({ entry, follow }) => (follow ? [entry, follow] : [entry])),
  ];
  const activeIndex = Math.min(highlighted, shown.length - 1);
  const listId = useId();
  const optionId = (index: number) => `${listId}-${index}`;
  const expanded = open && (shown.length > 0 || showFilters);
  const activeId = expanded && activeIndex >= 0 ? optionId(activeIndex) : undefined;
  // Focus stays in the field while the arrows move the highlight, so the
  // browser does not scroll a long list along with it.
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  const pick = (entry: Entry) => {
    setOpen(false);
    search.setKind(null);
    search.setSport(null);
    if (entry.kind === 'follow') {
      search.settle(entry.track.name);
      onFollowTrack(entry.track);
      return;
    }
    if (entry.kind === 'quick') {
      search.settle(libraryPlaceName(entry.place));
      onPickPlace(entry.place);
      return;
    }
    const { result } = entry;
    if (!isCollectionSearchResult(result)) remember(result);
    search.settle(result.name);
    onSelect(result);
  };

  // Recents are a convenience, not a record — the user can wipe them, and
  // nothing else in the app depends on them being there.
  const clearRecent = () => {
    clearRecentList();
    setOpen(false);
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (!open || shown.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlighted((i) => Math.min(i + 1, shown.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlighted((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      pick(shown[activeIndex]!);
    }
  };

  const renderEntry = (
    entry: ResultEntry,
    i: number,
    follow?: Extract<Entry, { kind: 'follow' }> | null,
  ) => {
    const quickPlace = entry.kind === 'quick' ? entry.place : null;
    let key: string;
    let name: string;
    let label: string;
    if (entry.kind === 'quick') {
      key = `quick/${entry.place.id}`;
      name = libraryPlaceName(entry.place);
      label = entry.place.address || 'Saved place';
    } else {
      const { result } = entry;
      key = isCollectionSearchResult(result)
        ? `${result.collectionTarget.kind}/${result.collectionTarget.id}`
        : `${result.position.lat}/${result.position.lng}/${result.name}`;
      name = result.name;
      label = result.label;
    }
    return (
      <li
        key={key}
        className={`searchbox-result-row${quickPlace ? ' searchbox-quick' : ''}`}
        role="presentation"
      >
        <button
          type="button"
          role="option"
          id={optionId(i)}
          tabIndex={-1}
          aria-selected={i === activeIndex}
          className={`searchbox-result${i === activeIndex ? ' highlighted' : ''}`}
          onMouseEnter={() => setHighlighted(i)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => pick(entry)}
        >
          {quickPlace && (
            <span
              className="searchbox-quick-icon"
              style={{ background: quickPlace.color }}
              aria-hidden="true"
            >
              {quickPlace.icon}
            </span>
          )}
          <span className="result-text">
            <span className="result-name">{name}</span>
            {label && <span className="result-label">{label}</span>}
          </span>
        </button>
        {follow && (
          <button
            type="button"
            role="option"
            id={optionId(i + 1)}
            aria-label={`${FOLLOW_TRACK_LABEL} · ${name}`}
            aria-selected={i + 1 === activeIndex}
            className={`searchbox-follow${i + 1 === activeIndex ? ' highlighted' : ''}`}
            title={FOLLOW_TRACK_LABEL}
            onMouseEnter={() => setHighlighted(i + 1)}
            onFocus={() => setHighlighted(i + 1)}
            onClick={() => pick(follow)}
          >
            <PlayIcon size={19} />
          </button>
        )}
      </li>
    );
  };

  return (
    <div
      className="searchbox"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <input
        type="search"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        placeholder="Search places, tracks, folders or coordinates…"
        value={search.query}
        onChange={(e) => {
          search.setQuery(e.target.value);
          setHighlighted(0);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => (shown.length > 0 || showFilters) && setOpen(true)}
        aria-label="Search places"
      />
      {expanded && (
        <div className="searchbox-dropdown">
          {showFilters && (
            <div className="searchbox-filters" aria-label="Saved results filters" role="group">
              <select
                aria-label="Saved item kind"
                value={search.kind ?? ''}
                onChange={(event) => {
                  search.setKind((event.currentTarget.value || null) as SavedSearchKind | null);
                  setHighlighted(0);
                }}
              >
                <option value="">All kinds</option>
                {SAVED_SEARCH_KINDS.map(({ key, label }) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              {search.sports.length > 0 && (
                <select
                  aria-label="Saved item sport"
                  value={search.sport ?? ''}
                  onChange={(event) => {
                    search.setSport(event.currentTarget.value || null);
                    setHighlighted(0);
                  }}
                >
                  <option value="">All sports</option>
                  {search.sports.map((sport) => (
                    <option key={sport}>{sport}</option>
                  ))}
                </select>
              )}
            </div>
          )}
          <ul className="searchbox-results" role="listbox" id={listId} aria-label="Search results">
            {quick.length > 0 && (
              <li className="searchbox-tag" role="presentation">
                <span>Quick access</span>
              </li>
            )}
            {quick.map((entry, i) => renderEntry(entry, i))}
            {showingRecent && recent.length > 0 && (
              <li className="searchbox-tag" role="presentation">
                <span>Recent</span>
              </li>
            )}
            {!showingRecent && search.statusText && (
              <li className="searchbox-tag searchbox-status" role="presentation">
                {search.statusText}
              </li>
            )}
            {results.map(({ entry, follow }) => renderEntry(entry, shown.indexOf(entry), follow))}
          </ul>
          {/* Beside the list, not in it: a listbox may hold only its options. */}
          {showingRecent && recent.length > 0 && (
            <div className="searchbox-tag searchbox-clear">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()} // keep input focus
                onClick={clearRecent}
              >
                Clear recent
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
