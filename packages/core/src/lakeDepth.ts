export const LAKE_DEPTH_ID = 'lake-depth';
export const LAKE_DEPTH_SOURCE = 'atlas-lake-depth';
export const LAKE_DEPTH_MINZOOM = 10;

/** NVE uses both signs for depth below the surface. */
export function lakeDepthLayers(opacity: number) {
  const depth: ['abs', ['number', ['get', string]]] = ['abs', ['number', ['get', 'dybde_m']]];
  const label: ['concat', ['to-string', typeof depth], string] = [
    'concat',
    ['to-string', depth],
    ' m',
  ];
  const contours: ['==', ['geometry-type'], string] = ['==', ['geometry-type'], 'LineString'];
  const soundings: typeof contours = ['==', ['geometry-type'], 'Point'];
  const textPaint = {
    'text-color': '#2f5672',
    'text-halo-color': '#f0fbff',
    'text-halo-width': 1.2,
    'text-opacity': opacity,
  };
  const textLayout = {
    'text-field': label,
    'text-font': ['Noto Sans Bold'],
    'text-size': 10.5,
  };
  return [
    {
      id: 'atlas-lake-depth-contours',
      type: 'line' as const,
      filter: contours,
      minzoom: LAKE_DEPTH_MINZOOM,
      paint: {
        // Thin and greyish: they lie over the fishing colours and are read beside them.
        'line-color': '#4d7891',
        'line-width': 0.8,
        'line-opacity': opacity * 0.75,
      },
    },
    {
      id: 'atlas-lake-depth-contour-labels',
      type: 'symbol' as const,
      filter: contours,
      minzoom: 13,
      layout: { ...textLayout, 'symbol-placement': 'line' as const, 'symbol-spacing': 320 },
      paint: textPaint,
    },
    {
      id: 'atlas-lake-depth-soundings',
      type: 'circle' as const,
      filter: soundings,
      minzoom: 13,
      paint: { 'circle-color': '#123b62', 'circle-radius': 2, 'circle-opacity': opacity },
    },
    {
      id: 'atlas-lake-depth-sounding-labels',
      type: 'symbol' as const,
      filter: soundings,
      minzoom: 14,
      layout: {
        ...textLayout,
        'text-anchor': 'bottom' as const,
        'text-offset': [0, -0.45] as [number, number],
      },
      paint: textPaint,
    },
  ];
}
