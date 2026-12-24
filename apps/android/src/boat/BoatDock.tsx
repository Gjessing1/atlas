import type { ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';

import type { BoatViewport } from './boatViewport';
import { useBoatColors } from './boatParts';

/**
 * The panel of the boat screen: along the bottom in portrait, down the side in
 * landscape. It is no draggable sheet, because a swipe at the helm must not hide
 * the speed. What does not fit scrolls between a head and buttons that stay.
 */
export function BoatDock({
  viewport,
  bottomInset,
  onHeight,
  head,
  children,
  footer,
  testID,
}: {
  viewport: BoatViewport;
  bottomInset: number;
  /** The panel's whole height, so that the map can stay clear of it. */
  onHeight: (height: number) => void;
  head?: ReactNode;
  children?: ReactNode;
  footer: ReactNode;
  testID: string;
}) {
  const colors = useBoatColors();
  const { dock, landscape } = viewport;
  return (
    <View
      style={[
        styles.dock,
        landscape ? styles.side : styles.bottom,
        {
          left: dock.left,
          width: dock.width,
          top: dock.top,
          bottom: dock.bottom,
          maxHeight: dock.maxHeight,
          backgroundColor: colors.panel,
          paddingBottom: landscape ? 12 : bottomInset + 10,
        },
      ]}
      onLayout={(event) => onHeight(Math.round(event.nativeEvent.layout.height))}
      testID={testID}
    >
      {head}
      {children ? (
        <ScrollView
          style={landscape ? styles.fill : styles.shrink}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          alwaysBounceVertical={false}
          testID={`${testID}-scroll`}
        >
          {children}
        </ScrollView>
      ) : landscape ? (
        <View style={styles.fill} />
      ) : null}
      <View style={styles.footer}>{footer}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  dock: { position: 'absolute', paddingHorizontal: 16, paddingTop: 12, gap: 10, elevation: 8 },
  bottom: { borderTopLeftRadius: 24, borderTopRightRadius: 24 },
  side: { borderRadius: 24 },
  shrink: { flexGrow: 0, flexShrink: 1 },
  fill: { flex: 1 },
  content: { gap: 10 },
  footer: { flexDirection: 'row', alignItems: 'center', gap: 10 },
});
