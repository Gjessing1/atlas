import type { LatLng } from '@atlas/core';
import { trainOf } from '@atlas/satellites';

import { SatellitePassSheet } from '../ui/SatellitePassSheet';
import type { SatelliteView } from './useSatelliteView';

/** The pass sheet of the selected satellite; nothing while none is. */
export function SatelliteOverlay({
  view,
  getCenter,
  bottomInset,
}: {
  view: SatelliteView;
  getCenter: () => LatLng;
  bottomInset: number;
}) {
  const { selection, source } = view;
  if (!selection || !source) return null;
  return (
    <SatellitePassSheet
      element={view.element}
      layerId={selection.layerId}
      observer={selection.observer}
      observerSource={selection.observerSource}
      minElevationDeg={view.minElevationDeg}
      onMinElevationChange={view.setMinElevationDeg}
      overhead={source.overhead}
      train={trainOf(source.trains, selection.noradId)}
      locating={view.locating}
      locationError={view.locationError}
      onUseMapCenter={() => view.observeFrom(getCenter())}
      onUseMyLocation={() => void view.observeFromMyLocation()}
      onClose={view.clear}
      bottomInset={bottomInset}
    />
  );
}
