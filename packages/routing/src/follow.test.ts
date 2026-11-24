import { encodePolyline, type LatLng } from '@atlas/core';
import { describe, expect, it, vi } from 'vitest';

import {
  cumulativeM,
  followPath,
  joinPaths,
  nearestVertexAlong,
  simplifyLine,
  slicePath,
  trackToRouteLegs,
  withoutArrival,
} from './follow.js';
import type { ValhallaTransport } from './provider.js';

/** A line heading north, then east: ~1.1 km north and ~1.1 km east in 10 m steps. */
function lShape(): LatLng[] {
  const points: LatLng[] = [];
  for (let i = 0; i <= 100; i++) points.push({ lat: 60 + i * 0.0001, lng: 10 });
  for (let i = 1; i <= 100; i++) points.push({ lat: 60.01, lng: 10 + i * 0.0002 });
  return points;
}

/** A Valhalla trip whose geometry is `shape`, turning right at its corner vertex. */
function tripAlong(shape: LatLng[], corner: number) {
  const last = shape.length - 1;
  return {
    units: 'kilometers',
    legs: [
      {
        shape: encodePolyline(shape),
        maneuvers: [
          {
            type: 2,
            instruction: 'Walk north on the trail.',
            begin_shape_index: 0,
            end_shape_index: corner,
          },
          {
            type: 10,
            instruction: 'Turn right.',
            begin_shape_index: corner,
            end_shape_index: last,
          },
          {
            type: 4,
            instruction: 'You have arrived.',
            begin_shape_index: last,
            end_shape_index: last,
          },
        ],
      },
    ],
  };
}

describe('followPath', () => {
  it('keeps the saved line and pins matched turns onto it', async () => {
    const line = lShape();
    // The match comes back a few metres off the recorded line, as it does.
    const matched = line.map((p) => ({ lat: p.lat + 0.00003, lng: p.lng + 0.00003 }));
    const trace = vi.fn<ValhallaTransport>(async () => ({ trip: tripAlong(matched, 100) }));
    const path = await followPath(line, 'hike', { trace });

    expect(trace).toHaveBeenCalledTimes(1);
    expect(path.points).toEqual(line);
    const texts = path.instructions!.map((i) => i.text);
    expect(texts).toEqual([
      'Walk north on the trail.',
      'Turn right.',
      'Arrive at the end of the track',
    ]);
    expect(path.instructions![1]!.interval).toEqual([100, 200]);
    expect(path.instructions![2]!.sign).toBe(4);
    expect(path.distanceM).toBeGreaterThan(2_000);
  });

  it('still navigates the line when nothing matches', async () => {
    const trace = vi.fn<ValhallaTransport>(async () => {
      throw new Error('No suitable edges near location');
    });
    const path = await followPath(lShape(), 'hike', { trace });
    expect(path.instructions!.map((i) => i.text)).toEqual([
      'Follow the track',
      'Arrive at the end of the track',
    ]);
    expect(path.instructions![0]!.interval).toEqual([0, 200]);
  });

  it('drops a matched turn that lies nowhere near the saved line', async () => {
    const line = lShape();
    // A "match" 1 km away — the engine detoured round something.
    const far = line.map((p) => ({ lat: p.lat - 0.01, lng: p.lng }));
    const trace = vi.fn<ValhallaTransport>(async () => ({ trip: tripAlong(far, 100) }));
    const path = await followPath(line, 'hike', { trace });
    expect(path.instructions!.map((i) => i.text)).toEqual([
      'Follow the track',
      'Arrive at the end of the track',
    ]);
  });
});

describe('slicing and joining a followed line', () => {
  it('restates the maneuver under way as follow-the-track and shifts the rest', async () => {
    const line = lShape();
    const trace = vi.fn<ValhallaTransport>(async () => ({ trip: tripAlong(line, 100) }));
    const path = await followPath(line, 'hike', { trace });
    const rest = slicePath(path, 40);
    expect(rest.points[0]).toEqual(line[40]);
    expect(rest.instructions!.map((i) => i.text)).toEqual([
      'Follow the track',
      'Turn right.',
      'Arrive at the end of the track',
    ]);
    expect(rest.instructions![1]!.interval).toEqual([60, 160]);
    expect(rest.distanceM).toBeLessThan(path.distanceM);
  });

  it('joins an approach to the line without announcing an arrival at the join', async () => {
    const line = lShape();
    const path = await followPath(line, 'hike');
    const approach = {
      points: [{ lat: 59.99, lng: 10 }, line[0]!],
      distanceM: 1_100,
      timeMs: 800_000,
      ascentM: 0,
      descentM: 0,
      instructions: [
        {
          text: 'Walk north.',
          sign: 0,
          interval: [0, 1] as [number, number],
          distanceM: 1_100,
          timeMs: 800_000,
        },
        {
          text: 'You have arrived.',
          sign: 4,
          interval: [1, 1] as [number, number],
          distanceM: 0,
          timeMs: 0,
        },
      ],
    };
    const joined = joinPaths([withoutArrival(approach), path]);
    expect(joined.points).toHaveLength(line.length + 1);
    expect(joined.instructions!.filter((i) => i.sign === 4)).toHaveLength(1);
    expect(joined.instructions![1]!.interval[0]).toBe(1);
    expect(joined.distanceM).toBeCloseTo(path.distanceM + 1_100);
  });
});

describe('nearestVertexAlong', () => {
  it('finds only the pass still to come on an out-and-back', () => {
    const out = lShape();
    const line = [...out, ...[...out].reverse().slice(1)];
    const cum = cumulativeM(line);
    const at = { lat: 60.005, lng: 10.00001 };
    const outbound = nearestVertexAlong(line, cum, at, 0, 1_000)!;
    expect(outbound.index).toBe(50);
    const totalM = cum[cum.length - 1]!;
    const back = nearestVertexAlong(line, cum, at, totalM - 1_000, totalM)!;
    expect(back.index).toBe(line.length - 51);
  });
});

describe('trackToRouteLegs', () => {
  it('keeps every saved vertex between the stops it chooses', () => {
    const line = lShape();
    const legs = trackToRouteLegs({ segments: [line], waypoints: [] }, 3);
    expect(legs.map((l) => l.pos)).toEqual([line[0], line[100], line[200]]);
    expect(legs[0]!.trackAfter).toEqual(line.slice(1, 100));
    expect(legs[1]!.trackAfter).toEqual(line.slice(101, 200));
    expect(legs[2]!.trackAfter).toBeUndefined();
    const rebuilt = legs.flatMap((l) => [l.pos, ...(l.trackAfter ?? [])]);
    expect(rebuilt).toEqual(line);
  });
});

describe('simplifyLine', () => {
  it('caps a dense line while keeping its ends and its corner', () => {
    const line = lShape();
    const simple = simplifyLine(line, 10);
    expect(simple.length).toBeLessThanOrEqual(10);
    expect(simple[0]).toEqual(line[0]);
    expect(simple.at(-1)).toEqual(line.at(-1));
    expect(simple).toContainEqual(line[100]);
  });
});
