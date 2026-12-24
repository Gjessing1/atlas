import type { SurveyZone } from '@atlas/core';
import { describe, expect, it } from 'vitest';

import {
  fromWorld,
  ringBounds,
  worldMetres,
  worldX,
  worldY,
  type DepthArea,
  type DepthFeatures,
  type DepthPoint,
} from './depthFeatures.js';
import { DepthUnavailableError, type DepthSource } from './depthSource.js';
import {
  checkDepths,
  courseLine,
  DEPTH_CHECK_TEXT,
  depthHalfWidthM,
  depthHazards,
  type DepthCheckResult,
} from './shallow.js';

/** Everything is laid out in metres east and north of the boat. */
const BOAT = { lat: 59.1, lng: 10.6 };
const SCALE = worldMetres(BOAT.lat);
const world = (east: number, north: number): [number, number] => [
  worldX(BOAT.lng) + east / SCALE,
  worldY(BOAT.lat) - north / SCALE,
];
const place = (east: number, north: number) => fromWorld(...world(east, north));
type Corner = readonly [east: number, north: number];
const ring = (corners: readonly Corner[]) =>
  Float64Array.from(corners.flatMap(([east, north]) => world(east, north)));
const box = (west: number, south: number, east: number, north: number): Corner[] => [
  [west, south],
  [east, south],
  [east, north],
  [west, north],
];
const shape = (...outlines: Corner[][]) => {
  const rings = outlines.map(ring);
  return { rings, bounds: ringBounds(rings) };
};
const depth = (minM: number, maxM: number, ...outlines: Corner[][]): DepthArea => ({
  kind: 'depth',
  minM,
  maxM,
  ...shape(...outlines),
});
const area = (kind: Exclude<DepthArea['kind'], 'depth'>, ...outlines: Corner[][]): DepthArea => ({
  kind,
  minM: null,
  maxM: null,
  ...shape(...outlines),
});
const point = (
  kind: DepthPoint['kind'],
  east: number,
  north: number,
  depthM: number | null = null,
  type: string | null = null,
): DepthPoint => {
  const [x, y] = world(east, north);
  return { kind, x, y, depthM, type, name: null };
};
const survey = (zone: SurveyZone, ...outlines: Corner[][]) => ({ zone, ...shape(...outlines) });
const features = (part: Partial<DepthFeatures>): DepthFeatures => ({
  areas: [],
  surveys: [],
  points: [],
  ...part,
});

/** Deep water everywhere, with a hole for whatever a test puts in it. */
const WIDE = box(-3000, -3000, 3000, 3000);
const deepAround = (...holes: Corner[][]) => depth(20, 30, WIDE, ...holes);

const SAFE = { safeM: 2.5, halfWidthM: 20 };
const EAST = courseLine(BOAT, 90, 1000);
const hazardsOf = (result: DepthCheckResult) => (result.status === 'found' ? result.hazards : []);
const brief = (result: DepthCheckResult) =>
  hazardsOf(result).map(({ kind, distanceM, depthM }) => [kind, Math.round(distanceM), depthM]);

describe('depthHazards ahead', () => {
  it('says nothing was found in this data, never that the water is clear', () => {
    const result = depthHazards(EAST, features({ areas: [deepAround()] }), SAFE);
    expect(result.status).toBe('nothing-found');
    expect(result).not.toHaveProperty('hazards');
    expect(result.checkedM).toBeCloseTo(1000, 0);
    expect(result.coveredM).toBeCloseTo(1000, 0);
    for (const text of Object.values(DEPTH_CHECK_TEXT)) expect(text).not.toMatch(/clear|safe|ok/i);
  });

  it('keeps water without data apart from water where nothing was found', () => {
    expect(depthHazards(EAST, features({}), SAFE)).toMatchObject({
      status: 'no-data',
      coveredM: 0,
      startsOnLand: false,
    });
    // The data exists, but somewhere else.
    const elsewhere = features({ areas: [depth(20, 30, box(0, 100, 1000, 900))] });
    expect(depthHazards(EAST, elsewhere, SAFE).status).toBe('no-data');
  });

  it('measures to where the strip first meets the shallow area', () => {
    const shoal = box(400, -200, 500, 200);
    const result = depthHazards(
      EAST,
      features({ areas: [deepAround(shoal), depth(0.5, 5, shoal)] }),
      SAFE,
    );
    expect(brief(result)).toEqual([['shallow', 380, 0.5]]);
    expect(hazardsOf(result)[0]!.text).toBe('Shallow: 0.5–5 m');
    expect(hazardsOf(result)[0]!.at.lng).toBeCloseTo(place(380, 0).lng, 5);
  });

  it('judges an area by the shallowest it can be', () => {
    const inTheWay = (minM: number, maxM: number) => {
      const shoal = box(400, -200, 500, 200);
      return depthHazards(
        EAST,
        features({ areas: [deepAround(shoal), depth(minM, maxM, shoal)] }),
        SAFE,
      ).status;
    };
    expect(inTheWay(0.5, 100)).toBe('found');
    expect(inTheWay(2, 5)).toBe('found');
    expect(inTheWay(2.5, 5)).toBe('nothing-found');
    expect(inTheWay(5, 10)).toBe('nothing-found');
  });

  it('does not step over a sliver narrower than any sampling', () => {
    const sliver = box(533, -50, 533.5, 50);
    const result = depthHazards(
      EAST,
      features({ areas: [deepAround(sliver), depth(0.5, 2, sliver)] }),
      { ...SAFE, halfWidthM: 1 },
    );
    expect(brief(result)).toEqual([['shallow', 532, 0.5]]);
  });

  it('finds a shoal that only reaches the edge of the strip', () => {
    const beside = (gap: number) => {
      const shoal = box(400, gap, 500, gap + 50);
      return depthHazards(
        EAST,
        features({ areas: [deepAround(shoal), depth(0.5, 2, shoal)] }),
        SAFE,
      );
    };
    expect(beside(21).status).toBe('nothing-found');
    // Its corner is met on the rounded edge of the strip: 12 m along, 16 m off, 20 m away.
    expect(brief(beside(16))).toEqual([['shallow', 388, 0.5]]);
  });

  it('widens the strip with the position error', () => {
    expect(depthHalfWidthM(3)).toBe(20);
    expect(depthHalfWidthM(40)).toBe(50);
    expect(depthHalfWidthM(900)).toBe(150);
    expect(depthHalfWidthM(null)).toBe(35);
    const shoal = box(400, 40, 500, 90);
    const data = features({ areas: [deepAround(shoal), depth(0.5, 2, shoal)] });
    expect(depthHazards(EAST, data, { safeM: 2.5, halfWidthM: depthHalfWidthM(5) }).status).toBe(
      'nothing-found',
    );
    expect(depthHazards(EAST, data, { safeM: 2.5, halfWidthM: depthHalfWidthM(40) }).status).toBe(
      'found',
    );
  });

  it('says so when the boat is already in shallow water', () => {
    const here = box(-100, -100, 300, 100);
    const result = depthHazards(
      EAST,
      features({ areas: [deepAround(here), depth(0.5, 5, here)] }),
      SAFE,
    );
    expect(brief(result)).toEqual([['shallow', 0, 0.5]]);
  });

  it('reports shallow ground once, and again only where it gets worse', () => {
    const bands = [
      depth(2, 5, box(300, -200, 400, 200)),
      depth(0.5, 2, box(400, -200, 450, 200)),
      area('dry', box(450, -200, 470, 200)),
      area('land', box(470, -200, 600, 200)),
      depth(0.5, 2, box(600, -200, 700, 200)),
    ];
    const result = depthHazards(
      EAST,
      features({ areas: [deepAround(box(300, -200, 700, 200)), ...bands] }),
      SAFE,
    );
    expect(brief(result)).toEqual([
      ['shallow', 280, 2],
      ['shallow', 380, 0.5],
      ['shallow', 430, 0],
      ['land', 450, null],
    ]);
  });

  it('leaves out the quay under the boat, but not a shore beside it or shoals behind it', () => {
    const quay = area('land', box(-100, -200, 50, 200));
    const shoal = depth(0.5, 2, box(50, -200, 120, 200));
    const areas = [deepAround(box(-100, -200, 120, 200)), quay, shoal];
    const fromBoat = { ...SAFE, fromBoat: true };
    const moored = depthHazards(EAST, features({ areas }), fromBoat);
    expect(moored.startsOnLand).toBe(true);
    expect(brief(moored)).toEqual([['shallow', 30, 0.5]]);
    // A drawn route that starts there is told.
    expect(brief(depthHazards(EAST, features({ areas }), SAFE))[0]).toEqual(['land', 0, null]);

    const beside = box(-100, -200, 300, -10);
    const along = depthHazards(
      EAST,
      features({ areas: [deepAround(beside), area('land', beside)] }),
      fromBoat,
    );
    expect(along.startsOnLand).toBe(false);
    expect(brief(along)).toEqual([['land', 0, null]]);
  });

  it('starts over after deep water in between', () => {
    const near = box(200, -100, 250, 100);
    const far = box(600, -100, 650, 100);
    const result = depthHazards(
      EAST,
      features({ areas: [deepAround(near, far), depth(0.5, 2, near), depth(0.5, 2, far)] }),
      SAFE,
    );
    expect(brief(result)).toEqual([
      ['shallow', 180, 0.5],
      ['shallow', 580, 0.5],
    ]);
  });

  it('respects a hole: deep water inside a ring of shoal', () => {
    const outer = box(300, -300, 900, 300);
    const inner = box(400, -200, 800, 200);
    const result = depthHazards(
      EAST,
      features({ areas: [deepAround(outer, inner), depth(0.5, 2, outer, inner)] }),
      SAFE,
    );
    expect(brief(result)).toEqual([
      ['shallow', 280, 0.5],
      ['shallow', 780, 0.5],
    ]);
  });

  it('finds rocks and wrecks, with the side they lie on', () => {
    const result = depthHazards(
      EAST,
      features({
        areas: [deepAround()],
        points: [
          point('rock', 700, -15),
          point('rock', 700, -25),
          point('wreck', 300, 10, 1.2, 'dangerous'),
          point('rock', -50, 0),
        ],
      }),
      SAFE,
    );
    expect(brief(result)).toEqual([
      ['wreck', 300, 1.2],
      ['rock', 700, null],
    ]);
    const [wreck, rock] = hazardsOf(result);
    expect(wreck!.offsetM).toBeCloseTo(-10, 0);
    expect(rock!.offsetM).toBeCloseTo(15, 0);
    expect(wreck!.text).toBe('Wreck: 1.2 m');
  });

  it('counts a wreck of unknown depth unless the source calls it harmless', () => {
    const wreck = (depthM: number | null, type: string | null) =>
      depthHazards(
        EAST,
        features({ areas: [deepAround()], points: [point('wreck', 300, 0, depthM, type)] }),
        SAFE,
      ).status;
    expect(wreck(null, 'dangerous')).toBe('found');
    expect(wreck(null, null)).toBe('found');
    expect(wreck(null, 'not-dangerous')).toBe('nothing-found');
    expect(wreck(2, 'not-dangerous')).toBe('found');
    expect(wreck(30, 'dangerous')).toBe('nothing-found');
  });

  it('counts foul ground only where it is shallow', () => {
    const foul = (depthM: number | null) =>
      depthHazards(
        EAST,
        features({ areas: [deepAround()], points: [point('foul', 300, 0, depthM)] }),
        SAFE,
      ).status;
    expect(foul(null)).toBe('nothing-found');
    expect(foul(2)).toBe('found');
  });

  it('reports a sounding shallower than its area, but not one the area already covers', () => {
    const shoal = box(600, -100, 700, 100);
    const result = depthHazards(
      EAST,
      features({
        areas: [deepAround(shoal), depth(0.5, 2, shoal)],
        points: [
          point('shoal', 300, 0, 1.9),
          point('sounding', 310, 5, 2.1),
          point('sounding', 650, 0, 1.1),
        ],
      }),
      SAFE,
    );
    expect(brief(result)).toEqual([
      ['shallow', 300, 1.9],
      ['shallow', 580, 0.5],
    ]);
  });

  it('treats never-surveyed water as something found', () => {
    const hole = box(500, -500, 1500, 500);
    const result = depthHazards(
      EAST,
      features({ areas: [deepAround(hole), area('unsurveyed', hole)] }),
      SAFE,
    );
    expect(brief(result)).toEqual([['unsurveyed', 480, null]]);
    expect(result.coveredM).toBeCloseTo(500, 0);
  });

  it('reports a hole in the data in the middle of the line, but not a seam', () => {
    const split = (gap: number) =>
      depthHazards(
        EAST,
        features({
          areas: [
            depth(20, 30, box(-100, -100, 400, 100)),
            depth(20, 30, box(400 + gap, -100, 2000, 100)),
          ],
        }),
        SAFE,
      );
    expect(split(3).status).toBe('nothing-found');
    expect(brief(split(200))).toEqual([['unsurveyed', 400, null]]);
    expect(hazardsOf(split(200))[0]!.text).toBe('No depth data: depth unknown');
  });

  it('reports where the data ends ahead', () => {
    const result = depthHazards(
      EAST,
      features({ areas: [depth(20, 30, box(-100, -100, 600, 100))] }),
      SAFE,
    );
    expect(brief(result)).toEqual([['unsurveyed', 600, null]]);
  });

  it('marks a danger area even over charted deep water', () => {
    const result = depthHazards(
      EAST,
      features({ areas: [deepAround(), area('danger', box(500, -50, 600, 50))] }),
      SAFE,
    );
    expect(brief(result)).toEqual([['rock', 480, null]]);
  });

  it('names the worst survey under the line, not beside it', () => {
    const result = depthHazards(
      EAST,
      features({
        areas: [deepAround()],
        surveys: [
          survey('A1', box(-100, -100, 500, 100)),
          survey('C', box(500, -100, 2000, 100)),
          survey('D', box(-100, 100, 2000, 300)),
        ],
      }),
      SAFE,
    );
    expect(result.survey).toBe('C');
  });

  it('asks about the place itself when there is no course', () => {
    const still = courseLine(BOAT, null);
    expect(still).toEqual([BOAT]);
    const beside = box(10, -50, 60, 50);
    const data = features({ areas: [deepAround(beside), depth(0.5, 2, beside)] });
    expect(brief(depthHazards(still, data, SAFE))).toEqual([['shallow', 0, 0.5]]);
    expect(depthHazards(still, features({ areas: [deepAround()] }), SAFE).status).toBe(
      'nothing-found',
    );
    expect(depthHazards(still, features({}), SAFE).status).toBe('no-data');
  });

  it('gives the same answer on any course', () => {
    for (const course of [0, 37, 90, 135, 180, 222, 270, 359]) {
      const rad = (course * Math.PI) / 180;
      const [ahead, right] = [
        [Math.sin(rad), Math.cos(rad)] as const,
        [Math.cos(rad), -Math.sin(rad)] as const,
      ];
      const corner = (along: number, across: number): Corner => [
        ahead[0] * along + right[0] * across,
        ahead[1] * along + right[1] * across,
      ];
      const shoal = [corner(400, -60), corner(400, 60), corner(500, 60), corner(500, -60)];
      const rock = corner(700, 12);
      const result = depthHazards(
        courseLine(BOAT, course, 1000),
        features({
          areas: [deepAround(shoal), depth(1, 5, shoal)],
          points: [point('rock', rock[0], rock[1])],
        }),
        SAFE,
      );
      expect(brief(result)).toEqual([
        ['shallow', 380, 1],
        ['rock', 700, null],
      ]);
      expect(hazardsOf(result)[1]!.offsetM).toBeCloseTo(12, 0);
    }
  });
});

describe('checkDepths along a route', () => {
  const route = [BOAT, place(3000, 0), place(3000, 2500)];
  const source = (data: DepthFeatures): DepthSource & { asked: number } => ({
    asked: 0,
    near() {
      this.asked += 1;
      return Promise.resolve(data);
    },
  });

  it('counts distance over the bends and reads a stretch at a time', async () => {
    const shoal = box(2900, 1000, 3100, 1200);
    const from = source(
      features({
        areas: [depth(20, 30, box(-5000, -5000, 5000, 5000), shoal), depth(0.5, 5, shoal)],
        // Within reach of both legs, right at the bend.
        points: [point('rock', 2990, 5)],
      }),
    );
    const result = await checkDepths(from, route, SAFE);
    expect(result.checkedM).toBeCloseTo(5500, -1);
    const found = brief(result);
    expect(found).toHaveLength(2);
    expect(found[0]![0]).toBe('rock');
    expect(found[0]![1]).toBeCloseTo(2990, -1);
    expect(found[1]![0]).toBe('shallow');
    expect(Math.abs((found[1]![1] as number) - 3980)).toBeLessThan(6);
    expect(from.asked).toBe(4);
  });

  it('passes on that the data could not be read', async () => {
    const broken: DepthSource = { near: () => Promise.reject(new DepthUnavailableError()) };
    await expect(checkDepths(broken, route, SAFE)).rejects.toBeInstanceOf(DepthUnavailableError);
  });
});
