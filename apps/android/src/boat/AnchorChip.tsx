import { tr } from '@atlas/core';
import { StyleSheet, Text } from 'react-native';

import { LucideIcon } from '../ui/LucideIcon';
import { Pressable } from '../ui/Pressable';
import { BIG_TEXT_SCALE, BOAT_TOUCH, useBoatColors } from './boatParts';
import { anchorChipText } from './boatWords';
import type { AnchorWatchView } from './useAnchorWatch';

/** The map says that a watch is on, wherever in the app the map is shown (B18). */
export function AnchorChip({ anchor }: { anchor: AnchorWatchView }) {
  const colors = useBoatColors();
  const { status, words } = anchor;
  if (!status || !words) return null;
  const alarm = words.level === 'alarm';
  const ink = alarm ? '#ffffff' : colors.ink;
  const text = anchorChipText(status, anchor.nowMs);
  return (
    <Pressable
      onPress={anchor.show}
      accessibilityLabel={tr('{text}. Open.', { text })}
      testID="anchor-chip"
      style={({ pressed }) => [
        styles.chip,
        { backgroundColor: alarm ? colors.danger : colors.panel },
        pressed && styles.pressed,
      ]}
    >
      <LucideIcon id="anchor" size={22} color={ink} />
      <Text
        style={[styles.text, { color: ink }]}
        maxFontSizeMultiplier={BIG_TEXT_SCALE}
        numberOfLines={2}
      >
        {text}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: BOAT_TOUCH,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 8,
    elevation: 5,
  },
  text: { flexShrink: 1, fontSize: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  pressed: { opacity: 0.7 },
});
