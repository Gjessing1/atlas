import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PotentialExplainResponse } from '@atlas/potential';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cellRaster, type Cell } from './cells.js';
import { deriveCell } from './derive.js';
import { repairVerdict } from './health.js';
import { registerPotentialApi } from './index.js';
import { gatherInputs, type PotentialContext } from './inputs.js';
import { packSeaChart, unpackSeaChart } from './seaChart.js';
import { shoreModel } from './shoreModel.js';

/** The shore adapter against stubbed upstreams: GML, closures and river mouths to a surface. */

const CELL: Cell = { z: 11, x: 1053, y: 590 };
const RASTER = cellRaster(CELL);
const [W, S, E, N] = RASTER.bounds;
const at = (fx: number, fy: number) => [W + (E - W) * fx, N - (N - S) * fy] as const;

type Box = readonly [number, number, number, number];
const corners = ([x0, y0, x1, y1]: Box) =>
  [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)] as const;
const ringGml = (box: Box) =>
  `<gml:LinearRing><gml:posList>${corners(box)
    .map((p) => p.join(' '))
    .join(' ')}</gml:posList></gml:LinearRing>`;
const area = (type: string, box: Box, extra = '') =>
  `<wfs:member><app:${type}><gml:exterior>${ringGml(box)}</gml:exterior>${extra}</app:${type}></wfs:member>`;
const depth = (box: Box, min: number, max: number) =>
  area(
    'Dybdeareal',
    box,
    `<app:minimumsdybde>${min}.0</app:minimumsdybde><app:maksimumsdybde>${max}.0</app:maksimumsdybde>`,
  );

/** Land in the west to x = 0.5, then a shelf that is steep between y = 0.45 and 0.55. */
const CHART: Record<string, string[]> = {
  Dybdeareal: [
    depth([0.5, 0, 0.51, 0.45], 0, 5),
    depth([0.5, 0.55, 0.51, 1], 0, 5),
    depth([0.51, 0, 0.8, 0.45], 5, 10),
    depth([0.51, 0.55, 0.8, 1], 5, 10),
    depth([0.5, 0.45, 0.502, 0.55], 0, 5),
    depth([0.502, 0.45, 0.504, 0.55], 5, 20),
    depth([0.504, 0.45, 0.8, 0.55], 20, 50),
  ],
  Tørrfall: [],
  Landareal: [area('Landareal', [0, 0, 0.5, 1])],
  Skjær: [
    `<wfs:member><app:Skjær><gml:Point><gml:pos>${at(0.7, 0.2).join(' ')}</gml:pos>\n </gml:Point></app:Skjær></wfs:member>`,
  ],
};

const polygon = (box: Box, properties: object) => ({
  type: 'Feature',
  geometry: { type: 'Polygon', coordinates: [corners(box)] },
  properties,
});

interface Stub {
  closures?: Record<number, unknown[]>;
  anadromous?: unknown[];
  chart?: Record<string, string[]>;
  fail?: string;
  truncate?: boolean;
}

function upstream(over: Stub = {}) {
  return vi.fn<typeof fetch>().mockImplementation(async (input) => {
    const url = new URL(String(input));
    if (over.fail && url.href.includes(over.fail)) return new Response('no', { status: 503 });
    if (url.pathname.endsWith('wfs.dybdedata')) {
      const type = url.searchParams.get('typeNames')!.slice(4);
      const members = (over.chart ?? CHART)[type]!.join('');
      const body = Buffer.from(
        `<wfs:FeatureCollection numberReturned="0">${members}${over.truncate ? '' : '</wfs:FeatureCollection>'}`,
      );
      // Small, awkward chunks: a feature or a letter may be split anywhere.
      return new Response(
        new ReadableStream({
          start(controller) {
            for (let i = 0; i < body.length; i += 97) controller.enqueue(body.subarray(i, i + 97));
            controller.close();
          },
        }),
      );
    }
    const closure = /Fiskerireguleringer\/MapServer\/(\d+)/.exec(url.href)?.[1];
    const features = closure
      ? (over.closures?.[Number(closure)] ?? [])
      : url.href.includes('anadrome')
        ? (over.anadromous ?? [])
        : [];
    return Response.json({ type: 'FeatureCollection', features });
  });
}

let dir: string;
let runs = 0;
const context = (over: Stub = {}): PotentialContext => ({
  fetchImpl: upstream(over),
  cacheDir: path.join(dir, `cache-${runs++}`),
  userAgent: 'atlas-test',
  record: () => {},
  log: { warn: () => {} },
});

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'atlas-shore-'));
});
afterEach(async () => {
  vi.useRealTimers();
  await rm(dir, { recursive: true, force: true });
});

/** Derive, then ask the API the way a tap does. */
async function explainer(target: string, over: Stub = {}) {
  const dataDir = path.join(dir, `data-${runs}`);
  const { manifest } = await deriveCell(dataDir, shoreModel, target, CELL, context(over));
  const app = Fastify();
  await registerPotentialApi(app, {
    dataDir,
    cacheDir: path.join(dir, 'api'),
    fetchImpl: upstream(over),
    userAgent: 'atlas-test',
    models: [shoreModel],
  });
  const tap = async (fx: number, fy: number) => {
    const [lng, lat] = at(fx, fy);
    const res = await app.inject(
      `/api/potential/shore-fishing/${target}/explain?lat=${lat}&lng=${lng}`,
    );
    return res.json() as PotentialExplainResponse;
  };
  return { manifest, app, tap };
}

describe('sea chart', () => {
  it('reads land, depth and rocks from a stream and survives its cache', async () => {
    const { seaChart } = await gatherInputs(RASTER, { seaChart: true }, context());
    const pixel = (fx: number, fy: number) => {
      const inner = RASTER.size - 2 * RASTER.pad;
      return (
        Math.floor(RASTER.pad + fy * inner) * RASTER.size + Math.floor(RASTER.pad + fx * inner)
      );
    };
    const chart = seaChart!;
    expect(chart).toMatchObject({ areas: 7, land: 1 });
    expect(chart.kind[pixel(0.25, 0.5)]).toBe(1);
    expect(chart.minM[pixel(0.65, 0.5)]).toBe(20);
    expect(chart.maxM[pixel(0.65, 0.2)]).toBe(10);
    expect(chart.kind.filter((k) => k === 4)).toHaveLength(1);
    expect(unpackSeaChart(packSeaChart(chart), RASTER)).toEqual(chart);
  });

  it('refuses an answer that stops half-way', async () => {
    const { records } = await gatherInputs(RASTER, { seaChart: true }, context({ truncate: true }));
    expect(records.find((r) => r.id === 'seaChart')!.ok).toBe(false);
  });
});

describe('shore model', () => {
  it('ranks the steep stretch, says where to cast, and why the rest is blank', async () => {
    const { app, tap, manifest } = await explainer('lyr');
    expect(manifest.contrast.standout).toBe(true);
    const steep = await tap(0.503, 0.5);
    expect(steep.score).toBeGreaterThan(80);
    expect(steep.summary).toMatch(/Cast \S*east\S*: about \d+ m deep within 60 m\./);
    expect((await tap(0.65, 0.5)).unscored).toMatchObject({ key: 'out-of-reach' });
    const land = await tap(0.25, 0.5);
    expect(land.band).toBeNull();
    expect(land.unscored).toBeUndefined();

    const res = await app.inject(
      `/api/potential/shore-fishing/lyr/spots?bbox=${[W, S, E, N].join(',')}`,
    );
    const { spots } = res.json() as { spots: { position: { lat: number; lng: number } }[] };
    expect(spots.length).toBeGreaterThan(0);
    const [, top] = at(0, 0.44);
    const [, bottom] = at(0, 0.56);
    expect(spots[0]!.position.lat).toBeLessThan(top);
    expect(spots[0]!.position.lat).toBeGreaterThan(bottom);
    await app.close();
  });

  it('keeps cod out of a cod ban drawn short of land, and leaves pollack in', async () => {
    // The register's edge stops 40 m or so off the shoreline.
    const closures = { 8: [polygon([0.504, 0, 1, 1], { navn: 'Oslofjorden' })] };
    const cod = await explainer('torsk', { closures });
    expect((await cod.tap(0.502, 0.5)).unscored).toMatchObject({ key: 'closed-cod' });
    expect(cod.manifest.notes[0]).toMatch(/Cod fishing is banned all year in Oslofjorden/);
    expect(cod.manifest.contrast.standout).toBe(false);
    const pollack = await explainer('lyr', { closures });
    expect((await pollack.tap(0.502, 0.5)).band).not.toBeNull();
    await Promise.all([cod.app.close(), pollack.app.close()]);
  });

  it('closes spawning grounds in season, warns before it, and expires at the change', async () => {
    const closures = { 16: [polygon([0.4, 0, 1, 1], { navn: 'Testgrunnen' })] };
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 1, 10) });
    const { manifest: closed } = await deriveCell(
      dir,
      shoreModel,
      'sei',
      CELL,
      context({ closures }),
    );
    expect(closed.notes.join(' ')).toMatch(/Testgrunnen is a cod spawning ground, closed/);
    expect(closed.contrast.standout).toBe(false);
    const { manifest: trout } = await deriveCell(
      dir,
      shoreModel,
      'sjoorret-sjo',
      CELL,
      context({ closures }),
    );
    expect(trout.notes.join(' ')).not.toMatch(/Testgrunnen/);

    vi.setSystemTime(Date.UTC(2026, 11, 29));
    const { manifest: open } = await deriveCell(
      dir,
      shoreModel,
      'sei',
      CELL,
      context({ closures }),
    );
    expect(open.contrast.standout).toBe(true);
    expect(open.notes.join(' ')).toMatch(/close from 1 January to 30 April: Testgrunnen/);
    // Midnight in Norway, not on the server's UTC clock.
    expect(open.validUntil).toBe(Date.parse('2027-01-01T00:00+01:00'));
    const due = (now: number) => repairVerdict(open, () => 'ok', now).repair;
    expect(due(Date.UTC(2026, 11, 31))).toBe(false);
    expect(due(Date.UTC(2027, 0, 2))).toBe(true);
  });

  it('leaves the mouth of a sea trout river out', async () => {
    const river = {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: [at(0.3, 0.2), at(0.4, 0.2), at(0.4999, 0.2)] },
      properties: { elvenavn: 'Testelva' },
    };
    const { app, tap } = await explainer('sjoorret-sjo', { anadromous: [river] });
    expect((await tap(0.503, 0.2)).unscored).toMatchObject({ key: 'river-mouth' });
    expect((await tap(0.503, 0.3)).band).not.toBeNull();
    await app.close();
  });

  it('says there is no coast inland', async () => {
    const chart = { Dybdeareal: [], Tørrfall: [], Landareal: [], Skjær: [] };
    const { app, tap, manifest } = await explainer('lyr', { chart });
    expect(manifest.notes).toEqual(['The sea chart shows no coast in this area.']);
    expect((await tap(0.5, 0.5)).unscored).toBeUndefined();
    await app.close();
  });

  it('derives nothing rather than a surface that forgot a closure', async () => {
    for (const fail of ['Fiskerireguleringer', 'wfs.dybdedata', 'anadrome']) {
      await expect(deriveCell(dir, shoreModel, 'sei', CELL, context({ fail }))).rejects.toThrow(
        /did not answer/,
      );
    }
  });
});
