import { tr } from '@atlas/core';
import { StyleSheet, Text, View } from 'react-native';
import { Pressable } from '../ui/Pressable';

import { theme } from '../ui/theme';

/**
 * The map's 2D/3D switch — the web's "3D" control on the phone.
 *
 * 3D stands the buildings up from their OSM heights and tilts the camera; 2D
 * draws flat footprints. There is no terrain half here: MapLibre Native has no
 * terrain mesh (docs/ARCHITECTURE.md → 3D terrain), and a tilted hillshade is a
 * flat plane, so the phone's 3D is honestly buildings only.
 *
 * A themed 44 dp circle in the bottom-right stack, directly above locate, so
 * the map-view controls (locate, 3D, face north) live in one column.
 */
export function Map3dToggle({
  on,
  bottom,
  right,
  onPress,
}: {
  on: boolean;
  bottom: number;
  right: number;
  onPress: () => void;
}) {
  return (
    <View style={[styles.wrap, { bottom, right }]}>
      <Pressable
        style={({ pressed }) => [styles.button, on && styles.buttonOn, pressed && styles.pressed]}
        onPress={onPress}
        accessibilityRole="switch"
        accessibilityState={{ checked: on }}
        accessibilityLabel={on ? tr('Switch to 2D map') : tr('Switch to 3D view')}
        testID="map-3d-toggle"
      >
        <Text style={[styles.label, on && styles.labelOn]}>3D</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute' },
  // Same 44 pt themed circle as locate and the compass.
  button: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: theme.surface,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
  buttonOn: { backgroundColor: theme.accent },
  pressed: { opacity: 0.75, transform: [{ scale: 0.94 }] },
  label: { color: theme.icon, fontSize: 14, fontWeight: '800', letterSpacing: 0.3 },
  labelOn: { color: theme.onAccent },
});
