import { describe, expect, it } from 'vitest';

import {
  estimateTolls,
  matchTollStations,
  normalizeTollVehicle,
  tollAssumptionsLabel,
  tollSummaryLabel,
  type RouteTollPassage,
  type TollStation,
  type TollVehicle,
} from './tolls.js';

/** North-going route on 10°E, vertex i ≈ i × 111 m along it (as cameras.test.ts). */
function route(n: number, lng = 10) {
  return Array.from({ length: n }, (_, i) => ({ lat: 60 + i * 0.001, lng }));
}

function station(over: Partial<TollStation> = {}): TollStation {
  return {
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
      rushSmall: null,
      rushSmallEv: null,
      rushLarge: null,
    },
    rush: [],
    hourRule: null,
    hourRuleMinutes: null,
    group: null,
    ...over,
  };
}

const CAR: TollVehicle = { size: 'small', fuel: 'fossil', autopass: false };
// Sunday 2026-11-29 10:00 in Oslo (UTC+1).
const SUNDAY_10 = Date.parse('2026-11-29T09:00:00Z');
// Monday 2026-11-30 07:30 in Oslo.
const MONDAY_0730 = Date.parse('2026-11-30T06:30:00Z');

const opts = (vehicle: TollVehicle, departAtMs = SUNDAY_10) => ({
  vehicle,
  departAtMs,
  routeTimeMs: 600_000,
  routeDistanceM: 1110,
});

describe('matchTollStations', () => {
  it('matches a both-ways station the route drives along', () => {
    const passages = matchTollStations(route(11), [station()]);
    expect(passages).toHaveLength(1);
    expect(passages[0]!.atM).toBeGreaterThan(500);
    expect(passages[0]!.atM).toBeLessThan(620);
  });

  it('matches a both-ways station driven the other way along the road', () => {
    expect(matchTollStations(route(11).reverse(), [station()])).toHaveLength(1);
  });

  it('skips a one-way station driven against its charged direction', () => {
    const southbound = station({ bearingDeg: 180 });
    expect(matchTollStations(route(11), [southbound])).toHaveLength(0);
    expect(matchTollStations(route(11).reverse(), [southbound])).toHaveLength(1);
  });

  it('does not charge a route that only crosses the tolled road', () => {
    // The tolled road runs east-west; the route crosses it going north.
    expect(matchTollStations(route(11), [station({ axisDeg: 90 })])).toHaveLength(0);
  });

  it('ignores a station farther than the tolerance from the route', () => {
    expect(matchTollStations(route(11), [station({ lng: 10.002 })])).toHaveLength(0);
  });

  it('counts an out-and-back trip through the same station twice', () => {
    const out = route(11);
    const trip = [...out, ...out.slice(0, -1).reverse()];
    expect(matchTollStations(trip, [station()])).toHaveLength(2);
  });
});

describe('estimateTolls', () => {
  const at = (atM: number, s: TollStation): RouteTollPassage => ({ atM, station: s });

  it('sums list prices without an agreement', () => {
    const e = estimateTolls([at(100, station()), at(900, station({ id: 2 }))], opts(CAR));
    expect(e.totalNok).toBe(80);
    expect(e.discounted).toBe(false);
  });

  it('takes the AutoPASS discount off a small vehicle only', () => {
    const p = [at(100, station())];
    expect(estimateTolls(p, opts({ ...CAR, autopass: true })).totalNok).toBe(32);
    expect(estimateTolls(p, opts({ size: 'large', fuel: 'fossil', autopass: true })).totalNok).toBe(
      100,
    );
  });

  it('applies the first-passage hour rule within one group', () => {
    const grouped = { hourRule: 'first' as const, hourRuleMinutes: 60, group: 7 };
    const e = estimateTolls(
      [
        at(100, station({ ...grouped, rates: { ...station().rates, small: 40 } })),
        at(900, station({ id: 2, ...grouped, rates: { ...station().rates, small: 42 } })),
      ],
      opts(CAR),
    );
    expect(e.totalNok).toBe(40);
    expect(e.charges[1]!.hourRule).toBe(true);
  });

  it('tops up to the dearest passage under the highest-passage rule', () => {
    const grouped = { hourRule: 'highest' as const, hourRuleMinutes: 60, group: 7 };
    const e = estimateTolls(
      [
        at(100, station({ ...grouped, rates: { ...station().rates, small: 20 } })),
        at(900, station({ id: 2, ...grouped, rates: { ...station().rates, small: 50 } })),
      ],
      opts(CAR),
    );
    expect(e.totalNok).toBe(50);
  });

  it('charges again once the hour window has closed', () => {
    const grouped = { hourRule: 'first' as const, hourRuleMinutes: 60, group: 7 };
    const e = estimateTolls([at(0, station(grouped)), at(1110, station({ id: 2, ...grouped }))], {
      ...opts(CAR),
      routeTimeMs: 2 * 3_600_000,
    });
    expect(e.totalNok).toBe(80);
  });

  it('uses the rush rate on a weekday inside the window, not on Sunday', () => {
    const rushy = station({
      rates: { ...station().rates, rushSmall: 50 },
      rush: [{ from: '06:30', to: '08:59' }],
    });
    expect(estimateTolls([at(0, rushy)], opts(CAR, MONDAY_0730)).totalNok).toBe(50);
    expect(estimateTolls([at(0, rushy)], opts(CAR, SUNDAY_10)).totalNok).toBe(40);
  });

  it('prices an EV at the EV rate where published, and says where it was not', () => {
    const ev: TollVehicle = { size: 'small', fuel: 'electric', autopass: true };
    const withRate = station({ rates: { ...station().rates, smallEv: 10 } });
    const e = estimateTolls([at(0, withRate), at(900, station({ id: 2 }))], opts(ev));
    expect(e.totalNok).toBe(10 + 32);
    expect(e.evRateMissing).toBe(1);
    expect(tollAssumptionsLabel(e)).toMatch(/No EV rate is published for 1 of these stations/);
  });

  it('charges an EV without an agreement the petrol rate, undiscounted', () => {
    const withRate = station({ rates: { ...station().rates, smallEv: 10 } });
    const e = estimateTolls(
      [at(0, withRate)],
      opts({ size: 'small', fuel: 'electric', autopass: false }),
    );
    expect(e.totalNok).toBe(40);
  });

  it('charges a heavy M1 vehicle as large without an agreement', () => {
    const v: TollVehicle = { size: 'small', fuel: 'fossil', autopass: false, heavyM1: true };
    const e = estimateTolls([at(0, station())], opts(v));
    expect(e.size).toBe('large');
    expect(e.totalNok).toBe(100);
  });

  it('reports a station with no rate for the class instead of guessing', () => {
    const e = estimateTolls(
      [at(0, station({ rates: { ...station().rates, large: null } }))],
      opts({ size: 'large', fuel: 'fossil', autopass: true }),
    );
    expect(e.totalNok).toBe(0);
    expect(e.unpriced).toBe(1);
  });

  it('labels the total and says nothing for a toll-free route', () => {
    const e = estimateTolls([at(0, station())], opts(CAR));
    expect(tollSummaryLabel(e)).toBe('Tolls ≈ 40 kr · 1 toll station');
    expect(tollSummaryLabel(estimateTolls([], opts(CAR)))).toBeNull();
    expect(tollAssumptionsLabel(e)).toMatch(
      /^Small vehicle, petrol\/diesel · no AutoPASS agreement · leaving 10:00\.$/,
    );
  });
});

describe('normalizeTollVehicle', () => {
  it('falls back to a tagged petrol car for garbage', () => {
    expect(normalizeTollVehicle('x')).toEqual({ size: 'small', fuel: 'fossil', autopass: true });
  });

  it('keeps heavyM1 only on a small-class vehicle', () => {
    expect(normalizeTollVehicle({ size: 'large', heavyM1: true }).heavyM1).toBeUndefined();
    expect(normalizeTollVehicle({ size: 'small', heavyM1: true }).heavyM1).toBe(true);
  });
});
