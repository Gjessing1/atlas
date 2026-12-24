import { tr } from '@atlas/core';
import type { LatLng } from '@atlas/core';
import {
  anchorFeatures,
  anchorWords,
  clampAnchorRadius,
  type AnchorStatus,
  type AnchorWords,
  type BoatFix,
} from '@atlas/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking } from 'react-native';

import { AnchorWatch, type AnchorReadiness } from '../../modules/anchorwatch';
import { anchorIssues, type AnchorFix, type AnchorIssue } from './anchorIssues';
import { stepAnchorRadius } from './boatSteps';
import { nativeMessage } from './boatWords';

/** The circle being set, before the watch has it. */
export interface AnchorDraft {
  /** Null while it waits for a first position. */
  at: LatLng | null;
  radiusM: number;
  /** Changing a watch that is on, which keeps running as it was until saved. */
  adjusting: boolean;
}

export interface AnchorWatchView {
  /** False in app builds from before the alarm: nothing about it is shown. */
  available: boolean;
  status: AnchorStatus | null;
  words: AnchorWords | null;
  nowMs: number;
  /** The anchor panel is wanted on screen. */
  open: boolean;
  show: () => void;
  hide: () => void;
  /** Leave the settings as they were: back to the watch, or out when there is none. */
  cancel: () => void;
  draft: AnchorDraft | null;
  adjust: () => void;
  /** After the system ended the watch: the same circle again. */
  setAgain: () => void;
  moveTo: (at: LatLng) => void;
  stepRadius: (by: 1 | -1) => void;
  /** Start the watch, or change the one that is on. */
  save: () => void;
  stop: () => void;
  silence: () => void;
  silenced: boolean;
  acknowledge: () => void;
  testAlarm: () => void;
  testing: boolean;
  busy: boolean;
  error: string | null;
  issues: AnchorIssue[];
  fix: (issue: AnchorIssue) => void;
  /** The circle, drop point and line, of the draft while there is one. */
  shape: GeoJSON.FeatureCollection;
}

const SILENCE_MIN = 5;
/** The system pages the module has no switch for. */
const SYSTEM_PAGE: Partial<Record<AnchorFix, string>> = {
  sound: 'android.settings.SOUND_SETTINGS',
  batterySaver: 'android.settings.BATTERY_SAVER_SETTINGS',
};

/** A read across the bridge, which must never take the map down with it. */
function read<T>(get: () => T): T | null {
  try {
    return get();
  } catch (error) {
    console.warn('anchor watch', error);
    return null;
  }
}

/**
 * The anchor alarm as the app sees it. The watch and its sound live in a native
 * service (docs/BOAT.md B14); this gives it orders and draws what it reports.
 *
 * `boatFix`: the boat screen's newest position while it is live, where a new watch
 * is set by default (B15).
 */
export function useAnchorWatch(boatFix: BoatFix | null): AnchorWatchView {
  const [status, setStatus] = useState<AnchorStatus | null>(
    () => AnchorWatch && read(() => AnchorWatch!.status()),
  );
  const [nowMs, setNowMs] = useState(Date.now);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<AnchorDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [readiness, setReadiness] = useState<AnchorReadiness | null>(null);
  const [volume, setVolume] = useState<{ level: number; max: number } | null>(null);
  const fixRef = useRef(boatFix);
  fixRef.current = boatFix;

  const refresh = useCallback(() => {
    if (!AnchorWatch) return;
    setStatus(read(() => AnchorWatch!.status()));
    setNowMs(Date.now());
  }, []);
  const checkReadiness = useCallback(() => {
    if (!AnchorWatch) return;
    setReadiness(read(() => AnchorWatch!.readiness()));
    setVolume(read(() => AnchorWatch!.alarmVolume()));
  }, []);

  useEffect(() => {
    if (!AnchorWatch) return;
    refresh();
    const unsubscribe = AnchorWatch.onStatus((next) => {
      setStatus(next);
      setNowMs(Date.now());
    });
    // The user comes back from a settings page, or to a watch that ran without us.
    const app = AppState.addEventListener('change', (state) => {
      if (state !== 'active') return;
      refresh();
      checkReadiness();
    });
    return () => {
      unsubscribe();
      app.remove();
    };
  }, [refresh, checkReadiness]);

  // "No position for 40 s" has to count while nothing is reported.
  const counting = status !== null && !status.endedBySystem && (open || status.alarm !== 'none');
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [counting]);

  // An alarm, or a watch that was ended behind the user's back, opens the panel by
  // itself once: whoever has the app in front of them should not have to find it.
  const trouble = !status ? null : status.endedBySystem ? 'ended' : status.alarm;
  useEffect(() => {
    if (trouble && trouble !== 'none') setOpen(true);
  }, [trouble]);

  const editing = open && draft !== null;
  useEffect(() => {
    if (!editing) return;
    checkReadiness();
    // Volume keys and quick settings change these without leaving the app.
    const timer = setInterval(checkReadiness, 2000);
    return () => clearInterval(timer);
  }, [editing, checkReadiness]);

  const here = useCallback((): LatLng | null => {
    const fix = fixRef.current;
    return fix && { lat: fix.lat, lng: fix.lng };
  }, []);
  // The first position that comes becomes the drop point, if none was tapped.
  const waiting = draft !== null && draft.at === null;
  useEffect(() => {
    if (!waiting || !boatFix) return;
    const at = { lat: boatFix.lat, lng: boatFix.lng };
    setDraft((now) => (now && !now.at ? { ...now, at } : now));
  }, [waiting, boatFix]);

  const show = useCallback(() => {
    setError(null);
    setOpen(true);
    if (!status) setDraft({ at: here(), radiusM: clampAnchorRadius(NaN), adjusting: false });
  }, [status, here]);
  const hide = useCallback(() => {
    setOpen(false);
    setDraft(null);
    setError(null);
  }, []);
  const watched = status !== null;
  const cancel = useCallback(() => {
    if (!watched) hide();
    setDraft(null);
    setError(null);
  }, [watched, hide]);
  // Stopped from the notification while the panel stood open: nothing left to show.
  useEffect(() => {
    if (open && !draft && !status) hide();
  }, [open, draft, status, hide]);
  const edit = useCallback(
    (adjusting: boolean) => {
      if (!status) return;
      setError(null);
      setDraft({ at: status.anchor, radiusM: clampAnchorRadius(status.radiusM), adjusting });
    },
    [status],
  );
  const adjust = useCallback(() => edit(true), [edit]);
  const setAgain = useCallback(() => edit(false), [edit]);
  const moveTo = useCallback((at: LatLng) => {
    setDraft((now) => now && { ...now, at: { lat: at.lat, lng: at.lng } });
  }, []);
  const stepRadius = useCallback((by: 1 | -1) => {
    setDraft((now) => now && { ...now, radiusM: stepAnchorRadius(now.radiusM, by) });
  }, []);

  /** One order to the service, with its answer or its refusal shown. */
  const order = useCallback(
    async (run: () => Promise<void>, refused: string): Promise<boolean> => {
      setBusy(true);
      setError(null);
      try {
        await run();
        return true;
      } catch (reason) {
        setError(nativeMessage(reason, refused));
        return false;
      } finally {
        setBusy(false);
        refresh();
      }
    },
    [refresh],
  );
  const save = useCallback(() => {
    if (!AnchorWatch || !draft?.at) return;
    const api = AnchorWatch;
    const circle = { ...draft.at, radiusM: draft.radiusM };
    // The watch can have ended meanwhile, and then there is none to change.
    const adjusting = draft.adjusting && status !== null && !status.endedBySystem;
    void order(
      () => (adjusting ? api.update(circle) : api.start(circle)),
      tr('The anchor watch did not start. Try again.'),
    ).then((ok) => {
      if (ok) setDraft(null);
      else checkReadiness();
    });
  }, [draft, status, order, checkReadiness]);
  const stop = useCallback(() => {
    if (!AnchorWatch) return;
    const api = AnchorWatch;
    void order(() => api.stop(), tr('The watch did not stop. Try again.')).then(
      (ok) => ok && hide(),
    );
  }, [order, hide]);
  const silence = useCallback(() => {
    if (!AnchorWatch) return;
    const api = AnchorWatch;
    void order(() => api.silence(SILENCE_MIN), tr('The alarm was not silenced. Try again.'));
  }, [order]);
  const acknowledge = useCallback(() => {
    if (!AnchorWatch) return;
    const api = AnchorWatch;
    void order(() => api.acknowledgeEnded(), tr('Try again.')).then((ok) => ok && hide());
  }, [order, hide]);
  const testAlarm = useCallback(() => {
    if (!AnchorWatch) return;
    setTesting(true);
    void AnchorWatch.testAlarm()
      .catch((reason: unknown) => setError(nativeMessage(reason, tr('The alarm did not play.'))))
      .finally(() => {
        setTesting(false);
        checkReadiness();
      });
  }, [checkReadiness]);
  const fix = useCallback((issue: AnchorIssue) => {
    const page = SYSTEM_PAGE[issue.fix];
    if (page) void Linking.sendIntent(page).catch(() => Linking.openSettings());
    else
      read(() =>
        AnchorWatch?.openSettings(issue.fix as Exclude<AnchorFix, 'sound' | 'batterySaver'>),
      );
  }, []);

  const shape = useMemo(() => {
    if (!open || !draft) return anchorFeatures(status?.endedBySystem ? null : status);
    if (!draft.at) return anchorFeatures(null);
    const lastFix = status && !status.endedBySystem ? status.lastFix : null;
    return anchorFeatures({
      anchor: draft.at,
      radiusM: draft.radiusM,
      startedAtMs: 0,
      lastFix,
      distanceM: null,
      alarm: 'none',
      silencedUntilMs: null,
      batteryLow: false,
      endedBySystem: false,
    });
  }, [open, draft, status]);
  const words = useMemo(() => (status ? anchorWords(status, nowMs) : null), [status, nowMs]);
  const issues = useMemo(() => anchorIssues(readiness, volume), [readiness, volume]);

  return {
    available: AnchorWatch !== null,
    status,
    words,
    nowMs,
    open,
    show,
    hide,
    cancel,
    draft: open ? draft : null,
    adjust,
    setAgain,
    moveTo,
    stepRadius,
    save,
    stop,
    silence,
    silenced: (status?.silencedUntilMs ?? 0) > nowMs,
    acknowledge,
    testAlarm,
    testing,
    busy,
    error,
    issues,
    fix,
    shape,
  };
}
