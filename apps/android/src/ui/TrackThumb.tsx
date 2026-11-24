import { garminSportIcon } from '@atlas/core';
import { trackThumbnailPath, type TrackDigest } from '@atlas/gpx';
import { StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { theme } from './theme';

const SIZE = 40;

/**
 * A track row's leading tile: the shape of the line, north up, with its sport as a badge —
 * runs that share a sport and a distance are told apart by shape at a glance. Until the
 * track's digest has been computed (or when it has no geometry) the tile is the sport alone.
 * A track with no sport gets no badge. Same drawing as web's `TrackThumb`, from the same
 * shared path.
 */
export function TrackThumb({
  digest,
  sport,
  testID,
}: {
  digest: TrackDigest | undefined;
  sport: string | null;
  /** Set on the drawn tile only, so a test waiting for it waits for the line. */
  testID?: string;
}) {
  if (!digest)
    return (
      <View style={styles.tile}>
        <Text style={styles.icon}>{garminSportIcon(sport)}</Text>
      </View>
    );
  const path = trackThumbnailPath(digest, SIZE, 6);
  const start = /^M([\d.]+) ([\d.]+)/.exec(path);
  return (
    <View style={styles.tile} testID={testID}>
      <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <Path
          d={path}
          fill="none"
          stroke={theme.accent}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        {start ? (
          <Circle cx={Number(start[1])} cy={Number(start[2])} r={2.6} fill={theme.accent} />
        ) : null}
      </Svg>
      {sport ? (
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{garminSportIcon(sport)}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: SIZE,
    height: SIZE,
    borderRadius: 9,
    backgroundColor: theme.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  icon: { fontSize: 18, color: theme.textMuted },
  badge: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    borderRadius: 7,
    paddingHorizontal: 1,
    backgroundColor: theme.surface,
  },
  badgeText: { fontSize: 11, color: theme.textMuted },
});
