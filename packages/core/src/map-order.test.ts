import { describe, expect, it } from 'vitest';
import {
  overlayStackOrder,
  rasterOverlayAnchor,
  rasterOverlaySlot,
  type StackLayer,
} from './map-order.js';

const base = (id: string, type: string, sourceLayer: string): StackLayer => ({
  id,
  type,
  source: 'openmaptiles',
  'source-layer': sourceLayer,
});

describe('rasterOverlayAnchor', () => {
  // Liberty's order, abridged: a symbol layer between the roads and the
  // bridges is what used to let bridges draw over satellite imagery.
  const liberty: StackLayer[] = [
    { id: 'background', type: 'background' },
    base('water', 'fill', 'water'),
    base('road_minor', 'line', 'transportation'),
    base('road_one_way_arrow', 'symbol', 'transportation'),
    base('bridge_street', 'line', 'transportation'),
    base('building', 'fill', 'building'),
    base('building-3d', 'fill-extrusion', 'building'),
    base('boundary_2', 'line', 'boundary'),
    base('water_name', 'symbol', 'water_name'),
    { id: 'atlas-route-line', type: 'line', source: 'atlas-route' },
  ];

  it('puts rasters over bridges and every building while the 3D view is off', () => {
    expect(rasterOverlaySlot(liberty)).toEqual({ anchor: 'boundary_2', above: 'building-3d' });
  });

  it('lets 3D buildings stand on the imagery while the 3D view is on', () => {
    expect(rasterOverlaySlot(liberty, { extrusionsAbove: true })).toEqual({
      anchor: 'building-3d',
      above: 'building',
    });
  });

  it('ignores layers from other sources, so Atlas lines never move the anchor', () => {
    const withoutRoute = liberty.slice(0, -1);
    expect(rasterOverlayAnchor(withoutRoute)).toBe(rasterOverlayAnchor(liberty));
  });

  it('falls back to the first label for a style without basemap ground layers', () => {
    expect(
      rasterOverlayAnchor([
        { id: 'background', type: 'background' },
        { id: 'labels', type: 'symbol', source: 'x', 'source-layer': 'place' },
      ]),
    ).toBe('labels');
    expect(rasterOverlayAnchor([])).toBeUndefined();
  });
});

describe('overlayStackOrder', () => {
  it('puts whole maps under the marks and keeps the order within each', () => {
    const overlay = (id: string, covers?: boolean) => ({ meta: { id, covers } });
    const order = overlayStackOrder([
      overlay('hillshade'),
      overlay('satellite', true),
      overlay('anchorages'),
      overlay('nautical', true),
    ]);
    expect(order.map((o) => o.meta.id)).toEqual([
      'satellite',
      'nautical',
      'hillshade',
      'anchorages',
    ]);
  });
});
