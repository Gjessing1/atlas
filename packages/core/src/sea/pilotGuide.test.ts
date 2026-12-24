import { describe, expect, it } from 'vitest';

import { pilotEntry, pilotFeature, pilotIdentify } from './pilotGuide.js';
import { referenceRoute, referenceRoutesIdentify } from './referenceRoutes.js';

const escaped = (html: string) => html.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const place = (properties: Record<string, unknown>) => ({
  geometry: { coordinates: [8.96963, 63.60631] },
  properties: { id: 'a', title: 'Fillan', date_updated: '2025-09-17T11:14:02', ...properties },
});

describe('pilotEntry', () => {
  it('reads what a harbour offers, and who to call', () => {
    const entry = pilotEntry(
      'place',
      place({
        description_en: escaped(
          '<p><strong>Description</strong></p><p>Fillan has guest berths &amp; a marina.</p>',
        ),
        service_en: escaped('<p>Diesel and fresh water. Nearest shop is in Hitra. Showers.</p>'),
        contact: escaped(
          '<dl><dt>Telefon</dt><dd></dd><dd>12 34 56 78</dd><dt>VHF</dt><dd>12</dd></dl>',
        ),
      }),
    )!;
    expect(entry).toMatchObject({
      name: 'Fillan',
      kind: 'harbour',
      guest: true,
      services: 'guest berths, fuel, water, shower',
      phone: '12 34 56 78',
      vhf: '12',
      updated: '2025-09-17',
      norwegian: false,
    });
    expect(entry.text).toBe('Fillan has guest berths & a marina.');
  });

  it('does not count a service that is said to be missing', () => {
    const entry = pilotEntry('place', place({ description_en: 'A quay. No fuel. No guest berths.' })); // prettier-ignore
    expect(entry).toMatchObject({ guest: false });
    expect(entry).not.toHaveProperty('services');
  });

  it('falls back to Norwegian and says so', () => {
    const entry = pilotEntry('sailingdirections', place({ description_no: 'Strøm.', caution_no: 'Grunt.' }))!; // prettier-ignore
    expect(entry).toMatchObject({ kind: 'water', norwegian: true, caution: 'Grunt.' });
    const card = pilotIdentify(pilotFeature(entry).properties)!;
    expect(Object.keys(card.properties)).toEqual(['Caution', 'Details (Norwegian)', 'Source']);
    expect(card.properties['Source']).toBe('Den norske los, Kartverket, 17 Sept 2025');
  });

  it('skips an entry without words or a place', () => {
    expect(pilotEntry('place', place({}))).toBeNull();
    expect(pilotEntry('place', { properties: { description_en: 'x' } })).toBeNull();
  });
});

describe('reference routes', () => {
  const raw = (stop: string) => ({
    routeInfo: {
      vesselVoyage: 'NCA_1',
      routeName: 'NCA_Oslo_Moss_20250101',
      validityPeriodStop: stop,
    },
    waypoints: { waypoint: [{ position: { lat: 59, lon: 10 } }, { position: { lat: 60, lon: 11 } }] }, // prettier-ignore
  });
  const now = Date.UTC(2026, 11, 24);

  it('leaves out expired routes', () => {
    expect(referenceRoute(raw('2026-01-01T00:00:00'), new Map(), now)).toBeNull();
    expect(referenceRoute(raw('2027-01-01T00:00:00'), new Map(), now)).toMatchObject({
      geometry: { coordinates: [[10, 59], [11, 60]] }, // prettier-ignore
      properties: { name: 'Oslo Moss', validTo: '2027-01-01' },
    });
  });

  it('answers a shared fairway with one card that says who it is for', () => {
    const card = referenceRoutesIdentify([
      { id: '1', name: 'A' },
      { id: '1', name: 'A' },
      { id: '2', name: 'B' },
    ])!;
    expect(card.properties['Route']).toBe('A · B');
    expect(card.properties['Made for']).toMatch(/70–150 m/);
  });
});
