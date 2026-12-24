import { connect } from 'node:net';

import { AisLineDecoder, DANGEROUS_WAVES_DATE, navcoNotices } from '@atlas/core';

import type { ProbeOutcome, ProbeSpec } from '../probes.js';
import { SEA_STATUS, SEA_STATUS_GROUP } from './sea-api.js';
import { AIS_HOST, AIS_PORT } from './ship-feed.js';
import { SEA_USER_AGENT } from './sources.js';

/**
 * One small request per sea source, for the days nobody opens the map. They
 * share their rows with the real traffic. Floors as in sources.ts.
 */
const TIMEOUT_MS = 20_000;

const spec = (
  source: keyof typeof SEA_STATUS,
  run: (fetchImpl: typeof fetch) => Promise<ProbeOutcome>,
): ProbeSpec => ({ ...SEA_STATUS[source], group: SEA_STATUS_GROUP, run });

const ask = (fetchImpl: typeof fetch, url: string) =>
  fetchImpl(url, {
    headers: { 'User-Agent': SEA_USER_AGENT },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

/** `numberMatched` of a one-row OGC API request against a floor. */
const ogcCount =
  (url: string, floor: number, what: string) =>
  async (fetchImpl: typeof fetch): Promise<ProbeOutcome> => {
    const res = await ask(fetchImpl, `${url}/items?f=json&limit=1`);
    if (!res.ok) return { ok: false, message: `HTTP ${res.status}` };
    const n = ((await res.json()) as { numberMatched?: unknown }).numberMatched;
    if (typeof n !== 'number') return { ok: false, message: 'reply shape changed' };
    return {
      ok: true,
      detail: `${n} ${what}`,
      warning: n < floor ? `only ${n} ${what}, expected at least ${floor}` : null,
    };
  };

export function seaProbes(): ProbeSpec[] {
  return [
    spec(
      'efs',
      ogcCount(
        'https://efs.api.kartverket.no/ogc/v1/collections/temporary_notices',
        40,
        'temporary notices',
      ),
    ),
    spec('navco', async (fetchImpl) => {
      const res = await ask(
        fetchImpl,
        'https://kyvreports.kystverket.no/NavcoReport/navigasjonsvarsler.aspx',
      );
      if (!res.ok) return { ok: false, message: `HTTP ${res.status}` };
      const { rows, unplaced } = navcoNotices(await res.text());
      return {
        ok: true,
        detail: `${rows} warnings in force, ${unplaced.length} without a position`,
        // It is a web page, so a redesign looks like a quiet day.
        warning: rows === 0 ? 'no warnings read from the page: has it changed?' : null,
      };
    }),
    spec('marks', async (fetchImpl) => {
      const res = await ask(
        fetchImpl,
        'https://maps.kystverket.cloudgis.no/enterprise/rest/services/PROD/nfs_sistop_ekstern_prod/MapServer/3/query?where=1%3D1&returnCountOnly=true&f=json',
      );
      if (!res.ok) return { ok: false, message: `HTTP ${res.status}` };
      const n = ((await res.json()) as { count?: unknown }).count;
      if (typeof n !== 'number') return { ok: false, message: 'reply shape changed' };
      return { ok: true, detail: `${n} lights`, warning: n < 5000 ? `only ${n} lights` : null };
    }),
    spec(
      'los',
      ogcCount(
        'https://dnl.kartverket.no/api/ogc/v1/collections/dennorskelos/place',
        250,
        'harbours',
      ),
    ),
    spec('routes', async (fetchImpl) => {
      const res = await ask(
        fetchImpl,
        'https://kystverket.avadaptive.no/api/kyv/routeinfo/v1/rtz/routes/list',
      );
      if (!res.ok) return { ok: false, message: `HTTP ${res.status}` };
      const body = (await res.json()) as unknown;
      if (!Array.isArray(body)) return { ok: false, message: 'reply shape changed' };
      return {
        ok: true,
        detail: `${body.length} routes`,
        warning: body.length < 300 ? `only ${body.length} routes` : null,
      };
    }),
    spec('ais', () => aisProbe()),
    {
      id: 'sea-waves',
      label: 'Dangerous wave areas (Kartverket, bundled)',
      group: SEA_STATUS_GROUP,
      // The areas ship with the app; this only notices when they are republished.
      async run(fetchImpl) {
        const res = await ask(
          fetchImpl,
          'https://kartkatalog.geonorge.no/api/getdata/1cdf2c9d-f9b5-4a66-8563-62c7600db245',
        );
        if (!res.ok) return { ok: false, message: `HTTP ${res.status}` };
        const updated = (await res.json()) as { DateUpdated?: unknown };
        const day = String(updated.DateUpdated ?? '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return { ok: false, message: 'reply shape changed' };
        return {
          ok: true,
          detail: `dataset of ${day}`,
          warning:
            day > DANGEROUS_WAVES_DATE
              ? `a newer dataset is out (${day}); run scripts/build-dangerous-waves.mjs`
              : null,
        };
      },
    },
  ];
}

/** Opens the stream until the first sentence that decodes, then hangs up. */
export function aisProbe(host = AIS_HOST, port = AIS_PORT, waitMs = 10_000): Promise<ProbeOutcome> {
  return new Promise((resolve) => {
    const decoder = new AisLineDecoder();
    const socket = connect({ host, port });
    let buffer = '';
    let done = false;
    const finish = (outcome: ProbeOutcome) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      socket.destroy();
      resolve(outcome);
    };
    const timer = setTimeout(
      () => finish({ ok: false, message: 'no ship position within 10 s' }),
      waitMs,
    );
    socket.setEncoding('latin1');
    socket.on('error', () => finish({ ok: false, message: 'unreachable' }));
    socket.on('close', () => finish({ ok: false, message: 'stream closed' }));
    socket.on('data', (chunk) => {
      buffer += String(chunk);
      const lines = buffer.split('\n');
      buffer = lines.pop()!;
      if (lines.some((line) => decoder.decode(line.trim())?.position)) {
        finish({ ok: true, detail: 'stream open', warning: null });
      }
    });
  });
}
