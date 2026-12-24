import { mkdtemp, rm } from 'node:fs/promises';
import { createServer, type AddressInfo, type Server, type Socket } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  inRings,
  speedLimitCellOf,
  speedLimitRing,
  type SeaMark,
  type SeaNotice,
  type SeaNoticesResponse,
  type SeaSpeedLimitCell,
  type ShipsResponse,
} from '@atlas/core';
import Fastify from 'fastify';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { UpstreamGate } from '../upstream.js';
import { SeaDataset } from './dataset.js';
import { lightReports, registerSeaApi } from './sea-api.js';
import { cutIntoCells, parseSpeedLimit } from './sources.js';

const NOW = Date.UTC(2026, 11, 24, 12);
let dir: string;
const cleanups: (() => Promise<unknown> | void)[] = [];
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'sea-'));
});
afterEach(async () => {
  // Last opened, first closed: the stream server waits for its reader to hang up.
  for (const clean of cleanups.splice(0).reverse()) await clean();
  await rm(dir, { recursive: true, force: true });
});

// --- Fixtures --------------------------------------------------------------

/** A square of `d` degrees round a point, corners as the WFS writes them: "lat lng". */
const posList = (lat: number, lng: number, d: number) =>
  [[-d, -d], [-d, d], [d, d], [d, -d], [-d, -d]].map(([a, b]) => `${lat + a!} ${lng + b!}`).join(' '); // prettier-ignore
const member = (id: number, knots: string, rings: string[]) =>
  `<wfs:member><ms:layer_754 gml:id="layer_754.${id}"><ms:hastighet>${knots}</ms:hastighet>
  <ms:periodegyldigfra>01.05</ms:periodegyldigfra><ms:periodegyldigtil>20.08</ms:periodegyldigtil>
  <ms:forskriftnavn>Forskrift om fart &amp; ferdsel</ms:forskriftnavn>
  <ms:forskriftlenke>https://lovdata.no/x</ms:forskriftlenke>
  <gml:Polygon gml:id="p"><gml:exterior>${rings.map((r) => `<gml:posList srsDimension="2">${r}</gml:posList>`).join('')}</gml:exterior></gml:Polygon>
  </ms:layer_754></wfs:member>`;

const efsFeature = (id: number) => ({
  geometry: { type: 'MultiPoint', coordinates: [[10.6, 59.4]] },
  properties: {
    notice_id: id,
    active: true,
    full_text: `${id}. * (T) Oslo. Cable work. Work on a cable.`,
    header_eng: '* (T) Oslo. Cable work.',
    efs_release_date: '2026-12-01',
  },
});
const NAVCO = `<table><tr><td>2026</td><td>507</td><td>22.12.2026 15:50 UTC</td><td>GRIP FYR</td><td>GRIP LIGHTHOUSE 63-14.03N 007-36.55E IS UNLIT.</td></tr></table>`;

const json = (body: unknown) => new Response(JSON.stringify(body));
type Answers = Partial<Record<'efs' | 'corrections' | 'navco' | 'limits', () => Response>>;
const upstream = (answers: Answers = {}) =>
  vi.fn(async (url: string | URL | Request) => {
    const href = String(url);
    if (href.includes('NavcoReport')) return (answers.navco ?? (() => new Response(NAVCO)))();
    if (href.includes('chart_corrections')) {
      return (answers.corrections ?? (() => json({ features: Array.from({ length: 250 }, (_, i) => efsFeature(9000 + i)) })))(); // prettier-ignore
    }
    if (href.includes('efs.api')) {
      if (answers.efs) return answers.efs();
      const n = href.includes('temporary') ? 50 : href.includes('preliminary') ? 12 : 0;
      const base = href.includes('temporary') ? 1000 : 2000;
      return json({ features: Array.from({ length: n }, (_, i) => efsFeature(base + i)) });
    }
    if (href.includes('layer_754') && answers.limits) return answers.limits();
    throw new Error(`unexpected ${href}`);
  });

const serve = async (fetchImpl: ReturnType<typeof upstream>, ships = {}) => {
  const app = Fastify();
  registerSeaApi(app, {
    dataDir: dir,
    fetchImpl: fetchImpl as unknown as typeof fetch,
    now: () => NOW,
    pageGapMs: 0,
    warm: false,
    ships,
  });
  cleanups.push(() => app.close());
  await app.ready();
  return app;
};

// --- Tests -----------------------------------------------------------------

describe('notices', () => {
  it('serves every source with the day it was read', async () => {
    const app = await serve(upstream());
    const res = await app.inject('/api/sea/notices');
    const body = res.json<SeaNoticesResponse>();
    expect(body.notices.filter((n) => n.kind === 'warning').map((n) => n.id)).toEqual(['navco-507/2026']); // prettier-ignore
    expect(body.notices.filter((n) => n.kind === 'temporary')).toHaveLength(50);
    expect(body.sources.map((s) => s.asOf)).toEqual([NOW, NOW, NOW]);
  });

  it('names the source that failed beside what the others said', async () => {
    const app = await serve(upstream({ navco: () => new Response('<p>Under maintenance</p>') }));
    const body = (await app.inject('/api/sea/notices')).json<SeaNoticesResponse>();
    expect(body.notices.some((n) => n.kind === 'temporary')).toBe(true);
    expect(body.sources[0]).toEqual({ name: 'Kystverket warnings', asOf: null });
  });

  it('does not take a nearly empty register for a quiet coast', async () => {
    const app = await serve(upstream({ efs: () => json({ features: [efsFeature(1)] }) }));
    const body = (await app.inject('/api/sea/notices')).json<SeaNoticesResponse>();
    expect(body.sources[1]!.asOf).toBeNull();
  });

  it('fails when nobody answers', async () => {
    const down = () => new Response('', { status: 503 });
    const app = await serve(upstream({ navco: down, efs: down, corrections: down }));
    expect((await app.inject('/api/sea/notices')).statusCode).toBeGreaterThanOrEqual(500);
  });
});

describe('speed limits', () => {
  const at = { lat: 59.4, lng: 10.6 };

  it('reads an area with its hole and cuts it into the cells it touches', () => {
    const area = parseSpeedLimit(member(1, '5', [posList(at.lat, at.lng, 0.1), posList(at.lat, at.lng, 0.01)]))!; // prettier-ignore
    expect(area).toMatchObject({
      knots: 5,
      from: '01.05',
      regulation: 'Forskrift om fart & ferdsel',
      url: 'https://lovdata.no/x',
    });
    const cells = new Map(cutIntoCells(area));
    expect(cells.size).toBeGreaterThan(1);
    const { x, y } = speedLimitCellOf({ lat: at.lat + 0.05, lng: at.lng });
    const mine = cells.get(`${x}/${y}`)!.polygons.map((rings) => rings.map(speedLimitRing));
    expect(mine.some((rings) => inRings({ lat: at.lat + 0.05, lng: at.lng }, rings))).toBe(true);
    const here = speedLimitCellOf(at);
    const hole = cells.get(`${here.x}/${here.y}`)!.polygons.map((r) => r.map(speedLimitRing));
    expect(hole.some((rings) => inRings(at, rings))).toBe(false);
  });

  it('takes 0 knots for "not stated"', () => {
    expect(parseSpeedLimit(member(1, '0', [posList(59, 10, 0.1)]))!.knots).toBeNull();
    expect(parseSpeedLimit('<nothing/>')).toBeNull();
  });

  it('serves a cell, an empty one where nothing is registered, and no made-up ones', async () => {
    let page = 0;
    const limits = () => {
      const n = page++ < 20 ? 10 : 0;
      return new Response(
        `<x>${Array.from({ length: n }, (_, i) => member(page * 10 + i, '5', [posList(at.lat, at.lng, 0.01)])).join('')}</x>`,
      );
    };
    const app = await serve(upstream({ limits }));
    const { x, y } = speedLimitCellOf(at);
    const cell = (await app.inject(`/api/sea/speed-limits/${x}/${y}`)).json<SeaSpeedLimitCell>();
    expect(cell).toMatchObject({ x, y, asOf: '2026-12-24' });
    expect(cell.areas).toHaveLength(200);
    const empty = await app.inject(`/api/sea/speed-limits/${x + 3}/${y}`);
    expect(empty.json<SeaSpeedLimitCell>().areas).toEqual([]);
    expect((await app.inject('/api/sea/speed-limits/2048/0')).statusCode).toBe(400);
    expect((await app.inject('/api/sea/speed-limits/a/0')).statusCode).toBe(400);
  });
});

describe('SeaDataset', () => {
  const make = (load: () => Promise<string>, clock: { now: number }) =>
    new SeaDataset<string>({
      name: 'x',
      dir,
      version: 1,
      ttlMs: 1000,
      overdueMs: 5000,
      gate: new UpstreamGate({ baseBackoffMs: 0 }),
      load,
      now: () => clock.now,
    });

  it('keeps its copy over a restart, dated the day it was read', async () => {
    const clock = { now: 100 };
    await make(async () => 'one', clock).get();
    const load = vi.fn(async () => 'two');
    clock.now = 600;
    expect(await make(load, clock).get()).toEqual({ data: 'one', asOf: 100 });
    expect(load).not.toHaveBeenCalled();
  });

  it('serves the old copy while a new one is fetched, and when that fails', async () => {
    const clock = { now: 0 };
    const load = vi.fn(async () => 'one');
    const set = make(load, clock);
    await set.get();
    load.mockImplementation(async () => 'two');
    clock.now = 2000;
    expect((await set.get()).data).toBe('one');
    await vi.waitFor(async () => expect((await set.get()).data).toBe('two'));
    load.mockImplementation(async () => {
      throw new Error('down');
    });
    clock.now = 9000;
    expect(await set.get()).toEqual({ data: 'two', asOf: 2000 });
  });
});

describe('lightReports', () => {
  const light = (id: string, lat: number, number?: string): SeaMark => ({
    id,
    at: { lat, lng: 10 },
    kind: 'light',
    type: 'light',
    name: id,
    color: '',
    ring: '',
    ...(number ? { number } : {}),
  });
  const unlit = (text: string): SeaNotice => ({
    id: 'n',
    kind: 'warning',
    title: 't',
    text,
    ref: 'Navco 1/26',
    publishedAt: Date.UTC(2026, 11, 22, 12),
    geometry: { type: 'MultiPoint', coordinates: [[10, 59]] },
  });

  it('marks the nearest light, or the one whose number the notice gives', () => {
    const lights = [light('near', 59.0002), light('numbered', 59.005, '353500'), light('far', 59.02)]; // prettier-ignore
    expect([...lightReports(lights, [unlit('X IS UNLIT')], NOW)]).toEqual([
      ['near', { text: 'Unlit · Navco 1/26, 22 Dec 2026' }],
    ]);
    expect([...lightReports(lights, [unlit('353500 X IS UNLIT')], NOW).keys()]).toEqual(['numbered']); // prettier-ignore
    expect(lightReports([light('far', 59.005)], [unlit('X IS UNLIT')], NOW).size).toBe(0);
    expect(lightReports(lights, [unlit('WRECK')], NOW).size).toBe(0);
  });
});

describe('ships', () => {
  const POSITION = '!AIVDM,1,1,,B,177KQJ5000G?tO`K>RA1wUbN0TKH,0*5C\r\n';
  const stream = async (onConnect: Parameters<typeof createServer>[1]): Promise<Server> => {
    const server = createServer(onConnect as never);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    cleanups.push(() => new Promise<void>((resolve) => void server.close(() => resolve())));
    return server;
  };

  it('opens the stream when somebody looks, and answers for their box', async () => {
    let connections = 0;
    const server = await stream(((socket: Socket) => {
      connections++;
      socket.on('error', () => {});
      // Split mid-sentence, as TCP does.
      socket.write(POSITION.slice(0, 20));
      setTimeout(() => socket.write(POSITION.slice(20)), 20);
    }) as never);
    const { port } = server.address() as AddressInfo;
    const app = await serve(upstream(), { host: '127.0.0.1', port, now: () => Date.now() });
    expect(connections).toBe(0);
    const res = await app.inject('/api/overlay/ship-traffic/features?bbox=-123,47,-122,48');
    expect(connections).toBe(1);
    const body = res.json<ShipsResponse>();
    expect(body.features.map((f) => f.properties.mmsi)).toEqual([477553000]);
    expect(body.listeningSince).not.toBeNull();
    const elsewhere = await app.inject('/api/overlay/ship-traffic/features?bbox=9,59,10,60');
    expect(elsewhere.json<ShipsResponse>().features).toEqual([]);
    expect((await app.inject('/api/overlay/ship-traffic/features?bbox=1,2')).statusCode).toBe(400);
  }, 15_000);
});
