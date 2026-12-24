import { DEPTH_LOOKAHEAD_CHOICES, type BoatDepth } from '@atlas/app-hooks';
import {
  chartDepthText,
  DEPTH_DATUM_TEXT,
  DEPTH_MARGIN_RANGE_M,
  depthDatesLabel,
  depthLegend,
  DRAFT_MISSING_TEXT,
  DRAFT_RANGE_M,
  type DepthDates,
  tr,
} from '@atlas/core';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { Chip } from '../ui/controls';
import { theme } from '../ui/theme';
import { MetresField } from './MetresField';

/** The draft and the water wanted under it. Everything that judges a depth goes by these two. */
export function DraftFields({ depth }: { depth: BoatDepth }) {
  return (
    <View style={styles.fields}>
      <MetresField
        label={tr('Draft')}
        hint={tr('Waterline to the lowest point')}
        value={depth.draftM}
        range={DRAFT_RANGE_M}
        onChange={depth.setDraftM}
        onClear={() => depth.setDraftM(null)}
        testID="depth-draft"
      />
      <MetresField
        label={tr('Margin')}
        hint={tr('Water wanted under the boat')}
        value={depth.marginM}
        range={DEPTH_MARGIN_RANGE_M}
        onChange={depth.setMarginM}
        testID="depth-margin"
      />
    </View>
  );
}

function DepthLegend({ safeM }: { safeM: number | null }) {
  return (
    <View style={styles.legend} testID="depth-legend">
      {depthLegend(safeM).map(({ key, label, color, hatched }) => (
        <View key={key} style={styles.legendItem}>
          <View
            style={[
              styles.swatch,
              hatched && key === 'unknown'
                ? { borderWidth: 2, borderColor: color, borderStyle: 'dashed' }
                : { backgroundColor: color },
            ]}
          >
            {hatched ? (
              <View
                style={[
                  styles.stripe,
                  { backgroundColor: key === 'unknown' ? color : 'rgba(0,0,0,0.45)' },
                ]}
              />
            ) : null}
          </View>
          <Text style={styles.legendText}>{label}</Text>
        </View>
      ))}
    </View>
  );
}

/** The layer's part of the layer lists: whose boat, what the colours mean, how old the data is. */
export function DepthLayerDetails({
  depth,
  dates,
  short = false,
}: {
  depth: BoatDepth;
  dates: DepthDates | null;
  /** Where there is room for less. */
  short?: boolean;
}) {
  return (
    <View style={styles.details}>
      {depth.safeM === null ? <Text style={styles.missing}>{DRAFT_MISSING_TEXT}</Text> : null}
      <DraftFields depth={depth} />
      <DepthLegend safeM={depth.safeM} />
      <Text style={styles.note}>
        {short ? tr('Tide not included.') : DEPTH_DATUM_TEXT}
        {dates ? ` ${depthDatesLabel(dates)}.` : ''}
      </Text>
    </View>
  );
}

/** What the boat screen warns of, how far ahead, and whether it is said aloud. */
export function DepthWatchSettings({ depth }: { depth: BoatDepth }) {
  return (
    <View style={styles.details}>
      <DraftFields depth={depth} />
      <Text style={styles.note}>
        {depth.safeM === null
          ? tr('Without a draft there are no warnings of shallow water.')
          : tr('Warns of charted depths under {chartDepthText}. {depthDatumText}', {
              chartDepthText: chartDepthText(depth.safeM),
              depthDatumText: DEPTH_DATUM_TEXT,
            })}
      </Text>
      <Text style={styles.label}>{tr('Look ahead')}</Text>
      <View style={styles.choices}>
        {DEPTH_LOOKAHEAD_CHOICES.map(({ metres, label }) => (
          <Chip
            key={metres}
            selected={depth.lookaheadM === metres}
            onPress={() => depth.setLookaheadM(metres)}
            style={styles.choice}
            testID={`depth-lookahead-${metres}`}
          >
            {label}
          </Chip>
        ))}
      </View>
      <View style={styles.spoken}>
        <Text style={[styles.label, styles.grow]}>{tr('Say dangers close ahead aloud')}</Text>
        <Switch
          value={depth.spoken}
          onValueChange={depth.setSpoken}
          accessibilityLabel={tr('Say dangers close ahead aloud')}
          testID="depth-spoken"
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  fields: { flexDirection: 'row', gap: 12 },
  details: { gap: 10, paddingVertical: 6 },
  missing: { color: theme.text, fontSize: 14, fontWeight: '600' },
  note: { color: theme.textMuted, fontSize: 13, lineHeight: 18 },
  label: { color: theme.text, fontSize: 14, fontWeight: '600' },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 14, rowGap: 6 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendText: { color: theme.text, fontSize: 13, flexShrink: 1 },
  swatch: {
    width: 22,
    height: 14,
    borderRadius: 3,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  stripe: { width: 2, height: 24, transform: [{ rotate: '45deg' }] },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  choice: { minHeight: 48, justifyContent: 'center' },
  spoken: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 12 },
  grow: { flex: 1 },
});
