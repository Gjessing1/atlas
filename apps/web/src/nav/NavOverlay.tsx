import { placeTargetTitle, type PlaceTarget } from '@atlas/core';

import { NavAddStopPanel, NavStopTapCard } from './NavAddStop.js';
import { NavBanner } from './NavBanner.js';
import { RoutePreview } from './RoutePreview.js';
import type { NavView } from './useNavView.js';

/** Everything guidance puts over the map. `target`: a place tapped on the way. */
export function NavOverlay({
  view,
  target,
  onClearTarget,
}: {
  view: NavView;
  target: PlaceTarget | null;
  onClearTarget: () => void;
}) {
  const { nav, follow, prefs, addStop } = view;
  return (
    <>
      {/* Sustained dead reckoning ≈ inside a tunnel: dim the map (the UI on
          top stays bright) until live GPS returns. */}
      <div className={`tunnel-dim${view.tunnelDim ? ' tunnel-dim-on' : ''}`} />
      <NavBanner
        nav={nav}
        followPaused={follow.followPaused}
        onResumeFollow={follow.resumeFollow}
        followMode={prefs.followMode}
        onToggleFollowMode={prefs.toggleFollowMode}
        overview={follow.overview}
        onToggleOverview={follow.toggleOverview}
        widgets={prefs.widgets}
        onToggleAddStop={() => addStop.setOpen(!addStop.open)}
        addStopOpen={addStop.open}
      />
      <NavAddStopPanel ctl={addStop} />
      {/* A tapped place mid-drive asks the only mid-drive question: stop here
          on the way? The full place card stays an idle-time surface. */}
      {target && view.moving && !addStop.open && (
        <NavStopTapCard
          title={placeTargetTitle(target)}
          onAdd={() => {
            nav.addStop(target.position);
            onClearTarget();
          }}
          onClose={onClearTarget}
        />
      )}
      <RoutePreview nav={nav} />
    </>
  );
}
