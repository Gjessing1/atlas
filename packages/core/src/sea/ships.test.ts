import { describe, expect, it } from 'vitest';

import {
  AisLineDecoder,
  decodeAisPayload,
  shipIdentify,
  shipProperties,
  shipsGap,
  shipTypeWord,
} from './ships.js';

/** Sentences published as decoder examples; the ships are long gone. */
const POSITION = '!AIVDM,1,1,,B,177KQJ5000G?tO`K>RA1wUbN0TKH,0*5C';
const STATIC = [
  '!AIVDM,2,1,1,A,55?MbV02;H;s<HtKR20EHE:0@T4@Dn2222222216L961O5Gf0NSQEp6ClRp8,0*1C',
  '!AIVDM,2,2,1,A,88888888880,2*25',
] as const;

describe('AisLineDecoder', () => {
  it('reads a position report', () => {
    const r = new AisLineDecoder().decode(POSITION)!;
    expect(r).toMatchObject({ mmsi: 477553000, status: 5, sog: 0, cog: 51, heading: 181 });
    expect(r.position!.lng).toBeCloseTo(-122.34583, 4);
    expect(r.position!.lat).toBeCloseTo(47.58283, 4);
  });

  it('joins the halves of a long message', () => {
    const decoder = new AisLineDecoder();
    expect(decoder.decode(STATIC[0])).toBeNull();
    expect(decoder.decode(STATIC[1])).toMatchObject({
      mmsi: 351759000,
      name: 'EVER DIADEM',
      shipType: 70,
      lengthM: 295,
      destination: 'NEW YORK',
    });
  });

  it('drops a second half whose first was lost, and a sentence with a wrong checksum', () => {
    expect(new AisLineDecoder().decode(STATIC[1])).toBeNull();
    expect(new AisLineDecoder().decode(POSITION.replace('*5C', '*5D'))).toBeNull();
    expect(new AisLineDecoder().decode('garbage')).toBeNull();
  });

  it('ignores what is not a ship', () => {
    expect(decodeAisPayload('4>kvmbiuHO`qGJPPPPNb4oW00000')).toBeNull();
    expect(decodeAisPayload('')).toBeNull();
  });
});

describe('a ship on the map', () => {
  const now = Date.UTC(2026, 11, 24, 12);
  const ship = (sog: number) =>
    shipProperties({ mmsi: 257000000, name: 'FJORD', sog, cog: 90, heading: 10, shipType: 60 }, now - 150_000); // prettier-ignore

  it('points along its course when moving and its heading when not', () => {
    expect(ship(8)).toMatchObject({ moving: true, rotation: 90 });
    expect(ship(0.2)).toMatchObject({ moving: false, rotation: 10 });
  });

  it('says how old the position is and who is not in the feed', () => {
    const card = shipIdentify({ ...ship(8) }, now)!;
    expect(card.title).toBe('FJORD');
    expect(card.properties).toMatchObject({
      Speed: '8.0 kn, course 090°',
      'Position from': '3 min ago',
      Source: 'Kystverket AIS; small craft are not in it',
    });
  });

  it('names types it knows and no others', () => {
    expect(shipTypeWord(36)).toBe('Sailing vessel');
    expect(shipTypeWord(84)).toBe('Tanker');
    expect(shipTypeWord(99)).toBeNull();
  });
});

it('says that ships are still coming in until each has had time to report', () => {
  expect(shipsGap(0, 60_000)).toMatch(/just started/);
  expect(shipsGap(0, 7 * 60_000)).toBeNull();
});
