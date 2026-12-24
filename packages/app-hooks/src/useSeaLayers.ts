import {
  overlayFeaturesUrl,
  SEA_LAYERS,
  seaNoticesGap,
  shipsGap,
  snapLabelBbox,
  viewportFeaturesUrl,
  type LayerMeta,
  type OverlayIdentifyGroup,
  type SeaLayer,
  type SeaNoticeSource,
  tr,
} from '@atlas/core';
import { useEffect, useMemo, useRef, useState } from 'react';

import type { PotentialView } from './usePotential.js';

export interface SeaLayerFeatures {
  type: 'FeatureCollection';
  features: GeoJSON.Feature[];
  /** Notices only. */
  sources?: SeaNoticeSource[];
  /** Ships only: epoch ms since when the server has heard them. */
  listeningSince?: number | null;
}

/** One switched-on sea layer, ready to draw from its shared spec. */
export interface SeaLayerData {
  layer: SeaLayer;
  meta: LayerMeta;
  data: SeaLayerFeatures;
  opacity: number;
}

export interface SeaLayersState {
  layers: SeaLayerData[];
  /**
   * What a switched-on layer cannot show right now, one line each. Blank water
   * without one of these must mean that nothing is recorded, so the clients draw
   * them on the map.
   */
  gaps: string[];
}

/** Until a failed or not-yet-loaded feed is asked again. */
const RETRY_MS = 20_000;
/** Snapped this far outwards, so a small pan is answered by what is already here. */
const VIEW_SNAP_DEG = 0.05;

type Overlay = { meta: LayerMeta; opacity: number };
type Held = { key: string; data: SeaLayerFeatures; asOf: number };

const EMPTY: SeaLayerFeatures = { type: 'FeatureCollection', features: [] };

/** Fetches every switched-on "At sea" layer; the clients only draw what comes back. */
export function useSeaLayers(
  origin: string,
  overlays: readonly Overlay[],
  view: PotentialView | null,
): SeaLayersState {
  const [held, setHeld] = useState<Readonly<Record<string, Held>>>({});
  const [failed, setFailed] = useState<Readonly<Record<string, boolean>>>({});
  const heldRef = useRef(held);
  heldRef.current = held;

  const on = SEA_LAYERS.flatMap((layer) => {
    const overlay = overlays.find((o) => o.meta.id === layer.id && o.meta.vector);
    return overlay ? [{ layer, ...overlay }] : [];
  });
  const onRef = useRef(on);
  onRef.current = on;

  /** What each layer should be showing: its feed's address, or null when zoomed out of it. */
  const urls = on.map(({ layer, meta }) => {
    if (layer.scope === 'whole') return overlayFeaturesUrl(origin, meta);
    if (!view || view.zoom < (meta.minzoom ?? 0)) return null;
    return viewportFeaturesUrl(origin, meta, snapLabelBbox(view.bbox, VIEW_SNAP_DEG));
  });
  const wanted = JSON.stringify(on.map(({ layer }, i) => [layer.id, urls[i]]));

  useEffect(() => {
    let cancelled = false;
    const timers = new Map<string, ReturnType<typeof setTimeout>>();
    const load = async (layer: SeaLayer, url: string) => {
      let next = layer.refreshMs;
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as SeaLayerFeatures;
        if (cancelled) return;
        setHeld((all) => ({ ...all, [layer.id]: { key: url, data, asOf: Date.now() } }));
        setFailed((all) => (all[layer.id] ? { ...all, [layer.id]: false } : all));
      } catch {
        if (cancelled) return;
        setFailed((all) => (all[layer.id] ? all : { ...all, [layer.id]: true }));
        next = RETRY_MS;
      }
      if (next)
        timers.set(
          layer.id,
          setTimeout(() => void load(layer, url), next),
        );
    };
    for (const [id, url] of JSON.parse(wanted) as [string, string | null][]) {
      const layer = SEA_LAYERS.find((l) => l.id === id);
      if (!layer || !url) continue;
      const have = heldRef.current[id];
      const age = have?.key === url ? Date.now() - have.asOf : Infinity;
      const due = age === Infinity ? 0 : layer.refreshMs ? layer.refreshMs - age : null;
      if (due === null) continue;
      if (due <= 0) void load(layer, url);
      else
        timers.set(
          id,
          setTimeout(() => void load(layer, url), due),
        );
    }
    return () => {
      cancelled = true;
      for (const timer of timers.values()) clearTimeout(timer);
    };
  }, [wanted]);

  const opacities = on.map((o) => o.opacity).join();
  return useMemo(() => {
    const now = Date.now();
    const shown = onRef.current;
    const addresses = new Map(JSON.parse(wanted) as [string, string | null][]);
    return {
      layers: shown.map(({ layer, meta, opacity }) => ({
        layer,
        meta,
        opacity,
        data: (addresses.get(layer.id) && held[layer.id]?.data) || EMPTY,
      })),
      gaps: shown.flatMap(({ layer, meta }) => {
        if (!addresses.get(layer.id)) return [];
        const have = held[layer.id];
        // A failed refetch of the same place only makes it older; the cards date
        // what they say. A place never fetched is blank for the wrong reason.
        const missing = have?.key !== addresses.get(layer.id);
        if (failed[layer.id] && (missing || layer.refreshMs)) {
          return [`${meta.title}: ${missing ? tr('not loaded here') : tr('not updating')}`];
        }
        const { sources, listeningSince } = have?.data ?? {};
        const gap =
          (sources && seaNoticesGap(sources, now)) ||
          (listeningSince && shipsGap(listeningSince, now));
        return gap ? [gap] : [];
      }),
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `opacities` stands in for the overlays behind `onRef`, which are new objects every render.
  }, [held, failed, wanted, opacities]);
}

/**
 * The cards for a tap. `hits` answers with the properties of the features drawn
 * by the given map layers under the finger, topmost first.
 */
export async function identifySeaLayers(
  overlays: readonly Pick<Overlay, 'meta'>[],
  hits: (
    mapLayerIds: string[],
    layer: SeaLayer,
  ) => Promise<(Record<string, unknown> | null)[]> | (Record<string, unknown> | null)[],
): Promise<{ layerId: string; group: OverlayIdentifyGroup }[]> {
  const on = SEA_LAYERS.filter((layer) => overlays.some((o) => o.meta.id === layer.id));
  const answers = await Promise.all(
    on.map(async (layer) => {
      const ids = layer.layers.filter((spec) => spec.tap).map((spec) => spec.id);
      const groups = layer.identify(await hits(ids, layer), Date.now());
      return groups.map((group) => ({ layerId: layer.id, group }));
    }),
  );
  // What is drawn on top answers first.
  return answers.reverse().flat();
}
