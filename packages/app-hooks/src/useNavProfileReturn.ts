import { baseProfileId, isMapProfile, mapProfileForRouting } from '@atlas/core';
import type { NavActivity } from '@atlas/navigation';
import { useEffect, useRef, useState } from 'react';

import { NAV_TRIP_SETTING, parseResumableTrip } from './useNavResume.js';
import type { SettingsAccess } from './usePersistedSetting.js';

/**
 * The profile navigation took the map away from. Stored rather than held in
 * memory so a trip that dies with the process can still go back after it is
 * resumed and finished. `local.` because it describes this device's live trip.
 */
const RETURN_PROFILE_SETTING = 'local.nav.returnProfile';

export interface NavProfileReturnInput {
  activity: NavActivity;
  /** The routing mode of the trip (`car`, `bike`, …). */
  routingProfile: string;
  /** The map profile showing now. */
  profileId: string;
  /** Whether an interrupted trip is on offer, so it has not ended yet. */
  resumeOffered: boolean;
  /**
   * Switch the map profile, both for the trip and back after it. Only the map:
   * the planner keeps its travel mode, so a route still open after the drive is
   * not recalculated for hiking because the map went back to Hike.
   */
  setProfile: (id: string) => void;
}

/**
 * Navigation owns the map's cartography while it runs: a Drive trip started from
 * Hike must draw road-first. This hook makes that a loan. It remembers what was
 * showing, and hands it back when the trip ends — arrived and dismissed, ended
 * early, or an interrupted trip whose offer was declined. A profile that needed
 * no switch records nothing, so a Drive trip from Drive stays in Drive.
 */
export function useNavProfileReturn(settings: SettingsAccess, input: NavProfileReturnInput): void {
  const { status, getSetting, setSetting } = settings;
  const { activity, routingProfile, profileId, resumeOffered } = input;
  const actions = useRef(input);
  actions.current = input;
  const returnTo = useRef<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  // After a crash the resume offer is read separately and appears a moment
  // later. Until it has, "no trip and no offer" must not count as the trip ending.
  const [awaitingOffer, setAwaitingOffer] = useState(false);

  useEffect(() => {
    if (status !== 'ready' || loaded) return;
    let cancelled = false;
    void (async () => {
      const stored = (await getSetting(RETURN_PROFILE_SETTING)) ?? null;
      const trip = await getSetting(NAV_TRIP_SETTING.key);
      if (cancelled) return;
      returnTo.current = isMapProfile(stored) ? stored : null;
      setAwaitingOffer(returnTo.current !== null && parseResumableTrip(trip, Date.now()) !== null);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [status, loaded, getSetting]);

  useEffect(() => {
    if (!loaded) return;
    if (activity === 'guidance') {
      if (awaitingOffer) setAwaitingOffer(false);
      const target = mapProfileForRouting(routingProfile)?.id;
      // A custom profile over the right base already wears this map — the
      // user's own hiking profile must not be swapped for the stock one.
      if (target && target !== baseProfileId(profileId)) {
        if (returnTo.current === null) {
          returnTo.current = profileId;
          void setSetting(RETURN_PROFILE_SETTING, profileId);
        }
        actions.current.setProfile(target);
      }
      return;
    }
    if (awaitingOffer) {
      if (resumeOffered) setAwaitingOffer(false);
      return;
    }
    if (resumeOffered || returnTo.current === null) return;
    const previous = returnTo.current;
    returnTo.current = null;
    // Written empty rather than deleted: not every platform's settings seam can
    // remove a row, and an empty value reads back as "nothing to return to".
    void setSetting(RETURN_PROFILE_SETTING, '');
    actions.current.setProfile(previous);
  }, [loaded, awaitingOffer, activity, routingProfile, profileId, resumeOffered, setSetting]);
}
