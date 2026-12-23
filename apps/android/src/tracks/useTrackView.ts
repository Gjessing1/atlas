import {
  libraryMatchFeatures,
  useShowTrackWhenListed,
  type LibraryMatches,
} from '@atlas/app-hooks';
import { visibleOnMap } from '@atlas/core';
import { trackBounds, type TrackData } from '@atlas/gpx';
import type { TrackRecord } from '@atlas/storage';
import type { CameraRef } from '@maplibre/maplibre-react-native';
import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react';
import { useWindowDimensions } from 'react-native';

import { savedPlaceTarget, type DestinationController } from '../ui/useDestination';
import type { ScreenInsets } from '../ui/insets';
import type { PrimarySurfaceController } from '../ui/primarySurface';
import { TRACK_PROFILE_PEEK } from '../ui/TrackProfileSheet';
import { selectedTrackGeometry, useTrackGeometry } from '../useTrackGeometry';
import type { UserData } from '../useUserData';

/** The library on the map: its lines, the track being read, and what a narrowed list marks. */
export function useTrackView(
  data: UserData,
  cameraRef: RefObject<CameraRef | null>,
  insets: ScreenInsets,
  primary: PrimarySurfaceController,
  dest: DestinationController,
) {
  const { tracks, places, collections, trackDigests, getTrackData, storage } = data;
  // Geometry of the visible tracks, for the map's track line layer — tracks
  // follow their folders' eyes exactly as pins do.
  const visible = useMemo(() => visibleOnMap(tracks, collections), [tracks, collections]);
  const geometry = useTrackGeometry(storage, visible);
  // What an open, narrowed Collections list marks on the map.
  const [matches, setMatches] = useState<LibraryMatches | null>(null);
  const matchFeatures = useMemo(
    () => libraryMatchFeatures(matches, trackDigests),
    [matches, trackDigests],
  );

  // The track whose elevation profile is open, with the geometry the row tap
  // already loaded to frame it — one gesture, map *and* profile.
  const [selected, setSelected] = useState<{ track: TrackRecord; data: TrackData | null } | null>(
    null,
  );
  const close = useCallback(() => setSelected(null), []);

  // Frame a track on the map from its Collections row — its whole shape, which
  // is the only view that says which track this actually is — and read out its
  // climb underneath, which is the other half of the same question and the half
  // web has always answered. A track with no parseable geometry opens the
  // profile saying so, and simply doesn't move the camera.
  const { height } = useWindowDimensions();
  const { top, bottom, side } = insets;
  const show = useCallback(
    (track: TrackRecord, frame = true) => {
      setSelected({ track, data: null });
      void getTrackData(track.id).then((loaded) => {
        setSelected((current) =>
          current?.track.id === track.id ? { track, data: loaded } : current,
        );
        if (!loaded || !frame) return;
        const bounds = trackBounds(loaded);
        if (!bounds) return;
        cameraRef.current?.fitBounds([bounds.sw.lng, bounds.sw.lat, bounds.ne.lng, bounds.ne.lat], {
          padding: {
            top: top + 48,
            right: side.right + 48,
            // Above the profile the same tap opens; a short screen cannot spare the room.
            bottom: bottom + 48 + (height > 600 ? TRACK_PROFILE_PEEK : 0),
            left: side.left + 48,
          },
          duration: 700,
        });
      });
    },
    [getTrackData, cameraRef, top, bottom, side, height],
  );
  const showWhenListed = useShowTrackWhenListed(tracks, show);

  const { close: closeSurface } = primary;
  const pickOnMap = useCallback(
    (id: string) => {
      const track = tracks.find((candidate) => candidate.id === id);
      // Picked past an open Collections sheet: the profile takes its place.
      closeSurface('collections');
      if (track) show(track, false);
    },
    [closeSurface, tracks, show],
  );
  const { pick: pickDestination } = dest;
  const pickMatch = useCallback(
    (kind: 'track' | 'place', id: string) => {
      if (kind === 'track') {
        pickOnMap(id);
        return;
      }
      const place = places.find((candidate) => candidate.id === id);
      if (!place) return;
      closeSurface('collections');
      pickDestination(savedPlaceTarget(place));
    },
    [closeSurface, places, pickOnMap, pickDestination],
  );

  // Follow the record while the profile is up: a rename shows through, and a
  // delete — here or from a synced device — closes it rather than leaving a
  // chart of a track that no longer exists.
  useEffect(() => {
    setSelected((current) => {
      if (!current) return current;
      const track = tracks.find((candidate) => candidate.id === current.track.id);
      if (!track) return null;
      return track === current.track ? current : { ...current, track };
    });
  }, [tracks]);

  const selectedGeometry = useMemo(
    () => (selected?.data ? selectedTrackGeometry(selected.track, selected.data) : null),
    [selected],
  );

  return {
    geometry,
    matchFeatures,
    setMatches,
    selected,
    selectedGeometry,
    close,
    show,
    showWhenListed,
    pickOnMap,
    pickMatch,
  };
}

export type TrackView = ReturnType<typeof useTrackView>;
