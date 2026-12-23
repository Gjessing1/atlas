import type { NearbyTransitStops } from '@atlas/app-hooks';
import { SERVICE_FALLBACK_COLOUR } from '@atlas/transit';
import { GeoJSONSource, Layer } from '@maplibre/maplibre-react-native';

/**
 * The stops of the open departures list, to tap for their departures. The same drawing
 * as the web's `useNearbyStopLayers`, from the same shared features.
 */
export function NearbyStopLayers({
  features,
  onPickStop,
}: {
  features: NonNullable<NearbyTransitStops['features']>;
  onPickStop: (stopId: string) => void;
}) {
  return (
    <GeoJSONSource
      id="atlas-nearby-stops"
      data={features}
      hitbox={{ top: 14, right: 14, bottom: 14, left: 14 }}
      onPress={(event) => {
        const id = event.nativeEvent.features[0]?.properties?.['id'] as unknown;
        if (typeof id !== 'string') return;
        event.stopPropagation();
        onPickStop(id);
      }}
    >
      <Layer
        type="circle"
        id="atlas-nearby-stops-halo"
        filter={['==', ['get', 'selected'], true]}
        paint={{
          'circle-radius': 24,
          'circle-color': SERVICE_FALLBACK_COLOUR,
          'circle-opacity': 0.25,
        }}
      />
      <Layer
        type="circle"
        id="atlas-nearby-stops-dots"
        paint={{
          'circle-radius': ['case', ['to-boolean', ['get', 'selected']], 13, 8],
          'circle-color': SERVICE_FALLBACK_COLOUR,
          'circle-stroke-width': ['case', ['to-boolean', ['get', 'selected']], 4, 2.5],
          'circle-stroke-color': '#ffffff',
        }}
      />
      <Layer
        type="symbol"
        id="atlas-nearby-stops-names"
        layout={{
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Bold'],
          'text-size': 13,
          'text-offset': [0, 1.3],
          'text-anchor': 'top',
          // The chosen stop's name wins the space.
          'symbol-sort-key': ['case', ['to-boolean', ['get', 'selected']], 0, 1],
        }}
        paint={{ 'text-color': '#172033', 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 }}
      />
    </GeoJSONSource>
  );
}
