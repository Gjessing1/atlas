import type { BoatController, BoatDepth } from '@atlas/app-hooks';
import { boatRoute, type MobView } from '@atlas/navigation';
import { vi } from 'vitest';

const NOTHING = { type: 'FeatureCollection' as const, features: [] };

/** A boat under way at 5.4 kn towards the second of three points. */
export const makeBoat = (patch: Partial<BoatController> = {}): BoatController => ({
  phase: 'on',
  error: null,
  retry: vi.fn(),
  start: vi.fn(),
  stop: vi.fn(),
  endRoute: vi.fn(),
  fix: {
    lat: 59.8,
    lng: 10.6,
    accuracyM: 5,
    speedMps: (5.4 * 1852) / 3600,
    courseDeg: 47,
    averageMps: 2.7,
    atMs: 0,
  },
  status: { state: 'live', ageMs: 0, coarse: false, message: null },
  panel: { speed: '5.4 kn', course: '047°', trip: '3.2 nm', route: null },
  guidance: null,
  tripM: 5926,
  resetTrip: vi.fn(),
  cruise: { kn: 6, setKn: vi.fn() },
  orientation: 'course-up',
  setOrientation: vi.fn(),
  mapBearing: 47,
  courseLine: NOTHING,
  routeShape: NOTHING,
  mobShape: NOTHING,
  route: null,
  nextPoint: vi.fn(),
  previousPoint: vi.fn(),
  canNext: false,
  canPrevious: false,
  mob: null,
  markMob: vi.fn(),
  clearMob: vi.fn(),
  resumable: null,
  resume: vi.fn(),
  dismissResume: vi.fn(),
  notices: [],
  speedLimit: null,
  ...patch,
});

/** What the boat screen has to say with a route. */
export const steering: Partial<BoatController> = {
  route: boatRoute([
    { pos: { lat: 59.8, lng: 10.6 }, name: 'Holmen' },
    { pos: { lat: 59.7, lng: 10.6 } },
    { pos: { lat: 59.66, lng: 10.62 }, name: 'Drøbak' },
  ]),
  canNext: true,
  canPrevious: true,
  panel: {
    speed: '5.4 kn',
    course: '047°',
    trip: '3.2 nm',
    route: {
      next: 'Point 2',
      position: '2 of 3',
      bearing: '052°',
      distance: '0.35 nm',
      time: '4 min',
      offLine: '85 m right',
      arrival: '14:32',
      arrivalBasis: 'at your speed, 5.2 kn',
      remaining: '2.8 nm',
    },
  },
};

export const overboard: MobView = {
  mark: { position: { lat: 59.9, lng: 10.74 }, pressedAtMs: 0, fixAtMs: 0 },
  bearingDeg: 227,
  distanceM: 120,
  elapsedMs: 252_000,
  bearing: '227°',
  distance: '120 m',
  elapsed: '4:12',
  position: '59°54.123′ N 010°44.567′ E',
  note: null,
};

/** A boat drawing 0.9 m, with a metre of water wanted under it. */
export const makeDepth = (patch: Partial<BoatDepth> = {}): BoatDepth => ({
  draftM: 0.9,
  marginM: 1,
  safeM: 1.9,
  setDraftM: vi.fn(),
  setMarginM: vi.fn(),
  lookaheadM: 926,
  setLookaheadM: vi.fn(),
  spoken: true,
  setSpoken: vi.fn(),
  ...patch,
});
