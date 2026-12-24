import {
  useDaylight,
  useSeaLayers,
  useSkyLayers,
  useWeatherAtTap,
  type PotentialView,
} from '@atlas/app-hooks';
import { AURORA_FORECAST_ID, LIGHTNING_OBSERVATIONS_ID } from '@atlas/conditions';
import {
  DAYLIGHT_ID,
  HEIGHT_RESTRICTIONS_ID,
  PARKING_AREAS_ID,
  PUBLIC_TOILETS_ID,
} from '@atlas/core';
import { useMemo } from 'react';

import { useAvalancheDanger } from './useAvalancheDanger';
import { useHuntingFields } from './useHuntingFields';
import { useIceObservations } from './useIceObservations';
import { useLightning } from './useLightning';
import type { ActiveOverlay } from './useOverlays';
import { useRoadCameras } from './useRoadCameras';
import { useRoadWeather } from './useRoadWeather';
import { useSpeedCameras } from './useSpeedCameras';
import { useTraffic } from './useTraffic';
import { useTransitVehicles } from './useTransitVehicles';
import { useVectorOverlay } from './useVectorOverlay';
import { useWeatherLayers, useWeatherWarnings } from './useWeatherLayers';

/**
 * The data behind every switched-on catalog layer that is more than raster tiles, and the
 * timelines some of them have. `scene` is what MapScene draws; the rest drives the dock.
 */
export function useMapOverlays(
  overlays: ActiveOverlay[],
  serverOrigin: string,
  viewport: PotentialView | null,
) {
  const isOn = (id: string) => overlays.some((overlay) => overlay.meta.id === id);
  // The Statskog jaktfelt vector overlay's coverage (one GeoJSON fetch): the
  // Fish & Hunt signature layer.
  const huntingFields = useHuntingFields(overlays, serverOrigin);
  const publicToilets = useVectorOverlay(overlays, serverOrigin, PUBLIC_TOILETS_ID);
  const heightRestrictions = useVectorOverlay(overlays, serverOrigin, HEIGHT_RESTRICTIONS_ID);
  const iceObservations = useIceObservations(overlays, serverOrigin, viewport);
  const lightningOn = isOn(LIGHTNING_OBSERVATIONS_ID);
  const auroraOn = isOn(AURORA_FORECAST_ID);
  const sky = useSkyLayers(serverOrigin, auroraOn);
  const lightning = useLightning(overlays, serverOrigin, viewport, sky.lightning.window);
  // The ATK speed cameras as a map layer (the Drive signature overlay). The
  // *guidance* warnings are a separate, offline-first path (offlineNvdb) — this
  // is only the drawn layer.
  const speedCameras = useSpeedCameras(overlays, serverOrigin);
  const traffic = useTraffic(overlays, serverOrigin);
  const roadWeather = useRoadWeather(overlays, serverOrigin);
  const roadCameras = useRoadCameras(overlays, serverOrigin);
  const parkingAreas = useVectorOverlay(overlays, serverOrigin, PARKING_AREAS_ID);
  // Weather layers: a field's timeline, grid labels and the dock that appears
  // while one is on, plus MET's warnings — the same catalog rows as the web.
  const weather = useWeatherLayers(overlays, serverOrigin, viewport);
  const weatherWarnings = useWeatherWarnings(overlays, serverOrigin);
  const avalancheDanger = useAvalancheDanger(overlays, serverOrigin);
  // Day & night: computed on the device, so there is nothing to fetch — the
  // shared hook hands over the geometry for the instant on the timeline.
  const daylightOverlay = overlays.find((overlay) => overlay.meta.id === DAYLIGHT_ID);
  const daylight = useDaylight(Boolean(daylightOverlay));
  const daylightLayer = useMemo(
    () =>
      daylightOverlay && daylight.features
        ? {
            data: daylight.features as unknown as GeoJSON.FeatureCollection,
            opacity: daylightOverlay.opacity,
          }
        : null,
    [daylightOverlay, daylight.features],
  );
  const transitVehicles = useTransitVehicles(overlays, serverOrigin, viewport);
  const sea = useSeaLayers(serverOrigin, overlays, viewport);
  const weatherAtTap = useWeatherAtTap(serverOrigin, weather.maps);

  return {
    scene: {
      huntingFields,
      publicToilets,
      heightRestrictions,
      iceObservations,
      lightning,
      speedCameras,
      traffic,
      roadWeather,
      roadCameras,
      parkingAreas,
      transitVehicles,
      weather,
      weatherWarnings,
      daylight: daylightLayer,
      avalancheDanger,
      seaLayers: sea.layers,
    },
    /** What the sea layers cannot show right now. */
    seaGaps: sea.gaps,
    weatherAtTap,
    /** What the time dock drives. */
    maps: weather.maps,
    title: overlays.find((overlay) => overlay.meta.weather)?.meta.title ?? '',
    sky,
    lightningOn,
    auroraOn,
    daylight,
    /** Something with a scale or a timeline is on. */
    timeDockOn: Boolean(weather.maps.layerId) || lightningOn || auroraOn || daylight.on,
  };
}

export type MapOverlays = ReturnType<typeof useMapOverlays>;
