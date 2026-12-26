import { lakeBiteLabel, type useLakeBite } from '@atlas/app-hooks';
import { fmtClock, tr, trData, type LatLng } from '@atlas/core';
import {
  contributingFactors,
  lakeCard,
  type LakeCard,
  type PotentialExplainResponse,
  type PotentialSpot,
} from '@atlas/potential';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from './Pressable';

import { useCardColors } from './PlaceCardParts';
import { theme } from './theme';

/** Same three ratings the weather card colours its factor dots with. */
const DOT: Record<string, string> = {
  good: '#2e9e5b',
  fair: '#f0b429',
  poor: '#d05a5a',
};

/** Why there is no estimate here: on the map it looks just like water that scored low. */
export function PotentialAbsenceCard({ label, text }: { label: string; text: string }) {
  const colors = useCardColors();
  return (
    <View style={[styles.card, { backgroundColor: colors.container }]} testID="potential-absence">
      <Text style={styles.headline}>{label}</Text>
      <Text style={styles.summary}>{text}</Text>
    </View>
  );
}

interface LakeActions {
  /** When to go, from the forecast. */
  bite?: ReturnType<typeof useLakeBite>;
  /** Open the stronger spot the card points at. */
  onBetter?: (at: LatLng) => void;
  /** Rank the lake this point lies in. */
  onLakeSpots?: () => void;
  /** The way to a spot from the list, and directions to where the road ends. */
  access?: { readonly note: string; readonly onRoad?: () => void };
}

/** The answer for a lake, in the order someone standing there needs it: why, where, how deep, when, what is known. */
function LakeAdvice({
  card,
  bite,
  onBetter,
  onLakeSpots,
  access,
}: { card: LakeCard } & LakeActions) {
  const { better } = card;
  const rows: [string, string][] = [
    ...(card.where ? [[tr('Where'), card.where] as [string, string]] : []),
    [tr('Depth'), card.depth],
    ...(bite ? [[tr('When'), lakeBiteLabel(bite, fmtClock)] as [string, string]] : []),
    [tr('Fish'), card.fish],
    ...(access ? [[tr('Access'), access.note] as [string, string]] : []),
    [tr('In this lake'), card.compared],
  ];
  return (
    <>
      <Text style={styles.summary}>{card.why}</Text>
      {card.caution ? <Text style={styles.note}>{card.caution}</Text> : null}
      {rows.map(([label, text]) => (
        <View key={label} style={styles.adviceRow}>
          <Text style={styles.adviceLabel}>{label}</Text>
          <Text style={styles.adviceText}>{text}</Text>
        </View>
      ))}
      {better && onBetter ? (
        <Pressable
          accessibilityRole="button"
          style={styles.action}
          onPress={() => onBetter(better.position)}
          testID="potential-better"
        >
          <Text style={styles.actionText}>{better.text}</Text>
        </Pressable>
      ) : null}
      {access?.onRoad ? (
        <Pressable
          accessibilityRole="button"
          style={styles.action}
          onPress={access.onRoad}
          testID="potential-road"
        >
          <Text style={styles.actionText}>{tr('Directions to the nearest road')}</Text>
        </Pressable>
      ) : null}
      {onLakeSpots ? (
        <Pressable
          accessibilityRole="button"
          style={styles.action}
          onPress={onLakeSpots}
          testID="potential-lake-spots"
        >
          <Text style={styles.actionText}>{tr('Best spots in this lake')}</Text>
        </Pressable>
      ) : null}
    </>
  );
}

/**
 * Why this point scores what it does, inside the destination card — the Android
 * twin of the web's PotentialExplain, and bound by the same three rules:
 *
 * - the headline is a **word** for the spot against the water around it, never a number;
 * - with no standout from the contrast gate, the card says so;
 * - missing inputs are named as *unknown*, never folded into the score.
 */
export function PotentialExplainCard({
  data,
  spot,
  targetLabel,
  at,
  bite,
  onBetter,
  onLakeSpots,
  access,
}: (
  | { data: PotentialExplainResponse; spot?: never }
  | { data?: never; spot: Pick<PotentialSpot, 'bandLabel' | 'reason' | 'factors'> }
) & { targetLabel?: string; at?: LatLng } & LakeActions) {
  const [showSources, setShowSources] = useState(false);
  const card = data ? lakeCard(data, at) : null;
  const factors = card?.factors ?? contributingFactors((data ?? spot).factors);
  const shown = !card || showSources;
  const colors = useCardColors();
  const summary = data
    ? data.standout || data.unscored
      ? trData(data.summary)
      : data.contrast
    : spot.reason;

  return (
    <View style={[styles.card, { backgroundColor: colors.container }]} testID="potential-explain">
      <View style={styles.head}>
        <Text style={styles.headline}>{trData((data ?? spot).bandLabel ?? '')}</Text>
        <Text style={styles.target}>{targetLabel ?? data?.target}</Text>
      </View>
      {card ? (
        <LakeAdvice
          card={card}
          bite={bite}
          onBetter={onBetter}
          onLakeSpots={onLakeSpots}
          access={access}
        />
      ) : (
        <Text style={styles.summary}>{summary}</Text>
      )}
      {(shown ? factors : []).map((factor) => (
        <View key={factor.key} style={styles.factor}>
          <View style={[styles.dot, { backgroundColor: DOT[factor.rating] ?? theme.textMuted }]} />
          <View style={styles.factorText}>
            <Text style={styles.factorLabel}>{factor.label}</Text>
            <Text style={styles.factorDetail}>{factor.detail}</Text>
          </View>
        </View>
      ))}
      {shown && data && data.missing.length > 0 ? (
        <Text style={styles.note}>
          {tr('No ')}
          {data.missing.map((m) => m.toLowerCase()).join(', ')}
          {tr(' data here — unknown, not poor.')}
        </Text>
      ) : null}
      {data?.notes.map((note) => (
        <Text key={note} style={styles.note}>
          {note}
        </Text>
      ))}
      {data ? (
        <Pressable onPress={() => setShowSources((open) => !open)} hitSlop={6}>
          <Text style={styles.sources}>
            {card
              ? tr('How this was worked out')
              : tr('Built from {count} sources', { count: data.inputs.length })}
          </Text>
        </Pressable>
      ) : null}
      {(card && showSources ? [card.confidence.text, ...card.lake] : []).map((fact) => (
        <Text key={fact} style={styles.fact}>
          {fact}
        </Text>
      ))}
      {showSources
        ? data?.inputs.map((input) => (
            <View key={input.id} style={styles.inputRow}>
              <Text style={[styles.note, !input.ok && styles.inputFailed]}>{input.label}</Text>
              <Text style={styles.note} numberOfLines={1}>
                {input.ok ? input.detail : tr('did not answer')}
              </Text>
            </View>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 12,
    padding: 14,
    borderRadius: 16,
    gap: 6,
  },
  head: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 },
  headline: { flexShrink: 1, color: theme.text, fontSize: 14, fontWeight: '800' },
  target: { color: theme.textMuted, fontSize: 11 },
  summary: { color: theme.text, fontSize: 12, lineHeight: 17 },
  fact: { color: theme.text, fontSize: 12, lineHeight: 17 },
  adviceRow: { flexDirection: 'row', gap: 8 },
  adviceLabel: { width: 84, color: theme.textMuted, fontSize: 12, lineHeight: 17 },
  adviceText: { flex: 1, color: theme.text, fontSize: 12, lineHeight: 17 },
  action: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
  },
  actionText: { color: theme.accent, fontSize: 13, fontWeight: '600' },
  factor: { flexDirection: 'row', gap: 8, alignItems: 'flex-start' },
  dot: { width: 9, height: 9, borderRadius: 5, marginTop: 4 },
  factorText: { flex: 1 },
  factorLabel: { color: theme.text, fontSize: 12, fontWeight: '600' },
  factorDetail: { color: theme.textMuted, fontSize: 12, lineHeight: 16 },
  note: { color: theme.textMuted, fontSize: 11, lineHeight: 15 },
  inputRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8 },
  inputFailed: { color: theme.warning },
  sources: { color: theme.accent, fontSize: 11, fontWeight: '700' },
});
