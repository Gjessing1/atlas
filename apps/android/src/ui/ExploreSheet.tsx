import {
  useExplore,
  useExploreShortcuts,
  EXPLORE_EMPTY,
  EXPLORE_REFRESH,
  EXPLORE_TITLE,
  type ExploreArea,
  type ExploreQuery,
  type ExploreShortcutSettings,
} from '@atlas/app-hooks';
import {
  EXPLORE_CATEGORIES,
  clampExploreRadiusM,
  fmtDistanceM,
  type LatLng,
  type SearchResult,
  tr,
} from '@atlas/core';
import { useCallback, useEffect, useState } from 'react';
import { Dimensions, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from './Pressable';

import type { LocalPack } from '../regions/packs';
import { geoExplore } from '../search/geoExplore';
import { BottomSheet } from './BottomSheet';
import { theme } from './theme';

function viewRadiusM(center: LatLng, zoom: number): number {
  const { width, height } = Dimensions.get('window');
  const metresPerPixel =
    (156_543.03392 * Math.cos((center.lat * Math.PI) / 180)) / 2 ** Math.max(0, zoom);
  return clampExploreRadiusM((Math.hypot(width, height) / 2) * metresPerPixel);
}

/** Offline-capable category browse over the current Android map view. */
export function ExploreSheet({
  visible,
  packs,
  getCenter,
  currentArea,
  zoom,
  profileId,
  settings,
  onPick,
  onResultsChange,
  onClose,
  onBack,
  bottomInset,
}: {
  visible: boolean;
  packs: LocalPack[];
  getCenter: () => Promise<LatLng | null>;
  currentArea: ExploreArea | null;
  zoom: number;
  profileId: string;
  settings: ExploreShortcutSettings;
  onPick: (result: SearchResult) => void;
  onResultsChange: (results: SearchResult[]) => void;
  onClose: () => void;
  /** System Back; ✕ and a drag use `onClose`. */
  onBack: () => boolean;
  bottomInset: number;
}) {
  const getArea = useCallback(async (): Promise<ExploreArea | null> => {
    const center = await getCenter();
    return center ? { center, radiusM: viewRadiusM(center, zoom) } : null;
  }, [getCenter, zoom]);

  // The pack fallback is what makes this sheet answer at all in the field; the
  // shared hook only ever sees "the query succeeded, offline or not".
  const fetchNearby = useCallback(
    ({ category, center, radiusM }: ExploreQuery) => geoExplore(packs, category, center, radiusM),
    [packs],
  );

  const [moreOpen, setMoreOpen] = useState(false);
  const { shortcuts, categories, editable, setPinned, reset } = useExploreShortcuts(
    settings,
    profileId,
  );
  const explore = useExplore({
    getArea,
    currentArea,
    fetchNearby,
    active: visible,
    initialCategory: categories[0]!.id,
  });
  useEffect(() => onResultsChange(explore.results), [explore.results, onResultsChange]);

  return (
    <BottomSheet
      visible={visible}
      mode="map"
      onClose={onClose}
      onBack={onBack}
      initialSnap="half"
      bottomInset={bottomInset}
      testID="explore-sheet"
    >
      <View style={styles.header}>
        <View>
          <Text style={styles.heading}>{EXPLORE_TITLE}</Text>
          <Text style={styles.muted}>{explore.subtitle}</Text>
        </View>
        <Pressable onPress={onClose} accessibilityLabel={tr('Close')} hitSlop={16}>
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>
      <View style={styles.categories}>
        {categories.map((item) => (
          <Pressable
            key={item.id}
            style={[styles.category, explore.category === item.id && styles.categorySelected]}
            onPress={() => explore.setCategory(item.id)}
            accessibilityRole="tab"
            accessibilityState={{ selected: explore.category === item.id }}
            testID={`explore-${item.id}`}
          >
            <Text style={styles.categoryText}>{item.label}</Text>
          </Pressable>
        ))}
        <Pressable
          style={styles.category}
          onPress={() => setMoreOpen(!moreOpen)}
          accessibilityRole="button"
          accessibilityState={{ expanded: moreOpen }}
          testID="explore-more"
        >
          <Text style={styles.categoryText}>{tr('More…')}</Text>
        </Pressable>
      </View>
      {moreOpen ? (
        <View style={styles.more}>
          <View style={styles.moreHead}>
            <Text style={styles.categoryText}>{tr('All categories')}</Text>
            <Pressable
              onPress={reset}
              disabled={!editable}
              accessibilityRole="button"
              testID="explore-reset-shortcuts"
            >
              <Text style={styles.refresh}>{tr('Reset shortcuts')}</Text>
            </Pressable>
          </View>
          <ScrollView style={styles.moreList} nestedScrollEnabled>
            {EXPLORE_CATEGORIES.map((item) => (
              <View style={styles.moreRow} key={item.id}>
                <Pressable
                  style={styles.moreChoice}
                  onPress={() => explore.setCategory(item.id)}
                  accessibilityRole="button"
                  testID={`explore-more-${item.id}`}
                >
                  <Text
                    style={[
                      styles.categoryText,
                      explore.category === item.id && styles.moreSelected,
                    ]}
                  >
                    {item.label}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => setPinned(item.id, !shortcuts.includes(item.id))}
                  disabled={!editable}
                  accessibilityRole="button"
                  accessibilityLabel={
                    shortcuts.includes(item.id)
                      ? tr('Remove {label} from shortcuts', { label: item.label })
                      : tr('Add {label} to shortcuts', { label: item.label })
                  }
                  testID={`explore-pin-${item.id}`}
                >
                  <Text style={styles.pin}>{shortcuts.includes(item.id) ? '★' : '☆'}</Text>
                </Pressable>
              </View>
            ))}
          </ScrollView>
        </View>
      ) : null}
      <View style={styles.status}>
        <Text style={[styles.muted, explore.stale && styles.stale]}>{explore.status}</Text>
        <Pressable onPress={explore.refresh}>
          <Text style={styles.refresh}>{EXPLORE_REFRESH}</Text>
        </Pressable>
      </View>
      {explore.showEmpty ? <Text style={styles.empty}>{EXPLORE_EMPTY}</Text> : null}
      <ScrollView style={styles.results}>
        {explore.results.map((result, index) => (
          <Pressable
            style={styles.result}
            key={`${result.name}/${result.position.lat}/${result.position.lng}`}
            onPress={() => onPick(result)}
            testID={`explore-result-${index}`}
          >
            <View style={styles.resultIndex}>
              <Text style={styles.resultIndexText}>{index + 1}</Text>
            </View>
            <View style={styles.resultText}>
              <Text style={styles.resultName} numberOfLines={1}>
                {result.name}
              </Text>
              {result.label ? (
                <Text style={styles.resultLabel} numberOfLines={1}>
                  {result.label}
                </Text>
              ) : null}
            </View>
            {result.distanceM !== undefined ? (
              <Text style={styles.distance}>{fmtDistanceM(result.distanceM)}</Text>
            ) : null}
          </Pressable>
        ))}
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heading: { color: theme.text, fontSize: 17, fontWeight: '700' },
  muted: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  close: { color: theme.textMuted, fontSize: 18, paddingHorizontal: 4 },
  categories: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 14 },
  category: {
    borderRadius: 16,
    borderWidth: 1,
    borderColor: theme.border,
    backgroundColor: theme.surfaceMuted,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  categorySelected: { borderColor: theme.accent, backgroundColor: theme.surfaceActive },
  categoryText: { color: theme.text, fontWeight: '600', fontSize: 13 },
  more: { borderWidth: 1, borderColor: theme.border, borderRadius: 8, marginTop: 8, padding: 6 },
  moreHead: { flexDirection: 'row', justifyContent: 'space-between', padding: 6 },
  moreList: { maxHeight: 190 },
  moreRow: { flexDirection: 'row', alignItems: 'center', minHeight: 38 },
  moreChoice: { flex: 1, padding: 7 },
  moreSelected: { color: theme.accent },
  pin: { color: theme.accent, fontSize: 20, paddingHorizontal: 10 },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 14,
  },
  refresh: { color: theme.accent, fontWeight: '700', fontSize: 12 },
  stale: { color: '#b45309', fontWeight: '700' },
  empty: { color: theme.textMuted, fontSize: 13, marginTop: 18 },
  results: { marginTop: 6 },
  result: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: theme.border,
    paddingVertical: 8,
  },
  resultText: { flex: 1, paddingRight: 10 },
  resultIndex: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0e7490',
    marginRight: 10,
  },
  resultIndexText: { color: '#ffffff', fontSize: 12, fontWeight: '700' },
  resultName: { color: theme.text, fontWeight: '700', fontSize: 15 },
  resultLabel: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  distance: { color: theme.textMuted, fontSize: 12, fontWeight: '600' },
});
