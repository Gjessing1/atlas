import { tr } from '@atlas/core';
import { StyleSheet, Text, View } from 'react-native';

import type { TileSource } from '../map/useTileSource';
import { CloudOffIcon, CrosshairIcon } from './icons';
import { Pressable } from './Pressable';
import { theme } from './theme';

/** Recentre on the current position, at the bottom right. */
export function LocateButton({
  bottom,
  right,
  onPress,
}: {
  bottom: number;
  right: number;
  onPress: () => void;
}) {
  return (
    <View style={[styles.locateWrap, { bottom, right }]}>
      {/* Press feedback (dim + shrink) so the tap visibly registers — the
          fix can take a second to arrive and the button looked dead until
          the camera moved. */}
      <Pressable
        style={({ pressed }) => [styles.roundButton, pressed && styles.roundButtonPressed]}
        onPress={onPress}
        accessibilityLabel={tr('My location')}
        hitSlop={2}
        testID="locate"
      >
        <CrosshairIcon />
      </Pressable>
    </View>
  );
}

/**
 * Says that the map is coming from disk. When the server has
 * since rebuilt that region it also says *that*, because otherwise a
 * months-old download keeps drawing months-old data and the reader
 * blames the app rather than the pack. Settings does the updating.
 */
export function OfflineBadge({
  tiles,
  stale,
  position,
}: {
  tiles: TileSource;
  stale: boolean;
  /** Where the map credits stand; the badge takes the cell beside them. */
  position: { top: number; left: number };
}) {
  return (
    // The native attribution/contributions button occupies the first cell
    // of this top-left grid; offline status owns the second. A shared row
    // prevents the two independent renderers from overlapping.
    <View style={[styles.topLeftStatusGrid, position]} pointerEvents="box-none">
      <View style={styles.attributionCell} pointerEvents="none" />
      <View
        style={[styles.offlineBadge, stale && styles.offlineBadgeStale]}
        accessibilityLabel={
          tr('Offline map') +
          (tiles.coveringPack ? `: ${tiles.coveringPack.manifest.name}` : '') +
          (stale ? tr(' · update available in Settings') : '')
        }
        testID="offline-badge"
      >
        <CloudOffIcon color={stale ? theme.warning : undefined} />
        {stale ? <Text style={styles.offlineBadgeStaleText}>{tr('Update')}</Text> : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  locateWrap: { position: 'absolute' },
  roundButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.surface,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  roundButtonPressed: { backgroundColor: theme.surfaceActive, transform: [{ scale: 0.9 }] },
  topLeftStatusGrid: {
    position: 'absolute',
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  attributionCell: { width: 32, height: 32 },
  offlineBadge: {
    backgroundColor: theme.surfaceOverlay,
    borderRadius: 15,
    width: 30,
    height: 30,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 2,
  },
  // Wider when it has a word to say, so the glyph is not squeezed by the label.
  offlineBadgeStale: {
    flexDirection: 'row',
    gap: 5,
    width: 'auto',
    paddingHorizontal: 9,
    borderWidth: 1,
    borderColor: theme.warning,
  },
  offlineBadgeStaleText: { color: theme.warning, fontSize: 11, fontWeight: '800' },
});
