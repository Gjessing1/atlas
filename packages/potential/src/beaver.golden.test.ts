/**
 * Golden tests for the beaver dam model, on a synthetic stream run through the
 * real `beaverSurface()`: what must rank, what must never be scored, and when
 * the surface has to decline.
 */
import { describe, expect, it } from 'vitest';
import {
  BEAVER_MODES,
  BEAVER_SIGNALS,
  beaverSurface,
  createGrid,
  createMask,
  DAM_MAX_GRADIENT_PERCENT,
  describeBeaverSignal,
  magnitudeFromStrahler,
  maskOf,
  SR16_DECIDUOUS,
  SR16_SPRUCE,
} from './index.js';
import type { BeaverInputs, Grid } from './index.js';

const SIZE = 121;
const CELL_M = 10;
/** The stream runs straight down this column. */
const CX = 60;
const MODE = BEAVER_MODES[0]!;
const FARMLAND = 21;
const FOREST = 30;

function gridFrom(valueAt: (x: number, y: number) => number): Grid {
  const grid = createGrid(SIZE, SIZE, CELL_M);
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) grid.data[y * SIZE + x] = valueAt(x, y);
  }
  return grid;
}

const onChannel = (valueAt: (y: number) => number): Grid =>
  gridFrom((x, y) => (x === CX ? valueAt(y) : Number.NaN));

/** Birch along the lower half, spruce along the upper. */
const halfWooded = () => gridFrom((_, y) => (y > 60 ? SR16_DECIDUOUS : SR16_SPRUCE));

function inputs(over: Partial<BeaverInputs> = {}): BeaverInputs {
  return {
    channel: maskOf(SIZE, SIZE, CELL_M, (x) => x === CX),
    gradientPercent: onChannel(() => 2),
    magnitude: onChannel(() => magnitudeFromStrahler(3)),
    lakes: createMask(SIZE, SIZE, CELL_M),
    landCover: gridFrom(() => FOREST),
    treeSpecies: halfWooded(),
    ...over,
  };
}

const surfaceFor = (over: Partial<BeaverInputs> = {}) =>
  beaverSurface(inputs(over), { mode: MODE });
const at = (grid: Grid, x: number, y: number) => grid.data[y * SIZE + x]!;

describe('beaver dam habitat', () => {
  it('ranks a wooded reach above a spruce one on the same stream', () => {
    const { score } = surfaceFor();
    expect(at(score, CX, 100)).toBeGreaterThan(at(score, CX, 20) + 0.3);
  });

  it('is drawn along the water, not across the valley', () => {
    const { score } = surfaceFor();
    expect(at(score, CX + 3, 100)).toBeGreaterThan(0);
    expect(at(score, CX + 10, 100)).toBeNaN();
    // Read at the channel and carried out: the bank says what its reach says.
    expect(at(score, CX + 3, 100)).toBeCloseTo(at(score, CX, 100), 6);
  });

  it('stops hard above the steepest grade a dam holds on', () => {
    const { score, capable, notes } = surfaceFor({
      gradientPercent: onChannel((y) => (y > 90 ? DAM_MAX_GRADIENT_PERCENT + 1 : 2)),
    });
    expect(at(score, CX, 110)).toBeNaN();
    expect(capable.data[110 * SIZE + CX]).toBe(0);
    expect(at(score, CX, 80)).toBeGreaterThan(0);
    expect(notes.join(' ')).toContain('steeper than 23 %');
  });

  it('leaves a river too large to dam unscored, and says dens are not modelled', () => {
    const { score, notes } = surfaceFor({
      magnitude: onChannel((y) => magnitudeFromStrahler(y > 90 ? 6 : 3)),
    });
    expect(at(score, CX, 110)).toBeNaN();
    expect(at(score, CX, 80)).toBeGreaterThan(0);
    expect(notes.join(' ')).toMatch(/den in their banks/);
  });

  it('counts treeless ground against a lone copse instead of ignoring it', () => {
    // SR16 maps one strip of birch and nothing else; AR5 knows the rest is field.
    const strip = gridFrom((x, y) => (y > 60 && x === CX + 2 ? SR16_DECIDUOUS : Number.NaN));
    const wood = surfaceFor({
      treeSpecies: strip,
      landCover: gridFrom(() => FARMLAND),
    }).terms.find((term) => term.key === 'wood-near')!;
    expect(at(wood.grid, CX, 100)).toBeGreaterThan(0);
    expect(at(wood.grid, CX, 100)).toBeLessThan(0.3);
  });

  it('declines where no deciduous stand is mapped, without claiming there is none', () => {
    const { score, terms, notes } = surfaceFor({ treeSpecies: gridFrom(() => SR16_SPRUCE) });
    expect(score.data.every((v) => Number.isNaN(v))).toBe(true);
    expect(terms).toHaveLength(0);
    expect(notes[0]).toMatch(/fringe can still be there/);
  });

  it('does not rank a bank that no map describes', () => {
    const { score, notes } = surfaceFor({
      landCover: null,
      treeSpecies: gridFrom((_, y) => (y > 60 ? SR16_DECIDUOUS : Number.NaN)),
    });
    expect(at(score, CX, 20)).toBeNaN();
    expect(at(score, CX, 100)).toBeGreaterThan(0);
    expect(notes.join(' ')).toMatch(/no map describes/);
  });

  it('leaves lakes alone', () => {
    const { score } = surfaceFor({ lakes: maskOf(SIZE, SIZE, CELL_M, (_, y) => y > 90) });
    expect(at(score, CX, 110)).toBeNaN();
  });

  it('refuses without elevation, where the steep stop could not be applied', () => {
    const { terms, notes } = surfaceFor({ gradientPercent: null });
    expect(terms).toHaveLength(0);
    expect(notes[0]).toMatch(/No elevation/);
  });

  it('has a sentence for every signal at both ends of its range', () => {
    for (const { key } of BEAVER_SIGNALS) {
      expect(describeBeaverSignal(key, 0)).not.toBe(describeBeaverSignal(key, 1));
      expect(MODE.weights[key]).toBeGreaterThan(0);
    }
  });
});
