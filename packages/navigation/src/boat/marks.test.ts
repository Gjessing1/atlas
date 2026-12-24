import { fmtClock, knotsToMps, NM_M, rhumbDestination, rhumbDistanceM } from '@atlas/core';
import { describe, expect, it } from 'vitest';

import { anchorFeatures, anchorWords, clampAnchorRadius, type AnchorStatus } from './anchor.js';
import { courseLineFeatures } from './courseLine.js';
import { markMob, mobFeatures, mobView, parseMobMark, placeMob } from './mob.js';

const T0 = 1_800_000_000_000;
const HERE = { lat: 59.90205, lng: 10.742783 };

const end = (feature: GeoJSON.Feature) => {
  const [lng, lat] = (feature.geometry as GeoJSON.LineString).coordinates.at(-1)!;
  return { lat: lat!, lng: lng! };
};

describe('course line', () => {
  it('is solid for ten minutes, marked at five and ten, then dashed to five miles', () => {
    const { features } = courseLineFeatures({ ...HERE, speedMps: knotsToMps(6), courseDeg: 90 });
    expect(features.map((f) => f.properties!['kind'])).toEqual([
      'course',
      'course-ahead',
      'course-mark',
      'course-mark',
    ]);
    expect(rhumbDistanceM(HERE, end(features[0]!)) / NM_M).toBeCloseTo(1, 6);
    expect(rhumbDistanceM(HERE, end(features[1]!)) / NM_M).toBeCloseTo(5, 6);
    expect(features.slice(2).map((f) => f.properties!['text'])).toEqual(['5 min', '10 min']);
  });

  it('is not drawn at rest, nor dashed when ten minutes reach further', () => {
    expect(courseLineFeatures({ ...HERE, speedMps: 0.1, courseDeg: null }).features).toEqual([]);
    expect(courseLineFeatures(null).features).toEqual([]);
    const fast = courseLineFeatures({ ...HERE, speedMps: knotsToMps(35), courseDeg: 0 });
    expect(fast.features.some((f) => f.properties!['kind'] === 'course-ahead')).toBe(false);
  });
});

describe('man overboard', () => {
  it('leads back to the mark', () => {
    const mark = markMob({ ...HERE, atMs: T0 - 1000 }, T0);
    const boat = rhumbDestination(HERE, 90, 0.35 * NM_M);
    expect(mobView(mark, boat, T0 + 252_000)).toMatchObject({
      bearing: '270°',
      distance: '0.35 nm',
      elapsed: '4:12',
      position: '59°54.123′ N 010°44.567′ E',
      note: null,
    });
    expect(mobFeatures(mark, boat).features.map((f) => f.properties!['kind'])).toEqual([
      'mob-line',
      'mob',
    ]);
  });

  it('uses an old position and says how old', () => {
    const mark = markMob({ ...HERE, atMs: T0 - 25_000 }, T0);
    expect(mark.position).toEqual(HERE);
    expect(mobView(mark, HERE, T0).note).toBe('Marked from a position 25 s old');
  });

  it('waits for the first position when there is none, then never moves', () => {
    const waiting = markMob(null, T0);
    const view = mobView(waiting, null, T0 + 3000);
    expect(view).toMatchObject({ bearing: '–', distance: '–', elapsed: '0:03', position: null });
    expect(view.note).toMatch(/No position yet/);
    expect(mobFeatures(waiting, null).features).toEqual([]);
    const placed = placeMob(waiting, { ...HERE, atMs: T0 + 12_000 });
    expect(mobView(placed, HERE, T0 + 12_000).note).toBe(
      'Marked 12 s after the button was pressed',
    );
    expect(placeMob(placed, { lat: 1, lng: 1, atMs: T0 + 13_000 })).toBe(placed);
  });

  it('survives storage, waiting or placed, and refuses rubbish', () => {
    for (const mark of [markMob(null, T0), markMob({ ...HERE, atMs: T0 }, T0)])
      expect(parseMobMark(JSON.parse(JSON.stringify(mark)))).toEqual(mark);
    expect(parseMobMark({ position: HERE })).toBeNull();
    expect(parseMobMark('x')).toBeNull();
  });
});

describe('anchor watch', () => {
  const status = (over: Partial<AnchorStatus> = {}): AnchorStatus => ({
    anchor: HERE,
    radiusM: 50,
    startedAtMs: T0,
    lastFix: { ...HERE, accuracyM: 60, atMs: T0 + 60_000 },
    distanceM: 31.6,
    alarm: 'none',
    silencedUntilMs: null,
    batteryLow: false,
    endedBySystem: false,
    ...over,
  });
  const now = T0 + 180_000;

  it('words each alarm differently', () => {
    expect(anchorWords(status(), now)).toEqual({
      title: 'Anchor watch on',
      detail: '32 m from the anchor, limit 50 m.',
      level: 'ok',
      notes: [],
    });
    const words = (['dragging', 'lost', 'coarse'] as const).map((alarm) =>
      anchorWords(status({ alarm, distanceM: 68 }), now),
    );
    expect(words.map((w) => w.title)).toEqual([
      'Dragging anchor',
      'Position lost',
      'Position too coarse',
    ]);
    expect(words[0]!.detail).toBe('68 m from the anchor, limit 50 m.');
    expect(words[1]!.detail).toContain('No position for 2 min.');
    expect(words[2]!.detail).toContain('±60 m');
    expect(words.every((w) => w.level === 'alarm')).toBe(true);
  });

  it('adds silence and a low battery, and says when the system ended it', () => {
    const until = now + 300_000;
    const words = anchorWords(
      status({ alarm: 'dragging', silencedUntilMs: until, batteryLow: true }),
      now,
    );
    expect(words.notes[0]).toBe(`Silenced until ${fmtClock(until)}.`);
    expect(words.notes[1]).toContain('Battery low');
    expect(anchorWords(status({ endedBySystem: true }), now).title).toBe('Anchor watch stopped');
  });

  it('draws the circle, the drop point and the line to the boat', () => {
    const kinds = (s: AnchorStatus | null) =>
      anchorFeatures(s).features.map((f) => f.properties!['kind']);
    expect(kinds(status())).toEqual(['anchor-circle', 'anchor-line', 'anchor']);
    expect(kinds(status({ lastFix: null }))).toEqual(['anchor-circle', 'anchor']);
    expect(kinds(null)).toEqual([]);
  });

  it('holds the radius to what the watch can use', () => {
    expect([5, 50.4, 900, NaN].map(clampAnchorRadius)).toEqual([20, 50, 300, 50]);
  });
});
