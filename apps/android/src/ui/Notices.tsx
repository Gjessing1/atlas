import { tr } from '@atlas/core';
import { StyleSheet, Text, View } from 'react-native';

import type { UserData } from '../useUserData';
import type { ScreenInsets } from './insets';
import { Pressable } from './Pressable';
import { theme } from './theme';

/** What storage has to say: it could not open, a write failed, or a delete can be undone. */
export function Notices({ data, insets }: { data: UserData; insets: ScreenInsets }) {
  const { writeError, clearWriteError, undoable, clearUndoable } = data;
  const place = {
    top: insets.top + 60,
    left: insets.side.left + 12,
    right: insets.side.right + 12,
  };
  return (
    <>
      {data.status === 'error' ? (
        <View style={[styles.banner, place]}>
          <Text style={styles.bannerText}>
            {tr('Storage unavailable: {error}', { error: data.error })}
          </Text>
        </View>
      ) : null}
      {writeError ? (
        <Pressable
          style={[styles.banner, place]}
          onPress={clearWriteError}
          testID="write-error-banner"
        >
          <Text style={styles.bannerText}>
            {tr('{writeError} — the change was not saved.', { writeError })}
          </Text>
        </Pressable>
      ) : null}
      {/* Undo a delete. Not danger-coloured: nothing is wrong, and the
          banner sits below the write-error one so a failed write — which
          the user does need to act on — is never the thing that moves. */}
      {undoable ? (
        <View
          style={[
            styles.banner,
            styles.undoBanner,
            place,
            { top: place.top + (writeError ? 48 : 0) },
          ]}
          testID="undo-banner"
        >
          <Text style={[styles.bannerText, styles.undoText]} numberOfLines={2}>
            {undoable.message}
          </Text>
          <Pressable onPress={() => void undoable.undo()} hitSlop={8} testID="undo-action">
            <Text style={styles.undoAction}>{tr('Undo')}</Text>
          </Pressable>
          <Pressable
            onPress={clearUndoable}
            hitSlop={8}
            accessibilityLabel={tr('Dismiss')}
            testID="undo-dismiss"
          >
            <Text style={styles.undoDismiss}>✕</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  banner: {
    position: 'absolute',
    top: 100,
    backgroundColor: theme.danger,
    borderRadius: 8,
    padding: 10,
  },
  bannerText: { color: theme.onAccent },
  // Fixed slate, matching web's undo toast — a theme-following surface would
  // have to carry a theme-following text colour, and the banner's own white
  // text would then vanish into it in dark mode.
  undoBanner: {
    backgroundColor: '#26313a',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  undoText: { flexShrink: 1, flexGrow: 1 },
  undoAction: { color: '#7cc4ff', fontWeight: '700' },
  undoDismiss: { color: theme.onAccent, fontWeight: '700' },
});
