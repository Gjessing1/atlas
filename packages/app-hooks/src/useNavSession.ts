/**
 * Everything that surrounds a trip and belongs to neither app's drawing of it: the
 * preferences it runs under, the interrupted trip to offer back, the map profile it
 * borrows, and the stops that can be added on the way.
 */

import { useNavAddStop, type FetchNearbyFn, type NavAddStop } from './useNavAddStop.js';
import type { NavController } from './useNavigationController.js';
import { useNavPrefs, type NavPrefsController } from './useNavPrefs.js';
import { useNavProfileReturn } from './useNavProfileReturn.js';
import { useNavResume, type NavResumeController } from './useNavResume.js';
import type { SettingsAccess } from './usePersistedSetting.js';

export interface NavSessionInput {
  settings: SettingsAccess;
  nav: NavController;
  /** The map profile showing now, which guidance may borrow and give back. */
  profileId: string;
  setProfile: (id: string) => void;
  fetchNearby: FetchNearbyFn;
}

export interface NavSession {
  /** Mute and map orientation; they survive across trips, on this device. */
  prefs: NavPrefsController;
  /** A trip that died with the process or the tab, offered back once. */
  resume: NavResumeController;
  addStop: NavAddStop;
}

export function useNavSession(input: NavSessionInput): NavSession {
  const { settings, nav, profileId, setProfile, fetchNearby } = input;
  const addStop = useNavAddStop({ nav, fetchNearby });
  const prefs = useNavPrefs(settings, nav);
  const resume = useNavResume(settings, {
    phase: nav.phase,
    destination: nav.destination,
    viaPoints: nav.viaPoints,
    viasPassed: nav.state?.viasPassed ?? 0,
    profile: nav.profile,
    preferences: nav.preferences,
    remainingM: nav.state?.distanceRemainingM ?? null,
    tripProgress: nav.tripProgress,
    followLine: nav.followLine,
    resume: nav.resume,
  });
  // Guidance borrows the map profile for its route mode (a drive from Hike draws
  // road-first, plain Walk uses Explore) and gives it back when the trip ends.
  useNavProfileReturn(settings, {
    activity: nav.activity,
    routingProfile: nav.profile,
    profileId,
    resumeOffered: resume.resumable !== null,
    setProfile,
  });
  return { prefs, resume, addStop };
}
