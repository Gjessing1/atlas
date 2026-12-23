import type { CollectionRecord, PlaceRecord, TrackRecord } from '@atlas/storage';
import { fireEvent } from '@testing-library/react';

export const makePlace = (patch: Partial<PlaceRecord> = {}): PlaceRecord => ({
  id: 'place',
  name: 'Kolsåstoppen',
  lat: 59.93,
  lng: 10.5,
  address: '',
  category: '',
  collectionId: null,
  notes: '',
  tags: [],
  icon: 'star',
  color: '#e11d48',
  visible: true,
  sortIndex: 0,
  stand: null,
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});

export const makeFolder = (patch: Partial<CollectionRecord> = {}): CollectionRecord => ({
  id: 'folder',
  name: 'Turer',
  parentId: null,
  icon: null,
  visible: true,
  sortIndex: 0,
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});

export const makeTrack = (patch: Partial<TrackRecord> = {}): TrackRecord => ({
  id: 'track',
  name: 'Kolsås rundt',
  stats: { points: 2, distanceM: 5000 },
  collectionId: null,
  notes: '',
  tags: [],
  visible: true,
  area: null,
  contentVersion: 1,
  createdAt: 1,
  updatedAt: 1,
  ...patch,
});

/** Press a key where a real press would land: on whatever has focus. */
export const press = (key: string) =>
  fireEvent.keyDown(document.activeElement ?? document.body, { key });
