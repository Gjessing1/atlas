import { tr } from '@atlas/core';
/**
 * What a library track's row does with the planner and guidance, shared by web and Android:
 * plan it, follow its line, or reshape the Garmin course it came from.
 */

import type { TrackData } from '@atlas/gpx';
import { boatRoute, type BoatRoute } from '@atlas/navigation';
import { boatRouteStops, trackLine, trackToRouteLegs, type RoutingProfile } from '@atlas/routing';
import type { TrackRecord } from '@atlas/storage';
import { useCallback, useEffect, useRef, useState } from 'react';

import { garminCourseProfile, libraryTrackProfile } from './libraryActions.js';
import type { GarminState } from './useGarmin.js';
import type { NavController } from './useNavigationController.js';
import type { RoutePlanner } from './useRoute.js';

export interface TrackActionsInput {
  getTrackData: (id: string) => Promise<TrackData | null>;
  route: Pick<RoutePlanner, 'active' | 'profile' | 'restore' | 'stop'>;
  nav: Pick<NavController, 'follow'>;
  garmin: Pick<GarminState, 'startCourseEdit' | 'cancelCourseEdit'>;
  /** The planner is about to open on a track. Not called for one with no usable line. */
  onPlan?: () => void;
  /** Guidance is about to start along a track. */
  onFollow?: () => void;
  /** A boat track is followed on the boat screen (`BoatController.start`), not by turns. */
  startBoat?: (route: BoatRoute) => void;
}

export interface TrackActions {
  planTrack: (track: TrackRecord) => void;
  followTrack: (track: TrackRecord) => Promise<void>;
  /** Reshape a Garmin course in the planner; the route panel then replaces it on Garmin. */
  editGarminCourse: (id: string) => Promise<void>;
}

/**
 * A saved line as boat stops. A planned route has its own points; a recorded
 * track is one leg kept as it was sailed.
 */
function boatStops(data: TrackData) {
  if (data.route) return boatRouteStops(data.route);
  const line = trackLine(data);
  if (line.length < 2) return [];
  return [{ pos: line[0]!, trackAfter: line.slice(1, -1) }, { pos: line[line.length - 1]! }];
}

export function useTrackActions(input: TrackActionsInput): TrackActions {
  const { getTrackData, route, nav, garmin, onPlan, onFollow, startBoat } = input;

  const planTrackId = useCallback(
    async (trackId: string, name: string, profile: RoutingProfile) => {
      const data = await getTrackData(trackId);
      if (!data) return;
      // A route saved from Boat, or from a plotter, reopens as the points it was
      // made of, by their own names.
      if (profile === 'boat' && data.route && data.route.length > 1) {
        onPlan?.();
        route.restore({ profile, waypoints: boatRouteStops(data.route) });
        return;
      }
      // The stops are editable handles; between them the saved line itself
      // is the route, until an edit moves one of its ends.
      const legs = trackToRouteLegs(data);
      if (legs.length < 2) return;
      onPlan?.();
      route.restore({
        profile,
        waypoints: legs.map((leg, index) => ({
          ...leg,
          ...(index === 0
            ? { name: tr('{name} start', { name }) }
            : index === legs.length - 1
              ? { name: tr('{name} finish', { name }) }
              : {}),
        })),
      });
    },
    [getTrackData, onPlan, route],
  );

  // A track is planned in the mode it was made for — a run as a run — and a plain GPX, which
  // says nothing about that, in whatever mode the planner already has.
  const planTrack = useCallback(
    (track: TrackRecord) =>
      void planTrackId(track.id, track.name, libraryTrackProfile(track) ?? route.profile),
    [planTrackId, route.profile],
  );

  // Guidance along the saved line itself, in the track's own mode.
  const followTrack = useCallback(
    async (track: TrackRecord) => {
      const data = await getTrackData(track.id);
      const profile = libraryTrackProfile(track) ?? route.profile;
      if (profile === 'boat' && startBoat) {
        const steered = data ? boatRoute(boatStops(data), track.name) : null;
        if (!steered || steered.points.length < 2) return;
        onFollow?.();
        route.stop();
        startBoat(steered);
        return;
      }
      const line = data ? trackLine(data) : [];
      if (line.length < 2) return;
      onFollow?.();
      route.stop();
      void nav.follow(line, profile);
    },
    [getTrackData, nav, onFollow, route, startBoat],
  );

  const { startCourseEdit, cancelCourseEdit } = garmin;
  const editGarminCourse = useCallback(
    async (id: string) => {
      const edit = await startCourseEdit(id);
      if (edit) await planTrackId(edit.trackId, edit.name, garminCourseProfile(edit.type));
    },
    [startCourseEdit, planTrackId],
  );
  // Closing the planner ends the edit; the transition, not the state, so the edit that is
  // just being opened (planner still closed) survives.
  const plannerWasActive = useRef(route.active);
  useEffect(() => {
    if (plannerWasActive.current && !route.active) cancelCourseEdit();
    plannerWasActive.current = route.active;
  }, [route.active, cancelCourseEdit]);

  return { planTrack, followTrack, editGarminCourse };
}

/**
 * Show a track once it is in the list. Settings and Collections save a Garmin course and ask
 * for it in the same tap, before the refreshed list has arrived.
 */
export function useShowTrackWhenListed(
  tracks: readonly TrackRecord[],
  showTrack: (track: TrackRecord) => void,
): (id: string) => void {
  const [wanted, setWanted] = useState<string | null>(null);
  useEffect(() => {
    if (!wanted) return;
    const track = tracks.find((candidate) => candidate.id === wanted);
    if (!track) return;
    setWanted(null);
    showTrack(track);
  }, [wanted, tracks, showTrack]);
  return setWanted;
}
