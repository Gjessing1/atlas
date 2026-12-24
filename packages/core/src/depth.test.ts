import { describe, expect, it } from 'vitest';

import {
  BOAT_DEPTH_MARGIN_SETTING,
  BOAT_DRAFT_SETTING,
  DEPTH_LAYER_IDS,
  DEPTH_LAYER_PREFIX,
  DEPTH_MARGIN_RANGE_M,
  depthClass,
  depthDatesLabel,
  depthLayers,
  depthLegend,
  depthTilesUrl,
  DRAFT_RANGE_M,
  isPoorSurvey,
  parseDepthDates,
  parseMetres,
  safeDepthM,
  surveyZoneText,
  worseSurveyZone,
  type DepthStyleOptions,
} from './depth.js';
import { chartDepthText, depthRangeText } from './depthText.js';
import { atlasMapImage } from './map-images.js';

const STYLE: DepthStyleOptions = {
  opacity: 1,
  safeM: 2,
  quality: true,
  overChart: false,
  dark: false,
};

type Tags = Record<string, string | number>;

/** The part of MapLibre's expression language the filters use. */
function run(expression: unknown, tags: Tags): unknown {
  if (!Array.isArray(expression)) return expression;
  const [op, ...args] = expression as [string, ...unknown[]];
  const value = (index: number) => run(args[index], tags);
  switch (op) {
    case 'literal':
      return args[0];
    case 'get':
      return tags[args[0] as string] ?? null;
    case 'has':
      return (args[0] as string) in tags;
    case 'number':
      return args.map((_, i) => value(i)).find((v) => typeof v === 'number');
    case 'in':
      return (value(1) as unknown[]).includes(value(0));
    case 'all':
      return args.every((_, i) => value(i));
    case '<':
      return (value(0) as number) < (value(1) as number);
    case '>=':
      return (value(0) as number) >= (value(1) as number);
    default:
      throw new Error(`the test does not know "${op}"`);
  }
}

const drawn = (options: Partial<DepthStyleOptions>, sourceLayer: string, tags: Tags) =>
  depthLayers({ ...STYLE, ...options })
    .filter((layer) => layer['source-layer'] === sourceLayer && run(layer.filter, tags) === true)
    .map((layer) => layer.id.replace('atlas-depth-', ''));

describe('shading from the draft', () => {
  it('gives every depth area the colour of its class, by the shallowest it can be', () => {
    const fills = { shallow: 'shallow', caution: 'caution', deep: 'deep' } as const;
    for (const safeM of [0.6, 1.7, 2, 3.5, 12]) {
      for (const min of [0, 0.5, 1.7, 2, 3, 5, 6.7, 7, 10, 17, 20, 100]) {
        const shown = drawn({ safeM }, 'area', { k: 'depth', min, max: 500 });
        const flat = shown.filter((id) => id in fills);
        expect(flat, `${min} m with ${safeM} m needed`).toEqual([depthClass(min, safeM)]);
      }
    }
  });

  it('draws an area without a stated minimum as shallow, never as deep', () => {
    expect(drawn({}, 'area', { k: 'depth', max: 50 })).toContain('shallow');
  });

  it('marks water without a known depth in every style, however faint the layer is set', () => {
    for (const safeM of [null, 2]) {
      for (const overChart of [false, true]) {
        for (const k of ['unsurveyed', 'nodata']) {
          expect(drawn({ safeM, overChart }, 'area', { k })).toEqual(['unknown']);
        }
      }
    }
    const unknown = depthLayers({ ...STYLE, opacity: 0.1 }).find(
      ({ id }) => id === 'atlas-depth-unknown',
    );
    expect(unknown?.paint['fill-opacity']).toBeGreaterThanOrEqual(0.6);
  });

  it('judges nothing until the draft is known', () => {
    const ids = depthLayers({ ...STYLE, safeM: null }).map(({ id }) => id);
    expect(ids).toContain('atlas-depth-areas');
    expect(ids.some((id) => /shallow|caution|deep$/.test(id))).toBe(false);
    expect(depthLegend(null).map(({ key }) => key)).not.toContain('shallow');
    expect(safeDepthM(null, 1)).toBeNull();
  });

  it('leaves soundings and rocks to the chart when that is drawn beneath', () => {
    const over = depthLayers({ ...STYLE, overChart: true });
    expect(over.some((layer) => layer['source-layer'] === 'point')).toBe(false);
    expect(over.some((layer) => layer.id === 'atlas-depth-shallow')).toBe(true);
  });

  it('marks old and sparse surveys only while asked to', () => {
    for (const zoc of ['A1', 'A2', 'B']) expect(drawn({}, 'quality', { zoc })).toEqual([]);
    for (const zoc of ['C', 'D', 'U']) expect(drawn({}, 'quality', { zoc })).toEqual(['quality']);
    expect(drawn({ quality: false }, 'quality', { zoc: 'D' })).toEqual([]);
  });

  it('names every layer it can add, once, and only images that exist', () => {
    for (const safeM of [null, 2]) {
      for (const dark of [false, true]) {
        const layers = depthLayers({ ...STYLE, safeM, dark });
        for (const { id, paint } of layers) {
          expect(DEPTH_LAYER_IDS).toContain(id);
          expect(id.startsWith(DEPTH_LAYER_PREFIX)).toBe(true);
          const pattern = paint['fill-pattern'];
          if (pattern) expect(atlasMapImage(pattern as string)).toBeTruthy();
        }
        expect(new Set(layers.map(({ id }) => id)).size).toBe(layers.length);
      }
    }
  });
});

describe('the legend', () => {
  it('names the depth the boat needs and always the unknown water', () => {
    expect(depthLegend(2.6).map(({ label }) => label)).toEqual([
      'Can be under 2.6 m',
      '2.6–7.6 m',
      '7.6 m and deeper',
      'Not surveyed or no data',
    ]);
    expect(depthLegend(null).at(-1)?.key).toBe('unknown');
  });
});

describe('the draft and margin', () => {
  it('has no draft until the user gives one, and refuses nonsense', () => {
    expect(BOAT_DRAFT_SETTING.defaultValue).toBeNull();
    expect(BOAT_DRAFT_SETTING.decode('0.9')).toBe(0.9);
    for (const raw of ['', '0', '-1', '40', 'deep']) {
      expect(BOAT_DRAFT_SETTING.decode(raw)).toBeUndefined();
    }
    expect(BOAT_DRAFT_SETTING.encode(null)).toBe('');
    expect(BOAT_DEPTH_MARGIN_SETTING.decode('0')).toBe(0);
  });

  it('reads metres the way people type them', () => {
    expect(parseMetres('1,6', DRAFT_RANGE_M)).toBe(1.6);
    expect(parseMetres(' .8 m ', DRAFT_RANGE_M)).toBe(0.8);
    expect(parseMetres('0', DEPTH_MARGIN_RANGE_M)).toBe(0);
    for (const text of ['', '1.6 ft', '1.6.2', '0', '99']) {
      expect(parseMetres(text, DRAFT_RANGE_M)).toBeNull();
    }
  });

  it('adds up without floating dust', () => {
    expect(safeDepthM(0.7, 0.1)).toBe(0.8);
  });
});

describe('words', () => {
  it('never rounds a depth deeper', () => {
    expect(chartDepthText(2.99)).toBe('2.9 m');
    expect(chartDepthText(12.9)).toBe('12 m');
    expect(chartDepthText(-1.11)).toBe('Dries 1.2 m');
    expect(chartDepthText(0)).toBe('0 m');
    expect(depthRangeText(0.5, 5)).toBe('0.5–5 m');
    expect(depthRangeText(20, null)).toBe('20 m');
  });

  it('ranks survey zones by how little they promise', () => {
    expect(worseSurveyZone('B', 'D')).toBe('D');
    expect(worseSurveyZone('U', 'A1')).toBe('U');
    expect(worseSurveyZone(null, 'A1')).toBe('A1');
    expect([null, 'A1', 'A2', 'B', 'C', 'D', 'U'].filter((z) => isPoorSurvey(z as 'C'))).toEqual([
      'C',
      'D',
      'U',
    ]);
    expect(surveyZoneText('B')).toContain('(zone B)');
  });

  it('says how old both files are', () => {
    expect(parseDepthDates({ dataDate: '2026-12-21', wreckDate: '2026-05-15' })).toEqual({
      dataDate: '2026-12-21',
      wreckDate: '2026-05-15',
    });
    expect(parseDepthDates({ dataDate: 'last week' })).toBeNull();
    expect(parseDepthDates(null)).toBeNull();
    expect(depthDatesLabel({ dataDate: '2026-12-21', wreckDate: '2026-05-15' })).toBe(
      'Depths from 21 Dec 2026, wrecks from 15 May 2026',
    );
  });

  it('gives a rebuilt archive a new tile address', () => {
    const at = (dataDate: string) =>
      depthTilesUrl('', {
        vectorTiles: { archive: 'depth', minzoom: 8, maxzoom: 13, dataDate },
      });
    expect(at('2026-12-21')).toBe('/api/tiles/depth/{z}/{x}/{y}.pbf?v=2026-12-21');
    expect(at('2026-12-28')).not.toBe(at('2026-12-21'));
  });
});
