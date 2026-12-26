import { describe, expect, it } from 'vitest';
import type { ConditionFactor } from '@atlas/conditions';
import { setLanguage } from '@atlas/core';
import { NB } from '@atlas/core/i18n/nb';
import {
  bankDepthShare,
  bankGrade,
  depthAdvice,
  depthCaution,
  fishKnown,
  depthBandFor,
  contributingFactors,
  describeLakeSignal,
  distinctFactors,
  LAKE_SIGNALS,
  type LakeSignalKey,
  createMask,
  fishSpecies,
  gridOf,
  heatColor,
  lakeContrast,
  lakeCard,
  type LakeFish,
  lakeHeat,
  lakeReferences,
  lakeSurface,
  maskOf,
  mergeReferences,
  packReference,
  refineHeat,
  averageWithinLakes,
  smoothWithinLakes,
  unpackReference,
  waterProximity,
  type Grid,
  type Mask,
  type PotentialExplainResponse,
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

describe('a deep lake is ranked by the water that has some promise', () => {
  /** `deep` pixels out of reach at 0.2, and a hundred good ones rising from 0.6 to 0.8. */
  const lakeWith = (deep: number) =>
    lakeContrast(
      unpackReference([
        [205, deep],
        ...Array.from({ length: 100 }, (_, i): [number, number] => [615 + i * 2, 1]),
      ]),
    ).ranks;

  it('does not paint the whole bank as the best when nearly all of the lake is deep', () => {
    const ranks = lakeWith(5000);
    expect(ranks[615]).toBeCloseTo(2 / 3, 2);
    expect(ranks[715]).toBeLessThan(0.86);
    expect(ranks[813]).toBeGreaterThan(0.99);
    // More open water beyond that changes nothing.
    expect(lakeWith(50_000)[715]).toBeCloseTo(ranks[715]!, 6);
  });

  it('leaves a lake alone where a third of the water has promise', () => {
    const ranks = lakeWith(150);
    expect(ranks[205]).toBeCloseTo(75 / 250, 6);
    expect(ranks[715]).toBeCloseTo((150 + 50.5) / 250, 6);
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

describe('a reading covers the same water as the score', () => {
  it('credits the good depth a pixel outside a shallow strip, so the parts add up to the score', () => {
    // Five pixels of shallows along the western bank, a belt at the right depth, then cover inshore.
    const depth = twoLakes(
      (x) => (x >= 5 && x < 10 ? 1 : 0),
      () => 0,
    );
    const cover = twoLakes(
      (x) => (x < 5 ? 1 : 0),
      () => 0,
    );
    const score = twoLakes(
      (x) => (x < 5 ? 0.25 : x < 10 ? 0.75 : 0),
      () => 0,
    );
    const at = (grid: typeof score, x: number) => grid.data[40 * SIZE + x]!;
    const smooth = smoothWithinLakes(score, owner);
    const [deep, bank] = [depth, cover].map((grid) => averageWithinLakes(grid, owner));
    for (const x of [0, 3, 4, 7, 11]) {
      expect(0.75 * at(deep!, x) + 0.25 * at(bank!, x)).toBeCloseTo(at(smooth, x), 5);
    }
    expect(at(depth, 4)).toBe(0);
    expect(at(deep!, 4)).toBeGreaterThan(0.3);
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
    // Over blue water at the layer's default opacity.
    const shown = (h: number) => {
      const [r, g, b, alpha] = heatColor(h);
      const share = (alpha / 255) * 0.9;
      return [r, g, b].map((c, i) => c * share + [162, 200, 215][i]! * (1 - share));
    };
    // The top is a deep orange, not brown.
    const top = shown(1);
    expect(top[0]).toBeGreaterThan(210);
    expect(top[2]! / top[0]!).toBeLessThan(0.2);
    // And the very best stands clear of the merely good.
    expect(shown(0.88)[1]! - top[1]!).toBeGreaterThan(55);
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

describe('distance through water', () => {
  it('finishes whatever the ground size of a pixel is', () => {
    // Pixel sizes follow the latitude. Kept in single precision, some of them rounded up and were
    // beaten by themselves for ever, and the whole area failed (cell 11/1060/598).
    for (let latitude = 58; latitude < 71.2; latitude += 0.05) {
      const cellSizeM = (19567.879 * Math.cos((latitude * Math.PI) / 180)) / 1024;
      const pond = maskOf(24, 24, cellSizeM, () => true);
      const mouth = maskOf(24, 24, cellSizeM, (x, y) => x === 0 && y === 0);
      const near = waterProximity(mouth, pond, { halfDistanceM: 60, maxDistanceM: 400 });
      expect(near.data[23]).toBeCloseTo(Math.pow(2, (-23 * cellSizeM) / 60), 5);
    }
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
        mouthMagnitude: null,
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
    for (const key of ['narrows']) {
      const values = surface(pond).terms.find((t) => t.key === key)!.grid.data;
      expect(Math.max(...values.filter((v) => Number.isFinite(v)))).toBeLessThan(0.15);
    }
  });

  it('follows a winding channel between two basins, and takes no bay for one', () => {
    const near = (x: number, y: number, points: readonly (readonly [number, number])[]) =>
      points.some(([px, py], i) => {
        const [qx, qy] = points[i + 1] ?? [px, py];
        const t = Math.max(
          0,
          Math.min(
            1,
            ((x - px) * (qx - px) + (y - py) * (qy - py)) /
              (Math.hypot(qx - px, qy - py) ** 2 || 1),
          ),
        );
        return Math.hypot(x - px - t * (qx - px), y - py - t * (qy - py)) <= 1.5;
      });
    const wind = [
      [20, 20],
      [36, 20],
      [36, 34],
      [46, 34],
      [46, 60],
      [60, 60],
    ] as const;
    const basins = (x: number, y: number) =>
      Math.hypot(x - 16, y - 20) <= 13 || Math.hypot(x - 64, y - 62) <= 13;
    const joined = maskOf(SIZE, SIZE, CELL_M, (x, y) => basins(x, y) || near(x, y, wind));
    expect(termAt(joined, 'narrows', 31, 20)).toBeGreaterThan(0.7);
    expect(termAt(joined, 'narrows', 48, 60)).toBeGreaterThan(0.7);

    // The same channel, stopping short of the second basin.
    const dead = maskOf(SIZE, SIZE, CELL_M, (x, y) => basins(x, y) || near(x, y, wind.slice(0, 4)));
    expect(termAt(dead, 'narrows', 31, 20)).toBe(0);
  });

  it('reads the same bank differently for a shallow and a deep fish', () => {
    const band = (id: string) => depthBandFor(fishSpecies(id)!, 'spring')!;
    const [gentle, steep] = [bankGrade(12, -0.1), bankGrade(90, -0.1)];
    expect(steep).toBeGreaterThan(gentle * 3);
    expect(bankDepthShare(gentle, band('orret'))).toBeGreaterThan(
      bankDepthShare(steep, band('orret')),
    );
    expect(bankDepthShare(steep, band('roye'))).toBeGreaterThan(
      bankDepthShare(gentle, band('roye')) * 2,
    );
    // A cove is shallower than a point with the same bank behind it.
    expect(bankGrade(30, 0.3)).toBeLessThan(bankGrade(30, -0.3));
  });
});

describe('the card for one lake', () => {
  const lake = { tier: 'Ordinary', basis: 'shore', standout: true } as const;

  const factorOf = (key: string, score: number): ConditionFactor => ({
    key,
    label: key,
    score,
    weight: 0.4,
    rating: 'fair',
    detail: 'from the server',
  });
  const answer = (over: Partial<PotentialExplainResponse> = {}): PotentialExplainResponse => ({
    score: 95,
    band: 'prime',
    bandLabel: 'Prime',
    factors: [factorOf('inlet', 0.8), factorOf('bank-depth', 0.6)],
    missing: [],
    summary: '',
    cell: '11/1082/596',
    layer: 'fish-potential-lake',
    target: 'orret@autumn',
    vocabulary: 'fishing',
    tier: 'Ordinary',
    standout: true,
    contrast: '',
    lake,
    season: 'autumn',
    bankGrade: 0.1,
    notes: [],
    inputs: [],
    ...over,
  });

  it('says why, where to fish, how it compares and what it rests on', () => {
    const card = lakeCard(answer())!;
    expect(card.why).toMatch(/^Close to a good-sized stream running in/);
    expect(card.where).toMatch(/m out\.$/);
    expect(card.depth).toMatch(/^Estimated: /);
    expect(card.fish).toMatch(/^Not known/);
    expect(card.compared).toMatch(/Among the best/);
    expect(card.confidence.level).toBe('estimated');
    expect(card.better).toBeNull();
    expect(card.lake.join(' ')).toMatch(/autumn.*not where fish were caught/);
    // A survey says more, and lacking even the elevation says less.
    expect(lakeCard(answer({ depthM: 5 }))!.confidence.level).toBe('measured');
    expect(lakeCard(answer({ factors: [factorOf('cove', 0.8)] }))!.confidence.level).toBe('weak');
  });

  it('says what sets a spot apart, not what holds all along the shore', () => {
    const factors = [factorOf('bank-depth', 0.5), factorOf('narrows', 0.9)];
    const why = (typical: Record<string, number>) => lakeCard(answer({ factors, typical }))!.why;
    expect(why({ 'bank-depth': 0.5, narrows: 0.1 })).toBe(
      'In or just outside narrow water between two parts of the lake.',
    );
    expect(why({ 'bank-depth': 0.1, narrows: 0.9 })).toMatch(/^Much of the water within a cast/);
    expect(why({ 'bank-depth': 0.5, narrows: 0.9 })).toMatch(/^Nothing on the map marks/);
  });

  it('leads with what is wrong with a weak spot, and points to a stronger one', () => {
    const card = lakeCard(
      answer({
        band: 'quiet',
        factors: [factorOf('shore-cover', 0.8), factorOf('bank-depth', 0.1)],
        better: { lat: 59.81, lng: 10.36 },
      }),
      { lat: 59.808, lng: 10.36 },
    )!;
    expect(card.why).toMatch(/^Little of the water within a cast/);
    expect(card.better!.text).toMatch(/220 m north$/);
    expect(card.compared).toMatch(/Weaker/);
  });

  it('gives an old offline copy its own words back, and says nothing off the water', () => {
    const old = lakeCard(answer({ factors: [factorOf('nearshore-slope', 0.8)] }))!;
    expect(old.why).toBe('From the server.');
    expect(old.confidence.level).toBe('estimated');
    expect(lakeCard(answer({ unscored: { key: 'x', label: 'x', text: 'x' } }))).toBeNull();
  });

  it('speaks Norwegian all the way through', () => {
    setLanguage('nb', NB);
    try {
      const card = lakeCard(answer({ better: { lat: 59.812, lng: 10.356 } }), {
        lat: 59.808,
        lng: 10.36,
      })!;
      expect(card.better!.text).toMatch(/m mot nordvest$/);
      expect(card.why).toMatch(/^Nær en stor bekk/);
      expect(card.lake.join(' ')).toMatch(/for ørret/);
    } finally {
      setLanguage('en');
    }
  });

  it('turns depth into where to fish, and says whether it was measured', () => {
    const trout = fishSpecies('orret')!;
    const said = (read: Parameters<typeof depthAdvice>[2]) => {
      const { where, depth } = depthAdvice(trout, 'summer', read);
      return `${where} | ${depth}`;
    };
    expect(said({ depthM: 1 })).toMatch(/further out.*\| Measured: about 1 m/);
    expect(said({ depthM: 63 })).toMatch(/not at the bottom.*\| Measured: about 65 m/);
    expect(said({ bankGrade: 0.02 })).toMatch(/may take a boat.*\| Estimated/);
    expect(said({ bankGrade: 0.08 })).toMatch(/as far out as you can.*\| Estimated/);
    expect(said({ bankGrade: 1 })).toMatch(/close to the bank.*\| Estimated/);
    // Whole ten metres, never a distance nobody can know.
    expect(said({ bankGrade: 0.15 })).toMatch(/\d0 to \d0 m out.*\| Estimated/);
    expect(said({})).toBe('null | Not known here.');
  });

  it('says so where the estimate did hardly better than chance, and not for a measured depth', () => {
    const pike = { target: 'gjedde@summer', season: 'summer' } as const;
    expect(lakeCard(answer(pike))!.caution).toMatch(/^Weak estimate: .*pike/);
    expect(lakeCard(answer({ ...pike, depthM: 3 }))!.caution).toBeNull();
    expect(lakeCard(answer({ target: 'roye@summer', season: 'summer' }))!.caution).toBeNull();
    // In every season, picked or automatic.
    expect(depthCaution('gjedde')).not.toBeNull();
    expect(depthCaution('harr@winter')).not.toBeNull();
    expect(depthCaution('orret@spring')).toBeNull();
  });

  it('keeps what is known about the fish apart from the assessment', () => {
    const trout = fishSpecies('orret')!;
    const known = (fish?: LakeFish) => fishKnown({ ...lake, ...(fish ? { fish } : {}) }, trout);
    expect(known()).toMatch(/^Not known/);
    expect(known({ status: 'found', year: 2019 })).toBe('Recorded in this lake in 2019.');
    expect(known({ status: 'found', year: 1918 })).toMatch(/nothing newer/);
    expect(known({ status: 'found', year: 1996, stocked: true, notMentioned: 2019 })).toBe(
      'Recorded in 1996, but not mentioned in the 2019 survey. Reported as stocked.',
    );
    expect(known({ status: 'lost', year: 1996 })).toMatch(/gone from this lake/);
    // Asked about and not named is not the same as absent.
    expect(known({ status: 'not-mentioned', year: 2019 })).toMatch(/^Uncertain/);
    expect(known({ status: 'found', year: null, shared: true })).toMatch(/lake close by/);
    // An offline copy from before the surveys carries only the flag.
    expect(fishKnown({ ...lake, flags: ['recorded'] }, trout)).toBe('Recorded in this lake.');
    // Whatever is known, the assessment is the same.
    const card = (fish: LakeFish) => lakeCard(answer({ lake: { ...lake, fish } }))!;
    expect(card({ status: 'lost', year: 1996 }).why).toBe(
      card({ status: 'found', year: 2019 }).why,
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

  it('never gives a drawback as a reason, however much it beats the rest of the lake', () => {
    const drawback = /^(little|no |not |the depth is not|mostly bare|a straight|a lean)/;
    const species = fishSpecies('orret')!;
    const said = LAKE_SIGNALS.flatMap(({ key }) =>
      Array.from({ length: 21 }, (_, i) => i / 20).flatMap((score) => {
        const one = { key, label: key, score, weight: 1, rating: 'poor' as const, detail: '' };
        return [...distinctFactors([one], {}), ...contributingFactors([one])].map((f) =>
          describeLakeSignal(f.key as LakeSignalKey, f.score, { species, season: 'summer' }),
        );
      }),
    );
    expect(said.length).toBeGreaterThan(50);
    expect(said.filter((text) => drawback.test(text) && !text.startsWith('not far'))).toEqual([]);
  });
});
