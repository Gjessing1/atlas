import { tr } from '@atlas/core';
import { garminResendDevice, isCourseProfile, type GarminState } from '@atlas/app-hooks';
import type { RoutePath, RoutingProfile } from '@atlas/routing';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Chip } from './controls';
import { theme } from './theme';

/**
 * Shown in the planner while a Garmin course is being reshaped: the edit replaces the course on
 * Garmin (create the new one, then — after a confirm — delete the old) and goes back to the
 * watch it was last sent to. Same flow as apps/web/src/settings/GarminCourseEdit.tsx.
 */
export function GarminCourseEditBar({
  garmin,
  path,
  profile,
}: {
  garmin: GarminState;
  path: RoutePath | null;
  profile: RoutingProfile;
}) {
  const edit = garmin.courseEdit;
  const [deviceId, setDeviceId] = useState('');
  const resendTo = edit ? garminResendDevice(garmin.deliveries.get(edit.id), garmin.devices) : '';
  useEffect(() => setDeviceId(resendTo), [resendTo, edit?.id]);
  if (!edit) return null;
  const pending = garmin.pendingCourseId === edit.id;
  const disabled = !path || pending || !isCourseProfile(profile);
  const targets = [{ id: '', name: tr('Connect only') }, ...garmin.devices];
  return (
    <View style={styles.box} testID="garmin-course-edit">
      <Text style={styles.text}>
        {tr('Editing Garmin course ')}
        <Text style={styles.strong}>“{edit.name}”</Text>
        {tr(
          '. Reshape it on the map, then create a replacement in Garmin Connect. The old course stays until you choose to delete it.',
        )}
      </Text>
      {garmin.devices.length > 0 ? (
        <View style={styles.row}>
          {targets.map((item) => (
            <Chip
              selected={item.id === deviceId}
              key={item.id || 'none'}
              onPress={() => setDeviceId(item.id)}
              accessibilityRole="radio"
              accessibilityState={{ checked: item.id === deviceId }}
            >
              {item.name}
            </Chip>
          ))}
        </View>
      ) : null}
      <View style={styles.row}>
        <Button
          disabled={disabled}
          onPress={() => path && void garmin.replaceCourse(path, profile, deviceId || undefined)}
          testID="garmin-course-update"
        >
          {pending ? tr('Creating…') : tr('Create replacement on Garmin')}
        </Button>
        <Button
          kind="tonal"
          disabled={pending}
          onPress={garmin.cancelCourseEdit}
          testID="garmin-course-edit-stop"
        >
          {tr('Stop editing')}
        </Button>
      </View>
      {!isCourseProfile(profile) ? (
        <Text style={styles.muted}>
          {tr('Garmin courses need a walking, running, hiking or cycling plan.')}
        </Text>
      ) : null}
      {!pending && garmin.courseError ? (
        <Text style={styles.error}>{garmin.courseError}</Text>
      ) : null}
    </View>
  );
}

/** The second half of a replacement: the old course goes only when the user says so. */
export function GarminReplaceConfirm({ garmin }: { garmin: GarminState }) {
  const done = garmin.replacement;
  // Once this asked, its answer (Delete / Keep both) is reported where the question was.
  const [asked, setAsked] = useState(false);
  useEffect(() => {
    if (done) setAsked(true);
  }, [done]);
  if (!done) {
    return asked && garmin.courseNotice ? (
      <Text style={styles.muted}>{garmin.courseNotice}</Text>
    ) : null;
  }
  const pending = garmin.pendingCourseId === done.oldId;
  return (
    <View style={[styles.box, styles.confirm]} testID="garmin-replace-confirm">
      <Text style={styles.text}>
        {tr('A replacement for “{name}” was created in Garmin Connect', { name: done.name })}
        {done.queuedTo ? tr(' and queued for {queuedTo}', { queuedTo: done.queuedTo }) : ''}
        {tr(
          '. Delete the old Connect course? A copy already on your watch may stay there after sync. Remove the old course on the watch too.',
        )}
      </Text>
      <View style={styles.row}>
        <Button
          kind="danger"
          disabled={pending}
          onPress={() => void garmin.deleteReplacedCourse()}
          testID="garmin-replace-delete"
        >
          {pending ? tr('Deleting…') : tr('Delete old version')}
        </Button>
        <Button
          kind="tonal"
          disabled={pending}
          onPress={garmin.keepReplacedCourse}
          testID="garmin-replace-keep"
        >
          {tr('Keep both')}
        </Button>
      </View>
      {!pending && garmin.courseError ? (
        <Text style={styles.error}>{garmin.courseError}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    gap: 8,
    padding: 10,
    marginVertical: 6,
    borderRadius: 8,
    backgroundColor: theme.surfaceMuted,
  },
  confirm: { borderWidth: 1, borderColor: theme.danger },
  text: { fontSize: 14, color: theme.text },
  strong: { fontWeight: '700' },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  muted: { fontSize: 13, color: theme.textMuted, opacity: 0.75 },
  error: { fontSize: 13, color: theme.danger },
});
