import { describe, expect, it } from 'vitest';

import { depthWatchView, routeDepthReport, spokenHazard } from './depthWords.js';
import type { DepthCheckResult, DepthHazard } from './shallow.js';

const AT = { lat: 59, lng: 10.6 };
const hazard = (over: Partial<DepthHazard>): DepthHazard => ({
  kind: 'shallow',
  distanceM: 400,
  at: AT,
  depthM: 0.5,
  text: 'Shallow: 0.5–5 m',
  ...over,
});
const found = (first: DepthHazard, ...rest: DepthHazard[]): DepthCheckResult => ({
  status: 'found',
  hazards: [first, ...rest],
  checkedM: 926,
  coveredM: 926,
  startsOnLand: false,
  survey: 'A1',
});
const nothing: DepthCheckResult = {
  status: 'nothing-found',
  checkedM: 926,
  coveredM: 926,
  startsOnLand: false,
  survey: 'D',
};
const none: DepthCheckResult = {
  status: 'no-data',
  checkedM: 926,
  coveredM: 0,
  survey: null,
  startsOnLand: false,
};
/** 5 knots, half a mile ahead. */
const SAILING = { safeM: 1.9, lookM: 926, speedMps: 2.6 };
const ROUTE = { safeM: 1.9, legsM: [500, 1500], halfWidthM: 30 };

describe('what the helm is told', () => {
  it('says how far and how long, and raises the level when it is near', () => {
    const far = depthWatchView(found(hazard({})), SAILING);
    expect(far.notices).toEqual([
      {
        id: 'depth-shallow',
        level: 'warning',
        title: 'Shallow: 0.5–5 m',
        detail: '0.22 nm ahead, about 3 min',
      },
    ]);
    expect(far.urgent).toBeNull();
    const near = depthWatchView(
      found(hazard({ kind: 'rock', distanceM: 120, offsetM: -18 })),
      SAILING,
    );
    expect(near.notices[0]).toMatchObject({
      level: 'danger',
      detail: '120 m ahead, about 1 min, 18 m to the left',
    });
    expect(spokenHazard(near.urgent!)).toBe('Rock ahead.');
  });

  it('keeps to two: the nearest, and the nearest of another kind', () => {
    const { notices } = depthWatchView(
      found(
        hazard({}),
        hazard({ distanceM: 500, text: 'Shallow: dries at low water' }),
        hazard({ kind: 'land', distanceM: 510, text: 'Land' }),
        hazard({ kind: 'rock', distanceM: 600, text: 'Rock' }),
      ),
      SAILING,
    );
    expect(notices.map(({ title }) => title)).toEqual(['Shallow: 0.5–5 m', 'Rock']);
  });

  it('says where it gets worse to a boat already over shallow ground', () => {
    const { notices } = depthWatchView(
      found(
        hazard({ distanceM: 0 }),
        hazard({ distanceM: 200, text: 'Shallow: dries at low water' }),
      ),
      SAILING,
    );
    expect(notices.map(({ id, detail }) => [id, detail])).toEqual([
      ['depth-shallow', 'Here'],
      ['depth-shallow-next', '0.11 nm ahead, about 1 min'],
    ]);
  });

  it('does not alarm a boat lying at a quay', () => {
    const view = depthWatchView(found(hazard({ distanceM: 0 })), {
      ...SAILING,
      lookM: 0,
      speedMps: 0,
    });
    expect(view.urgent).toBeNull();
    expect(view.notices[0]?.level).toBe('warning');
    expect(view.line).toContain('where you are');
  });

  it('says that the position is on land instead of claiming to have looked', () => {
    expect(depthWatchView({ ...nothing, startsOnLand: true }, SAILING)).toMatchObject({
      notices: [],
      line: 'Your position is on land in this data',
    });
  });

  it('never words an empty answer as a clear sea', () => {
    const quiet = depthWatchView(nothing, SAILING);
    expect(quiet.notices).toEqual([]);
    expect(quiet.line).toBe(
      'Looked 0.50 nm ahead for less than 1.9 m, rocks and wrecks: nothing found in this data',
    );
    expect(quiet.caveat).toMatch(/old or sparse survey/);
    for (const answer of [none, 'unavailable'] as const) {
      const view = depthWatchView(answer, SAILING);
      expect(view.notices).toMatchObject([
        { level: 'warning', detail: 'No warnings of shallow water here' },
      ]);
      expect(view.line).not.toMatch(/nothing found/i);
    }
    const all = JSON.stringify(
      [nothing, none, 'unavailable' as const].map((answer) => [
        depthWatchView(answer, SAILING),
        routeDepthReport(answer, ROUTE),
      ]),
    );
    expect(all).not.toMatch(/\b(clear|safe|ok|fine|good)\b/i);
  });
});

describe('what the planner is told', () => {
  it('names the leg and the distance along the route', () => {
    const report = routeDepthReport(
      found(hazard({}), hazard({ kind: 'unsurveyed', distanceM: 900, text: 'Not surveyed' })),
      ROUTE,
    );
    expect(report.title).toBe('2 places to look at');
    expect(report.lines.map(({ where, level }) => [where, level])).toEqual([
      ['Leg 1, 0.22 nm in', 'danger'],
      ['Leg 2, 0.49 nm in', 'unknown'],
    ]);
    expect(report.notes[0]).toContain('less than 1.9 m');
    expect(report.notes[0]).toContain('tide is not included');
  });

  it('says how much of the route it knows nothing about', () => {
    const report = routeDepthReport({ ...nothing, checkedM: 3704, coveredM: 1852 }, ROUTE);
    expect(report.title).toBe('Nothing found in this data');
    expect(report.notes).toContain('The data covers 1.0 nm of 2.0 nm; the rest is unknown.');
  });

  it('says that a route was not checked', () => {
    expect(routeDepthReport('unavailable', ROUTE).notes[0]).toMatch(/has not been checked/);
    expect(routeDepthReport(none, ROUTE).notes[0]).toMatch(/could not be checked/);
  });
});
