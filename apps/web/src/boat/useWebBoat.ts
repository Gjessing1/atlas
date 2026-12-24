import { tr } from '@atlas/core';
import {
  useBoat,
  useBoatSea,
  type BoatController,
  type BoatCruise,
  type BoatPlatform,
  type SettingsAccess,
} from '@atlas/app-hooks';
import type { Position } from '@atlas/navigation';

import { keepAwake, speak, toPosition } from '../nav/browserPlatform.js';

/**
 * A browser's watch may stay silent while the position does not change, and at
 * anchor that would read as a lost position. Ask outright after this long.
 */
const QUIET_MS = 4_000;

const BLOCKED = tr(
  'Atlas is not allowed to see your position. Allow location for this site in the browser, then try again.',
);
const UNAVAILABLE = tr(
  'This device cannot find its position. Check that location is switched on, then try again.',
);

/** Positions for the boat screen: the browser's watch, and a question when it goes quiet. */
export function watchBoatFixes(
  onFix: (fix: Position, measuredAtMs: number) => void,
  onError: (message: string) => void,
): Promise<() => void> {
  if (!('geolocation' in navigator)) {
    return Promise.reject(new Error(tr('This browser cannot give a position.')));
  }
  const { geolocation } = navigator;
  let heardAtMs = Date.now();
  let ended = false;
  const heard = (geo: GeolocationPosition) => {
    if (ended) return;
    heardAtMs = Date.now();
    onFix(toPosition(geo), geo.timestamp);
  };
  const failed = (error: GeolocationPositionError) => {
    if (ended) return;
    if (error.code === error.PERMISSION_DENIED) onError(BLOCKED);
    // A timeout is only a slow fix; the panel counts the wait by itself.
    else if (error.code === error.POSITION_UNAVAILABLE) onError(UNAVAILABLE);
  };
  const id = geolocation.watchPosition(heard, failed, { enableHighAccuracy: true, maximumAge: 0 });
  const nudge = setInterval(() => {
    if (Date.now() - heardAtMs < QUIET_MS) return;
    geolocation.getCurrentPosition(heard, () => undefined, {
      enableHighAccuracy: true,
      maximumAge: 0,
      timeout: QUIET_MS,
    });
  }, QUIET_MS);
  return Promise.resolve(() => {
    ended = true;
    clearInterval(nudge);
    geolocation.clearWatch(id);
  });
}

const PLATFORM: BoatPlatform = { watchFixes: watchBoatFixes, keepAwake, speak };

/** The boat screen's state in a browser (`useBoat`). */
export function useWebBoat(settings: SettingsAccess, cruise: BoatCruise): BoatController {
  return useBoatSea(useBoat(PLATFORM, settings, cruise), '');
}
