import { drainSteps } from '@atlas/core';
import { unzipSync, zipSync } from 'fflate';
import { describe, expect, it } from 'vitest';
import {
  buildGpx,
  buildKml,
  decodeUtf8Steps,
  parseGpxSteps,
  parseKmz,
  parseTrackFileSteps,
  unzipEntrySteps,
  zipSteps,
  type TrackData,
} from './index.js';

const utf8 = (text: string) => new TextEncoder().encode(text);
const LIMITS = { entryBytes: 1024 * 1024, entries: 10 };
const unzip = (bytes: Uint8Array, name = 'doc.kml', limits = LIMITS) =>
  drainSteps(unzipEntrySteps(bytes, (names) => names.find((n) => n === name), limits));

/** A winding recording, as a watch writes one: a point a second, with sensor readings. */
function recording(points: number): TrackData {
  const segment = Array.from({ length: points }, (_, i) => ({
    lat: 59.9 + i * 1e-5 + Math.sin(i / 9) * 1e-4,
    lng: 10.7 + i * 1e-5 + Math.cos(i / 7) * 1e-4,
    ele: 100 + (i % 50),
    time: 1_700_000_000_000 + i * 1000,
  }));
  return { name: 'Long ride', segments: [segment], waypoints: [] };
}

describe('archives', () => {
  it('reads one entry, stored or deflated, and leaves the rest', () => {
    const files = { 'doc.kml': utf8('<kml/>'.repeat(5000)), 'other.bin': new Uint8Array(9) };
    expect(unzip(zipSync(files))).toEqual(files['doc.kml']);
    expect(unzip(zipSync(files, { level: 0 }))).toEqual(files['doc.kml']);
    expect(unzip(zipSync(files), 'missing')).toBeNull();
    expect(unzip(zipSync(files, { comment: 'made by hand' } as never))).toEqual(files['doc.kml']);
  });

  it('refuses an archive that expands past the limit, whatever size it claims', () => {
    // 50 MB of zeros packs to ~50 KB.
    const bomb = zipSync({ 'doc.kml': new Uint8Array(50 * 1024 * 1024) });
    expect(bomb.length).toBeLessThan(100 * 1024);
    expect(() => unzip(bomb)).toThrow('“doc.kml” expands to more than 1 MB');
    expect(() => parseKmz(bomb.subarray(0, 1000))).toThrow(/damaged/);

    // The same, claiming to be 1 KB in its table of contents.
    const directory = bomb.length - 22 - (46 + 'doc.kml'.length);
    new DataView(bomb.buffer, bomb.byteOffset).setUint32(directory + 24, 1024, true);
    expect(() => unzip(bomb)).toThrow(/damaged/);
  });

  it('refuses too many entries and anything that is not a zip', () => {
    const many = Object.fromEntries(
      Array.from({ length: 11 }, (_, i) => [`${i}.kml`, new Uint8Array(1)]),
    );
    expect(() => unzip(zipSync(many))).toThrow('more than 10 files');
    expect(() => unzip(utf8('PK not really a zip'))).toThrow(/not a zip/);
    expect(() => unzip(new Uint8Array(0))).toThrow(/not a zip/);
    const cut = zipSync({ 'doc.kml': utf8('<kml/>'.repeat(5000)) });
    cut.fill(0, 40, 60);
    expect(() => unzip(cut)).toThrow();
  });

  it('writes archives other tools read', () => {
    const entries = [
      { name: 'a.json', data: utf8('{"a":1}'.repeat(20_000)) },
      { name: 'tracks/blåtur.gpx', data: utf8('<gpx/>') },
      { name: 'b.kmz', data: new Uint8Array([1, 2, 3]), stored: true },
      { name: 'empty', data: new Uint8Array(0) },
    ];
    const files = unzipSync(drainSteps(zipSteps(entries)));
    expect(Object.keys(files)).toEqual(entries.map(({ name }) => name));
    for (const { name, data } of entries) expect(files[name]).toEqual(data);
  });

  it('decodes characters that straddle a chunk', () => {
    const text = 'x' + 'æøå🏔'.repeat(30_000);
    expect(drainSteps(decodeUtf8Steps(utf8(`\uFEFF${text}`)))).toBe(text);
  });
});

describe('a large recording', () => {
  const data = recording(40_000);
  /** The longest the work ran without offering to pause. */
  const longestStep = (steps: Generator<number, TrackData>) => {
    let longest = 0;
    let count = 0;
    for (;;) {
      const started = performance.now();
      const next = steps.next();
      longest = Math.max(longest, performance.now() - started);
      if (next.done) return { longest, count, result: next.value };
      count++;
    }
  };

  it('is read in many short steps, from GPX and from KMZ', () => {
    const gpx = longestStep(parseGpxSteps(buildGpx(data)));
    expect(gpx.result.segments[0]).toHaveLength(40_000);
    expect(gpx.count).toBeGreaterThan(100);

    const kmz = zipSync({ 'doc.kml': utf8(buildKml(data)) });
    const kml = longestStep(parseTrackFileSteps('ride.kmz', kmz));
    expect(kml.result.segments[0]).toHaveLength(40_000);
    expect(kml.count).toBeGreaterThan(50);
    // Generous for a loaded CI host; a single uninterruptible parse would take far longer.
    expect(Math.max(gpx.longest, kml.longest)).toBeLessThan(250);
  });
});
