import { searchShortcutChoices, type SearchShortcuts } from '@atlas/app-hooks';
import { lucideIcon } from '@atlas/core';
import type { PlaceRecord } from '@atlas/storage';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { FlatList, Keyboard, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import { BottomSheet, type BottomSheetHandle } from '../ui/BottomSheet';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from '../ui/icons';
import { LucideIcon } from '../ui/LucideIcon';
import { LucideIconPicker } from '../ui/LucideIconPicker';
import { Pressable } from '../ui/Pressable';
import { theme } from '../ui/theme';

type Page = 'summary' | 'icon' | 'destination';

/** Handle, title, two 72 dp rows and Remove, with nothing left over. */
const SUMMARY_HEIGHT = 304;

/**
 * One shortcut: a short summary, and a page each for its icon and destination
 * that the sheet grows for and shrinks back from. Choices are saved as they are
 * made, so there is only Done. An empty slot starts by asking where it goes.
 */
export function SearchShortcutEditor({
  shortcuts,
  index,
  places,
  bottomInset,
  onClose,
}: {
  shortcuts: SearchShortcuts;
  index: number;
  places: PlaceRecord[];
  bottomInset: number;
  onClose: () => void;
}) {
  const slot = shortcuts.slots[index] ?? null;
  const first: Page = slot ? 'summary' : 'destination';
  const [page, setPage] = useState<Page>(first);
  const opened = useRef<Page>(first);
  const sheet = useRef<BottomSheetHandle>(null);

  useEffect(() => {
    // The sheet already opens at the first page's height.
    if (opened.current === page) return;
    opened.current = page;
    Keyboard.dismiss();
    sheet.current?.snapTo(page === 'summary' ? 'peek' : 'full');
  }, [page]);

  // Back (and the backdrop) leaves a page before it leaves the editor.
  const back = () => (page !== 'summary' && slot ? setPage('summary') : onClose());

  return (
    <BottomSheet
      ref={sheet}
      visible
      onClose={back}
      initialSnap={first === 'summary' ? 'peek' : 'full'}
      peekHeight={SUMMARY_HEIGHT}
      bottomInset={bottomInset}
      testID="search-shortcut-editor"
    >
      {page === 'summary' && slot ? (
        <ScrollView>
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">
              Edit shortcut
            </Text>
            <Pressable style={styles.action} onPress={onClose} testID="search-shortcut-done">
              <Text style={styles.link}>Done</Text>
            </Pressable>
          </View>
          <SummaryRow
            label="Icon"
            value={lucideIcon(slot.icon).label}
            onPress={() => setPage('icon')}
            testID="search-shortcut-icon"
          >
            <View style={[styles.tile, styles.tileFilled]}>
              <LucideIcon id={slot.icon} color={theme.accent} />
            </View>
          </SummaryRow>
          <View style={styles.divider} />
          <SummaryRow
            label="Destination"
            value={slot.name}
            onPress={() => setPage('destination')}
            testID="search-shortcut-destination"
          >
            <View style={styles.tile}>
              <LucideIcon id="map-pin" />
            </View>
          </SummaryRow>
          <View style={styles.divider} />
          <Pressable
            style={styles.remove}
            onPress={() => {
              shortcuts.remove(index);
              onClose();
            }}
            testID="search-shortcut-remove"
          >
            <TrashIcon />
            <Text style={styles.removeText}>Remove shortcut</Text>
          </Pressable>
        </ScrollView>
      ) : (
        <>
          <View style={styles.header}>
            <Pressable
              style={styles.back}
              onPress={back}
              accessibilityLabel={slot ? 'Back to the shortcut' : 'Close'}
              testID="search-shortcut-back"
            >
              <ChevronLeftIcon />
            </Pressable>
            <Text style={styles.title} accessibilityRole="header">
              {page === 'icon' ? 'Choose an icon' : 'Choose a destination'}
            </Text>
          </View>
          {page === 'icon' ? (
            <LucideIconPicker
              value={slot?.icon ?? null}
              onPick={(icon) => {
                shortcuts.setIcon(index, icon);
                setPage('summary');
              }}
            />
          ) : (
            <DestinationPicker
              places={places}
              value={slot?.place.id ?? null}
              onPick={(place) => {
                shortcuts.setPlace(index, place);
                setPage('summary');
              }}
            />
          )}
        </>
      )}
    </BottomSheet>
  );
}

function SummaryRow({
  label,
  value,
  onPress,
  testID,
  children,
}: {
  label: string;
  value: string;
  onPress: () => void;
  testID: string;
  children: ReactNode;
}) {
  return (
    <Pressable
      style={styles.row}
      onPress={onPress}
      accessibilityLabel={`${label}: ${value}`}
      accessibilityHint="Opens the choices"
      testID={testID}
    >
      {children}
      <View style={styles.rowText}>
        <Text style={styles.rowLabel}>{label}</Text>
        <Text style={styles.rowValue} numberOfLines={1}>
          {value}
        </Text>
      </View>
      <ChevronRightIcon />
    </Pressable>
  );
}

function DestinationPicker({
  places,
  value,
  onPick,
}: {
  places: PlaceRecord[];
  value: string | null;
  onPick: (place: PlaceRecord) => void;
}) {
  const [filter, setFilter] = useState('');
  const choices = useMemo(() => searchShortcutChoices(places, filter), [places, filter]);

  if (places.length === 0) {
    return (
      <Text style={styles.empty}>
        Shortcuts open saved places, and you have none yet. Search for a place and save it first.
      </Text>
    );
  }
  return (
    <>
      <TextInput
        style={styles.filter}
        value={filter}
        onChangeText={setFilter}
        placeholder="Search saved places"
        accessibilityLabel="Search saved places"
        autoCorrect={false}
        disableFullscreenUI
        testID="search-shortcut-filter"
      />
      <FlatList
        style={styles.list}
        data={choices}
        keyExtractor={({ place }) => place.id}
        keyboardShouldPersistTaps="handled"
        testID="search-shortcut-places"
        ListEmptyComponent={<Text style={styles.empty}>No saved place matches.</Text>}
        renderItem={({ item: { place, name } }) => {
          const on = value === place.id;
          const detail = place.address || place.category;
          return (
            <Pressable
              style={styles.place}
              onPress={() => onPick(place)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              testID={`search-shortcut-place-${place.id}`}
            >
              <View style={styles.rowText}>
                <Text style={[styles.placeName, on && styles.placeOn]} numberOfLines={1}>
                  {name}
                </Text>
                {detail && detail !== name ? (
                  <Text style={styles.detail} numberOfLines={1}>
                    {detail}
                  </Text>
                ) : null}
              </View>
              {on ? <CheckIcon color={theme.accent} /> : null}
            </Pressable>
          );
        }}
      />
    </>
  );
}

function TrashIcon() {
  return (
    <Svg width={24} height={24} viewBox="0 0 24 24">
      <Path
        d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2M10 11v6M14 11v6"
        fill="none"
        stroke={theme.danger}
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </Svg>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 20, fontWeight: '700', color: theme.text },
  action: { minHeight: 48, paddingLeft: 16, justifyContent: 'center' },
  link: { fontSize: 16, fontWeight: '700', color: theme.accent },
  back: { width: 48, height: 48, marginLeft: -14, alignItems: 'center', justifyContent: 'center' },
  row: { minHeight: 72, flexDirection: 'row', alignItems: 'center', gap: 14 },
  tile: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tileFilled: { backgroundColor: theme.accentFaint },
  rowText: { flex: 1 },
  rowLabel: { fontSize: 16, fontWeight: '700', color: theme.text },
  rowValue: { fontSize: 14, color: theme.textMuted, opacity: 0.7 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: theme.border, opacity: 0.25 },
  remove: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 12 },
  removeText: { fontSize: 16, color: theme.danger },
  filter: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 10,
    paddingHorizontal: 14,
    fontSize: 15,
    color: theme.text,
    marginBottom: 4,
  },
  list: { flex: 1 },
  empty: { fontSize: 14, color: theme.textMuted, paddingVertical: 16 },
  place: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 12 },
  placeName: { fontSize: 15, color: theme.text },
  placeOn: { fontWeight: '700', color: theme.accent },
  detail: { fontSize: 12, color: theme.textMuted },
});
