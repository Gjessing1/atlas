import { GARMIN_COURSE_TAG, garminTypeTag, type LatLng, tr } from '@atlas/core';
import { computeTrackDigest, type TrackData, type TrackDigest } from '@atlas/gpx';
import { isRoutingProfile, type RoutingProfile } from '@atlas/routing';
import type { PlaceRecord, TrackRecord } from '@atlas/storage';
import { isAreaTrack, isQuickAccess, libraryTrackKind } from './libraryViews.js';

/**
 * What a library row can do, in the order both clients list it.
 *
 * The verbs used to be spelled per client — web's track menu said "Plan as route" and
 * "Download GPX" where Android said "Plan route" and "Export GPX", and neither could move a
 * record or send it to a watch from the row. One list here means the same words in the same
 * order on the ⋯ menu (web) and the long-press sheet (Android): going somewhere first, then
 * reshaping, sending and filing it, then the occasional edit and the destructive delete last.
 */
export type LibraryPlaceVerb = 'navigate' | 'move' | 'share' | 'quick-access' | 'edit' | 'delete';
export type LibraryTrackVerb =
  | 'follow'
  | 'navigate-start'
  | 'plan'
  | 'garmin'
  | 'move'
  | 'export-gpx'
  | 'export-kml'
  | 'edit'
  | 'delete';

export interface LibraryAction<V extends string> {
  verb: V;
  label: string;
  /** Destructive: drawn in the danger colour, and confirmed before it runs. */
  danger?: boolean;
}

export const FOLLOW_TRACK_LABEL = tr('Follow track');

export function canFollowTrack(track: TrackRecord): boolean {
  return !isAreaTrack(track);
}

export function libraryPlaceActions(
  place: Pick<PlaceRecord, 'tags'>,
): LibraryAction<LibraryPlaceVerb>[] {
  return [
    { verb: 'navigate', label: tr('Navigate to') },
    { verb: 'move', label: tr('Move to folder…') },
    { verb: 'share', label: tr('Share…') },
    {
      verb: 'quick-access',
      label: isQuickAccess(place) ? tr('Remove from Quick access') : tr('Pin to Quick access'),
    },
    { verb: 'edit', label: tr('Edit place') },
    { verb: 'delete', label: tr('Delete place…'), danger: true },
  ];
}

/**
 * A track's verbs. A permit area is a boundary, not a way to travel, so it has nothing to
 * navigate along, plan or send; a drive or a boat trip cannot become a Garmin course (Garmin's courses are
 * for walking, running, hiking and cycling); and Send to Garmin is offered only once a
 * Garmin account is connected, so a user without one never meets it.
 */
export function libraryTrackActions(
  track: TrackRecord,
  can: { garmin: boolean },
): LibraryAction<LibraryTrackVerb>[] {
  const actions: LibraryAction<LibraryTrackVerb>[] = [];
  const profile = libraryTrackProfile(track);
  if (canFollowTrack(track)) {
    // Follow guides along the saved line itself; Navigate to start only gets
    // the traveller to where it begins; the planner reshapes it.
    actions.push({ verb: 'follow', label: FOLLOW_TRACK_LABEL });
    // A line at sea has no road to its start, and following it from the boat
    // screen begins by steering there.
    if (profile !== 'boat')
      actions.push({ verb: 'navigate-start', label: tr('Navigate to start') });
    actions.push({ verb: 'plan', label: tr('Edit in planner') });
    if (can.garmin && (profile === null || isCourseProfile(profile)))
      actions.push({ verb: 'garmin', label: tr('Send to Garmin…') });
  }
  actions.push(
    { verb: 'move', label: tr('Move to folder…') },
    { verb: 'export-gpx', label: tr('Export GPX') },
    { verb: 'export-kml', label: tr('Export KML') },
    { verb: 'edit', label: tr('Edit details') },
    { verb: 'delete', label: tr('Delete track…'), danger: true },
  );
  return actions;
}

/**
 * The travel mode a track was made for: an Atlas route's saved mode, or a Garmin course's or
 * activity's sport. Null for a plain imported GPX, which says nothing about how it is travelled
 * — the caller keeps whatever mode the planner already has.
 */
export function libraryTrackProfile(track: TrackRecord): RoutingProfile | null {
  if (libraryTrackKind(track) === 'track') {
    const saved = track.tags
      .find((tag) => tag.startsWith('atlas-profile:'))
      ?.slice('atlas-profile:'.length);
    return saved && isRoutingProfile(saved) ? saved : null;
  }
  return garminCourseProfile(garminTypeTag(track.tags));
}

/** Whether Garmin has a course type for this mode: on foot and by bike, nothing else. */
export function isCourseProfile(profile: RoutingProfile): boolean {
  return profile !== 'car' && profile !== 'boat';
}

/**
 * The planner profile for a Garmin course or activity type (`running`, `road_biking`, …): its
 * sport's closest routing costing. Also what a reshaped course is edited in.
 */
export function garminCourseProfile(type: string | null): RoutingProfile {
  if (!type) return 'hike';
  if (type.includes('running')) return 'run';
  if (type.includes('cycling') || type.includes('biking')) return 'bike';
  if (type === 'walking') return 'foot';
  return 'hike';
}

/** The Garmin Connect course a track is a saved copy of, or null for any other track. */
export function garminCourseIdOf(track: Pick<TrackRecord, 'tags'>): string | null {
  const tag = track.tags.find((item) => item.startsWith(GARMIN_COURSE_TAG));
  const id = tag?.slice(GARMIN_COURSE_TAG.length);
  return id ? id : null;
}

/**
 * Where following a track begins, for Navigate to start: the cached digest's start when the
 * list has computed it, otherwise read from the track itself.
 */
export async function libraryTrackStart(
  trackId: string,
  digests: ReadonlyMap<string, TrackDigest>,
  getTrackData: (id: string) => Promise<TrackData | null>,
): Promise<LatLng | null> {
  const cached = digests.get(trackId)?.start;
  if (cached) return cached;
  const data = await getTrackData(trackId);
  return data ? (computeTrackDigest(data)?.start ?? null) : null;
}
