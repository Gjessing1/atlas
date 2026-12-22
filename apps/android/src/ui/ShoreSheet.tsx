import { spotWalkLabel, useShoreConditions } from '@atlas/app-hooks';
import {
  OSLOFJORD_SHORE_SPOTS,
  SHORE_DEPTH_URL,
  SHORE_RULES_URL,
  SHORE_TIDE_URL,
  type ShoreSpot,
} from '@atlas/potential';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from './Pressable';
import { BottomSheet } from './BottomSheet';
import { theme } from './theme';

export function ShoreButton({
  top,
  left,
  onPress,
}: {
  top: number;
  left: number;
  onPress: () => void;
}) {
  return (
    <Pressable
      style={[styles.button, { top, left }]}
      onPress={onPress}
      accessibilityRole="button"
      testID="shore-button"
    >
      <Text style={styles.buttonText}>Shore fishing</Text>
    </Pressable>
  );
}

function SourceLink({ title, url }: { title: string; url: string }) {
  return (
    <Text
      accessibilityRole="link"
      onPress={() => void Linking.openURL(url).catch(() => undefined)}
      style={styles.link}
    >
      {title}
    </Text>
  );
}

export function ShoreSheet({
  origin,
  bottomInset,
  onClose,
  onPick,
}: {
  origin: string;
  bottomInset: number;
  onClose: () => void;
  onPick: (spot: ShoreSpot) => void;
}) {
  const { loading, station, nextTides, walks } = useShoreConditions(origin, true);
  return (
    <BottomSheet
      visible
      mode="map"
      onClose={onClose}
      initialSnap="half"
      bottomInset={bottomInset}
      testID="shore-sheet"
    >
      <View style={styles.header}>
        <Text style={styles.title}>Shore fishing</Text>
        <Pressable onPress={onClose} hitSlop={10} accessibilityLabel="Close shore fishing">
          <Text style={styles.body}>✕</Text>
        </Pressable>
      </View>
      <ScrollView contentContainerStyle={styles.content} testID="shore-scroll">
        <View>
          <Text style={styles.note}>
            Outer Oslofjord pilot · Horten to Larkollen. The inner Oslofjord is closed to fishing.
          </Text>
          <SourceLink title="Fishing rules and map" url={SHORE_RULES_URL} />
        </View>
        <View style={styles.tides} accessibilityLiveRegion="polite">
          <Text style={styles.heading}>Next high and low tides</Text>
          {nextTides.length === 2 ? (
            <>
              {nextTides.map((tide) => (
                <Text key={tide} style={styles.body}>
                  {tide}
                </Text>
              ))}
              <Text style={styles.note}>
                Predicted from {station} · local device time · heights above chart datum
              </Text>
            </>
          ) : (
            <Text style={styles.note}>
              {loading ? 'Loading tides…' : 'Tide predictions are unavailable.'}
            </Text>
          )}
          <SourceLink title="Kartverket tides" url={SHORE_TIDE_URL} />
        </View>
        {OSLOFJORD_SHORE_SPOTS.map((spot) => {
          const access = walks?.[spot.id];
          const walk = spotWalkLabel({ access: access ?? null });
          return (
            <Pressable
              key={spot.id}
              onPress={() => onPick(spot)}
              accessibilityRole="button"
              style={styles.row}
              testID={`shore-${spot.id}`}
            >
              {spot.rank !== null ? <Text style={styles.rank}>{spot.rank}</Text> : null}
              <View style={styles.rowText}>
                <Text style={styles.heading}>{spot.name}</Text>
                <Text style={styles.note}>{spot.setting}</Text>
                <Text style={styles.note}>{spot.evidence}</Text>
                <Text style={styles.note}>
                  {walk
                    ? `${walk}${access?.approximate ? ' · straight-line estimate' : ''}`
                    : loading
                      ? 'Checking walk-in…'
                      : 'Walk-in unavailable'}
                </Text>
              </View>
            </Pressable>
          );
        })}
        <View>
          <Text style={styles.note}>Map-checked shore positions.</Text>
          <SourceLink title="Kartverket sea depth" url={SHORE_DEPTH_URL} />
        </View>
      </ScrollView>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  button: {
    position: 'absolute',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: theme.surfaceOverlay,
    elevation: 3,
  },
  buttonText: { color: theme.text, fontSize: 12, fontWeight: '700' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: theme.text, fontSize: 17, fontWeight: '700' },
  heading: { color: theme.text, fontSize: 14, fontWeight: '700' },
  body: { color: theme.text, fontSize: 14 },
  note: { color: theme.textMuted, fontSize: 12 },
  link: { color: theme.accent, fontSize: 13, paddingVertical: 4 },
  content: { gap: 10, paddingVertical: 6 },
  tides: { gap: 2 },
  row: { flexDirection: 'row', gap: 7, alignItems: 'center', paddingVertical: 4 },
  rank: {
    width: 24,
    height: 24,
    borderRadius: 12,
    overflow: 'hidden',
    textAlign: 'center',
    textAlignVertical: 'center',
    backgroundColor: '#276b86',
    color: '#fff',
    fontWeight: '700',
  },
  rowText: { flex: 1, gap: 2 },
});
