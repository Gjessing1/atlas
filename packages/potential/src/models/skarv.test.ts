import { describe, expect, it } from 'vitest';
import type { Grid } from '../raster.js';
import { SKARV_SPECIES, skarvSpecies } from '../species.js';
import { CHART_LAND, CHART_ROCK, CHART_SEA, SHORE_STRIP_M, type SeaChart } from './shore.js';
import { describeSkarvSignal, skarvSurface } from './skarv.js';

const SIZE = 200;
const CELL = 10;

/** A chart from a depth function: negative is land, NaN a charted rock. */
function chartOf(depthAt: (x: number, y: number) => number): SeaChart {
  const kind = new Uint8Array(SIZE * SIZE);
  const minM = new Float32Array(SIZE * SIZE).fill(NaN);
  const maxM = new Float32Array(SIZE * SIZE).fill(NaN);
  for (let i = 0; i < kind.length; i++) {
    const depth = depthAt(i % SIZE, Math.floor(i / SIZE));
    kind[i] = Number.isNaN(depth) ? CHART_ROCK : depth < 0 ? CHART_LAND : CHART_SEA;
    if (kind[i] === CHART_SEA) minM[i] = maxM[i] = depth;
  }
  return { kind, minM, maxM };
}

const run = (chart: SeaChart, id: string) =>
  skarvSurface({ width: SIZE, height: SIZE, cellSizeM: CELL, chart }, skarvSpecies(id)!);
const at = (grid: Grid, x: number, y: number) => grid.data[y * SIZE + x]!;
/** Mainland along the west, and one skerry far enough out to be its own place. */
const coast =
  (depth: (x: number, y: number) => number) =>
  (x: number, y: number): number =>
    x < 40 || Math.hypot(x - 130, y - 60) < 3 ? -1 : depth(x, y);

describe('skarv model', () => {
  it('ranks a skerry over a plain shore, and scores the water beside it', () => {
    const { score } = run(chartOf(coast(() => 8)), 'storskarv');
    expect(at(score, 135, 60)).toBeGreaterThan(at(score, 41, 150) + 0.2);
  });

  it('counts a charted rock as a resting place', () => {
    const { score } = run(
      chartOf((x, y) => (x === 120 && y === 120 ? NaN : coast(() => 8)(x, y))),
      'storskarv',
    );
    expect(at(score, 121, 120)).toBeGreaterThan(at(score, 41, 150) + 0.2);
  });

  it('scores only water close to land, and nothing on a chart without any', () => {
    const chart = chartOf(coast(() => 8));
    const { score } = run(chart, 'toppskarv');
    for (let i = 0; i < score.data.length; i++) {
      if (Number.isFinite(score.data[i]!)) expect(chart.kind[i]).toBe(CHART_SEA);
    }
    expect(at(score, 40 + SHORE_STRIP_M / CELL + 2, 150)).toBeNaN();
    const open = run(
      chartOf(() => 10),
      'storskarv',
    );
    expect(open.score.data.some(Number.isFinite)).toBe(false);
    expect(open.terms).toEqual([]);
  });

  it('sends the two species to different depths on the same coast', () => {
    const chart = chartOf(coast((_x, y) => (y < 100 ? 5 : 28)));
    const depth = (id: string) => run(chart, id).terms.find((t) => t.key === 'skarv-depth')!.grid;
    expect(at(depth('storskarv'), 41, 40)).toBeGreaterThan(at(depth('storskarv'), 41, 160) + 0.5);
    expect(at(depth('toppskarv'), 41, 160)).toBeGreaterThan(at(depth('toppskarv'), 41, 40) + 0.4);
  });

  it('has a sentence for every signal at both ends', () => {
    for (const species of SKARV_SPECIES) {
      for (const key of Object.keys(species.weights) as (keyof typeof species.weights)[]) {
        for (const value of [0, 0.5, 1]) {
          expect(describeSkarvSignal(key, value, species).length).toBeGreaterThan(10);
        }
      }
    }
  });
});
