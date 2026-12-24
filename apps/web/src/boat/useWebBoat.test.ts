import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { watchBoatFixes } from './useWebBoat.js';
import { zoomForDistance } from './useBoatCamera.js';

type Heard = (geo: GeolocationPosition) => void;
type Failed = (error: GeolocationPositionError) => void;

const at = (lat: number, timestamp: number) =>
  ({ coords: { latitude: lat, longitude: 10, accuracy: 5 }, timestamp }) as GeolocationPosition;
const failure = (code: number) =>
  ({ code, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }) as GeolocationPositionError;

let heard: Heard;
let failed: Failed;
const geolocation = {
  watchPosition: vi.fn((onFix: Heard, onError: Failed) => {
    heard = onFix;
    failed = onError;
    return 7;
  }),
  getCurrentPosition: vi.fn((onFix: Heard) => onFix(at(59.5, Date.now()))),
  clearWatch: vi.fn(),
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  vi.stubGlobal('navigator', { geolocation });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('passes fixes on with the time they were measured', async () => {
  const onFix = vi.fn();
  const stop = await watchBoatFixes(onFix, vi.fn());
  heard(at(59.9, 1234));
  expect(onFix).toHaveBeenCalledWith({ lat: 59.9, lng: 10, accuracyM: 5 }, 1234);
  stop();
  heard(at(60, 2000));
  expect(onFix).toHaveBeenCalledOnce();
  expect(geolocation.clearWatch).toHaveBeenCalledWith(7);
});

it('asks for the position when the watch goes quiet, as it does for a boat at rest', async () => {
  const onFix = vi.fn();
  const stop = await watchBoatFixes(onFix, vi.fn());
  for (let i = 0; i < 8; i++) {
    vi.advanceTimersByTime(1000);
    heard(at(59.9, Date.now()));
  }
  expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
  onFix.mockClear();
  vi.advanceTimersByTime(8000);
  expect(onFix.mock.calls[0]![0]).toMatchObject({ lat: 59.5 });
  stop();
  geolocation.getCurrentPosition.mockClear();
  vi.advanceTimersByTime(20_000);
  expect(geolocation.getCurrentPosition).not.toHaveBeenCalled();
});

it('words a refusal and a missing position, and lets a slow fix pass', async () => {
  const onError = vi.fn();
  const stop = await watchBoatFixes(vi.fn(), onError);
  failed(failure(3));
  expect(onError).not.toHaveBeenCalled();
  failed(failure(1));
  expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('not allowed'));
  failed(failure(2));
  expect(onError).toHaveBeenLastCalledWith(expect.stringContaining('cannot find its position'));
  stop();
});

it('says so in a browser that has no positions at all', async () => {
  vi.stubGlobal('navigator', {});
  await expect(watchBoatFixes(vi.fn(), vi.fn())).rejects.toThrow('cannot give a position');
});

it('zooms so a person overboard stays on the screen, closer as the boat gets nearer', () => {
  const far = zoomForDistance(2000, 150, 59.9);
  const near = zoomForDistance(200, 150, 59.9);
  expect(near).toBeGreaterThan(far);
  expect(zoomForDistance(3, 150, 59.9)).toBe(15.5);
  // 150 px at that zoom cover at least the distance.
  expect((78_271.517 * Math.cos((59.9 * Math.PI) / 180) * 150) / 2 ** far).toBeGreaterThan(2000);
});
