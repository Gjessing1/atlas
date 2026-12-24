import { getLanguage } from '@atlas/core';
/** The browser calls road guidance and the boat screen share. */

import type { Position } from '@atlas/navigation';

/** The browser's fix shape, narrowed to what the session reads. */
export function toPosition(geo: GeolocationPosition): Position {
  const { coords } = geo;
  const fix: Position = { lat: coords.latitude, lng: coords.longitude };
  if (typeof coords.accuracy === 'number' && coords.accuracy >= 0) fix.accuracyM = coords.accuracy;
  if (typeof coords.heading === 'number' && !Number.isNaN(coords.heading)) {
    fix.headingDeg = coords.heading;
  }
  if (typeof coords.speed === 'number' && coords.speed >= 0) fix.speedMps = coords.speed;
  if (typeof coords.altitude === 'number' && Number.isFinite(coords.altitude)) {
    fix.altitudeM = coords.altitude;
  }
  return fix;
}

/**
 * A navigating browser tab is a dashboard: hold a screen wake lock for the
 * trip. Best-effort — Safari < 16.4 has none — and the lock is silently
 * released when the tab is hidden, so reacquire on return.
 */
export function keepAwake(): () => void {
  if (!('wakeLock' in navigator)) return () => undefined;
  let lock: WakeLockSentinel | null = null;
  let stopped = false;
  const acquire = () => {
    if (document.visibilityState !== 'visible') return;
    void navigator.wakeLock
      .request('screen')
      .then((sentinel) => {
        if (stopped) void sentinel.release();
        else lock = sentinel;
      })
      .catch(() => undefined);
  };
  acquire();
  document.addEventListener('visibilitychange', acquire);
  return () => {
    stopped = true;
    document.removeEventListener('visibilitychange', acquire);
    void lock?.release().catch(() => undefined);
  };
}

/** Say it aloud, where the browser can. */
export function speak(text: string): void {
  if (!('speechSynthesis' in window)) return;
  const utterance = new SpeechSynthesisUtterance(text);
  // Pinned: a system voice of another language garbles the names and the numbers.
  utterance.lang = getLanguage() === 'nb' ? 'nb-NO' : 'en';
  window.speechSynthesis.speak(utterance);
}
