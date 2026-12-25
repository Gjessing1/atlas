/**
 * Preparing the derived potential surfaces for what the user is looking at
 * (FISH-HUNT-ENGINE.md § UX, "preparation is visible and cancellable").
 *
 * A derived layer is unlike every other overlay in one way that the user has to
 * be told about rather than left to discover: **the pixels do not exist until
 * someone asks for them.** Switching it on over new water means fetching a DTM,
 * a lake register, a river network and a land-cover raster, and running a model
 * over a 1088² grid — a couple of seconds per ~10 km cell, longer over a slow
 * link. A map that simply stays blank during that is indistinguishable from a
 * map with nothing to show, which is the exact confusion D5 and the coverage
 * notes exist to prevent.
 *
 * So this hook owns the whole "is there anything here, and is it ready?"
 * question for both clients, and answers it in one sentence they both render:
 *
 * - **Below z11** there is nothing to prepare (a cell *is* a z11 tile), so it
 *   says zoom in rather than queueing work the map cannot draw.
 * - **Outside Norway** it says so without a round trip — every input is a
 *   Norwegian government service, and per the Norway-only precedent that is an
 *   absence, not an error.
 * - **While cells are building** it counts them, and can be paused: this queues
 *   real work against public services, so "make it stop" must be one tap and
 *   must not cost the user the layer.
 * - **When a cell comes back with nothing scored** it says *that* too — blank
 *   is a finding here ("no mapped lakes"), not a failure.
 *
 * The cell arithmetic is the engine's own (`@atlas/potential`), so the client
 * asks for exactly the cells the server would derive: the pill's count is the
 * truth rather than an estimate, and a pan inside the same cells is not a
 * request at all.
 */

import { tr } from '@atlas/core';
import type { LatLng, LngLatBbox } from '@atlas/core';
import {
  CELL_ZOOM,
  cellId,
  cellsForBbox,
  MAX_POTENTIAL_CELLS,
  potentialExplainUrl,
  potentialPrepareUrl,
  type PotentialCellState,
  type PotentialExplainResponse,
  type PotentialPrepareResponse,
  type SurfaceVocabulary,
  explainsPoint,
  targetSeason,
} from '@atlas/potential';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

/** Which surface the map is drawing, as the layer panel resolved it. */
export interface PotentialTargetSelection {
  readonly layer: string;
  readonly target: string;
}

/** What the map is looking at. Null while the map has no camera yet. */
export interface PotentialView {
  readonly bbox: LngLatBbox;
  readonly zoom: number;
}

export type PotentialPrepStatus =
  | 'off'
  | 'zoom-in'
  | 'outside'
  | 'preparing'
  | 'paused'
  | 'ready'
  | 'empty'
  | 'error'
  | 'connection';

export interface PotentialCache<Query, Data> {
  readonly read: (query: Query) => Promise<Data | null>;
  readonly write: (query: Query, data: Data) => Promise<void>;
}

export interface PotentialConnection {
  /** Bound the wait on mobile links and distinguish a network failure from a server response. */
  readonly timeoutMs: number;
}

export interface PotentialPrep {
  readonly status: PotentialPrepStatus;
  /**
   * The pill's sentence, or null when there is nothing worth saying — a
   * surface that is simply ready needs no announcement.
   */
  readonly message: string | null;
  readonly ready: number;
  readonly total: number;
  /**
   * Changes when tiles the map already holds have gone out of date: a cell it asked for too early has
   * landed, a cell was derived again, or the connection came back.
   *
   * Both clients fold it into the raster source's id, so a cell that finishes building appears
   * instead of waiting behind tiles the map considers done. That reloads the whole layer, so a cell
   * merely entering or leaving the view must not change it: the colours would blink out on a pan.
   */
  readonly readyKey: string;
  /** Stop asking, without switching the layer off. */
  readonly pause: () => void;
  readonly resume: () => void;
}

/** How long after the map settles before a new area is requested. */
const DEBOUNCE_MS = 500;

/** How often a viewport with work outstanding is re-checked. */
const POLL_MS = 2500;

const IDLE: PotentialPrep = {
  status: 'off',
  message: null,
  ready: 0,
  total: 0,
  readyKey: '',
  pause: () => {},
  resume: () => {},
};

/** What the map can have drawn so far, and how often that has gone out of date (see `readyKey`). */
interface DrawnCells {
  readonly scope: string;
  /** Cell id to the ETag it was last seen ready with; empty while it was not. */
  readonly seen: Readonly<Record<string, string>>;
  readonly revision: number;
}

function drawnAfter(
  previous: DrawnCells,
  scope: string,
  cells: readonly PotentialCellState[],
  recovered: boolean,
): DrawnCells {
  const same = previous.scope === scope;
  const seen: Record<string, string> = same ? { ...previous.seen } : {};
  let outdated = recovered;
  for (const cell of cells) {
    const etag = cell.status === 'ready' ? (cell.manifest?.etag ?? 'ready') : '';
    const before = seen[cell.cell];
    if (etag !== '' && before !== undefined && before !== etag) outdated = true;
    seen[cell.cell] = etag;
  }
  return { scope, seen, revision: (same ? previous.revision : 0) + (outdated ? 1 : 0) };
}

/** "Reading the water · 2 of 4 areas" — the vocabulary follows the surface. */
function preparingMessage(ready: number, total: number, hunt: boolean): string {
  const what = hunt ? tr('Reading the ground') : tr('Reading the water');
  return total <= 1 ? `${what}…` : tr('{what} · {ready} of {total} areas', { what, ready, total });
}

/**
 * What a fully-derived-but-blank area should say.
 *
 * The model's own note is preferred over anything written here: "No mapped
 * lakes in this area." is a statement about NVE's register, and the user is
 * entitled to know that is what they are looking at rather than a guess of ours.
 */
function emptyMessage(cells: readonly PotentialCellState[]): string {
  for (const cell of cells) {
    const note = cell.manifest?.notes?.[0];
    if (note) return note;
  }
  return tr('Nothing to score in this area.');
}

export function usePotential(
  origin: string,
  selection: PotentialTargetSelection | null,
  view: PotentialView | null,
  /** Legend vocabulary, so the pill speaks the surface's language. */
  vocabulary: SurfaceVocabulary = 'fishing',
  connection?: PotentialConnection,
): PotentialPrep {
  const [response, setResponse] = useState<PotentialPrepareResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [paused, setPaused] = useState(false);
  const [unreachable, setUnreachable] = useState(false);
  const [retry, setRetry] = useState(0);
  const timeoutMs = connection?.timeoutMs;
  // The last request that actually went out, so a settled viewport with nothing
  // outstanding is not asked about again on every pan of a few metres.
  const doneKey = useRef<string | null>(null);
  const [drawn, setDrawn] = useState<DrawnCells>({ scope: '', seen: {}, revision: 0 });
  // Tiles asked for while nothing answered have failed, and the map does not retry them by itself.
  const missed = useRef(false);

  const layer = selection?.layer ?? null;
  const target = selection?.target ?? '';
  const zoom = view?.zoom ?? 0;
  const scope = `${origin}/${layer ?? ''}/${target}`;
  const readyKey = (drawn.scope === scope ? drawn.revision : 0).toString(36);

  // The exact cells the server would derive for this viewport. Recomputed only
  // when the bbox moves, and reduced to a string so every effect below can
  // depend on the *cell set* rather than on a fresh array each render.
  const [west, south, east, north] = view?.bbox ?? [];
  const bbox = useMemo<LngLatBbox | null>(
    () =>
      west === undefined || south === undefined || east === undefined || north === undefined
        ? null
        : [west, south, east, north],
    [west, south, east, north],
  );
  const closeEnough = zoom >= CELL_ZOOM;
  const cellKey = useMemo(() => {
    if (!layer || !bbox || !closeEnough) return '';
    return cellsForBbox(bbox, MAX_POTENTIAL_CELLS).map(cellId).join(' ');
  }, [layer, bbox, closeEnough]);

  // A new layer, target or area starts a fresh answer rather than leaving the
  // previous one on screen — the counts belong to the request that produced them.
  const requestKey = layer ? `${layer}/${target}/${cellKey}` : '';
  useEffect(() => {
    setResponse(null);
    setFailed(false);
    setUnreachable(false);
    doneKey.current = null;
  }, [requestKey]);

  // Switching the layer off and on again is the natural "start over", so it
  // clears a pause too.
  useEffect(() => setPaused(false), [layer, target]);

  useEffect(() => {
    if (!layer || !bbox || paused || cellKey === '') return;
    if (doneKey.current === requestKey) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const ask = async () => {
      try {
        const res = await fetch(potentialPrepareUrl(origin), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ layer, target, bbox }),
          ...(timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : {}),
        }).catch((error: unknown) => {
          if (!cancelled && timeoutMs) setUnreachable(true);
          throw error;
        });
        if (!cancelled) setUnreachable(false);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = (await res.json()) as PotentialPrepareResponse;
        if (cancelled) return;
        setResponse(body);
        setFailed(false);
        const recovered = missed.current;
        missed.current = false;
        setDrawn((previous) => drawnAfter(previous, scope, body.cells, recovered));
        // `repairing` counts cells that are already on screen and being derived
        // again because an upstream they missed came back. Polling through that
        // is what lets the better surface arrive without a pan — the tiles keep
        // their URLs, so `readyKey` is the only thing that moves —
        // and the pill deliberately says nothing about it.
        if (body.working > 0 || (body.repairing ?? 0) > 0) {
          timer = setTimeout(() => void ask(), POLL_MS);
        } else {
          // Everything this viewport needs exists; stop asking until it moves.
          doneKey.current = requestKey;
        }
      } catch {
        if (cancelled) return;
        missed.current = true;
        // One failure is not worth a red banner over a map — the surface simply
        // has not arrived. It is retried on the next move.
        setFailed(true);
      }
    };

    timer = setTimeout(() => void ask(), DEBOUNCE_MS);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [origin, layer, target, requestKey, cellKey, paused, retry, timeoutMs, bbox, scope]);

  const pause = useCallback(() => setPaused(true), []);
  const resume = useCallback(() => {
    setPaused(false);
    setUnreachable(false);
    setFailed(false);
    doneKey.current = null;
    setRetry((n) => n + 1);
  }, []);

  return useMemo((): PotentialPrep => {
    if (!layer || !view) return IDLE;
    const hunt = vocabulary === 'hunt';
    const base = { pause, resume, readyKey, ready: 0, total: 0 };
    if (zoom < CELL_ZOOM) {
      return {
        ...base,
        status: 'zoom-in',
        message: hunt ? tr('Zoom in to read the ground') : tr('Zoom in to read the water'),
      };
    }
    if (cellKey === '') {
      return {
        ...base,
        status: 'outside',
        // Norway-only, stated as an absence: the engine's inputs are Norwegian
        // government services and there is nothing here to be broken.
        message: tr('Derived surfaces cover Norway only'),
      };
    }
    const cells = response?.cells ?? [];
    const ready = response?.ready ?? 0;
    const total = cells.length || cellKey.split(' ').length;

    if (paused) {
      return {
        ...base,
        status: 'paused',
        message: tr('Preparation paused'),
        ready,
        total,
        readyKey,
      };
    }
    if (unreachable) {
      return {
        ...base,
        status: 'connection',
        message: hunt ? tr('Connect to read the ground') : tr('Connect to read the water'),
        ready,
        total,
        readyKey,
      };
    }
    // A cell whose derive gave up, or a prepare that never answered. Both are
    // terminal — nothing more is coming without another look — so the pill says
    // so once instead of counting towards an area that will never arrive.
    const gaveUp = response?.failed ?? 0;
    if ((failed && ready === 0) || (gaveUp > 0 && response?.working === 0)) {
      return {
        ...base,
        status: 'error',
        message:
          ready > 0
            ? tr('{gaveUp} of {total} areas could not be prepared', { gaveUp: gaveUp || 1, total })
            : tr('Could not prepare this area'),
        ready,
        total,
        readyKey,
      };
    }
    if (!response || response.working > 0) {
      return {
        ...base,
        status: 'preparing',
        message: preparingMessage(ready, total, hunt),
        ready,
        total,
        readyKey,
      };
    }
    // Everything is derived. A surface with no scored pixel anywhere is a
    // finding, not a failure, and says what the model actually found.
    const scored = cells.some((cell) => (cell.manifest?.coverage ?? 0) > 0);
    if (!scored) {
      return { ...base, status: 'empty', message: emptyMessage(cells), ready, total, readyKey };
    }
    return { ...base, status: 'ready', message: null, ready, total, readyKey };
  }, [
    layer,
    view,
    zoom,
    cellKey,
    response,
    paused,
    failed,
    unreachable,
    vocabulary,
    pause,
    resume,
    readyKey,
  ]);
}

/**
 * "Why is this water good?" at one tapped point — D4's *nothing scores without
 * saying why*, on both clients' place card.
 *
 * The answer is assembled by the server from the signal planes the derive
 * persisted, so the card cannot drift from the arithmetic that drew the pixels.
 * What this hook adds is the discipline about *when to say nothing*: most map
 * taps are navigation rather than questions, so a point on dry land resolves to
 * `none` and the card simply has no potential section. A point nobody has worked
 * out yet, or outside Norway, is also `none` but says so (`absence`): on the map
 * it looks exactly like water that scored low. An error says nothing —
 * a failed explain must never become something the user has to dismiss.
 */
export interface PotentialExplainState {
  readonly status: 'idle' | 'loading' | 'ready' | 'none' | 'connection';
  readonly data: PotentialExplainResponse | null;
  readonly saved?: boolean;
  /** Why there is no answer, when that says something else than "dry land". */
  readonly absence?: { readonly label: string; readonly text: string };
}

function absenceOf(outside: boolean): { label: string; text: string } {
  return outside
    ? {
        label: tr('Not covered'),
        text: tr('The estimates cover Norway only.'),
      }
    : {
        label: tr('Not worked out yet'),
        text: tr(
          'This area has no estimate yet, so nothing is known about the spot. It is worked out while you look at the area.',
        ),
      };
}

const NO_EXPLANATION: PotentialExplainState = { status: 'idle', data: null };

export function usePotentialExplain(
  origin: string,
  selection: PotentialTargetSelection | null,
  at: LatLng | null,
  options?: {
    readonly connection?: PotentialConnection;
    readonly cache?: PotentialCache<string, PotentialExplainResponse>;
    /** Changes when an area lands: a point that had no estimate yet is asked for again. */
    readonly readyKey?: string;
  },
): PotentialExplainState {
  const [answer, setAnswer] = useState<{ url: string; state: PotentialExplainState }>();
  const layer = selection?.layer ?? null;
  const target = selection?.target ?? '';
  const lat = at?.lat;
  const lng = at?.lng;
  const url =
    layer && lat !== undefined && lng !== undefined
      ? potentialExplainUrl(origin, layer, target, { lat, lng })
      : null;
  const cache = options?.cache;
  const timeoutMs = options?.connection?.timeoutMs;
  const readyKey = options?.readyKey;
  const absentUrl = useRef<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (absentUrl.current !== null) setRetry((count) => count + 1);
  }, [readyKey]);

  useEffect(() => {
    absentUrl.current = null;
    if (!url) return;
    let cancelled = false;
    let live = false;
    const update = (state: PotentialExplainState) => {
      if (!cancelled) setAnswer({ url, state });
    };
    const stored = cache
      ?.read(url)
      // Worked out for another season: better nothing than advice for the wrong time of year.
      .then((saved) =>
        saved?.season && saved.season !== targetSeason(target, new Date()) ? null : saved,
      )
      .catch(() => null);
    void stored?.then((saved) => {
      if (!live && saved) {
        update(
          !explainsPoint(saved)
            ? { status: 'none', data: null }
            : { status: 'ready', data: saved, saved: true },
        );
      }
    });
    void (async () => {
      let connected = false;
      try {
        const res = await fetch(
          url,
          timeoutMs ? { signal: AbortSignal.timeout(timeoutMs) } : undefined,
        );
        connected = true;
        if (cancelled) return;
        if (!res.ok) {
          // A missing cell can coexist with a saved answer from an earlier visit.
          if (await stored) return;
          live = true;
          if (cancelled) return;
          if (res.status === 404) absentUrl.current = url;
          const { outside } = (await res.json().catch(() => ({}))) as { outside?: boolean };
          update({
            status: 'none',
            data: null,
            ...(res.status === 404 ? { absence: absenceOf(outside === true) } : {}),
          });
          return;
        }
        const body = (await res.json()) as PotentialExplainResponse;
        if (cancelled) return;
        // `band: null` with no reason means the engine never scored this point — dry land, or
        // water it does not read. Saying "nothing is derived here" on every tap
        // would make the card noise; saying nothing is the honest version.
        live = true;
        update(
          !explainsPoint(body) ? { status: 'none', data: null } : { status: 'ready', data: body },
        );
        if (explainsPoint(body)) {
          void cache?.write(url, body).catch(() => undefined);
        }
      } catch {
        if (await stored) return;
        live = true;
        update({ status: timeoutMs && !connected ? 'connection' : 'none', data: null });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [url, target, cache, timeoutMs, retry]);

  if (!url) return NO_EXPLANATION;
  return answer?.url === url ? answer.state : { status: 'loading', data: null };
}
