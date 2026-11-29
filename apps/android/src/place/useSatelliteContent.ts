import type { LatLng, PlaceContent } from '@atlas/core';
import type { SatelliteOmm } from '@atlas/satellites';
import { useEffect, useState } from 'react';

import { deviceLanguage } from '../deviceLanguage';
import { getServerOrigin } from '../serverOrigin';

/**
 * The Wikipedia article about a selected satellite, looked up by its catalogue
 * identity through `/api/satellite-content`. Online only — packs carry place
 * articles, not orbits — and an empty answer is the common, correct one, so
 * the sheet's orbital facts never wait on it.
 *
 * The observer goes out to the whole degree only: it picks the local-language
 * edition to fall back to, a country-sized question, while the pass prediction
 * itself never leaves the device.
 */
export function useSatelliteContent(
  element: SatelliteOmm | null,
  observer: LatLng,
): PlaceContent[] {
  const [content, setContent] = useState<PlaceContent[]>([]);
  const lat = Math.round(observer.lat);
  const lng = Math.round(observer.lng);
  const norad = element?.NORAD_CAT_ID;
  const cospar = element?.OBJECT_ID ?? '';

  useEffect(() => {
    setContent([]);
    if (norad === undefined) return;
    let cancelled = false;
    void (async () => {
      try {
        const params = new URLSearchParams({
          norad: String(norad),
          cospar,
          lang: deviceLanguage(),
          lat: String(lat),
          lon: String(lng),
        });
        const response = await fetch(`${getServerOrigin()}/api/satellite-content?${params}`, {
          signal: AbortSignal.timeout(8_000),
        });
        if (!response.ok) return;
        const body = (await response.json()) as { content: PlaceContent[] };
        if (!cancelled) setContent(body.content);
      } catch {
        // Offline: nothing to add to the orbital facts.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [norad, cospar, lat, lng]);

  return content;
}
