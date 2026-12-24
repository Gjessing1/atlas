import {
  libraryTrackStart,
  type BoatController,
  useShowTrackWhenListed,
  useTrackActions,
  type GarminState,
  type NavController,
} from '@atlas/app-hooks';
import { tr, visibleOnMap, type LatLng } from '@atlas/core';
import { trackBounds, type TrackData } from '@atlas/gpx';
import type { TrackRecord } from '@atlas/storage';
import maplibregl from 'maplibre-gl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useTrackLayers } from '../map/useTrackLayers.js';
import type { RoutePlanner } from '../routing/useRoute.js';
import type { UserData } from '../storage/useUserData.js';

const NO_MAP_TRACKS: TrackRecord[] = [];

/** Room for the elevation profile a framed track opens along the bottom edge. */
const PROFILE_PANEL_PX = 230;

/**
 * Padding that frames a track in the part of the map left visible: beside the sidebar it was
 * picked from and above the profile it opens. Dropped for a side that has no such room — a
 * phone's sidebar spans the map, and a short window cannot spare the profile's height.
 */
function trackFramePadding(map: maplibregl.Map): maplibregl.PaddingOptions {
  const frame = map.getContainer().getBoundingClientRect();
  const panel = document.querySelector('.sidebar')?.getBoundingClientRect();
  const covered = panel ? Math.max(0, panel.right - frame.left) : 0;
  return {
    top: 60,
    right: 60,
    bottom: frame.height > 600 ? PROFILE_PANEL_PX : 60,
    left: covered < frame.width * 0.6 ? covered + 60 : 60,
  };
}

export interface TrackViewInput {
  map: maplibregl.Map | null;
  data: UserData;
  route: RoutePlanner;
  nav: NavController;
  garmin: GarminState;
  startBoat: BoatController['start'];
  closePanels: () => void;
  /** Take the pin and the place card off the map. */
  clearPlace: () => void;
  directionsTo: (at: LatLng, name: string) => void;
}

/** The library's tracks on the map: the lines, the selected one, and what its row can do. */
export function useTrackView(input: TrackViewInput) {
  const { map, data, route, nav, garmin, startBoat, closePanels, clearPlace, directionsTo } = input;
  const { tracks, collections, trackDigests, getTrackData } = data;
  const [selected, setSelected] = useState<{ track: TrackRecord; data: TrackData } | null>(null);
  const selectedId = selected?.track.id ?? null;

  const select = useCallback(
    (id: string | null) => {
      if (id === null) {
        setSelected(null);
        return;
      }
      const track = tracks.find((t) => t.id === id);
      if (!track) return;
      void getTrackData(id).then((loaded) => {
        if (loaded) setSelected({ track, data: loaded });
      });
    },
    [tracks, getTrackData],
  );

  // Tracks follow their folders' eyes as pins do; the selected one is drawn
  // even while hidden, because the user just asked to see it.
  const picked = selected?.track;
  const mapTracks = useMemo(() => {
    const shown = visibleOnMap(tracks, collections);
    return picked && !shown.some((track) => track.id === picked.id) ? [...shown, picked] : shown;
  }, [tracks, collections, picked]);
  useTrackLayers(
    map,
    nav.profile === 'car' && ['navigating', 'rerouting', 'paused'].includes(nav.phase)
      ? NO_MAP_TRACKS
      : mapTracks,
    getTrackData,
    select,
    selectedId,
  );

  // Keep the selected track's metadata fresh; drop it when the track is deleted.
  useEffect(() => {
    setSelected((current) => {
      if (!current) return current;
      const track = tracks.find((t) => t.id === current.track.id);
      return track ? { ...current, track } : null;
    });
  }, [tracks]);

  const show = useCallback(
    (track: TrackRecord) => {
      void getTrackData(track.id).then((loaded) => {
        if (!loaded) return;
        setSelected({ track, data: loaded });
        const bounds = trackBounds(loaded);
        if (!bounds || !map) return;
        map.fitBounds(
          [
            [bounds.sw.lng, bounds.sw.lat],
            [bounds.ne.lng, bounds.ne.lat],
          ],
          { padding: trackFramePadding(map), maxZoom: 15 },
        );
      });
    },
    [getTrackData, map],
  );
  const showWhenListed = useShowTrackWhenListed(tracks, show);

  const onPlan = useCallback(() => {
    closePanels();
    setSelected(null);
  }, [closePanels]);
  const onFollow = useCallback(() => {
    onPlan();
    clearPlace();
  }, [onPlan, clearPlace]);
  const actions = useTrackActions({
    getTrackData,
    route,
    nav,
    garmin,
    onPlan,
    onFollow,
    startBoat,
  });

  // A track row's Navigate to start: a trip to where following the track begins.
  const goToStart = useCallback(
    async (track: TrackRecord) => {
      const start = await libraryTrackStart(track.id, trackDigests, getTrackData);
      if (!start) return;
      closePanels();
      directionsTo(start, tr('{name} start', { name: track.name }));
    },
    [closePanels, getTrackData, directionsTo, trackDigests],
  );

  // Elevation-profile hover → a small dot marker on the map.
  const hoverMarker = useRef<maplibregl.Marker | null>(null);
  const onProfileHover = useCallback(
    (point: LatLng | null) => {
      if (!point || !map) {
        hoverMarker.current?.remove();
        return;
      }
      if (!hoverMarker.current) {
        const el = document.createElement('div');
        el.className = 'track-hover-dot';
        hoverMarker.current = new maplibregl.Marker({ element: el });
      }
      hoverMarker.current.setLngLat(point).addTo(map);
    },
    [map],
  );

  return {
    selected,
    selectedId,
    select,
    show,
    showWhenListed,
    goToStart,
    onProfileHover,
    ...actions,
  };
}

export type TrackView = ReturnType<typeof useTrackView>;
