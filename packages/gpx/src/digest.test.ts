import { describe, expect, it } from 'vitest';
import {
  computeTrackDigest,
  parseTrackDigest,
  trackDigestDistanceM,
  trackThumbnailPath,
} from './digest.js';
import type { TrackData } from './model.js';

/** A 1 Hz-like run: 2 000 points wiggling north along a meridian, then east. */
function denseRun(): TrackData {
  const segment = [];
  for (let i = 0; i < 1000; i++)
    segment.push({ lat: 60 + i * 0.0001, lng: 10 + (i % 2) * 0.000001 });
  for (let i = 0; i < 1000; i++) segment.push({ lat: 60.0999, lng: 10 + i * 0.0002 });
  return { segments: [segment], waypoints: [] };
}

describe('computeTrackDigest', () => {
  it('keeps the start and thins a dense line to a drawing', () => {
    const digest = computeTrackDigest(denseRun())!;
    expect(digest.start).toEqual({ lat: 60, lng: 10 });
    const vertices = digest.line.flat();
    expect(vertices.length).toBeLessThanOrEqual(200);
    // The corner survives: an L-shaped run still reads as an L.
    expect(vertices.some(([lat, lng]) => lat > 60.09 && lng < 10.01)).toBe(true);
  });

  it('is null for a track with no points', () => {
    expect(computeTrackDigest({ segments: [[]], waypoints: [] })).toBeNull();
  });

  it('round-trips through JSON and rejects what is not a digest', () => {
    const digest = computeTrackDigest(denseRun())!;
    expect(parseTrackDigest(JSON.parse(JSON.stringify(digest)))).toEqual(digest);
    expect(parseTrackDigest(null)).toBeNull();
    expect(parseTrackDigest({ start: { lat: 1 }, line: [] })).toBeNull();
    expect(parseTrackDigest({ start: { lat: 1, lng: 2 }, line: [[['x', 1]]] })).toBeNull();
  });
});

describe('trackDigestDistanceM', () => {
  it('measures to the nearest stretch, not to the start', () => {
    const digest = computeTrackDigest(denseRun())!;
    // Beside the far end of the eastward leg, ~22 km from the start.
    const nearEnd = { lat: 60.0999, lng: 10.19 };
    expect(trackDigestDistanceM(digest, nearEnd)).toBeLessThan(50);
  });
});

describe('trackThumbnailPath', () => {
  it('draws north up inside the padded box', () => {
    const path = trackThumbnailPath(
      {
        start: { lat: 0, lng: 0 },
        line: [
          [
            [0, 0],
            [1, 0],
          ],
        ],
      },
      40,
      4,
    );
    // A due-north line is vertical and centred: from the bottom pad to the top pad.
    expect(path).toBe('M20 36 L20 4');
  });

  it('draws a single point as a dot rather than nothing', () => {
    expect(trackThumbnailPath({ start: { lat: 5, lng: 5 }, line: [[[5, 5]]] }, 20, 2)).toBe(
      'M10 10 L10 10',
    );
  });
});
