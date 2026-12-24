import { isLucideIconId, type LucideIconId, tr } from '@atlas/core';
import type { CollectionRecord } from '@atlas/storage';
import { StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from './BottomSheet';
import { Button } from './controls';
import { Glyph } from './LucideIcon';
import { LucideIconPicker } from './LucideIconPicker';
import { useCardColors } from './PlaceCardParts';
import { Pressable } from './Pressable';
import { theme } from './theme';

/** Give a folder an icon of its own, or put the plain folder back. */
export function FolderIconSheet({
  folder,
  recent,
  onPick,
  onClose,
  bottomInset = 0,
}: {
  folder: CollectionRecord;
  recent: readonly LucideIconId[];
  onPick: (icon: LucideIconId | null) => void;
  onClose: () => void;
  bottomInset?: number;
}) {
  const colors = useCardColors();
  const value = isLucideIconId(folder.icon) ? folder.icon : null;
  const pick = (icon: LucideIconId | null) => {
    onPick(icon);
    onClose();
  };
  return (
    <BottomSheet
      visible
      onClose={onClose}
      initialSnap="full"
      bottomInset={bottomInset}
      testID="folder-icon-sheet"
    >
      <View style={styles.header}>
        <Text style={styles.title} accessibilityRole="header" numberOfLines={1}>
          {tr('Icon for {name}', { name: folder.name })}
        </Text>
        <Pressable style={styles.close} onPress={onClose} accessibilityLabel={tr('Close')}>
          <Glyph name="x" size={24} color={colors.onSurfaceVariant} />
        </Pressable>
      </View>
      <LucideIconPicker value={value} recent={recent} onPick={pick} testID="folder-icon" />
      {value ? (
        <Button
          kind="tonal"
          style={styles.plain}
          onPress={() => pick(null)}
          testID="folder-icon-none"
        >
          {tr('Use the plain folder')}
        </Button>
      ) : null}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  header: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 20, fontWeight: '700', color: theme.text },
  close: {
    width: 48,
    height: 48,
    marginRight: -12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plain: { marginTop: 8 },
});
