import { tr } from '@atlas/core';
import {
  useBoat,
  useBoatSea,
  type BoatController,
  type BoatCruise,
  type BoatPlatform,
} from '@atlas/app-hooks';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';

import { speak, watchFixes } from '../nav/useNavigation';
import { useServerOrigin } from '../serverOrigin';
import type { UserData } from '../useUserData';
import { oldFixGuard } from './oldFixes';
import { seaStore } from './seaStore';

const LOCATION_OFF = tr('Location is switched off on this phone.');
/** No position for this long: ask the phone whether the user turned location off. */
const QUIET_MS = 10_000;

/** Says it aloud where the phone can. */
export function sayAboard(text: string): void {
  try {
    speak(text);
  } catch {
    // No speech engine on this phone: the panel says the same thing.
  }
}

const PLATFORM: BoatPlatform = {
  watchFixes: async (onFix, onError) => {
    // Only the ordinary permission: the display stays on, so the settings page that
    // "allow all the time" opens would be a detour at the helm for nothing.
    const permission = await Location.requestForegroundPermissionsAsync();
    if (!permission.granted) {
      throw new Error(tr('Atlas may not use your position. Allow it in the phone’s settings.'));
    }
    if (!(await Location.hasServicesEnabledAsync())) throw new Error(LOCATION_OFF);
    const use = oldFixGuard();
    let heardAtMs = Date.now();
    const stop = await watchFixes((fix, measuredAtMs) => {
      const nowMs = Date.now();
      const at = measuredAtMs ?? nowMs;
      if (!use(at, nowMs)) return;
      heardAtMs = nowMs;
      onFix(fix, at);
    }, 'boat').catch(() => {
      throw new Error(tr('The phone gives no positions.'));
    });
    // The streams restart themselves, and stay silent when there is nothing to
    // restart: a switch turned off mid-trip has to be said by somebody.
    const quiet = setInterval(() => {
      if (Date.now() - heardAtMs < QUIET_MS) return;
      void Location.hasServicesEnabledAsync().then(
        (on) => {
          if (!on) onError(LOCATION_OFF);
        },
        () => undefined,
      );
    }, QUIET_MS / 2);
    return () => {
      clearInterval(quiet);
      stop();
    };
  },
  keepAwake: () => {
    void activateKeepAwakeAsync('atlas-boat').catch(() => undefined);
    return () => void deactivateKeepAwake('atlas-boat').catch(() => undefined);
  },
  speak: sayAboard,
};

/** The shared boat screen state on this phone's sensors. */
export function useBoatSession(data: UserData, cruise: BoatCruise): BoatController {
  return useBoatSea(useBoat(PLATFORM, data, cruise), useServerOrigin(), seaStore);
}
