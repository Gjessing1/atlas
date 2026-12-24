import { StyleSheet, Text, View } from 'react-native';

import { theme } from '../ui/theme';

/** What the sea layers cannot show right now, so blank water does not read as safe. */
export function SeaGaps({
  gaps,
  top,
  left,
  right,
}: {
  gaps: readonly string[];
  top: number;
  left: number;
  right: number;
}) {
  if (gaps.length === 0) return null;
  return (
    <View
      style={[styles.pill, { top, left, right }]}
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      testID="sea-gaps"
    >
      {gaps.map((gap) => (
        <Text key={gap} style={styles.text}>
          {gap}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  pill: {
    position: 'absolute',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: theme.surfaceOverlay,
    elevation: 3,
  },
  text: { color: theme.text, fontSize: 12 },
});
