import { cleanup, renderHook } from '@testing-library/react';
import type maplibregl from 'maplibre-gl';
import { afterEach, expect, it, vi } from 'vitest';
import type { RoutePlanner } from '../routing/useRoute.js';
import { useRouteLayers } from './useRouteLayers.js';

vi.mock('maplibre-gl', () => {
  class Marker {
    setLngLat = () => this;
    addTo = () => this;
    on = () => this;
    off = () => this;
    remove = () => this;
    setDraggable = () => this;
    getElement = () => document.createElement('div');
    getLngLat = () => ({ lng: 0, lat: 0 });
  }
  class LngLatBounds {
    extend = () => this;
    isEmpty = () => true;
  }
  return { default: { Marker, LngLatBounds } };
});

/** A map whose overlays never finish loading, as on a slow connection at sea. */
function loadingMap() {
  const sources = new Map<string, { setData: ReturnType<typeof vi.fn>; data: unknown }>();
  const layers = new Set<string>();
  const handlers = new Map<string, Set<() => void>>();
  const map = {
    isStyleLoaded: () => false,
    getStyle: () => ({ layers: [], sources: {} }),
    getSource: (id: string) => sources.get(id),
    addSource: (id: string, spec: { data: unknown }) => {
      const source = {
        data: spec.data,
        setData: vi.fn((data: unknown) => {
          source.data = data;
        }),
      };
      sources.set(id, source);
    },
    removeSource: (id: string) => sources.delete(id),
    getLayer: (id: string) => (layers.has(id) ? { id } : undefined),
    addLayer: ({ id }: { id: string }) => layers.add(id),
    removeLayer: (id: string) => layers.delete(id),
    getCanvas: () => document.createElement('canvas'),
    getBounds: () => ({ contains: () => true }),
    on: (type: string, handler: () => void) => {
      if (!handlers.has(type)) handlers.set(type, new Set());
      handlers.get(type)!.add(handler);
    },
    off: (type: string, handler: () => void) => handlers.get(type)?.delete(handler),
  };
  return {
    map: map as unknown as maplibregl.Map,
    source: () => sources.get('atlas-route'),
    idle: () => handlers.get('idle')?.forEach((handler) => handler()),
  };
}

const plan = (lngs: number[]) =>
  ({
    active: true,
    profile: 'boat',
    waypoints: [],
    selectedPath: 0,
    paths: [{ points: lngs.map((lng) => ({ lng, lat: 59 })) }],
  }) as unknown as RoutePlanner;

const drawn = (source: { data: unknown } | undefined) =>
  (source?.data as GeoJSON.FeatureCollection<GeoJSON.LineString> | undefined)?.features[0]?.geometry
    .coordinates.length;

afterEach(cleanup);

it('draws a new leg at once while the map is still loading its overlays', () => {
  const { map, source, idle } = loadingMap();
  const { rerender } = renderHook(({ route }) => useRouteLayers(map, route), {
    initialProps: { route: plan([10, 11]) },
  });
  expect(drawn(source())).toBe(2);
  rerender({ route: plan([10, 11, 12]) });
  expect(drawn(source())).toBe(3);
  idle();
  idle();
  expect(source()!.setData).toHaveBeenCalledTimes(1);
});
