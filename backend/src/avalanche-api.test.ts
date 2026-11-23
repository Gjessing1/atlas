import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { avalancheDangerLayerMeta, registerAvalancheApi } from './avalanche-api.js';
import { StatusRegistry } from './status.js';

const REGIONS = [
  { Id: 3011, Name: 'Tromsø', TypeName: 'A', Polygon: ['69.9,18.4 69.9,19.6 69.4,19.6 69.4,18.4'] },
];
const SUMMARY = [
  {
    Id: 3011,
    AvalancheWarningList: [
      { DangerLevel: '3', ValidFrom: '2026-02-15T00:00:00', MainText: 'Avoid steep slopes.' },
    ],
  },
];

function upstream(fail = () => false) {
  return vi.fn(async (input: string | URL | Request) => {
    const url = String(input);
    if (fail()) return new Response('down', { status: 503 });
    if (url.endsWith('/Region')) return Response.json(REGIONS);
    if (url.includes('/RegionSummary/Detail/2/')) return Response.json(SUMMARY);
    return new Response('?', { status: 404 });
  });
}

async function app(fetchImpl: typeof fetch, now: () => number, status?: StatusRegistry) {
  const server = Fastify();
  registerAvalancheApi(server, { fetchImpl, now, status });
  await server.ready();
  return server;
}

describe('avalanche danger API', () => {
  it('is a Norway vector row offered in Ski and Hike', () => {
    expect(avalancheDangerLayerMeta()).toMatchObject({
      id: 'avalanche-danger',
      vector: true,
      profiles: ['ski', 'hiking'],
    });
  });

  it('asks for the Norwegian day and the next, and caches both calls', async () => {
    const fetchImpl = upstream();
    // 23:30 UTC on 14 Feb is 15 Feb in Norway.
    let now = Date.parse('2026-02-14T23:30:00Z');
    const server = await app(fetchImpl as unknown as typeof fetch, () => now);
    const res = await server.inject('/api/overlay/avalanche-danger/features');
    expect(res.statusCode).toBe(200);
    const urls = fetchImpl.mock.calls.map(([url]) => String(url));
    expect(urls.some((u) => u.endsWith('/RegionSummary/Detail/2/2026-02-15/2026-02-16'))).toBe(
      true,
    );
    const badge = res
      .json()
      .features.find((f: { properties: { badge?: true } }) => f.properties.badge);
    expect(badge.properties).toMatchObject({ name: 'Tromsø', level: 3, day: '2026-02-15' });

    now += 5 * 60_000;
    await server.inject('/api/overlay/avalanche-danger/features');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    await server.close();
  });

  it('keeps serving the last good answer when Varsom goes down, and says so', async () => {
    let down = false;
    const fetchImpl = upstream(() => down);
    let now = Date.parse('2026-02-15T10:00:00Z');
    const status = new StatusRegistry();
    const server = await app(fetchImpl as unknown as typeof fetch, () => now, status);
    expect((await server.inject('/api/overlay/avalanche-danger/features')).statusCode).toBe(200);
    down = true;
    now += 20 * 60_000;
    const stale = await server.inject('/api/overlay/avalanche-danger/features');
    expect(stale.statusCode).toBe(200);
    expect(stale.json().features.length).toBeGreaterThan(0);
    const probe = status.toStatus().find((p) => p.id === 'varsom');
    expect(probe?.lastFailure).not.toBeNull();
    expect(probe?.message).toMatch(/last good copy/);
    await server.close();
  });

  it('answers 502 when Varsom has never answered', async () => {
    const server = await app(upstream(() => true) as unknown as typeof fetch, () =>
      Date.parse('2026-02-15T10:00:00Z'),
    );
    expect((await server.inject('/api/overlay/avalanche-danger/features')).statusCode).toBe(502);
    await server.close();
  });
});
