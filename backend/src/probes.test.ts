import { describe, expect, it, vi } from 'vitest';
import { norwegianLayers, type OverlayLayer } from './overlay/catalog.js';
import { inputProbeIds } from './potential/inputs.js';
import {
  allProbes,
  inputProbes,
  OVERLAY_PROBES,
  overlayProbe,
  ProbeRunner,
  regobsProbe,
  transitVehiclesProbe,
  yearSuccessorProbe,
  type ProbeSpec,
} from './probes.js';
import { StatusRegistry } from './status.js';

const log = {
  warn: () => {},
  error: () => {},
  info: () => {},
  debug: () => {},
} as unknown as Parameters<typeof ProbeRunner>[2];

/** A PNG-ish body of a given size with the right content-type. */
const image = (bytes: number) =>
  new Response(new Uint8Array(bytes), { status: 200, headers: { 'content-type': 'image/png' } });
const json = (body: unknown) =>
  new Response(JSON.stringify(body), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

const layer = (id: string): OverlayLayer => norwegianLayers().find((l) => l.meta.id === id)!;

describe('probe coverage', () => {
  /**
   * The whole point of N7: a new Norwegian layer must not be able to ship
   * unwatched. The catalog and the probe table are checked against each other
   * both ways, so neither adding a layer nor deleting one can leave the two
   * disagreeing silently.
   */
  it('has exactly one probe per catalog layer', () => {
    const catalogIds = norwegianLayers()
      .map((l) => l.meta.id)
      .sort();
    expect(Object.keys(OVERLAY_PROBES).sort()).toEqual(catalogIds);
  });

  /**
   * A `minzoom` is a measurement of the upstream's scale band, and three of
   * them were wrong when this check arrived (contours two zooms too shallow,
   * heritage and wells one too deep). Every layer that declares one must have
   * its edge probed, so a new layer cannot ship an unverified floor.
   */
  it('checks the scale band of exactly the tile layers that declare a minzoom', () => {
    for (const l of norwegianLayers()) {
      const probe = OVERLAY_PROBES[l.meta.id];
      if (probe?.kind !== 'tile') continue;
      expect({ id: l.meta.id, band: probe.band !== undefined }).toEqual({
        id: l.meta.id,
        band: l.meta.minzoom !== undefined,
      });
    }
  });

  it('probes every catalog layer plus the engine inputs in one sweep', () => {
    const specs = allProbes(norwegianLayers(), {});
    const ids = specs.map((s) => s.id);
    // Every layer, the year-successor check, and the non-catalog N5 inputs.
    expect(ids).toContain('overlay:lake-depth');
    expect(ids).toContain('overlay:statskog-jaktfelt:year');
    expect(ids).toContain('regobs');
    expect(ids).toContain('entur-vehicles');
    expect(ids).toContain('input:dtm');
    expect(ids).toContain('input:streams');
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('checks the Entur vehicle feed with an identified bounded query', async () => {
    const fetchImpl = vi.fn(async () =>
      json({
        data: {
          vehicles: [
            {
              vehicleId: 'RUT:Vehicle:31',
              mode: 'BUS',
              location: { latitude: 59.91, longitude: 10.75 },
            },
          ],
        },
      }),
    );
    await expect(transitVehiclesProbe().run(fetchImpl as typeof fetch)).resolves.toMatchObject({
      ok: true,
      detail: '1 fresh vehicles in Oslo probe',
      warning: null,
    });
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(init.headers).toMatchObject({ 'ET-Client-Name': 'atlas-health' });
    expect(JSON.parse(String(init.body)).variables.box).toEqual({
      minLat: 59.8,
      minLon: 10.6,
      maxLat: 60,
      maxLon: 10.9,
    });
  });

  it('checks that the Regobs search still returns usable ice registrations', async () => {
    const fetchImpl = vi.fn(async () =>
      json([
        {
          RegId: 466238,
          DtObsTime: '2026-06-22T09:10:00+02:00',
          ObsLocation: { Latitude: 61.43, Longitude: 7.72 },
        },
      ]),
    );
    await expect(regobsProbe().run(fetchImpl as typeof fetch)).resolves.toMatchObject({
      ok: true,
      detail: 'latest registration 466238 from 2026-06-22',
      warning: null,
    });
    const init = fetchImpl.mock.calls[0]?.[1] as RequestInit;
    expect(JSON.parse(String(init.body))).toMatchObject({
      SelectedGeoHazards: [70],
      NumberOfRecords: 1,
    });
  });

  /**
   * Every input a derive reads must report to a source the sweep visits.
   *
   * Not decoration: repairing a cell that was built during an outage asks the
   * registry whether the input it missed is answering again (potential/health.ts),
   * and an id nothing probes can never answer `ok` — so an unswept input is one
   * whose cells stay degraded forever, silently. This caught `input:ar5`, which
   * was a private id for the same NIBIO WMS the `land-cover` overlay already
   * probes.
   */
  it('gives every derive input a source the sweep actually visits', () => {
    const swept = new Set(allProbes(norwegianLayers(), {}).map((s) => s.id));
    for (const id of inputProbeIds()) expect([...swept]).toContain(id);
  });

  it('covers the N5 inputs the engine reads', () => {
    const ids = inputProbes({}).map((s) => s.id);
    // The upstreams the probe sweep was specified to cover.
    for (const id of [
      'input:dtm',
      'input:lake-register',
      'input:streams',
      'input:catchments',
      'input:sr16',
      'input:anadromous',
      'input:artfunksjon',
      'input:vern',
      'input:artskart',
      'input:harvest',
      'input:hydapi',
    ]) {
      expect(ids).toContain(id);
    }
  });

  it('checks Artskart with the exact target and polygon filters the derive uses', async () => {
    const probe = inputProbes({}).find((spec) => spec.id === 'input:artskart')!;
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      json({
        Observations: [{ TaxonId: 26165, East: 243656.99, North: 6644634, Precision: '100' }],
      }),
    );
    await expect(probe.run(fetchImpl)).resolves.toMatchObject({ ok: true, warning: null });
    const url = new URL(String(fetchImpl.mock.calls[0]![0]));
    expect(url.searchParams.get('Taxons')).toBe('26165');
    expect(url.searchParams.get('TaxonId')).toBeNull();
    expect(url.searchParams.get('WktPolygon')).toMatch(/^POLYGON \(\(/);
    expect(url.searchParams.get('Projection')).toBe('32633');
  });

  it('health-checks both big-game and small-game StatBank query shapes', async () => {
    const probe = inputProbes({}).find((spec) => spec.id === 'input:harvest')!;
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        json({
          value: [26_609],
          dimension: { Tid: { category: { index: { '2025-2026': 0 } } } },
        }),
      )
      .mockResolvedValueOnce(
        json({
          value: [93_340],
          dimension: { Tid: { category: { index: { '2024-2025': 0 } } } },
        }),
      );
    await expect(probe.run(fetchImpl)).resolves.toMatchObject({
      ok: true,
      warning: null,
      detail: expect.stringContaining('93 340 lirype'),
    });
    const smallBody = JSON.parse(String(fetchImpl.mock.calls[1]![1]?.body)) as {
      query: { code: string; selection: { values: string[] } }[];
    };
    expect(smallBody.query.find((row) => row.code === 'Smaviltjakt')?.selection.values).toEqual([
      '03.1',
    ]);
  });
});

describe('tile probes', () => {
  it('asks at the calibrated point and passes a tile with ink in it', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(image(20_000));
    const probe = overlayProbe(layer('hillshade'), OVERLAY_PROBES['hillshade']!, {});
    const outcome = await probe.run(fetchImpl);
    expect(outcome).toMatchObject({ ok: true, warning: null });
    const url = new URL(String(fetchImpl.mock.calls[0]![0]));
    expect(url.searchParams.get('REQUEST')).toBe('GetMap');
    expect(url.searchParams.get('CRS')).toBe('EPSG:3857');
  });

  /**
   * The silent failure this exists for: a 200, a valid PNG, and nothing drawn.
   * AR5 answers exactly like this below its 1:50 000 scale floor, so a shifted
   * scale range is indistinguishable from a healthy request without this check.
   */
  it('warns — without failing — when the upstream answers but draws nothing', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => image(334));
    const probe = overlayProbe(layer('land-cover'), OVERLAY_PROBES['land-cover']!, {});
    const outcome = await probe.run(fetchImpl);
    expect(outcome.ok).toBe(true);
    expect(outcome.warning).toMatch(/draws nothing/);
  });

  it('checks the band at minzoom and two zooms in, capped at maxzoom', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => image(20_000));
    const zoomOf = (call: number): number => {
      const url = new URL(String(fetchImpl.mock.calls[call]![0]));
      // A z-level's BBOX width is the mercator extent halved z times.
      const [minX, , maxX] = url.searchParams.get('BBOX')!.split(',').map(Number);
      return Math.round(Math.log2((2 * 20037508.342789244) / (maxX! - minX!)));
    };

    const heritage = layer('heritage-sites');
    const outcome = await overlayProbe(heritage, OVERLAY_PROBES['heritage-sites']!, {}).run(
      fetchImpl,
    );
    expect(outcome).toMatchObject({ ok: true, warning: null });
    expect([zoomOf(0), zoomOf(1), zoomOf(2)]).toEqual([15, 10, 12]);
    expect(outcome.detail).toMatch(/band z10 .* z12 /);

    // topo-footpaths stops at z15, one zoom past its z14 floor.
    fetchImpl.mockClear();
    await overlayProbe(layer('topo-footpaths'), OVERLAY_PROBES['topo-footpaths']!, {}).run(
      fetchImpl,
    );
    expect([zoomOf(1), zoomOf(2)]).toEqual([14, 15]);
  });

  it('says the minzoom edge is blank when only the band check fails', async () => {
    const sizes = [20_000, 334, 20_000];
    const fetchImpl = vi.fn<typeof fetch>().mockImplementation(async () => image(sizes.shift()!));
    const outcome = await overlayProbe(
      layer('heritage-sites'),
      OVERLAY_PROBES['heritage-sites']!,
      {},
    ).run(fetchImpl);
    expect(outcome.ok).toBe(true);
    expect(outcome.warning).toMatch(/draws nothing at its minzoom z10/);
  });

  it('fails on a ServiceException wearing a 200', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('<ServiceExceptionReport/>', {
        status: 200,
        headers: { 'content-type': 'text/xml' },
      }),
    );
    const probe = overlayProbe(layer('hillshade'), OVERLAY_PROBES['hillshade']!, {});
    expect(await probe.run(fetchImpl)).toMatchObject({ ok: false });
  });

  it('fails on an HTTP error', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(new Response('', { status: 503 }));
    const probe = overlayProbe(layer('hillshade'), OVERLAY_PROBES['hillshade']!, {});
    expect(await probe.run(fetchImpl)).toMatchObject({ ok: false, message: 'HTTP 503' });
  });

  /**
   * The wildlife layer's species filter is an SLD on GetMap, and it fails
   * silently: without it the tile comes back with every seabird in Norway
   * drawn. So the probe has to carry the layer's default option, or it would
   * check a request no user ever makes.
   */
  it('exercises a layer default option (the wildlife species SLD)', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(image(4000));
    const probe = overlayProbe(layer('wildlife-areas'), OVERLAY_PROBES['wildlife-areas']!, {});
    await probe.run(fetchImpl);
    const url = new URL(String(fetchImpl.mock.calls[0]![0]));
    const sld = url.searchParams.get('SLD_BODY') ?? '';
    expect(sld).toContain('Elg');
    // Big game is the default choice; ptarmigan must not leak in.
    expect(sld).not.toContain('Lirype');
  });
});

describe('count probes', () => {
  it('reports the count and stays quiet when it is plausible', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ count: 922 }));
    const probe = overlayProbe(
      layer('statskog-jaktfelt'),
      OVERLAY_PROBES['statskog-jaktfelt']!,
      {},
    );
    const outcome = await probe.run(fetchImpl);
    expect(outcome).toMatchObject({ ok: true, warning: null });
    expect(outcome.detail).toContain('922');
    expect(String(fetchImpl.mock.calls[0]![0])).toContain('returnCountOnly=true');
  });

  it('warns when a layer is republished empty', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockResolvedValue(json({ count: 0 }));
    const probe = overlayProbe(
      layer('statskog-jaktfelt'),
      OVERLAY_PROBES['statskog-jaktfelt']!,
      {},
    );
    const outcome = await probe.run(fetchImpl);
    expect(outcome.ok).toBe(true);
    expect(outcome.warning).toMatch(/only 0/);
  });

  /** ArcGIS reports a missing service as HTTP 200 with an error object. */
  it('fails on an ArcGIS error body served with a 200', async () => {
    // A fresh Response per call: a body can only be read once.
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation(() =>
        Promise.resolve(json({ error: { code: 404, message: 'Service not found' } })),
      );
    const probe = overlayProbe(
      layer('statskog-jaktfelt'),
      OVERLAY_PROBES['statskog-jaktfelt']!,
      {},
    );
    const outcome = await probe.run(fetchImpl);
    expect(outcome.ok).toBe(false);
    expect(outcome.message).toContain('404');
  });
});

describe('year-successor probe', () => {
  const probe = () => yearSuccessorProbe(layer('statskog-jaktfelt'))!;

  it('is clean while no newer year exists', async () => {
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockResolvedValue(json({ error: { code: 404, message: 'not found' } }));
    const outcome = await probe().run(fetchImpl);
    expect(outcome).toMatchObject({ ok: true, warning: null });
    // Two years ahead, so a skipped year does not blind the check forever.
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  /**
   * The concrete driver for N7: the old service keeps answering, so nothing
   * fails — Atlas would just serve last season's hunting fields indefinitely.
   */
  it('warns when the next season has been published', async () => {
    const url = (call: unknown) => String(call);
    const fetchImpl = vi
      .fn<typeof fetch>()
      .mockImplementation((input) =>
        Promise.resolve(
          url(input).includes('Storvilt_2025')
            ? json({ count: 950 })
            : json({ error: { code: 404 } }),
        ),
      );
    const outcome = await probe().run(fetchImpl);
    expect(outcome.ok).toBe(true);
    expect(outcome.warning).toContain('2025');
    expect(outcome.warning).toContain('2024');
  });

  it('treats an unreachable successor as the healthy answer', async () => {
    const fetchImpl = vi.fn<typeof fetch>().mockRejectedValue(new Error('getaddrinfo ENOTFOUND'));
    expect(await probe().run(fetchImpl)).toMatchObject({ ok: true, warning: null });
  });

  it('is absent for layers with no year in their URL', () => {
    expect(yearSuccessorProbe(layer('hillshade'))).toBeNull();
  });
});

describe('ProbeRunner', () => {
  const spec = (id: string, outcome: Awaited<ReturnType<ProbeSpec['run']>>): ProbeSpec => ({
    id,
    label: id,
    group: 'Test',
    run: () => Promise.resolve(outcome),
  });

  function runner(
    specs: ProbeSpec[],
    opts: {
      intervalMs?: number;
      retryIntervalMs?: number;
      confirmIntervalMs?: number;
    } = {},
  ) {
    let now = 1_700_000_000_000;
    const status = new StatusRegistry(() => now);
    const r = new ProbeRunner(specs, status, log, {
      now: () => now,
      intervalMs: opts.intervalMs ?? 1000,
      retryIntervalMs: opts.retryIntervalMs ?? 1000,
      confirmIntervalMs: opts.confirmIntervalMs ?? 100,
      // No real pause between the retry attempts — the delay is not under test.
      retryDelayMs: 0,
      fetchImpl: vi.fn<typeof fetch>(),
    });
    return { r, status, tick: (ms: number) => void (now += ms) };
  }

  /** A transport error carrying `cause.code`, the shape undici throws. */
  const transportError = (code: string): Error =>
    Object.assign(new Error('fetch failed'), { cause: { code } });

  it('registers every probed source before any sweep, so none is missing from the page', () => {
    const { status } = runner([spec('a', { ok: true }), spec('b', { ok: true })]);
    expect(status.toStatus().map((s) => s.id)).toEqual(['a', 'b']);
    expect(status.toStatus()[0]!.health).toBe('unknown');
  });

  it('records outcome, detail, warning and latency', async () => {
    const { r, status } = runner([
      spec('a', { ok: true, detail: '922 features', warning: null }),
      spec('b', { ok: false, message: 'HTTP 500' }),
      spec('c', { ok: true, warning: 'successor published' }),
    ]);
    await r.run(true);
    const byId = new Map(status.toStatus().map((s) => [s.id, s]));
    expect(byId.get('a')).toMatchObject({ health: 'ok', detail: '922 features', warning: null });
    expect(byId.get('b')).toMatchObject({ health: 'down', message: 'HTTP 500' });
    // Answered, but not to be trusted — that is degraded, not ok.
    expect(byId.get('c')).toMatchObject({ health: 'degraded', warning: 'successor published' });
    expect(byId.get('a')!.latencyMs).not.toBeNull();
  });

  it('skips probes that are not due yet, and re-runs them when forced', async () => {
    const run = vi.fn().mockResolvedValue({ ok: true });
    const specs = [{ id: 'a', label: 'a', group: 'Test', run }];
    const { r, tick } = runner(specs, { intervalMs: 10_000 });
    await r.run(false);
    await r.run(false);
    expect(run).toHaveBeenCalledTimes(1);
    await r.run(true);
    expect(run).toHaveBeenCalledTimes(2);
    tick(10_000);
    await r.run(false);
    expect(run).toHaveBeenCalledTimes(3);
  });

  /** "Check now" pressed twice must not double the load on someone else's server. */
  it('shares one sweep between concurrent callers', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    const run = vi.fn().mockImplementation(() => gate.then(() => ({ ok: true })));
    const { r } = runner([{ id: 'a', label: 'a', group: 'Test', run }]);
    const first = r.run(true);
    const second = r.run(true);
    expect(r.snapshot.probing).toBe(true);
    release();
    await Promise.all([first, second]);
    expect(run).toHaveBeenCalledTimes(1);
    expect(r.snapshot.probing).toBe(false);
    expect(r.snapshot.lastSweep).not.toBeNull();
  });

  /**
   * A broken TLS chain surfaces as a bare "fetch failed"; the cause code is the
   * only part that says what actually happened, and that distinction is what
   * told us kart.miljodirektoratet.no had stopped presenting its intermediate.
   */
  it('reports a transport failure by its cause code', async () => {
    const err = new Error('fetch failed');
    (err as Error & { cause: unknown }).cause = { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' };
    const { r, status } = runner([
      { id: 'a', label: 'a', group: 'Test', run: () => Promise.reject(err) },
    ]);
    await r.run(true);
    expect(status.toStatus()[0]).toMatchObject({
      health: 'down',
      message: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    });
  });

  /**
   * The false alarm this retry exists for: five Miljødirektoratet probes hit
   * one refused connection during a redeploy and the status page called the
   * whole instance `down` for six hours while the services were answering.
   */
  it('retries a refused connection once before believing it', async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(transportError('ECONNREFUSED'))
      .mockResolvedValue({ ok: true, detail: '922 features' });
    const { r, status } = runner([{ id: 'a', label: 'a', group: 'Test', run }]);
    await r.run(true);
    expect(run).toHaveBeenCalledTimes(2);
    expect(status.toStatus()[0]).toMatchObject({ health: 'ok', detail: '922 features' });
  });

  it('reports a transient failure only after a later sweep confirms it', async () => {
    const run = vi.fn().mockRejectedValue(transportError('ECONNREFUSED'));
    const { r, status } = runner([{ id: 'a', label: 'a', group: 'Test', run }]);
    await r.run(true);
    expect(run).toHaveBeenCalledTimes(2);
    expect(status.toStatus()[0]).toMatchObject({
      health: 'unknown',
      lastFailure: null,
      detail: 'ECONNREFUSED twice — rechecking before reporting down',
    });
    await r.run(true);
    expect(run).toHaveBeenCalledTimes(4);
    expect(status.toStatus()[0]).toMatchObject({ health: 'down', message: 'ECONNREFUSED' });
  });

  it('clears a pending transport failure when the confirmation succeeds', async () => {
    const run = vi
      .fn()
      .mockRejectedValueOnce(transportError('ECONNREFUSED'))
      .mockRejectedValueOnce(transportError('ECONNREFUSED'))
      .mockResolvedValue({ ok: true });
    const { r, status, tick } = runner([{ id: 'a', label: 'a', group: 'Test', run }], {
      confirmIntervalMs: 10_000,
    });
    await r.run(false);
    expect(status.toStatus()[0]?.health).toBe('unknown');

    tick(9_999);
    await r.run(false);
    expect(run).toHaveBeenCalledTimes(2);
    tick(1);
    await r.run(false);

    expect(run).toHaveBeenCalledTimes(3);
    expect(status.toStatus()[0]).toMatchObject({
      health: 'ok',
      message: null,
      detail: null,
    });
  });

  /**
   * A broken chain is the persistent, silent breakage the sweep exists to
   * catch — retrying it would only double the load and delay the alarm.
   */
  it('does not retry a TLS failure', async () => {
    const run = vi.fn().mockRejectedValue(transportError('UNABLE_TO_VERIFY_LEAF_SIGNATURE'));
    const { r, status } = runner([{ id: 'a', label: 'a', group: 'Test', run }]);
    await r.run(true);
    expect(run).toHaveBeenCalledTimes(1);
    expect(status.toStatus()[0]).toMatchObject({
      health: 'down',
      message: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    });
  });

  /** A source that is down is the one case where the answer is expected to change. */
  it('re-probes a failed source on the short interval, not the six-hour one', async () => {
    const run = vi.fn().mockResolvedValue({ ok: false, message: 'HTTP 500' });
    const { r, tick } = runner([{ id: 'a', label: 'a', group: 'Test', run }], {
      intervalMs: 6 * 60 * 60 * 1000,
      retryIntervalMs: 30 * 60_000,
    });
    await r.run(false);
    expect(run).toHaveBeenCalledTimes(1);

    // Long before `intervalMs` would allow it, but past the retry interval.
    tick(30 * 60_000);
    await r.run(false);
    expect(run).toHaveBeenCalledTimes(2);

    // Once it recovers it goes back to the slow cadence.
    run.mockResolvedValue({ ok: true });
    tick(30 * 60_000);
    await r.run(false);
    expect(run).toHaveBeenCalledTimes(3);
    tick(30 * 60_000);
    await r.run(false);
    expect(run).toHaveBeenCalledTimes(3);
  });

  it('keeps sweeping after one probe throws', async () => {
    const good = vi.fn().mockResolvedValue({ ok: true });
    const { r, status } = runner([
      { id: 'bad', label: 'bad', group: 'Test', run: () => Promise.reject(new Error('boom')) },
      { id: 'good', label: 'good', group: 'Test', run: good },
    ]);
    await r.run(true);
    expect(good).toHaveBeenCalled();
    expect(new Map(status.toStatus().map((s) => [s.id, s.health])).get('good')).toBe('ok');
  });
});
