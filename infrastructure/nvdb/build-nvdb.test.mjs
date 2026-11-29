import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseLineParts,
  parseLineString,
  parseMultiLineString,
  tollStationFromObject,
  travelDirection,
} from './build-nvdb.mjs';

test('keeps disconnected speed-limit pieces as separate lines', () => {
  assert.deepEqual(
    parseLineParts('MULTILINESTRING Z ((59.1 10.1 0, 59.2 10.2 0), (60.2 11.2 0, 60.3 11.3 0))'),
    [
      [
        [59.1, 10.1],
        [59.2, 10.2],
      ],
      [
        [60.2, 11.2],
        [60.3, 11.3],
      ],
    ],
  );
  assert.equal(parseLineParts('LINESTRING (59.1 10.1, 59.2 10.2)').length, 1);
  assert.deepEqual(parseLineParts('POINT (59.1 10.1)'), []);
});

test('resolves the travel direction a limit binds from lanes and retning', () => {
  const at = (retning, ...lanes) => [{ retning, kjørefelt: lanes }];
  assert.equal(travelDirection(at('MED', '1', '3')), 1);
  assert.equal(travelDirection(at('MED', '2')), -1);
  assert.equal(travelDirection(at('MOT', '2', '4')), 1);
  assert.equal(travelDirection(at('MOT', '1')), -1);
  assert.equal(travelDirection(at('MED', '5K')), 1);
});

test('treats anything the direction rule cannot read as both ways', () => {
  assert.equal(travelDirection([{ retning: 'MED' }]), 0);
  assert.equal(travelDirection([{ retning: 'MED', kjørefelt: ['1', '2'] }]), 0);
  assert.equal(travelDirection([{ retning: 'MED', kjørefelt: ['R1'] }]), 0);
  assert.equal(
    travelDirection([
      { retning: 'MED', kjørefelt: ['1'] },
      { retning: 'MED', kjørefelt: ['2'] },
    ]),
    0,
  );
  assert.equal(travelDirection(undefined), 0);
});

test('parses NVDB latitude-longitude LINESTRING Z geometry', () => {
  assert.deepEqual(parseLineString('LINESTRING Z (59.12345678 10.87654321 4, 59.2 10.9 5)'), [
    [59.123457, 10.876543],
    [59.2, 10.9],
  ]);
});

test('stitches contiguous MULTILINESTRING Z speed-limit geometry', () => {
  assert.deepEqual(
    parseMultiLineString(
      'MULTILINESTRING Z ((59.1 10.1 0, 59.2 10.2 0), (59.2 10.2 0, 59.3 10.3 0))',
    ),
    [
      [59.1, 10.1],
      [59.2, 10.2],
      [59.2, 10.2],
      [59.3, 10.3],
    ],
  );
});

test('rejects disconnected MULTILINESTRING parts', () => {
  assert.equal(
    parseMultiLineString('MULTILINESTRING ((59.1 10.1, 59.2 10.2), (60.2 11.2, 60.3 11.3))'),
    null,
  );
});

/** A Bomstasjon as the v4 API returns it, with egenskaper by id. */
const bom = (props, wkt = 'POINT Z (59.920564 10.672335 5)') => ({
  id: 86574502,
  geometri: { wkt },
  egenskaper: Object.entries(props).map(([id, verdi]) => ({ id: Number(id), verdi })),
});

test('reads a one-way Oslo toll station with rush hours and the hour rule', () => {
  const station = tollStationFromObject(
    bom({
      9390: 'AutoPASS bomstasjon',
      1078: 'E18 Maritim',
      10714: 'Fjellinjen AS',
      9414: 'Med metrering',
      1820: 42,
      1819: 161,
      9410: 50,
      9411: 223,
      9407: '06:30',
      9408: '08:59',
      9405: '15:00',
      9406: '16:59',
      9412: 'Første passering gjelder',
      10952: 60,
      10951: 230301,
    }),
    80,
    'MED',
  );
  assert.equal(station.name, 'E18 Maritim');
  assert.equal(station.lat, 59.920564);
  assert.equal(station.bearingDeg, 80);
  assert.equal(station.axisDeg, 80);
  assert.deepEqual(station.rush, [
    { from: '06:30', to: '08:59' },
    { from: '15:00', to: '16:59' },
  ]);
  assert.equal(station.hourRule, 'first');
  assert.equal(station.group, 230301);
  assert.equal(station.rates.rushLarge, 223);
});

test('flips the charged bearing by the camera XOR rule', () => {
  const props = { 9390: 'AutoPASS bomstasjon', 1820: 20, 9414: 'Mot metrering' };
  assert.equal(tollStationFromObject(bom(props), 80, 'MED').bearingDeg, 260);
  assert.equal(tollStationFromObject(bom(props), 80, 'MOT').bearingDeg, 80);
  const both = { ...props, 9414: 'Begge retninger' };
  assert.equal(tollStationFromObject(bom(both), 80, 'MED').bearingDeg, null);
});

test('skips ferry points, closed stations and stations without a rate', () => {
  assert.equal(
    tollStationFromObject(bom({ 9390: 'Ferjeinnkrevingspunkt', 1820: 50 }), 0, 'MED'),
    null,
  );
  assert.equal(
    tollStationFromObject(bom({ 13465: 'Innkreving avsluttet', 1820: 50 }), 0, 'MED'),
    null,
  );
  assert.equal(tollStationFromObject(bom({ 9390: 'AutoPASS bomstasjon' }), 0, 'MED'), null);
});

test('drops an empty rush window', () => {
  const s = tollStationFromObject(bom({ 1820: 20, 9407: '00:00', 9408: '00:00' }), null, 'MED');
  assert.deepEqual(s.rush, []);
  assert.equal(s.bearingDeg, null);
});
