import type { SeaLayerData } from '@atlas/app-hooks';
import { seaPaint } from '@atlas/core';
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';
import { Fragment, type ComponentProps } from 'react';

type LayerProps = ComponentProps<typeof Layer>;

/** Draws the "At sea" layers from the specs both clients share (@atlas/core SEA_LAYERS). */
export function SeaLayersOnMap({ layers }: { layers: readonly SeaLayerData[] }) {
  return (
    // One more switched on remounts them all: the native map stacks in mount order.
    <Fragment key={layers.map(({ layer }) => layer.id).join()}>
      {layers.map(({ layer, data, opacity }) => (
        <GeoJSONSource key={layer.id} id={`atlas-sea-${layer.id}`} data={data}>
          {layer.layers.map((spec) => (
            <Layer
              key={spec.id}
              {...({
                type: spec.type,
                id: spec.id,
                paint: seaPaint(spec, opacity),
                ...(spec.minzoom !== undefined ? { minzoom: spec.minzoom } : {}),
                ...(spec.filter ? { filter: spec.filter } : {}),
                ...(spec.layout ? { layout: spec.layout } : {}),
              } as unknown as LayerProps)}
            />
          ))}
        </GeoJSONSource>
      ))}
    </Fragment>
  );
}
