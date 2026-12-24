import {
  depthDatesLabel,
  SHALLOW_WATER_ID,
  type LatLng,
  type LayerMeta,
  type OverlayIdentifyGroup,
} from '@atlas/core';
import { depthCard, serverDepthTiles, tileDepthSource, type DepthSource } from '@atlas/navigation';
import { useCallback, useMemo } from 'react';

import type { LayerCatalog } from '../layers/useLayerCatalog.js';
import type { ActiveOverlay } from '../map/useOverlayLayers.js';

export interface Depths {
  /** Null where this server has no depth data. */
  source: DepthSource | null;
  /** Answers a tap while the layer is on; null while it is off. */
  depthAt: ((at: LatLng) => Promise<OverlayIdentifyGroup>) | null;
}

/** The charted depths as something to ask, beside being something to look at. */
export function useDepths(layers: LayerCatalog, overlays: readonly ActiveOverlay[]): Depths {
  const meta: LayerMeta | undefined = layers.allCatalog.find(
    ({ id, vectorTiles }) => id === SHALLOW_WATER_ID && vectorTiles,
  );
  const source = useMemo(
    () => (meta ? tileDepthSource(serverDepthTiles('', meta, (url) => fetch(url))) : null),
    [meta],
  );
  const { safeM } = layers.depth;
  const depthAt = useCallback(
    (at: LatLng) =>
      depthCard(source!, at, {
        title: meta!.title,
        safeM,
        dataDate: depthDatesLabel(meta!.vectorTiles!),
      }),
    [source, meta, safeM],
  );
  const on = overlays.some((overlay) => overlay.meta.id === SHALLOW_WATER_ID);
  return { source, depthAt: on && source ? depthAt : null };
}
