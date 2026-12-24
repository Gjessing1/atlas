import { garminActivityLabel, tr } from '@atlas/core';
import { libraryTrackProfile } from '@atlas/app-hooks';
import { routePathToTrackData } from '@atlas/routing';
import { lazy, useEffect, useMemo, useState } from 'react';

import type { RoutePlanner } from '../routing/useRoute.js';
import type { TrackView } from './useTrackView.js';

const ElevationProfile = lazy(() =>
  import('../ElevationProfile.js').then((m) => ({ default: m.ElevationProfile })),
);

/** The elevation chart along the bottom: the planned route's, else the selected track's. */
export function ProfileOverlay({ route, tracks }: { route: RoutePlanner; tracks: TrackView }) {
  // The route's profile can be dismissed; it comes back per route session.
  const [routeHidden, setRouteHidden] = useState(false);
  useEffect(() => {
    if (route.active) setRouteHidden(false);
  }, [route.active]);
  const path = route.active ? route.paths?.[route.selectedPath] : undefined;
  const pathData = useMemo(
    () => (path ? routePathToTrackData(path, tr('Planned route')) : null),
    [path],
  );

  // Route detail samples terrain heights; outside coverage, skip the
  // profile rather than draw an empty chart.
  if (path && pathData && !routeHidden && path.points.some((p) => p.ele !== undefined)) {
    return (
      <ElevationProfile
        title={tr('Planned route')}
        stats={{
          distanceM: path.distanceM,
          ascentM: path.ascentM,
          descentM: path.descentM,
          durationMs: path.timeMs,
        }}
        data={pathData}
        enrichment={path.enrichment}
        onClose={() => setRouteHidden(true)}
        onHoverPoint={tracks.onProfileHover}
      />
    );
  }
  const { selected } = tracks;
  if (!selected || route.active) return null;
  return (
    <ElevationProfile
      title={selected.track.name}
      stats={selected.track.stats}
      data={selected.data}
      activity={garminActivityLabel(selected.track.tags)}
      nautical={libraryTrackProfile(selected.track) === 'boat'}
      onClose={() => tracks.select(null)}
      onHoverPoint={tracks.onProfileHover}
    />
  );
}
