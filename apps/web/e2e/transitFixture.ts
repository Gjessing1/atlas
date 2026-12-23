import type { Page } from '@playwright/test';

export const PLACE = { lat: 59.9149, lng: 10.7153 };
const SOLLI = { lat: 59.9146, lng: 10.7189 };
const MIN = 60_000;

/** Precision-5 polyline, as Entur sends it. */
function encode(points: { lat: number; lng: number }[]): string {
  let out = '';
  let before = [0, 0];
  for (const { lat, lng } of points) {
    const now = [Math.round(lat * 1e5), Math.round(lng * 1e5)];
    for (const [i, value] of now.entries()) {
      const delta = value - before[i]!;
      let rest = delta < 0 ? ~(delta << 1) : delta << 1;
      while (rest >= 0x20) {
        out += String.fromCharCode((0x20 | (rest & 0x1f)) + 63);
        rest >>= 5;
      }
      out += String.fromCharCode(rest + 63);
    }
    before = now;
  }
  return out;
}

const notice = {
  id: 'n1',
  summary: 'Stop moved',
  description: 'Board on the other side of the road.',
  severity: 'normal',
};

function departure(line: string, destination: string, direction: string, inMin: number) {
  const at = Date.now() + inMin * MIN + 20_000;
  return {
    id: `${line}-${direction}-${inMin}`,
    mode: line === '13' ? 'tram' : 'bus',
    aimedDepartureMs: at,
    expectedDepartureMs: at,
    realtime: inMin < 20,
    cancelled: false,
    destination,
    direction,
    line: { id: `RUT:Line:${line}`, publicCode: line, colour: '#0b91ef', textColour: '#ffffff' },
    quay: { id: `NSR:Quay:${direction}`, publicCode: direction === 'inbound' ? 'A' : 'B' },
    // Line 21 stands for one whose route is not known.
    ...(line === '21'
      ? {}
      : direction === 'inbound'
        ? { heading: 80, via: ['Nationaltheatret', 'Jernbanetorget'] }
        : { heading: 235, via: ['Skøyen'] }),
    situations: line === '21' ? [notice] : [],
    serviceJourneyId: `RUT:ServiceJourney:${line}-${direction}-${inMin}`,
    serviceDate: '2026-12-23',
    stopPosition: 3,
  };
}

const both = (line: string, inbound: string, outbound: string, first: number) => [
  departure(line, inbound, 'inbound', first),
  departure(line, outbound, 'outbound', first + 1),
  departure(line, inbound, 'inbound', first + 10),
  departure(line, outbound, 'outbound', first + 21),
];

/** Where the listed stops are, all well inside one another's reach on a phone's map. */
export const STOPS = {
  Solli: SOLLI,
  'Niels Juels gate': { lat: 59.9172, lng: 10.7118 },
  Skillebekk: { lat: 59.9128, lng: 10.7085 },
};

const stop = (id: string, name: keyof typeof STOPS, distanceM: number, departures: unknown[]) => ({
  stop: { id: `NSR:StopPlace:${id}`, name, position: STOPS[name], distanceM },
  departures,
});

/** Two stops, more on asking, and a run of three stops whose line is published or not. */
export async function mockTransit(page: Page, { shapes = true } = {}) {
  const asked: URL[] = [];
  await page.route('**/api/transit/nearby**', (route) => {
    const url = new URL(route.request().url());
    asked.push(url);
    const more = Number(url.searchParams.get('stops') ?? 0) > 6;
    return route.fulfill({
      json: {
        stops: [
          stop('1', 'Solli', 199, [
            ...both('13', 'Ljabru', 'Øraker', 3),
            ...both('21', 'Helsfyr', 'Tjuvholmen', 5),
            ...both('31', 'Grorud', 'Fornebu', 7),
          ]),
          stop('2', 'Niels Juels gate', 329, both('20', 'Galgeberg', 'Skøyen', 6)),
          ...(more ? [stop('3', 'Skillebekk', 408, both('12', 'Kjelsås', 'Majorstuen', 6))] : []),
        ],
        more: !more,
      },
    });
  });
  await page.route('**/api/transit/service**', (route) => {
    const first = Date.now() + 6 * MIN;
    const at = [SOLLI, { lat: 59.913, lng: 10.7085 }, { lat: 59.9158, lng: 10.6995 }];
    return route.fulfill({
      json: {
        serviceJourneyId: 'RUT:ServiceJourney:1',
        mode: 'tram',
        line: { id: 'RUT:Line:13', publicCode: '13', colour: '#0b91ef', textColour: '#ffffff' },
        destination: 'Øraker',
        calls: ['Solli', 'Skillebekk', 'Skarpsno'].map((name, index) => ({
          position: 3 + index,
          name,
          at: at[index],
          quay: { id: `NSR:Quay:${index}`, publicCode: 'B' },
          aimedArrivalMs: first + index * 2 * MIN,
          expectedArrivalMs: first + index * 2 * MIN,
          aimedDepartureMs: first + index * 2 * MIN,
          expectedDepartureMs: first + index * 2 * MIN,
          realtime: true,
          cancelled: false,
          alighting: true,
          situations: [],
        })),
        shapes: shapes
          ? [
              encode([at[0]!, { lat: 59.9125, lng: 10.714 }, at[1]!]),
              encode([at[1]!, { lat: 59.914, lng: 10.703 }, at[2]!]),
            ]
          : [null, null],
      },
    });
  });
  return asked;
}

export async function openDepartures(page: Page) {
  await page.goto(`/#map=15/${PLACE.lat}/${PLACE.lng}&pin=${PLACE.lat}/${PLACE.lng}`);
  await page.waitForFunction(() => '__atlasMap' in window);
  const card = page.locator('.place-card');
  const marker = page.locator('.place-marker');
  await marker.waitFor();
  if (!(await card.isVisible())) await marker.click();
  await showDepartures(page);
}

/** On the place card already open. */
export async function showDepartures(page: Page) {
  await page.getByRole('button', { name: 'Departures', exact: true }).click();
  await page.locator('.nearby-departures .transit-row').first().waitFor();
}
