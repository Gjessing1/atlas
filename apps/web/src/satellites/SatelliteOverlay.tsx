import type { LatLng } from '@atlas/core';
import { trainOf } from '@atlas/satellites';

import { SatellitePassCard } from './SatellitePassCard.js';
import type { SatelliteView } from './useSatelliteView.js';

/** The pass card of the selected satellite; nothing while none is. */
export function SatelliteOverlay({
  view,
  shifted,
  getCenter,
}: {
  view: SatelliteView;
  shifted: boolean;
  getCenter: () => LatLng | null;
}) {
  const { selection, element, source } = view;
  if (!selection || !element || !source) return null;
  return (
    <SatellitePassCard
      element={element}
      layerId={selection.layerId}
      observer={selection.observer}
      observerSource={selection.observerSource}
      minElevationDeg={view.minElevationDeg}
      onMinElevationChange={view.setMinElevationDeg}
      overhead={source.overhead}
      train={trainOf(source.trains, selection.noradId)}
      locating={view.locating}
      locationError={view.locationError}
      shifted={shifted}
      onUseMapCenter={() => {
        const center = getCenter();
        if (center) view.observeFrom(center);
      }}
      onUseMyLocation={() => void view.observeFromMyLocation()}
      onClose={view.clear}
    />
  );
}
