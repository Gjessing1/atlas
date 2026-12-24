import { tr } from '../i18n/index.js';
import { ATLAS_IMAGES } from '../map-images.js';
import type { OverlayIdentifyGroup } from '../layers.js';
import { SEA_MARKS_ID, seaMarkIdentify } from './marks.js';
import { SEA_NOTICES_ID, seaNoticesIdentify } from './notices.js';
import { HARBOURS_ID, PILOT_GUIDE_ID, pilotIdentify } from './pilotGuide.js';
import { REFERENCE_ROUTES_ID, referenceRoutesIdentify } from './referenceRoutes.js';
import { SHIP_TRAFFIC_ID, shipIdentify } from './ships.js';
import { DANGEROUS_WAVES_ID, dangerousWaveIdentify } from './waves.js';

/**
 * How the "At sea" layers are fetched, drawn and answered, once for both
 * clients. MapLibre reads the same style expressions on the web and on Android,
 * so a client adds these layers as they are and only multiplies in the opacity.
 */

export interface SeaLayerSpec {
  /** Full map layer id, unique across Atlas. */
  id: string;
  type: 'circle' | 'line' | 'fill' | 'symbol';
  minzoom?: number;
  filter?: unknown[];
  layout?: Record<string, unknown>;
  paint: Record<string, unknown>;
  /** A tap on it answers. */
  tap?: boolean;
}

export interface SeaLayer {
  id: string;
  /** `viewport` feeds take the map's box; `whole` ones are the country at once. */
  scope: 'whole' | 'viewport';
  /** Fetched again this often while on; absent for what changes in weeks. */
  refreshMs?: number;
  layers: SeaLayerSpec[];
  identify(hits: (Record<string, unknown> | null)[], now: number): OverlayIdentifyGroup[];
}

const get = (key: string) => ['get', key];
const is = (key: string, value: unknown) => ['==', get(key), value];
const byZoom = (...stops: number[]) => ['interpolate', ['linear'], ['zoom'], ...stops];
const FONT = ['Noto Sans Bold'];
const one =
  (identify: (p: Record<string, unknown> | null, now: number) => OverlayIdentifyGroup | null) =>
  (hits: (Record<string, unknown> | null)[], now: number): OverlayIdentifyGroup[] => {
    // One feature can be drawn by several layers; one card each.
    const seen = new Set<string>();
    return hits.flatMap((p) => {
      const key = String(p?.['id'] ?? p?.['mmsi'] ?? '');
      if (seen.has(key)) return [];
      const group = identify(p, now);
      if (group) seen.add(key);
      return group ? [group] : [];
    });
  };

const label = (size: number, offset: [number, number] = [0, 1]) => ({
  'text-font': FONT,
  'text-size': size,
  'text-anchor': 'top',
  'text-offset': offset,
  'text-max-width': 9,
  'text-optional': true,
});
const HALO = { 'text-halo-color': '#ffffff', 'text-halo-width': 1.6 };

const NOTICE_COLOR = [
  'match',
  get('kind'),
  'warning',
  '#c8102e',
  'firing',
  '#c8102e',
  'temporary',
  '#d9720b',
  'preliminary',
  '#7a5bb5',
  '#5b6470',
];
const URGENT = ['in', get('kind'), ['literal', ['warning', 'firing']]];

/** Drawn in this order, so what matters most to a helm ends up on top. */
export const SEA_LAYERS: readonly SeaLayer[] = [
  {
    id: DANGEROUS_WAVES_ID,
    scope: 'whole',
    layers: [
      {
        id: 'atlas-dangerous-waves-fill',
        type: 'fill',
        paint: { 'fill-color': '#b3261e', 'fill-opacity': 0.13 },
        tap: true,
      },
      {
        id: 'atlas-dangerous-waves-line',
        type: 'line',
        paint: {
          'line-color': '#b3261e',
          'line-width': 1.6,
          'line-dasharray': [3, 2],
          'line-opacity': 0.9,
        },
      },
      {
        id: 'atlas-dangerous-waves-label',
        type: 'symbol',
        minzoom: 7,
        layout: {
          ...label(12, [0, 0]),
          'text-field': ['concat', tr('Dangerous waves\n'), get('name')],
        },
        paint: { 'text-color': '#8c1d18', ...HALO, 'text-opacity': 1 },
      },
    ],
    identify: one(dangerousWaveIdentify),
  },
  {
    id: REFERENCE_ROUTES_ID,
    scope: 'whole',
    layers: [
      {
        id: 'atlas-reference-routes-line',
        type: 'line',
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#8e44ad',
          'line-width': byZoom(5, 0.6, 10, 1.2, 14, 2.4),
          'line-opacity': 0.5,
        },
        tap: true,
      },
    ],
    identify: (hits) => {
      const group = referenceRoutesIdentify(hits);
      return group ? [group] : [];
    },
  },
  {
    id: PILOT_GUIDE_ID,
    scope: 'whole',
    layers: [
      {
        id: 'atlas-pilot-guide-dot',
        type: 'circle',
        minzoom: 7,
        paint: {
          'circle-radius': byZoom(7, 3, 10, 7, 14, 10),
          'circle-color': ['case', ['has', 'caution'], '#b45f06', '#2f5d8a'],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
          'circle-opacity': 1,
          'circle-stroke-opacity': 1,
        },
        tap: true,
      },
      {
        id: 'atlas-pilot-guide-letter',
        type: 'symbol',
        minzoom: 9,
        layout: {
          'text-field': 'i',
          'text-font': FONT,
          'text-size': byZoom(9, 9, 14, 14),
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff', 'text-opacity': 1 },
      },
    ],
    identify: one(pilotIdentify),
  },
  {
    id: HARBOURS_ID,
    scope: 'whole',
    layers: [
      {
        id: 'atlas-harbours-dot',
        type: 'circle',
        minzoom: 5,
        layout: { 'circle-sort-key': ['case', is('guest', true), 1, 0] },
        paint: {
          'circle-radius': byZoom(5, 2.5, 9, 7, 14, 11),
          'circle-color': ['case', is('guest', true), '#0b7a75', '#7a8794'],
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.5,
          'circle-opacity': 1,
          'circle-stroke-opacity': 1,
        },
        tap: true,
      },
      {
        id: 'atlas-harbours-letter',
        type: 'symbol',
        minzoom: 8,
        layout: {
          'text-field': ['case', is('guest', true), 'G', 'H'],
          'text-font': FONT,
          'text-size': byZoom(8, 8, 14, 14),
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff', 'text-opacity': 1 },
      },
      {
        id: 'atlas-harbours-name',
        type: 'symbol',
        minzoom: 10,
        layout: { ...label(12), 'text-field': get('name') },
        paint: { 'text-color': '#0a4f4c', ...HALO, 'text-opacity': 1 },
      },
    ],
    identify: one(pilotIdentify),
  },
  {
    id: SEA_MARKS_ID,
    scope: 'viewport',
    layers: [
      {
        id: 'atlas-sea-marks-sector',
        type: 'fill',
        minzoom: 11,
        filter: is('kind', 'sector'),
        paint: { 'fill-color': get('color'), 'fill-opacity': 0.4 },
      },
      {
        id: 'atlas-sea-marks-sector-edge',
        type: 'line',
        minzoom: 11,
        filter: is('kind', 'sector'),
        paint: { 'line-color': '#4a5058', 'line-width': 0.6, 'line-opacity': 0.55 },
      },
      {
        id: 'atlas-sea-marks-leading',
        type: 'line',
        minzoom: 10,
        filter: is('kind', 'leading'),
        paint: {
          'line-color': '#23272e',
          'line-width': 1.6,
          'line-dasharray': [5, 2],
          'line-opacity': 0.9,
        },
        tap: true,
      },
      {
        id: 'atlas-sea-marks-dot',
        type: 'circle',
        minzoom: 9,
        filter: ['all', ['!=', get('kind'), 'sector'], ['!=', get('kind'), 'leading']],
        layout: { 'circle-sort-key': ['case', is('kind', 'light'), 1, 0] },
        paint: {
          'circle-radius': [
            'interpolate',
            ['linear'],
            ['zoom'],
            9,
            ['case', is('kind', 'light'), 3, 1.5],
            13,
            ['case', is('kind', 'light'), 6, 4],
            16,
            ['case', is('kind', 'light'), 9, 7],
          ],
          'circle-color': get('color'),
          'circle-stroke-color': ['case', ['has', 'report'], '#c8102e', get('ring')],
          'circle-stroke-width': ['case', ['has', 'report'], 3, 1.4],
          'circle-opacity': 1,
          'circle-stroke-opacity': 1,
        },
        tap: true,
      },
      {
        id: 'atlas-sea-marks-label',
        type: 'symbol',
        minzoom: 12,
        filter: is('kind', 'light'),
        layout: {
          ...label(11, [0, 0.9]),
          'text-field': [
            'case',
            ['has', 'report'],
            ['concat', ['coalesce', get('character'), get('name')], tr('\nReported faulty')],
            ['coalesce', get('character'), ''],
          ],
        },
        paint: {
          'text-color': ['case', ['has', 'report'], '#a50d25', '#1f2328'],
          ...HALO,
          'text-opacity': 1,
        },
      },
      {
        id: 'atlas-sea-marks-bearing',
        type: 'symbol',
        minzoom: 11,
        filter: is('kind', 'leading'),
        layout: {
          'symbol-placement': 'line-center',
          'text-field': get('label'),
          'text-font': FONT,
          'text-size': 12,
          'text-offset': [0, -0.9],
        },
        paint: { 'text-color': '#1f2328', ...HALO, 'text-opacity': 1 },
      },
    ],
    identify: one((p) => seaMarkIdentify(p)),
  },
  {
    id: SEA_NOTICES_ID,
    scope: 'whole',
    refreshMs: 15 * 60_000,
    layers: [
      {
        id: 'atlas-sea-notices-area',
        type: 'fill',
        filter: is('shape', 'area'),
        paint: { 'fill-color': NOTICE_COLOR, 'fill-opacity': 0.12 },
        tap: true,
      },
      {
        id: 'atlas-sea-notices-line',
        type: 'line',
        filter: ['!=', get('shape'), 'point'],
        paint: { 'line-color': NOTICE_COLOR, 'line-width': 2, 'line-opacity': 0.9 },
        tap: true,
      },
      {
        id: 'atlas-sea-notices-dot',
        type: 'circle',
        // Corrections are history to most; they wait until somebody looks closely.
        filter: ['all', is('shape', 'point'), ['!=', get('kind'), 'correction']],
        layout: { 'circle-sort-key': ['case', URGENT, 1, 0] },
        paint: {
          'circle-radius': byZoom(4, 3.5, 8, 8, 14, 11),
          'circle-color': NOTICE_COLOR,
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.8,
          'circle-opacity': 1,
          'circle-stroke-opacity': 1,
        },
        tap: true,
      },
      {
        id: 'atlas-sea-notices-correction',
        type: 'circle',
        minzoom: 9,
        filter: ['all', is('shape', 'point'), is('kind', 'correction')],
        paint: {
          'circle-radius': byZoom(9, 3, 14, 6),
          'circle-color': '#ffffff',
          'circle-stroke-color': '#5b6470',
          'circle-stroke-width': 2,
          'circle-opacity': 1,
          'circle-stroke-opacity': 1,
        },
        tap: true,
      },
      {
        id: 'atlas-sea-notices-symbol',
        type: 'symbol',
        minzoom: 7,
        filter: ['all', is('shape', 'point'), ['!=', get('kind'), 'correction']],
        layout: {
          'text-field': get('icon'),
          'text-font': FONT,
          'text-size': byZoom(7, 10, 14, 15),
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff', 'text-opacity': 1 },
      },
    ],
    identify: (hits, now) => seaNoticesIdentify(hits, now),
  },
  {
    id: SHIP_TRAFFIC_ID,
    scope: 'viewport',
    refreshMs: 15_000,
    layers: [
      {
        id: 'atlas-ship-traffic-still',
        type: 'circle',
        minzoom: 7,
        filter: ['!=', get('moving'), true],
        paint: {
          'circle-radius': byZoom(7, 3, 14, 7),
          'circle-color': '#6b4a94',
          'circle-stroke-color': '#ffffff',
          'circle-stroke-width': 1.4,
          'circle-opacity': 1,
          'circle-stroke-opacity': 1,
        },
        tap: true,
      },
      {
        id: 'atlas-ship-traffic-moving',
        type: 'symbol',
        minzoom: 7,
        filter: is('moving', true),
        layout: {
          'icon-image': ATLAS_IMAGES.ship,
          'icon-size': byZoom(7, 0.65, 13, 1.15),
          'icon-rotate': get('rotation'),
          'icon-rotation-alignment': 'map',
          'icon-allow-overlap': true,
          'icon-ignore-placement': true,
        },
        paint: { 'icon-opacity': 1 },
        tap: true,
      },
      {
        id: 'atlas-ship-traffic-name',
        type: 'symbol',
        minzoom: 11,
        filter: is('moving', true),
        layout: { ...label(11, [0, 1.1]), 'text-field': get('name') },
        paint: { 'text-color': '#4d2278', ...HALO, 'text-opacity': 1 },
      },
    ],
    identify: one(shipIdentify),
  },
];

export const SEA_LAYER_IDS: readonly string[] = SEA_LAYERS.map((layer) => layer.id);

/** Every map layer a tap should ask, topmost sea layer first. */
export function seaTapLayers(layer: SeaLayer): string[] {
  return layer.layers.filter((spec) => spec.tap).map((spec) => spec.id);
}

/** The spec's paint with the layer's opacity slider multiplied into every opacity. */
export function seaPaint(spec: SeaLayerSpec, opacity: number): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(spec.paint).map(([key, value]) => [
      key,
      key.endsWith('-opacity') && typeof value === 'number' ? value * opacity : value,
    ]),
  );
}
