// A small synthetic Atlas backup imported through the ordinary Collections UI.
const createdAt = Date.UTC(2026, 8, 12, 9);
const stamp = { createdAt, updatedAt: createdAt };
const folder = (id, name, sortIndex) => ({
  id,
  name,
  sortIndex,
  parentId: null,
  visible: true,
  ...stamp,
});
const place = (id, name, lat, lng, collectionId, icon, color, notes = '') => ({
  id,
  name,
  lat,
  lng,
  collectionId,
  icon,
  color,
  visible: true,
  notes,
  ...stamp,
});
function track(id, name, points, stats, tags, notes = '') {
  const segment = points
    .map(
      ([lat, lng, elevation]) => `<trkpt lat="${lat}" lon="${lng}"><ele>${elevation}</ele></trkpt>`,
    )
    .join('');
  return {
    id,
    name,
    stats,
    tags,
    notes,
    visible: false,
    gpx: `<gpx version="1.1" creator="Atlas Review"><trk><name>${name}</name><trkseg>${segment}</trkseg></trk></gpx>`,
    ...stamp,
  };
}

const river = [
  [59.9227, 10.755, 22],
  [59.929, 10.756, 43],
  [59.937, 10.767, 75],
  [59.947, 10.771, 101],
  [59.957, 10.774, 145],
];
const harbour = [
  [59.907, 10.751, 5],
  [59.902, 10.739, 12],
  [59.906, 10.728, 8],
  [59.91, 10.727, 24],
];

export const REVIEW_LIBRARY = {
  exportedAt: createdAt,
  collections: [
    folder('review-outings', 'Oslo outings', 0),
    folder('review-breaks', 'Coffee stops', 1),
  ],
  places: [
    place(
      'review-opera',
      'Opera House steps',
      59.907,
      10.753,
      'review-outings',
      '📍',
      '#e06666',
      'Meet by the waterfront.',
    ),
    place(
      'review-river',
      'Akerselva footbridge',
      59.928,
      10.755,
      'review-outings',
      '⭐',
      '#38761d',
    ),
    place(
      'review-coffee',
      'Grünerløkka coffee stop',
      59.923,
      10.758,
      'review-breaks',
      '☕',
      '#674ea7',
    ),
    place('review-park', 'Ekeberg overlook', 59.894, 10.765, null, '📍', '#3d85c6'),
  ],
  tracks: [
    track(
      'review-river-route',
      'Akerselva riverside walk',
      river,
      { distanceM: 5200, durationMs: 4500000, ascentM: 126 },
      ['atlas-profile:walk'],
    ),
    track(
      'review-harbour-route',
      'Harbour bike loop',
      harbour,
      { distanceM: 3100, durationMs: 900000, ascentM: 28 },
      ['atlas-profile:bike'],
    ),
    track(
      'review-river-activity',
      'Saturday riverside run',
      river,
      { distanceM: 5200, durationMs: 1680000, ascentM: 126 },
      ['garmin:review-run', 'running'],
      'Recorded 2026-09-12',
    ),
    track(
      'review-harbour-activity',
      'Evening harbour ride',
      harbour,
      { distanceM: 3100, durationMs: 780000, ascentM: 28 },
      ['garmin:review-ride', 'cycling'],
      'Recorded 2026-09-10',
    ),
  ],
  settings: {},
};
