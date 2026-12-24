import {
  garminCourseLine,
  garminCourseSports,
  garminDeliveryLine,
  type GarminState,
} from '@atlas/app-hooks';
import {
  trData,
  GARMIN_COURSE_SPORTS,
  garminSportFolder,
  garminTypeLabel,
  type CollectionRevealTarget,
  tr,
} from '@atlas/core';
import { useEffect, useState } from 'react';
import { Linking, StyleSheet, Text, TextInput, View } from 'react-native';
import { Pressable } from './Pressable';
import { FilterMenu } from './FilterMenu';
import { GarminReplaceConfirm } from './GarminCourseEdit';
import { Button, Chip } from './controls';
import { theme } from './theme';

/**
 * The Garmin Connect course library: browse by sport, and per course save a copy into Atlas,
 * send it to a watch, rename it, change its sport or delete it. One course is open at a time so
 * the list stays scannable; every action reports back on the row it came from. Same shape as
 * the web panel (apps/web/src/settings/GarminCourses.tsx).
 */
export function GarminCourses({
  garmin,
  onReveal,
  onShowTrack,
  onEditRoute,
}: {
  garmin: GarminState;
  onReveal: (target: CollectionRevealTarget) => void;
  /** Close Settings and draw the saved copy on the map, framed. */
  onShowTrack: (trackId: string) => void;
  /** Reshape the course in the planner; it is replaced on Garmin from there. */
  onEditRoute: (id: string) => void;
}) {
  const [sport, setSport] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [deviceId, setDeviceId] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { courses, loadCourses, loadDevices } = garmin;

  useEffect(() => {
    if (courses === null) void loadCourses();
  }, [courses, loadCourses]);

  const sports = courses ? garminCourseSports(courses) : [];
  const shown = (courses ?? []).filter(
    (course) => sport === null || garminSportFolder(course.type) === sport,
  );
  const device = deviceId || garmin.devices[0]?.id || '';

  const open = (id: string) => {
    if (openId === id) {
      setOpenId(null);
      return;
    }
    setOpenId(id);
    setName(courses?.find((course) => course.id === id)?.name ?? '');
    setConfirmDelete(false);
    garmin.clearCourseResult();
    if (garmin.devices.length === 0) void loadDevices();
  };

  return (
    <View testID="garmin-courses">
      <View style={styles.head}>
        <Text style={styles.subheading}>
          {tr('Courses')}
          {courses ? ` · ${courses.length}` : ''}
        </Text>
        <Pressable
          onPress={() => void loadCourses()}
          disabled={garmin.busy}
          hitSlop={12}
          testID="garmin-courses-refresh"
        >
          <Text style={styles.link}>
            {garmin.busy && courses === null ? tr('Loading…') : tr('Refresh')}
          </Text>
        </Pressable>
      </View>
      {sports.length > 1 ? (
        <View style={styles.filterRow}>
          <FilterMenu
            label={tr('Sport')}
            allLabel={tr('All sports')}
            value={sport}
            options={sports.map((item) => ({
              key: item.sport,
              label: trData(item.sport),
              count: item.count,
            }))}
            onChange={setSport}
            testID="garmin-course-sport"
          />
        </View>
      ) : null}
      {courses && courses.length === 0 ? (
        <Text style={styles.muted}>
          {tr(
            'No courses in Garmin Connect yet. Plan a walking, running, hiking or cycling route and choose Send to Garmin.',
          )}
        </Text>
      ) : null}
      {garmin.replacement ? <GarminReplaceConfirm garmin={garmin} /> : null}
      <View style={shown.length > 0 ? styles.list : null}>
        {shown.map((course, index) => {
          const expanded = openId === course.id;
          const pending = garmin.pendingCourseId === course.id;
          const savedTrack = garmin.savedCourses.get(course.id);
          const onMap = garmin.coursesOnMap.has(course.id);
          const delivery = garmin.deliveries.get(course.id);
          return (
            <View key={course.id} style={[index > 0 && styles.divider, expanded && styles.rowOpen]}>
              <Pressable
                style={styles.row}
                onPress={() => open(course.id)}
                accessibilityRole="button"
                accessibilityState={{ expanded }}
                testID={`garmin-course-${course.id}`}
              >
                <View style={styles.nameLine}>
                  <Text style={styles.name} numberOfLines={1}>
                    {course.name}
                  </Text>
                  <Text style={styles.badge}>
                    {savedTrack ? tr('In Atlas') : tr('Garmin only')}
                  </Text>
                </View>
                <Text style={styles.line}>{garminCourseLine(course)}</Text>
                {/* Only a send says something; "never sent" on every row was noise. */}
                {delivery ? (
                  <Text style={styles.line}>{garminDeliveryLine(course, delivery)}</Text>
                ) : null}
              </Pressable>
              {expanded ? (
                <View style={styles.actions}>
                  <View style={styles.actionRow}>
                    {/* Seeing the course is the first thing wanted from it: save
                        the copy if there is none yet, then draw and frame it.
                        Opening Collections alone left the line unseen. */}
                    <Button
                      disabled={pending}
                      onPress={() => {
                        if (savedTrack) {
                          void garmin
                            .setCourseVisible(course.id, true)
                            .then(() => onShowTrack(savedTrack));
                        } else
                          void garmin.saveCourse(course.id).then((id) => {
                            if (id) onShowTrack(id);
                          });
                      }}
                      testID="garmin-course-show"
                    >
                      {savedTrack ? tr('Show on map') : tr('Save & show on map')}
                    </Button>
                    {savedTrack ? (
                      <Button
                        kind="tonal"
                        disabled={!onMap}
                        onPress={() => void garmin.setCourseVisible(course.id, false)}
                        testID="garmin-course-hide"
                      >
                        {tr('Hide from map')}
                      </Button>
                    ) : null}
                    {savedTrack ? (
                      <Button
                        kind="tonal"
                        onPress={() => onReveal({ kind: 'track', id: savedTrack })}
                        testID="garmin-course-reveal"
                      >
                        {tr('In Collections')}
                      </Button>
                    ) : null}
                    <Button
                      kind="tonal"
                      disabled={pending}
                      onPress={() => onEditRoute(course.id)}
                      testID="garmin-course-edit-route"
                    >
                      {tr('Edit route')}
                    </Button>
                    {garmin.devices.length > 0 ? (
                      <Button
                        kind="tonal"
                        disabled={pending}
                        onPress={() => void garmin.sendCourse(course.id, device)}
                        testID="garmin-course-send"
                      >
                        {tr('Send to ')}
                        {garmin.devices.find((item) => item.id === device)?.name ?? 'watch'}
                      </Button>
                    ) : null}
                  </View>
                  {garmin.devices.length > 1 ? (
                    <View style={styles.chips}>
                      {garmin.devices.map((item) => (
                        <Chip
                          selected={item.id === device}
                          key={item.id}
                          onPress={() => setDeviceId(item.id)}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: item.id === device }}
                        >
                          {item.name}
                        </Chip>
                      ))}
                    </View>
                  ) : null}
                  <Text style={styles.label}>{tr('Name')}</Text>
                  <View style={styles.actionRow}>
                    <TextInput
                      style={styles.input}
                      value={name}
                      maxLength={100}
                      onChangeText={setName}
                      onSubmitEditing={() => void garmin.renameCourse(course.id, name)}
                      testID="garmin-course-name"
                    />
                    <Button
                      kind="tonal"
                      disabled={pending || !name.trim() || name.trim() === course.name}
                      onPress={() => void garmin.renameCourse(course.id, name)}
                      testID="garmin-course-rename"
                    >
                      {tr('Rename')}
                    </Button>
                  </View>
                  <Text style={styles.label}>{tr('Sport')}</Text>
                  <View style={styles.chips}>
                    {GARMIN_COURSE_SPORTS.map((key) => {
                      const on = course.type === key;
                      return (
                        <Chip
                          selected={on}
                          key={key}
                          disabled={pending || on}
                          onPress={() => void garmin.setCourseSport(course.id, key)}
                          accessibilityRole="radio"
                          accessibilityState={{ checked: on, disabled: pending }}
                        >
                          {garminTypeLabel(key)}
                        </Chip>
                      );
                    })}
                  </View>
                  {confirmDelete ? (
                    <View style={styles.confirm}>
                      <Text style={styles.confirmText}>
                        {tr('Delete “{name}” from Garmin Connect? This can’t be undone.', {
                          name: course.name,
                        })}
                        {savedTrack ? tr(' Your copy in Atlas stays.') : ''}
                        {tr(
                          ' A copy already on your watch may stay there after sync. Remove it on the watch too.',
                        )}
                      </Text>
                      <View style={styles.actionRow}>
                        <Button
                          kind="danger"
                          disabled={pending}
                          onPress={() =>
                            void garmin.deleteCourse(course.id).then((deleted) => {
                              if (deleted) {
                                setOpenId(null);
                                setConfirmDelete(false);
                              }
                            })
                          }
                          testID="garmin-course-delete-confirm"
                        >
                          {pending ? tr('Deleting…') : tr('Delete')}
                        </Button>
                        <Button kind="tonal" onPress={() => setConfirmDelete(false)}>
                          {tr('Keep')}
                        </Button>
                      </View>
                    </View>
                  ) : (
                    <View style={[styles.actionRow, styles.foot]}>
                      <Pressable
                        hitSlop={12}
                        onPress={() =>
                          void Linking.openURL(
                            `https://connect.garmin.com/modern/course/${course.id}`,
                          )
                        }
                      >
                        <Text style={styles.link}>{tr('Open in Garmin Connect')}</Text>
                      </Pressable>
                      <Pressable
                        hitSlop={12}
                        disabled={pending}
                        onPress={() => setConfirmDelete(true)}
                        testID="garmin-course-delete"
                      >
                        <Text style={styles.dangerLink}>{tr('Delete…')}</Text>
                      </Pressable>
                    </View>
                  )}
                  {pending && !confirmDelete ? (
                    <Text style={styles.muted}>{tr('Working…')}</Text>
                  ) : null}
                  {!pending && garmin.courseNotice ? (
                    <Text style={styles.muted}>{garmin.courseNotice}</Text>
                  ) : null}
                  {!pending && garmin.courseError ? (
                    <Text style={styles.error}>{garmin.courseError}</Text>
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
      {/* A deleted course takes its row with it, so its confirmation lands here. */}
      {openId === null && garmin.courseNotice ? (
        <Text style={styles.muted}>{garmin.courseNotice}</Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  subheading: {
    fontSize: 13,
    fontWeight: '600',
    color: theme.text,
    marginTop: 12,
    marginBottom: 6,
  },
  link: { color: theme.accent, fontWeight: '600', marginTop: 6 },
  dangerLink: { color: theme.danger, fontWeight: '600' },
  muted: { fontSize: 13, color: theme.textMuted, marginTop: 6, opacity: 0.75 },
  error: { fontSize: 13, color: theme.danger, marginTop: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  filterRow: { flexDirection: 'row', marginBottom: 8 },
  list: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: theme.border,
    borderRadius: 10,
    overflow: 'hidden',
  },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: theme.border },
  rowOpen: { backgroundColor: theme.surfaceMuted },
  row: { minHeight: 52, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8 },
  nameLine: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  name: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: theme.text },
  badge: {
    paddingHorizontal: 7,
    borderRadius: 9,
    overflow: 'hidden',
    backgroundColor: theme.accentFaint,
    color: theme.accent,
    fontSize: 11,
    fontWeight: '700',
  },
  line: { fontSize: 12, color: theme.textMuted, opacity: 0.75, marginTop: 2 },
  actions: { paddingHorizontal: 12, paddingBottom: 12 },
  actionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  label: { fontSize: 12, color: theme.textMuted, opacity: 0.75, marginTop: 12, marginBottom: 4 },
  input: {
    flex: 1,
    minWidth: 160,
    minHeight: 48,
    borderWidth: 1,
    borderColor: theme.border,
    color: theme.text,
    borderRadius: 8,
    paddingHorizontal: 12,
    fontSize: 15,
  },
  foot: { justifyContent: 'space-between', marginTop: 14 },
  confirm: {
    marginTop: 14,
    padding: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.danger,
  },
  confirmText: { color: theme.text, fontSize: 14, marginBottom: 8 },
});
