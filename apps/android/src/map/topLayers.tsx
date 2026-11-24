import { Layer as MapLibreLayer } from '@maplibre/maplibre-react-native';
import { useEffect, useSyncExternalStore, type ComponentProps } from 'react';

/**
 * Keeps the marker-like layers (saved-place pins, the nav dot, via stops) on
 * top of the map, as the `Marker` views they replaced always were.
 *
 * MapLibre stacks a layer added without `beforeId`/`afterId`/`layerIndex` on
 * top of everything, so an overlay switched on after the pins would cover
 * them. Every such layer in the scene goes through {@link Layer} below, which
 * bumps a generation counter when it mounts; the top group keys its layers on
 * {@link useTopLayerGeneration}, so it re-adds itself above the newcomer.
 * Layers placed with an explicit position (the weather frames under their
 * anchor) don't bump: they cannot land above the group.
 */

let generation = 0;
const listeners = new Set<() => void>();

function bump(): void {
  generation++;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Changes whenever a layer was stacked on top of the map; key top layers on it. */
export function useTopLayerGeneration(): number {
  return useSyncExternalStore(subscribe, () => generation);
}

type LayerProps = ComponentProps<typeof MapLibreLayer>;

/** MapLibre's `Layer`, announcing itself when it lands on top of the stack. */
export function Layer(props: LayerProps) {
  const positioned =
    (props as { beforeId?: string }).beforeId !== undefined ||
    (props as { afterId?: string }).afterId !== undefined ||
    (props as { layerIndex?: number }).layerIndex !== undefined;
  useEffect(() => {
    if (!positioned) bump();
  }, [positioned]);
  return <MapLibreLayer {...props} />;
}

/** The unannounced layer, for the top group itself (else it would chase its own tail). */
export const TopLayer = MapLibreLayer;
