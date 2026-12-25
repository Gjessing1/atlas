import { describe, expect, it } from 'vitest';
import type { ConditionFactor } from '@atlas/conditions';
import {
  contributingFactors,
  createMask,
  fishSpecies,
  gridOf,
  heatColor,
  lakeContrast,
  lakeFacts,
  lakeHeat,
  lakeReferences,
  lakeSurface,
  maskOf,
  mergeReferences,
  packReference,
  refineHeat,
  smoothWithinLakes,
  unpackReference,
  waterProximity,
  type Grid,
  type Mask,
} from './index.js';

const SIZE = 80;
const CELL_M = 10;

/** Two lakes side by side with dry land between them: left is lake 1, right is lake 2. */
const owner = Int32Array.from({ length: SIZE * SIZE }, (_, i) => {
  const x = i % SIZE;
  return x < 38 ? 1 : x > 41 ? 2 : 0;
});
const twoLakes = (left: (x: number, y: number) => number, right: typeof left): Grid =>
  gridOf(SIZE, SIZE, CELL_M, (x, y) => (x < 38 ? left(x, y) : x > 41 ? right(x, y) : Number.NaN));

const heatOf = (score: Grid, quality = [0.6, 0.6]) => {
  const references = lakeReferences(score, owner, 2);
  return lakeHeat(
    score,
    owner,
    references.map((reference, i) => ({ reference, quality: quality[i]! })),
  );
};
const best = (heat: Grid, lake: number): number =>
  heat.data.reduce((max, v, i) => (owner[i] === lake && v > max ? v : max), 0);

describe('each lake is ranked against itself', () => {
  const slope = (y: number) => (y / SIZE) * 0.2;

  it('finds the best water in a low-scoring lake beside a high-scoring one', () => {
    const { heat } = heatOf(
      twoLakes(
        (_, y) => 0.1 + slope(y),
        (_, y) => 0.7 + slope(y),
      ),
    );
    expect(best(heat, 1)).toBeGreaterThan(0.95);
    expect(best(heat, 2)).toBeCloseTo(best(heat, 1), 2);
  });

  it('is unchanged by what the neighbouring lake scores', () => {
    const alone = heatOf(
      twoLakes(
        (_, y) => 0.1 + slope(y),
        () => 0.2,
      ),
    ).heat;
    const beside = heatOf(
      twoLakes(
        (_, y) => 0.1 + slope(y),
        (_, y) => 0.8 + slope(y),
      ),
    ).heat;
    for (let i = 0; i < owner.length; i++) {
      if (owner[i] === 1) expect(beside.data[i]).toBe(alone.data[i]);
    }
  });

  it('does not draw the best water in a poor lake like the best in a good one', () => {
    const { heat } = heatOf(
      twoLakes(
        (_, y) => 0.3 + slope(y),
        (_, y) => 0.3 + slope(y),
      ),
      [0.1, 0.8],
    );
    expect(best(heat, 1)).toBeLessThan(0.9);
    expect(best(heat, 1)).toBeGreaterThan(0.8);
    expect(best(heat, 2)).toBeGreaterThan(0.95);
  });

  it('leaves an even lake pale, whatever its overall quality', () => {
    const { heat, contrasts } = heatOf(
      twoLakes(
        (x, y) => 0.7 + ((x * 7 + y * 13) % 5) * 0.001,
        (_, y) => 0.3 + slope(y),
      ),
      [1, 1],
    );
    expect(contrasts.map((c) => c.standout)).toEqual([false, true]);
    expect(best(heat, 1)).toBeLessThan(0.6);
    // Pale, not blank: there is still a hint of where to start.
    expect(heatColor(best(heat, 1))[3]).toBeGreaterThan(20);
  });

  it('gives an ordinary lake without contours enough contrast to choose by', () => {
    // The spread and overall quality Verkensvannet has, beside a far better lake.
    const { heat } = heatOf(
      twoLakes(
        (_, y) => 0.35 + (y / SIZE) * 0.13,
        (_, y) => 0.8 + slope(y),
      ),
      [0.45, 1],
    );
    const own = [...heat.data].filter((_, i) => owner[i] === 1);
    expect(best(heat, 1)).toBeGreaterThan(0.9);
    // Something to go for, and most of the lake plainly not it.
    const share = (from: number) => own.filter((h) => h >= from).length / own.length;
    expect(share(0.85)).toBeGreaterThan(0.05);
    expect(share(0.85)).toBeLessThan(0.2);
    expect(share(0.35)).toBeLessThan(0.7);
  });

  it('gives a lake cut in two the ranking it has whole', () => {
    const score = twoLakes(
      (_, y) => 0.1 + slope(y),
      () => 0.5,
    );
    const half = (top: boolean): Grid => ({
      ...score,
      data: score.data.map((v, i) => (Math.floor(i / SIZE) < 30 === top ? v : Number.NaN)),
    });
    const parts = [true, false].map((top) => lakeReferences(half(top), owner, 2)[0]!);
    const whole = lakeReferences(score, owner, 2)[0]!;
    const merged = mergeReferences(parts.map((part) => unpackReference(packReference(part))));
    expect(merged.count).toBe(whole.count);
    expect(lakeContrast(merged).ranks).toEqual(lakeContrast(whole).ranks);
  });
});

describe('smoothing stays inside the lake', () => {
  it('drops a lone pixel, keeps a hump and never borrows from the next lake', () => {
    const score = twoLakes(
      (x, y) => (x === 10 && y === 10 ? 1 : Math.hypot(x - 20, y - 40) <= 4 ? 0.8 : 0.2),
      () => 0.9,
    );
    const smooth = smoothWithinLakes(score, owner);
    const at = (x: number, y: number) => smooth.data[y * SIZE + x]!;
    expect(at(10, 10)).toBeCloseTo(0.2, 5);
    expect(at(20, 40)).toBeCloseTo(0.8, 1);
    expect(at(37, 60)).toBeCloseTo(0.2, 5);
    expect(at(42, 60)).toBeCloseTo(0.9, 5);
    expect(Number.isNaN(at(39, 60))).toBe(true);
  });
});

describe('nothing crosses land', () => {
  // One lake with a thin headland down the middle, open round its southern end.
  const lake = maskOf(SIZE, SIZE, CELL_M, (x, y) => x !== 40 || y > 60);
  const one = Int32Array.from(lake.data);

  it('smooths around a headland one pixel wide, not over it', () => {
    const score = gridOf(SIZE, SIZE, CELL_M, (x, y) =>
      lake.data[y * SIZE + x] ? (x < 40 ? 0.9 : 0.1) : Number.NaN,
    );
    const smooth = smoothWithinLakes(score, one);
    expect(smooth.data[20 * SIZE + 39]).toBeCloseTo(0.9, 5);
    expect(smooth.data[20 * SIZE + 41]).toBeCloseTo(0.1, 5);
    const fine = refineHeat(
      smooth,
      maskOf(SIZE * 2, SIZE * 2, CELL_M / 2, (x, y) => x < 80 || x > 81 || y > 120),
    );
    expect(fine.data[40 * SIZE * 2 + 79]).toBeCloseTo(0.9, 5);
    expect(fine.data[40 * SIZE * 2 + 82]).toBeCloseTo(0.1, 5);
  });

  it('carries an inflow through the water, not over the headland', () => {
    const mouth = maskOf(SIZE, SIZE, CELL_M, (x, y) => x === 36 && y === 20);
    const near = waterProximity(mouth, lake, { halfDistanceM: 60, maxDistanceM: 400 });
    expect(near.data[20 * SIZE + 38]).toBeGreaterThan(0.7);
    expect(near.data[20 * SIZE + 42]).toBe(0);
  });

  it('still finds the water when the mapped channel stops short of it', () => {
    const pond = maskOf(SIZE, SIZE, CELL_M, (_, y) => y > 30);
    const mouth = maskOf(SIZE, SIZE, CELL_M, (x, y) => x === 40 && y > 24 && y < 29);
    const near = waterProximity(mouth, pond, { halfDistanceM: 60, maxDistanceM: 400 });
    expect(near.data[31 * SIZE + 40]).toBe(1);
  });
});

describe('the heatmap', () => {
  it('is clear at the low end, changes gradually, and never turns red', () => {
    expect(heatColor(0.2)[3]).toBe(0);
    expect(heatColor(Number.NaN)[3]).toBe(0);
    for (let h = 0.35; h < 1; h += 0.01) {
      const a = heatColor(h);
      const b = heatColor(h + 0.01);
      // The colour of a fully clear pixel is not seen.
      const seen = a[3] > 0 ? ([0, 1, 2, 3] as const) : ([3] as const);
      for (const k of seen) expect(Math.abs(a[k] - b[k])).toBeLessThan(13);
      // Green stays well above blue all the way up, which is what separates orange from red.
      if (a[0] > a[1]) expect(b[1] - b[2]).toBeGreaterThan(50);
    }
    // Over blue water at the layer's default opacity the top is still a bright orange, not brown.
    const [r, g, b, alpha] = heatColor(1);
    const share = (alpha / 255) * 0.9;
    const shown = [r, g, b].map((c, i) => c * share + [162, 200, 215][i]! * (1 - share));
    expect(shown[0]).toBeGreaterThan(225);
    expect(shown[2]! / shown[0]!).toBeLessThan(0.2);
  });

  it('is cut to the finer shoreline and fills a channel the raster missed', () => {
    const heat = gridOf(20, 20, 10, (x) => (x < 10 ? 0.5 : Number.NaN));
    const water = maskOf(40, 40, 5, (x) => x < 23);
    const fine = refineHeat(heat, water);
    expect(fine.width).toBe(40);
    expect(fine.data[20 * 40 + 21]).toBeCloseTo(0.5, 5);
    expect(Number.isNaN(fine.data[20 * 40 + 23]!)).toBe(true);
  });
});

describe('what the shoreline alone says', () => {
  const surface = (water: Mask) => {
    const empty = createMask(water.width, water.height, CELL_M);
    return lakeSurface(
      {
        water,
        terrain: null,
        depthM: null,
        inflows: empty,
        outflows: empty,
        inflowMagnitude: null,
        landCover: null,
        productivity: null,
        regulated: null,
      },
      { species: fishSpecies('orret')!, season: 'summer' },
    );
  };
  const termAt = (water: Mask, key: string, x: number, y: number) =>
    surface(water).terms.find((t) => t.key === key)!.grid.data[y * water.width + x]!;

  it('reads a channel between two basins as a narrows, and a round pond as none', () => {
    const basins = maskOf(
      SIZE,
      SIZE,
      CELL_M,
      (x, y) =>
        Math.hypot(x - 20, y - 40) <= 15 ||
        Math.hypot(x - 60, y - 40) <= 15 ||
        (x >= 20 && x <= 60 && Math.abs(y - 40) <= 2),
    );
    expect(termAt(basins, 'narrows', 40, 40)).toBeGreaterThan(0.5);
    expect(termAt(basins, 'narrows', 7, 40)).toBeLessThan(0.1);

    const pond = maskOf(SIZE, SIZE, CELL_M, (x, y) => Math.hypot(x - 40, y - 40) <= 30);
    for (const key of ['narrows', 'shelter-edge']) {
      const values = surface(pond).terms.find((t) => t.key === key)!.grid.data;
      expect(Math.max(...values.filter((v) => Number.isFinite(v)))).toBeLessThan(0.15);
    }
  });

  it('marks where a sheltered bay opens to the lake', () => {
    // Open water to the south, with a bay 80 m wide and 250 m deep running north out of it.
    const bay = maskOf(
      SIZE,
      SIZE,
      CELL_M,
      (x, y) => (y >= 40 && y < 75 && x > 4 && x < 75) || (y > 14 && y < 40 && x >= 36 && x < 44),
    );
    // Strongest over the last stretch of the bay, weak at its head and along the open bank.
    const mouth = termAt(bay, 'shelter-edge', 36, 33);
    expect(mouth).toBeGreaterThan(0.6);
    expect(termAt(bay, 'shelter-edge', 36, 16)).toBeLessThan(mouth / 2);
    expect(termAt(bay, 'shelter-edge', 29, 40)).toBeLessThan(mouth / 2);
  });
});

describe('the card for one lake', () => {
  const lake = { tier: 'Ordinary', basis: 'shore', standout: true } as const;

  it('says how sure it is from the data, and that no contours is not a poor lake', () => {
    const facts = lakeFacts({ lake, season: 'winter' }).join(' ');
    expect(facts).toMatch(/no depth contours/);
    expect(facts).toMatch(/does not make it a poor lake/);
    expect(facts).toMatch(/Worked out for winter/);
    expect(facts).not.toMatch(/\d/);
    expect(lakeFacts({ lake: { ...lake, basis: 'depth' }, depthM: 5 }).join(' ')).toMatch(
      /About 5 m deep/,
    );
  });

  it('names only what set this spot apart, strongest first', () => {
    const factor = (key: string, score: number, weight: number): ConditionFactor => ({
      key,
      label: key,
      score,
      weight,
      rating: 'poor',
      detail: key,
    });
    expect(
      contributingFactors([
        factor('productivity', 1, 0.5),
        factor('cove', 0.1, 0.5),
        factor('headland', 0.5, 0.1),
        factor('inlet', 0.6, 0.3),
      ]).map((f) => [f.key, f.rating]),
    ).toEqual([
      ['inlet', 'fair'],
      ['headland', 'fair'],
    ]);
  });
});
