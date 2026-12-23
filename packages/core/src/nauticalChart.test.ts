import { describe, expect, it } from 'vitest';
import {
  identifyCardGroups,
  type LayerMeta,
  type OverlayIdentifyGroup,
  type OverlayStateMap,
} from './layers.js';
import {
  ALL_CHART_PARTS,
  ATLAS_EXPLANATIONS_TITLE,
  chartFetchedLabel,
  chartIdentifyGroups,
  chartIsOld,
  chartPartOf,
  chartParts,
  chartTileCount,
  chartTileRanges,
  withChartPart,
} from './nauticalChart.js';

const layer = (id: string, extra: Partial<LayerMeta> = {}): LayerMeta => ({
  id,
  rev: 1,
  title: id,
  description: '',
  group: 'Water & depth',
  attribution: '© Kartverket',
  maxzoom: 18,
  defaultOpacity: 1,
  identify: true,
  ...extra,
});

describe('the chart switches', () => {
  it('sorts every layer under one of them', () => {
    expect(chartPartOf(layer('nautical-chart'))).toBe('official');
    expect(chartPartOf(layer('sea-speed-limits'))).toBe('layers');
    expect(chartPartOf(layer('daylight'))).toBe('explanations');
    expect(
      chartPartOf(layer('shore-fishing', { derived: { vocabulary: 'fishing', legend: [] } })),
    ).toBe('explanations');
  });

  it('are on until switched off, each on its own', () => {
    expect(chartParts({})).toEqual(ALL_CHART_PARTS);
    const state = withChartPart({ 'nautical-chart': { opacity: 0.5 } }, 'layers', false);
    expect(chartParts(state)).toEqual({ official: true, layers: false, explanations: true });
    expect(state['nautical-chart']?.opacity).toBe(0.5);
    expect(chartParts(withChartPart(state, 'layers', true))).toEqual(ALL_CHART_PARTS);
  });

  it('writes nothing when nothing changes', () => {
    const state: OverlayStateMap = {};
    expect(withChartPart(state, 'official', true)).toBe(state);
  });
});

describe('a tap on the chart', () => {
  const metas = [
    layer('nautical-chart', { title: 'Nautical chart', coverageNote: 'Predictions only.' }),
    layer('sea-speed-limits', {
      title: 'Boat speed limits',
      attribution: '<a href="https://kystverket.no">© Kystverket</a>',
    }),
  ];
  const tide: OverlayIdentifyGroup = {
    title: 'Nautical chart',
    layerId: 'nautical-chart',
    properties: { Tide: 'Rising until 22:21', 'Next high water': 'Wed 22:21 · 162 cm' },
    atlasRows: ['Tide'],
  };
  const speed: OverlayIdentifyGroup = {
    title: 'Boat speed limits',
    layerId: 'sea-speed-limits',
    properties: { Limit: '5 knots' },
  };

  it('keeps what a source publishes apart from what Atlas wrote', () => {
    const groups = chartIdentifyGroups([tide, speed], ALL_CHART_PARTS, metas);
    expect(groups.map((g) => [g.title, g.source, g.properties])).toEqual([
      ['Nautical chart', '© Kartverket', { 'Next high water': 'Wed 22:21 · 162 cm' }],
      ['Boat speed limits', '© Kystverket', { Limit: '5 knots' }],
      [
        ATLAS_EXPLANATIONS_TITLE,
        'Atlas',
        { Tide: 'Rising until 22:21', 'Nautical chart': 'Predictions only.' },
      ],
    ]);
  });

  it('drops the half whose switch is off, and says nothing with both off', () => {
    const only = (parts: object) =>
      chartIdentifyGroups([tide, speed], { ...ALL_CHART_PARTS, ...parts }, metas).map(
        (g) => g.title,
      );
    expect(only({ explanations: false })).toEqual(['Nautical chart', 'Boat speed limits']);
    expect(only({ layers: false })).toEqual([ATLAS_EXPLANATIONS_TITLE]);
    expect(only({ layers: false, explanations: false })).toEqual([]);
  });

  it('gives the explanations room on the card beside three full answers', () => {
    const third = { ...speed, title: 'Anchorages' };
    const fourth = { ...speed, title: 'Wrecks' };
    const shown = identifyCardGroups(
      chartIdentifyGroups([tide, speed, third, fourth], ALL_CHART_PARTS, metas),
    );
    expect(shown.map((g) => g.title)).toEqual([
      'Nautical chart',
      'Boat speed limits',
      'Anchorages',
      ATLAS_EXPLANATIONS_TITLE,
    ]);
  });
});

describe('a kept chart', () => {
  const fetched = Date.UTC(2026, 11, 1, 12);
  const day = 86_400_000;

  it('is old after a fortnight and says when it was fetched', () => {
    expect(chartIsOld(fetched, fetched + 14 * day)).toBe(false);
    expect(chartIsOld(fetched, fetched + 14 * day + 1)).toBe(true);
    expect(chartFetchedLabel(fetched, fetched + day)).toBe('Fetched 1 Dec 2026');
    expect(chartFetchedLabel(fetched, fetched + 20 * day)).toBe(
      'Fetched 1 Dec 2026 · older than 14 days',
    );
  });

  it('counts the tiles of an area', () => {
    const hvaler = { sw: { lat: 59.0, lng: 10.9 }, ne: { lat: 59.1, lng: 11.1 } };
    const deepest = chartTileRanges(hvaler, 15).at(-1)!;
    expect(deepest.z).toBe(15);
    expect(deepest.maxX - deepest.minX + 1).toBeGreaterThan(17);
    expect(deepest.maxY - deepest.minY + 1).toBeGreaterThan(16);
    expect(chartTileCount(hvaler, 15)).toBeGreaterThan(300);
    expect(chartTileCount(hvaler, 15)).toBeLessThan(600);
  });
});
