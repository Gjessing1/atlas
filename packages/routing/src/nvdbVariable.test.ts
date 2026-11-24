import { describe, expect, it } from 'vitest';

import { nvdbSpeedOverrides } from './nvdb.js';
import {
  resolveSpeedLimit,
  variableLimitStatus,
  variableRuleFromRow,
  type VariableSpeedRule,
} from './nvdbVariable.js';

/** A moment given as Norwegian wall-clock time (CET, UTC+1, in these months). */
const oslo = (iso: string): number => Date.parse(`${iso}:00+01:00`);

const winter: VariableSpeedRule = {
  limitKph: 100,
  kind: 'winter',
  dateFrom: '11-01',
  dateTo: '04-13',
};

describe('variableLimitStatus', () => {
  it('applies a clear seasonal window across the new year', () => {
    expect(variableLimitStatus(winter, oslo('2026-12-24T12:00'))).toBe('active');
    expect(variableLimitStatus(winter, oslo('2027-02-01T12:00'))).toBe('active');
    expect(variableLimitStatus(winter, Date.parse('2027-07-01T12:00:00+02:00'))).toBe('inactive');
  });

  it('reads the clock in Norway, whatever the device zone', () => {
    // 23:30 UTC on 31 October is already 1 November in Norway.
    expect(variableLimitStatus(winter, Date.parse('2026-10-31T23:30:00Z'))).toBe('active');
  });

  it('counts Saturday in hverdager but not in hverdager u/ lørdag', () => {
    const rule: VariableSpeedRule = {
      limitKph: 30,
      kind: 'environment',
      timeFrom: '07:00',
      timeTo: '17:00',
      weekdays: 'Hverdager',
    };
    const saturday = oslo('2026-11-28T10:00');
    expect(variableLimitStatus(rule, saturday)).toBe('active');
    expect(variableLimitStatus({ ...rule, weekdays: 'Hverdager u/ lørdag' }, saturday)).toBe(
      'inactive',
    );
  });

  it('never states a school limit as fact, because term dates are not published', () => {
    const rule: VariableSpeedRule = {
      limitKph: 30,
      kind: 'school',
      timeFrom: '08:00',
      timeTo: '15:00',
      weekdays: 'Hverdager u/ lørdag',
    };
    expect(variableLimitStatus(rule, oslo('2026-11-24T10:00'))).toBe('unsure');
    expect(variableLimitStatus(rule, oslo('2026-11-24T16:00'))).toBe('inactive');
    expect(variableLimitStatus(rule, oslo('2026-11-29T10:00'))).toBe('inactive');
  });

  it('treats an Easter-bound or self-contradicting window as unsure', () => {
    const easter: VariableSpeedRule = {
      limitKph: 40,
      kind: 'winter',
      note: 'Fra 1. desember til 2. påskedag',
    };
    expect(variableLimitStatus(easter, oslo('2027-01-15T12:00'))).toBe('unsure');
    expect(variableLimitStatus(easter, Date.parse('2027-07-15T12:00:00+02:00'))).toBe('inactive');
    const contradicted: VariableSpeedRule = {
      limitKph: 60,
      kind: 'winter',
      dateFrom: '02-01',
      dateTo: '04-30',
      timeFrom: '09:00',
      timeTo: '19:00',
      note: 'Fra kl.10:00-18:00',
    };
    expect(variableLimitStatus(contradicted, oslo('2027-02-10T12:00'))).toBe('unsure');
  });

  it('is never sure of a limit applied by roadside signs', () => {
    const rule: VariableSpeedRule = {
      limitKph: 60,
      kind: 'environment',
      note: 'Tromsøysundtunnelen. Her kan man endre fartsgrensen fra 80 km/t til 60 km/t, ved hendelser',
    };
    expect(variableLimitStatus(rule, oslo('2026-12-01T12:00'))).toBe('unsure');
  });
});

describe('resolveSpeedLimit', () => {
  const school: VariableSpeedRule = {
    limitKph: 30,
    kind: 'school',
    timeFrom: '08:00',
    timeTo: '15:00',
    weekdays: 'Hverdager u/ lørdag',
  };

  it('leaves an ordinary road alone', () => {
    expect(resolveSpeedLimit(80, undefined, 0)).toBe(80);
  });

  it('replaces the limit while a clear rule applies', () => {
    expect(resolveSpeedLimit(110, [winter], oslo('2026-12-24T12:00'))).toBe(100);
  });

  it('shows no limit while the data cannot settle it, and the ordinary one after', () => {
    expect(resolveSpeedLimit(50, [school], oslo('2026-11-24T10:00'))).toBeNull();
    expect(resolveSpeedLimit(50, [school], oslo('2026-11-24T20:00'))).toBe(50);
  });

  it('shows no limit on a sign-operated stretch', () => {
    const signed: VariableSpeedRule = { limitKph: 60, kind: 'environment', note: 'ved hendelser' };
    expect(resolveSpeedLimit(80, [signed], oslo('2026-12-01T12:00'))).toBeNull();
  });

  it('keeps the limit when an unsure rule would not change the number', () => {
    expect(resolveSpeedLimit(30, [school], oslo('2026-11-24T10:00'))).toBe(30);
  });
});

describe('variableRuleFromRow', () => {
  it('drops empty columns and rejects a malformed row', () => {
    expect(
      variableRuleFromRow({ limitKph: 60, kind: 'summer', dateFrom: '06-01', timeFrom: null }),
    ).toEqual({ limitKph: 60, kind: 'summer', dateFrom: '06-01' });
    expect(variableRuleFromRow({ limitKph: 60, kind: 'other' })).toBeNull();
    expect(variableRuleFromRow({ limitKph: 0, kind: 'winter' })).toBeNull();
  });
});

describe('nvdbSpeedOverrides with direction', () => {
  const west = { lat: 60, lng: 10 };
  const east = { lat: 60, lng: 10.01 };
  // One shared axis, stored west to east, with a limit for each direction.
  const eastbound = { limitKph: 90, points: [west, east], direction: 1 as const };
  const westbound = { limitKph: 80, points: [west, east], direction: -1 as const };

  it('gives each direction its own limit on a shared axis', () => {
    const segments = [westbound, eastbound];
    expect(nvdbSpeedOverrides([west, east], segments).map((o) => o.limitKph)).toEqual([90]);
    expect(nvdbSpeedOverrides([east, west], segments).map((o) => o.limitKph)).toEqual([80]);
  });

  it('places a limit change within metres on a long straight with no vertex there', () => {
    const middle = { lat: 60, lng: 10.005 };
    const overrides = nvdbSpeedOverrides(
      [west, east],
      [
        { limitKph: 80, points: [west, middle] },
        { limitKph: 60, points: [middle, east] },
      ],
    );
    expect(overrides.map((o) => o.limitKph)).toEqual([80, 60]);
    const lengthM = overrides[1]!.endM;
    expect(Math.abs(overrides[0]!.endM - lengthM / 2)).toBeLessThan(30);
  });

  it('ignores a road that crosses the route inside the tolerance', () => {
    const crossing = {
      limitKph: 30,
      points: [
        { lat: 59.999, lng: 10.005 },
        { lat: 60.001, lng: 10.005 },
      ],
    };
    const overrides = nvdbSpeedOverrides(
      [west, east],
      [{ limitKph: 80, points: [west, east] }, crossing],
    );
    expect(overrides.map((o) => o.limitKph)).toEqual([80]);
  });

  it('marks a stretch unsure where two different limits run along the same line', () => {
    const overrides = nvdbSpeedOverrides(
      [west, east],
      [
        { limitKph: 40, points: [west, east] },
        {
          limitKph: 60,
          points: [
            { lat: 60.000005, lng: 10 },
            { lat: 60.000005, lng: 10.01 },
          ],
        },
      ],
    );
    expect(overrides.some((o) => o.unsure)).toBe(true);
  });

  it('does not call a plain limit change at a shared end point unsure', () => {
    const middle = { lat: 60, lng: 10.005 };
    const overrides = nvdbSpeedOverrides(
      [west, east],
      [
        { limitKph: 80, points: [west, middle] },
        { limitKph: 60, points: [middle, east] },
      ],
    );
    expect(overrides.some((o) => o.unsure)).toBe(false);
  });

  it('attaches a time-dependent rule only in the direction it binds', () => {
    const segments = [{ limitKph: 110, points: [west, east] }];
    const variable = [{ rule: winter, points: [west, east], direction: 1 as const }];
    expect(nvdbSpeedOverrides([west, east], segments, { variable })[0]?.variable).toEqual([winter]);
    expect(nvdbSpeedOverrides([east, west], segments, { variable })[0]?.variable).toBeUndefined();
  });
});
