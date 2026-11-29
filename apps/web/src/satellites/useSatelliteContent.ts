import type { LatLng, PlaceContent } from '@atlas/core';
import type { SatelliteOmm } from '@atlas/satellites';
import { useEffect, useState } from 'react';

export type SatelliteContentState =
  { status: 'loading'; content: PlaceContent[] } | { status: 'ready'; content: PlaceContent[] };

/**
 * The Wikipedia article about a selected satellite, looked up by its catalogue
 * identity through `/api/satellite-content`.
 *
 * The observer is sent only to the whole degree. It picks the local-language
 * edition to fall back to, which is a country-sized question, and the pass card
 * otherwise keeps the observer on the device — "My location" must not become
 * a request carrying the user's position because a satellite was tapped.
 */
export function useSatelliteContent(
  element: SatelliteOmm,
  observer: LatLng,
): SatelliteContentState {
  const [state, setState] = useState<SatelliteContentState>({ status: 'loading', content: [] });
  const lat = Math.round(observer.lat);
  const lng = Math.round(observer.lng);

  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading', content: [] });
    const params = new URLSearchParams({
      norad: String(element.NORAD_CAT_ID),
      cospar: element.OBJECT_ID,
      lang: navigator.language,
      lat: String(lat),
      lon: String(lng),
    });
    void fetch(`/api/satellite-content?${params}`, { signal: controller.signal })
      .then(async (response) =>
        response.ok
          ? ((await response.json()) as { content: PlaceContent[] }).content
          : ([] as PlaceContent[]),
      )
      .then((content) => setState({ status: 'ready', content }))
      .catch(() => {
        // Offline or unreachable: the card's orbital facts are the answer.
        if (!controller.signal.aborted) setState({ status: 'ready', content: [] });
      });
    return () => controller.abort();
  }, [element.NORAD_CAT_ID, element.OBJECT_ID, lat, lng]);

  return state;
}
