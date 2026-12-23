import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { parseShoreTides, registerShoreConditions } from './shore.js';

const forecast = `<tide><locationdata>
  <location name="Viker" code="VIK" delay="10" factor="1.01"/>
  <reflevelcode>CD</reflevelcode>
  <data type="prediction" unit="cm">
    <waterlevel value="76.9" time="2026-12-08T03:20:00+00:00" flag="high"/>
    <waterlevel time="2026-12-08T09:49:00+01:00" value="56.1" flag="low"/>
    <waterlevel value="88" time="2026-12-08T11:00:00+00:00" flag="forecast"/>
    <waterlevel value="90" time="2026-12-08T16:00:00" flag="high"/>
  </data>
</locationdata></tide>`;

describe('shore conditions', () => {
  it('uses high/low predictions relative to chart datum with explicit offsets', () => {
    expect(parseShoreTides(forecast)).toEqual({
      station: 'Viker',
      events: [
        { kind: 'high', at: Date.parse('2026-12-08T03:20:00Z'), heightCm: 76.9 },
        { kind: 'low', at: Date.parse('2026-12-08T08:49:00Z'), heightCm: 56.1 },
      ],
    });
    expect(parseShoreTides(forecast.replace('>CD<', '>MSL<'))).toBeNull();
    expect(parseShoreTides('<error>Unknown location</error>')).toBeNull();
  });

  it('asks for the position it was given and refuses one that is not a position', async () => {
    const app = Fastify();
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => new Response(forecast));
    const now = Date.parse('2026-12-08T02:00:00Z');
    registerShoreConditions(app, { fetchImpl, now: () => now, userAgent: 'test' });
    try {
      const url = '/api/potential/shore/conditions';
      const answer = await app.inject(`${url}?lat=68.2&lng=14.5`);
      expect(answer.json().tides.station).toBe('Viker');
      expect(answer.json()).not.toHaveProperty('walks');
      const asked = new URL(String(fetchImpl.mock.calls[0]![0])).searchParams;
      expect([asked.get('lat'), asked.get('lon')]).toEqual(['68.2', '14.5']);
      // Yesterday is included: the tide running now started at a turn already past.
      expect(asked.get('fromtime')).toBe('2026-12-07T00:00');
      await app.inject(`${url}?lat=68.2004&lng=14.5004`);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      await app.inject(`${url}?lat=60.4&lng=5.2`);
      expect(fetchImpl).toHaveBeenCalledTimes(2);
      for (const bad of ['?lat=68.2', '?lat=&lng=', '?lat=99&lng=5', '?lat=a&lng=5']) {
        expect((await app.inject(url + bad)).statusCode).toBe(400);
      }
    } finally {
      await app.close();
    }
  });

  it('shares one prediction request across clients and falls back after refresh errors', async () => {
    const app = Fastify();
    let now = Date.parse('2026-12-08T02:00:00Z');
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(forecast))
      .mockRejectedValueOnce(new Error('offline'));
    registerShoreConditions(app, { fetchImpl, now: () => now, userAgent: 'test' });
    try {
      const results = await Promise.all(
        [1, 2].map(() => app.inject('/api/potential/shore/conditions')),
      );
      for (const result of results) {
        expect(result.statusCode).toBe(200);
        expect(result.json().tides.station).toBe('Viker');
        // Older bundles look their sites up in this.
        expect(result.json().walks).toEqual({});
      }
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      now += 21 * 60_000;
      expect((await app.inject('/api/potential/shore/conditions')).json().tides).toBeNull();
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      await app.close();
    }
  });
});
