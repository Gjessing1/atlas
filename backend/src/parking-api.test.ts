import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';

import { registerParkingApi } from './parking-api.js';
import { StatusRegistry } from './status.js';

const LIST = [
  {
    id: 32771,
    parkeringstilbyderNavn: 'P-NORGE AS',
    breddegrad: 59.920798,
    lengdegrad: 10.750878,
    deaktivert: null,
    navn: 'Maridalsveien 10',
    adresse: 'Maridalsveien 10',
    postnummer: '0178',
    poststed: 'OSLO',
  },
  {
    // A garage under the same corner, a few metres off.
    id: 40001,
    parkeringstilbyderNavn: 'APCOA NORWAY AS',
    breddegrad: 59.92082,
    lengdegrad: 10.75092,
    deaktivert: null,
    navn: 'Vulkan P-hus',
  },
  {
    // Closed: never drawn, never answered.
    id: 5,
    breddegrad: 59.920798,
    lengdegrad: 10.750878,
    deaktivert: '2024-01-01T00:00:00Z',
    navn: 'Gone',
  },
  { id: 'bad', breddegrad: 'x' },
];

const DETAIL = {
  id: 32771,
  aktivVersjon: {
    antallAvgiftsbelagtePlasser: 7,
    antallAvgiftsfriePlasser: 3,
    antallLadeplasser: 0,
    antallForflytningshemmede: 1,
    typeParkeringsomrade: 'LANGS_KJOREBANE',
    innfartsparkering: 'NEI',
  },
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const registerFetch = (detail: (id: string) => Response = () => json(DETAIL)) =>
  vi.fn(async (url: string | URL | Request) => {
    const href = String(url);
    if (href.endsWith('/parkeringsomraade?datafelter=kart')) return json(LIST);
    const id = /\/parkeringsomraade\/(\d+)$/.exec(href)?.[1];
    if (id) return detail(id);
    throw new Error(`unexpected ${href}`);
  }) as unknown as typeof fetch;

describe('parking register API', () => {
  it('draws the active areas and says how many on the status page', async () => {
    const status = new StatusRegistry();
    const app = Fastify();
    const meta = registerParkingApi(app, { fetchImpl: registerFetch(), status });
    expect(meta).toMatchObject({ id: 'parking-areas', vector: true, identify: true });
    await app.ready();
    const res = await app.inject('/api/overlay/parking-areas/features?v=1');
    expect(res.statusCode).toBe(200);
    // Positions and ids only: the names are the identify's to say.
    expect(res.json().features).toEqual([
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [10.75088, 59.9208] },
        properties: { id: 32771 },
      },
      {
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [10.75092, 59.92082] },
        properties: { id: 40001 },
      },
    ]);
    expect(status.toStatus().find((s) => s.id === 'parking-register')?.detail).toBe(
      '2 active areas',
    );
    await app.close();
  });

  it('answers a tap with each nearby area and its counts, nearest first', async () => {
    const fetchImpl = registerFetch((id) =>
      id === '40001'
        ? json({
            aktivVersjon: {
              typeParkeringsomrade: 'PARKERINGSHUS',
              antallAvgiftsbelagtePlasser: 400,
              innfartsparkering: 'JA',
              antallLadeplasser: 20,
            },
          })
        : json(DETAIL),
    );
    const app = Fastify();
    registerParkingApi(app, { fetchImpl });
    await app.ready();
    const tap = await app.inject(
      '/api/overlay/parking-areas/identify?lat=59.920798&lng=10.750878&zoom=17',
    );
    expect(tap.statusCode).toBe(200);
    expect(tap.json()).toEqual({
      results: [
        {
          Name: 'Maridalsveien 10',
          Address: 'Maridalsveien 10, 0178 Oslo',
          Type: 'On-street',
          Spaces: '7 paid, 3 free',
          Accessible: '1 space',
          Operator: 'P-NORGE AS',
        },
        {
          Name: 'Vulkan P-hus',
          Type: 'Parking garage',
          Spaces: '400 paid',
          'EV charging': '20 spaces',
          'Park & ride': 'Yes',
          Operator: 'APCOA NORWAY AS',
        },
      ],
      distancesM: [0, 3],
    });
    // A second tap is answered from the cache.
    await app.inject('/api/overlay/parking-areas/identify?lat=59.920798&lng=10.750878&zoom=17');
    const asked = (fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls.length;
    expect(asked).toBe(3);
    // Nothing near a tap across town.
    const empty = await app.inject('/api/overlay/parking-areas/identify?lat=59.9&lng=10.7&zoom=17');
    expect(empty.json()).toEqual({ results: [], distancesM: [] });
    expect(
      (await app.inject('/api/overlay/parking-areas/identify?lat=x&lng=10&zoom=17')).statusCode,
    ).toBe(400);
    await app.close();
  });

  it('still names the area when its counts cannot be fetched', async () => {
    const app = Fastify();
    registerParkingApi(app, {
      fetchImpl: registerFetch(() => new Response('down', { status: 500 })),
      upstream: { baseBackoffMs: 0, maxBackoffMs: 0 },
    });
    await app.ready();
    const tap = await app.inject(
      '/api/overlay/parking-areas/identify?lat=59.920798&lng=10.750878&zoom=19',
    );
    expect(tap.statusCode).toBe(200);
    expect(tap.json().results[0]).toEqual({
      Name: 'Maridalsveien 10',
      Address: 'Maridalsveien 10, 0178 Oslo',
      Operator: 'P-NORGE AS',
    });
    await app.close();
  });

  it('serves 502, not an empty layer, when the register answers nothing', async () => {
    const app = Fastify();
    registerParkingApi(app, {
      fetchImpl: vi.fn(async () => json([])) as unknown as typeof fetch,
    });
    await app.ready();
    expect((await app.inject('/api/overlay/parking-areas/features')).statusCode).toBe(502);
    await app.close();
  });
});
