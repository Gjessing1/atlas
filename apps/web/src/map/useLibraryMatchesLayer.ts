import { libraryMatchFeatures, type LibraryMatches } from '@atlas/app-hooks';
import type { TrackDigest } from '@atlas/gpx';
import type maplibregl from 'maplibre-gl';
import { useEffect, useMemo, useRef } from 'react';

const SOURCE_ID = 'atlas-library-matches';
const HOVER_SOURCE_ID = 'atlas-library-hover';
const LINE_ID = 'atlas-library-matches-line';
const RING_ID = 'atlas-library-matches-ring';
const HOVER_LINE_ID = 'atlas-library-hover-line';
const HOVER_RING_ID = 'atlas-library-hover-ring';
const ALL_LAYERS = [LINE_ID, RING_ID, HOVER_LINE_ID, HOVER_RING_ID];
/**
 * Pink: apart from the tracks' blue, the selection's purple and the permit areas' rust, and
 * nothing the basemap draws — amber vanished into its orange roads.
 */
const MATCH_COLOR = '#ec4899';
/** Wider than a drawn track's 6 px white casing, which otherwise covers the band. */
const MATCH_WIDTH = 16;

const IS_TRACK: maplibregl.ExpressionSpecification = ['==', ['get', 'kind'], 'track'];
const IS_PLACE: maplibregl.ExpressionSpecification = ['==', ['get', 'kind'], 'place'];

/**
 * A narrowed library list, marked on the map: a soft band along each matching track and a ring
 * at each matching place, hidden ones included, and the hovered row stronger than the rest.
 * A band rather than a line because it is drawn from the track's digest, which follows the
 * recording closely but not exactly; under the recording's own line it reads as a highlighter.
 */
export function useLibraryMatchesLayer(
  map: maplibregl.Map | null,
  matches: LibraryMatches | null,
  hovered: LibraryMatches | null,
  digests: ReadonlyMap<string, TrackDigest>,
  onPick: (kind: 'track' | 'place', id: string) => void,
  suppressClicks?: { readonly current: boolean },
): void {
  const data = useMemo(() => libraryMatchFeatures(matches, digests), [matches, digests]);
  const hoverData = useMemo(() => libraryMatchFeatures(hovered, digests), [hovered, digests]);
  // Read by `ensure`, so a style swap re-adds what is marked now.
  const dataRef = useRef({ data, hoverData });
  dataRef.current = { data, hoverData };
  const pickRef = useRef(onPick);
  pickRef.current = onPick;

  useEffect(() => {
    if (!map) return;
    const ensure = () => {
      if (!map.getStyle()) return;
      if (!map.getSource(SOURCE_ID))
        map.addSource(SOURCE_ID, { type: 'geojson', data: dataRef.current.data });
      if (!map.getSource(HOVER_SOURCE_ID))
        map.addSource(HOVER_SOURCE_ID, { type: 'geojson', data: dataRef.current.hoverData });
      if (map.getLayer(LINE_ID)) return;
      // Under the saved tracks' own lines, so a match that is drawn stays readable.
      const firstTrack = map
        .getStyle()
        .layers.find((layer) => layer.id.startsWith('atlas-track-'))?.id;
      const line = (id: string, source: string, width: number, opacity: number) =>
        map.addLayer(
          {
            id,
            type: 'line',
            source,
            filter: IS_TRACK,
            layout: { 'line-cap': 'round', 'line-join': 'round' },
            paint: { 'line-color': MATCH_COLOR, 'line-width': width, 'line-opacity': opacity },
          },
          firstTrack,
        );
      const ring = (id: string, source: string, radius: number, fill: number) =>
        map.addLayer({
          id,
          type: 'circle',
          source,
          filter: IS_PLACE,
          paint: {
            'circle-radius': radius,
            'circle-color': MATCH_COLOR,
            'circle-opacity': fill,
            'circle-stroke-color': MATCH_COLOR,
            'circle-stroke-width': 3,
          },
        });
      line(LINE_ID, SOURCE_ID, MATCH_WIDTH, 0.4);
      line(HOVER_LINE_ID, HOVER_SOURCE_ID, MATCH_WIDTH, 0.75);
      ring(RING_ID, SOURCE_ID, 9, 0.25);
      ring(HOVER_RING_ID, HOVER_SOURCE_ID, 14, 0.45);
    };
    // A style still loading refuses new sources; `styledata` retries once it can take them.
    const tryEnsure = () => {
      try {
        ensure();
      } catch {
        // Retried on the next styledata.
      }
    };
    tryEnsure();
    map.on('style.load', tryEnsure);
    map.on('styledata', tryEnsure);
    return () => {
      map.off('style.load', tryEnsure);
      map.off('styledata', tryEnsure);
      if (!map.getStyle()) return;
      for (const id of ALL_LAYERS) if (map.getLayer(id)) map.removeLayer(id);
      for (const id of [SOURCE_ID, HOVER_SOURCE_ID]) if (map.getSource(id)) map.removeSource(id);
    };
  }, [map]);

  useEffect(() => {
    (map?.getSource(SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(data);
  }, [map, data]);
  useEffect(() => {
    (map?.getSource(HOVER_SOURCE_ID) as maplibregl.GeoJSONSource | undefined)?.setData(hoverData);
  }, [map, hoverData]);

  useEffect(() => {
    if (!map) return;
    const hitAt = (point: maplibregl.Point) => {
      if (suppressClicks?.current || !map.getLayer(LINE_ID)) return null;
      const layers = map.getStyle().layers.map((layer) => layer.id);
      // A track that is drawn answers its own click (useTrackLayers), overlaps included.
      const drawn = layers.filter((id) => id.startsWith('atlas-track-') && id.endsWith('-line'));
      if (drawn.length > 0 && map.queryRenderedFeatures(point, { layers: drawn }).length > 0)
        return null;
      const props = map.queryRenderedFeatures(point, { layers: [RING_ID, LINE_ID] })[0]?.properties;
      const id: unknown = props?.['recordId'];
      return typeof id === 'string' && props?.['kind']
        ? { kind: props['kind'] as 'track' | 'place', id }
        : null;
    };
    const onClick = (event: maplibregl.MapMouseEvent) => {
      const hit = hitAt(event.point);
      if (hit) pickRef.current(hit.kind, hit.id);
    };
    const pointer = () => (map.getCanvas().style.cursor = 'pointer');
    const plain = () => (map.getCanvas().style.cursor = '');
    map.on('click', onClick);
    for (const id of [LINE_ID, RING_ID]) {
      map.on('mouseenter', id, pointer);
      map.on('mouseleave', id, plain);
    }
    return () => {
      map.off('click', onClick);
      for (const id of [LINE_ID, RING_ID]) {
        map.off('mouseenter', id, pointer);
        map.off('mouseleave', id, plain);
      }
      plain();
    };
  }, [map, suppressClicks]);
}
