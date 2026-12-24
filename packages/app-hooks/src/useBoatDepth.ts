import {
  BOAT_DEPTH_MARGIN_SETTING,
  BOAT_DRAFT_SETTING,
  booleanSetting,
  DEPTH_MARGIN_RANGE_M,
  DRAFT_MISSING_WARNINGS_TEXT,
  DRAFT_RANGE_M,
  fmtNm,
  numberSetting,
  safeDepthM,
  type LatLng,
  tr,
} from '@atlas/core';
import {
  checkDepths,
  courseLine,
  DEFAULT_DEPTH_LOOKAHEAD_M,
  depthHalfWidthM,
  DepthUnavailableError,
  depthWatchView,
  ROUTE_HALF_WIDTH_M,
  routeDepthReport,
  spokenHazard,
  type BoatFix,
  type BoatNotice,
  type DepthAnswer,
  type DepthSource,
  type RouteDepthReport,
} from '@atlas/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { usePersistedSetting, type SettingsAccess } from './usePersistedSetting.js';

/** How far ahead the boat screen may be told to look: a quarter to two nautical miles. */
export const DEPTH_LOOKAHEAD_CHOICES = [463, 926, 1852, 3704].map((metres) => ({
  metres,
  label: fmtNm(metres),
}));

const LOOKAHEAD_SETTING = numberSetting({
  key: 'boat.depthLookaheadM',
  scope: 'synced',
  defaultValue: DEFAULT_DEPTH_LOOKAHEAD_M,
  min: DEPTH_LOOKAHEAD_CHOICES[0]!.metres,
  max: DEPTH_LOOKAHEAD_CHOICES.at(-1)!.metres,
});

/** On this device: the one with a speaker at the helm. */
const SPOKEN_SETTING = booleanSetting({
  key: 'local.boat.depthSpoken',
  scope: 'local',
  defaultValue: true,
});

/** The boat below the waterline, and how the warnings are given. */
export interface BoatDepth {
  /** Metres. Null until the user has said. */
  draftM: number | null;
  marginM: number;
  /** Charted depth the boat needs: draft plus margin. Null without a draft. */
  safeM: number | null;
  /** Out of range is held to the range; null forgets the draft. */
  setDraftM: (metres: number | null) => void;
  setMarginM: (metres: number) => void;
  lookaheadM: number;
  setLookaheadM: (metres: number) => void;
  spoken: boolean;
  setSpoken: (on: boolean) => void;
}

const held = (metres: number, { min, max }: { min: number; max: number }) =>
  Math.min(max, Math.max(min, Math.round(metres * 100) / 100));

/**
 * Read once per client and handed to everything that judges a depth: two readers
 * of one setting would each keep their own copy, and the colours on the map could
 * disagree with the warnings.
 */
export function useBoatDepth(settings: SettingsAccess): BoatDepth {
  const draft = usePersistedSetting(settings, BOAT_DRAFT_SETTING);
  const margin = usePersistedSetting(settings, BOAT_DEPTH_MARGIN_SETTING);
  const lookahead = usePersistedSetting(settings, LOOKAHEAD_SETTING);
  const spoken = usePersistedSetting(settings, SPOKEN_SETTING);
  const { setValue: saveDraft } = draft;
  const { setValue: saveMargin } = margin;
  const { setValue: saveLookahead } = lookahead;
  const { setValue: saveSpoken } = spoken;
  const setDraftM = useCallback(
    (metres: number | null) => void saveDraft(metres === null ? null : held(metres, DRAFT_RANGE_M)),
    [saveDraft],
  );
  const setMarginM = useCallback(
    (metres: number) => void saveMargin(held(metres, DEPTH_MARGIN_RANGE_M)),
    [saveMargin],
  );
  const setLookaheadM = useCallback(
    (metres: number) => void saveLookahead(metres),
    [saveLookahead],
  );
  const setSpoken = useCallback((on: boolean) => void saveSpoken(on), [saveSpoken]);
  return useMemo(
    () => ({
      draftM: draft.value,
      marginM: margin.value,
      safeM: safeDepthM(draft.value, margin.value),
      setDraftM,
      setMarginM,
      lookaheadM: lookahead.value,
      setLookaheadM,
      spoken: spoken.value,
      setSpoken,
    }),
    [
      draft.value,
      margin.value,
      lookahead.value,
      spoken.value,
      setDraftM,
      setMarginM,
      setLookaheadM,
      setSpoken,
    ],
  );
}

// ---- Ahead of the boat ----

/** The boat asks at most this often; a slow boat moves two lengths in the meantime. */
const WATCH_EVERY_MS = 2_000;
/** The same warning is not said again within this, however the course wanders. */
const SAY_AGAIN_MS = 5 * 60_000;
/** Nor any warning this soon after another. */
const SAY_GAP_MS = 20_000;

export interface DepthWatch {
  /** Goes with the boat screen's other notices, nearest first. */
  notices: readonly BoatNotice[];
  /** What is being looked for, or why nothing is. Null where there is no depth data to look in. */
  line: string | null;
  caveat: string | null;
}

const NO_NOTICES: readonly BoatNotice[] = [];

/** Watches the charted depths ahead on the present course while `on`. */
export function useDepthWatch({
  on,
  live,
  fix,
  source,
  depth,
  speak,
  now = Date.now,
}: {
  on: boolean;
  /** The fix is fresh enough to be judged (B5). */
  live: boolean;
  fix: BoatFix | null;
  /** Null where Atlas has no depth data at all. */
  source: DepthSource | null;
  depth: BoatDepth;
  speak?: ((text: string) => void) | undefined;
  now?: () => number;
}): DepthWatch {
  const { safeM, lookaheadM, spoken } = depth;
  const [answer, setAnswer] = useState<{
    answer: DepthAnswer;
    lookM: number;
    speed: number | null;
  }>();
  const watching = on && live && source !== null && safeM !== null;

  const state = useRef({ busy: false, askedAtMs: -Infinity, run: 0 });
  const nowRef = useRef(now);
  nowRef.current = now;

  // A changed draft, distance or source makes the answer on screen an answer to
  // another question.
  useEffect(() => {
    const current = state.current;
    current.run += 1;
    current.busy = false;
    current.askedAtMs = -Infinity;
    setAnswer(undefined);
  }, [watching, source, safeM, lookaheadM]);

  useEffect(() => {
    if (!watching || !fix) return;
    const current = state.current;
    const atMs = nowRef.current();
    if (current.busy || atMs - current.askedAtMs < WATCH_EVERY_MS) return;
    current.busy = true;
    current.askedAtMs = atMs;
    const { run } = current;
    const lookM = fix.courseDeg === null ? 0 : lookaheadM;
    checkDepths(source, courseLine(fix, fix.courseDeg, lookM), {
      safeM,
      halfWidthM: depthHalfWidthM(fix.accuracyM),
      fromBoat: true,
    })
      .catch((): DepthAnswer => 'unavailable')
      .then((found) => {
        if (state.current.run !== run) return;
        current.busy = false;
        setAnswer({ answer: found, lookM, speed: fix.speedMps });
      });
  }, [watching, fix, source, safeM, lookaheadM]);

  const view = useMemo(
    () =>
      watching && answer
        ? depthWatchView(answer.answer, { safeM, lookM: answer.lookM, speedMps: answer.speed })
        : null,
    [watching, answer, safeM],
  );

  // When each notice was first raised, for as long as it stays.
  const raised = useRef(new Map<string, number>());
  const notices = useMemo(() => {
    if (!view || view.notices.length === 0) {
      raised.current.clear();
      return NO_NOTICES;
    }
    const before = raised.current;
    raised.current = new Map(
      view.notices.map(({ id }) => [id, before.get(id) ?? nowRef.current()] as const),
    );
    return view.notices.map((notice) => ({ ...notice, atMs: raised.current.get(notice.id)! }));
  }, [view]);

  const said = useRef({ lastMs: -Infinity, byText: new Map<string, number>() });
  const speakRef = useRef(speak);
  speakRef.current = speak;
  const urgent = view?.urgent ?? null;
  useEffect(() => {
    if (!urgent || !spoken) return;
    const atMs = nowRef.current();
    const text = spokenHazard(urgent);
    const { lastMs, byText } = said.current;
    if (atMs - lastMs < SAY_GAP_MS || atMs - (byText.get(text) ?? -Infinity) < SAY_AGAIN_MS) return;
    said.current.lastMs = atMs;
    byText.set(text, atMs);
    speakRef.current?.(text);
  }, [urgent, spoken]);

  if (!on || !source) return { notices: NO_NOTICES, line: null, caveat: null };
  if (safeM === null)
    return { notices: NO_NOTICES, line: DRAFT_MISSING_WARNINGS_TEXT, caveat: null };
  if (!live) {
    return { notices: NO_NOTICES, line: tr('Depths ahead: waiting for a position'), caveat: null };
  }
  return {
    notices,
    line: view?.line ?? tr('Reading the depths…'),
    caveat: view?.caveat ?? null,
  };
}

// ---- Along a plan ----

/** A point is dragged through many places on its way to the one that counts. */
const PLAN_SETTLE_MS = 400;

export type RouteDepths =
  /** No depth data, or no line to check. */
  | { state: 'off' }
  | { state: 'no-draft' }
  | { state: 'checking' }
  | { state: 'done'; report: RouteDepthReport };

const OFF: RouteDepths = { state: 'off' };

/** Checks a drawn plan, leg by leg, against the charted depths. */
export function useRouteDepths(
  source: DepthSource | null,
  /** Every vertex of every leg; null for a plan that is not a boat's. */
  legs: readonly (readonly LatLng[])[] | null,
  legsM: readonly number[],
  safeM: number | null,
): RouteDepths {
  const [done, setDone] = useState<{ key: string; report: RouteDepthReport } | null>(null);
  // By content: the planner makes new arrays on every render.
  const line = legs?.flatMap((leg, i) => (i === 0 ? leg : leg.slice(1))) ?? [];
  const key =
    source && safeM !== null && line.length > 1
      ? JSON.stringify([safeM, legsM.map(Math.round), line.map(({ lat, lng }) => [lat, lng])])
      : null;
  const input = useRef({ line, legsM });
  input.current = { line, legsM };

  // A report belongs to the data it came from as well.
  useEffect(() => setDone(null), [source]);
  useEffect(() => {
    if (!key || !source || safeM === null) return;
    const { line: asked, legsM: lengths } = input.current;
    const gone = new AbortController();
    const report = (answer: DepthAnswer) => {
      if (gone.signal.aborted) return;
      const halfWidthM = ROUTE_HALF_WIDTH_M;
      setDone({ key, report: routeDepthReport(answer, { safeM, legsM: lengths, halfWidthM }) });
    };
    const timer = setTimeout(() => {
      checkDepths(source, asked, { safeM, halfWidthM: ROUTE_HALF_WIDTH_M }, gone.signal).then(
        report,
        (error: unknown) => {
          if (!(error instanceof DepthUnavailableError) && !gone.signal.aborted) {
            console.warn('depths along the route', error);
          }
          report('unavailable');
        },
      );
    }, PLAN_SETTLE_MS);
    return () => {
      clearTimeout(timer);
      gone.abort();
    };
  }, [key, source, safeM]);

  if (!source || line.length < 2) return OFF;
  if (safeM === null) return { state: 'no-draft' };
  return done && done.key === key ? { state: 'done', report: done.report } : { state: 'checking' };
}
