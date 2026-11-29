import { describe, expect, it } from 'vitest';

import {
  formatClearance,
  heightRestrictionFromNvdb,
  heightRestrictionIdentify,
} from './heightRestrictions.js';

describe('heightRestrictionFromNvdb', () => {
  it('leads with the signed height and keeps a differing measured one', () => {
    expect(
      heightRestrictionFromNvdb({
        'Skilta høyde': 4.2,
        'Beregnet høyde': 4.45,
        'Type hinder': 'Undergang/Bru',
        vegsystem: 'E18',
      }),
    ).toEqual({
      heightM: 4.2,
      signed: true,
      label: '4.2 m',
      kind: 'Bridge or underpass',
      road: 'E18',
      measuredM: 4.45,
    });
  });

  it('falls back to the lowest H-min reading, marked as measured', () => {
    const p = heightRestrictionFromNvdb({
      'H-min, høyre kant': 3.9,
      'H-min, midt': 4.6,
      'H-min, venstre kant': 3.75,
      'Type hinder': 'Tunnel',
    })!;
    expect(p).toMatchObject({ heightM: 3.75, signed: false, label: '≈3.75 m', kind: 'Tunnel' });
  });

  it('drops a restriction with no usable height', () => {
    expect(heightRestrictionFromNvdb({ 'Type hinder': 'Tunnel' })).toBeNull();
    expect(heightRestrictionFromNvdb({ 'Skilta høyde': 0 })).toBeNull();
    expect(heightRestrictionFromNvdb({ 'Skilta høyde': 99 })).toBeNull();
  });
});

describe('heightRestrictionIdentify', () => {
  it('says signed or measured, and reads stringified booleans from Android', () => {
    const signed = heightRestrictionIdentify({ heightM: 3.2, signed: 'true', kind: 'Tunnel' })!;
    expect(signed.title).toBe('Height restriction');
    expect(signed.properties).toEqual({ 'Signed clearance': '3.2 m', Obstacle: 'Tunnel' });
    const measured = heightRestrictionIdentify({ heightM: 3.4, signed: false })!;
    expect(measured.properties['Measured clearance']).toBe('3.4 m');
    expect(measured.properties['Note']).toMatch(/not a posted limit/);
    expect(heightRestrictionIdentify({ heightM: 'x' })).toBeNull();
  });
});

it('formats clearances without trailing zeros', () => {
  expect(formatClearance(3.2)).toBe('3.2');
  expect(formatClearance(4)).toBe('4');
  expect(formatClearance(4.155)).toBe('4.16');
});
