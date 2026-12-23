import type { LatLng, OverlayIdentifyGroup } from '@atlas/core';
import { weatherPointIdentify, weatherPointUrl, type WeatherPointSample } from '@atlas/conditions';
import { useCallback, useRef } from 'react';

import type { WeatherMapsController } from './useWeatherMaps.js';

/** With a weather map up, a tap asks what the weather is there, at the time shown. */
export function useWeatherAtTap(
  origin: string,
  maps: WeatherMapsController,
): (at: LatLng) => Promise<OverlayIdentifyGroup[]> {
  const mapsRef = useRef(maps);
  mapsRef.current = maps;
  return useCallback(
    async (at) => {
      const { layerId, frame } = mapsRef.current;
      if (!layerId || !frame) return [];
      const res = await fetch(weatherPointUrl(origin, at, Date.parse(frame.time)));
      if (!res.ok) return [];
      const group = weatherPointIdentify((await res.json()) as WeatherPointSample, layerId);
      return group ? [group] : [];
    },
    [origin],
  );
}
