import { describe, expect, it } from 'vitest';
import { createGrid, type Grid } from '../raster.js';
import { SEA_SIGNALS, SEA_SPECIES, seaSpecies, type SeaSpecies } from '../species.js';
import {
  CAST_LABELS,
  CHART_LAND,
  CHART_ROCK,
  CHART_SEA,
  describeSeaSignal,
  shoreSurface,
  type SeaChart,
} from './shore.js';

const SIZE = 200;
const CELL = 10;
const LEVELS = [0, 2, 5, 10, 20, 30, 50, 100, 200];

/** A chart from a depth function: negative is land, NaN a charted rock. */
function chartOf(depthAt: (x: number, y: number) => number): SeaChart {
  const kind = new Uint8Array(SIZE * SIZE);
  const minM = new Float32Array(SIZE * SIZE).fill(NaN);
  const maxM = new Float32Array(SIZE * SIZE).fill(NaN);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const i = y * SIZE + x;
      const depth = depthAt(x, y);
      kind[i] = Number.isNaN(depth) ? CHART_ROCK : depth < 0 ? CHART_LAND : CHART_SEA;
      if (kind[i] !== CHART_SEA) continue;
      const level = LEVELS.findLastIndex((l) => l <= depth);
      minM[i] = LEVELS[level]!;
      maxM[i] = LEVELS[level + 1] ?? 400;
    }
  }
  return { kind, minM, maxM };
}

const run = (chart: SeaChart, species: SeaSpecies, inflow: Grid | null = null) =>
  shoreSurface({ width: SIZE, height: SIZE, cellSizeM: CELL, chart, inflow }, species);

const best = (score: Grid) => {
  let at = -1;
  for (let i = 0; i < score.data.length; i++) {
    if (Number.isFinite(score.data[i]!) && (at < 0 || score.data[i]! > score.data[at]!)) at = i;
  }
  return { x: at % SIZE, y: Math.floor(at / SIZE), value: score.data[at]! };
};
const species = (id: string) => seaSpecies(id)!;

/** Straight shore along x = 60, sea to the east. */
const beach = (slope: number) => (x: number, _y: number) => (x < 60 ? -1 : (x - 59.5) * 10 * slope);

describe('shore fishing model', () => {
  it('finds no standout on a straight, even shore', () => {
    for (const row of SEA_SPECIES) {
      const { score } = run(chartOf(beach(0.06)), row);
      const inner = [...score.data].filter(
        (v, i) => Number.isFinite(v) && Math.abs(Math.floor(i / SIZE) - 100) < 70,
      );
      inner.sort((a, b) => a - b);
      const spread = inner[Math.floor(inner.length * 0.95)]! - inner[inner.length >> 1]!;
      expect(spread, row.id).toBeLessThan(0.08);
    }
  });

  it('scores castable water only, and never land', () => {
    const chart = chartOf(beach(0.1));
    const { score } = run(chart, species('sei'));
    for (let i = 0; i < score.data.length; i++) {
      if (!Number.isFinite(score.data[i]!)) continue;
      expect(chart.kind[i]).toBe(CHART_SEA);
      expect(i % SIZE).toBeLessThan(69);
    }
  });

  it('ranks the steep stretch of a shore first and says which way to cast', () => {
    const chart = chartOf((x, y) =>
      x < 60 ? -1 : (x - 59.5) * 10 * (Math.abs(y - 100) < 20 ? 0.6 : 0.05),
    );
    for (const id of ['lyr', 'sei', 'torsk']) {
      const { score, castBearing, castDepthM } = run(chart, species(id));
      const top = best(score);
      expect(Math.abs(top.y - 100), id).toBeLessThan(24);
      const i = top.y * SIZE + top.x;
      expect(CAST_LABELS[castBearing.data[i]!]).toMatch(/east/);
      expect(castDepthM.data[i]!).toBeGreaterThan(20);
    }
  });

  it('keeps sea trout off the drop-off that suits pollack', () => {
    const chart = chartOf((x, y) => (x < 60 ? -1 : (x - 59.5) * 10 * (y < 100 ? 0.7 : 0.06)));
    expect(best(run(chart, species('lyr')).score).y).toBeLessThan(110);
    expect(best(run(chart, species('sjoorret-sjo')).score).y).toBeGreaterThan(90);
  });

  it('reads a sound that opens at both ends as a narrows, and a dead-end bay as none', () => {
    const channel = (closed: boolean) =>
      chartOf((x, y) => {
        const half = Math.abs(y - 100) < 15 ? 5 : 45;
        if (closed && y > 112) return -1;
        return Math.abs(x - 100) < half ? 15 : -1;
      });
    const narrows = (chart: SeaChart) => {
      const term = run(chart, species('sei')).terms.find((t) => t.key === 'sea-narrows')!;
      return term.grid.data[100 * SIZE + 96]!;
    };
    expect(narrows(channel(false))).toBeGreaterThan(0.6);
    expect(narrows(channel(true))).toBeLessThan(0.1);
  });

  it('counts skerries as structure but not as somewhere to stand', () => {
    const chart = chartOf((x, y) => {
      if (Math.hypot(x - 130, y - 100) < 3) return -1;
      if (x === 66 && y === 60) return NaN;
      return beach(0.06)(x, y);
    });
    const { score, isletStrip, terms } = run(chart, species('torsk'));
    expect(score.data[100 * SIZE + 135]).toBeNaN();
    expect(isletStrip.data[100 * SIZE + 135]).toBe(1);
    const skerry = terms.find((t) => t.key === 'sea-skerry')!.grid.data;
    expect(skerry[60 * SIZE + 61]!).toBeGreaterThan(skerry[150 * SIZE + 61]! + 0.3);
  });

  it('follows fresh water for sea trout, and drops the signal when it is unknown', () => {
    const inflow = createGrid(SIZE, SIZE, CELL, 0);
    for (let y = 40; y < 60; y++) for (let x = 0; x < SIZE; x++) inflow.data[y * SIZE + x] = 1;
    const chart = chartOf(beach(0.05));
    const row = species('sjoorret-sjo');
    expect(Math.abs(best(run(chart, row, inflow).score).y - 50)).toBeLessThan(11);
    expect(run(chart, row).terms.map((t) => t.key)).not.toContain('sea-inflow');
  });

  it('has nothing to say about open sea', () => {
    const { score, terms } = run(
      chartOf(() => 40),
      species('sei'),
    );
    expect(score.data.some(Number.isFinite)).toBe(false);
    expect(terms).toEqual([]);
  });

  it('describes every signal at both ends for every target', () => {
    for (const row of SEA_SPECIES) {
      for (const { key } of SEA_SIGNALS) {
        for (const value of [0, 0.5, 1]) {
          expect(describeSeaSignal(key, value, row).length).toBeGreaterThan(10);
        }
      }
    }
    expect(describeSeaSignal('sea-narrows', 1, species('sei'))).toMatch(/not from a measured/);
  });
});
