/** The boat screen's state, shared by web and Android (docs/BOAT.md B4–B9, B13, B19–B21). */

import {
  enumSetting,
  fmtBearing,
  fmtClock,
  fmtDayClock,
  fmtDuration,
  fmtKnots,
  fmtNm,
  jsonSetting,
  spokenBearing,
  tr,
} from '@atlas/core';
import {
  advanceProgress,
  arrivalBasisText,
  boatFixStatus,
  BoatFixFilter,
  boatGuidance,
  boatRouteFeatures,
  BoatTripMeter,
  canPlace,
  courseLineFeatures,
  markMob,
  mobFeatures,
  mobView,
  offLineText,
  parseBoatRoute,
  parseMobMark,
  placeMob,
  startProgress,
  stepProgress,
  type BoatFix,
  type BoatFixStatus,
  type BoatGuidance,
  type BoatNotice,
  type BoatProgress,
  type BoatRoute,
  type BoatSpeedLimit,
  type MobMark,
  type MobView,
  type Position,
} from '@atlas/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { BoatCruise } from './useBoatCruise.js';
import { usePersistedSetting, type SettingsAccess } from './usePersistedSetting.js';

/** What a client supplies. Read through a ref, so it may be a new object every render. */
export interface BoatPlatform {
  /**
   * Position fixes, about once a second, with the time each was measured (epoch
   * ms). Resolves to the way to stop. Rejects, or calls `onError`, with a message
   * for the user: permission refused, location switched off.
   */
  watchFixes: (
    onFix: (fix: Position, measuredAtMs: number) => void,
    onError: (message: string) => void,
  ) => Promise<() => void>;
  /** Hold the display on until the returned function is called. */
  keepAwake: () => () => void;
  speak?: (text: string) => void;
  /** Injectable for tests. */
  now?: () => number;
}

export type BoatOrientation = 'course-up' | 'north-up';

/** The panel, worded. A dash wherever nothing honest can be said. */
export interface BoatPanel {
  /** "5.4 kn" */
  speed: string;
  /** "047°" */
  course: string;
  /** "3.2 nm" since the start. */
  trip: string;
  /** Null without a route. */
  route: {
    /** The next point's name, and "2 of 5". */
    next: string;
    position: string;
    bearing: string;
    distance: string;
    /** "24 min" to the next point. */
    time: string;
    /** "85 m right", "On line". */
    offLine: string;
    /** "14:32", with the weekday when it is not today; "Arrived" at the end. */
    arrival: string;
    /** "at your speed, 5.2 kn" (B6); empty before there is an arrival time. */
    arrivalBasis: string;
    remaining: string;
  } | null;
}

export interface BoatController {
  phase: 'off' | 'on';
  /** Why there are no positions, when the device has said why. */
  error: string | null;
  /** Ask for positions again, after the user has granted them. */
  retry: () => void;

  /**
   * Open the boat screen, with a route to steer or without. While it is open a
   * route replaces the one being steered and no route changes nothing; the trip
   * distance goes on either way.
   */
  start: (route?: BoatRoute | null) => void;
  /** Close it. Does nothing while somebody is marked overboard: end that first. */
  stop: () => void;
  /** Stop steering the route and stay on the screen. */
  endRoute: () => void;

  /** Newest smoothed fix, or null. Kept when it goes stale: see `status`. */
  fix: BoatFix | null;
  /** Dim the numbers unless `state` is `live`, and show `message` when there is one (B5). */
  status: BoatFixStatus;
  panel: BoatPanel;
  /** The numbers behind the panel's route part; null before a first fix. */
  guidance: BoatGuidance | null;
  tripM: number;
  resetTrip: () => void;
  cruise: BoatCruise;

  orientation: BoatOrientation;
  setOrientation: (orientation: BoatOrientation) => void;
  /**
   * The bearing to turn the map to: 0 with north up; the last known course with
   * course up, held at rest (B4). Null while there has been none: leave the map
   * as it is.
   */
  mapBearing: number | null;

  /** `course`, `course-ahead`, `course-mark` (B9). */
  courseLine: GeoJSON.FeatureCollection;
  /** `route-done`, `route-active`, `route`, `route-point`. */
  routeShape: GeoJSON.FeatureCollection;
  /** `mob-line`, `mob`. */
  mobShape: GeoJSON.FeatureCollection;

  route: BoatRoute | null;
  nextPoint: () => void;
  previousPoint: () => void;
  canNext: boolean;
  canPrevious: boolean;

  /** Somebody is overboard: the screen is only the way back (B20). */
  mob: MobView | null;
  /** Mark now; opens the boat screen if it was closed. A mark already made stays put. */
  markMob: () => void;
  /** End it. The client asks for a confirmation first (B21). */
  clearMob: () => void;

  /** A route that was being steered when the app went away, to offer back. */
  resumable: BoatRoute | null;
  resume: () => void;
  dismissResume: () => void;

  /** Things to know now, first things first. Empty until warnings exist. */
  notices: readonly BoatNotice[];
  /** The speed limit where the boat is. Null until something looks it up. */
  speedLimit: BoatSpeedLimit | null;
}

const ORIENTATION_SETTING = enumSetting<BoatOrientation>({
  key: 'local.boat.orientation',
  scope: 'local',
  defaultValue: 'course-up',
  values: ['course-up', 'north-up'],
});

/** On this device only: the other phone aboard did not see it happen. */
const MOB_SETTING = jsonSetting<MobMark | null>({
  key: 'local.boat.mob',
  scope: 'local',
  defaultValue: null,
  parse: parseMobMark,
});

interface BoatSession {
  route: BoatRoute;
  next: number;
  tripM: number;
  atMs: number;
}

const SESSION_SETTING = jsonSetting<BoatSession | null>({
  key: 'local.boat.session',
  scope: 'local',
  defaultValue: null,
  parse: (value) => {
    if (typeof value !== 'object' || value === null) return null;
    const raw = value as Record<string, unknown>;
    const route = parseBoatRoute(raw['route']);
    const { next, tripM, atMs } = raw;
    if (!route || typeof atMs !== 'number' || !Number.isFinite(atMs)) return null;
    return {
      route,
      next:
        typeof next === 'number' && Number.isInteger(next) && next >= 0
          ? Math.min(next, route.points.length - 1)
          : 0,
      tripM: typeof tripM === 'number' && Number.isFinite(tripM) && tripM > 0 ? tripM : 0,
      atMs,
    };
  },
});

/** A route left longer ago than this was finished, not interrupted. */
const RESUME_MAX_AGE_MS = 12 * 3_600_000;
/** How often the trip distance is stored, between the changes that always are. */
const SESSION_SAVE_MS = 30_000;
/** Further off than this, a clock time alone does not say which day. */
const SAME_DAY_MS = 20 * 3_600_000;

const NO_NOTICES: readonly BoatNotice[] = [];
const DASH = '–';

export function useBoat(
  platform: BoatPlatform,
  settings: SettingsAccess,
  cruise: BoatCruise,
): BoatController {
  const platformRef = useRef(platform);
  platformRef.current = platform;
  const clock = useCallback(() => (platformRef.current.now ?? Date.now)(), []);

  const { value: orientation, setValue: saveOrientation } = usePersistedSetting(
    settings,
    ORIENTATION_SETTING,
  );
  const { value: mob, setValue: saveMob } = usePersistedSetting(settings, MOB_SETTING);
  const {
    value: session,
    setValue: saveSession,
    loaded: sessionLoaded,
  } = usePersistedSetting(settings, SESSION_SETTING);

  const [phase, setPhase] = useState<'off' | 'on'>('off');
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(clock);
  const [startedAtMs, setStartedAtMs] = useState(0);
  const [fix, setFix] = useState<BoatFix | null>(null);
  const [heldCourse, setHeldCourse] = useState<number | null>(null);
  const [tripM, setTripM] = useState(0);
  const [route, setRoute] = useState<BoatRoute | null>(null);
  const [progress, setProgress] = useState<BoatProgress | null>(null);
  const [offer, setOffer] = useState<BoatSession | null>(null);

  // Fixes arrive outside React, several to a render when the app wakes up, so
  // what they build on lives in refs and the state above only mirrors it.
  const phaseRef = useRef(phase);
  const fixRef = useRef<BoatFix | null>(null);
  const routeRef = useRef<BoatRoute | null>(null);
  const progressRef = useRef<BoatProgress | null>(null);
  const mobRef = useRef(mob);
  mobRef.current = mob;
  /** Whether a good fix, or the user, has said where on the route the boat is. */
  const placedRef = useRef(false);
  /** A resumed route is not picked up at a point before the one it had reached. */
  const floorRef = useRef(0);
  const savedAtRef = useRef(0);
  const filter = useRef<BoatFixFilter | null>(null);
  filter.current ??= new BoatFixFilter();
  const trip = useRef<BoatTripMeter | null>(null);
  trip.current ??= new BoatTripMeter();

  const saveNow = useCallback(() => {
    const steering = routeRef.current;
    if (!steering) return;
    const atMs = clock();
    savedAtRef.current = atMs;
    void saveSession({
      route: steering,
      next: progressRef.current?.next ?? floorRef.current,
      tripM: trip.current!.distanceM,
      atMs,
    });
  }, [clock, saveSession]);

  const moveTo = useCallback(
    (next: BoatProgress | null) => {
      const before = progressRef.current;
      if (before === next) return;
      progressRef.current = next;
      setProgress(next);
      if (next && before?.next !== next.next) saveNow();
    },
    [saveNow],
  );

  const steer = useCallback(
    (next: BoatRoute | null, from = 0) => {
      routeRef.current = next;
      progressRef.current = null;
      placedRef.current = false;
      floorRef.current = from;
      setRoute(next);
      setProgress(null);
      setOffer(null);
      saveNow();
    },
    [saveNow],
  );

  /** Put the boat on the route, or move it on. */
  const follow = useCallback(
    (at: BoatFix) => {
      const steering = routeRef.current;
      if (!steering) return;
      const before = progressRef.current;
      const sure = canPlace(at, clock());
      if (!placedRef.current) {
        // An old or coarse first position gives a guess to look at, and the first
        // good one decides.
        const guess = startProgress(steering, at);
        const floor = floorRef.current;
        moveTo(guess.next < floor ? { next: floor, arrived: false, held: false } : guess);
        placedRef.current = sure;
        return;
      }
      if (!before || !sure) return;
      const after = advanceProgress(steering, before, at);
      moveTo(after);
      if (after.arrived && !before.arrived) platformRef.current.speak?.(tr('Arrived.'));
      else if (after.next !== before.next) {
        const bearing = boatGuidance(steering, after, at, 1).bearingDeg;
        platformRef.current.speak?.(
          tr('Next point. Steer {spokenBearing}.', { spokenBearing: spokenBearing(bearing) }),
        );
      }
    },
    [clock, moveTo],
  );

  const onFix = useCallback(
    (position: Position, measuredAtMs: number) => {
      const receivedAtMs = clock();
      const next = filter.current!.update(position, measuredAtMs, receivedAtMs);
      if (!next) return;
      fixRef.current = next;
      setFix(next);
      setNowMs(receivedAtMs);
      setError(null);
      if (next.courseDeg !== null) setHeldCourse(next.courseDeg);
      setTripM(trip.current!.update(next));
      const waiting = mobRef.current;
      if (waiting && !waiting.position) {
        const placed = placeMob(waiting, next);
        mobRef.current = placed;
        void saveMob(placed);
      }
      follow(next);
    },
    [clock, follow, saveMob],
  );

  // Positions, for as long as the screen is on.
  useEffect(() => {
    if (phase !== 'on') return;
    let stopWatch: (() => void) | null = null;
    let ended = false;
    const fail = (message: string) => {
      if (!ended) setError(message);
    };
    platformRef.current
      .watchFixes((position, measuredAtMs) => {
        if (!ended) onFix(position, measuredAtMs);
      }, fail)
      .then((stopIt) => {
        if (ended) stopIt();
        else stopWatch = stopIt;
      })
      .catch((reason: unknown) =>
        fail(
          reason instanceof Error && reason.message ? reason.message : tr('No position available.'),
        ),
      );
    return () => {
      ended = true;
      stopWatch?.();
    };
  }, [phase, attempt, onFix]);

  // The age of a fix and the time since a mark change with nothing arriving, which
  // is when they matter most.
  useEffect(() => {
    if (phase !== 'on') return;
    const release = platformRef.current.keepAwake();
    const timer = setInterval(() => {
      const at = clock();
      setNowMs(at);
      if (at - savedAtRef.current >= SESSION_SAVE_MS) saveNow();
    }, 1000);
    return () => {
      clearInterval(timer);
      release();
    };
  }, [phase, clock, saveNow]);

  const open = useCallback(
    (tripFromM = 0) => {
      if (phaseRef.current === 'on') return;
      phaseRef.current = 'on';
      filter.current!.reset();
      trip.current!.reset(tripFromM);
      fixRef.current = null;
      const at = clock();
      setFix(null);
      setHeldCourse(null);
      setTripM(tripFromM);
      setError(null);
      setStartedAtMs(at);
      setNowMs(at);
      setPhase('on');
    },
    [clock],
  );

  const start = useCallback(
    (next?: BoatRoute | null) => {
      open();
      if (!next) return;
      steer(next);
      if (fixRef.current) follow(fixRef.current);
    },
    [open, steer, follow],
  );

  const endRoute = useCallback(() => {
    if (!routeRef.current) return;
    steer(null);
    void saveSession(null);
  }, [steer, saveSession]);

  const dismissResume = useCallback(() => {
    setOffer(null);
    void saveSession(null);
  }, [saveSession]);

  const stop = useCallback(() => {
    if (mobRef.current) return;
    endRoute();
    // Ended with the last trip's offer still unanswered: that was the answer.
    dismissResume();
    phaseRef.current = 'off';
    fixRef.current = null;
    setFix(null);
    setError(null);
    setPhase('off');
  }, [endRoute, dismissResume]);

  const retry = useCallback(() => {
    setError(null);
    setAttempt((n) => n + 1);
  }, []);

  const resetTrip = useCallback(() => {
    trip.current!.reset();
    setTripM(0);
    saveNow();
  }, [saveNow]);

  // ---- Next point by hand ----

  const step = useCallback(
    (by: 1 | -1) => {
      const steering = routeRef.current;
      if (!steering) return;
      placedRef.current = true;
      moveTo(stepProgress(steering, progressRef.current, by, fixRef.current));
    },
    [moveTo],
  );
  const nextPoint = useCallback(() => step(1), [step]);
  const previousPoint = useCallback(() => step(-1), [step]);

  // ---- Man overboard ----

  const mark = useCallback(() => {
    // The mark first: nothing that opening the screen does may come before it.
    if (!mobRef.current) {
      const made = markMob(fixRef.current, clock());
      mobRef.current = made;
      void saveMob(made);
    }
    open();
  }, [clock, open, saveMob]);

  const clearMob = useCallback(() => {
    mobRef.current = null;
    void saveMob(null);
  }, [saveMob]);

  // A mark found on launch is still somebody in the water: straight back to it.
  useEffect(() => {
    if (mob) open();
  }, [mob, open]);

  // ---- After a restart ----

  const lookedBack = useRef(false);
  useEffect(() => {
    if (!sessionLoaded || lookedBack.current) return;
    lookedBack.current = true;
    if (!session || routeRef.current) return;
    if (clock() - session.atMs > RESUME_MAX_AGE_MS) void saveSession(null);
    else setOffer(session);
  }, [sessionLoaded, session, saveSession, clock]);

  const resume = useCallback(() => {
    if (!offer) return;
    if (phaseRef.current === 'on') trip.current!.reset(trip.current!.distanceM + offer.tripM);
    else open(offer.tripM);
    setTripM(trip.current!.distanceM);
    steer(offer.route, offer.next);
    if (fixRef.current) follow(fixRef.current);
  }, [offer, open, steer, follow]);

  // ---- What is drawn ----

  const status = useMemo(() => boatFixStatus(fix, nowMs, startedAtMs), [fix, nowMs, startedAtMs]);
  const live = status.state === 'live';
  const { kn: cruiseKn } = cruise;
  const guidance = useMemo(
    () => (route && progress && fix ? boatGuidance(route, progress, fix, cruiseKn) : null),
    [route, progress, fix, cruiseKn],
  );
  const panel = useMemo<BoatPanel>(() => {
    const index = progress?.next ?? 0;
    return {
      speed: fmtKnots(fix?.speedMps ?? null),
      course: fmtBearing(fix?.courseDeg ?? null),
      trip: fmtNm(tripM),
      route: route && {
        next: route.points[index]!.label,
        position: tr('{index} of {count}', { index: index + 1, count: route.points.length }),
        bearing: fmtBearing(guidance?.bearingDeg ?? null),
        distance: fmtNm(guidance?.distanceM ?? null),
        time: guidance ? fmtDuration(guidance.timeToNextMs) : DASH,
        offLine: offLineText(guidance?.offLineM ?? null),
        arrival: !guidance
          ? DASH
          : guidance.arrived
            ? tr('Arrived')
            : (guidance.arrivalAtMs - nowMs > SAME_DAY_MS ? fmtDayClock : fmtClock)(
                guidance.arrivalAtMs,
              ),
        arrivalBasis: guidance && !guidance.arrived ? arrivalBasisText(guidance) : '',
        remaining: fmtNm(guidance?.remainingM ?? null),
      },
    };
  }, [fix, tripM, route, progress, guidance, nowMs]);

  const courseLine = useMemo(() => courseLineFeatures(live ? fix : null), [live, fix]);
  // The way to the first point moves with the boat; the rest of the route does not.
  const approaching = progress?.next === 0 ? fix : null;
  const routeShape = useMemo(
    () => boatRouteFeatures(route, progress, approaching),
    [route, progress, approaching],
  );
  const mobShape = useMemo(() => mobFeatures(mob, fix), [mob, fix]);
  const mobNow = useMemo(() => (mob ? mobView(mob, fix, nowMs) : null), [mob, fix, nowMs]);
  const setOrientation = useCallback(
    (next: BoatOrientation) => void saveOrientation(next),
    [saveOrientation],
  );

  return {
    phase,
    error,
    retry,
    start,
    stop,
    endRoute,
    fix,
    status,
    panel,
    guidance,
    tripM,
    resetTrip,
    cruise,
    orientation,
    setOrientation,
    mapBearing: orientation === 'north-up' ? 0 : heldCourse,
    courseLine,
    routeShape,
    mobShape,
    route,
    nextPoint,
    previousPoint,
    canNext: route !== null && (progress?.next ?? 0) < route.points.length - 1,
    canPrevious: route !== null && (progress?.next ?? 0) > 0,
    mob: mobNow,
    markMob: mark,
    clearMob,
    resumable: route ? null : (offer?.route ?? null),
    resume,
    dismissResume,
    notices: NO_NOTICES,
    speedLimit: null,
  };
}
