import { haversineM, type LatLng, tr } from '@atlas/core';
import {
  nearbyStopFeatures,
  nearbyStopsFrame,
  pickServiceEntries,
  SERVICE_FALLBACK_COLOUR,
  serviceRouteFeatures,
  serviceRouteFrame,
  stopGroups,
  TransitError,
  type ServiceRouteView,
  type TransitDeparture,
  type TransitLocation,
  type TransitNearbyQuery,
  type TransitNearbyResult,
  type TransitServiceEntry,
  type TransitServiceQuery,
  type TransitServiceRoute,
  type TransitStopGroup,
  type TransitWalk,
} from '@atlas/transit';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

const REFRESH_MS = 30_000;
/** Asleep or behind another tab: look again soon, without asking Entur. */
const HIDDEN_RETRY_MS = 5_000;
const TICK_MS = 10_000;
/** Older than this, a "live" time is only a memory of one. */
const STALE_MS = 120_000;
const FIRST_STOPS = 6;
const MORE_STOPS = 6;
/** Closer than this there is no walk worth drawing. */
const AT_THE_STOP_M = 20;

/** What each platform supplies. The object must be stable across renders. */
export interface NearbyTransitSeams {
  nearby: (query: TransitNearbyQuery, signal: AbortSignal) => Promise<TransitNearbyResult>;
  service: (query: TransitServiceQuery, signal: AbortSignal) => Promise<TransitServiceRoute>;
  /** The walk on real paths. Rejecting is fine: the map then draws none. */
  walk: (from: LatLng, to: LatLng, signal: AbortSignal) => Promise<TransitWalk>;
  /** Whether anybody can see the screen. */
  visible: () => boolean;
}

/** `card`: rows in the place card. `all`: every stop. `route`: one service on the map. */
export type NearbyTransitView = 'card' | 'all' | 'route';

export interface NearbyTransitRoute {
  entry: TransitServiceEntry;
  /** The run on the map; the user can move to a later one. */
  departure: TransitDeparture;
  route: TransitServiceRoute | null;
  loading: boolean;
  error: string | null;
  walk: TransitWalk | null;
  /** Index into `route.calls`. */
  selectedStop: number | null;
  features: ReturnType<typeof serviceRouteFeatures>;
  /** The camera holds the run to its end rather than the boarding end. */
  whole: boolean;
  frame: ReturnType<typeof serviceRouteFrame>;
  /**
   * Names the framing, and is null until there is something settled to frame. The
   * camera moves when this changes and at no other time, so a refresh leaves it be.
   */
  frameKey: string | null;
}

/** The listed stops on the map, for as long as the full list is open. */
export interface NearbyTransitStops {
  /** Null while a route covers the list and the map shows that instead. */
  features: ReturnType<typeof nearbyStopFeatures> | null;
  frame: ReturnType<typeof nearbyStopsFrame>;
  /** As on the route: the camera moves when this changes and at no other time. */
  frameKey: string | null;
}

export interface NearbyTransit {
  /** Names the place this is about; null when there is none. */
  placeKey: string | null;
  /** The place card's departures section is unfolded. */
  open: boolean;
  setOpen: (open: boolean) => void;
  view: NearbyTransitView;
  /** The full list is open, or waiting under the route that was opened from it. */
  allOpen: boolean;
  showAll: () => void;
  openRoute: (entry: TransitServiceEntry) => void;
  /** One step back: route → where it was opened from → the card. */
  back: () => void;
  /** Null until the first answer. */
  groups: TransitStopGroup[] | null;
  compact: TransitStopGroup[];
  loading: boolean;
  error: string | null;
  /** The times on screen are no longer being confirmed. */
  stale: boolean;
  updatedMs: number | null;
  nowMs: number;
  refresh: () => void;
  /** Null when there are no more stops to find. */
  loadMore: (() => void) | null;
  stops: NearbyTransitStops | null;
  /** The stop marked on the map and in the list. */
  highlighted: string | null;
  /** Mark a stop because its departures were touched, pointed at or focused. */
  highlightStop: (stopId: string) => void;
  /** The stop last picked on the map; `count` tells picking it again from a redraw. */
  revealed: { stopId: string; count: number } | null;
  /** Mark a stop picked on the map and bring its departures into view. */
  revealStop: (stopId: string) => void;
  route: NearbyTransitRoute | null;
  selectDeparture: (departure: TransitDeparture) => void;
  selectStop: (index: number | null) => void;
  setWhole: (whole: boolean) => void;
}

interface Session {
  key: string | null;
  open: boolean;
  view: NearbyTransitView;
  /** Where Back from the route goes. */
  from: 'card' | 'all';
  stops: number;
  highlighted: string | null;
  revealed: { stopId: string; count: number } | null;
  entry: TransitServiceEntry | null;
  departure: TransitDeparture | null;
  selectedStop: number | null;
  whole: boolean;
}

const closed = (key: string | null): Session => ({
  key,
  open: false,
  view: 'card',
  from: 'card',
  stops: FIRST_STOPS,
  highlighted: null,
  revealed: null,
  entry: null,
  departure: null,
  selectedStop: null,
  whole: false,
});

/** The run, whatever platform or time it has been moved to since. */
const runKey = (departure: TransitDeparture): string =>
  departure.serviceJourneyId
    ? `${departure.serviceJourneyId}|${departure.serviceDate ?? ''}|${departure.stopPosition ?? ''}`
    : departure.id;

const messageOf = (err: unknown, otherwise: string) =>
  err instanceof TransitError ? err.message : otherwise;

/**
 * Public transport around the selected place, for as long as its card is open.
 *
 * One owner for the card's rows, the full sheet and the route on the map, so
 * going back finds everything as it was. A refresh replaces the times under the
 * same rows; it never closes a view, drops a selection or empties a list.
 * Distances are from the place, never from where the phone is.
 */
export function useNearbyTransit(
  seams: NearbyTransitSeams,
  place: TransitLocation | null,
): NearbyTransit {
  const key = place ? `${place.lat},${place.lng},${place.stopId ?? ''}` : null;
  const [stored, setSession] = useState<Session>(() => closed(key));
  // Compared while rendering, so another place never flashes the last one's rows.
  const session = useMemo(() => (stored.key === key ? stored : closed(key)), [stored, key]);
  useEffect(() => setSession((current) => (current.key === key ? current : closed(key))), [key]);
  const update = useCallback(
    (patch: (current: Session) => Partial<Session>) =>
      setSession((current) => {
        const base = current.key === key ? current : closed(key);
        return { ...base, ...patch(base) };
      }),
    [key],
  );

  const [data, setData] = useState<{
    key: string;
    result: TransitNearbyResult;
    /** How many stops were asked for: a longer list is worth a new framing. */
    stops: number;
    updatedMs: number;
  } | null>(null);
  const [failure, setFailure] = useState<{ key: string; message: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [seed, setSeed] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  const { open, stops } = session;

  useEffect(() => {
    if (!open || !place || !key) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const load = async () => {
      setLoading(true);
      try {
        const result = await seams.nearby({ ...place, stops }, controller.signal);
        if (controller.signal.aborted) return;
        setData({ key, result, stops, updatedMs: Date.now() });
        setFailure(null);
      } catch (err) {
        if (controller.signal.aborted) return;
        setFailure({
          key,
          message: messageOf(err, tr('Departures unavailable — check your connection.')),
        });
      }
      setLoading(false);
      timer = setTimeout(poll, REFRESH_MS);
    };
    const poll = () => {
      if (seams.visible()) void load();
      else timer = setTimeout(poll, HIDDEN_RETRY_MS);
    };
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      setLoading(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- callers rebuild `place`; `key` holds its values.
  }, [open, key, stops, seed, seams]);

  useEffect(() => {
    if (!open) return;
    setTick(Date.now());
    const timer = setInterval(() => setTick(Date.now()), TICK_MS);
    return () => clearInterval(timer);
  }, [open]);

  const current = data && data.key === key && open ? data : null;
  const failed = failure && failure.key === key && open ? failure.message : null;
  const nowMs = Math.max(tick, current?.updatedMs ?? 0);
  const stale = current !== null && (failed !== null || nowMs - current.updatedMs > STALE_MS);
  const result = current?.result ?? null;
  const groups = useMemo(() => (result ? stopGroups(result.stops, nowMs) : null), [result, nowMs]);

  const shown = useRef<{ key: string | null; entries: string[] }>({ key: null, entries: [] });
  const compact = useMemo(
    () =>
      groups
        ? pickServiceEntries(
            groups,
            undefined,
            shown.current.key === key ? shown.current.entries : [],
          )
        : [],
    [groups, key],
  );
  useEffect(() => {
    shown.current = {
      key: open ? key : null,
      entries: compact.flatMap(({ entries }) => entries.map((entry) => entry.key)),
    };
  }, [compact, key, open]);

  /* ---- the stops on the map ---- */

  const placeLat = place?.lat;
  const placeLng = place?.lng;
  const allOpen =
    open && (session.view === 'all' || (session.view === 'route' && session.from === 'all'));
  const served = useMemo(
    () => (allOpen && groups ? groups.filter(({ entries }) => entries.length > 0) : null),
    [allOpen, groups],
  );
  const { highlighted } = session;
  const listing = session.view === 'all';
  const stopFeatures = useMemo(
    () => (served && listing ? nearbyStopFeatures(served, highlighted) : null),
    [served, listing, highlighted],
  );
  const stopsFrame = useMemo(
    () =>
      served && placeLat !== undefined && placeLng !== undefined
        ? nearbyStopsFrame({ lat: placeLat, lng: placeLng }, served)
        : null,
    [served, placeLat, placeLng],
  );

  /* ---- the route ---- */

  const routing = open && session.view === 'route';
  const entry = useMemo(() => {
    if (!routing || !session.entry) return null;
    const wanted = session.entry.key;
    // The last run of the night leaves the list while its route is still open.
    return groups?.flatMap((group) => group.entries).find((e) => e.key === wanted) ?? session.entry;
  }, [routing, session.entry, groups]);
  const departure = useMemo(() => {
    if (!entry || !session.departure) return null;
    const run = runKey(session.departure);
    return entry.departures.find((d) => runKey(d) === run) ?? session.departure;
  }, [entry, session.departure]);
  const run = departure ? runKey(departure) : null;

  const [service, setService] = useState<{
    run: string;
    route: TransitServiceRoute | null;
    error: string | null;
  } | null>(null);
  const updatedMs = current?.updatedMs ?? null;
  useEffect(() => {
    if (!run || !departure) return;
    const { serviceJourneyId } = departure;
    if (!serviceJourneyId) {
      setService({ run, route: null, error: tr('This departure has no route to show.') });
      return;
    }
    const controller = new AbortController();
    seams
      .service(
        {
          serviceJourneyId,
          ...(departure.serviceDate ? { serviceDate: departure.serviceDate } : {}),
          ...(departure.quay.id ? { quayId: departure.quay.id } : {}),
          ...(departure.stopPosition === undefined ? {} : { stopPosition: departure.stopPosition }),
        },
        controller.signal,
      )
      .then(
        (route) => {
          if (!controller.signal.aborted) setService({ run, route, error: null });
        },
        (err: unknown) => {
          if (controller.signal.aborted) return;
          const error = messageOf(err, tr('Route unavailable — check your connection.'));
          // A failed refresh leaves the route that is already drawn.
          setService((last) =>
            last?.run === run && last.route ? last : { run, route: null, error },
          );
        },
      );
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `run` names the departure; `updatedMs` re-asks with each refresh of the board.
  }, [run, updatedMs, seams]);
  const loaded = service && service.run === run ? service : null;
  const route = loaded?.route ?? null;

  const boarding = route?.calls[0]?.at ?? departure?.quay.position ?? null;
  const walkKey =
    routing && place && boarding
      ? `${key}>${boarding.lat.toFixed(5)},${boarding.lng.toFixed(5)}`
      : null;
  const [walked, setWalked] = useState<{ key: string; walk: TransitWalk } | null>(null);
  useEffect(() => {
    if (!walkKey || !place || !boarding) return;
    if (haversineM(place, boarding) < AT_THE_STOP_M) return;
    const controller = new AbortController();
    seams.walk({ lat: place.lat, lng: place.lng }, boarding, controller.signal).then(
      (walk) => {
        if (!controller.signal.aborted) setWalked({ key: walkKey, walk });
      },
      // No path found, or no routing: better no line than a straight one.
      () => undefined,
    );
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `walkKey` holds both ends.
  }, [walkKey, seams]);
  const walk = walked && walked.key === walkKey ? walked.walk : null;

  const platform = departure?.quay.publicCode;
  const boardingLat = boarding?.lat;
  const boardingLng = boarding?.lng;
  const colour = entry?.line.colour ?? SERVICE_FALLBACK_COLOUR;
  const routeView = useMemo<ServiceRouteView | null>(
    () =>
      routing
        ? {
            colour,
            boarding:
              boardingLat === undefined || boardingLng === undefined
                ? null
                : { lat: boardingLat, lng: boardingLng },
            ...(platform ? { platform } : {}),
            route,
            walk,
            selected: session.selectedStop,
          }
        : null,
    [routing, colour, platform, boardingLat, boardingLng, route, walk, session.selectedStop],
  );
  const features = useMemo(() => (routeView ? serviceRouteFeatures(routeView) : null), [routeView]);

  const { whole } = session;
  const frame = useMemo(
    () =>
      routeView && placeLat !== undefined && placeLng !== undefined
        ? serviceRouteFrame({ lat: placeLat, lng: placeLng }, routeView, whole)
        : null,
    [routeView, placeLat, placeLng, whole],
  );

  /* ---- what the surfaces call ---- */

  const setOpen = useCallback(
    (next: boolean) => {
      if (!next) setFailure(null);
      setSession(next ? { ...closed(key), open: true } : closed(key));
    },
    [key],
  );
  const showAll = useCallback(() => update(() => ({ open: true, view: 'all' })), [update]);
  const openRoute = useCallback(
    (next: TransitServiceEntry) =>
      update(({ view, from }) => ({
        view: 'route',
        from: view === 'route' ? from : view,
        entry: next,
        departure: next.next ?? next.departures[0] ?? null,
        selectedStop: null,
        whole: false,
      })),
    [update],
  );
  const back = useCallback(
    () =>
      update(({ view, from }) =>
        view === 'route'
          ? { view: from, entry: null, departure: null, selectedStop: null }
          : { view: 'card', highlighted: null, revealed: null },
      ),
    [update],
  );
  // Pointing across a list says this a lot; the same stop again changes nothing.
  const highlightStop = useCallback(
    (stopId: string) =>
      setSession((now) =>
        now.key !== key || now.highlighted === stopId ? now : { ...now, highlighted: stopId },
      ),
    [key],
  );
  const revealStop = useCallback(
    (stopId: string) =>
      update(({ revealed }) => ({
        highlighted: stopId,
        revealed: { stopId, count: (revealed?.count ?? 0) + 1 },
      })),
    [update],
  );
  const selectDeparture = useCallback(
    (next: TransitDeparture) => update(() => ({ departure: next, selectedStop: null })),
    [update],
  );
  const selectStop = useCallback(
    (index: number | null) => update(() => ({ selectedStop: index })),
    [update],
  );
  const setWhole = useCallback(
    (next: boolean) => update(() => ({ whole: next, selectedStop: null })),
    [update],
  );
  const refresh = useCallback(() => setSeed((value) => value + 1), []);
  const more = result?.more === true;
  const loadMore = useCallback(
    () => update((now) => ({ stops: now.stops + MORE_STOPS })),
    [update],
  );

  return {
    placeKey: key,
    open,
    setOpen,
    view: open ? session.view : 'card',
    allOpen,
    showAll,
    openRoute,
    back,
    groups,
    compact,
    loading,
    error: failed,
    stale,
    updatedMs,
    nowMs,
    refresh,
    loadMore: more ? loadMore : null,
    stops:
      allOpen && stopsFrame
        ? {
            features: stopFeatures,
            frame: stopsFrame,
            frameKey: served && served.length > 0 && current ? `${key}|${current.stops}` : null,
          }
        : null,
    highlighted,
    highlightStop,
    revealed: session.revealed,
    revealStop,
    route:
      entry && departure && features && frame
        ? {
            entry,
            departure,
            route,
            loading: loaded === null,
            error: loaded?.error ?? null,
            walk,
            selectedStop: session.selectedStop,
            features,
            whole,
            frame,
            frameKey: loaded ? `${run}|${whole}` : null,
          }
        : null,
    selectDeparture,
    selectStop,
    setWhole,
  };
}
