import type { OceanForecast } from '@atlas/conditions';
import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { normaliseOcean, registerOceanApi } from './ocean-api.js';
import { UpstreamGate } from './upstream.js';

const SEA = {
  geometry: { coordinates: [10.62, 59.41] },
  properties: {
    meta: { updated_at: '2026-12-24T06:00:00Z' },
    timeseries: [
      {
        time: '2026-12-24T07:00:00Z',
        data: {
          instant: {
            details: {
              sea_surface_wave_height: 0.8,
              sea_surface_wave_from_direction: 190.1,
              sea_water_speed: 0.2,
              sea_water_to_direction: 12,
            },
          },
        },
      },
    ],
  },
};
const LAND = { properties: { meta: { error: 'No data found for location' }, timeseries: [] } };

const apps: { close: () => Promise<unknown> }[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((app) => app.close()));
});
const serve = (body: unknown, status = 200) => {
  const fetchImpl = vi.fn(async () => new Response(JSON.stringify(body), { status }));
  const app = Fastify();
  apps.push(app);
  registerOceanApi(app, {
    fetchImpl: fetchImpl as unknown as typeof fetch,
    userAgent: 'test-client',
    gate: new UpstreamGate(),
    report: () => {},
  });
  return { app, fetchImpl };
};

describe('normaliseOcean', () => {
  it('leaves a value the model lacks empty', () => {
    expect(normaliseOcean(59.4, 10.6, SEA).series[0]).toEqual({
      time: '2026-12-24T07:00:00Z',
      waveHeight: 0.8,
      waveFromDir: 190.1,
      currentSpeed: 0.2,
      currentToDir: 12,
      waterTemp: null,
    });
  });

  it('tells "no sea here" from a broken answer', () => {
    expect(normaliseOcean(60, 9, LAND)).toMatchObject({ series: [], gridLat: null });
    expect(() => normaliseOcean(60, 9, { properties: { timeseries: [] } })).toThrow();
  });
});

describe('GET /api/weather/ocean', () => {
  it('asks once for neighbours in the same hundredth of a degree', async () => {
    const { app, fetchImpl } = serve(SEA);
    const first = await app.inject('/api/weather/ocean?lat=59.4012&lon=10.6001');
    await app.inject('/api/weather/ocean?lat=59.3999&lon=10.5999');
    expect(first.json<OceanForecast>()).toMatchObject({ lat: 59.4, lon: 10.6, gridLat: 59.41 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('answers land with an empty series, and a broken service with an error', async () => {
    const land = await serve(LAND).app.inject('/api/weather/ocean?lat=60&lon=9');
    expect(land.statusCode).toBe(200);
    expect(land.json<OceanForecast>().series).toEqual([]);
    const broken = await serve({}, 500).app.inject('/api/weather/ocean?lat=60&lon=9');
    expect(broken.statusCode).toBeGreaterThanOrEqual(500);
  });

  it('refuses a place that is none', async () => {
    const { app } = serve(SEA);
    for (const query of ['', '?lat=x&lon=1', '?lat=95&lon=1']) {
      expect((await app.inject(`/api/weather/ocean${query}`)).statusCode).toBe(400);
    }
  });
});
