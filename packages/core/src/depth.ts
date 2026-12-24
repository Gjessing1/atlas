import { languageTag, tr } from './i18n/index.js';
import { chartDepthText, depthRangeText } from './depthText.js';
import type { LayerMeta } from './layers.js';
import { ATLAS_IMAGES } from './map-images.js';
import { defineSetting, numberSetting } from './persisted.js';

/**
 * Kartverket's open depth data as Atlas draws it, shaded for the boat's draft.
 *
 * The tiles come from infrastructure/depth: `area` (depth, dry, land, danger,
 * unsurveyed, nodata), `quality`, `contour` and `point`. What the colours and
 * words may claim is set by one rule: a depth area only says how shallow and how
 * deep it can be, so it is judged by the shallowest. All depths are from chart
 * datum; the tide is shown elsewhere and never added here.
 */
export const SHALLOW_WATER_ID = 'shallow-water';
export const DEPTH_SOURCE = 'atlas-depth';
/** Starts every id in `depthLayers`, by which the map's own layers are told from these. */
export const DEPTH_LAYER_PREFIX = `${DEPTH_SOURCE}-`;
/** Name of the tile archive, on the server and in a kept area. */
export const DEPTH_ARCHIVE = 'depth';
export const DEPTH_MINZOOM = 8;
/** The archive's deepest zoom, where it keeps the source's own geometry. */
export const DEPTH_MAXZOOM = 13;

/** When the source cut the files an archive was built from, as `YYYY-MM-DD`. */
export interface DepthDates {
  dataDate: string;
  wreckDate?: string;
}

const isDate = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** The dates in an archive's own metadata, or null when it does not say how old it is. */
export function parseDepthDates(metadata: unknown): DepthDates | null {
  const { dataDate, wreckDate } = (metadata ?? {}) as Record<string, unknown>;
  if (!isDate(dataDate)) return null;
  return { dataDate, ...(isDate(wreckDate) ? { wreckDate } : {}) };
}

/** "21 Dec 2026" */
export function depthDateLabel(date: string): string {
  return new Intl.DateTimeFormat(languageTag(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${date}T00:00:00Z`));
}

/** "Depths from 21 Dec 2026, wrecks from 15 May 2026" */
export function depthDatesLabel({ dataDate, wreckDate }: DepthDates): string {
  const depths = tr('Depths from {depthDateLabel}', { depthDateLabel: depthDateLabel(dataDate) });
  return wreckDate && wreckDate !== dataDate
    ? tr('{depths}, wrecks from {depthDateLabel}', {
        depths,
        depthDateLabel: depthDateLabel(wreckDate),
      })
    : depths;
}

export const DRAFT_RANGE_M = { min: 0.1, max: 10 } as const;
export const DEPTH_MARGIN_RANGE_M = { min: 0, max: 5 } as const;
export const DEFAULT_DEPTH_MARGIN_M = 1;

/** Metres from the waterline to the lowest point of the boat. Null until the user says. */
export const BOAT_DRAFT_SETTING = defineSetting<number | null>({
  key: 'boat.draftM',
  scope: 'synced',
  defaultValue: null,
  decode: (raw) => {
    const value = Number(raw);
    return Number.isFinite(value) && value >= DRAFT_RANGE_M.min && value <= DRAFT_RANGE_M.max
      ? value
      : undefined;
  },
  encode: (value) => (value === null ? '' : String(value)),
});

/** Water wanted under the boat, in metres. */
export const BOAT_DEPTH_MARGIN_SETTING = numberSetting({
  key: 'boat.depthMarginM',
  scope: 'synced',
  defaultValue: DEFAULT_DEPTH_MARGIN_M,
  min: DEPTH_MARGIN_RANGE_M.min,
  max: DEPTH_MARGIN_RANGE_M.max,
});

/** A typed length in metres ("1,6" and "1.6 m" both work), or null when it is not one in range. */
export function parseMetres(
  text: string,
  range: { readonly min: number; readonly max: number },
): number | null {
  const match = /^\s*(\d+(?:[.,]\d+)?|[.,]\d+)\s*m?\s*$/i.exec(text);
  if (!match) return null;
  const value = Math.round(Number(match[1]!.replace(',', '.')) * 100) / 100;
  return value >= range.min && value <= range.max ? value : null;
}

/** Charted depth the boat needs, or null while its draft is unknown. */
export function safeDepthM(draftM: number | null, marginM: number): number | null {
  return draftM === null ? null : Math.round((draftM + marginM) * 100) / 100;
}

/** How much deeper than needed still counts as little to spare: one step of the chart's contours. */
export const CAUTION_BAND_M = 5;

export type DepthClass = 'shallow' | 'caution' | 'deep';

/** What a depth area means for the boat, by the shallowest water it can hold. */
export function depthClass(shallowestM: number, safeM: number): DepthClass {
  if (shallowestM < safeM) return 'shallow';
  return shallowestM < safeM + CAUTION_BAND_M ? 'caution' : 'deep';
}

export const DRAFT_MISSING_TEXT = tr('Set your boat’s draft to shade what is too shallow.');
/** Beside every depth shown: what it is measured from, and what it leaves out. */
export const DEPTH_DATUM_TEXT = tr(
  'Depths are from chart datum, near the lowest tide. The tide is not included, and high air pressure can put the water lower still.',
);
export const DRAFT_MISSING_WARNINGS_TEXT = tr(
  'Set your boat’s draft to be warned of shallow water. Nothing is being checked.',
);

/** The chart standard's zones of confidence, in what they mean on the water. */
export type SurveyZone = 'A1' | 'A2' | 'B' | 'C' | 'D' | 'U';

const SURVEY_ZONES: Record<SurveyZone, { text: string; rank: number }> = {
  A1: { text: tr('Modern survey, whole seabed covered'), rank: 0 },
  A2: { text: tr('Modern survey, whole seabed covered'), rank: 1 },
  B: {
    text: tr('Surveyed with gaps between the lines; an unfound shoal cannot be ruled out'),
    rank: 2,
  },
  C: { text: tr('Old survey, mostly before 1950; expect depths to differ'), rank: 3 },
  D: { text: tr('Sparse depths of unknown origin; expect large differences'), rank: 4 },
  U: { text: tr('Survey quality not assessed'), rank: 5 },
};

export function isSurveyZone(value: unknown): value is SurveyZone {
  return typeof value === 'string' && value in SURVEY_ZONES;
}

export function surveyZoneText(zone: SurveyZone): string {
  return tr('{text} (zone {zone})', { text: SURVEY_ZONES[zone].text, zone });
}

/** The less trustworthy of two zones; null means none was found. */
export function worseSurveyZone(a: SurveyZone | null, b: SurveyZone | null): SurveyZone | null {
  if (a === null || b === null) return a ?? b;
  return SURVEY_ZONES[a].rank >= SURVEY_ZONES[b].rank ? a : b;
}

/** Zones old or sparse enough to mark on the map. */
export function isPoorSurvey(zone: SurveyZone | null): boolean {
  return zone !== null && SURVEY_ZONES[zone].rank >= SURVEY_ZONES.C.rank;
}

/**
 * Orange against the chart's blue: the pair that stays apart in every common
 * kind of colour blindness. Too shallow is also hatched, so it survives a
 * washed-out screen and greyscale.
 */
export const DEPTH_COLORS = {
  shallow: '#d4450c',
  dry: '#8f2f08',
  caution: '#f59e0b',
  deep: '#3b82b8',
  unknown: '#6b6475',
} as const;

/** Colours while no draft is set: the chart's own sense, darker for shallower. */
const PLAIN_DEPTHS: readonly (readonly [fromM: number, color: string, opacity: number])[] = [
  [0, '#2f7fb5', 0.6],
  [2, '#4b97c8', 0.5],
  [5, '#74b3d8', 0.4],
  [10, '#9ccbe5', 0.32],
  [20, '#b9dbee', 0.24],
];

export interface DepthLegendEntry {
  key: string;
  label: string;
  color: string;
  /** Drawn as a hatch rather than a flat colour. */
  hatched?: boolean;
}

export function depthLegend(safeM: number | null): DepthLegendEntry[] {
  const unknown = {
    key: 'unknown',
    label: tr('Not surveyed or no data'),
    color: DEPTH_COLORS.unknown,
    hatched: true,
  };
  if (safeM === null) {
    return [
      ...PLAIN_DEPTHS.map(([from, color], index) => {
        const to = PLAIN_DEPTHS[index + 1]?.[0];
        return {
          key: `from-${from}`,
          label: to === undefined ? tr('{from} m and deeper', { from }) : `${from}–${to} m`,
          color,
        };
      }),
      unknown,
    ];
  }
  return [
    {
      key: 'shallow',
      label: tr('Can be under {chartDepthText}', { chartDepthText: chartDepthText(safeM) }),
      color: DEPTH_COLORS.shallow,
      hatched: true,
    },
    {
      key: 'caution',
      label: depthRangeText(safeM, safeM + CAUTION_BAND_M),
      color: DEPTH_COLORS.caution,
    },
    {
      key: 'deep',
      label: tr('{chartDepthText} and deeper', {
        chartDepthText: chartDepthText(safeM + CAUTION_BAND_M),
      }),
      color: DEPTH_COLORS.deep,
    },
    unknown,
  ];
}

/** MapLibre tile template for the server's archive; the date makes a rebuilt one a new address. */
export function depthTilesUrl(origin: string, meta: Pick<LayerMeta, 'vectorTiles'>): string {
  const date = meta.vectorTiles?.dataDate ?? '';
  return `${origin}/api/tiles/${DEPTH_ARCHIVE}/{z}/{x}/{y}.pbf?v=${encodeURIComponent(date)}`;
}

export interface DepthStyleOptions {
  opacity: number;
  /** Draft plus margin; null draws the depths without judging them. */
  safeM: number | null;
  /** Mark old and sparse surveys. */
  quality: boolean;
  /**
   * The nautical chart is drawn beneath. It prints the soundings, contours and
   * rocks itself, so only the shading and the unknown water go on top.
   */
  overChart: boolean;
  dark: boolean;
}

type Expression = [string, ...unknown[]];

/**
 * The layers, bottom first, typed loosely enough for both renderers' style
 * types. Ids are stable; a client adds and removes them as one set.
 */
export interface DepthStyleLayer {
  id: string;
  type: 'fill' | 'line' | 'symbol';
  'source-layer': string;
  minzoom?: number;
  filter: Expression;
  layout?: Record<string, unknown>;
  paint: Record<string, unknown>;
}

const kind = (...values: string[]): Expression => ['in', ['get', 'k'], ['literal', values]];
const all = (...parts: Expression[]): Expression => ['all', ...parts];
const MIN: Expression = ['number', ['get', 'min'], 0];
const DEPTH: Expression = ['number', ['get', 'd'], 0];
/** Shallower than the needed depth; an area without a stated minimum counts as 0 m. */
const under = (value: Expression, metres: number): Expression => ['<', value, metres];

/** "1.8", "12": cut, never rounded up, so a label cannot read deeper than the chart. */
const DEPTH_LABEL: Expression = [
  'case',
  ['has', 'd'],
  [
    'to-string',
    ['case', ['<', DEPTH, 10], ['/', ['floor', ['*', DEPTH, 10]], 10], ['floor', DEPTH]],
  ],
  '',
];

export function depthLayers(options: DepthStyleOptions): DepthStyleLayer[] {
  const { opacity, safeM, quality, overChart, dark } = options;
  const ink = dark ? '#cfe3f0' : '#21445c';
  const halo = dark ? '#101b22' : '#f4fafd';
  const warn = dark ? '#ffb07a' : '#8f2f08';
  const depthArea = kind('depth');
  const unknownPattern = dark ? ATLAS_IMAGES.depthUnknownDark : ATLAS_IMAGES.depthUnknownLight;
  const layers: DepthStyleLayer[] = [];

  if (safeM === null) {
    const stops = PLAIN_DEPTHS.slice(1);
    layers.push({
      id: 'atlas-depth-areas',
      type: 'fill',
      'source-layer': 'area',
      filter: depthArea,
      paint: {
        'fill-antialias': false,
        'fill-color': [
          'step',
          MIN,
          PLAIN_DEPTHS[0]![1],
          ...stops.flatMap(([from, color]) => [from, color]),
        ],
        'fill-opacity': [
          'step',
          MIN,
          PLAIN_DEPTHS[0]![2] * opacity,
          ...stops.flatMap(([from, , alpha]) => [from, alpha * opacity]),
        ],
      },
    });
  } else {
    layers.push(
      {
        id: 'atlas-depth-deep',
        type: 'fill',
        'source-layer': 'area',
        filter: all(depthArea, ['>=', MIN, safeM + CAUTION_BAND_M]),
        paint: {
          'fill-antialias': false,
          'fill-color': DEPTH_COLORS.deep,
          'fill-opacity': (overChart ? 0.05 : 0.14) * opacity,
        },
      },
      {
        id: 'atlas-depth-caution',
        type: 'fill',
        'source-layer': 'area',
        filter: all(depthArea, ['>=', MIN, safeM], under(MIN, safeM + CAUTION_BAND_M)),
        paint: {
          'fill-antialias': false,
          'fill-color': DEPTH_COLORS.caution,
          // The chart's numbers have to show through; the plain map has none.
          'fill-opacity': (overChart ? 0.4 : dark ? 0.42 : 0.6) * opacity,
        },
      },
      {
        id: 'atlas-depth-shallow',
        type: 'fill',
        'source-layer': 'area',
        filter: all(depthArea, under(MIN, safeM)),
        paint: {
          'fill-antialias': false,
          'fill-color': DEPTH_COLORS.shallow,
          'fill-opacity': (overChart || dark ? 0.55 : 0.68) * opacity,
        },
      },
      {
        id: 'atlas-depth-shallow-hatch',
        type: 'fill',
        'source-layer': 'area',
        filter: all(depthArea, under(MIN, safeM)),
        paint: {
          'fill-antialias': false,
          'fill-pattern': ATLAS_IMAGES.depthShallow,
          'fill-opacity': 0.55 * opacity,
        },
      },
      {
        id: 'atlas-depth-shallow-edge',
        type: 'line',
        'source-layer': 'area',
        minzoom: 10,
        filter: all(depthArea, under(MIN, safeM)),
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': dark ? '#ff9a5c' : DEPTH_COLORS.dry,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 14, 1.6],
          'line-opacity': 0.9 * opacity,
        },
      },
    );
  }

  layers.push(
    {
      id: 'atlas-depth-dry',
      type: 'fill',
      'source-layer': 'area',
      filter: kind('dry'),
      paint: {
        'fill-antialias': false,
        'fill-color': safeM === null ? '#7d8f5a' : DEPTH_COLORS.dry,
        'fill-opacity': (safeM === null ? 0.55 : 0.65) * opacity,
      },
    },
    {
      id: 'atlas-depth-danger',
      type: 'line',
      'source-layer': 'area',
      minzoom: 11,
      filter: kind('danger'),
      paint: {
        'line-color': warn,
        'line-width': 1.6,
        'line-dasharray': [2, 1.5],
        'line-opacity': opacity,
      },
    },
    {
      id: 'atlas-depth-unknown',
      type: 'fill',
      'source-layer': 'area',
      filter: kind('unsurveyed', 'nodata'),
      paint: {
        'fill-antialias': false,
        'fill-pattern': unknownPattern,
        'fill-opacity': Math.max(0.6, opacity),
      },
    },
  );
  if (quality) {
    layers.push({
      id: 'atlas-depth-quality',
      type: 'fill',
      'source-layer': 'quality',
      minzoom: 9,
      filter: ['in', ['get', 'zoc'], ['literal', ['C', 'D', 'U']]],
      paint: {
        'fill-antialias': false,
        'fill-pattern': dark ? ATLAS_IMAGES.depthPoorDark : ATLAS_IMAGES.depthPoorLight,
        'fill-opacity': 0.85 * opacity,
      },
    });
  }
  if (overChart) return layers;

  // A number the boat cannot float over stands out; the rest stay quiet.
  const tooShallow: Expression = safeM === null ? ['literal', false] : under(DEPTH, safeM);
  const text = {
    'text-font': ['Noto Sans Regular'],
    'text-size': ['interpolate', ['linear'], ['zoom'], 12, 9.5, 16, 12.5],
    'text-field': DEPTH_LABEL,
    'text-padding': 3,
    // Where labels compete for room the shallowest wins.
    'symbol-sort-key': DEPTH,
  };
  layers.push(
    {
      id: 'atlas-depth-contours',
      type: 'line',
      'source-layer': 'contour',
      minzoom: 12,
      filter: ['has', 'd'],
      paint: {
        'line-color': ink,
        'line-width': 0.7,
        'line-opacity': 0.45 * opacity,
      },
    },
    {
      id: 'atlas-depth-contour-labels',
      type: 'symbol',
      'source-layer': 'contour',
      minzoom: 13,
      filter: ['has', 'd'],
      layout: {
        'symbol-placement': 'line',
        'symbol-spacing': 340,
        'text-font': ['Noto Sans Regular'],
        'text-size': 9.5,
        'text-field': ['to-string', DEPTH],
      },
      paint: {
        'text-color': ink,
        'text-halo-color': halo,
        'text-halo-width': 1.2,
        'text-opacity': 0.75 * opacity,
      },
    },
    {
      id: 'atlas-depth-soundings',
      type: 'symbol',
      'source-layer': 'point',
      minzoom: 13,
      filter: kind('sounding', 'shoal'),
      layout: text,
      paint: {
        'text-color': ['case', tooShallow, warn, ink],
        'text-halo-color': halo,
        'text-halo-width': 1.2,
        'text-opacity': opacity,
      },
    },
    {
      id: 'atlas-depth-hazards',
      type: 'symbol',
      'source-layer': 'point',
      minzoom: 11,
      filter: kind('rock', 'wreck', 'foul', 'obstruction'),
      layout: {
        'icon-image': [
          'match',
          ['get', 'k'],
          'rock',
          ATLAS_IMAGES.depthRock,
          'wreck',
          ATLAS_IMAGES.depthWreck,
          ATLAS_IMAGES.depthFoul,
        ],
        'icon-size': ['interpolate', ['linear'], ['zoom'], 11, 0.55, 14, 1],
        'icon-allow-overlap': true,
        'text-font': text['text-font'],
        'text-size': 10,
        'text-field': DEPTH_LABEL,
        'text-offset': [0, 1],
        'text-anchor': 'top',
        'text-optional': true,
      },
      paint: {
        'icon-opacity': opacity,
        'text-color': warn,
        'text-halo-color': halo,
        'text-halo-width': 1.2,
        'text-opacity': opacity,
      },
    },
  );
  return layers;
}

/** Every id `depthLayers` can produce, for a client that takes them down again. */
export const DEPTH_LAYER_IDS: readonly string[] = [
  ...new Set(
    [null, 2].flatMap((safeM) =>
      depthLayers({ opacity: 1, safeM, quality: true, overChart: false, dark: false }).map(
        (layer) => layer.id,
      ),
    ),
  ),
];
