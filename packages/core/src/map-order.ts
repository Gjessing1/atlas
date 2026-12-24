/** Where Atlas slots its own layers into a basemap style. */

import { DEPTH_LAYER_PREFIX } from './depth.js';
import { POI_LAYER_IDS } from './layers.js';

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
  // A chart that hides the basemap's labels is up: everything goes over it.
  if (layers.some((layer) => layer.id === COVER_TOP_LAYER_ID)) {
    return { anchor: COVER_TOP_LAYER_ID, above: layers[lastBasemapIndex(layers)]?.id };
  }
  if (lastGround >= 0) {
    // The next *basemap* layer, not the next layer: that would be the first
    // raster already in the slot, and two of them would trade places forever.
    const next = layers.slice(lastGround + 1).find((layer) => layer.source === basemapSource);
    return { anchor: next?.id, above: layers[lastGround]!.id };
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

/**
 * An empty layer that marks the end of the overlay slot while a map that covers
 * the basemap's labels is drawn (`LayerMeta.coversLabels`): the cover goes right
 * above the last basemap layer, and every mark between the cover and this.
 */
export const COVER_TOP_LAYER_ID = 'atlas-cover-top';

/** Part of the map being covered, as opposed to something drawn on it. */
function isBasemapLayer(layer: StackLayer): boolean {
  // The points of interest and the charted depths are layers the user switches on,
  // though they are vector tiles like the map beneath them, so they stay on top.
  if (layer.id.startsWith(DEPTH_LAYER_PREFIX)) return false;
  if (typeof layer['source-layer'] === 'string') return !POI_LAYER_IDS.includes(layer.id);
  if (layer.id === COVER_TOP_LAYER_ID) return false;
  return (
    layer.type === 'background' ||
    layer.type === 'hillshade' ||
    (layer.type === 'raster' && !layer.id.startsWith('atlas-'))
  );
}

function lastBasemapIndex(layers: readonly StackLayer[]): number {
  return layers.findLastIndex(isBasemapLayer);
}

export interface LabelCoverPlan {
  /** Insert the cover's marker (`COVER_TOP_LAYER_ID`) before this; undefined means on top. */
  top: string | undefined;
  /**
   * What is drawn on the map but lies among its layers, bottom first, and would
   * vanish under the cover. `next` is the basemap layer it came before, to put
   * it back when the cover goes.
   */
  buried: { id: string; next: string }[];
}

/** What has to move so a map can cover the basemap, labels included, and nothing else. */
export function labelCoverPlan(layers: readonly StackLayer[]): LabelCoverPlan {
  const last = lastBasemapIndex(layers);
  const buried: LabelCoverPlan['buried'] = [];
  layers.slice(0, Math.max(0, last)).forEach((layer, index) => {
    if (isBasemapLayer(layer) || layer.id === COVER_TOP_LAYER_ID) return;
    buried.push({ id: layer.id, next: layers.slice(index + 1).find(isBasemapLayer)!.id });
  });
  return {
    top: layers.slice(last + 1).find((layer) => layer.id !== COVER_TOP_LAYER_ID)?.id,
    buried,
  };
}
