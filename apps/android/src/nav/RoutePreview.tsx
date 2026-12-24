import { tr } from '@atlas/core';
import type { NavController } from '@atlas/app-hooks';
import { pathViaLabels, ENGINE_PROFILES } from '@atlas/routing';
import { useMemo } from 'react';
import { ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Pressable } from '../ui/Pressable';

import { BottomSheet, SHEET_RADIUS } from '../ui/BottomSheet';
import { PROFILE_ICON } from '../ui/modeIcons';
import { theme } from '../ui/theme';

function formatDistance(m: number): string {
  if (m < 1000) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`;
}

function formatDuration(ms: number): string {
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  return tr('{hours} h {minutes} min', { hours: h, minutes: min % 60 });
}

/** Extra minutes over the fastest choice, e.g. "+4 min" ("+<1 min" when tiny). */
function formatExtra(ms: number, fastestMs: number): string {
  const min = Math.round((ms - fastestMs) / 60000);
  return min < 1 ? tr('+<1 min') : tr('+{min} min', { min });
}

/**
 * Route-choice card shown in the nav `preview` phase (Google-style): one row
 * per choice — fastest first and pre-selected — with duration, distance, a
 * "via …" label where the roads tell the choices apart, and the extra minutes
 * for the slower ones. Start begins guidance along the selected row.
 */
export function RoutePreview({ nav, bottomInset }: { nav: NavController; bottomInset: number }) {
  const win = useWindowDimensions();
  const paths = nav.previewPaths;
  const vias = useMemo(() => (paths ? pathViaLabels(paths) : []), [paths]);
  if (nav.phase !== 'preview' || !paths || paths.length === 0) return null;
  const fastestMs = paths[0]!.timeMs;
  // Landscape: a left-anchored card instead of a full-width sheet, so the
  // drawn route choices stay visible beside it.
  const landscape = win.width > win.height;
  // One route stays compact. With alternatives, reserve exactly enough room
  // for two complete choices; a third remains available by scrolling.
  const peekHeight = paths.length === 1 ? 236 : 312;

  return (
    <BottomSheet
      visible
      mode="map"
      onClose={nav.stop}
      initialSnap="peek"
      peekHeight={peekHeight}
      bottomInset={bottomInset}
      sheetStyle={
        landscape
          ? {
              right: undefined,
              width: Math.min(420, Math.round(win.width * 0.45)),
              borderTopRightRadius: SHEET_RADIUS,
            }
          : undefined
      }
      contentStyle={styles.content}
      testID="route-preview-sheet"
    >
      {/* A walk to the car ferry is a different trip: switch the profile here
          and the choices refetch for the same origin/destination. */}
      <View style={styles.profileRow}>
        {ENGINE_PROFILES.map((p) => {
          const active = p.id === nav.profile;
          const Icon = PROFILE_ICON[p.id];
          return (
            <Pressable
              key={p.id}
              style={[styles.profileChip, active && styles.profileChipActive]}
              onPress={() => nav.setProfile(p.id)}
              disabled={nav.previewLoading}
              testID={`nav-profile-${p.id}`}
            >
              <Icon color={active ? theme.accent : theme.icon} size={18} />
              <Text style={[styles.profileLabel, active && styles.profileLabelActive]}>
                {p.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {nav.previewError ? (
        <Text style={styles.previewError}>
          {tr('No route for that profile — kept the current one')}
        </Text>
      ) : null}
      <ScrollView
        style={[styles.choices, nav.previewLoading && styles.choicesLoading]}
        bounces={false}
      >
        {paths.map((path, i) => {
          const selected = i === nav.previewIndex;
          return (
            <Pressable
              key={i}
              style={[styles.choice, selected && styles.choiceSelected]}
              onPress={() => nav.selectPreview(i)}
              disabled={nav.previewLoading}
              testID={`route-choice-${i}`}
            >
              <View style={styles.choiceMain}>
                <Text style={[styles.choiceTime, selected && styles.choiceTimeSelected]}>
                  {formatDuration(path.timeMs)}
                  {i > 0 ? (
                    <Text style={styles.choiceExtra}> ({formatExtra(path.timeMs, fastestMs)})</Text>
                  ) : null}
                </Text>
                <Text style={styles.choiceDetail}>
                  {formatDistance(path.distanceM)}
                  {vias[i]
                    ? tr(' · via {vias}', { vias: vias[i] })
                    : i === 0
                      ? tr(' · fastest')
                      : ''}
                </Text>
                {path.roadWeather?.warnings[0] ? (
                  <Text style={styles.weatherWarning}>
                    ⚠{' '}
                    {path.roadWeather.warnings[0].risk === 'high'
                      ? tr('Ice risk')
                      : tr('Possible ice')}
                    {tr(' on this route')}
                  </Text>
                ) : null}
              </View>
              <View style={[styles.radio, selected && styles.radioSelected]} />
            </Pressable>
          );
        })}
      </ScrollView>
      <View style={styles.actions}>
        <Pressable style={styles.cancel} onPress={nav.stop} testID="preview-cancel">
          <Text style={styles.cancelText}>{tr('Cancel')}</Text>
        </Pressable>
        <Pressable
          style={[styles.go, nav.previewLoading && styles.goDisabled]}
          onPress={() => void nav.go()}
          disabled={nav.previewLoading}
          testID="preview-go"
        >
          <Text style={styles.goText}>
            {nav.previewLoading ? tr('Finding routes…') : tr('Start')}
          </Text>
        </Pressable>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  content: { gap: 10 },
  profileRow: { flexDirection: 'row', gap: 8 },
  profileChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    borderRadius: 16,
    paddingHorizontal: 12,
    paddingVertical: 6,
    backgroundColor: theme.surfaceMuted,
  },
  profileChipActive: { backgroundColor: theme.surfaceActive },
  profileLabel: { fontSize: 13, fontWeight: '600', color: theme.textMuted },
  profileLabelActive: { color: theme.accent },
  previewError: { fontSize: 13, color: theme.danger },
  choices: { flex: 1 },
  choicesLoading: { opacity: 0.45 },
  choice: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 6,
    borderWidth: 1.5,
    borderColor: theme.border,
  },
  choiceSelected: { borderColor: theme.accent, backgroundColor: theme.surfaceActive },
  choiceMain: { flex: 1, gap: 2 },
  choiceTime: { fontSize: 18, fontWeight: '700', color: theme.text },
  choiceTimeSelected: { color: theme.accent },
  choiceExtra: { fontSize: 14, fontWeight: '600', color: theme.textMuted },
  choiceDetail: { fontSize: 13, color: theme.textMuted },
  weatherWarning: { fontSize: 12, color: theme.warning, fontWeight: '600' },
  radio: {
    width: 18,
    height: 18,
    borderRadius: 9,
    borderWidth: 2,
    borderColor: theme.border,
  },
  radioSelected: { borderWidth: 6, borderColor: theme.accent },
  actions: { flexDirection: 'row', gap: 10 },
  cancel: {
    flex: 1,
    borderRadius: 22,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: theme.surfaceMuted,
  },
  cancelText: { fontSize: 15, fontWeight: '700', color: theme.text },
  go: {
    flex: 2,
    borderRadius: 22,
    paddingVertical: 11,
    alignItems: 'center',
    backgroundColor: theme.accent,
  },
  goDisabled: { backgroundColor: '#9db9e8' },
  goText: { fontSize: 15, fontWeight: '700', color: theme.onAccent },
});
