#!/usr/bin/env node

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { createHash } from 'node:crypto';

import { garminFixtureEnabled, handleGarminFixture } from './garmin-fixture.mjs';

const host = process.env.ATLAS_E2E_HOST ?? '0.0.0.0';
const port = Number(process.env.ATLAS_E2E_PORT ?? 3199);
const assetsRoot = process.env.ATLAS_E2E_ASSETS ?? '/mnt/data/atlas/assets';

const ORIGIN = { lat: 59.8337, lng: 10.4348 };
const DESTINATION = { lat: 59.9147, lng: 10.7333 };
const SAVED = { lat: 59.876, lng: 10.55 };
/** Intermediate stop on the transit fixture corridor. */
const INTERCHANGE = { lat: 59.8334, lng: 10.4343 };
const COMMUTE_STOPS = [
  { match: 'engelsrud', name: 'Engelsrud E2E', position: ORIGIN, stopId: 'NSR:StopPlace:59872' },
  { match: 'asker', name: 'Asker E2E', position: INTERCHANGE, stopId: 'NSR:StopPlace:59873' },
  { match: 'oslo', name: 'Oslo E2E', position: DESTINATION, stopId: 'NSR:StopPlace:58404' },
];
const routeQueries = [];

const json = (response, body, status = 200) => {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(body));
};

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function encodeShape(points, factor = 1_000_000) {
  let previousLat = 0;
  let previousLng = 0;
  let result = '';
  const encode = (current, previous) => {
    let value = (Math.round(current * factor) - Math.round(previous * factor)) << 1;
    if (value < 0) value = ~value;
    let encoded = '';
    while (value >= 0x20) {
      encoded += String.fromCharCode((0x20 | (value & 0x1f)) + 63);
      value >>= 5;
    }
    return encoded + String.fromCharCode(value + 63);
  };
  for (const point of points) {
    result += encode(point.lat, previousLat);
    result += encode(point.lng, previousLng);
    previousLat = point.lat;
    previousLng = point.lng;
  }
  return result;
}

function routeTrip(points, time = 780) {
  const from = points[0] ?? ORIGIN;
  const to = points.at(-1) ?? DESTINATION;
  const middle = {
    lat: (from.lat + to.lat) / 2 + 0.002,
    lng: (from.lng + to.lng) / 2 - 0.002,
  };
  const shape = [from, middle, to];
  return {
    trip: {
      units: 'kilometers',
      summary: { length: 19.4, time },
      legs: [
        {
          shape: encodeShape(shape),
          maneuvers: [
            {
              type: 1,
              instruction: 'Drive east on E2E Road.',
              verbal_succinct_transition_instruction: 'Drive east.',
              verbal_pre_transition_instruction: 'Drive east on E2E Road.',
              verbal_post_transition_instruction: 'Continue for 9 kilometers.',
              street_names: ['E2E Road'],
              length: 9,
              time: Math.round(time / 2),
              begin_shape_index: 0,
              end_shape_index: 1,
            },
            {
              type: 10,
              instruction: 'Turn right onto Fixture Street.',
              verbal_succinct_transition_instruction: 'Turn right.',
              verbal_pre_transition_instruction: 'Turn right onto Fixture Street.',
              verbal_post_transition_instruction: 'Continue for 10 kilometers.',
              street_names: ['Fixture Street'],
              length: 10.4,
              time: Math.round(time / 2),
              begin_shape_index: 1,
              end_shape_index: 2,
            },
            {
              type: 4,
              instruction: 'You have arrived at E2E Destination.',
              length: 0,
              time: 0,
              begin_shape_index: 2,
              end_shape_index: 2,
            },
          ],
        },
      ],
    },
  };
}

function searchResults(query, transit = false) {
  const lower = query.toLowerCase();
  if (lower.includes('origin')) {
    return [
      {
        name: 'E2E Origin',
        label: 'Asker, Norway',
        position: ORIGIN,
        ...(transit ? { transitStopId: 'NSR:StopPlace:59872' } : {}),
      },
    ];
  }
  if (lower.includes('destination')) {
    return [
      {
        name: 'E2E Destination',
        label: 'Oslo, Norway',
        position: DESTINATION,
        ...(transit ? { transitStopId: 'NSR:StopPlace:58404' } : {}),
      },
    ];
  }
  // The transit fixture corridor's three stops. Named for real places
  // rather than "E2E Origin" for one reason that shows on the widget: the
  // selector's chip is the *first word* of the far end (`directionShort`), so a
  // corridor whose ends both begin "E2E" would draw two chips reading "TO E2E"
  // and the regression could not tell the two directions apart.
  const stop = COMMUTE_STOPS.find((entry) => lower.includes(entry.match));
  if (stop) {
    return [
      {
        name: stop.name,
        label: 'Fixture, Norway',
        position: stop.position,
        ...(transit ? { transitStopId: stop.stopId } : {}),
      },
    ];
  }
  if (lower.includes('saved')) {
    return [{ name: 'E2E Saved Place', label: 'Fixture, Norway', position: SAVED }];
  }
  return [];
}

/** Two directions of one line from one platform pair, around the saved place. */
function nearbyTransit(more) {
  const stop = (id, name, distanceM, lines) => ({
    stop: {
      id: `NSR:StopPlace:${id}`,
      name,
      position: { lat: SAVED.lat + distanceM / 111_320, lng: SAVED.lng },
      distanceM,
    },
    departures: lines.flatMap((code) =>
      [4, 6, 14, 26].map((minutes, index) => {
        const direction = index % 2 === 0 ? 'inbound' : 'outbound';
        const at = Date.now() + minutes * 60_000;
        return {
          id: `${code}-${minutes}`,
          mode: 'bus',
          aimedDepartureMs: at,
          expectedDepartureMs: at,
          realtime: minutes < 10,
          cancelled: false,
          destination: direction === 'inbound' ? 'Sentrum' : 'Fjellet',
          direction,
          line: { id: `E2E:Line:${code}`, publicCode: code, colour: '#e60000', textColour: '#fff' },
          quay: { id: `NSR:Quay:${direction}`, publicCode: direction === 'inbound' ? 'A' : 'B' },
          situations: [],
          ...(direction === 'inbound'
            ? { heading: 80, via: ['Middle E2E', 'Harbour E2E'] }
            : { heading: 260, via: ['Forest E2E'] }),
          serviceJourneyId: `E2E:ServiceJourney:${code}-${minutes}`,
          serviceDate: '2026-12-23',
          stopPosition: 1,
        };
      }),
    ),
  });
  return {
    stops: [
      stop('1', 'Nearest E2E', 180, ['21', '31']),
      ...(more ? [stop('2', 'Farther E2E', 900, ['45'])] : []),
    ],
    more: !more,
  };
}

function transitService() {
  const at = [
    SAVED,
    { lat: SAVED.lat + 0.004, lng: SAVED.lng + 0.012 },
    { lat: SAVED.lat + 0.011, lng: SAVED.lng + 0.018 },
  ];
  const first = Date.now() + 4 * 60_000;
  return {
    serviceJourneyId: 'E2E:ServiceJourney:21-4',
    mode: 'bus',
    line: { id: 'E2E:Line:21', publicCode: '21', colour: '#e60000', textColour: '#fff' },
    destination: 'Sentrum',
    calls: ['Nearest E2E', 'Middle E2E', 'Sentrum E2E'].map((name, index) => {
      const ms = first + index * 180_000;
      return {
        position: index + 1,
        name,
        at: at[index],
        quay: { id: `NSR:Quay:${index}`, publicCode: 'A' },
        aimedArrivalMs: ms,
        expectedArrivalMs: ms,
        aimedDepartureMs: ms,
        expectedDepartureMs: ms,
        realtime: true,
        cancelled: false,
        alighting: true,
        situations: [],
      };
    }),
    // Entur's hops are precision 5, the routes above precision 6.
    shapes: [0, 1].map((hop) =>
      encodeShape(
        [at[hop], { lat: at[hop].lat + 0.003, lng: at[hop + 1].lng - 0.002 }, at[hop + 1]],
        1e5,
      ),
    ),
  };
}

function transitResult() {
  const start = Date.now() + 5 * 60_000;
  const board = start + 3 * 60_000;
  const arrive = board + 18 * 60_000;
  const end = arrive + 4 * 60_000;
  const origin = { name: 'E2E Origin', position: ORIGIN };
  const asker = {
    name: 'Asker stasjon',
    position: { lat: 59.8334, lng: 10.4343 },
    quay: { id: 'NSR:Quay:700', publicCode: '2' },
  };
  const oslo = {
    name: 'Nationaltheatret stasjon',
    position: { lat: 59.9154, lng: 10.7276 },
    quay: { id: 'NSR:Quay:477', publicCode: '3' },
  };
  const destination = { name: 'E2E Destination', position: DESTINATION };
  return {
    trips: [
      {
        startMs: start,
        endMs: end,
        durationMs: end - start,
        walkDistanceM: 520,
        legs: [
          {
            mode: 'foot',
            distanceM: 180,
            durationMs: board - start,
            aimedStartMs: start,
            expectedStartMs: start,
            aimedEndMs: board,
            expectedEndMs: board,
            realtime: false,
            from: origin,
            to: asker,
            intermediateStops: [],
            points: [ORIGIN, asker.position],
            situations: [],
          },
          {
            mode: 'rail',
            distanceM: 21_500,
            durationMs: arrive - board,
            aimedStartMs: board,
            expectedStartMs: board,
            aimedEndMs: arrive,
            expectedEndMs: arrive,
            realtime: true,
            from: asker,
            to: oslo,
            line: {
              id: 'VYG:Line:R14',
              publicCode: 'R14',
              name: 'Asker–Oslo',
              operator: 'Vy',
              headsign: 'Oslo S',
              colour: '#00685e',
              textColour: '#ffffff',
            },
            intermediateStops: [
              { name: 'Sandvika', position: { lat: 59.89, lng: 10.52 } },
              { name: 'Lysaker', position: { lat: 59.913, lng: 10.637 } },
            ],
            points: [asker.position, { lat: 59.89, lng: 10.57 }, oslo.position],
            situations: [],
          },
          {
            mode: 'foot',
            distanceM: 340,
            durationMs: end - arrive,
            aimedStartMs: arrive,
            expectedStartMs: arrive,
            aimedEndMs: end,
            expectedEndMs: end,
            realtime: false,
            from: oslo,
            to: destination,
            intermediateStops: [],
            points: [oslo.position, DESTINATION],
            situations: [],
          },
        ],
      },
    ],
    problems: [],
  };
}

function assetPath(urlPath) {
  const relative = normalize(decodeURIComponent(urlPath.slice('/assets/'.length))).replace(
    /^(\.\.(\/|\\|$))+/,
    '',
  );
  return join(assetsRoot, relative);
}

function serveAsset(requestPath, response) {
  const file = assetPath(requestPath);
  if (
    !file.startsWith(`${normalize(assetsRoot)}/`) ||
    !existsSync(file) ||
    !statSync(file).isFile()
  ) {
    json(response, { error: 'asset not found' }, 404);
    return;
  }
  const contentTypes = {
    '.json': 'application/json',
    '.pbf': 'application/x-protobuf',
    '.png': 'image/png',
  };
  response.writeHead(200, {
    'content-type': contentTypes[extname(file)] ?? 'application/octet-stream',
    'cache-control': 'no-store',
  });
  createReadStream(file).pipe(response);
}

const SHORE_LAYER = {
  id: 'shore-fishing',
  title: 'Shore fishing potential',
  attribution: 'E2E fixture',
  category: 'fishing',
  minzoom: 11,
  maxzoom: 13,
  defaultOpacity: 0.6,
  identify: false,
  profiles: ['potential'],
  derived: { vocabulary: 'fishing', legend: [] },
  options: [
    {
      key: 'target',
      label: 'Target',
      defaultValue: 'sjoorret-sjo',
      choices: [{ value: 'sjoorret-sjo', label: 'Sjøørret', group: 'Sea-run' }],
    },
  ],
};
const SHORE_SPOTS = {
  layer: 'shore-fishing',
  target: 'sjoorret-sjo',
  vocabulary: 'fishing',
  mode: 'habitat',
  spots: [
    {
      id: 'shore-0',
      position: { lat: 59.4, lng: 10.6 },
      cell: '11/1084/602',
      rank: 0.99,
      cellRank: 0.99,
      score: 99,
      band: 'prime',
      bandLabel: 'Prime',
      reason: 'A steep drop-off within a cast.',
      factors: [],
      access: null,
      stand: null,
    },
  ],
  pending: 0,
  flat: 0,
  accessAvailable: true,
  note: null,
};

/** The nautical chart and one layer to draw on it, for the scenario that keeps an area of it. */
const seaLayer = (id, title, extra = {}) => ({
  id,
  title,
  description: title,
  group: 'Water & depth',
  attribution: 'E2E fixture',
  maxzoom: 18,
  defaultOpacity: 1,
  identify: true,
  ...extra,
});
const SEA_LAYERS = [
  seaLayer('nautical-chart', 'Nautical chart', {
    covers: true,
    coversLabels: true,
    coverageNote: 'Soundings are measured from chart datum.',
    offlineArea: { maxzoom: 15 },
  }),
  seaLayer('anchorages', 'Anchorages'),
];
/** A striped z6–12 archive over the Oslofjord: one tile, stored once. */
const CHART_ARCHIVE = Buffer.from(
  [
    'UE1UaWxlcwN/AAAAAAAAAGMAAAAAAAAA4gAAAAAAAABsAAAAAAAAAE4BAAAAAAAAAAAAAAAAAABOAQAAAAAAAI8AAA',
    'AAAAAAJwEAAAAAAAAbAAAAAAAAAAEAAAAAAAAAAQIBAgYMAOoyBoCvKiMA/KwGwAO0IwYA828GoFlvIx+LCAAAAAAA',
    'Av+S/qP6vfDOceZ38/h2/rZgY+FhO/H2MSOLMDOvkTjL7G397AI+PCYnGGNZeFgYGZk4mJi4mJiYmBhZ1ZiZmDg4WE',
    'RmMIIF+hnJgXgAIAAA//+40Wy4mAAAAB+LCAAAAAAAAv8syzEKAkEMQNGryK/TuIXF9HuQKKsOmGQJUVzFu8ug5fvw',
    '32hV9uO9ejiNeZoRzpGmRWP1C4Lp8xVhNPbTYPc/DwiutvzG3emqWQi1rSPFY8mbbny+AQAA//+1z/UQZQAAAIlQTk',
    'cNChoKAAAADUlIRFIAAAEAAAABAAEDAAAAZrw6JQAAAAZQTFRFv+b199mMXKgYjQAAAERJREFUeJztykEBADAQAqA1',
    'sH/Li7AIBhDevBRPEITZcIUgCLshhSAIu+EKQRB2QwpBEHbDFYIg7IYUgiDshisEQZgNH9c88OL+UmQAAAAAAElFTk',
    'SuQmCC',
  ].join(''),
  'base64',
);
const chartJobs = [];

/** The first copy comes back 23 days old, so the app has something to refresh; the next is fresh. */
function chartJob({ name, bbox, layer, replaces }) {
  const id = `custom-00000000-0000-4000-8000-00000000000${chartJobs.length}`;
  const builtAt = Date.now() - (replaces ? 0 : 23 * 86_400_000);
  const version = Math.floor(builtAt / 1000);
  const job = {
    id,
    name,
    bbox,
    layer,
    ...(replaces ? { replaces } : {}),
    status: 'done',
    progress: 1,
    detail: 'Ready to download',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    manifest: {
      id: replaces ?? id,
      name,
      bbox,
      version,
      builtAt,
      compat: { schema: 3, minRuntime: 2 },
      downloadBase: `/region-jobs/files/${id}`,
      custom: true,
      files: {
        layers: [
          {
            kind: 'imagery',
            layer,
            path: `chart-${version}.pmtiles`,
            bytes: CHART_ARCHIVE.length,
            sha256: createHash('sha256').update(CHART_ARCHIVE).digest('hex'),
            minzoom: 6,
            maxzoom: 12,
          },
        ],
      },
    },
  };
  chartJobs.push(job);
  return job;
}

/** One file, from the byte the downloader asks for: it resumes with a Range. */
function serveArchive(request, response) {
  const from = Number(/^bytes=(\d+)-/.exec(request.headers.range ?? '')?.[1] ?? 0);
  const body = CHART_ARCHIVE.subarray(from);
  response.writeHead(from > 0 ? 206 : 200, {
    'content-type': 'application/octet-stream',
    'content-length': body.length,
    ...(from > 0
      ? {
          'content-range': `bytes ${from}-${CHART_ARCHIVE.length - 1}/${CHART_ARCHIVE.length}`,
        }
      : {}),
  });
  response.end(body);
}

const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url ?? '/', `http://${request.headers.host ?? 'localhost'}`);
    // `/coast` is this backend with the shore surface in its catalog, for the scenario that needs
    // one. The rest expect none.
    const coast = url.pathname.startsWith('/coast/');
    if (coast) url.pathname = url.pathname.slice('/coast'.length);
    // `/sea` likewise, with the nautical chart.
    const sea = url.pathname.startsWith('/sea/');
    if (sea) url.pathname = url.pathname.slice('/sea'.length);
    if (url.pathname.startsWith('/assets/')) return serveAsset(url.pathname, response);
    if (url.pathname.startsWith('/api/tiles/')) {
      response.writeHead(200, { 'content-type': 'application/vnd.mapbox-vector-tile' });
      return response.end(Buffer.alloc(0));
    }
    if (url.pathname === '/api/health') {
      return json(response, {
        status: 'ok',
        app: 'Atlas E2E',
        gitSha: 'android-regression-fixture',
        sync: garminFixtureEnabled,
        registration: garminFixtureEnabled ? 'open' : 'closed',
      });
    }
    if (await handleGarminFixture(url, request, response, { json, readJson })) return;
    if (url.pathname === '/api/layers') {
      return json(response, { layers: coast ? [SHORE_LAYER] : sea ? SEA_LAYERS : [] });
    }
    if (url.pathname === '/api/overlay/nautical-chart/identify') {
      return json(response, {
        results: [{ Tide: 'Rising until 22:21', 'Next high water': 'Wed 22:21 · 162 cm' }],
        atlasRows: [['Tide']],
      });
    }
    if (url.pathname === '/api/overlay/anchorages/identify') {
      return json(response, { results: [{ Status: 'Public' }] });
    }
    if (url.pathname === '/api/chart-jobs' && request.method === 'POST') {
      return json(response, chartJob(await readJson(request)));
    }
    if (url.pathname.startsWith('/api/region-jobs/')) {
      const job = chartJobs.find(({ id }) => url.pathname.endsWith(`/${id}`));
      return job ? json(response, job) : json(response, { error: 'region job not found' }, 404);
    }
    if (url.pathname.startsWith('/region-jobs/files/') && url.pathname.endsWith('.pmtiles')) {
      return serveArchive(request, response);
    }
    if (url.pathname === '/api/potential/shore/conditions') {
      const now = Date.now();
      return json(response, {
        tides: {
          station: 'Viker',
          events: [
            { kind: 'low', at: now + 60 * 60_000, heightCm: 45 },
            { kind: 'high', at: now + 6 * 60 * 60_000, heightCm: 80 },
          ],
        },
      });
    }
    if (url.pathname === '/api/potential/prepare') {
      return json(response, { cells: [], ready: 0, working: 0, outsideCoverage: false });
    }
    if (/^\/api\/potential\/shore-fishing\/[^/]+\/spots$/.test(url.pathname)) {
      return json(response, SHORE_SPOTS);
    }
    if (url.pathname === '/api/regions') return json(response, { regions: [] });
    if (url.pathname === '/api/app/version') return json(response, null, 404);
    if (url.pathname === '/api/search') {
      return json(response, { results: searchResults(url.searchParams.get('q') ?? '') });
    }
    if (url.pathname === '/api/search/reverse') {
      return json(response, {
        result: { name: 'E2E map point', label: 'Fixture, Norway', position: SAVED },
      });
    }
    if (url.pathname === '/api/transit/nearby') {
      return json(response, nearbyTransit(Number(url.searchParams.get('stops') ?? 0) > 6));
    }
    if (url.pathname === '/api/transit/service') return json(response, transitService());
    if (url.pathname === '/api/transit/stops') {
      return json(response, {
        results: searchResults(url.searchParams.get('q') ?? '', true),
      });
    }
    if (url.pathname === '/api/transit' && request.method === 'POST') {
      await readJson(request);
      return json(response, transitResult());
    }
    if (url.pathname === '/api/e2e/route-queries') {
      response.setHeader('connection', 'close');
      if (url.searchParams.has('clear')) routeQueries.length = 0;
      return json(response, routeQueries);
    }
    if (url.pathname === '/api/transit/stop-lines') {
      return json(response, {
        stop: { id: url.searchParams.get('stopId') ?? '', name: 'E2E stop' },
        lines: [
          { id: 'RUT:Line:280', publicCode: '280', name: 'Asker – Engelsrud', mode: 'bus' },
          { id: 'VYG:Line:R14', publicCode: 'R14', name: 'Asker – Oslo', mode: 'rail' },
        ],
      });
    }
    if (url.pathname === '/api/route' && request.method === 'POST') {
      const body = await readJson(request);
      routeQueries.push(body);
      if (routeQueries.length > 100) routeQueries.shift();
      const locations = Array.isArray(body.locations) ? body.locations : [];
      const points = locations.flatMap((point) =>
        typeof point?.lat === 'number' && typeof point?.lon === 'number'
          ? [{ lat: point.lat, lng: point.lon }]
          : [],
      );
      if (points.length < 2) return json(response, { message: 'two route points required' }, 400);
      const primary = routeTrip(points, 780);
      return json(response, {
        ...primary,
        ...(body.alternates ? { alternates: [routeTrip(points, 900)] } : {}),
      });
    }
    if (url.pathname === '/api/route/attributes' && request.method === 'POST') {
      const body = await readJson(request);
      const shape = Array.isArray(body.shape) ? body.shape : [];
      return json(response, {
        edges: [
          {
            begin_shape_index: 0,
            end_shape_index: Math.max(1, shape.length - 1),
            speed_limit: 80,
            road_class: 'primary',
            surface: 'paved_smooth',
            names: ['E2E Road'],
          },
        ],
      });
    }
    if (url.pathname === '/api/elevation/profile' && request.method === 'POST') {
      const body = await readJson(request);
      const points = Array.isArray(body.points) ? body.points : [];
      return json(response, {
        samples: points.map((_, index) => ({ elevationM: 100 + index * 5, source: 'E2E' })),
      });
    }
    if (url.pathname === '/api/elevation')
      return json(response, { elevationM: 120, source: 'E2E' });
    if (url.pathname === '/api/traffic/closures' && request.method === 'POST') {
      await readJson(request);
      return json(response, { closures: [] });
    }
    if (url.pathname === '/api/traffic/road-weather' && request.method === 'POST') {
      await readJson(request);
      return json(response, { checkedAt: new Date().toISOString(), matchedSites: 0, warnings: [] });
    }
    if (url.pathname === '/api/route/nvdb-limits' && request.method === 'POST') {
      await readJson(request);
      return json(response, { overrides: [] });
    }
    if (url.pathname === '/api/route/nvdb-lanes' && request.method === 'POST') {
      await readJson(request);
      return json(response, { overrides: [] });
    }
    if (url.pathname === '/api/route/nvdb-cameras' && request.method === 'POST') {
      await readJson(request);
      return json(response, { cameras: { points: [], sections: [] } });
    }
    return json(response, { error: 'fixture route not found', path: url.pathname }, 404);
  } catch (error) {
    return json(response, { error: error instanceof Error ? error.message : String(error) }, 500);
  }
});

server.listen(port, host, () => {
  console.log(`Atlas Android fixture server listening on http://${host}:${port}`);
});

// close() alone waits for every open connection, and something else may hold
// one forever: VS Code Remote's automatic port forwarding keeps sockets to
// 3199 open, which left run-regression.sh's cleanup waiting on us indefinitely.
const stop = () => {
  server.close(() => process.exit(0));
  server.closeAllConnections();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
