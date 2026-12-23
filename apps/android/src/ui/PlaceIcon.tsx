import { isLucideIconId, storedIcon } from '@atlas/core';
import { StyleSheet, Text, View } from 'react-native';

import { LucideIcon } from './LucideIcon';
import { FolderIcon } from './modeIcons';
import { theme } from './theme';

/** A place's stored icon: Lucide art in one colour, or the emoji an older place still has. */
export function PlaceIcon({
  icon,
  size,
  color = theme.onAccent,
}: {
  icon: string;
  size: number;
  /** For Lucide art; an emoji brings its own. */
  color?: string;
}) {
  const stored = storedIcon(icon);
  return 'lucide' in stored ? (
    <LucideIcon id={stored.lucide} size={size} color={color} />
  ) : (
    <Text style={{ fontSize: size * 0.85 }}>{stored.emoji}</Text>
  );
}

/** The icon on the place's own colour, as its pin on the map has it. */
export function PlaceBadge({ icon, color, size }: { icon: string; color: string; size: number }) {
  return (
    <View
      style={[
        styles.badge,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: color },
      ]}
    >
      <PlaceIcon icon={icon} size={Math.round(size * 0.56)} />
    </View>
  );
}

/** A folder's own icon, or the plain folder. */
export function FolderGlyph({
  icon,
  color = theme.icon,
  size = 22,
}: {
  icon: string | null;
  color?: string;
  size?: number;
}) {
  return isLucideIconId(icon) ? (
    <LucideIcon id={icon} color={color} size={size} />
  ) : (
    <FolderIcon color={color} size={size} />
  );
}

const styles = StyleSheet.create({ badge: { alignItems: 'center', justifyContent: 'center' } });
