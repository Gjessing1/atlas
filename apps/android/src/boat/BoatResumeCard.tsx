import { tr } from '@atlas/core';
import type { BoatRoute } from '@atlas/navigation';
import { StyleSheet, View } from 'react-native';

import { BoatButton, BoatText, useBoatColors } from './boatParts';
import { boatRouteTitle } from './boatWords';

/** "Go on to Færder?" on an idle map, after the app went away mid-trip (B21). */
export function BoatResumeCard({
  route,
  bottom,
  left,
  right,
  onResume,
  onDismiss,
}: {
  route: BoatRoute;
  bottom: number;
  left: number;
  right: number;
  onResume: () => void;
  onDismiss: () => void;
}) {
  const colors = useBoatColors();
  return (
    <View
      style={[styles.card, { bottom, left, right, backgroundColor: colors.panel }]}
      testID="boat-resume-card"
    >
      <BoatText bold size={18} lines={2}>
        {tr('Go on to {boatRouteTitle}?', { boatRouteTitle: boatRouteTitle(route) })}
      </BoatText>
      <BoatText quiet>{tr('Your boat trip was interrupted.')}</BoatText>
      <View style={styles.row}>
        <BoatButton grow onPress={onDismiss} testID="boat-resume-card-dismiss">
          {tr('No')}
        </BoatButton>
        <BoatButton grow kind="accent" onPress={onResume} testID="boat-resume-card-go">
          {tr('Go on')}
        </BoatButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { position: 'absolute', gap: 8, borderRadius: 20, padding: 16, elevation: 6 },
  row: { flexDirection: 'row', gap: 10 },
});
