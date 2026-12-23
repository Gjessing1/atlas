import Fastify from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  iceObservationFeature,
  iceObservationLayerMeta,
  registerIceObservationsApi,
  reportSearchBox,
} from './ice-observations-api.js';
import { registerOverlayApi } from './overlay/index.js';

const NOW = Date.parse('2026-01-20T12:00:00Z');

describe('ice observation conversion', () => {
  it('uses distinct report kinds while the colour follows observation age', () => {
    expect(
      iceObservationFeature(
        {
          RegId: 10,
          DtObsTime: '2026-01-19T08:30:00+01:00',
          ObsLocation: { Latitude: 60.1, Longitude: 10.2 },
          IceCoverObs: { IceCoverTID: 1, IceCoverName: 'Ice free', Comment: 'Open by outlet' },
          Observer: { NickName: 'Kari' },
        },
        NOW,
      ),
    ).toMatchObject({
      geometry: { coordinates: [10.2, 60.1] },
      properties: {
        kind: 'open-water',
        label: 'Open water',
        symbol: '≈',
        age: 'fresh',
        markerColor: '#16a34a',
        observer: 'Kari',
        summary: 'Ice free · Open by outlet',
      },
    });

    expect(
      iceObservationFeature(
        {
          RegId: 11,
          DtObsTime: '2025-12-15T12:00:00Z',
          ObsLocation: { Latitude: 60, Longitude: 10 },
          IceCoverObs: { IceCoverTID: 2 },
          DangerObs: [{ DangerSignName: 'Unsafe ice' }],
        },
        NOW,
      )?.properties,
    ).toMatchObject({
      kind: 'danger',
      label: 'Ice hazard',
      symbol: '!',
      age: 'stale',
      markerColor: '#dc2626',
    });
  });

  it('keeps the pictures of a report, credited to whoever took them', () => {
    const picture = (name: string, extra: Record<string, unknown> = {}) => ({
      UrlFormats: {
        Medium: `https://api.regobs.no/Attachments/Medium/${name}`,
        Original: `https://api.regobs.no/Attachments/Original/${name}`,
      },
      AttachmentMimeType: 'image/jpeg',
      Photographer: null,
      Copyright: 'Kari',
      Comment: null,
      ...extra,
    });
    const report = {
      RegId: 12,
      DtObsTime: '2026-01-19T12:00:00Z',
      ObsLocation: { Latitude: 60, Longitude: 10 },
    };
    const feature = iceObservationFeature(
      {
        ...report,
        Attachments: [
          picture('a.jpg', { Comment: ' Overvann ved land ' }),
          picture('b.jpg', { Photographer: 'Ola' }),
          picture('c.pdf', { AttachmentMimeType: 'application/pdf' }),
          picture('d.jpg', { UrlFormats: { Medium: 'http://x.test/d', Original: null } }),
        ],
      },
      NOW,
    );
    expect(JSON.parse(feature!.properties.pictures!)).toEqual([
      {
        thumbUrl: 'https://api.regobs.no/Attachments/Medium/a.jpg',
        url: 'https://api.regobs.no/Attachments/Original/a.jpg',
        caption: 'Overvann ved land',
        credit: 'Kari',
      },
      {
        thumbUrl: 'https://api.regobs.no/Attachments/Medium/b.jpg',
        url: 'https://api.regobs.no/Attachments/Original/b.jpg',
        credit: 'Ola',
      },
    ]);
    expect(iceObservationFeature(report, NOW)?.properties).not.toHaveProperty('pictures');
  });

  it('drops records without valid identity, time or point geometry', () => {
    expect(
      iceObservationFeature(
        { RegId: 1, DtObsTime: 'bad', ObsLocation: { Latitude: 60, Longitude: 10 } },
        NOW,
      ),
    ).toBeNull();
    expect(
      iceObservationFeature({ RegId: 1, DtObsTime: new Date(NOW).toISOString() }, NOW),
    ).toBeNull();
  });
});

describe('Regobs ice observations route', () => {
  const apps: ReturnType<typeof Fastify>[] = [];
  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
  });

  it('queries the same public rolling source as Iskart, deduplicates and caches the viewport', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      expect(body).toMatchObject({
        LangKey: 2,
        SelectedGeoHazards: [70],
        NumberOfRecords: 500,
        Offset: 0,
        Extent: {
          TopLeft: { Latitude: 61, Longitude: 9 },
          BottomRight: { Latitude: 59, Longitude: 12 },
        },
      });
      return new Response(
        JSON.stringify([
          {
            RegId: 42,
            DtObsTime: '2026-01-19T10:15:00+01:00',
            ObsLocation: { Latitude: 60, Longitude: 10 },
            IceThickness: { IceThicknessSum: 0.18 },
          },
          // A duplicate record across an upstream page must not draw twice.
          {
            RegId: 42,
            DtObsTime: '2026-01-19T10:15:00+01:00',
            ObsLocation: { Latitude: 60, Longitude: 10 },
          },
        ]),
        { status: 200 },
      );
    });
    const app = Fastify();
    apps.push(app);
    // The production order registers the generic `:id/features` overlay route
    // first. A static route must still win for this rolling vector source.
    registerOverlayApi(app, {
      cacheDir: '/tmp/atlas-ice-observations-test',
      layers: [],
      extraMeta: [iceObservationLayerMeta()],
    });
    registerIceObservationsApi(app, { fetchImpl: fetchImpl as typeof fetch, now: () => NOW });

    const catalog = await app.inject({ method: 'GET', url: '/api/layers' });
    expect(catalog.json().layers).toContainEqual(iceObservationLayerMeta());

    const first = await app.inject({
      method: 'GET',
      url: '/api/overlay/ice-observations/features?bbox=9,59,12,61',
    });
    expect(first.statusCode).toBe(200);
    expect(first.headers['cache-control']).toContain('max-age=300');
    expect(first.json().features).toHaveLength(1);
    expect(first.json().features[0].properties).toMatchObject({
      regId: 42,
      kind: 'ice',
      observedAt: '2026-01-19T10:15:00+01:00',
      summary: '18 cm total ice',
    });

    const second = await app.inject({
      method: 'GET',
      url: '/api/overlay/ice-observations/features?bbox=9,59,12,61',
    });
    expect(second.statusCode).toBe(200);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('rejects unbounded queries and maps an unavailable upstream to 502', async () => {
    const app = Fastify();
    apps.push(app);
    registerIceObservationsApi(app, {
      fetchImpl: vi.fn(async () => {
        throw new Error('offline');
      }) as typeof fetch,
      now: () => NOW,
    });

    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/overlay/ice-observations/features?bbox=-180,-80,180,80',
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/api/overlay/ice-observations/features?bbox=9,59,12,61',
        })
      ).statusCode,
    ).toBe(502);
  });
});

describe('ice observation catalog row', () => {
  it('states the 90-day age legend and never claims blank water is safe', () => {
    const meta = iceObservationLayerMeta();
    expect(meta.id).toBe('ice-observations');
    expect(meta.vector).toBe(true);
    expect(meta.profiles).toEqual(['fishing', 'hunting', 'ski']);
    expect(meta.coverageNote).toContain('green 0–2 days');
    expect(meta.coverageNote).toContain('never safe ice');
  });
});

describe('the newest report on a tapped weakened-ice area', () => {
  const regobs = (records: unknown[]) =>
    vi.fn(
      async () => new Response(JSON.stringify(records), { status: 200 }),
    ) as unknown as typeof fetch;

  it('labels every marker with its age', () => {
    expect(
      iceObservationFeature(
        {
          RegId: 1,
          DtObsTime: '2026-01-17T12:00:00Z',
          ObsLocation: { Latitude: 60, Longitude: 10 },
        },
        NOW,
      )?.properties.ageText,
    ).toBe('3 d');
  });

  it('clips a large area to the tap and uses a small box without one', () => {
    const [w, s, e, n] = reportSearchBox({ lat: 62, lng: 12 });
    expect(n - s).toBeCloseTo(0.027);
    expect(e - w).toBeGreaterThan(n - s); // longitude degrees are short up here
    const big = reportSearchBox({ lat: 62, lng: 12 }, { west: 0, south: 50, east: 30, north: 70 });
    expect(big[3] - big[1]).toBeCloseTo(0.27);
    const lake = reportSearchBox(
      { lat: 62, lng: 12 },
      { west: 11.95, south: 61.98, east: 12.1, north: 62.05 },
    );
    expect(lake).toEqual([11.95, 61.98, 12.1, 62.05]);
  });

  it('names the newest report inside the area, or says there is none', async () => {
    const app = Fastify();
    const service = registerIceObservationsApi(app, {
      now: () => NOW,
      fetchImpl: regobs([
        // Newest, but outside the tapped lake.
        {
          RegId: 3,
          DtObsTime: '2026-01-20T08:00:00Z',
          ObsLocation: { Latitude: 62.2, Longitude: 12 },
        },
        {
          RegId: 2,
          DtObsTime: '2026-01-18T09:30:00+01:00',
          ObsLocation: { Latitude: 62.001, Longitude: 12.001 },
          IceThickness: { IceThicknessSum: 0.12 },
        },
      ]),
    });
    const rows = await service.reportRowsNear({ lat: 62, lng: 12 });
    expect(rows).toEqual({
      'Last reported': '2026-01-18 09:30 +01:00 · 2 d ago · Ice conditions',
      'Report says': '12 cm total ice',
      Report: 'https://www.regobs.no/registration/2',
    });

    const empty = registerIceObservationsApi(Fastify(), { now: () => NOW, fetchImpl: regobs([]) });
    expect((await empty.reportRowsNear({ lat: 62, lng: 12 }))['Last reported']).toMatch(
      /not safe ice/,
    );
  });

  it('rejects rather than claiming "no report" when Regobs is down', async () => {
    const service = registerIceObservationsApi(Fastify(), {
      now: () => NOW,
      fetchImpl: vi.fn(async () => new Response('', { status: 503 })) as unknown as typeof fetch,
    });
    await expect(service.reportRowsNear({ lat: 62, lng: 12 })).rejects.toThrow();
  });
});
