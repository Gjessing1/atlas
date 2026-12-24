import { languageTag, tr } from './i18n/index.js';
import { SHALLOW_WATER_ID } from './depth.js';
import type { BBox } from './geo.js';
import { DAYLIGHT_ID, type LayerMeta, type OverlayIdentifyGroup } from './layers.js';
import type { OverlayStateMap } from './layers.js';
import { packImageryFile, type RegionPackManifest } from './packs.js';

/**
 * The three switches on the nautical chart, and what each one owns.
 *
 * They answer "whose is this?" for everything on the chart: Kartverket's own
 * picture, data other people publish, and what Atlas makes of it. They apply
 * only while the chart is on, and hide a layer without switching it off, so the
 * same set comes back.
 *
 * What the user put on the map themselves (position, routes, saved places, the
 * selected point) belongs to none of them, and a sounding alarm must never
 * depend on them: it has a switch of its own (ARCHITECTURE.md → Web map).
 */
export const NAUTICAL_CHART_ID = 'nautical-chart';

export type ChartPart = 'official' | 'layers' | 'explanations';

export type ChartParts = Readonly<Record<ChartPart, boolean>>;

export const CHART_PARTS: readonly {
  readonly key: ChartPart;
  readonly label: string;
  /** For the pill on the map, where three of them share a phone's width. */
  readonly short: string;
  readonly caption: string;
}[] = [
  {
    key: 'official',
    label: tr('Kartverket official'),
    short: tr('Official'),
    caption: tr('The chart exactly as Kartverket prints it.'),
  },
  {
    key: 'layers',
    label: tr('Layers'),
    short: tr('Layers'),
    caption: tr('Your other layers and the tide times, as their sources publish them.'),
  },
  {
    key: 'explanations',
    label: tr('Atlas explanations'),
    short: 'Atlas',
    caption: tr(
      'What Atlas works out or writes itself: notes, interpretations, modelled surfaces.',
    ),
  },
];

export const ALL_CHART_PARTS: ChartParts = { official: true, layers: true, explanations: true };

/** The heading over what Atlas wrote itself on a tap card. */
export const ATLAS_EXPLANATIONS_TITLE = tr('Atlas explanations');

/** Which switch a layer belongs to. */
export function chartPartOf(meta: Pick<LayerMeta, 'id' | 'derived'>): ChartPart {
  if (meta.id === NAUTICAL_CHART_ID) return 'official';
  // The depths are Kartverket's, but which of them are too shallow is Atlas's reading.
  return meta.derived !== undefined || meta.id === DAYLIGHT_ID || meta.id === SHALLOW_WATER_ID
    ? 'explanations'
    : 'layers';
}

/**
 * The stored switches. They sit with the chart's other choices under its plain
 * id, like a layer's variant: how you read the chart does not change with the
 * profile. Anything but a stored "off" is on.
 */
export function chartParts(state: OverlayStateMap): ChartParts {
  const stored = state[NAUTICAL_CHART_ID]?.options;
  return {
    official: stored?.['official'] !== 'off',
    layers: stored?.['layers'] !== 'off',
    explanations: stored?.['explanations'] !== 'off',
  };
}

export function withChartPart(
  state: OverlayStateMap,
  part: ChartPart,
  on: boolean,
): OverlayStateMap {
  if (chartParts(state)[part] === on) return state;
  const entry = state[NAUTICAL_CHART_ID];
  return {
    ...state,
    [NAUTICAL_CHART_ID]: { ...entry, options: { ...entry?.options, [part]: on ? 'on' : 'off' } },
  };
}

/** Text of an attribution that may carry links. */
const plainText = (html: string) => html.replace(/<[^>]*>/g, '').trim();

/**
 * A tap on the chart, answered along the same split as the map.
 *
 * What a source publishes keeps its layer's heading and names the source. Rows
 * Atlas wrote itself (`atlasRows`, sent by the server) and the notes on what
 * each answering layer holds are gathered under one heading of their own.
 */
export function chartIdentifyGroups(
  groups: readonly OverlayIdentifyGroup[],
  parts: ChartParts,
  metas: readonly LayerMeta[],
): OverlayIdentifyGroup[] {
  const published: OverlayIdentifyGroup[] = [];
  const written: Record<string, string> = {};
  const notes: Record<string, string> = {};
  for (const group of groups) {
    const meta = metas.find((candidate) => candidate.id === group.layerId);
    if (parts.layers) {
      const properties = Object.fromEntries(
        Object.entries(group.properties).filter(([key]) => !group.atlasRows?.includes(key)),
      );
      published.push({
        ...group,
        properties,
        ...(meta ? { source: plainText(meta.attribution) } : {}),
      });
    }
    for (const key of group.atlasRows ?? []) {
      const value = group.properties[key];
      if (value !== undefined) written[key] = value;
    }
    if (meta?.coverageNote) notes[meta.title] = meta.coverageNote;
  }
  const explained = { ...written, ...notes };
  if (!parts.explanations || Object.keys(explained).length === 0) return published;
  return [
    ...published,
    {
      title: ATLAS_EXPLANATIONS_TITLE,
      properties: explained,
      source: 'Atlas',
      explains: true,
    },
  ];
}

/** Kartverket redraws the chart every fortnight, so an older copy may lack a correction. */
export const CHART_MAX_AGE_DAYS = 14;

export function chartAgeDays(builtAt: number, now: number): number {
  return Math.max(0, Math.floor((now - builtAt) / 86_400_000));
}

export function chartIsOld(builtAt: number, now: number): boolean {
  return now - builtAt > CHART_MAX_AGE_DAYS * 86_400_000;
}

/** "Fetched 9 Dec 2026", and how old it is once that matters. */
export function chartFetchedLabel(builtAt: number, now: number): string {
  const date = new Intl.DateTimeFormat(languageTag(), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(builtAt);
  return chartIsOld(builtAt, now)
    ? tr('Fetched {date} · older than {chartMaxAgeDays} days', {
        date,
        chartMaxAgeDays: CHART_MAX_AGE_DAYS,
      })
    : tr('Fetched {date}', { date });
}

/** Whether a pack is a kept piece of the nautical chart. */
export function isChartPack(manifest: RegionPackManifest): boolean {
  return packImageryFile(manifest, NAUTICAL_CHART_ID) !== undefined;
}

/** The zoom an offline chart starts at: below it the whole coast is a handful of tiles. */
export const CHART_PACK_MINZOOM = 6;
/** Most tiles one kept area may hold: about 40 × 40 km, ten minutes and 250 MB at the most. */
export const CHART_PACK_MAX_TILES = 6_000;

const tileX = (lng: number, z: number) =>
  Math.min(2 ** z - 1, Math.max(0, Math.floor(((lng + 180) / 360) * 2 ** z)));
const tileY = (lat: number, z: number) => {
  const r = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * 2 ** z;
  return Math.min(2 ** z - 1, Math.max(0, Math.floor(y)));
};

export interface ChartTileRange {
  z: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** Every tile of the chart over an area, zoom by zoom. */
export function chartTileRanges(bbox: BBox, maxzoom: number): ChartTileRange[] {
  const ranges: ChartTileRange[] = [];
  for (let z = CHART_PACK_MINZOOM; z <= maxzoom; z++) {
    ranges.push({
      z,
      minX: tileX(bbox.sw.lng, z),
      maxX: tileX(bbox.ne.lng, z),
      minY: tileY(bbox.ne.lat, z),
      maxY: tileY(bbox.sw.lat, z),
    });
  }
  return ranges;
}

export function chartTileCount(bbox: BBox, maxzoom: number): number {
  return chartTileRanges(bbox, maxzoom).reduce(
    (sum, r) => sum + (r.maxX - r.minX + 1) * (r.maxY - r.minY + 1),
    0,
  );
}
