import {
  lakeBiteLabel,
  lakeSpotNote,
  spotWalkLabel,
  standWindRisk,
  type BestSpotsState,
} from '@atlas/app-hooks';
import { trn, fmtClock, tr } from '@atlas/core';
import {
  fishingLakeDepthLabel,
  nextShoreTides,
  SHORE_RULES_URL,
  SHORE_TIDE_URL,
  shoreTideLabel,
  spotApproachLabel,
  spotColor,
  spotPlaceDraft,
  type FishingLake,
  type PotentialSpot,
  type SurfaceVocabulary,
} from '@atlas/potential';
import { useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Pressable } from './Pressable';

import { BottomSheet } from './BottomSheet';
import { theme } from './theme';

/** What the shortlist is called for each kind of surface. */
export const SPOTS_BUTTON: Record<SurfaceVocabulary, string> = {
  fishing: tr('Best spots in view'),
  hunt: tr('Plan stands in view'),
  habitat: tr('Best habitat in view'),
};

/**
 * "Best spots in view" on Android — the twin of the web's SpotsPanel, and bound
 * by the same rules (FISH-HUNT-ENGINE.md § UX).
 *
 * Each row answers the three things the heatmap cannot: *why here* (the
 * surface's own strongest factor), *when* (the selected day's conditions window — the
 * other half of D3's structure/conditions split, shown once for the area) and
 * *how far in from the road*, which is what decides whether prime water is
 * tonight's plan.
 *
 * An empty list is a finding and says so in the surface's own words; a list
 * with cells still building says it is provisional rather than presenting
 * itself as the answer.
 */
export function SpotsSheet({
  visible,
  state,
  blockedReason,
  targetLabel,
  vocabulary = 'fishing',
  saveEnabled,
  onPick,
  onSave,
  onClose,
  bottomInset,
  lakeScope,
  caution,
  shore = false,
}: {
  visible: boolean;
  state: BestSpotsState;
  blockedReason: string | null;
  targetLabel?: string;
  vocabulary?: SurfaceVocabulary;
  saveEnabled: boolean;
  onPick: (spot: PotentialSpot, index: number) => void;
  onSave: (spot: PotentialSpot, index: number) => void;
  onClose: () => void;
  bottomInset: number;
  lakeScope?: {
    lake: FishingLake | null;
    inViewOnly: boolean;
    notice: string | null;
    preparationError: string | null;
    clear: () => void;
  };
  /** Why the estimate deserves less trust for this species now. */
  caution?: string | null;
  /** Casting positions on the coast: the tide and the closures come with the list. */
  shore?: boolean;
}) {
  const [day, setDay] = useState(tr('Today'));
  useEffect(() => {
    if (state.status === 'off') setDay(tr('Today'));
  }, [state.status]);
  const tomorrow = day === tr('Tomorrow') ? state.tomorrow : null;
  const conditions = tomorrow ? tomorrow.window : state.window;
  const windowNote = tomorrow ? tomorrow.note : state.windowNote;
  const lake = lakeScope?.lake;
  const heading =
    state.mode === 'stands'
      ? tr('Calling stands in view')
      : lake
        ? tr('Best spots on this lake')
        : SPOTS_BUTTON[vocabulary];
  return (
    <BottomSheet
      visible={visible}
      mode="map"
      onClose={onClose}
      initialSnap="half"
      bottomInset={bottomInset}
      testID="spots-sheet"
    >
      <View style={styles.header}>
        <View style={styles.headerText}>
          <Text style={styles.heading}>{heading}</Text>
          {targetLabel ? <Text style={styles.muted}>{targetLabel}</Text> : null}
        </View>
        <Pressable
          onPress={onClose}
          accessibilityLabel={tr('Close')}
          hitSlop={16}
          testID="spots-close"
        >
          <Text style={styles.close}>✕</Text>
        </Pressable>
      </View>

      {lakeScope ? (
        <View>
          {lake ? (
            <>
              <Text style={styles.windowTitle}>{lake.name}</Text>
              <Text style={styles.muted}>
                {lakeScope.inViewOnly ? tr('Shore in view · ') : ''}
                {fishingLakeDepthLabel(lake)}
              </Text>
              <Pressable accessibilityRole="button" onPress={lakeScope.clear} testID="spots-nearby">
                <Text style={styles.retry}>{tr('Anything nearby')}</Text>
              </Pressable>
            </>
          ) : (
            <Text style={styles.muted}>{tr('Tap a lake to rank its shore.')}</Text>
          )}
          {lakeScope.notice || lakeScope.preparationError ? (
            <Text accessibilityLiveRegion="polite" style={styles.note}>
              {lakeScope.notice ?? lakeScope.preparationError}
            </Text>
          ) : null}
        </View>
      ) : null}

      {blockedReason ? <Text style={styles.note}>{blockedReason}</Text> : null}
      {shore ? (
        <View testID="shore-tides">
          {state.tides ? (
            <>
              <Text style={styles.windowTitle}>{tr('Next high and low tides')}</Text>
              {nextShoreTides(state.tides, Date.now()).map((tide) => (
                <Text key={tide.at} style={styles.muted}>
                  {shoreTideLabel(tide)}
                </Text>
              ))}
              <Text style={styles.muted}>
                {tr('Predicted from {station} · heights above chart datum', {
                  station: state.tides.station,
                })}
              </Text>
            </>
          ) : state.tides === null ? (
            <Text style={styles.note}>
              {tr('Tide predictions are unavailable, so the window leaves the tide out.')}
            </Text>
          ) : null}
          <View style={styles.links}>
            <SourceLink title={tr('Fishing rules')} url={SHORE_RULES_URL} />
            <SourceLink title={tr('Kartverket tides')} url={SHORE_TIDE_URL} />
          </View>
        </View>
      ) : null}
      {state.huntPhase ? (
        <View style={styles.phase}>
          <Text style={styles.windowTitle}>{state.huntPhase.label}</Text>
          <Text style={styles.muted}>{state.huntPhase.detail}</Text>
          <Text style={styles.muted}>{state.huntPhase.guidance}</Text>
        </View>
      ) : null}

      {state.tomorrow ? (
        <View style={styles.days}>
          {([tr('Today'), tr('Tomorrow')] as const).map((choice) => (
            <Pressable
              key={choice}
              accessibilityRole="button"
              accessibilityState={{ selected: day === choice }}
              onPress={() => setDay(choice)}
              style={[styles.day, day === choice && styles.daySelected]}
            >
              <Text style={styles.dayLabel}>{choice}</Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {conditions ? (
        <View style={styles.window} accessibilityLiveRegion="polite">
          <Text style={styles.windowTitle}>
            {lakeBiteLabel({ day: tomorrow ? 'tomorrow' : 'today', window: conditions }, fmtClock)}
          </Text>
          <Text style={styles.muted}>{conditions.summary}</Text>
        </View>
      ) : windowNote ? (
        <Text style={styles.note} accessibilityLiveRegion="polite">
          {windowNote}
        </Text>
      ) : null}

      {state.pending > 0 ? (
        <Text style={styles.note}>
          {trn(
            state.pending,
            'Still reading {n} more area — this list may still change.',
            'Still reading {n} more areas — this list may still change.',
          )}
        </Text>
      ) : null}
      {state.status === 'loading' && state.spots.length === 0 ? (
        <Text style={styles.note}>{tr('Looking…')}</Text>
      ) : null}
      {state.status === 'empty' || state.status === 'error' ? (
        <Text style={styles.note}>{state.note ?? tr('Nothing to show here.')}</Text>
      ) : null}
      {state.status === 'ready' && state.note ? (
        <Text style={styles.note}>{state.note}</Text>
      ) : null}
      {state.status === 'error' || state.saved ? (
        <Pressable accessibilityRole="button" onPress={state.refresh} testID="spots-retry">
          <Text style={styles.retry}>{tr('Refresh this view')}</Text>
        </Pressable>
      ) : null}

      {lakeScope && state.spots.length > 0 ? (
        <Text style={styles.note}>
          {tr(
            'Estimated from the map. These are not known fishing spots, and nobody has checked access or permits.',
          )}
        </Text>
      ) : null}
      {lakeScope && caution && state.spots.length > 0 ? (
        <Text style={styles.note}>{caution}</Text>
      ) : null}
      <ScrollView style={styles.list}>
        {state.spots.map((spot, index) => {
          const lakeNote = lakeScope ? lakeSpotNote(spot, { nameLake: !lakeScope.lake }) : null;
          const walk = lakeNote ? null : spotWalkLabel(spot);
          const wind = standWindRisk(spot, conditions);
          const approach = spotApproachLabel(spot);
          const approachRisk = spot.access?.approach?.risk;
          return (
            <View
              style={[
                styles.row,
                wind === 'blown' && styles.rowBlown,
                approachRisk === 'high' && styles.rowApproachHigh,
              ]}
              key={spot.id}
            >
              <Pressable
                style={styles.rowMain}
                onPress={() => onPick(spot, index)}
                testID={`spot-${index}`}
              >
                <View style={[styles.number, { backgroundColor: spotColor(spot) }]}>
                  <Text style={styles.numberText}>{index + 1}</Text>
                </View>
                <View style={styles.rowText}>
                  <Text style={styles.rowHead} numberOfLines={1}>
                    {spot.bandLabel}
                    {walk ? <Text style={styles.walk}> · {walk}</Text> : null}
                  </Text>
                  <Text style={styles.reason} numberOfLines={2}>
                    {spot.reason}
                  </Text>
                  {lakeNote ? (
                    <Text style={styles.reason} numberOfLines={3}>
                      {lakeNote}
                    </Text>
                  ) : null}
                  {spot.stand ? (
                    <Text style={styles.reason} numberOfLines={1}>
                      {tr('Vantage ')}
                      {spot.stand.vantageM >= 0 ? '+' : ''}
                      {spot.stand.vantageM} m ·{' '}
                      {wind === 'blown'
                        ? tr('wind carries scent toward habitat — avoid')
                        : wind === 'good'
                          ? tr('wind carries scent away from habitat')
                          : wind === 'crosswind'
                            ? tr('crosswind — check locally')
                            : tr('verify wind and backstop on site')}
                    </Text>
                  ) : null}
                  {spot.stand && spot.access ? (
                    <Text
                      style={[
                        styles.reason,
                        approachRisk === 'caution' && styles.approachCaution,
                        approachRisk === 'high' && styles.approachHigh,
                      ]}
                      numberOfLines={2}
                    >
                      {approach ??
                        (spot.access.approximate
                          ? tr('Direct off-path approach has too little cover data to assess.')
                          : tr('Approach cover could not be assessed.'))}
                    </Text>
                  ) : null}
                </View>
              </Pressable>
              <Pressable
                onPress={() => onSave(spot, index)}
                disabled={!saveEnabled}
                hitSlop={8}
                accessibilityLabel={tr('Save {name}', {
                  name: spotPlaceDraft(spot, index, { targetLabel, vocabulary }).name,
                })}
                testID={`spot-save-${index}`}
              >
                <Text style={[styles.save, !saveEnabled && styles.saveDisabled]}>★</Text>
              </Pressable>
            </View>
          );
        })}
      </ScrollView>

      {state.spots.length > 0 && !state.accessAvailable && !lakeScope ? (
        <Text style={styles.note}>{tr('Walk-in times are unavailable right now.')}</Text>
      ) : null}
    </BottomSheet>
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

const styles = StyleSheet.create({
  links: { flexDirection: 'row', gap: 16 },
  link: { color: theme.accent, fontSize: 13, paddingVertical: 8 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  headerText: { flex: 1 },
  heading: { color: theme.text, fontSize: 17, fontWeight: '700' },
  muted: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  close: { color: theme.textMuted, fontSize: 18, paddingHorizontal: 4 },
  days: { flexDirection: 'row', gap: 6, marginTop: 8 },
  day: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 8,
  },
  daySelected: { borderColor: theme.accent, backgroundColor: theme.surfaceMuted },
  dayLabel: { color: theme.text, fontWeight: '600', fontSize: 13 },
  window: {
    marginTop: 12,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    borderLeftWidth: 3,
    borderLeftColor: theme.accent,
    backgroundColor: theme.surfaceMuted,
  },
  phase: {
    marginTop: 12,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 10,
    backgroundColor: theme.surfaceMuted,
  },
  windowTitle: { color: theme.text, fontSize: 13, fontWeight: '700' },
  note: { color: theme.textMuted, fontSize: 12, marginTop: 12 },
  retry: { color: theme.accent, fontSize: 13, fontWeight: '700', paddingVertical: 8 },
  list: { marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  rowBlown: { opacity: 0.48 },
  rowApproachHigh: { borderLeftWidth: 3, borderLeftColor: theme.danger, paddingLeft: 4 },
  rowMain: {
    flex: 1,
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 8,
  },
  number: {
    width: 26,
    height: 26,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  numberText: { color: '#ffffff', fontSize: 13, fontWeight: '700' },
  rowText: { flex: 1 },
  rowHead: { color: theme.text, fontSize: 14, fontWeight: '700' },
  walk: { color: theme.textMuted, fontWeight: '400' },
  reason: { color: theme.textMuted, fontSize: 12, marginTop: 2 },
  approachCaution: { color: theme.warning },
  approachHigh: { color: theme.danger, fontWeight: '700' },
  save: { color: theme.accent, fontSize: 18, paddingHorizontal: 8, paddingVertical: 8 },
  saveDisabled: { color: theme.textMuted, opacity: 0.5 },
});
