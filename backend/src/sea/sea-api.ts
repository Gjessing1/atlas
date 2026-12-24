import path from 'node:path';
import { promisify } from 'node:util';
import { gzip } from 'node:zlib';

import {
  dangerousWaveFeatures,
  DANGEROUS_WAVES_ID,
  HARBOURS_ID,
  haversineM,
  leadingLineFeature,
  PILOT_GUIDE_ID,
  REFERENCE_ROUTES_ID,
  reportsLightFault,
  SEA_MARKS_ID,
  SEA_NOTICES_ID,
  seaDate,
  seaMarkFeatures,
  seaNoticeFeatures,
  SHIP_TRAFFIC_ID,
  snapLabelBbox,
  SPEED_LIMIT_CELLS,
  type LayerMeta,
  type LngLat,
  type LngLatBbox,
  type MarkReport,
  type SeaMark,
  type SeaMarkFeature,
  type SeaNotice,
  type SeaNoticeSource,
  type SeaNoticesResponse,
  type SeaSpeedLimitCell,
} from '@atlas/core';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import type { StatusRegistry } from '../status.js';
import {
  sendBusy,
  UpstreamBusyError,
  UpstreamGate,
  upstreamReporter,
  type UpstreamGateOptions,
} from '../upstream.js';
import { SeaDataset, type SeaData } from './dataset.js';
import { ShipFeed, type ShipFeedOptions } from './ship-feed.js';
import {
  loadEfsCorrections,
  loadEfsNotices,
  loadMarks,
  loadNavco,
  loadPilotGuide,
  loadReferenceRoutes,
  loadSpeedLimits,
  type MarksData,
  type SourceContext,
} from './sources.js';

/**
 * "What is happening at sea": notices, lights and marks, speed limits as shapes,
 * the pilot guide, harbours, ships and reference routes. What each means and how
 * it is drawn is in `@atlas/core` (sea/); this fetches, keeps and serves.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** How often the slow registers are checked for being due. */
const KEEP_FRESH_MS = 6 * HOUR;
/** A light and the notice about it are placed by different people. */
const FAULT_WITHIN_M = 150;

export const SEA_STATUS = {
  efs: { id: 'sea-efs', label: 'Notices to mariners (Kartverket Efs)' },
  navco: { id: 'sea-navco', label: 'Navigational warnings (Kystverket Navco)' },
  marks: { id: 'sea-marks', label: 'Lights and marks (Kystverket)' },
  limits: { id: 'sea-limits', label: 'Boat speed limit areas (Kystverket WFS)' },
  los: { id: 'sea-los', label: 'Den norske los (Kartverket)' },
  routes: { id: 'sea-routes', label: 'Reference routes (Kystverket)' },
  ais: { id: 'sea-ais', label: 'Ship traffic (Kystverket AIS)' },
} as const;
export const SEA_STATUS_GROUP = 'Map data';

export interface SeaApiOptions {
  fetchImpl?: typeof fetch;
  status?: StatusRegistry;
  upstream?: UpstreamGateOptions;
  now?: () => number;
  pageGapMs?: number;
  /** Load the slow registers in the background; off under test. */
  warm?: boolean;
  /** Test seam: another host and port for the AIS stream. */
  ships?: ShipFeedOptions;
}

const LAYER = {
  rev: 1,
  group: 'At sea',
  maxzoom: 18,
  defaultOpacity: 1,
  vector: true,
  // Answered on the client from the drawn features (`SEA_LAYERS`).
  identify: false,
  profiles: ['boat'],
} as const;
const KATALOG = 'https://kartkatalog.geonorge.no/metadata/';

export function seaLayerMetas(): LayerMeta[] {
  return [
    {
      ...LAYER,
      id: SEA_NOTICES_ID,
      title: 'Notices & warnings',
      description:
        'What is wrong with the chart or on the water now: lights that are out, wrecks, cable work, ' +
        'firing exercises, planned changes and chart corrections. Tap one to read it.',
      attribution: '© Kystverket, Kartverket',
      metadataUrl: 'https://www.kartverket.no/til-sjos/efs',
      minzoom: 4,
      coverageNote:
        'Kystverket’s warnings in force and Kartverket’s fortnightly notices. Warnings that state no ' +
        'position are not on the map, and local warnings on VHF are not here at all. Corrections go ' +
        'back two years: the chart in Atlas already has them, the one in a plotter may not.',
      profiles: [...LAYER.profiles],
    },
    {
      ...LAYER,
      id: SEA_MARKS_ID,
      title: 'Lights & marks',
      description:
        'Lights with their colour sectors, buoys, poles, cairns and leading lines. Tap one for its ' +
        'rhythm in plain words, its range and which side to pass.',
      attribution: '© Kystverket (NLOD)',
      metadataUrl: 'https://www.kystverket.no/navigasjonstjenester/fyr-og-merker/',
      minzoom: 9,
      coverageNote:
        'Kystverket’s own register. Private and municipal marks are often missing, and the coloured ' +
        'slices show directions, not how far a light carries. A light nobody has reported can still be out.',
      profiles: [...LAYER.profiles],
    },
    {
      ...LAYER,
      id: HARBOURS_ID,
      title: 'Harbours & guest berths',
      description:
        'Harbours from the Norwegian Pilot Guide: quays, guest berths, fuel, water, power, showers and ' +
        'who to call. G has guest berths.',
      attribution: '© Kartverket, Den norske los',
      metadataUrl: `${KATALOG}da02e139-8854-4d2a-92c1-50146c4462c7`,
      minzoom: 5,
      coverageNote:
        'About 480 harbours, far from every marina. Services are what the guide’s text mentions; the ' +
        'date on the card says how old that text is. Call ahead when it matters.',
      profiles: [...LAYER.profiles],
    },
    {
      ...LAYER,
      id: DANGEROUS_WAVES_ID,
      title: 'Dangerous waves',
      description:
        'The 24 stretches of coast known for steep and breaking seas, and the wind that sets each off.',
      attribution: '© Kartverket (CC BY 4.0)',
      metadataUrl: `${KATALOG}1cdf2c9d-f9b5-4a66-8563-62c7600db245`,
      minzoom: 4,
      coverageNote:
        'Known trouble spots, not a forecast. Steep seas happen outside them too, wherever current ' +
        'meets waves.',
      profiles: [...LAYER.profiles],
    },
    {
      ...LAYER,
      id: PILOT_GUIDE_ID,
      title: 'Pilot guide',
      description:
        'Den norske los: how each stretch of water behaves, its currents, dangers and approaches. ' +
        'Orange has a caution.',
      attribution: '© Kartverket, Den norske los',
      metadataUrl: `${KATALOG}da02e139-8854-4d2a-92c1-50146c4462c7`,
      minzoom: 7,
      coverageNote:
        'The guide’s own text, shortened by nothing. A dot stands for the whole stretch it describes.',
      profiles: [...LAYER.profiles],
    },
    {
      ...LAYER,
      id: SHIP_TRAFFIC_ID,
      title: 'Ships',
      description: 'Ships sending their position now, with name, speed and course.',
      attribution: '© Kystverket (NLOD)',
      metadataUrl: 'https://www.kystverket.no/en/sea-transport-and-ports/ais/',
      minzoom: 7,
      coverageNote:
        'Leaves out leisure craft under 45 m, fishing vessels under 15 m and everyone without a ' +
        'transmitter. Positions can be minutes old. Never use it to judge whether the way is clear.',
      profiles: [...LAYER.profiles],
    },
    {
      ...LAYER,
      id: REFERENCE_ROUTES_ID,
      title: 'Ship routes',
      description: 'Kystverket’s reference routes: where larger ships are likely to come from.',
      attribution: '© Kystverket (NLOD)',
      metadataUrl: 'https://www.routeinfo.no/',
      minzoom: 5,
      coverageNote:
        'Made for ships of 70–150 m with up to 9 m draught. Useful for knowing where to expect them, ' +
        'not as a route for a small boat.',
      profiles: [...LAYER.profiles],
    },
  ];
}

export interface SeaApi {
  metas: LayerMeta[];
}

export function registerSeaApi(
  app: FastifyInstance,
  opts: SeaApiOptions & { dataDir: string },
): SeaApi {
  const now = opts.now ?? Date.now;
  const status = opts.status;
  const ctx: SourceContext = {
    fetchImpl: opts.fetchImpl ?? fetch,
    now,
    pageGapMs: opts.pageGapMs ?? 500,
  };
  const dir = path.join(opts.dataDir, 'sea');
  for (const { id, label } of Object.values(SEA_STATUS)) {
    status?.register(id, label, SEA_STATUS_GROUP);
  }

  const dataset = <T>(
    source: keyof typeof SEA_STATUS,
    name: string,
    ttlMs: number,
    overdueMs: number,
    load: (ctx: SourceContext) => Promise<T>,
    detail: (data: T) => string,
  ): SeaDataset<T> => {
    // A gate each: they are different hosts, and one resting darkens only itself.
    const gate = new UpstreamGate({
      maxConcurrent: 1,
      baseBackoffMs: MINUTE,
      maxBackoffMs: HOUR,
      ...opts.upstream,
    });
    const report = upstreamReporter(status, SEA_STATUS[source].id, gate);
    const set: SeaDataset<T> = new SeaDataset<T>({
      name,
      dir,
      version: 1,
      ttlMs,
      overdueMs,
      gate,
      load: () => load(ctx),
      now,
      report: (ok, error) => {
        report(ok, error);
        const held = set.peek();
        if (ok && held) status?.setDetail(SEA_STATUS[source].id, detail(held.data));
      },
    });
    return set;
  };

  const navco = dataset('navco', 'navco', 30 * MINUTE, 90 * MINUTE, loadNavco, (d) =>
    [
      `${d.notices.length} warnings on the map`,
      ...(d.unplaced.length > 0 ? [`${d.unplaced.length} without a position`] : []),
    ].join(', '),
  );
  const efs = dataset('efs', 'efs', 3 * HOUR, 12 * HOUR, loadEfsNotices, (d) => `${d.length} notices`); // prettier-ignore
  const corrections = dataset('efs', 'efs-corrections', DAY, 14 * DAY, loadEfsCorrections, (d) => `${d.length} corrections`); // prettier-ignore
  const marks = dataset('marks', 'marks', 3 * DAY, 60 * DAY, loadMarks, (d) => `${d.marks.length} marks`); // prettier-ignore
  const limits = dataset('limits', 'speed-limits', 7 * DAY, 60 * DAY, loadSpeedLimits, (d) => `${d.areas} areas`); // prettier-ignore
  const los = dataset('los', 'pilot-guide', 7 * DAY, 60 * DAY, loadPilotGuide, (d) => `${d.water.length} waters, ${d.harbours.length} harbours`); // prettier-ignore
  const routes = dataset('routes', 'reference-routes', 7 * DAY, 30 * DAY, loadReferenceRoutes, (d) => `${d.length} routes`); // prettier-ignore
  const slow = [marks, limits, los, corrections, routes];

  /** Serves one country-sized body, gzipped once per version rather than per phone. */
  const zip = promisify(gzip);
  const packed = new Map<string, { version: string; json: string; gz: Promise<Buffer> }>();
  const sendWhole = async (
    request: FastifyRequest,
    reply: FastifyReply,
    name: string,
    version: string,
    maxAgeS: number,
    build: () => unknown,
  ) => {
    let entry = packed.get(name);
    if (entry?.version !== version) {
      const json = JSON.stringify(build());
      entry = { version, json, gz: zip(json) };
      packed.set(name, entry);
    }
    reply
      .header('cache-control', `public, max-age=${maxAgeS}`)
      .header('vary', 'accept-encoding')
      .type('application/json; charset=utf-8');
    if (!/\bgzip\b/.test(String(request.headers['accept-encoding'] ?? '')))
      return reply.send(entry!.json);
    return reply.header('content-encoding', 'gzip').send(await entry!.gz);
  };

  const guard = async (
    request: FastifyRequest,
    reply: FastifyReply,
    what: string,
    answer: () => Promise<unknown>,
  ) => {
    try {
      return await answer();
    } catch (error) {
      if (error instanceof UpstreamBusyError) return sendBusy(reply, error, `${what} not ready`);
      request.log.error({ err: error }, `${what} failed`);
      return reply.code(502).send({ error: `${what} unavailable` });
    }
  };

  const collection = (features: unknown[], asOf: number) => ({
    type: 'FeatureCollection',
    features,
    asOf,
  });

  // --- Notices -----------------------------------------------------------

  type NoticeParts = { notices: SeaNotice[]; sources: SeaNoticeSource[]; unplaced: string[] };
  /** Every source that answers; one that does not is named, not dropped in silence. */
  const allNotices = async (): Promise<NoticeParts> => {
    const parts = await Promise.allSettled([
      navco.get().then((d) => ({ asOf: d.asOf, notices: d.data.notices, unplaced: d.data.unplaced })), // prettier-ignore
      efs.get().then((d) => ({ asOf: d.asOf, notices: d.data, unplaced: [] })),
      corrections.get().then((d) => ({ asOf: d.asOf, notices: d.data, unplaced: [] })),
    ]);
    const names = ['Kystverket warnings', 'Kartverket notices', 'Kartverket corrections'];
    const failed = parts.flatMap((p) => (p.status === 'rejected' ? [p.reason as unknown] : []));
    if (failed.length === parts.length) throw failed[0];
    return {
      notices: parts.flatMap((p) => (p.status === 'fulfilled' ? p.value.notices : [])),
      unplaced: parts.flatMap((p) => (p.status === 'fulfilled' ? p.value.unplaced : [])),
      sources: parts.map((p, i) => ({
        name: names[i]!,
        asOf: p.status === 'fulfilled' ? p.value.asOf : null,
      })),
    };
  };
  const versionOf = (sources: SeaNoticeSource[]) => sources.map((s) => s.asOf ?? 0).join('-');

  app.get(`/api/overlay/${SEA_NOTICES_ID}/features`, (request, reply) =>
    guard(request, reply, 'sea notices', async () => {
      const { notices, sources, unplaced } = await allNotices();
      return sendWhole(request, reply, 'notices-map', versionOf(sources), 300, () => ({
        type: 'FeatureCollection',
        // Quiet ones first: what is drawn last lies on top.
        features: [...notices]
          .sort((a, b) => Number(b.kind === 'correction') - Number(a.kind === 'correction'))
          .flatMap(seaNoticeFeatures),
        sources,
        unplaced,
      }));
    }),
  );

  // The same notices as records, for `noticesAlongRoute`.
  app.get('/api/sea/notices', (request, reply) =>
    guard(request, reply, 'sea notices', async () => {
      const { notices, sources, unplaced } = await allNotices();
      return sendWhole(
        request,
        reply,
        'notices',
        versionOf(sources),
        300,
        (): SeaNoticesResponse => ({ notices, sources, unplaced }),
      );
    }),
  );

  // --- Lights and marks --------------------------------------------------

  const CELL = 0.2;
  type MarksIndex = {
    source: SeaData<MarksData>;
    faults: string;
    grid: Map<string, SeaMark[]>;
    reports: Map<string, MarkReport>;
  };
  let index: MarksIndex | null = null;
  const cellKey = (lng: number, lat: number) =>
    `${Math.floor(lng / CELL)}/${Math.floor(lat / CELL)}`;

  const marksIndex = async (): Promise<MarksIndex> => {
    const source = await marks.get();
    // Reports decorate the marks; a mark never waits for them.
    void navco.get().catch(() => {});
    void efs.get().catch(() => {});
    const faults = `${navco.peek()?.asOf ?? 0}-${efs.peek()?.asOf ?? 0}-${seaDate(now())}`;
    if (index?.source === source && index.faults === faults) return index;
    const grid = index?.source === source ? index.grid : new Map<string, SeaMark[]>();
    if (grid.size === 0) {
      for (const mark of source.data.marks) {
        const key = cellKey(mark.at.lng, mark.at.lat);
        const cell = grid.get(key);
        if (cell) cell.push(mark);
        else grid.set(key, [mark]);
      }
    }
    const lights = source.data.marks.filter((m) => m.kind === 'light');
    index = {
      source,
      faults,
      grid,
      reports: lightReports(
        lights,
        [...(navco.peek()?.data.notices ?? []), ...(efs.peek()?.data ?? [])],
        now(),
      ),
    };
    return index;
  };

  const boxOf = (request: FastifyRequest): LngLatBbox | null => {
    const parts = String((request.query as { bbox?: string }).bbox ?? '')
      .split(',')
      .map(Number);
    if (parts.length !== 4 || !parts.every(Number.isFinite)) return null;
    const [w, s, e, n] = parts as LngLatBbox;
    return w < e && s < n && Math.abs(s) <= 90 && Math.abs(n) <= 90 ? [w, s, e, n] : null;
  };

  app.get(`/api/overlay/${SEA_MARKS_ID}/features`, (request, reply) =>
    guard(request, reply, 'lights and marks', async () => {
      const asked = boxOf(request);
      if (!asked) return reply.code(400).send({ error: 'bbox=west,south,east,north required' });
      const [w, s, e, n] = snapLabelBbox(asked, 0.05);
      const width = e - w;
      // A wide view gets the lights alone; the marks join where they can be told apart.
      if (width > 8 || n - s > 6) {
        return reply.send(collection([], 0));
      }
      const { source, grid, reports } = await marksIndex();
      const inside = ([lng, lat]: LngLat) => lng >= w && lng <= e && lat >= s && lat <= n;
      const features: SeaMarkFeature[] = [];
      for (let x = Math.floor(w / CELL); x <= Math.floor(e / CELL); x++) {
        for (let y = Math.floor(s / CELL); y <= Math.floor(n / CELL); y++) {
          for (const mark of grid.get(`${x}/${y}`) ?? []) {
            if (!inside([mark.at.lng, mark.at.lat])) continue;
            if (width > 1.6 && mark.kind !== 'light') continue;
            const all = seaMarkFeatures(mark, reports.get(mark.id));
            features.push(...(width > 0.9 ? all.slice(-1) : all));
          }
        }
      }
      for (const line of source.data.lines) {
        if (width <= 1.6 && line.line.some(inside)) features.push(leadingLineFeature(line));
      }
      return reply
        .header('cache-control', 'public, max-age=600')
        .send(collection(features, source.asOf));
    }),
  );

  // --- Speed limits as shapes --------------------------------------------

  app.get<{ Params: { x: string; y: string } }>('/api/sea/speed-limits/:x/:y', (request, reply) =>
    guard(request, reply, 'speed limits', async () => {
      const x = Number(request.params.x);
      const y = Number(request.params.y);
      if (![x, y].every((v) => Number.isInteger(v) && v >= 0 && v < SPEED_LIMIT_CELLS)) {
        return reply.code(400).send({ error: 'no such cell' });
      }
      const { data, asOf } = await limits.get();
      const body: SeaSpeedLimitCell = {
        x,
        y,
        asOf: new Date(asOf).toISOString().slice(0, 10),
        areas: data.cells[`${x}/${y}`] ?? [],
      };
      return reply.header('cache-control', 'public, max-age=21600').send(body);
    }),
  );

  // --- Whole-country layers ----------------------------------------------

  app.get(`/api/overlay/${HARBOURS_ID}/features`, (request, reply) =>
    guard(request, reply, 'harbours', async () => {
      const { data, asOf } = await los.get();
      return sendWhole(request, reply, 'harbours', String(asOf), 21_600, () =>
        collection(data.harbours, asOf),
      );
    }),
  );
  app.get(`/api/overlay/${PILOT_GUIDE_ID}/features`, (request, reply) =>
    guard(request, reply, 'pilot guide', async () => {
      const { data, asOf } = await los.get();
      return sendWhole(request, reply, 'pilot-guide', String(asOf), 21_600, () =>
        collection(data.water, asOf),
      );
    }),
  );
  app.get(`/api/overlay/${REFERENCE_ROUTES_ID}/features`, (request, reply) =>
    guard(request, reply, 'reference routes', async () => {
      const { data, asOf } = await routes.get();
      return sendWhole(request, reply, 'reference-routes', String(asOf), 21_600, () =>
        collection(data, asOf),
      );
    }),
  );
  app.get(`/api/overlay/${DANGEROUS_WAVES_ID}/features`, (request, reply) =>
    guard(request, reply, 'dangerous waves', () =>
      sendWhole(request, reply, 'dangerous-waves', '1', 86_400, dangerousWaveFeatures),
    ),
  );

  // --- Ships -------------------------------------------------------------

  const aisGate = new UpstreamGate();
  const ships = new ShipFeed({
    now,
    report: upstreamReporter(status, SEA_STATUS.ais.id, aisGate),
    ...opts.ships,
  });
  app.addHook('onClose', () => ships.close());
  app.get(`/api/overlay/${SHIP_TRAFFIC_ID}/features`, async (request, reply) => {
    const box = boxOf(request);
    if (!box) return reply.code(400).send({ error: 'bbox=west,south,east,north required' });
    ships.watch();
    // The first look opens the stream; a few seconds of it beats an empty map.
    for (let i = 0; i < 16 && (ships.listeningSince ?? now()) > now() - 3_000; i++) {
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (ships.listeningSince === null) {
      return sendBusy(reply, new UpstreamBusyError(15), 'ship positions not available');
    }
    return reply.header('cache-control', 'no-store').send(ships.inBox(box));
  });

  if (opts.warm ?? process.env.NODE_ENV !== 'test') {
    // One after the other, a while after start: none of it is urgent, and the
    // speed limits alone are 77 MB.
    const sweep = async () => {
      for (const set of slow) {
        await set.keepFresh().catch((error: unknown) => {
          app.log.warn({ err: error }, 'sea register refresh failed');
        });
      }
    };
    const first = setTimeout(() => void sweep(), 20_000);
    const timer = setInterval(() => void sweep(), KEEP_FRESH_MS);
    first.unref();
    timer.unref();
    app.addHook('onClose', () => {
      clearTimeout(first);
      clearInterval(timer);
    });
  }

  return { metas: seaLayerMetas() };
}

/** Lights a notice in force says are out, by the light's number or by its position. */
export function lightReports(
  lights: readonly SeaMark[],
  notices: readonly SeaNotice[],
  at: number,
): Map<string, MarkReport> {
  const out = new Map<string, MarkReport>();
  for (const notice of notices) {
    const fault = reportsLightFault(notice, at);
    if (!fault || notice.geometry.type !== 'MultiPoint') continue;
    const text = `${fault} · ${notice.ref}, ${seaDate(notice.publishedAt)}`;
    for (const [lng, lat] of notice.geometry.coordinates) {
      let best: { id: string; m: number } | null = null;
      for (const light of lights) {
        if (Math.abs(light.at.lat - lat) > 0.01 || Math.abs(light.at.lng - lng) > 0.03) continue;
        const numbered = light.number !== undefined && notice.text.includes(light.number);
        const m = numbered ? 0 : haversineM(light.at, { lat, lng });
        if (m <= FAULT_WITHIN_M && (!best || m < best.m)) best = { id: light.id, m };
      }
      if (best) out.set(best.id, { text });
    }
  }
  return out;
}
