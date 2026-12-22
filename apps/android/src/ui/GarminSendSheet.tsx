import { garminCourseIdOf, type GarminState } from '@atlas/app-hooks';
import type { TrackRecord } from '@atlas/storage';
import { useEffect, useState } from 'react';
import { Linking, Modal, StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from './Pressable';

import { useSideInsets } from './insets';
import { theme } from './theme';

/**
 * Send to Garmin from a library row (the web sidebar's GarminSendDialog): a course name and,
 * when Garmin lists any, the watch to queue it for. A saved copy of a Garmin course is already
 * in Connect, so it only asks for the watch — uploading it again would leave a duplicate.
 */
export function GarminSendSheet({
  track,
  garmin,
  onClose,
}: {
  track: TrackRecord | null;
  garmin: GarminState;
  onClose: () => void;
}) {
  const side = useSideInsets();
  const existing = track ? garminCourseIdOf(track) !== null : false;
  const [name, setName] = useState('');
  const [device, setDevice] = useState('');
  const [sent, setSent] = useState(false);
  const { clearCourseResult, loadDevices } = garmin;
  useEffect(() => {
    if (!track) return;
    setName(track.name);
    setDevice('');
    setSent(false);
    clearCourseResult();
    void loadDevices();
  }, [track, clearCourseResult, loadDevices]);
  const done = sent && !garmin.busy && !garmin.error;
  const blocked = garmin.busy || (existing ? !device : !name.trim());
  return (
    <Modal visible={track !== null} animationType="fade" transparent onRequestClose={onClose}>
      <View
        style={[styles.backdrop, { paddingLeft: 24 + side.left, paddingRight: 24 + side.right }]}
      >
        <View style={styles.card} testID="garmin-send-sheet">
          <Text style={styles.title} numberOfLines={2}>
            Send “{track?.name}” to Garmin
          </Text>
          {existing ? null : (
            <View style={styles.field}>
              <Text style={styles.label}>Course name</Text>
              <TextInput
                style={styles.input}
                value={name}
                onChangeText={setName}
                testID="garmin-send-name"
              />
            </View>
          )}
          {garmin.devices.length > 0 ? (
            <View style={styles.field}>
              <Text style={styles.label}>Device</Text>
              <View style={styles.chips}>
                {existing ? null : (
                  <Pressable
                    style={[styles.chip, !device && styles.chipOn]}
                    onPress={() => setDevice('')}
                    testID="garmin-send-connect-only"
                  >
                    <Text style={styles.chipText}>Garmin Connect only</Text>
                  </Pressable>
                )}
                {garmin.devices.map((item) => (
                  <Pressable
                    key={item.id}
                    style={[styles.chip, device === item.id && styles.chipOn]}
                    onPress={() => setDevice(item.id)}
                    testID={`garmin-send-device-${item.id}`}
                  >
                    <Text style={styles.chipText}>{item.name}</Text>
                  </Pressable>
                ))}
              </View>
            </View>
          ) : null}
          {existing && garmin.devices.length === 0 && !garmin.busy ? (
            <Text style={styles.muted}>
              This course is already in Garmin Connect, and Garmin lists no watch to send it to.
            </Text>
          ) : null}
          {garmin.error ? <Text style={styles.error}>{garmin.error}</Text> : null}
          {done && garmin.lastCourseUrl ? (
            <Text style={styles.muted} testID="garmin-send-result">
              {device
                ? garmin.lastCourseQueued
                  ? 'Queued for your watch. It arrives on its next sync with Garmin Connect.'
                  : 'Saved in Garmin Connect, but the watch did not confirm. Send it from Connect.'
                : 'Saved in Garmin Connect.'}{' '}
              <Text
                style={styles.link}
                onPress={() => void Linking.openURL(garmin.lastCourseUrl ?? '')}
              >
                Open in Garmin Connect
              </Text>
            </Text>
          ) : null}
          <View style={styles.buttonRow}>
            <Pressable style={[styles.button, styles.buttonQuiet]} onPress={onClose}>
              <Text style={styles.buttonQuietText}>{done ? 'Close' : 'Cancel'}</Text>
            </Pressable>
            {done ? null : (
              <Pressable
                style={[styles.button, blocked && styles.buttonOff]}
                disabled={blocked}
                onPress={() => {
                  if (!track) return;
                  setSent(true);
                  void garmin.sendTrack(track, name.trim(), device || undefined);
                }}
                testID="garmin-send-submit"
              >
                <Text style={styles.buttonText}>{garmin.busy && sent ? 'Sending…' : 'Send'}</Text>
              </Pressable>
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  card: {
    alignSelf: 'stretch',
    backgroundColor: theme.surface,
    borderRadius: 14,
    padding: 18,
    gap: 12,
  },
  title: { fontSize: 16, fontWeight: '700', color: theme.text },
  field: { gap: 6 },
  label: { fontSize: 13, color: theme.textMuted, opacity: 0.75 },
  input: {
    borderWidth: 1,
    borderColor: theme.border,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 16,
    color: theme.text,
  },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    minHeight: 48,
    justifyContent: 'center',
    paddingHorizontal: 12,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: theme.border,
  },
  chipOn: { borderColor: theme.accent, backgroundColor: theme.accentFaint },
  chipText: { color: theme.text },
  muted: { color: theme.textMuted, opacity: 0.8 },
  error: { color: theme.danger },
  link: { color: theme.accent, fontWeight: '600' },
  buttonRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
  button: {
    backgroundColor: theme.accent,
    borderRadius: 8,
    paddingHorizontal: 18,
    paddingVertical: 10,
  },
  buttonOff: { opacity: 0.5 },
  buttonText: { color: theme.onAccent, fontWeight: '600' },
  buttonQuiet: { backgroundColor: theme.surfaceMuted },
  buttonQuietText: { color: theme.text, fontWeight: '600' },
});
