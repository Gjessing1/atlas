import { tr } from '@atlas/core';
import { garminCourseIdOf, type GarminState } from '@atlas/app-hooks';
import type { TrackRecord } from '@atlas/storage';
import { useEffect, useState } from 'react';
import { Linking, Modal, StyleSheet, Text, TextInput, View } from 'react-native';

import { useSideInsets } from './insets';
import { Button, Chip } from './controls';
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
            {tr('Send “{name}” to Garmin', { name: track?.name })}
          </Text>
          {existing ? null : (
            <View style={styles.field}>
              <Text style={styles.label}>{tr('Course name')}</Text>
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
              <Text style={styles.label}>{tr('Device')}</Text>
              <View style={styles.chips}>
                {existing ? null : (
                  <Chip
                    selected={!device}
                    onPress={() => setDevice('')}
                    testID="garmin-send-connect-only"
                  >
                    {tr('Garmin Connect only')}
                  </Chip>
                )}
                {garmin.devices.map((item) => (
                  <Chip
                    selected={device === item.id}
                    key={item.id}
                    onPress={() => setDevice(item.id)}
                    testID={`garmin-send-device-${item.id}`}
                  >
                    {item.name}
                  </Chip>
                ))}
              </View>
            </View>
          ) : null}
          {existing && garmin.devices.length === 0 && !garmin.busy ? (
            <Text style={styles.muted}>
              {tr(
                'This course is already in Garmin Connect, and Garmin lists no watch to send it to.',
              )}
            </Text>
          ) : null}
          {garmin.error ? <Text style={styles.error}>{garmin.error}</Text> : null}
          {done && garmin.lastCourseUrl ? (
            <Text style={styles.muted} testID="garmin-send-result">
              {device
                ? garmin.lastCourseQueued
                  ? tr('Queued for your watch. It arrives on its next sync with Garmin Connect.')
                  : tr(
                      'Saved in Garmin Connect, but the watch did not confirm. Send it from Connect.',
                    )
                : tr('Saved in Garmin Connect.')}{' '}
              <Text
                style={styles.link}
                onPress={() => void Linking.openURL(garmin.lastCourseUrl ?? '')}
              >
                {tr('Open in Garmin Connect')}
              </Text>
            </Text>
          ) : null}
          <View style={styles.buttonRow}>
            <Button kind="tonal" onPress={onClose}>
              {done ? tr('Close') : tr('Cancel')}
            </Button>
            {done ? null : (
              <Button
                disabled={blocked}
                onPress={() => {
                  if (!track) return;
                  setSent(true);
                  void garmin.sendTrack(track, name.trim(), device || undefined);
                }}
                testID="garmin-send-submit"
              >
                {garmin.busy && sent ? tr('Sending…') : tr('Send')}
              </Button>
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
  muted: { color: theme.textMuted, opacity: 0.8 },
  error: { color: theme.danger },
  link: { color: theme.accent, fontWeight: '600' },
  buttonRow: { flexDirection: 'row', justifyContent: 'flex-end', gap: 8 },
});
