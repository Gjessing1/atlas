import type { NavController } from '@atlas/app-hooks';
import { useCallback, useEffect, useState } from 'react';
import { AppState, useWindowDimensions } from 'react-native';

import {
  addPipActionListener,
  addPipListener,
  inPictureInPicture,
  openPipSettings,
  pipArmed,
  pipBlockedByUser,
  pipSupported,
  setPipActive,
  setPipMuted,
  setPipSourceRect,
} from '../../modules/pip';

/** Device-local, like every other navigation preference (`local.` keys never sync). */
const PIP_SETTING = 'local.nav.pip';

export interface NavPipSettings {
  status: string;
  getSetting: (key: string) => Promise<string | null>;
  setSetting: (key: string, value: string) => void;
}

export interface NavPipController {
  /** True while Atlas is showing as a floating mini window. */
  inPictureInPicture: boolean;
  /** Whether a mini window is possible and currently permitted. */
  available: boolean;
  /** PiP exists but is switched off for Atlas in system settings. */
  blockedByUser: boolean;
  enabled: boolean;
  setEnabled: (value: boolean) => void;
  /** Open Atlas's per-app PiP permission screen. */
  openSettings: () => void;
  /**
   * Tell the system where the map viewport is (dp, window coordinates), so the
   * shrink animation follows the content the mini window continues to show.
   */
  setMapRect: (rect: { x: number; y: number; width: number; height: number }) => void;
}

/**
 * Keeps guidance visible when the user leaves Atlas mid-trip.
 *
 * The native module is armed for exactly as long as guidance is running —
 * navigating or rerouting — while the setting is on; the system does the
 * entering, so pressing Home or opening Recents shrinks the running trip into a
 * floating window instead of hiding it. Disarming on any other phase is what
 * guarantees an ended trip leaves no idle Atlas window behind.
 *
 * `starting` is deliberately *not* armed, and this is the whole reason the trip
 * used to shrink itself the instant it began. Auto-enter hands the decision to
 * the system, which takes it whenever the activity stops being the one in
 * front — it cannot tell a Home gesture from anything else that covers Atlas.
 * That phase is precisely where something does: `currentFix` asks for
 * foreground *and* background location, and Android 11+ answers the latter with
 * its own settings screen. So the trip was armed at the moment a dialog was
 * about to cover it, and the user watched navigation start by disappearing into
 * a floating window. Nothing is lost by waiting: `starting` is the seconds
 * spent finding a fix and a route, when the window would have nothing to guide
 * with anyway.
 *
 * Nothing about the trip changes: the same NavigationSession, the same location
 * foreground service, the same voice prompts. `inPictureInPicture` only tells
 * the UI to render the compact card instead of the full chrome.
 */
export function useNavigationPip(nav: NavController, settings: NavPipSettings): NavPipController {
  const { status, getSetting, setSetting } = settings;
  const [supported, setSupported] = useState(pipSupported);
  const [blockedByUser, setBlockedByUser] = useState(pipBlockedByUser);
  const [enabled, setEnabledState] = useState(true);
  const [inPip, setInPip] = useState(inPictureInPicture);
  const [resumeEpoch, setResumeEpoch] = useState(0);
  const win = useWindowDimensions();

  const refreshNativeState = useCallback(() => {
    setSupported(pipSupported());
    setBlockedByUser(pipBlockedByUser());
    setInPip(inPictureInPicture());
  }, []);

  useEffect(() => {
    if (status !== 'ready') return;
    let cancelled = false;
    void getSetting(PIP_SETTING).then((raw) => {
      if (!cancelled && raw != null) setEnabledState(raw !== 'false');
    });
    return () => {
      cancelled = true;
    };
  }, [status, getSetting]);

  const setEnabled = useCallback(
    (value: boolean) => {
      setEnabledState(value);
      setSetting(PIP_SETTING, String(value));
    },
    [setSetting],
  );

  useEffect(() => {
    const subscription = addPipListener(setInPip);
    return () => subscription?.remove();
  }, []);

  const { toggleMute, stop } = nav;
  useEffect(() => {
    const subscription = addPipActionListener((action) => {
      if (action === 'toggleMute') toggleMute();
      else stop();
    });
    return () => subscription?.remove();
  }, [toggleMute, stop]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        refreshNativeState();
        setResumeEpoch((value) => value + 1);
      }
    });
    return () => subscription.remove();
  }, [refreshNativeState]);

  const available = supported && !blockedByUser;
  const armed = available && enabled && (nav.phase === 'navigating' || nav.phase === 'rerouting');

  // Arming and geometry are intentionally separate. In particular, a PiP
  // resize must never run an effect cleanup that disarms the native module.
  useEffect(() => {
    setPipActive(armed);
  }, [armed]);

  useEffect(() => {
    setPipMuted(nav.muted);
  }, [nav.muted]);

  // The native module also re-applies on activity resume. This check makes the
  // JS side self-healing on builds where the activity returned before the
  // AppState event was delivered.
  useEffect(() => {
    if (armed && !pipArmed()) setPipActive(true);
  }, [armed, resumeEpoch, win.width, win.height]);

  useEffect(
    () => () => {
      setPipActive(false);
    },
    [],
  );

  // Window dimensions update with the native resize, before the PiP event has
  // necessarily crossed the native→JS bridge. Reading native state here lets
  // the compact layout land with that resize rather than several frames later.
  const effectiveInPip = inPip || (armed && inPictureInPicture());

  const setMapRect = useCallback(
    (rect: { x: number; y: number; width: number; height: number }) => {
      // A resize in PiP measures the floating window itself. Keep the last
      // full-screen viewport for the next entry instead of replacing it with
      // that tiny rectangle.
      if (!available || effectiveInPip) return;
      setPipSourceRect(rect);
    },
    [available, effectiveInPip],
  );

  return {
    inPictureInPicture: effectiveInPip,
    available,
    blockedByUser,
    enabled,
    setEnabled,
    openSettings: openPipSettings,
    setMapRect,
  };
}
