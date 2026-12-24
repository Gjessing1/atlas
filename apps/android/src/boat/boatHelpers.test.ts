import type { AnchorStatus } from '@atlas/navigation';
import { describe, expect, it } from 'vitest';

import { anchorIssues } from './anchorIssues';
import { boatBack, type BoatBackState } from './boatBack';
import { stepAnchorRadius, stepCruiseKn } from './boatSteps';
import { boatViewport } from './boatViewport';
import {
  anchorChipText,
  boatRouteTitle,
  nativeMessage,
  splitUnit,
  spokenReading,
} from './boatWords';
import { anchorZoom, boatZoom, mobZoom, pinchedZoom, steadyZoom, zoomForSpan } from './boatZoom';
import { oldFixGuard } from './oldFixes';

const NO_SIDE = { left: 0, right: 0 };
/** Where MapLibre puts the camera's target for a padding. */
const target = (
  p: { top: number; right: number; bottom: number; left: number },
  width: number,
  height: number,
) => ({ x: (p.left + width - p.right) / 2, y: (p.top + height - p.bottom) / 2 });

describe('boatViewport', () => {
  it('puts the drawn boat exactly where the camera puts it', () => {
    for (const [w, h, side] of [
      [411, 914, NO_SIDE],
      [914, 411, { left: 0, right: 48 }],
      [640, 360, { left: 48, right: 0 }],
    ] as const) {
      const v = boatViewport(w, h, side, 28, 24, 340);
      expect(target(v.coursePadding, w, h)).toEqual({
        x: expect.closeTo(v.courseAnchor.x, 5),
        y: expect.closeTo(v.courseAnchor.y, 5),
      });
      expect(target(v.centredPadding, w, h)).toEqual({
        x: expect.closeTo(v.centredAnchor.x, 5),
        y: expect.closeTo(v.centredAnchor.y, 5),
      });
    }
  });

  it('shows more water ahead than astern, clear of the panel', () => {
    const v = boatViewport(411, 914, NO_SIDE, 28, 24, 340);
    expect(v.courseAnchor.y).toBeGreaterThan(v.centredAnchor.y);
    expect(v.courseAnchor.y).toBeLessThan(914 - 340);
  });

  it('stands at the side in landscape and leaves the map its height', () => {
    const v = boatViewport(914, 411, { left: 30, right: 0 }, 24, 20, 340);
    expect(v.landscape).toBe(true);
    expect(v.map.left).toBeGreaterThanOrEqual(v.dock.left + v.dock.width);
    expect(v.map.bottom).toBe(411 - 20);
    expect(v.courseAnchor.x).toBeGreaterThan(v.map.left);
  });

  it('never lets the panel take the whole map', () => {
    expect(boatViewport(360, 640, NO_SIDE, 24, 48, 0).dock.maxHeight).toBeLessThan(640 * 0.7);
  });
});

describe('zoom', () => {
  it('fits the distance to a mark, and closes in with it', () => {
    const far = mobZoom(1000, 59, 200);
    const near = mobZoom(100, 59, 200);
    expect(far).toBeLessThan(near);
    expect(far).toBeLessThanOrEqual(zoomForSpan(1000, 59, 200));
    expect(mobZoom(0, 59, 200)).toBe(15.5);
    expect(mobZoom(null, 59, 200)).toBe(15);
  });

  it('keeps ten minutes ahead on the screen at any ordinary speed', () => {
    for (const mps of [1, 3.09, 6, 10]) {
      expect(boatZoom(mps, 59, 430)).toBeLessThanOrEqual(zoomForSpan(mps * 600, 59, 430));
    }
    expect(boatZoom(null, 59, 430)).toBe(14.5);
  });

  it('holds a scale that is nearly right', () => {
    expect(steadyZoom(13, 13.25)).toBe(13);
    expect(steadyZoom(13, 13.5)).toBe(13.5);
    expect(steadyZoom(null, 13.25)).toBe(13.25);
  });

  it('shows the whole circle', () => {
    expect(anchorZoom(50, 59, 180)).toBeLessThanOrEqual(zoomForSpan(50, 59, 180));
    expect(anchorZoom(300, 59, 180)).toBeLessThan(anchorZoom(20, 59, 180));
  });

  it('keeps a pinched scale and forgets a pan', () => {
    expect(pinchedZoom(14, 14.1)).toBeNull();
    expect(pinchedZoom(14, 12)).toBe(12);
    expect(pinchedZoom(null, 12)).toBeNull();
  });
});

describe('steps', () => {
  it('walks the radius on round numbers and stops at the ends', () => {
    expect(stepAnchorRadius(50, 1)).toBe(55);
    expect(stepAnchorRadius(53, 1)).toBe(55);
    expect(stepAnchorRadius(53, -1)).toBe(50);
    expect(stepAnchorRadius(60, 1)).toBe(70);
    expect(stepAnchorRadius(60, -1)).toBe(55);
    expect(stepAnchorRadius(150, 1)).toBe(175);
    expect(stepAnchorRadius(150, -1)).toBe(140);
    expect(stepAnchorRadius(300, 1)).toBe(300);
    expect(stepAnchorRadius(20, -1)).toBe(20);
  });

  it('comes back the way it went', () => {
    let up = 20;
    const seen = [up];
    while (up < 300) seen.push((up = stepAnchorRadius(up, 1)));
    let down = 300;
    const back = [down];
    while (down > 20) back.push((down = stepAnchorRadius(down, -1)));
    expect(back.reverse()).toEqual(seen);
  });

  it('walks the cruising speed in halves, then whole knots', () => {
    expect(stepCruiseKn(6, 1)).toBe(6.5);
    expect(stepCruiseKn(6, -1)).toBe(5.5);
    expect(stepCruiseKn(10, 1)).toBe(11);
    expect(stepCruiseKn(10, -1)).toBe(9.5);
    expect(stepCruiseKn(0.5, -1)).toBe(0.5);
    expect(stepCruiseKn(40, 1)).toBe(40);
  });
});

describe('words', () => {
  it('splits a number from its unit and leaves everything else whole', () => {
    expect(splitUnit('5.4 kn')).toEqual({ value: '5.4', unit: 'kn' });
    expect(splitUnit('85 m')).toEqual({ value: '85', unit: 'm' });
    expect(splitUnit('–')).toEqual({ value: '–', unit: '' });
    expect(splitUnit('On line')).toEqual({ value: 'On line', unit: '' });
  });

  it('spells units out for a screen reader', () => {
    expect(spokenReading('5.4 kn')).toBe('5.4 knots');
    expect(spokenReading('0.35 nm')).toBe('0.35 nautical miles');
    expect(spokenReading('85 m right')).toBe('85 metres right');
    expect(spokenReading('24 min')).toBe('24 minutes');
    expect(spokenReading('047°')).toBe('047 degrees');
    expect(spokenReading('–')).toBe('not known');
  });

  it('names a route by its last point when it has no name', () => {
    const points = [
      { lat: 59, lng: 10, label: 'Point 1', placed: true },
      { lat: 59.1, lng: 10, label: 'Færder', placed: true },
    ];
    expect(boatRouteTitle({ name: null, points })).toBe('Færder');
    expect(boatRouteTitle({ name: 'Summer', points })).toBe('Summer');
  });

  it('says the anchor watch in one line', () => {
    const status: AnchorStatus = {
      anchor: { lat: 59, lng: 10 },
      radiusM: 50,
      startedAtMs: 0,
      lastFix: null,
      distanceM: 18.4,
      alarm: 'none',
      silencedUntilMs: null,
      batteryLow: false,
      endedBySystem: false,
    };
    expect(anchorChipText(status, 0)).toBe('Anchor watch · 18 m of 50 m');
    expect(anchorChipText({ ...status, distanceM: null }, 0)).toMatch(/waiting/);
    expect(anchorChipText({ ...status, alarm: 'dragging' }, 0)).toBe('Dragging anchor');
    expect(anchorChipText({ ...status, endedBySystem: true }, 0)).toBe('Anchor watch stopped');
  });

  it('shows the module’s own words, not the bridge’s', () => {
    const wrapped = new Error(
      "Call to function 'AtlasAnchorWatch.start' has been rejected.\n→ Caused by: Location is turned off on this phone.",
    );
    expect(nativeMessage(wrapped, 'x')).toBe('Location is turned off on this phone.');
    expect(nativeMessage(new Error('Plain.'), 'x')).toBe('Plain.');
    expect(nativeMessage(undefined, 'x')).toBe('x');
  });
});

describe('anchorIssues', () => {
  const ready = {
    notifications: true,
    fullScreen: true,
    batteryOptimised: false,
    gps: true,
    batterySaverStopsGps: false,
    backgroundRestricted: false,
  };

  it('has nothing to say when the alarm will be heard and seen', () => {
    expect(anchorIssues(ready, { level: 5, max: 7 })).toEqual([]);
  });

  it('puts what stops the watch before what weakens it', () => {
    const issues = anchorIssues(
      {
        notifications: false,
        fullScreen: false,
        batteryOptimised: true,
        gps: false,
        batterySaverStopsGps: true,
        backgroundRestricted: true,
      },
      { level: 0, max: 7 },
    );
    expect(issues).toHaveLength(7);
    const levels = issues.map((issue) => issue.level);
    expect(levels.lastIndexOf('stop')).toBeLessThan(levels.indexOf('warn'));
  });

  it('tells a silent alarm from a low one', () => {
    expect(anchorIssues(ready, { level: 0, max: 7 })[0]).toMatchObject({ level: 'stop' });
    expect(anchorIssues(ready, { level: 2, max: 7 })[0]).toMatchObject({ level: 'warn' });
  });
});

describe('boatBack', () => {
  const bare: BoatBackState = { mob: false, asking: false, anchor: false, card: false, on: true };

  it('never ends anything by itself', () => {
    expect(boatBack(bare)).toBe('ask-end');
    expect(boatBack({ ...bare, mob: true })).toBe('stay');
  });

  it('undoes the newest thing first', () => {
    expect(boatBack({ ...bare, asking: true, card: true })).toBe('cancel-ask');
    expect(boatBack({ ...bare, mob: true, asking: true })).toBe('cancel-ask');
    expect(boatBack({ ...bare, card: true })).toBe('close-card');
    expect(boatBack({ ...bare, anchor: true })).toBe('close-anchor');
  });

  it('leaves Back alone when neither panel is up', () => {
    expect(boatBack({ ...bare, on: false })).toBeNull();
    expect(boatBack({ ...bare, on: false, anchor: true })).toBe('close-anchor');
  });
});

describe('oldFixGuard', () => {
  const NOW = 1_800_000_000_000;

  it('leaves out a position stored before the trip', () => {
    const use = oldFixGuard();
    expect(use(NOW - 14 * 3_600_000, NOW)).toBe(false);
    expect(use(NOW, NOW)).toBe(true);
    expect(use(NOW - 30_000, NOW)).toBe(true);
  });

  it('believes a stream of them when the clock is what is wrong', () => {
    const use = oldFixGuard();
    const seen = [0, 1, 2, 3].map((s) => use(NOW - 600_000 + s * 1000, NOW + s * 1000));
    expect(seen).toEqual([false, false, true, true]);
  });
});
