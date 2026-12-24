import {
  FOLLOW_TRACK_LABEL,
  libraryPlaceName,
  SAVED_SEARCH_KINDS,
  useRecentSearches,
  useSearch,
  useSearchShortcuts,
  type SavedSearchKind,
  type SearchFn,
  type SettingsAccess,
} from '@atlas/app-hooks';
import {
  isCollectionSearchResult,
  RECENT_SEARCHES_SHOWN,
  recentSearchesBesides,
  type LatLng,
  type MainSearchResult,
  type SearchableFolder,
  type SearchResult,
  tr,
} from '@atlas/core';
import { PlaceIcon } from './PlaceIcon.js';
import type { PlaceRecord, TrackRecord } from '@atlas/storage';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { PlayIcon } from './icons.js';
import { SearchShortcutEditor } from './SearchShortcutEditor.js';
import { SearchShortcutRow } from './SearchShortcutRow.js';

interface SearchBoxProps {
  /** Called when the user picks a result. */
  onSelect: (result: MainSearchResult) => void;
  onFollowTrack: (track: TrackRecord) => void;
  /** Current map center, used to bias results towards the viewport. */
  getBias: () => LatLng | null;
  /** The user's saved places, matched locally and offered above geocoder hits. */
  places: PlaceRecord[];
  tracks: TrackRecord[];
  folders: SearchableFolder[];
  /**
   * The places pinned to Quick access, offered whenever the box is empty. They
   * were only reachable by opening Collections first, so a shortcut was a
   * detour for anyone who starts from the search box.
   */
  quickAccess: readonly PlaceRecord[];
  /** Show a Quick access or shortcut place, as its tile in Collections does. */
  onPickPlace: (place: PlaceRecord) => void;
  /** Where the four shortcuts are kept; they sync with the account. */
  settings: SettingsAccess;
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
  settings,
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
  const shortcuts = useSearchShortcuts(settings, places);
  const [editingSlot, setEditingSlot] = useState<number | null>(null);
  const [open, setOpen] = useState(false);
  const [allRecent, setAllRecent] = useState(false);
  const [highlighted, setHighlighted] = useState(0);

  // An empty (or too-short) query shows the recent picks instead of results.
  const showingRecent = search.query.trim().length < 2;
  const showFilters = !showingRecent || search.kind !== null || search.sport !== null;
  // Without storage there is nothing to open and nowhere to keep a choice.
  const showShortcuts = showingRecent && settings.status !== 'error';
  // A place with a button of its own is not listed again below it.
  const shortcutPlaces = shortcuts.slots.flatMap((slot) => (slot ? [slot.place] : []));
  const quick: ResultEntry[] = showingRecent
    ? quickAccess
        .filter(({ id }) => !shortcutPlaces.some((place) => place.id === id))
        .map((place) => ({ kind: 'quick', place }))
    : [];
  const freshRecent = recentSearchesBesides(recent, shortcutPlaces);
  const shownRecent = allRecent ? freshRecent : freshRecent.slice(0, RECENT_SEARCHES_SHOWN);
  const results = (showingRecent ? shownRecent : search.results).map((result) => {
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
  const inputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const optionId = (index: number) => `${listId}-${index}`;
  const expanded = open && (shown.length > 0 || showFilters || showShortcuts);
  const activeId = expanded && activeIndex >= 0 ? optionId(activeIndex) : undefined;
  // Focus stays in the field while the arrows move the highlight, so the
  // browser does not scroll a long list along with it.
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [activeId]);

  // Every opening starts from the short list again.
  useEffect(() => {
    if (!open) setAllRecent(false);
  }, [open]);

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
      label = entry.place.address || tr('Saved place');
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
              <PlaceIcon icon={quickPlace.icon} size={15} />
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
        // The editor is a dialog elsewhere in the page, opened from this box:
        // moving into it must not close what it returns to.
        if (editingSlot === null && !event.currentTarget.contains(event.relatedTarget))
          setOpen(false);
      }}
    >
      <input
        ref={inputRef}
        type="search"
        role="combobox"
        aria-expanded={expanded}
        aria-controls={expanded ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        placeholder={tr('Search places, tracks, folders or coordinates…')}
        value={search.query}
        onChange={(e) => {
          search.setQuery(e.target.value);
          setHighlighted(0);
          setOpen(true);
        }}
        onKeyDown={onKeyDown}
        onFocus={() => (shown.length > 0 || showFilters || showShortcuts) && setOpen(true)}
        aria-label={tr('Search places')}
      />
      {expanded && (
        <div className="searchbox-dropdown">
          {showShortcuts && (
            <SearchShortcutRow
              shortcuts={shortcuts}
              onOpen={(place) => {
                setOpen(false);
                // The box stays empty, so the shortcuts are there the next time too.
                search.settle('');
                onPickPlace(place);
              }}
              onEditSlot={setEditingSlot}
              onEscape={() => {
                inputRef.current?.focus();
                setOpen(false);
              }}
            />
          )}
          {showFilters && (
            <div
              className="searchbox-filters"
              aria-label={tr('Saved results filters')}
              role="group"
            >
              <select
                aria-label={tr('Saved item kind')}
                value={search.kind ?? ''}
                onChange={(event) => {
                  search.setKind((event.currentTarget.value || null) as SavedSearchKind | null);
                  setHighlighted(0);
                }}
              >
                <option value="">{tr('All kinds')}</option>
                {SAVED_SEARCH_KINDS.map(({ key, label }) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
              {search.sports.length > 0 && (
                <select
                  aria-label={tr('Saved item sport')}
                  value={search.sport ?? ''}
                  onChange={(event) => {
                    search.setSport(event.currentTarget.value || null);
                    setHighlighted(0);
                  }}
                >
                  <option value="">{tr('All sports')}</option>
                  {search.sports.map((sport) => (
                    <option key={sport}>{sport}</option>
                  ))}
                </select>
              )}
            </div>
          )}
          <ul
            className="searchbox-results"
            role="listbox"
            id={listId}
            aria-label={tr('Search results')}
          >
            {quick.length > 0 && (
              <li className="searchbox-tag" role="presentation">
                <span>{tr('Quick access')}</span>
              </li>
            )}
            {quick.map((entry, i) => renderEntry(entry, i))}
            {showingRecent && freshRecent.length > 0 && (
              <li className="searchbox-tag" role="presentation">
                <span>{tr('Recent')}</span>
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
          {showingRecent && freshRecent.length > 0 && (
            <div className="searchbox-tag searchbox-clear">
              {shownRecent.length < freshRecent.length && (
                <button
                  type="button"
                  className="searchbox-more"
                  onMouseDown={(e) => e.preventDefault()} // keep input focus
                  onClick={() => {
                    // This button goes with the click; from the keyboard, focus must not go with it.
                    inputRef.current?.focus();
                    setAllRecent(true);
                  }}
                >
                  {tr('Show more')}
                </button>
              )}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()} // keep input focus
                onClick={clearRecent}
              >
                {tr('Clear recent')}
              </button>
            </div>
          )}
        </div>
      )}
      {editingSlot !== null && (
        <SearchShortcutEditor
          shortcuts={shortcuts}
          index={editingSlot}
          places={places}
          onClose={() => setEditingSlot(null)}
        />
      )}
    </div>
  );
}
