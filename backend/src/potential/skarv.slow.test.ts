import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { PotentialExplainResponse } from '@atlas/potential';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cellRaster, type Cell } from './cells.js';
import { deriveCell } from './derive.js';
import { registerPotentialApi } from './index.js';
import type { PotentialContext } from './inputs.js';
import { skarvModel } from './skarv.js';

/** The skarv adapter against stubbed upstreams: chart, reserves and kommune to a surface. */

const CELL: Cell = { z: 11, x: 1053, y: 590 };
const [W, S, E, N] = cellRaster(CELL).bounds;
const at = (fx: number, fy: number) => [W + (E - W) * fx, N - (N - S) * fy] as const;

type Box = readonly [number, number, number, number];
const corners = ([x0, y0, x1, y1]: Box) =>
  [at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1), at(x0, y0)] as const;
const area = (type: string, box: Box, extra = '') =>
  `<wfs:member><app:${type}><gml:exterior><gml:LinearRing><gml:posList>${corners(box)
    .map((p) => p.join(' '))
    .join(' ')}</gml:posList></gml:LinearRing></gml:exterior>${extra}</app:${type}></wfs:member>`;

/** Mainland in the west, and an islet with 5-10 m of water around it. */
const ISLET: Box = [0.7, 0.3, 0.703, 0.303];
const CHART: Record<string, string> = {
  Dybdeareal: area(
    'Dybdeareal',
    [0.4, 0, 0.9, 1],
    '<app:minimumsdybde>5.0</app:minimumsdybde><app:maksimumsdybde>10.0</app:maksimumsdybde>',
  ),
  Landareal: area('Landareal', [0, 0, 0.4, 1]) + area('Landareal', ISLET),
};

interface Stub {
  kommune?: string | null;
  protection?: { name: string; kind: string; box: Box }[];
  fail?: string;
}

function upstream({ kommune = '3110', protection = [], fail }: Stub) {
  return vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (fail && url.href.includes(fail)) return new Response('no', { status: 503 });
    if (url.pathname.endsWith('wfs.dybdedata')) {
      const type = url.searchParams.get('typeNames')!.slice(4);
      return new Response(
        `<wfs:FeatureCollection numberReturned="0">${CHART[type] ?? ''}</wfs:FeatureCollection>`,
      );
    }
    if (url.href.includes('kommuneinfo')) {
      return Response.json(kommune ? { kommunenummer: kommune, kommunenavn: 'Hvaler' } : {});
    }
    if (url.href.includes('data.ssb.no')) {
      const codes = JSON.stringify(init?.body ?? '').includes('16.2');
      return Response.json({
        value: [codes ? 320 : 0],
        dimension: {
          Smaviltjakt: { category: { index: { '16.2': 0 } } },
          Tid: { category: { index: { '2024-2025': 0 } } },
        },
      });
    }
    return Response.json({
      type: 'FeatureCollection',
      features: protection.map(({ name, kind, box }) => ({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [corners(box)] },
        properties: { navn: name, verneform: kind, verneforskrift: 'https://lovdata.no/x' },
      })),
    });
  });
}

let dir: string;
let runs = 0;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'atlas-skarv-'));
});
afterEach(() => rm(dir, { recursive: true, force: true }));

async function derive(target: string, over: Stub = {}) {
  const dataDir = path.join(dir, `data-${runs++}`);
  const ctx: PotentialContext = {
    fetchImpl: upstream(over),
    cacheDir: path.join(dir, `cache-${runs}`),
    userAgent: 'atlas-test',
    record: () => {},
    log: { warn: () => {} },
  };
  const { manifest } = await deriveCell(dataDir, skarvModel, target, CELL, ctx);
  const app = Fastify();
  await registerPotentialApi(app, {
    dataDir,
    cacheDir: path.join(dir, 'api'),
    fetchImpl: upstream(over),
    userAgent: 'atlas-test',
    models: [skarvModel],
  });
  const tap = async (fx: number, fy: number) => {
    const [lng, lat] = at(fx, fy);
    const res = await app.inject(`/api/potential/skarv/${target}/explain?lat=${lat}&lng=${lng}`);
    return res.json() as PotentialExplainResponse;
  };
  return { manifest, tap };
}

describe('skarv surface', () => {
  it('ranks the islet first, with the season, the access and the bag beside it', async () => {
    const { manifest, tap } = await derive('storskarv');
    const islet = await tap(0.7045, 0.3015);
    expect(islet.band).toBe('prime');
    expect(islet.summary).not.toMatch(/Cast /);
    const notes = manifest.notes.join('\n');
    expect(manifest.notes[0]).toContain('10 September to 9 November');
    expect(notes).toContain('within 2 km of land');
    expect(notes).toContain('Hvaler reported 320 storskarv');
    expect(manifest.tier).toBe('Excellent');
    expect((await tap(0.8, 0.7)).unscored?.key).toBe('open-water');
  });

  it('ranks nothing inside a reserve and says why, but keeps a landscape area scored', async () => {
    const box: Box = [0.68, 0.28, 0.72, 0.32];
    const reserve = await derive('storskarv', {
      protection: [{ name: 'Fugleholmen', kind: 'Naturreservat', box }],
    });
    expect((await reserve.tap(0.7045, 0.3015)).unscored).toMatchObject({ key: 'reserve' });
    expect((await reserve.tap(0.7015, 0.3015)).unscored?.text).toContain('Fugleholmen');
    expect(reserve.manifest.notes.join('\n')).toContain('Fugleholmen');
    // One well inland is no business of a shore surface.
    const inland = await derive('storskarv', {
      protection: [{ name: 'Granskogen', kind: 'Naturreservat', box: [0.1, 0.1, 0.2, 0.2] }],
    });
    expect(inland.manifest.notes.join('\n')).not.toContain('Granskogen');

    const landscape = await derive('storskarv', {
      protection: [{ name: 'Hvaler', kind: 'Landskapsvernomraade', box }],
    });
    expect((await landscape.tap(0.7045, 0.3015)).band).toBe('prime');
  });

  it('ranks no toppskarv where it is protected', async () => {
    const south = await derive('toppskarv');
    expect(south.manifest.coverage).toBe(0);
    expect(south.manifest.notes[0]).toMatch(/protected here/);
    // No kommune, no season: not a reason to rank it.
    const abroad = await derive('toppskarv', { kommune: null });
    expect(abroad.manifest.coverage).toBe(0);
    const north = await derive('toppskarv', { kommune: '1815' });
    expect(north.manifest.coverage).toBeGreaterThan(0);
    expect(north.manifest.tier).toBeNull();
  });

  it('fails the cell when a source that decides what may be ranked is silent', async () => {
    await expect(derive('storskarv', { fail: '/vern/' })).rejects.toThrow(/did not answer/);
    await expect(derive('toppskarv', { fail: 'kommuneinfo' })).rejects.toThrow(/did not answer/);
    const { manifest } = await derive('storskarv', { fail: 'kommuneinfo' });
    expect(manifest.notes[0]).toMatch(/season here could not be worked out/);
  });
});
