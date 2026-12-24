import {
  depthDatesLabel,
  depthTilesUrl,
  parseDepthDates,
  SHALLOW_WATER_ID,
  type BBox,
  type DepthDates,
  type LatLng,
  type LayerMeta,
  type OverlayIdentifyGroup,
  tr,
} from '@atlas/core';
import {
  depthCard,
  serverDepthTiles,
  tileDepthSource,
  type DepthSource,
  type DepthTileReader,
} from '@atlas/navigation';
import * as FileSystem from 'expo-file-system/legacy';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { OverlaysController } from '../layers/useOverlays';
import type { LocalPack } from '../regions/packs';
import { base64ToBytes } from '../regions/sha256';
import {
  depthTileReader,
  keptDepthUri,
  openArchive,
  packForView,
  packsWithDepths,
  type ReadRange,
} from './keptDepths';

/** At the edge of coverage a request can hang for minutes; the boat has moved on by then. */
const SERVER_TIMEOUT_MS = 8_000;
/** How often a view that reaches outside the kept area asks whether the server is back. */
const ASK_SERVER_EVERY_MS = 30_000;

async function fetchInTime(url: string): Promise<Response> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), SERVER_TIMEOUT_MS);
  try {
    return await fetch(url, { signal: abort.signal });
  } finally {
    clearTimeout(timer);
  }
}

const readRange: ReadRange = async (uri, position, length) =>
  base64ToBytes(
    await FileSystem.readAsStringAsync(uri, {
      encoding: FileSystem.EncodingType.Base64,
      position,
      length,
    }),
  );

/** What the map draws the depths from. */
export interface DepthDraw {
  /** Changes with the file, because a native source cannot be pointed elsewhere. */
  key: string;
  source: { url: string } | { tiles: string[] };
  /** Where a kept area ends, when the view reaches further and nothing else is to be had. */
  edge: BBox | null;
}

export interface Depths {
  /** Null where there is no depth data, kept or on the server. */
  source: DepthSource | null;
  /** Answers a tap while the layer is on; null while it is off. */
  depthAt: ((at: LatLng) => Promise<OverlayIdentifyGroup>) | null;
  /** Null while the layer is off. */
  draw: DepthDraw | null;
  /** When the source cut the data in use here. */
  dates: DepthDates | null;
}

/** Kartverket's depths on this phone: from a kept area where there is one, else from the server. */
export function useDepths(
  { allCatalog, overlays, depth }: OverlaysController,
  packs: readonly LocalPack[],
  origin: string,
  center: LatLng | null,
  viewport: { readonly bbox: readonly [number, number, number, number] } | null,
): Depths {
  const { safeM } = depth;
  const meta: LayerMeta | undefined = allCatalog.find(
    ({ id, vectorTiles }) => id === SHALLOW_WATER_ID && vectorTiles,
  );
  const kept = useMemo(() => packsWithDepths(packs), [packs]);
  const source = useMemo(() => {
    const server: DepthTileReader | null = meta
      ? serverDepthTiles(origin, meta, fetchInTime)
      : null;
    if (!server && kept.length === 0) return null;
    return tileDepthSource(depthTileReader(kept, readRange, server));
  }, [meta, kept, origin]);

  const on = overlays.some((overlay) => overlay.meta.id === SHALLOW_WATER_ID);
  const view = useMemo<BBox | null>(() => {
    if (!viewport) return null;
    const [west, south, east, north] = viewport.bbox;
    return { sw: { lat: south, lng: west }, ne: { lat: north, lng: east } };
  }, [viewport]);
  const here = packForView(kept, center, view);
  const pack = here?.pack ?? null;
  const partly = on && here !== null && !here.whole;
  const serverUrl = meta ? depthTilesUrl(origin, meta) : null;

  // Only a view that reaches outside the kept area needs to know: within it the
  // file is drawn, and with no file there is nothing to choose between.
  const [reached, setReached] = useState(false);
  useEffect(() => {
    if (!partly) return;
    let stopped = false;
    const ask = () =>
      void fetchInTime(`${origin}/api/health`)
        .then(({ ok }) => ok)
        .catch(() => false)
        .then((ok) => {
          if (!stopped) setReached(ok);
        });
    ask();
    const timer = setInterval(ask, ASK_SERVER_EVERY_MS);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [partly, origin]);

  const fromPack = pack !== null && !(partly && reached && serverUrl);
  const draw = useMemo<DepthDraw | null>(() => {
    if (!on) return null;
    if (fromPack && pack) {
      const { id, version, bbox } = pack.manifest;
      return {
        key: `kept-${id}-${version}`,
        source: { url: `pmtiles://${keptDepthUri(pack)!}` },
        edge: partly ? bbox : null,
      };
    }
    return serverUrl ? { key: serverUrl, source: { tiles: [serverUrl] }, edge: null } : null;
  }, [on, fromPack, pack, partly, serverUrl]);

  // A kept area is as old as the day it was kept, whatever the server has now.
  const [keptDates, setKeptDates] = useState<{ pack: LocalPack; dates: DepthDates | null }>();
  useEffect(() => {
    if (!pack) return;
    let stopped = false;
    void openArchive(keptDepthUri(pack)!, readRange)
      .getMetadata()
      .then(parseDepthDates)
      .catch(() => null)
      .then((dates) => {
        if (!stopped) setKeptDates({ pack, dates });
      });
    return () => {
      stopped = true;
    };
  }, [pack]);
  const dates = pack
    ? keptDates?.pack === pack
      ? keptDates.dates
      : null
    : (meta?.vectorTiles ?? null);

  const title = meta?.title ?? tr('Shallow water');
  const dataDate = dates ? depthDatesLabel(dates) : tr('Date unknown');
  const depthAt = useCallback(
    (at: LatLng) => depthCard(source!, at, { title, safeM, dataDate }),
    [source, title, safeM, dataDate],
  );
  return { source, depthAt: on && source ? depthAt : null, draw, dates };
}
