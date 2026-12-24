import {
  DEPTH_LAYER_PREFIX,
  DEPTH_MAXZOOM,
  DEPTH_MINZOOM,
  depthLayers,
  NAUTICAL_CHART_ID,
  SHALLOW_WATER_ID,
  type BBox,
} from '@atlas/core';
import { GeoJSONSource, VectorSource } from '@maplibre/maplibre-react-native';
import type { ComponentProps } from 'react';

import type { ActiveOverlay } from '../layers/useOverlays';
import { Layer } from '../map/topLayers';
import type { DepthDraw } from './useDepths';

type LayerProps = ComponentProps<typeof Layer>;

/** Everything but the kept area, as one shape with a hole in it. */
function outside({ sw, ne }: BBox): GeoJSON.Feature {
  return {
    type: 'Feature',
    properties: { k: 'nodata' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [-179, -80],
          [179, -80],
          [179, 84],
          [-179, 84],
          [-179, -80],
        ],
        [
          [sw.lng, sw.lat],
          [sw.lng, ne.lat],
          [ne.lng, ne.lat],
          [ne.lng, sw.lat],
          [sw.lng, sw.lat],
        ],
      ],
    },
  };
}

/** Kartverket's depths, shaded for the draft, below everything that marks a place. */
export function DepthLayers({
  draw,
  overlays,
  safeM,
  dark,
  beforeId,
}: {
  draw: DepthDraw;
  overlays: readonly ActiveOverlay[];
  safeM: number | null;
  dark: boolean;
  beforeId: string;
}) {
  const active = overlays.find(({ meta }) => meta.id === SHALLOW_WATER_ID);
  if (!active) return null;
  const overChart = overlays.some(
    ({ meta, pictureOff }) => meta.id === NAUTICAL_CHART_ID && !pictureOff,
  );
  const layers = depthLayers({
    opacity: active.opacity,
    safeM,
    quality: active.options['quality'] !== 'off',
    overChart,
    dark: dark && !overChart,
  });
  // Another set of layers is mounted afresh as a whole, so that the order holds.
  const key = `${DEPTH_LAYER_PREFIX}${draw.key}|${layers.map(({ id }) => id).join()}`;
  const unknown = layers.find(({ filter }) => JSON.stringify(filter).includes('nodata'));
  return (
    <>
      <VectorSource
        key={key}
        id={key}
        {...('tiles' in draw.source
          ? { ...draw.source, minzoom: DEPTH_MINZOOM, maxzoom: DEPTH_MAXZOOM }
          : draw.source)}
        attribution={active.meta.attribution}
      >
        {layers.map((layer) => (
          <Layer key={layer.id} {...(layer as LayerProps)} beforeId={beforeId} />
        ))}
      </VectorSource>
      {/* Beyond the kept area nothing is drawn, which over the chart looks like deep water. */}
      {draw.edge && unknown ? (
        <GeoJSONSource key={`${key}-edge`} id={`${key}-edge`} data={outside(draw.edge)}>
          <Layer
            type="fill"
            id={`${DEPTH_LAYER_PREFIX}outside-kept`}
            beforeId={beforeId}
            paint={unknown.paint as never}
          />
        </GeoJSONSource>
      ) : null}
    </>
  );
}
