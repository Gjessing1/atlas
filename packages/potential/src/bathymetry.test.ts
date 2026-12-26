import { describe, expect, it } from 'vitest';
import { depthBetweenLines } from './bathymetry.js';
import { createMask, type Mask } from './raster.js';

/** A lake 41 px across, its lines square rings `inset` pixels in from the edge. */
const SIZE = 41;
const ring = (inset: number, gap = false): Mask => {
  const mask = createMask(SIZE, SIZE, 10);
  for (let k = inset; k < SIZE - inset; k++) {
    for (const [x, y] of [
      [k, inset],
      [k, SIZE - 1 - inset],
      [inset, k],
      [SIZE - 1 - inset, k],
    ] as const) {
      if (!(gap && y === inset && Math.abs(x - 20) < 2)) mask.data[y * SIZE + x] = 1;
    }
  }
  return mask;
};
const at = (levels: [number, Mask][], x: number, y = 20): number =>
  depthBetweenLines(new Map(levels), () => true)!.data[y * SIZE + x]!;

describe('depth between the lines of a survey', () => {
  it('is straight between the two nearest, however many deep lines lie beyond', () => {
    const shallow: [number, Mask][] = [
      [0, ring(0)],
      [20, ring(10)],
    ];
    expect(at(shallow, 5)).toBeCloseTo(10, 5);
    const deep = [40, 60, 80, 200].map((level, i): [number, Mask] => [level, ring(12 + 2 * i)]);
    expect(at([...shallow, ...deep], 5)).toBeCloseTo(10, 5);
    expect(at([...shallow, ...deep], 10)).toBe(20);
    expect(at([...shallow, ...deep], 11)).toBeCloseTo(30, 5);
  });

  it('never makes water a line closes in shallower than the line', () => {
    const levels: [number, Mask][] = [
      [0, ring(0)],
      [20, ring(4)],
    ];
    expect(at(levels, 20)).toBe(20);
    // On towards the deeper line, though the shore is nearer.
    expect(at([...levels, [40, ring(18)]], 8)).toBeCloseTo((20 * 10 + 40 * 4) / 14, 5);
  });

  it('lets the two nearest decide where a line has a gap', () => {
    expect(
      at(
        [
          [0, ring(0)],
          [20, ring(4, true)],
        ],
        20,
      ),
    ).toBeCloseTo((20 * 20) / 36, 5);
  });

  it('says nothing without a line, or outside the lake', () => {
    expect(depthBetweenLines(new Map([[0, ring(0)]]), () => true)).toBeNull();
    const depth = depthBetweenLines(
      new Map([
        [0, ring(0)],
        [20, ring(4)],
      ]),
      (i) => i !== 7,
    )!;
    expect(depth.data[7]).toBeNaN();
  });
});
