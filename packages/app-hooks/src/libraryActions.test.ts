import type { TrackRecord } from '@atlas/storage';
import { expect, it } from 'vitest';
import {
  garminCourseIdOf,
  libraryPlaceActions,
  libraryTrackActions,
  libraryTrackProfile,
} from './libraryActions.js';

const track = (tags: string[], extra: Partial<TrackRecord> = {}): TrackRecord => ({
  id: 't',
  name: 'Ridge run',
  tags,
  notes: '',
  createdAt: 1,
  updatedAt: 1,
  stats: {},
  collectionId: null,
  visible: true,
  area: null,
  contentVersion: 1,
  ...extra,
});

const verbs = (actions: { verb: string }[]) => actions.map((action) => action.verb);

it('lists a place’s verbs going-somewhere first and delete last', () => {
  expect(verbs(libraryPlaceActions({ tags: [] }))).toEqual([
    'navigate',
    'move',
    'share',
    'quick-access',
    'edit',
    'delete',
  ]);
  expect(libraryPlaceActions({ tags: ['quick-access'] })[3]?.label).toBe(
    'Remove from Quick access',
  );
  expect(libraryPlaceActions({ tags: [] }).at(-1)?.danger).toBe(true);
});

it('offers a track to Garmin only when an account is connected', () => {
  const run = track(['garmin:9', 'trail_running']);
  expect(verbs(libraryTrackActions(run, { garmin: true }))).toEqual([
    'follow',
    'navigate-start',
    'plan',
    'garmin',
    'move',
    'export-gpx',
    'export-kml',
    'edit',
    'delete',
  ]);
  expect(verbs(libraryTrackActions(run, { garmin: false }))).not.toContain('garmin');
});

it('never offers a drive to Garmin, nor travel verbs on a permit area', () => {
  expect(verbs(libraryTrackActions(track(['atlas-profile:car']), { garmin: true }))).not.toContain(
    'garmin',
  );
  const boat = verbs(libraryTrackActions(track(['atlas-profile:boat']), { garmin: true }));
  expect(boat).toContain('follow');
  expect(boat).not.toContain('garmin');
  expect(boat).not.toContain('navigate-start');
  const permit = verbs(libraryTrackActions(track(['inatur permit']), { garmin: true }));
  expect(permit).toEqual(['move', 'export-gpx', 'export-kml', 'edit', 'delete']);
});

it('reads a track’s travel mode from its saved mode or its Garmin sport', () => {
  expect(libraryTrackProfile(track(['atlas-profile:bike']))).toBe('bike');
  expect(libraryTrackProfile(track(['hunt']))).toBeNull();
  expect(libraryTrackProfile(track(['garmin:1', 'trail_running']))).toBe('run');
  expect(libraryTrackProfile(track(['garmin-course:5', 'road_biking']))).toBe('bike');
  expect(libraryTrackProfile(track(['garmin:2']))).toBe('hike');
});

it('finds the Connect course a saved copy came from', () => {
  expect(garminCourseIdOf({ tags: ['garmin-course:123', 'hiking'] })).toBe('123');
  expect(garminCourseIdOf({ tags: ['garmin:123'] })).toBeNull();
});
