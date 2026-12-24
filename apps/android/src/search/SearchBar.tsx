import {
  FOLLOW_TRACK_LABEL,
  SAVED_SEARCH_KINDS,
  useRecentSearches,
  useSearch,
  useSearchShortcuts,
  type SearchFn,
  type SettingsAccess,
} from '@atlas/app-hooks';
import {
  RECENT_SEARCHES_SETTING,
  isCollectionSearchResult,
  RECENT_SEARCHES_SHOWN,
  recentSearchesBesides,
  type MainSearchResult,
  type SearchableFolder,
  tr,
} from '@atlas/core';
import type { PlaceRecord, TrackRecord } from '@atlas/storage';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Keyboard, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from '../ui/Pressable';

import type { LocalPack } from '../regions/packs';
import { BottomSheet } from '../ui/BottomSheet';
import { FilterMenu } from '../ui/FilterMenu';
import { NavArrowIcon } from '../ui/icons';
import { theme } from '../ui/theme';
import { geoSearch, type SearchBias } from './geoSearch';
import { SearchShortcutRow } from './SearchShortcutRow';

/**
 * Geocoding box: the server's Photon proxy (/api/search) when online, the
 * downloaded packs' FTS5 databases when it can't be reached. The expanded
 * bottom sheet only — App owns the round search button and the open state.
 * Android's adjustResize keeps the sheet above the keyboard while the common
 * snap model keeps the input and results in the thumb-reachable lower screen.
 * While the input is empty it offers the user's four saved-place shortcuts and
 * lists the recent picks (device-local setting).
 */
export function SearchBar({
  packs,
  places,
  tracks,
  folders,
  getBias,
  onPick,
  onPickPlace,
  onFollowTrack,
  onClose,
  initialQuery,
  bottomInset = 0,
  settings,
}: {
  packs: LocalPack[];
  /** The user's saved places, matched locally and offered above geocoder hits. */
  places: PlaceRecord[];
  tracks: TrackRecord[];
  folders: SearchableFolder[];
  /** Current map centre, to bias results towards the viewport (web parity). */
  getBias: SearchBias;
  onPick: (result: MainSearchResult) => void;
  /** A shortcut's saved place: show it on the map with its card. */
  onPickPlace: (place: PlaceRecord) => void;
  onFollowTrack: (track: TrackRecord) => void;
  onClose: () => void;
  /** Text to open with, already searched — an address another app handed over. */
  initialQuery?: string;
  /** System nav-bar inset — supplied with Atlas's zero-inset fallback. */
  bottomInset?: number;
  /** For the recent-searches list and the shortcuts. */
  settings: SettingsAccess;
}) {
  const { getSetting, setSetting } = settings;
  const input = useRef<TextInput>(null);
  const fetchSearch = useCallback<SearchFn>(
    async ({ text, signal }) => geoSearch(packs, text, getBias, { signal }),
    [packs, getBias],
  );
  const search = useSearch({ search: fetchSearch, places, tracks, folders, debounceMs: 300 });

  const {
    recent,
    remember,
    clear: clearRecent,
  } = useRecentSearches(
    useMemo(
      () => ({
        load: async () => (await getSetting(RECENT_SEARCHES_SETTING)) ?? null,
        save: (raw: string) => void setSetting(RECENT_SEARCHES_SETTING, raw),
      }),
      [getSetting, setSetting],
    ),
  );

  const shortcuts = useSearchShortcuts(settings, places);
  const [editingShortcuts, setEditingShortcuts] = useState(false);
  const [allRecent, setAllRecent] = useState(false);

  // Once, on mount: the text is a starting point the user may then edit.
  const opening = useRef(initialQuery);
  const { setQuery } = search;
  useEffect(() => {
    if (opening.current) setQuery(opening.current);
  }, [setQuery]);

  const close = useCallback(() => {
    // Blur the native owner before React removes it. Keyboard.dismiss() alone
    // can race the unmount and leave Android's IME visible over a map that no
    // longer has an input.
    input.current?.blur();
    Keyboard.dismiss();
    search.reset();
    onClose();
  }, [search, onClose]);

  /**
   * A pick hides the keyboard *before* the sheet goes, not in the same frame.
   *
   * Unmounting straight after blur() raced the native blur command: when the
   * input was removed first the command found no view, the IME stayed up with
   * nothing to own it, and the place card opened underneath it — sometimes
   * with its pin missing, the destination having been set while the window
   * was still resizing for the keyboard. So the sheet turns invisible, the
   * input keeps its native view until Android reports the keyboard gone (or a
   * short timeout passes), and only then does the card open and the map fly.
   */
  const [leaving, setLeaving] = useState(false);
  const leave = useRef<() => void>(undefined);
  const afterKeyboard = useCallback((action: () => void) => {
    if (leave.current) return;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      leave.current?.();
      leave.current = undefined;
      action();
    };
    const hidden = Keyboard.addListener('keyboardDidHide', finish);
    const timer = setTimeout(finish, 400);
    leave.current = () => {
      hidden.remove();
      clearTimeout(timer);
    };
    input.current?.blur();
    if (!Keyboard.isVisible()) finish();
  }, []);
  const finishAfterKeyboard = useCallback(
    (action: () => void) => {
      if (leave.current) return;
      setLeaving(true);
      afterKeyboard(() => {
        close();
        action();
      });
    },
    [afterKeyboard, close],
  );
  const pick = (result: MainSearchResult) => {
    if (!isCollectionSearchResult(result)) remember(result);
    finishAfterKeyboard(() => onPick(result));
  };

  // The overlay can also be unmounted from outside (navigation starting, route
  // planning opening) — the soft keyboard must never outlive the input, and a
  // pick still waiting on the keyboard must not fire into a closed search.
  useEffect(() => {
    return () => {
      leave.current?.();
      Keyboard.dismiss();
    };
  }, []);

  // An empty input shows the recent picks so frequent trips are two taps.
  const showingRecent = search.query.trim().length < 2;
  const showFilters = !showingRecent || search.kind !== null || search.sport !== null;
  const freshRecent = useMemo(
    () =>
      recentSearchesBesides(
        recent,
        shortcuts.slots.flatMap((slot) => (slot ? [slot.place] : [])),
      ),
    [recent, shortcuts.slots],
  );
  const shownRecent = allRecent ? freshRecent : freshRecent.slice(0, RECENT_SEARCHES_SHOWN);
  const shown = showingRecent ? shownRecent : search.results;

  return (
    <BottomSheet
      visible
      mode="map"
      onClose={close}
      onBack={() => {
        if (editingShortcuts) setEditingShortcuts(false);
        else close();
        return true;
      }}
      initialSnap="half"
      peekHeight={116}
      bottomInset={bottomInset}
      sheetStyle={leaving ? styles.leaving : undefined}
      testID="search-sheet"
    >
      <View style={styles.inputCard}>
        <View style={styles.inputRow}>
          <TextInput
            ref={input}
            style={styles.input}
            placeholder={tr('Search places, tracks or folders')}
            accessibilityLabel={tr('Search places, tracks or folders')}
            value={search.query}
            onChangeText={(text) => {
              setEditingShortcuts(false);
              search.setQuery(text);
            }}
            autoCorrect={false}
            // Android otherwise opens its fullscreen "extract" editor in
            // landscape, making this look like two separate search fields.
            disableFullscreenUI
            autoFocus
            testID="search-input"
          />
          <Pressable
            style={styles.closeButton}
            onPress={close}
            accessibilityLabel={tr('Close search')}
            hitSlop={6}
            testID="search-close"
          >
            <Text style={styles.closeText}>✕</Text>
          </Pressable>
        </View>
        {/* Gone once there is a query: the room belongs to its results. */}
        {/* Without storage there is nothing to open and nowhere to keep a choice. */}
        {showingRecent && settings.status !== 'error' ? (
          <SearchShortcutRow
            shortcuts={shortcuts}
            places={places}
            editing={editingShortcuts}
            onEditingChange={setEditingShortcuts}
            bottomInset={bottomInset}
            onOpen={(place) => finishAfterKeyboard(() => onPickPlace(place))}
            afterKeyboard={afterKeyboard}
          />
        ) : null}
      </View>
      {showFilters ? (
        <View style={styles.filters}>
          <FilterMenu
            label={tr('Kind')}
            allLabel={tr('All kinds')}
            value={search.kind}
            options={SAVED_SEARCH_KINDS}
            onChange={search.setKind}
            testID="search-kind"
          />
          {search.sports.length > 0 ? (
            <FilterMenu
              label={tr('Sport')}
              allLabel={tr('All sports')}
              value={search.sport}
              options={search.sports.map((sport) => ({ key: sport, label: sport }))}
              onChange={search.setSport}
              testID="search-sport"
            />
          ) : null}
        </View>
      ) : null}
      {shown.length > 0 || (!showingRecent && search.statusText) ? (
        <ScrollView style={styles.results} keyboardShouldPersistTaps="handled">
          {showingRecent ? (
            // Web has offered this since its recents shipped; Android never
            // did, which left the phone the one device that cannot forget
            // where you have been.
            <View style={styles.tagRow}>
              <Text style={styles.listTag}>{tr('recent')}</Text>
              <Pressable onPress={clearRecent} hitSlop={10} testID="search-recent-clear">
                <Text style={styles.clearRecent}>{tr('Clear')}</Text>
              </Pressable>
            </View>
          ) : search.statusText ? (
            <Text style={styles.listTag}>{search.statusText}</Text>
          ) : null}
          {shown.map((r, i) => {
            const track = search.followableTrack(r);
            return (
              <View key={`${r.name}-${i}`} style={styles.resultRow}>
                <Pressable
                  style={styles.result}
                  testID={`search-result-${i}`}
                  onPress={() => pick(r)}
                >
                  <Text style={styles.resultName}>{r.name}</Text>
                  {r.label ? (
                    <Text style={styles.resultLabel} numberOfLines={1}>
                      {r.label}
                    </Text>
                  ) : null}
                </Pressable>
                {track ? (
                  <Pressable
                    style={styles.follow}
                    accessibilityRole="button"
                    accessibilityLabel={`${FOLLOW_TRACK_LABEL} · ${r.name}`}
                    testID={`search-follow-${track.id}`}
                    onPress={() => finishAfterKeyboard(() => onFollowTrack(track))}
                  >
                    <NavArrowIcon color={theme.accent} notchColor={theme.surface} />
                  </Pressable>
                ) : null}
              </View>
            );
          })}
          {showingRecent && shownRecent.length < freshRecent.length ? (
            <Pressable
              style={styles.showMore}
              onPress={() => setAllRecent(true)}
              testID="search-recent-more"
            >
              <Text style={styles.showMoreText}>{tr('Show more')}</Text>
            </Pressable>
          ) : null}
        </ScrollView>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  leaving: { opacity: 0, pointerEvents: 'none' },
  inputCard: { backgroundColor: theme.surface, borderRadius: 10, elevation: 4 },
  inputRow: { flexDirection: 'row', alignItems: 'center' },
  input: {
    flex: 1,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 15,
    color: theme.text,
  },
  closeButton: { paddingHorizontal: 12, paddingVertical: 10 },
  filters: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 6 },
  closeText: { fontSize: 16, color: theme.textMuted },
  results: {
    flex: 1,
    backgroundColor: theme.surface,
    borderRadius: 10,
    marginTop: 6,
    paddingVertical: 4,
    elevation: 4,
  },
  listTag: { fontSize: 11, color: theme.textMuted, paddingHorizontal: 14, paddingTop: 4 },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingRight: 14,
  },
  clearRecent: { fontSize: 12, color: theme.accent, fontWeight: '700', paddingTop: 4 },
  showMore: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  showMoreText: { fontSize: 14, color: theme.accent, fontWeight: '700' },
  resultRow: { flexDirection: 'row', alignItems: 'center' },
  result: { flex: 1, paddingHorizontal: 14, paddingVertical: 8 },
  follow: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  resultName: { fontSize: 15, color: theme.text },
  resultLabel: { fontSize: 12, color: theme.textMuted },
});
