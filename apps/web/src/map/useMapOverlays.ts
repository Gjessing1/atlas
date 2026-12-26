import {
  useDaylight,
  useSeaLayers,
  useSkyLayers,
  useWeatherAtTap,
  useWeatherGrid,
  useWeatherMaps,
  type PotentialView,
} from '@atlas/app-hooks';
import { AURORA_FORECAST_ID, LIGHTNING_OBSERVATIONS_ID } from '@atlas/conditions';
import { DAYLIGHT_ID } from '@atlas/core';
import type maplibregl from 'maplibre-gl';
import { useMemo, type RefObject } from 'react';

import { useDepthLayers } from '../depth/useDepthLayers.js';
import type { LayerCatalog } from '../layers/useLayerCatalog.js';
import type { FishHunt } from '../potential/useFishHunt.js';
import { useAvalancheDangerLayer } from './useAvalancheDangerLayer.js';
import { useDaylightLayer } from './useDaylightLayer.js';
import { useHeightRestrictionsLayer } from './useHeightRestrictionsLayer.js';
import { useHuntingFieldsLayer } from './useHuntingFieldsLayer.js';
import { useIceObservationsLayer } from './useIceObservationsLayer.js';
import { useFishingLakeOutline, useLakeDepthLayer } from './useLakeLayers.js';
import { useLightningLayer } from './useLightningLayer.js';
import { useOverlayLabels, useOverlayLayers } from './useOverlayLayers.js';
import { useParkingAreasLayer } from './useParkingAreasLayer.js';
import { usePublicToiletsLayer } from './usePublicToiletsLayer.js';
import { useRoadCamerasLayer } from './useRoadCamerasLayer.js';
import { useRoadWeatherLayer } from './useRoadWeatherLayer.js';
import { useSeaLayersOnMap } from './useSeaLayersOnMap.js';
import { useSpeedCameraLayer } from './useSpeedCameraLayer.js';
import { useSpotLayer } from './useSpotLayer.js';
import { useTrafficLayer } from './useTrafficLayer.js';
import { useTransitVehicleLayer } from './useTransitVehicleLayer.js';
import {
  useWeatherGridViewport,
  useWeatherValueLabels,
  useWindParticles,
} from './useWeatherGridLayers.js';
import { useWeatherMapLayer } from './useWeatherMapLayer.js';
import { useWeatherWarningsLayer } from './useWeatherWarningsLayer.js';

/**
 * Draws every switched-on catalog layer, and drives the ones with a timeline.
 *
 * The order of these calls is the order the layers and their click handlers reach the map:
 * a new layer goes where it should be drawn, not at the end of the list.
 */
export function useMapOverlays(
  map: maplibregl.Map | null,
  layers: LayerCatalog,
  viewport: PotentialView | null,
  hunt: FishHunt,
  blockPassiveClicks: RefObject<boolean>,
  dark: boolean,
) {
  const { readyKey } = hunt;
  const overlays = useMemo(
    () =>
      layers.overlays.map((overlay) =>
        overlay.meta.derived ? { ...overlay, variant: readyKey } : overlay,
      ),
    [layers.overlays, readyKey],
  );
  useOverlayLayers(map, overlays);
  useDepthLayers(map, overlays, layers.depth.safeM, dark);
  useLakeDepthLayer(map, overlays);
  useFishingLakeOutline(map, hunt.lake.lake);
  useOverlayLabels(map, overlays);

  // A weather field is an overlay row like any other; while one is on, its
  // timeline drives the raster, the wind particles or temperature numbers, and
  // the dock at the bottom of the map.
  const field = overlays.find((overlay) => overlay.meta.weather);
  const maps = useWeatherMaps('', field?.meta.weather?.layer ?? null);
  useWeatherMapLayer(map, maps, field?.opacity ?? 0.8);
  const bbox = viewport?.bbox ?? null;
  const windOn = maps.layerId === 'wind';
  const valuesOn = maps.layerId === 'temperature' || maps.layerId === 'sea-temperature';
  const windViewport = useWeatherGridViewport(map, windOn ? bbox : null, 24);
  useWindParticles(map, useWeatherGrid('', maps, windViewport, windOn));
  const valueViewport = useWeatherGridViewport(map, valuesOn ? bbox : null, 60);
  useWeatherValueLabels(map, useWeatherGrid('', maps, valueViewport, valuesOn));
  useWeatherWarningsLayer(map, overlays);
  useAvalancheDangerLayer(map, overlays);
  const lightningOn = overlays.some((overlay) => overlay.meta.id === LIGHTNING_OBSERVATIONS_ID);
  const auroraOn = overlays.some((overlay) => overlay.meta.id === AURORA_FORECAST_ID);
  const sky = useSkyLayers('', auroraOn);
  useLightningLayer(map, overlays, sky.lightning.window);
  const daylightOn = overlays.some((overlay) => overlay.meta.id === DAYLIGHT_ID);
  const daylight = useDaylight(daylightOn);
  useDaylightLayer(map, overlays, daylight);
  const weatherAtTap = useWeatherAtTap('', maps);

  useSpotLayer(
    map,
    hunt.spotsOpen ? hunt.shortlist.spots : [],
    hunt.pickSpot,
    blockPassiveClicks,
    hunt.pickedSpot?.id,
  );
  // The drive profile's signature overlay: ATK speed cameras as map features.
  useSpeedCameraLayer(map, overlays);
  useTrafficLayer(map, overlays);
  useRoadWeatherLayer(map, overlays);
  useRoadCamerasLayer(map, overlays);
  useParkingAreasLayer(map, overlays);
  useTransitVehicleLayer(map, overlays, viewport);
  useHuntingFieldsLayer(map, overlays);
  useIceObservationsLayer(map, overlays);
  usePublicToiletsLayer(map, overlays);
  useHeightRestrictionsLayer(map, overlays);
  const sea = useSeaLayers('', overlays, viewport);
  useSeaLayersOnMap(map, sea);

  return {
    overlays,
    weatherAtTap,
    /** What the sea layers cannot show right now. */
    seaGaps: sea.gaps,
    /** What the time dock drives. */
    maps,
    title: field?.meta.title ?? '',
    sky,
    lightningOn,
    auroraOn,
    daylight,
    /** Something with a scale or a timeline is on. */
    timeDockOn: Boolean(field) || lightningOn || auroraOn || daylightOn,
  };
}

export type MapOverlays = ReturnType<typeof useMapOverlays>;
