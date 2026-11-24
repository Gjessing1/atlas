import assert from 'node:assert/strict';
import test from 'node:test';

import {
  parseLineParts,
  parseLineString,
  parseMultiLineString,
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
