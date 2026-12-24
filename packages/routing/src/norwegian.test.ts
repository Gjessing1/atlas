import { setLanguage } from '@atlas/core';
import { NB } from '@atlas/core/i18n/nb';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as indexModule from './index.js';
import type * as nvdbVariableModule from './nvdbVariable.js';

/** The language is set before these load, as the apps do, so their tables are built in Norwegian. */
let routing: typeof indexModule;
let variable: typeof nvdbVariableModule;

beforeAll(async () => {
  setLanguage('nb', NB);
  vi.resetModules();
  // resetModules gives the routing package a core of its own, which needs telling too.
  const core = await import('@atlas/core');
  core.setLanguage('nb', NB);
  routing = await import('./index.js');
  variable = await import('./nvdbVariable.js');
});
afterAll(() => setLanguage('en'));

const station = {
  id: 1,
  name: 'Bom',
  scheme: 'Test AS',
  lat: 60.005,
  lng: 10,
  bearingDeg: null,
  axisDeg: 0,
  rates: {
    small: 40,
    smallEv: null,
    large: 100,
    rushSmall: 60,
    rushSmallEv: null,
    rushLarge: null,
  },
  rush: [{ from: '06:30', to: '08:59' }],
  hourRule: null,
  hourRuleMinutes: null,
  group: null,
};

describe('with the app in Norwegian', () => {
  it('asks the router to write and speak Norwegian', () => {
    const body = routing.buildValhallaRequest({
      points: [
        { lat: 59.9, lng: 10.7 },
        { lat: 59.95, lng: 10.75 },
      ],
      profile: 'car',
      instructions: true,
    });
    expect(body['directions_options']).toEqual({ units: 'kilometers', language: 'nb-NO' });
  });

  it('still reads the weekday codes that toll and speed rules are matched on', () => {
    // A Wednesday. Translated to "ons" it would match no rule, and rush hour would never be charged.
    expect(variable.osloClock(Date.UTC(2026, 10, 18, 7, 0)).weekday).toBe('Wed');
  });

  it('charges the rush-hour rate and applies a weekday speed limit', () => {
    const [charge] = routing.estimateTolls([{ station, atM: 100 }], {
      vehicle: { size: 'small', fuel: 'fossil', autopass: false },
      // A Monday, 07:30 in Oslo.
      departAtMs: Date.parse('2026-11-30T06:30:00Z'),
      routeTimeMs: 600_000,
      routeDistanceM: 1110,
    }).charges;
    expect(charge).toMatchObject({ nok: 60, rush: true });
    expect(
      variable.variableLimitStatus(
        {
          limitKph: 30,
          kind: 'environment',
          timeFrom: '07:00',
          timeTo: '17:00',
          weekdays: 'Hverdager',
        },
        Date.parse('2026-11-28T10:00:00+01:00'),
      ),
    ).toBe('active');
  });
});
