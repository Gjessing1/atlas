import Pbf from 'pbf';
import { describe, expect, it } from 'vitest';

import { decodeDepthTile, fromWorld, type DepthFeatures } from './depthFeatures.js';
import { depthAt, depthCard, depthIdentify } from './depthHere.js';
import { DepthUnavailableError, tileDepthSource } from './depthSource.js';

/** A tile over the outer Oslofjord, written the way the tiler writes one. */
const TILE = { z: 13, x: 4337, y: 2404 };
const EXTENT = 4096;
type Corner = [x: number, y: number];
interface Feature {
  tags: Record<string, string | number>;
  /** One ring per outline, or one single point. */
  parts: Corner[][];
}

function geometry(parts: Corner[][]): number[] {
  const out: number[] = [];
  const zig = (n: number) => (n << 1) ^ (n >> 31);
  let [x, y] = [0, 0];
  const go = ([nx, ny]: Corner) => {
    out.push(zig(nx - x), zig(ny - y));
    [x, y] = [nx, ny];
  };
  for (const [first, ...rest] of parts) {
    out.push((1 << 3) | 1);
    go(first!);
    if (rest.length === 0) continue;
    out.push((rest.length << 3) | 2);
    rest.forEach(go);
    out.push((1 << 3) | 7);
  }
  return out;
}

function tile(layers: Record<string, Feature[]>): Uint8Array {
  const pbf = new Pbf();
  for (const [name, features] of Object.entries(layers)) {
    const keys = [...new Set(features.flatMap(({ tags }) => Object.keys(tags)))];
    const values = [...new Set(features.flatMap(({ tags }) => Object.values(tags)))];
    pbf.writeMessage(
      3,
      (_, layer) => {
        layer!.writeVarintField(15, 2);
        layer!.writeStringField(1, name);
        for (const { tags, parts } of features) {
          layer!.writeMessage(
            2,
            (__, feature) => {
              feature!.writePackedVarint(
                2,
                Object.entries(tags).flatMap(([k, v]) => [keys.indexOf(k), values.indexOf(v)]),
              );
              feature!.writeVarintField(3, parts[0]!.length === 1 ? 1 : 3);
              feature!.writePackedVarint(4, geometry(parts));
            },
            null,
          );
        }
        for (const key of keys) layer!.writeStringField(3, key);
        for (const value of values) {
          layer!.writeMessage(
            4,
            (__, out) =>
              typeof value === 'string'
                ? out!.writeStringField(1, value)
                : out!.writeDoubleField(3, value),
            null,
          );
        }
        layer!.writeVarintField(5, EXTENT);
      },
      null,
    );
  }
  return pbf.finish();
}

const box = (x1: number, y1: number, x2: number, y2: number): Corner[] => [
  [x1, y1],
  [x2, y1],
  [x2, y2],
  [x1, y2],
];
const at = (x: number, y: number) =>
  fromWorld((TILE.x + x / EXTENT) / 2 ** TILE.z, (TILE.y + y / EXTENT) / 2 ** TILE.z);

const BYTES = tile({
  area: [
    // Deep water with a shoal cut out of it, a never-surveyed strip, and nothing below y = 3000.
    {
      tags: { k: 'depth', min: 20, max: 50 },
      parts: [box(0, 0, 3000, 3000), box(1000, 1000, 1200, 1200)],
    },
    { tags: { k: 'depth', min: 0.5, max: 5 }, parts: [box(1000, 1000, 1200, 1200)] },
    { tags: { k: 'unsurveyed' }, parts: [box(3000, 0, 4096, 3000)] },
    { tags: { k: 'something new' }, parts: [box(0, 0, 4096, 4096)] },
  ],
  quality: [{ tags: { zoc: 'C' }, parts: [box(0, 0, 4096, 3000)] }],
  contour: [{ tags: { d: 20 }, parts: [box(0, 0, 10, 10)] }],
  point: [
    { tags: { k: 'rock' }, parts: [[[1300, 1100]]] },
    {
      tags: { k: 'wreck', d: 12.4, t: 'not-dangerous', name: 'Fjordbussen' },
      parts: [[[1300, 1140]]],
    },
    // In the margin: the neighbouring tile has it too.
    { tags: { k: 'rock' }, parts: [[[4100, 100]]] },
  ],
});

const decoded = decodeDepthTile(BYTES, TILE);
const card = (x: number, y: number, safeM: number | null = 2, from: DepthFeatures = decoded) =>
  depthIdentify(depthAt(at(x, y), from, 60), {
    title: 'Shallow water',
    safeM,
    dataDate: '21 Dec 2026',
  }).properties;

describe('reading a depth tile', () => {
  it('takes areas, surveys and points, and leaves what it does not know', () => {
    expect(decoded.areas.map(({ kind, minM, maxM }) => [kind, minM, maxM])).toEqual([
      ['depth', 20, 50],
      ['depth', 0.5, 5],
      ['unsurveyed', null, null],
    ]);
    expect(decoded.surveys.map(({ zone }) => zone)).toEqual(['C']);
    expect(decoded.points.map(({ kind, depthM, name }) => [kind, depthM, name])).toEqual([
      ['rock', null, null],
      ['wreck', 12.4, 'Fjordbussen'],
    ]);
  });

  it('reads a hole as a hole', () => {
    expect(depthAt(at(1100, 1100), decoded, 60).area?.minM).toBe(0.5);
    expect(depthAt(at(500, 500), decoded, 60).area?.minM).toBe(20);
  });
});

describe('the tap card', () => {
  it('judges by the shallowest the water can be, and says what the boat needs', () => {
    expect(card(1100, 1100)).toMatchObject({
      'Charted depth': '0.5–5 m, without the tide',
      'For your boat': 'Can be too shallow: you need 2 m.',
      'Survey, use with care': expect.stringContaining('zone C'),
      Data: '21 Dec 2026',
    });
    expect(card(500, 500)['For your boat']).toBe('Charted deeper than the 2 m you need.');
    expect(card(500, 500, 18)['For your boat']).toBe('Little to spare: you need 18 m.');
    expect(card(1100, 1100, 6)['For your boat']).toBe('Too shallow: you need 6 m.');
  });

  it('asks for the draft instead of guessing one', () => {
    expect(card(500, 500, null)['For your boat']).toMatch(/^Set your boat’s draft/);
  });

  it('names rocks and wrecks near by', () => {
    const nearby = card(1300, 1120)['Nearby'];
    expect(nearby).toMatch(/Rock \(\d+ m away\)/);
    expect(nearby).toMatch(/Wreck Fjordbussen 12 m, not a danger to shipping/);
  });

  it('never lets unknown water sound safe', () => {
    const never = card(3500, 500);
    expect(never['Charted depth']).toBe('Never surveyed. The depth is unknown.');
    const none = card(500, 3500);
    expect(none['Charted depth']).toBe('No depth data here. The depth is unknown.');
    for (const properties of [never, none]) expect(properties['For your boat']).toBeUndefined();
  });

  it('says so when the data could not be read', async () => {
    const group = await depthCard(
      { near: () => Promise.reject(new DepthUnavailableError()) },
      at(500, 500),
      { title: 'Shallow water', safeM: 2, dataDate: '' },
    );
    expect(group.properties['Charted depth']).toBe('Could not be read. The depth is unknown.');
  });
});

describe('reading tiles as they are needed', () => {
  const around = (x: number, y: number) => ({ sw: at(x - 100, y + 100), ne: at(x + 100, y - 100) });

  it('asks for a tile once and gives only what touches the box', async () => {
    let asked = 0;
    const source = tileDepthSource(() => {
      asked += 1;
      return Promise.resolve(BYTES);
    });
    expect((await source.near(around(1100, 1100))).areas).toHaveLength(2);
    expect((await source.near(around(400, 400))).areas).toHaveLength(1);
    expect(asked).toBe(1);
  });

  it('tells a tile that is not there from one that could not be read', async () => {
    const empty = tileDepthSource(() => Promise.resolve(null));
    expect(await empty.near(around(500, 500))).toEqual({ areas: [], surveys: [], points: [] });

    let online = false;
    const flaky = tileDepthSource(() =>
      online ? Promise.resolve(BYTES) : Promise.reject(new Error('offline')),
    );
    await expect(flaky.near(around(500, 500))).rejects.toBeInstanceOf(DepthUnavailableError);
    online = true;
    expect((await flaky.near(around(500, 500))).areas).toHaveLength(1);
  });

  it('keeps what it could read when a tile beside it is out of reach', async () => {
    const source = tileDepthSource((_z, x) =>
      x === TILE.x ? Promise.resolve(BYTES) : Promise.reject(new Error('offline')),
    );
    const found = await source.near({ sw: at(900, 1300), ne: at(4500, 900) });
    expect(found.areas.length).toBeGreaterThan(0);
  });

  it('refuses an area it would take too many tiles to read', async () => {
    const source = tileDepthSource(() => Promise.resolve(null));
    await expect(
      source.near({ sw: { lat: 58, lng: 9 }, ne: { lat: 60, lng: 11 } }),
    ).rejects.toBeInstanceOf(RangeError);
  });
});
