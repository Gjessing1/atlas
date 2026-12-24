import { tr, type SettingsHit } from '@atlas/core';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { SearchIcon } from './icons';
import { Pressable } from './Pressable';
import { theme } from './theme';

/** Searching Settings: the field, its hits, and the way from a hit to its control. */

export function SettingsSearchField({
  input,
  query,
  onQuery,
  onFocus,
  onSubmit,
}: {
  input: RefObject<TextInput | null>;
  query: string;
  onQuery: (query: string) => void;
  onFocus: () => void;
  /** The keyboard's search key: the best hit. */
  onSubmit: () => void;
}) {
  return (
    <View style={styles.field}>
      <SearchIcon />
      <TextInput
        ref={input}
        style={styles.input}
        value={query}
        onChangeText={onQuery}
        onFocus={onFocus}
        onSubmitEditing={onSubmit}
        submitBehavior="submit"
        returnKeyType="search"
        placeholder={tr('Search settings')}
        placeholderTextColor={theme.textMuted}
        accessibilityLabel={tr('Search settings')}
        autoCapitalize="none"
        autoCorrect={false}
        disableFullscreenUI
        testID="settings-search"
      />
      {query ? (
        <Pressable
          style={styles.clear}
          onPress={() => onQuery('')}
          accessibilityLabel={tr('Clear search')}
          testID="settings-search-clear"
        >
          <Text style={styles.clearGlyph}>✕</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function SettingsSearchResults({
  query,
  hits,
  onPick,
}: {
  query: string;
  hits: readonly SettingsHit[];
  onPick: (hit: SettingsHit) => void;
}) {
  if (hits.length === 0) {
    return (
      <Text style={styles.none} accessibilityLiveRegion="polite" testID="settings-search-none">
        {tr('No settings match “{query}”.', { query: query.trim() })}
      </Text>
    );
  }
  return hits.map((hit) => (
    <Pressable
      key={hit.id}
      style={styles.hit}
      onPress={() => onPick(hit)}
      testID={`settings-hit-${hit.id}`}
    >
      <Text style={styles.hitLabel}>{hit.label}</Text>
      <Text style={styles.hitDetail} numberOfLines={1}>
        {hit.detail}
      </Text>
    </Pressable>
  ));
}

/** Long enough to find the marked control after the page has moved under the reader. */
const MARKED_MS = 2500;
/** Leaves the heading above the control in view. */
const HEADING_ROOM = 44;

interface Reveal {
  /** The control being scrolled to, until the reader takes over. */
  target: string | null;
  marked: boolean;
  /** Scroll so that this control is at the top of the page. */
  scrollTo: (control: View) => void;
}

const RevealContext = createContext<Reveal>({ target: null, marked: false, scrollTo: () => {} });

/**
 * One control on a settings page that a search can lead to; `id` is its entry in
 * `@atlas/core`'s `SETTINGS_ENTRIES`. Outside Settings (the layer rows are in the Layers sheet
 * too) it is a plain view.
 */
export function SettingAnchor({
  id,
  style,
  children,
}: {
  id: string;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const { target, marked, scrollTo } = useContext(RevealContext);
  const view = useRef<View>(null);
  const wanted = target === id;
  const reveal = useCallback(() => {
    if (view.current) scrollTo(view.current);
  }, [scrollTo]);
  useEffect(() => {
    if (wanted) reveal();
  }, [wanted, reveal]);
  return (
    <View
      ref={view}
      // Android otherwise leaves a view that only groups out of the native tree, with no place to
      // measure.
      collapsable={false}
      // Again whenever it moves: the data sources load in above the server's address.
      onLayout={wanted ? reveal : undefined}
      style={[style, wanted && marked && styles.marked]}
    >
      {children}
    </View>
  );
}

/**
 * The scrolling part of Settings: one section, or the menu. Mount a new one (`key`) per page, so
 * that a section starts at its top wherever the page before it was left.
 */
export function SettingsPage({
  target: initialTarget,
  offset,
  children,
}: {
  /** The {@link SettingAnchor} to open on; null for the top. */
  target: string | null;
  /** Where to start, and kept up to date: for the menu, which Back returns to as it was left. */
  offset?: RefObject<number>;
  children: ReactNode;
}) {
  const scroller = useRef<ScrollView>(null);
  const content = useRef<View>(null);
  const [target, setTarget] = useState(initialTarget);
  const [marked, setMarked] = useState(true);
  const [start] = useState(() => ({ x: 0, y: offset?.current ?? 0 }));
  useEffect(() => {
    const timer = setTimeout(() => setMarked(false), MARKED_MS);
    return () => clearTimeout(timer);
  }, []);
  const scrollTo = useCallback((control: View) => {
    if (!content.current) return;
    control.measureLayout(content.current, (_x, y) =>
      scroller.current?.scrollTo({ y: Math.max(0, y - HEADING_ROOM), animated: false }),
    );
  }, []);
  const context = useMemo(() => ({ target, marked, scrollTo }), [target, marked, scrollTo]);
  return (
    <ScrollView
      ref={scroller}
      style={styles.page}
      contentOffset={start}
      onScroll={(event) => {
        if (offset) offset.current = event.nativeEvent.contentOffset.y;
      }}
      scrollEventThrottle={32}
      keyboardShouldPersistTaps="handled"
      // From the first touch the page is the reader's.
      onTouchStart={() => setTarget(null)}
    >
      <RevealContext.Provider value={context}>
        <View ref={content} collapsable={false}>
          {children}
        </View>
      </RevealContext.Provider>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1 },
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 48,
    marginBottom: 4,
    paddingLeft: 12,
    borderRadius: 12,
    backgroundColor: theme.surfaceMuted,
  },
  input: { flex: 1, minHeight: 48, paddingVertical: 8, fontSize: 15, color: theme.text },
  clear: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  clearGlyph: { fontSize: 15, color: theme.textMuted },
  hit: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.border,
  },
  hitLabel: { fontSize: 16, fontWeight: '600', color: theme.text },
  hitDetail: { fontSize: 13, color: theme.textMuted, marginTop: 2 },
  none: { fontSize: 14, color: theme.textMuted, paddingVertical: 14 },
  marked: { borderRadius: 8, backgroundColor: theme.surfaceActive },
});
