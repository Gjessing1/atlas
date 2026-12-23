/** Where Atlas slots its own layers into a basemap style. */

/** The few style-layer fields the stacking decision reads. */
export interface StackLayer {
  id: string;
  type: string;
  source?: unknown;
  'source-layer'?: unknown;
}

/** Where a raster goes: before `anchor`, and above `above` (the last ground layer). */
export interface RasterSlot {
  /** Insert before this layer; undefined means on top. */
  anchor: string | undefined;
  /** The topmost layer the raster must cover; undefined when the style has none. */
  above: string | undefined;
}

/**
 * Where a raster overlay (satellite imagery, hillshade, a WMS map) goes:
 * directly above the last layer that paints the ground.
 *
 * "Below the first label" was the old rule, and it is wrong for Liberty: the
 * one-way arrows are a symbol layer sitting between the roads and the bridges,
 * so every bridge deck and every building footprint drew *over* satellite
 * imagery — the Drammen bridge floated over the photo of itself. Ground here is
 * every flat fill and line of the basemap's own source, bridges and building
 * footprints included, so an opaque raster really covers the map it replaces.
 *
 * 3D buildings (`fill-extrusion`) are ground too unless `extrusionsAbove`: with
 * the 3D view off they draw as flat roofs, the same houses-over-the-photo
 * problem; with it on, houses standing on the imagery is the point. Pass
 * whether the style has terrain on. What always stays above: labels and icons,
 * and the administrative boundaries (lines you want over a photo, as any hybrid
 * map draws them). Layers from other sources (Atlas's routes, overlay data)
 * never move the slot.
 */
export function rasterOverlaySlot(
  layers: readonly StackLayer[],
  options: { extrusionsAbove?: boolean } = {},
): RasterSlot {
  const basemapSource = layers.find(
    (layer) => typeof layer['source-layer'] === 'string' && layer.source !== undefined,
  )?.source;
  const groundTypes = options.extrusionsAbove
    ? ['fill', 'line']
    : ['fill', 'line', 'fill-extrusion'];
  let lastGround = -1;
  layers.forEach((layer, index) => {
    if (basemapSource === undefined || layer.source !== basemapSource) return;
    if (!groundTypes.includes(layer.type)) return;
    if (layer['source-layer'] === 'boundary') return;
    lastGround = index;
  });
  if (lastGround >= 0) {
    return { anchor: layers[lastGround + 1]?.id, above: layers[lastGround]!.id };
  }
  return { anchor: layers.find((layer) => layer.type === 'symbol')?.id, above: undefined };
}

/** The layer a raster overlay is inserted before — see `rasterOverlaySlot`. */
export function rasterOverlayAnchor(
  layers: readonly StackLayer[],
  options: { extrusionsAbove?: boolean } = {},
): string | undefined {
  return rasterOverlaySlot(layers, options).anchor;
}

/**
 * Overlays in the order they are stacked, bottom first: whole maps
 * (`LayerMeta.covers`), then everything drawn on a map, each in the order given.
 */
export function overlayStackOrder<T extends { readonly meta: { readonly covers?: boolean } }>(
  overlays: readonly T[],
): T[] {
  return [
    ...overlays.filter((overlay) => overlay.meta.covers),
    ...overlays.filter((overlay) => !overlay.meta.covers),
  ];
}
