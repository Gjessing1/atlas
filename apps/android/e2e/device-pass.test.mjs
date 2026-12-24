import { expect, it } from 'vitest';
import { PASS_LASTS_MS, whyNot } from './device-pass.mjs';

const at = '2026-12-24T02:00:00.000Z';
const pass = { apk: 'a1', source: 't1', at };
const now = Date.parse(at) + 3_600_000;

it('stands for the same APK and source within a day', () => {
  expect(whyNot(pass, { apk: 'a1', source: 't1', now })).toBeNull();
});

it.each([
  ['nothing recorded', null, { apk: 'a1', source: 't1', now }],
  ['another APK', pass, { apk: 'a2', source: 't1', now }],
  ['other source', pass, { apk: 'a1', source: 't2', now }],
  ['uncommitted files', pass, { apk: 'a1', source: null, now }],
  ['a day gone by', pass, { apk: 'a1', source: 't1', now: Date.parse(at) + PASS_LASTS_MS + 1 }],
  ['a clock set back', pass, { apk: 'a1', source: 't1', now: Date.parse(at) - 1 }],
  ['a record without a date', { apk: 'a1', source: 't1' }, { apk: 'a1', source: 't1', now }],
])('does not stand: %s', (_, recorded, asked) => {
  expect(whyNot(recorded, asked)).toEqual(expect.any(String));
});
