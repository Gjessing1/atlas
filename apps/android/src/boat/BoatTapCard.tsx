import { fmtCoordsDdm, identifyCardGroups, tr } from '@atlas/core';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { DestinationTarget } from '../ui/DestinationCard';
import { Glyph } from '../ui/LucideIcon';
import { BoatButton, BoatIconButton, BoatText, useBoatColors } from './boatParts';

/**
 * What a tapped spot on the chart is, over a map that keeps following the boat. Its
 * one action is to steer there: the full card's would cover the speed, and at the
 * helm nobody saves places or looks at photos.
 */
export function BoatTapCard({
  target,
  maxHeight,
  onSteer,
  onClose,
}: {
  target: DestinationTarget;
  maxHeight: number;
  /** Make this the point steered for. */
  onSteer: () => void;
  onClose: () => void;
}) {
  const colors = useBoatColors();
  const groups = identifyCardGroups(target.identify ?? []);
  const position = fmtCoordsDdm(target);
  return (
    <View
      style={[styles.card, { backgroundColor: colors.panel, maxHeight }]}
      testID="boat-tap-card"
    >
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <BoatText bold size={18} lines={2}>
          {target.unnamed ? position : target.name}
        </BoatText>
        {target.unnamed ? null : <BoatText quiet>{position}</BoatText>}
        {target.detail ? <BoatText quiet>{target.detail}</BoatText> : null}
        {groups.map((group, index) => (
          <View key={`${group.title}-${index}`} style={styles.group}>
            <BoatText bold>
              {group.distance ? `${group.title} · ${group.distance}` : group.title}
            </BoatText>
            {group.rows.map(([key, value]) => (
              <BoatText key={key}>{`${key}: ${value}`}</BoatText>
            ))}
            {group.note ? (
              <BoatText quiet size={14}>
                {group.note}
              </BoatText>
            ) : null}
          </View>
        ))}
      </ScrollView>
      <View style={styles.actions}>
        <BoatIconButton label={tr('Close')} onPress={onClose} testID="boat-tap-close">
          <Glyph name="x" size={28} color={colors.ink} />
        </BoatIconButton>
        <BoatButton onPress={onSteer} testID="boat-tap-steer">
          {tr('Steer here')}
        </BoatButton>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    borderRadius: 20,
    padding: 12,
    elevation: 6,
  },
  scroll: { flex: 1, flexGrow: 1 },
  content: { gap: 4, paddingBottom: 4 },
  group: { marginTop: 6 },
  actions: { alignItems: 'flex-end', gap: 8 },
});
