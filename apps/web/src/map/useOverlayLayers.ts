import {
  chartIdentifyGroups,
  COVER_TOP_LAYER_ID,
  fromLayer,
  HEIGHT_RESTRICTIONS_ID,
  huntingFieldIdentify,
  iceObservationsIdentify,
  identifyOverlays,
  labelCoverPlan,
  layerOptionSignature,
  NAUTICAL_CHART_ID,
  overlayStackOrder,
  overlayTileUrl,
  PUBLIC_TOILETS_ID,
  publicToiletIdentify,
  heightRestrictionIdentify,
  rasterOverlaySlot,
  snapLabelBbox,
  speedCameraIdentify,
  trafficIdentify,
  roadCamerasIdentify,
  roadWeatherIdentify,
} from '@atlas/core';
import { identifySeaLayers, type OverlayEntry } from '@atlas/app-hooks';
import {
  AVALANCHE_DANGER_ID,
  avalancheDangerIdentify,
  LIGHTNING_OBSERVATIONS_ID,
  lightningIdentify,
  WEATHER_WARNINGS_ID,
  weatherWarningIdentify,
} from '@atlas/conditions';
import { transitVehicleIdentify } from '@atlas/transit';
import type { ChartParts, OverlayIdentifyGroup, OverlayLabelsResponse } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useEffect, useRef } from 'react';
import { HUNTING_FIELDS_FILL_LAYER } from './useHuntingFieldsLayer.js';
import { ICE_OBSERVATION_IDENTIFY_LAYERS } from './useIceObservationsLayer.js';
import { HEIGHT_RESTRICTION_IDENTIFY_LAYERS } from './useHeightRestrictionsLayer.js';
import { PUBLIC_TOILET_IDENTIFY_LAYERS } from './usePublicToiletsLayer.js';
import { satelliteIdentifyLayers } from './useSatellitesLayer.js';
import { SPEED_CAMERA_IDENTIFY_LAYERS } from './useSpeedCameraLayer.js';
import { TRAFFIC_IDENTIFY_LAYERS } from './useTrafficLayer.js';
import { ROAD_CAMERA_IDENTIFY_LAYERS } from './useRoadCamerasLayer.js';
import { ROAD_WEATHER_IDENTIFY_LAYERS } from './useRoadWeatherLayer.js';
import { TRANSIT_VEHICLE_IDENTIFY_LAYERS } from './useTransitVehicleLayer.js';
import { WEATHER_WARNING_IDENTIFY_LAYERS } from './useWeatherWarningsLayer.js';
import { AVALANCHE_DANGER_IDENTIFY_LAYERS } from './useAvalancheDangerLayer.js';
import { LIGHTNING_IDENTIFY_LAYERS } from './useLightningLayer.js';

/** Shared empty payload for a label source before its first fetch lands. */
const EMPTY_FC: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

/**
 * An overlay the user has switched on (`OverlayEntry`, the shared decision),
 * plus what only this renderer needs.
 */
export interface ActiveOverlay extends OverlayEntry {
  /**
   * An extra generation marker folded into the source id (see `sourceId`).
   *
   * Used by the derived surfaces, whose tiles come into existence *while the
   * map is open*: a cell that finishes building writes new bytes behind URLs the
   * map has already fetched and considers settled, so without a fresh source it
   * would not appear until the user zoomed. The preparation hook's `readyKey`
   * goes here.
   */
  variant?: string;
}

const ID_PREFIX = 'atlas-overlay-';

/**
 * The map source id for an overlay. A layer with options carries its variant in
 * the id, so picking a different species removes the old source and adds a new
 * one through the diff below — swapping only the URL under a live raster source
 * leaves its already-loaded tiles on screen.
 */
function sourceId(overlay: ActiveOverlay): string {
  const signature = layerOptionSignature(overlay.options ?? {});
  return (
    ID_PREFIX +
    overlay.meta.id +
    (signature ? `--${signature}` : '') +
    (overlay.variant ? `--${overlay.variant}` : '')
  );
}

/**
 * Makes room for a map that covers the basemap, labels included: everything
 * else drawn among the basemap's layers is lifted above its last one, up to a
 * marker that `rasterOverlaySlot` then sends new layers to. `lifted` remembers
 * which basemap layer each came before, so it goes back when the cover does.
 */
function coverLabels(map: maplibregl.Map, lifted: Map<string, string>): void {
  const layers = map.getStyle().layers;
  // A style swap took the marker and put everything back where it started.
  if (!map.getLayer(COVER_TOP_LAYER_ID)) lifted.clear();
  const { top, buried } = labelCoverPlan(layers);
  const marker = layers.findIndex((layer) => layer.id === COVER_TOP_LAYER_ID);
  const last = top ? layers.findIndex((layer) => layer.id === top) : layers.length;
  if (marker < 0) {
    map.addLayer(
      { id: COVER_TOP_LAYER_ID, type: 'background', layout: { visibility: 'none' } },
      top,
    );
  } else if (marker < last - 1) {
    map.moveLayer(COVER_TOP_LAYER_ID, top);
  }
  for (const { id, next } of buried) {
    lifted.set(id, next);
    map.moveLayer(id, COVER_TOP_LAYER_ID);
  }
}

/** Undoes `coverLabels` once nothing covers the labels any more. */
function uncoverLabels(map: maplibregl.Map, lifted: Map<string, string>): void {
  if (!map.getLayer(COVER_TOP_LAYER_ID)) return;
  const layers = map.getStyle().layers;
  const { top } = labelCoverPlan(layers);
  map.removeLayer(COVER_TOP_LAYER_ID);
  const { anchor } = rasterOverlaySlot(map.getStyle().layers, {
    extrusionsAbove: Boolean(map.getStyle().terrain),
  });
  const marker = layers.findIndex((layer) => layer.id === COVER_TOP_LAYER_ID);
  const from = top ? layers.findIndex((layer) => layer.id === top) : marker;
  for (const { id } of layers.slice(from, marker)) {
    // What was switched on over the cover has no old place; it gets the usual one.
    const before = lifted.get(id) ?? anchor;
    if (map.getLayer(id)) map.moveLayer(id, before && map.getLayer(before) ? before : undefined);
  }
  lifted.clear();
}

/**
 * Renders the enabled catalog overlays as raster layers over the basemap.
 * Same style-swap resilience pattern as useRouteLayers: an idempotent
 * ensure-layers pass re-run on style.load/idle (a partial `load` handler
 * would silently drop layers otherwise). Rasters are inserted below the first
 * symbol layer so labels stay readable on top; `maxzoom` from the catalog
 * caps requests and lets MapLibre overzoom instead.
 */
export function useOverlayLayers(map: maplibregl.Map | null, overlays: ActiveOverlay[]): void {
  const lifted = useRef(new Map<string, string>());
  useEffect(() => {
    if (!map) return;
    let cancelled = false;

    const sync = () => {
      if (cancelled) return;
      // Deliberately *not* gated on isStyleLoaded(), for the reason its sibling
      // useOverlayLabels already records: that reports false while tiles are
      // still arriving, which on a profile with eight WMS overlays is a good ten
      // seconds — during which switching a layer on did nothing at all, until
      // the next idle happened to re-run this. `getStyle()` throws only before a
      // style exists, so that is what we guard on; anything else the style
      // refuses right now is retried on the next style.load/idle.
      let style: maplibregl.StyleSpecification;
      try {
        style = map.getStyle();
      } catch {
        return;
      }
      // Vector overlays are drawn by their own hooks (useSpeedCameraLayer) —
      // requesting raster tiles for them would only 404. Weather fields are
      // rasters, but one per time step, drawn by useWeatherMapLayer.
      const wanted = new Map(
        overlayStackOrder(overlays)
          .filter(
            (o) => !o.pictureOff && !o.meta.vector && !o.meta.vectorFeatures && !o.meta.weather,
          )
          .map((o) => [sourceId(o), o]),
      );
      try {
        for (const layer of style.layers ?? []) {
          if (layer.id.startsWith(ID_PREFIX) && !wanted.has(layer.id)) map.removeLayer(layer.id);
        }
        for (const id of Object.keys(style.sources ?? {})) {
          if (id.startsWith(ID_PREFIX) && !wanted.has(id)) map.removeSource(id);
        }
        if ([...wanted.values()].some((overlay) => overlay.meta.coversLabels)) {
          coverLabels(map, lifted.current);
        } else {
          uncoverLabels(map, lifted.current);
        }
        style = map.getStyle();
        // Overlays slide in over the ground layers and under the labels
        // (see rasterOverlayAnchor for why that is not just "the first label").
        const layerIds = (style.layers ?? []).map((layer) => layer.id);
        const slot = rasterOverlaySlot(style.layers ?? [], {
          extrusionsAbove: Boolean(style.terrain),
        });
        const labelAnchor = slot.anchor;
        // A whole map switched on last still goes under the marks already drawn.
        // Over the labels that means everything above the basemap, whoever drew it.
        const marks = map.getLayer(COVER_TOP_LAYER_ID)
          ? layerIds.slice(layerIds.indexOf(slot.above ?? '') + 1)
          : layerIds.filter((id) => wanted.has(id));
        const lowestMark = marks.find((id) => !wanted.get(id)?.meta.covers);
        for (const [id, overlay] of wanted) {
          if (!map.getSource(id)) {
            map.addSource(id, {
              type: 'raster',
              tiles: [overlayTileUrl(location.origin, overlay.meta, overlay.options)],
              tileSize: 256,
              maxzoom: overlay.meta.maxzoom,
              ...(overlay.meta.minzoom !== undefined ? { minzoom: overlay.meta.minzoom } : {}),
              attribution: overlay.meta.attribution,
            });
          }
          if (!map.getLayer(id)) {
            map.addLayer(
              { id, type: 'raster', source: id, paint: { 'raster-opacity': overlay.opacity } },
              overlay.meta.covers ? (lowestMark ?? labelAnchor) : labelAnchor,
            );
          } else {
            map.setPaintProperty(id, 'raster-opacity', overlay.opacity);
            // Toggling 3D moves the slot (extrusions go above or below the
            // imagery), and an existing raster stays where it was added.
            const at = layerIds.indexOf(id);
            const above = slot.above ? layerIds.indexOf(slot.above) : -1;
            const before = labelAnchor ? layerIds.indexOf(labelAnchor) : layerIds.length;
            if (at >= 0 && (at < above || at > before)) map.moveLayer(id, labelAnchor);
          }
        }
      } catch {
        // Style not applied yet (or swapped underneath us): style.load/idle
        // re-runs this pass, and it is idempotent.
      }
    };

    sync();
    const refreshMs = overlays.reduce(
      (best, overlay) =>
        overlay.meta.refreshSeconds && !overlay.meta.vector && !overlay.meta.weather
          ? Math.min(best, overlay.meta.refreshSeconds * 1000)
          : best,
      Number.POSITIVE_INFINITY,
    );
    const refreshTimer = Number.isFinite(refreshMs)
      ? setInterval(() => {
          try {
            for (const overlay of overlays) {
              if (!overlay.meta.refreshSeconds) continue;
              const id = sourceId(overlay);
              if (map.getLayer(id)) map.removeLayer(id);
              if (map.getSource(id)) map.removeSource(id);
            }
            sync();
          } catch {
            // A style swap will retry on its own event.
          }
        }, refreshMs)
      : undefined;
    map.on('style.load', sync);
    map.on('idle', sync);
    return () => {
      cancelled = true;
      map.off('style.load', sync);
      map.off('idle', sync);
      if (refreshTimer) clearInterval(refreshTimer);
    };
  }, [map, overlays]);
}

const LABEL_PREFIX = 'atlas-overlay-label-';

/**
 * Draws an overlay's attribute labels straight onto the map — the number a
 * raster tile cannot carry because it lives in the upstream's attributes
 * rather than its symbology (a surveyed lake's maximum depth).
 *
 * Fetched per viewport rather than per tile: the backend snaps the bbox to a
 * coarse grid and caches, so panning around a region reuses one upstream
 * answer. Fetches are keyed on the snapped viewport too, so a pan that stays
 * inside the same cell doesn't re-request at all.
 */
export function useOverlayLabels(map: maplibregl.Map | null, overlays: ActiveOverlay[]): void {
  // Label data outlives the effect on purpose. `overlays` is a fresh array on
  // every render, so this effect re-runs constantly; keeping the last payload
  // and the last viewport in refs means a re-run (or a style reload, which
  // wipes every source) can re-seed the layer from what we already have instead
  // of blanking it and waiting on the network. Without this the number appears
  // for a moment and then vanishes.
  const dataRef = useRef(new Map<string, OverlayLabelsResponse>());
  const fetchedRef = useRef(new Map<string, string>());

  // Only the set of label-capable layers should restart the effect, not every
  // opacity tweak or unrelated re-render.
  const labelledKey = overlays
    .filter((o) => o.meta.labels)
    .map((o) => o.meta.id)
    .sort()
    .join(',');

  useEffect(() => {
    if (!map) return;
    const ids = labelledKey ? labelledKey.split(',') : [];
    const metaById = new Map(overlays.filter((o) => o.meta.labels).map((o) => [o.meta.id, o.meta]));

    const ensure = () => {
      // Not gated on isStyleLoaded(): that reports false while tiles are still
      // arriving, and gating on it meant the first pass silently did nothing.
      // Before the style exists getStyle() throws or answers undefined, whatever its type says.
      // The layer catalog can arrive first, and reading on then took the whole page down.
      let style: maplibregl.StyleSpecification | undefined;
      try {
        style = map.getStyle();
      } catch {
        return;
      }
      if (!style) return; // `style.load` runs this again
      const wanted = new Set(ids.map((id) => LABEL_PREFIX + id));
      for (const layer of style.layers ?? []) {
        if (layer.id.startsWith(LABEL_PREFIX) && !wanted.has(layer.id)) map.removeLayer(layer.id);
      }
      for (const sourceId of Object.keys(style.sources ?? {})) {
        if (sourceId.startsWith(LABEL_PREFIX) && !wanted.has(sourceId)) map.removeSource(sourceId);
      }
      for (const overlayId of ids) {
        const id = LABEL_PREFIX + overlayId;
        const meta = metaById.get(overlayId);
        if (!meta) continue;
        if (!map.getSource(id)) {
          // Seed with whatever we last fetched, so a style reload re-draws
          // immediately rather than flashing empty.
          map.addSource(id, {
            type: 'geojson',
            data: (dataRef.current.get(id) ?? EMPTY_FC) as GeoJSON.FeatureCollection,
          });
        }
        if (!map.getLayer(id)) {
          // Added on top (no beforeId): unlike the raster, these are meant to
          // read over everything, including the basemap's own labels.
          map.addLayer({
            id,
            type: 'symbol',
            source: id,
            minzoom: meta.labels?.minzoom ?? 0,
            layout: {
              'text-field': ['get', 'label'],
              'text-font': ['Noto Sans Bold'],
              'text-size': 13,
              // Sits below the anchor so it reads under the basemap's own
              // lake name rather than through it — both are centred on the
              // same water, and overlap-forcing alone stacked them.
              'text-offset': [0, 1.4],
              // Must draw unconditionally. Symbol placement runs in layer order
              // and this layer is added last, so with collision enabled the
              // depth loses every contest against a basemap label and flickers
              // as placement resettles on each zoom.
              'text-allow-overlap': true,
              'text-ignore-placement': true,
            },
            paint: {
              'text-color': '#0b3d63',
              'text-halo-color': '#ffffff',
              'text-halo-width': 1.6,
            },
          });
        }
      }
    };

    const refresh = () => {
      if (ids.length === 0) return;
      const b = map.getBounds();
      // Snapped to the shared grid so a small pan is not a new request at all,
      // and so this key matches the one the backend caches under.
      const bbox = snapLabelBbox([b.getWest(), b.getSouth(), b.getEast(), b.getNorth()]).join(',');
      const zoom = Math.round(map.getZoom());
      const key = `${bbox}@${zoom}`;
      for (const overlayId of ids) {
        const id = LABEL_PREFIX + overlayId;
        if (fetchedRef.current.get(id) === key) continue;
        fetchedRef.current.set(id, key);
        void (async () => {
          try {
            const res = await fetch(`/api/overlay/${overlayId}/labels?bbox=${bbox}&zoom=${zoom}`);
            if (!res.ok) {
              fetchedRef.current.delete(id);
              return;
            }
            const body = (await res.json()) as OverlayLabelsResponse;
            // Deliberately not gated on an effect-scoped `cancelled` flag: the
            // response outliving its effect run is the normal case here, and
            // dropping it on the floor is what made labels disappear.
            dataRef.current.set(id, body);
            const source = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
            if (source) source.setData(body as unknown as GeoJSON.FeatureCollection);
          } catch {
            // Labels are an enhancement; the raster underneath still renders.
            fetchedRef.current.delete(id);
          }
        })();
      }
    };

    const sync = () => {
      ensure();
      refresh();
    };
    sync();
    map.on('style.load', sync);
    map.on('idle', sync);
    map.on('moveend', refresh);
    return () => {
      map.off('style.load', sync);
      map.off('idle', sync);
      map.off('moveend', refresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `labelledKey` stands in for `overlays`; see where it is built.
  }, [map, labelledKey]);
}

/**
 * Everything the visible overlays have to say about the point under a click, in
 * one answer: the vector overlays this client draws itself (hunting fields, ATK
 * cameras) answered from the features on screen, and the raster ones asked over
 * /api/overlay/:id/identify. Silent when nothing is found — most clicks are
 * navigation, not questions.
 *
 * Three separate click handlers used to open three separate MapLibre popups
 * here, each with its own markup, so a click that hit a lake *and* a hunting
 * field produced two floating boxes and neither of them the place card the user
 * was already looking at. Now the answers go to that card via `onIdentify`, the
 * way Android has always assembled them (`useMapPress`), and in the same order:
 * local groups lead, because they are what the user aimed at, and the server's
 * rows are ambient context for the same point.
 */
export function useOverlayIdentify(
  map: maplibregl.Map | null,
  overlays: ActiveOverlay[],
  suppress: { readonly current: boolean } | undefined,
  onIdentify: (at: { lat: number; lng: number }, groups: OverlayIdentifyGroup[]) => void,
  onSatellite?: (hit: { layerId: string; noradId: number }) => void,
  /**
   * Answers that come from neither a drawn feature nor an overlay's identify
   * route — the weather at the tapped point while a weather layer is on. They
   * lead the card: with a weather map up, that is the question being asked.
   */
  leading?: (at: { lat: number; lng: number }) => Promise<OverlayIdentifyGroup[]>,
  pickLake?: (at: { lat: number; lng: number }) => void,
  /** The charted depth at the point, while the shallow-water layer is on. */
  depthAt?: ((at: { lat: number; lng: number }) => Promise<OverlayIdentifyGroup>) | null,
  /** The nautical chart's switches while it is on: the card follows them too. */
  chart: ChartParts | null = null,
): void {
  const chartRef = useRef(chart);
  chartRef.current = chart;
  const depthAtRef = useRef(depthAt);
  depthAtRef.current = depthAt;
  const pickLakeRef = useRef(pickLake);
  pickLakeRef.current = pickLake;
  const leadingRef = useRef(leading);
  leadingRef.current = leading;
  const overlaysRef = useRef(overlays);
  overlaysRef.current = overlays;
  const onIdentifyRef = useRef(onIdentify);
  onIdentifyRef.current = onIdentify;
  const onSatelliteRef = useRef(onSatellite);
  onSatelliteRef.current = onSatellite;
  // Identify is a network round trip, so a second click can land before the
  // first answers. Only the newest click's answer may reach the card —
  // otherwise the rows would describe a point the user has left behind.
  const clickSeq = useRef(0);

  useEffect(() => {
    if (!map) return;
    const onClick = async (e: maplibregl.MapMouseEvent) => {
      if (suppress?.current) return;
      const click = ++clickSeq.current;
      const at = { lat: e.lngLat.lat, lng: e.lngLat.lng };
      if (pickLakeRef.current) {
        if (!e.defaultPrevented) pickLakeRef.current(at);
        return;
      }
      // Answered from what is already drawn, before the network is involved.
      const hits = (layers: string[]): maplibregl.MapGeoJSONFeature[] => {
        const present = layers.filter((id) => map.getLayer(id));
        if (present.length === 0) return [];
        // Finger/mouse-sized target: Regobs points and camera dots should not
        // require a pixel-perfect click on their centre.
        const box: [[number, number], [number, number]] = [
          [e.point.x - 10, e.point.y - 10],
          [e.point.x + 10, e.point.y + 10],
        ];
        return map.queryRenderedFeatures(box, { layers: present });
      };
      const drawn = (layers: string[]): Record<string, unknown> | null =>
        hits(layers)[0]?.properties ?? null;
      // An orbit is not a place under the cursor. It owns the click before the
      // ordinary overlay-identify request and opens the pass predictor instead
      // of a ground pin carrying a misleading latitude/longitude.
      const satellite = drawn([
        ...satelliteIdentifyLayers('satellites'),
        ...satelliteIdentifyLayers('starlink'),
      ]);
      const noradId = Number(satellite?.['noradId']);
      const layerId = satellite?.['layerId'];
      if (
        onSatelliteRef.current &&
        (layerId === 'satellites' || layerId === 'starlink') &&
        Number.isInteger(noradId)
      ) {
        onSatelliteRef.current({ layerId, noradId });
        return;
      }
      const local = [
        ...iceObservationsIdentify(
          hits(ICE_OBSERVATION_IDENTIFY_LAYERS).map((feature) => feature.properties),
        ).map((group) => fromLayer('ice-observations', group)),
        fromLayer('speed-cameras', speedCameraIdentify(drawn(SPEED_CAMERA_IDENTIFY_LAYERS))),
        fromLayer('traffic', trafficIdentify(drawn(TRAFFIC_IDENTIFY_LAYERS))),
        fromLayer('road-weather', roadWeatherIdentify(drawn(ROAD_WEATHER_IDENTIFY_LAYERS))),
        // Every camera under the finger: a site's masts share one point.
        ...roadCamerasIdentify(
          '',
          hits(ROAD_CAMERA_IDENTIFY_LAYERS).map((feature) => feature.properties),
        ).map((group) => fromLayer('road-cameras', group)),
        fromLayer(
          'transit-vehicles',
          transitVehicleIdentify(drawn(TRANSIT_VEHICLE_IDENTIFY_LAYERS)),
        ),
        fromLayer('statskog-jaktfelt', huntingFieldIdentify(drawn([HUNTING_FIELDS_FILL_LAYER]))),
        fromLayer(PUBLIC_TOILETS_ID, publicToiletIdentify(drawn(PUBLIC_TOILET_IDENTIFY_LAYERS))),
        fromLayer(
          HEIGHT_RESTRICTIONS_ID,
          heightRestrictionIdentify(drawn(HEIGHT_RESTRICTION_IDENTIFY_LAYERS)),
        ),
        fromLayer(
          WEATHER_WARNINGS_ID,
          weatherWarningIdentify(drawn(WEATHER_WARNING_IDENTIFY_LAYERS)),
        ),
        fromLayer(
          AVALANCHE_DANGER_ID,
          avalancheDangerIdentify(drawn(AVALANCHE_DANGER_IDENTIFY_LAYERS)),
        ),
        fromLayer(LIGHTNING_OBSERVATIONS_ID, lightningIdentify(drawn(LIGHTNING_IDENTIFY_LAYERS))),
        ...(
          await identifySeaLayers(overlaysRef.current, (ids) =>
            hits(ids).map((feature) => feature.properties),
          )
        ).map(({ layerId: id, group }) => fromLayer(id, group)),
      ].filter((group): group is OverlayIdentifyGroup => group !== null);
      // Served same-origin, so the shared helper needs no origin prefix. The
      // options ride along so a filtered layer answers for what it draws.
      const parts = chartRef.current;
      const metas = overlaysRef.current.map((o) => o.meta);
      const weatherId = metas.find((meta) => meta.weather)?.id;
      const [results, lead, depth] = await Promise.all([
        identifyOverlays(
          '',
          parts && !parts.layers && !parts.explanations
            ? metas.filter((meta) => meta.id !== NAUTICAL_CHART_ID)
            : metas,
          e.lngLat,
          map.getZoom(),
          (meta) => overlaysRef.current.find((o) => o.meta.id === meta.id)?.options,
        ),
        leadingRef.current?.(at).catch(() => []) ?? Promise.resolve([]),
        depthAtRef.current?.(at) ?? null,
      ]);
      const answers = [
        ...lead.map((group) => (weatherId ? { ...group, layerId: weatherId } : group)),
        ...local,
        ...(depth ? [depth] : []),
        ...results,
      ];
      const groups = parts ? chartIdentifyGroups(answers, parts, metas) : answers;
      if (groups.length === 0 || click !== clickSeq.current) return;
      onIdentifyRef.current(at, groups);
    };
    const handler = (e: maplibregl.MapMouseEvent) => void onClick(e);
    map.on('click', handler);
    return () => {
      map.off('click', handler);
    };
  }, [map, suppress]);
}
