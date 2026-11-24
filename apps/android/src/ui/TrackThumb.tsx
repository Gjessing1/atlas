import { trackThumbnailPath, type TrackDigest } from '@atlas/gpx';
import { StyleSheet, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { theme } from './theme';

const SIZE = 40;

/**
 * A track row's leading tile: the outline of the whole track, north up and nothing drawn over
 * it, so runs that share a sport and a distance are told apart by shape at a glance. The row's
 * text already names the sport. Until the track's digest has been computed (or when it has no
 * geometry) the tile stays empty rather than standing in with something that is not the track.
 * Same drawing as web's `TrackThumb`, from the same shared path.
 */
export function TrackThumb({
  digest,
  testID,
}: {
  digest: TrackDigest | undefined;
  /** Set on the drawn tile only, so a test waiting for it waits for the line. */
  testID?: string;
}) {
  if (!digest) return <View style={styles.tile} />;
  return (
    <View style={styles.tile} testID={testID}>
      <Svg width={SIZE} height={SIZE} viewBox={`0 0 ${SIZE} ${SIZE}`}>
        <Path
          d={trackThumbnailPath(digest, SIZE, 5)}
          fill="none"
          stroke={theme.accent}
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {
    width: SIZE,
    height: SIZE,
    borderRadius: 9,
    backgroundColor: theme.surfaceMuted,
  },
});
