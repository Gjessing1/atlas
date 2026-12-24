import { tr } from '@atlas/core';
import { useTransferStatus, type TransferMonitor } from '@atlas/app-hooks';
import { StyleSheet, Text, View } from 'react-native';

import { Pressable } from './Pressable';
import { theme } from './theme';

/** The import or export under way: what it is reading, how far along, and Cancel. */
export function TransferProgress({ transfer }: { transfer: TransferMonitor }) {
  const status = useTransferStatus(transfer);
  if (!status) return null;
  const percent = Math.floor(status.fraction * 100);
  return (
    <View style={styles.row} testID="transfer-progress">
      <View style={styles.body}>
        <Text style={styles.label} numberOfLines={1}>
          {status.label} · {percent}%
        </Text>
        <View
          style={styles.track}
          accessibilityRole="progressbar"
          accessibilityLabel={
            status.kind === 'import' ? tr('Import progress') : tr('Export progress')
          }
          accessibilityValue={{ min: 0, max: 100, now: percent }}
        >
          <View style={[styles.fill, { width: `${percent}%` }]} />
        </View>
      </View>
      <Pressable
        style={[styles.cancel, status.cancellable ? null : styles.disabled]}
        disabled={!status.cancellable}
        onPress={transfer.cancel}
        testID="transfer-cancel"
      >
        <Text style={styles.cancelText}>{tr('Cancel')}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, marginVertical: 8 },
  body: { flex: 1, gap: 6 },
  label: { fontSize: 13, color: theme.text },
  track: { height: 4, borderRadius: 2, backgroundColor: theme.surfaceMuted, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: theme.accent },
  cancel: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 },
  disabled: { opacity: 0.5 },
  cancelText: { color: theme.accent, fontWeight: '600' },
});
