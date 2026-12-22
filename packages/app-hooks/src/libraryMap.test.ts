import type { TrackDigest } from '@atlas/gpx';
import type { PlaceRecord, TrackRecord } from '@atlas/storage';
import { expect, it } from 'vitest';
import { libraryMatchFeatures, libraryPlacesInView, libraryTracksInView } from './libraryMap.js';

const track = (id: string, distanceM = 1000): TrackRecord => ({
  id,
  name: id,
  tags: [],
  notes: '',
  createdAt: 1,
  updatedAt: 1,
  stats: distanceM ? { distanceM } : {},
  collectionId: null,
  visible: false,
  area: null,
  contentVersion: 1,
});
const digest = (...line: [number, number][][]): TrackDigest => ({
  start: { lat: line[0]![0]![0], lng: line[0]![0]![1] },
  line,
});
const place = (id: string, lat: number, lng: number) => ({ id, lat, lng }) as PlaceRecord;

it('lists tracks whose line crosses the view, and counts the unmeasured ones', () => {
  const digests = new Map([
    [
      'crossing',
      digest([
        [60, 9],
        [60, 12],
      ]),
    ],
    [
      'elsewhere',
      digest([
        [62, 10],
        [62, 11],
      ]),
    ],
  ]);
  const listed = [track('elsewhere'), track('crossing'), track('unmeasured'), track('empty', 0)];
  const result = libraryTracksInView(listed, digests, [10, 59.5, 11, 60.5]);
  expect(result.tracks.map((item) => item.id)).toEqual(['crossing']);
  expect(result.pending).toBe(1);
});

it('lists places inside the view, edges included', () => {
  const places = [place('in', 60, 10.5), place('edge', 59.5, 10), place('out', 60, 11.1)];
  expect(libraryPlacesInView(places, [10, 59.5, 11, 60.5]).map((item) => item.id)).toEqual([
    'in',
    'edge',
  ]);
});

it('marks matches as lines and points, skipping what has no line yet', () => {
  const digests = new Map([
    [
      'a',
      digest(
        [
          [60, 10],
          [60.1, 10.2],
        ],
        [[61, 10]],
      ),
    ],
  ]);
  const features = libraryMatchFeatures(
    { tracks: [track('a'), track('unmeasured')], places: [place('p', 59, 10)] },
    digests,
  ).features;
  expect(features.map((item) => [item.properties, item.geometry])).toEqual([
    [
      { kind: 'track', recordId: 'a' },
      {
        type: 'MultiLineString',
        coordinates: [
          [
            [10, 60],
            [10.2, 60.1],
          ],
        ],
      },
    ],
    [
      { kind: 'place', recordId: 'p' },
      { type: 'Point', coordinates: [10, 59] },
    ],
  ]);
  expect(libraryMatchFeatures(null, digests).features).toEqual([]);
});
