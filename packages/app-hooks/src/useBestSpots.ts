/**
 * "Best spots in view" — the shortlist, and the *when* that goes with it
 * (designed in docs/FISH-HUNT-ENGINE.md § UX).
 *
 * The derived surface answers **where**. It has nothing to say about tonight,
 * and that is by design: D3 keeps structure and conditions apart, because
 * bottom structure is the same next week and the wind is not. This hook is
 * where the two halves are put back together for the user — "prime structure ·
 * best window 05:10–08:00" is one thought, and it reads as one only if the same
 * code owns both ends of it.
 *
 * Three decisions worth stating, because each rejects an obvious alternative:
 *
 * - **One forecast for the whole shortlist**, taken at the strongest spot. The
 *   eight spots share a viewport ~10 km across, met.no's own grid is ~1 km, and
 *   its terms explicitly ask for no synthetic polling — so eight point requests
 *   would buy noise at the cost of exactly the behaviour we are asked not to
 *   have. The window is a property of the *area*, and is presented as one.
 * - **One day at a time.** A window is calculated inside the chosen calendar
 *   day so tomorrow's dawn cannot displace an answer for today.
 * - **The list never fetches on its own.** It is asked for when it is opened and
 *   when the map settles somewhere new — panning with it open must not become a
 *   load generator against the derive service or the router.
 */

import {
  assessConditions,
  bestWindows,
  buildPlanner,
  roePhenologyAt,
  type ActivityRating,
  type HuntConditionsProfile,
  type PlannerHour,
  type RoePhenology,
  type TideEvent,
  type WeatherForecast,
} from '@atlas/conditions';
import {
  standScentExposure,
  type LatLng,
  type LngLatBbox,
  type StandScentVerdict,
  tr,
} from '@atlas/core';
import {
  CELL_ZOOM,
  fishSpecies,
  potentialSpotsUrl,
  type FishingFrom,
  type PotentialArea,
  type FishingLake,
  quarry,
  SHORE_FISHING_LAYER,
  shoreConditionsUrl,
  type ShoreConditions,
  type ShoreTides,
  SPOT_LIMIT,
  type PotentialSpot,
  type PotentialSpotsResponse,
  type SurfaceVocabulary,
} from '@atlas/potential';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type {
  PotentialCache,
  PotentialConnection,
  PotentialTargetSelection,
  PotentialView,
} from './usePotential.js';
import type { PlanningArea } from './usePlanningAreas.js';

/** The stretch of the day worth planning around, at the top spot's coordinates. */
export interface SpotsWindow {
  readonly startMs: number;
  readonly endMs: number;
  /** The best hour inside it — what a countdown would count to. */
  readonly peakMs: number;
  /** 0..100, the conditions engine's own weighted score at the peak. */
  readonly score: number;
  readonly rating: ActivityRating;
  /** The hours that score about as well as the best one: what is worth telling someone. */
  readonly coreStartMs: number;
  readonly coreEndMs: number;
  /** The best hours lie in the half light, when that is a better word for them than the clock. */
  readonly light: 'dawn' | 'dusk' | null;
  /** The rest of the day scores about the same, so no part of it is worth naming. */
  readonly even: boolean;
  /** The peak hour's one-line takeaway, naming driver and limiter. */
  readonly summary: string;
  /** Meteorological direction the wind comes from at the peak hour. */
  readonly windFromDeg: number | null;
}

export type StandWindRisk = StandScentVerdict | null;

/**
 * Does the forecast carry the caller's scent onto the ground this stand
 * watches? The arithmetic is `standScentExposure` in `@atlas/core`, weighted
 * across the whole persisted rose rather than the aim alone — shared with the
 * saved-stand board so the shortlist that proposed a stand and the board that
 * ranks it later cannot give a hunter two different verdicts about one wind.
 */
export function standWindRisk(
  spot: Pick<PotentialSpot, 'stand'>,
  window: Pick<SpotsWindow, 'windFromDeg'> | null,
): StandWindRisk {
  if (!spot.stand) return null;
  return standScentExposure(spot.stand, window?.windFromDeg)?.verdict ?? null;
}

export type BestSpotsStatus = 'off' | 'loading' | 'ready' | 'empty' | 'error';

export interface BestSpotsState {
  readonly status: BestSpotsStatus;
  readonly mode: 'habitat' | 'stands';
  readonly spots: readonly PotentialSpot[];
  /** Today's window at the top spot, or null when today has none. */
  readonly window: SpotsWindow | null;
  /**
   * Why there is no window, when there is none. Separate from `note` because a
   * flat forecast says nothing about whether the *water* is any good.
   */
  readonly windowNote: string | null;
  /** Next-day conditions offered by the fishing shortlist from the same forecast. */
  readonly tomorrow: { readonly window: SpotsWindow | null; readonly note: string | null } | null;
  /** Shore fishing: the tide at the top spot, null when no prediction was to be had. */
  readonly tides?: ShoreTides | null;
  /** Biological phase for the roe-rut tactic; never a legal-season claim. */
  readonly huntPhase: RoePhenology | null;
  /** Why the list is empty or short — the surface's own words. */
  readonly note: string | null;
  /** Cells under this view that are still being derived. */
  readonly pending: number;
  /** Whether walk-in times could be asked for at all. */
  readonly accessAvailable: boolean;
  readonly saved?: boolean;
  /** Ask again for the current view (the list's own refresh button). */
  readonly refresh: () => void;
}

const IDLE: BestSpotsState = {
  status: 'off',
  mode: 'habitat',
  spots: [],
  window: null,
  windowNote: null,
  tomorrow: null,
  huntPhase: null,
  note: null,
  pending: 0,
  accessAvailable: false,
  refresh: () => {},
};

/** What the shortlist holds, per surface vocabulary. */
const SPOTS_NOUN: Record<SurfaceVocabulary, string> = {
  fishing: tr('fishing spots'),
  hunt: 'stands',
  habitat: 'habitat',
};

/** How long after the map settles before the shortlist is asked for again. */
const DEBOUNCE_MS = 600;

const HOUR_MS = 3600_000;

type SpotForecastOptions = {
  vocabulary: SurfaceVocabulary;
  species?: string | null;
  huntProfile?: HuntConditionsProfile;
  /** Set on the coast only; null when the tide is unknown. */
  tides?: readonly TideEvent[] | null;
  now?: Date;
};

/** Points on the 0..100 scale that no forecast this rough can tell apart. */
const ABOUT_AS_GOOD = 5;

/** Fewer hours than this left of a day are too few to call it even. */
const EVEN_MIN_HOURS = 6;

/** The hours around the best one that score about the same, never fewer than two. */
function coreHours(rows: readonly PlannerHour[], peak: number): { from: number; to: number } {
  const scoreAt = (i: number) => rows[i]?.assessment?.score ?? Number.NEGATIVE_INFINITY;
  const joined = (i: number) =>
    rows[i] !== undefined && rows[i - 1] !== undefined
      ? rows[i]!.timeMs - rows[i - 1]!.timeMs <= 1.5 * HOUR_MS
      : false;
  const enough = scoreAt(peak) - ABOUT_AS_GOOD;
  let from = peak;
  let to = peak;
  while (joined(from) && scoreAt(from - 1) >= enough) from--;
  while (joined(to + 1) && scoreAt(to + 1) >= enough) to++;
  if (from === to) {
    if (joined(from) && !(joined(to + 1) && scoreAt(to + 1) > scoreAt(from - 1))) from--;
    else if (joined(to + 1)) to++;
  }
  return { from, to };
}

/** Whether a short stretch lies around sunrise or sunset, and which. */
function halfLight(
  rows: readonly PlannerHour[],
  { from, to }: { from: number; to: number },
): 'dawn' | 'dusk' | null {
  // Half a day that happens to end at sunset is not dusk.
  if (to - from + 1 > 3) return null;
  for (let i = from; i <= to; i++) {
    const altitude = rows[i]!.sunAltitudeDeg;
    if (altitude < -8 || altitude > 5) continue;
    const change =
      (rows[i + 1] ?? rows[i]!).sunAltitudeDeg - (rows[i - 1] ?? rows[i]!).sunAltitudeDeg;
    // Near midnight and midday in the north the sun is low without rising or setting.
    if (Math.abs(change) < 2) continue;
    return change > 0 ? 'dawn' : 'dusk';
  }
  return null;
}

/**
 * Clip hourly rows to a local calendar day. Advancing the date keeps the
 * midnight boundaries correct on both daylight-saving transitions.
 */
function conditionsForDay(
  planner: readonly PlannerHour[],
  opts: SpotForecastOptions,
  now: Date,
  dayOffset: 0 | 1,
): { window: SpotsWindow | null; hasForecast: boolean } {
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  day.setDate(day.getDate() + dayOffset);
  const dayStart = day.getTime();
  day.setDate(day.getDate() + 1);
  const dayEnd = day.getTime();
  const rows = planner.filter((row) => row.timeMs + HOUR_MS > dayStart && row.timeMs < dayEnd);
  const best = bestWindows(rows, { count: 1 })[0];
  if (!best) return { window: null, hasForecast: rows.length > 0 };
  const peak = rows[best.peakIdx]!;
  const core = coreHours(rows, best.peakIdx);
  const start = rows[best.startIdx]!;
  const end = rows[best.endIdx]!;
  const assessment =
    peak.assessment ??
    assessConditions(opts.vocabulary === 'hunt' ? 'hunting' : 'fishing', {
      point: peak.point,
      sunAltitudeDeg: peak.sunAltitudeDeg,
      pressureTrendHpa: peak.pressureTrendHpa,
      species: opts.species ?? null,
      huntProfile: opts.huntProfile,
    });
  return {
    hasForecast: true,
    window: {
      startMs: Math.max(start.timeMs, dayStart),
      endMs: Math.min(end.timeMs + HOUR_MS, dayEnd),
      peakMs: Math.max(peak.timeMs, dayStart),
      score: Math.round(assessment.score),
      rating: assessment.rating,
      coreStartMs: Math.max(rows[core.from]!.timeMs, dayStart),
      coreEndMs: Math.min(rows[core.to]!.timeMs + HOUR_MS, dayEnd),
      light: halfLight(rows, core),
      even: rows.length >= EVEN_MIN_HOURS && core.to - core.from + 1 >= rows.length * 0.75,
      summary: assessment.summary,
      windFromDeg: peak.point.windFromDir ?? null,
    },
  };
}

function spotPlanner(forecast: WeatherForecast, opts: SpotForecastOptions, now: Date) {
  return buildPlanner(forecast, {
    kind: opts.vocabulary === 'hunt' ? 'hunting' : 'fishing',
    species: opts.species ?? null,
    huntProfile: opts.huntProfile,
    ...(opts.tides === undefined ? {} : { tides: opts.tides }),
    now,
  });
}

/** Today's best window at a point, or null when no stretch clears the bar. */
export function windowForToday(
  forecast: WeatherForecast,
  opts: SpotForecastOptions,
): SpotsWindow | null {
  const now = opts.now ?? new Date();
  return conditionsForDay(spotPlanner(forecast, opts, now), opts, now, 0).window;
}

/** The bbox as a key, so a pan of a few metres is not a new request. */
function viewKey(bbox: LngLatBbox | undefined): string {
  return bbox ? bbox.map((n) => n.toFixed(4)).join(',') : '';
}

function intersects(a: LngLatBbox, b: LngLatBbox): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

/** The forecast at one point, null until it is there. The two decimals keep the requests few. */
function useForecast(
  origin: string,
  lat: number | null,
  lng: number | null,
): WeatherForecast | null {
  const [answer, setAnswer] = useState<{ url: string; data: WeatherForecast } | null>(null);
  const url =
    lat === null || lng === null
      ? null
      : `${origin}/api/weather?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}`;
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as WeatherForecast;
        if (!cancelled) setAnswer({ url, data });
      } catch {
        // A missing forecast costs the window, never the spots.
        if (!cancelled) setAnswer(null);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url]);
  return answer?.url === url ? answer.data : null;
}

/** When to fish the lake a card is about, from the same forecast and rules as the shortlist. */
export function useLakeBite(
  origin: string,
  target: string | null,
  at: LatLng | null,
): { readonly day: 'today' | 'tomorrow'; readonly window: SpotsWindow } | null {
  const on = target !== null && at !== null;
  const lat = on ? Number(at.lat.toFixed(2)) : null;
  const lng = on ? Number(at.lng.toFixed(2)) : null;
  const forecast = useForecast(origin, lat, lng);
  return useMemo(() => {
    if (!forecast || !target) return null;
    const options: SpotForecastOptions = {
      vocabulary: 'fishing',
      species: fishSpecies(target)?.conditionsSpecies ?? null,
    };
    const now = new Date();
    const planner = spotPlanner(forecast, options, now);
    const today = conditionsForDay(planner, options, now, 0).window;
    if (today) return { day: 'today', window: today };
    const tomorrow = conditionsForDay(planner, options, now, 1).window;
    return tomorrow ? { day: 'tomorrow', window: tomorrow } : null;
  }, [forecast, target]);
}

/** Longer than this the good hours are a part of the day, not a time to be there. */
const LONG_CORE_MS = 3 * HOUR_MS;

/**
 * When to go, no more exactly than a forecast of light and weather can say it: a stretch of hours,
 * never one of them, and "much the same all day" where that is what the forecast says.
 */
export function biteTimes(window: SpotsWindow, fmt: (ms: number) => string): string {
  if (window.even) return tr('much the same all day');
  const time = `${fmt(window.coreStartMs)}–${fmt(window.coreEndMs)}`;
  if (window.coreEndMs - window.coreStartMs > LONG_CORE_MS) {
    return tr('favourable from {from} to {to}', {
      from: fmt(window.coreStartMs),
      to: fmt(window.coreEndMs),
    });
  }
  if (window.light === 'dusk') return tr('most favourable around dusk, {time}', { time });
  if (window.light === 'dawn') return tr('most favourable around dawn, {time}', { time });
  return tr('best estimated conditions around {time}', { time });
}

/** "Today: most favourable around dusk, 15:00–17:00". */
export function lakeBiteLabel(
  bite: { readonly day: 'today' | 'tomorrow'; readonly window: SpotsWindow },
  fmt: (ms: number) => string,
): string {
  const times = biteTimes(bite.window, fmt);
  return bite.day === 'today'
    ? tr('Today: {times}', { times })
    : tr('Tomorrow: {times}', { times });
}

export function useBestSpots(
  origin: string,
  selection: PotentialTargetSelection | null,
  view: PotentialView | null,
  opts: {
    /** The list is open. Closed, this hook does nothing at all. */
    readonly enabled: boolean;
    /** `usePotential`'s digest: a cell landing is a reason to ask again. */
    readonly readyKey?: string;
    readonly vocabulary?: SurfaceVocabulary;
    readonly limit?: number;
    /** Visible saved permit areas; hunting stands and their aim are clipped to them. */
    readonly areas?: readonly PlanningArea[];
    readonly lake?: FishingLake | null;
    /** Lakes: where the list may assume the angler is. The bank unless said otherwise. */
    readonly from?: FishingFrom;
    readonly connection?: PotentialConnection;
    readonly cache?: PotentialCache<PotentialSpotsQuery, PotentialSpotsResponse>;
  },
): BestSpotsState {
  const [answer, setAnswer] = useState<{
    view: string;
    data: PotentialSpotsResponse;
    saved: boolean;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [loading, setLoading] = useState(false);
  const [nonce, setNonce] = useState(0);

  const layer = selection?.layer ?? null;
  const target = selection?.target ?? '';
  const vocabulary = opts.vocabulary ?? 'fishing';
  const mode = vocabulary === 'hunt' ? 'stands' : 'habitat';
  const limit = opts.limit ?? SPOT_LIMIT;
  const bbox = view?.bbox;
  const zoom = view?.zoom ?? 0;
  const timeoutMs = opts.connection?.timeoutMs;
  const cache = opts.cache;
  const lake = opts.lake;
  const from = opts.from ?? 'bank';
  const active = opts.enabled && layer !== null && bbox !== undefined && zoom >= CELL_ZOOM;
  const relevantAreas =
    bbox && vocabulary === 'hunt'
      ? (opts.areas ?? []).filter((area) => intersects(area.bbox, bbox))
      : [];
  const areas = relevantAreas.map(({ name, polygons }) => ({ name, polygons }));
  const areaRequest = areas.length ? JSON.stringify(areas) : '';
  // Everything the request is made of, so the effect below can depend on the
  // *request* rather than on a bbox array that is new on every render.
  const frame = active
    ? `${origin}/${layer}/${target}/${limit}/${viewKey(bbox)}/${areaRequest}/${lake?.id ?? ''}/${from}`
    : '';
  const key = frame ? `${frame}/${opts.readyKey ?? ''}/${nonce}` : '';
  const current = answer?.view === frame ? answer : null;
  const response = current?.data;
  const saved = current?.saved ?? false;

  // A new area, target or nonce starts a fresh answer: the counts and the
  // numbering belong to the request that produced them.
  useEffect(() => {
    if (!active) {
      setAnswer(null);
      setFailed(false);
      setUnreachable(false);
    }
  }, [active]);

  useEffect(() => {
    if (!active || !layer || !bbox) return;
    let cancelled = false;
    let live = false;
    const query = {
      origin,
      layer,
      target,
      bbox,
      limit,
      ...(areas.length ? { areas } : {}),
      ...(lake ? { lake } : {}),
      ...(from === 'boat' ? { from } : {}),
    };
    const update = (data: PotentialSpotsResponse, saved: boolean) => {
      if (!cancelled) setAnswer({ view: frame, data, saved });
    };
    setLoading(true);
    setFailed(false);
    setUnreachable(false);
    const timer = setTimeout(() => {
      const stored = cache?.read(query).catch(() => null);
      void stored?.then((stored) => {
        if (stored && !live) {
          setAnswer((previous) =>
            cancelled || (previous?.view === frame && !previous.saved)
              ? previous
              : { view: frame, data: stored, saved: true },
          );
        }
      });
      void (async () => {
        let connected = false;
        try {
          const signal = timeoutMs ? AbortSignal.timeout(timeoutMs) : undefined;
          const url = potentialSpotsUrl(origin, layer, target, bbox, limit, from);
          const res =
            areas.length || lake
              ? await fetch(url, {
                  method: 'POST',
                  signal,
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({
                    bbox,
                    limit,
                    ...(areas.length ? { areas } : {}),
                    ...(lake ? { lake: { name: lake.name, polygons: lake.polygons } } : {}),
                    ...(from === 'boat' ? { from } : {}),
                  }),
                })
              : await fetch(url, signal ? { signal } : undefined);
          connected = true;
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          const received = (await res.json()) as PotentialSpotsResponse;
          if (cancelled) return;
          live = true;
          update(received, false);
          if (received.pending === 0) {
            void cache?.write(query, received).catch(() => undefined);
          }
          setFailed(false);
        } catch {
          const fallback = await stored;
          if (fallback) update(fallback, true);
          if (!cancelled) {
            setFailed(true);
            setUnreachable(!connected && Boolean(timeoutMs));
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      })();
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      setLoading(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` spells out the whole request; its parts are new on every render.
  }, [key, timeoutMs, cache]);

  // One forecast for the shortlist, at its strongest spot — see the file note.
  const top = response?.spots[0]?.position;
  // A habitat surface has no "when": nobody is casting or sitting out, so a
  // fishing window beside it would be an answer to a question nobody asked.
  const timed = vocabulary !== 'habitat';
  const forecastLat = top && !saved && timed ? Number(top.lat.toFixed(2)) : null;
  const forecastLng = top && !saved && timed ? Number(top.lng.toFixed(2)) : null;
  const forecast = useForecast(origin, forecastLat, forecastLng);
  const huntProfile = vocabulary === 'hunt' ? quarry(target)?.conditionsProfile : undefined;
  // On the coast the tide decides the hour as much as the light does. Three decimals, because a
  // coarser position can land on a hill.
  const tideUrl =
    layer === SHORE_FISHING_LAYER && !saved && top
      ? shoreConditionsUrl(origin, {
          lat: Number(top.lat.toFixed(3)),
          lng: Number(top.lng.toFixed(3)),
        })
      : null;
  const [tideAnswer, setTideAnswer] = useState<{ url: string; tides: ShoreTides | null }>();
  useEffect(() => {
    if (!tideUrl) return;
    let cancelled = false;
    void (async () => {
      let tides: ShoreTides | null = null;
      try {
        const res = await fetch(tideUrl);
        if (res.ok) tides = ((await res.json()) as ShoreConditions).tides;
      } catch {
        // The spots stand without it, and the panel says the tide is missing.
      }
      if (!cancelled) setTideAnswer({ url: tideUrl, tides });
    })();
    return () => {
      cancelled = true;
    };
  }, [tideUrl]);
  const tides = tideUrl && tideAnswer?.url === tideUrl ? tideAnswer.tides : undefined;
  const awaitingTides = tideUrl !== null && tides === undefined;

  const forecasts = useMemo(() => {
    if (!forecast || saved || awaitingTides) return null;
    const options = {
      vocabulary,
      species: fishSpecies(target)?.conditionsSpecies ?? null,
      huntProfile,
      ...(tides === undefined ? {} : { tides: tides?.events ?? null }),
    };
    const now = new Date();
    const planner = spotPlanner(forecast, options, now);
    return {
      today: conditionsForDay(planner, options, now, 0).window,
      tomorrow: vocabulary === 'fishing' ? conditionsForDay(planner, options, now, 1) : null,
    };
  }, [forecast, saved, vocabulary, target, huntProfile, tides, awaitingTides]);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);

  return useMemo((): BestSpotsState => {
    if (!active) return { ...IDLE, mode, refresh };
    const window = forecasts?.today ?? null;
    const tomorrow = forecasts?.tomorrow;
    const base = {
      mode: response?.mode ?? mode,
      spots: response?.spots ?? [],
      window,
      tomorrow: tomorrow
        ? {
            window: tomorrow.window,
            note: tomorrow.window
              ? null
              : tomorrow.hasForecast
                ? tr('No standout bite window tomorrow.')
                : tr('Tomorrow’s forecast is unavailable.'),
          }
        : null,
      huntPhase: huntProfile === 'roe-rut' ? roePhenologyAt(new Date()) : null,
      windowNote: !timed
        ? null
        : saved
          ? vocabulary === 'hunt'
            ? tr('Connect for current wind.')
            : tr('Connect for current fishing conditions.')
          : forecasts && !window
            ? vocabulary === 'hunt'
              ? tr('No standout window left today.')
              : tr('No standout bite window left today.')
            : null,
      note: saved
        ? [
            tr('Saved {spotsNoun} · connect to refresh.', { spotsNoun: SPOTS_NOUN[vocabulary] }),
            response?.note,
          ]
            .filter(Boolean)
            .join(' ')
        : (response?.note ?? null),
      ...(tides === undefined ? {} : { tides }),
      pending: response?.pending ?? 0,
      accessAvailable: response?.accessAvailable ?? false,
      saved,
      refresh,
    };
    if (failed && !response) {
      return {
        ...base,
        status: 'error',
        note: unreachable
          ? vocabulary === 'hunt'
            ? tr('Connect to Atlas to plan stands in this view.')
            : tr('Connect to Atlas to find {spotsNoun} in this view.', {
                spotsNoun: SPOTS_NOUN[vocabulary],
              })
          : tr('Could not read this area.'),
      };
    }
    if (!response || (loading && !saved && response.spots.length === 0)) {
      return { ...base, status: 'loading' };
    }
    // An empty shortlist is a finding, not a failure — the note says which one.
    return { ...base, status: base.spots.length === 0 ? 'empty' : 'ready' };
  }, [
    active,
    response,
    saved,
    forecasts,
    huntProfile,
    tides,
    failed,
    unreachable,
    loading,
    vocabulary,
    timed,
    mode,
    refresh,
  ]);
}

export interface PotentialSpotsQuery extends PotentialTargetSelection {
  readonly origin: string;
  readonly bbox: LngLatBbox;
  readonly limit: number;
  readonly areas?: readonly PotentialArea[];
  readonly lake?: FishingLake;
  /** Absent for the bank, so lists kept from before there was a choice are still found. */
  readonly from?: FishingFrom;
}

/**
 * The number the list shows for a spot's walk in, or null when there is none.
 * Shared so both clients round and hedge the same way.
 */
export function spotWalkLabel(spot: Pick<PotentialSpot, 'access'>): string | null {
  if (!spot.access) return null;
  // On a lake the straight line to the nearest road can cross the water, so it is no walk at all.
  if (spot.access.pathM !== undefined && spot.access.approximate) return tr('no mapped path');
  const minutes = Math.max(1, Math.round(spot.access.durationS / 60));
  const time =
    minutes >= 60
      ? tr('{minutes} h {minutes2} min', {
          minutes: Math.floor(minutes / 60),
          minutes2: minutes % 60,
        })
      : `${minutes} min`;
  // The tilde is not decoration: it marks a walk the router could not actually
  // follow, computed straight-line over ground that may be a bog.
  return tr('{value}{time} from the road', { value: spot.access.approximate ? '≈' : '', time });
}

/** Metres from the nearest path a spot can lie and still be beside it: the cast, and the bank. */
const BESIDE_PATH_M = 100;

/** Rounded as coarsely as a walk is judged. */
function aboutM(metres: number): number {
  const step = metres < 100 ? 10 : metres < 1000 ? 50 : 100;
  return Math.max(step, Math.round(metres / step) * step);
}

/** How a lake spot is reached, with what nobody has checked said out loud. Null on other surfaces. */
export function spotAccessNote(spot: Pick<PotentialSpot, 'access' | 'offshoreM'>): string | null {
  const { access, offshoreM } = spot;
  if (offshoreM !== undefined) {
    return tr('About {offshoreM} m from land, so it takes a boat.', { offshoreM });
  }
  if (!access) return tr('How to get here is not known.');
  if (access.pathM === undefined) return null;
  if (access.approximate) {
    return tr(
      'No mapped path leads here. The road is about {roadM} m away in a straight line, which may cross water.',
      { roadM: aboutM(access.distanceM) },
    );
  }
  const minutes = Math.max(1, Math.round(access.durationS / 60));
  return access.pathM > BESIDE_PATH_M
    ? tr('About {minutes} min on foot from the road, then {pathM} m without a mapped path.', {
        minutes,
        pathM: aboutM(access.pathM),
      })
    : tr('About {minutes} min on foot from the road.', { minutes });
}

/** The way to a lake spot in a list row, short enough that no warning is cut off. */
function shortAccess(spot: Pick<PotentialSpot, 'access' | 'offshoreM'>): string | null {
  const { access } = spot;
  if (spot.offshoreM !== undefined || !access?.approximate || access.pathM === undefined) {
    return spotAccessNote(spot);
  }
  return tr('No mapped path, about {roadM} m from the road.', { roadM: aboutM(access.distanceM) });
}

/** What a lake spot's row says under its reason: the lake, the way there, and doubt about the fish. */
export function lakeSpotNote(
  spot: Pick<PotentialSpot, 'access' | 'offshoreM' | 'lake' | 'fish'>,
  opts: { readonly nameLake: boolean },
): string | null {
  const access = shortAccess(spot);
  if (!access) return null;
  return [
    ...(opts.nameLake && spot.lake ? [`${spot.lake}.`] : []),
    access,
    ...(spot.fish?.status === 'lost' || spot.fish?.status === 'not-mentioned'
      ? [tr('The fish may not live in this lake.')]
      : []),
  ].join(' ');
}
