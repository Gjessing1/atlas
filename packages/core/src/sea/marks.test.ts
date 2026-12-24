import { describe, expect, it } from 'vitest';

import { haversineM } from '../geo.js';
import { lightCharacter, sectorWords } from './lights.js';
import {
  leadingLine,
  leadingLineFeature,
  lightSector,
  mergeMarks,
  seaBuoy,
  seaLight,
  seaMarkFeatures,
  seaMarkIdentify,
  seaPole,
} from './marks.js';

describe('lightCharacter', () => {
  it.each([
    ['Oc (2) WRG 8s', 'Oc(2) WRG 8s', 'Occulting: mostly on, goes dark twice every 8 s'],
    ['Iso R 4s', 'Iso R 4s', 'Isophase: on and off for equal time every 4 s'],
    ['Fl W 5s', 'Fl W 5s', 'Flashing: one flash every 5 s'],
    ['Fl (3) G 10s', 'Fl(3) G 10s', 'Flashing: three flashes every 10 s'],
    ['Q', 'Q', 'Quick: flashes about once a second'],
    ['Q (6) W LFl 15s', 'Q(6)+LFl W 15s', '6 quick flashes, then a long one, every 15 s'],
    ['Fast lys R', 'F R', 'Steady, does not blink'],
    ['Oc 6s', 'Oc 6s', 'Occulting: mostly on, goes dark once every 6 s'],
  ])('puts %s in words', (raw, chart, words) => {
    expect(lightCharacter(raw)).toMatchObject({ chart, words });
  });

  it('describes nothing it does not know', () => {
    for (const raw of ['Udefinert', 'Al WR 4s', '', null]) expect(lightCharacter(raw)).toBeNull();
  });
});

it('writes sectors by colour, white first, as bearings to steer by', () => {
  expect(
    sectorWords([
      { color: 'G', from: 330, to: 336 },
      { color: 'W', from: 336, to: 22 },
      { color: 'R', from: 22, to: 34 },
    ]),
  ).toBe('White 336–022° · green 330–336° · red 022–034°');
});

const at = { lat: 59, lng: 10 };
const light = seaLight(
  {
    objectid: 7,
    navn: 'Grip',
    karakter: 'Oc (2) WRG 8s',
    klasse: 'FS Fyrstasjon',
    rekkevidde_hvit: 12.4,
    rekkevidde_rod: 0,
    sjomerke_nr: '353500',
    oppdatert_dato: Date.UTC(2026, 11, 17),
  },
  at,
  [
    { color: 'R', from: 22, to: 34 },
    { color: 'W', from: 336, to: 22 },
  ],
);

describe('marks', () => {
  it('reads a sector light', () => {
    expect(light).toMatchObject({
      id: 'l7',
      kind: 'light',
      type: 'lighthouse',
      name: 'Grip',
      range: 'White 12.4 nm',
      number: '353500',
      updated: '2026-12-17',
    });
    expect(light.sectors!.map((s) => s.from)).toEqual([22, 336]);
  });

  it('paints a sector on the side its light shines, opposite the bearing to it', () => {
    // Red is seen steering 022–034°, so by a boat south-west of the light.
    const red = seaMarkFeatures(light)[0]!;
    expect(red.properties['kind']).toBe('sector');
    const ring = (red.geometry as { coordinates: [number, number][][] }).coordinates[0]!;
    const [lng, lat] = ring[Math.floor(ring.length / 2)]!;
    expect(lat).toBeLessThan(at.lat);
    expect(lng).toBeLessThan(at.lng);
  });

  it('says on which side to pass a buoy, and joins it with the light standing on it', () => {
    const buoy = seaBuoy(
      { objectid: 3, type_id: 'Styrbord Lateral', farge_1: 'Grønn', boye_form: 'Stake' },
      { lat: 59.00005, lng: 10 },
    );
    expect(buoy).toMatchObject({ type: 'spar buoy', name: 'Unnamed', colors: 'green' });
    expect(buoy.meaning).toMatch(/^Keep it to your right when coming in from sea/);
    const far = { ...buoy, id: 'b4', at: { lat: 59.01, lng: 10 } };
    const merged = mergeMarks([light], [buoy, far]);
    expect(merged.map((m) => m.id)).toEqual(['l7', 'b4']);
    expect(merged[0]!.meaning).toBe(buoy.meaning);
    expect(light.meaning).toBeUndefined();
    expect(haversineM(at, buoy.at)).toBeLessThan(15);
  });

  it('takes a topmark direction of 0 for "not recorded"', () => {
    const pole = (deg: number) =>
      seaPole({ objectid: 1, klasse: 'SG Stang', toppmerke_type: 'Viser', toppmerke_retning: deg }, at); // prettier-ignore
    expect(pole(0).topmark).toBe('Arrow towards the navigable side');
    expect(pole(45).topmark).toBe('Arrow towards 045°, the navigable side');
  });

  it('reads a leading line and its sector rows strictly', () => {
    const line = leadingLine({ objectid: 1, retning_verdi: 47.4 }, [[10, 59], [10.1, 59.1]], true)!; // prettier-ignore
    expect(leadingLineFeature(line).properties).toMatchObject({ kind: 'leading', label: '047°' });
    expect(leadingLine({ objectid: 1 }, [[10, 59], [10.1, 59.1]], true)).toBeNull(); // prettier-ignore
    const row = { sektor_tekst: 'R', retning_sektorlinje_1: 1, retning_sektorlinje_2: 2 };
    expect(lightSector({ ...row, fknavinst: 'x' })).toMatchObject({ light: 'x', color: 'R' });
    expect(lightSector(row)).toBeNull();
    expect(lightSector({ ...row, fknavinst: 'x', sektor_tekst: 'Udefinert' })).toBeNull();
  });
});

describe('seaMarkIdentify', () => {
  it('leads with what is wrong with the light', () => {
    const point = seaMarkFeatures(light, { text: 'Unlit · Navco 507/26' }).at(-1)!;
    const card = seaMarkIdentify(point.properties)!;
    expect(card.title).toBe('Grip · lighthouse');
    expect(Object.keys(card.properties)[0]).toBe('Reported');
    expect(card.properties['Source']).toBe('Kystverket, 17 Dec 2026');
  });

  it('says nothing for a sector slice', () => {
    expect(seaMarkIdentify(seaMarkFeatures(light)[0]!.properties)).toBeNull();
  });
});
