import { tr } from '@atlas/core';
import type { BoatDepth, RouteDepths as RouteDepthState } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Button } from '../ui/controls';
import { Pressable } from '../ui/Pressable';
import { theme } from '../ui/theme';
import { DraftFields } from './DepthControls';

/** Enough to act on; a route along a skerry can meet dozens. */
const SHOWN = 4;

/** What the charted depths hold along the plan. Silence would read as "clear", so it always says something. */
export function RouteDepths({
  depths,
  depth,
  onShowPlace,
}: {
  depths: RouteDepthState;
  depth: BoatDepth;
  onShowPlace: (at: LatLng) => void;
}) {
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(false);
  if (depths.state === 'off') return null;
  const report = depths.state === 'done' ? depths.report : null;
  const lines = report?.lines ?? [];
  const found = report?.state === 'found';
  const fields = editing || depths.state === 'no-draft';
  return (
    <View style={[styles.box, found && styles.boxFound]} testID="route-depths">
      <Text style={styles.title} accessibilityLiveRegion="polite" testID="route-depths-title">
        {depths.state === 'no-draft'
          ? tr('Not checked for shallow water: set your boat’s draft')
          : report
            ? report.title
            : tr('Checking the depths…')}
      </Text>
      {(all ? lines : lines.slice(0, SHOWN)).map(({ key, at, text, where }) => (
        <Pressable
          key={key}
          style={({ pressed }) => [styles.line, pressed && styles.pressed]}
          onPress={() => onShowPlace(at)}
          accessibilityRole="button"
          accessibilityLabel={tr('{text}, {where}. Show on the map.', { text, where })}
          testID={`route-depth-${key}`}
        >
          <Text style={styles.lineText}>{text}</Text>
          <Text style={styles.where}>{where}</Text>
        </Pressable>
      ))}
      {lines.length > SHOWN ? (
        <Button kind="tonal" onPress={() => setAll(!all)} testID="route-depths-all">
          {all ? tr('Show fewer') : tr('Show all {count}', { count: lines.length })}
        </Button>
      ) : null}
      {report?.notes.map((note) => (
        <Text key={note} style={styles.note}>
          {note}
        </Text>
      ))}
      {fields ? <DraftFields depth={depth} /> : null}
      {depths.state !== 'no-draft' ? (
        <Button kind="tonal" onPress={() => setEditing(!editing)} testID="route-depths-draft">
          {editing ? tr('Done') : tr('Change draft or margin')}
        </Button>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: 8,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: theme.outlineVariant,
    padding: 12,
  },
  boxFound: { borderColor: theme.danger },
  title: { color: theme.text, fontSize: 15, fontWeight: '700' },
  line: { minHeight: 48, justifyContent: 'center' },
  pressed: { opacity: 0.6 },
  lineText: { color: theme.text, fontSize: 15, fontWeight: '600' },
  where: { color: theme.textMuted, fontSize: 13 },
  note: { color: theme.textMuted, fontSize: 13, lineHeight: 18 },
});
