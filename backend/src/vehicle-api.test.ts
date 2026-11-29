import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from './app.js';

let apps: FastifyInstance[] = [];
let dirs: string[] = [];

afterEach(async () => {
  for (const app of apps) await app.close();
  for (const dir of dirs) await rm(dir, { recursive: true, force: true });
  apps = [];
  dirs = [];
});

/** A trimmed register answer for one electric car (shape probed 2026-11-29). */
const golf = {
  kjoretoydataListe: [
    {
      kjoretoyId: { kjennemerke: 'EV 12345', understellsnummer: 'NOT-FORWARDED' },
      registrering: { registreringsstatus: { kodeVerdi: 'REGISTRERT' } },
      godkjenning: {
        tekniskGodkjenning: {
          tekniskeData: {
            dimensjoner: { bredde: 1799, hoyde: 1450, lengde: 4270 },
            vekter: { tillattTotalvekt: 2020 },
            generelt: {
              merke: [{ merke: 'VOLKSWAGEN' }],
              handelsbetegnelse: ['GOLF'],
              tekniskKode: { kodeVerdi: 'M1' },
            },
            miljodata: {
              miljoOgdrivstoffGruppe: [{ drivstoffKodeMiljodata: { kodeNavn: 'Elektrisk' } }],
            },
            motorOgDrivverk: { maksimumHastighet: [150] },
          },
        },
      },
    },
  ],
};

async function boot(fetchImpl: typeof fetch, apiKey: string | undefined = 'test-key') {
  const dataDir = await mkdtemp(path.join(tmpdir(), 'atlas-vehicle-'));
  dirs.push(dataDir);
  const app = await buildApp({ dataDir, vehicleApi: { apiKey: apiKey ?? '', fetchImpl } });
  apps.push(app);
  return app;
}

describe('/api/vehicle/lookup', () => {
  it('returns the parsed record and sends the key only upstream', async () => {
    const fetchImpl = vi.fn(async () => Response.json(golf));
    const app = await boot(fetchImpl as unknown as typeof fetch);
    const res = await app.inject({ url: '/api/vehicle/lookup?plate=ev%2012345' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.vehicle).toMatchObject({
      plate: 'EV 12345',
      heightM: 1.45,
      toll: { fuel: 'electric' },
    });
    expect(JSON.stringify(body)).not.toContain('NOT-FORWARDED');
    expect(JSON.stringify(body)).not.toContain('test-key');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain('kjennemerke=EV12345');
    expect((init.headers as Record<string, string>)['SVV-Authorization']).toBe('Apikey test-key');
  });

  it('caches by plate so a second lookup costs no upstream call', async () => {
    const fetchImpl = vi.fn(async () => Response.json(golf));
    const app = await boot(fetchImpl as unknown as typeof fetch);
    await app.inject({ url: '/api/vehicle/lookup?plate=EV12345' });
    await app.inject({ url: '/api/vehicle/lookup?plate=ev 12345' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('answers 404 for an unknown plate (the register says 204)', async () => {
    const app = await boot((async () => new Response(null, { status: 204 })) as typeof fetch);
    const res = await app.inject({ url: '/api/vehicle/lookup?plate=ZZ00001' });
    expect(res.statusCode).toBe(404);
  });

  it('rejects something that is not a plate without calling upstream', async () => {
    const fetchImpl = vi.fn();
    const app = await boot(fetchImpl as unknown as typeof fetch);
    const res = await app.inject({ url: '/api/vehicle/lookup?plate=%3Cscript%3E' });
    expect(res.statusCode).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('answers 503 when no key is configured', async () => {
    const app = await boot(vi.fn() as unknown as typeof fetch, '');
    const res = await app.inject({ url: '/api/vehicle/lookup?plate=EV12345' });
    expect(res.statusCode).toBe(503);
  });

  it('answers 502 when the register fails, then backs off', async () => {
    const fetchImpl = vi.fn(async () => new Response('down', { status: 500 }));
    const app = await boot(fetchImpl as unknown as typeof fetch);
    expect((await app.inject({ url: '/api/vehicle/lookup?plate=AB1234' })).statusCode).toBe(502);
    const second = await app.inject({ url: '/api/vehicle/lookup?plate=AB1235' });
    expect(second.statusCode).toBe(503);
    expect(second.headers['retry-after']).toBeDefined();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});
