import { tr } from '@atlas/core';
import type { BoatDepth, RouteDepths as RouteDepthState } from '@atlas/app-hooks';
import type { LatLng } from '@atlas/core';
import { useState } from 'react';

import { DraftFields } from './DepthControls.js';

/** Enough to act on; a route along a skerry can meet dozens. */
const SHOWN = 4;

/** What the charted depths hold along the plan. Silence would read as "clear", so it always says something. */
export function RouteDepths({
  depths,
  depth,
  onShowPlace,
}: {
  depths: RouteDepthState;
  depth: BoatDepth;
  onShowPlace: (at: LatLng) => void;
}) {
  const [all, setAll] = useState(false);
  const [editing, setEditing] = useState(false);
  if (depths.state === 'off') return null;
  const report = depths.state === 'done' ? depths.report : null;
  const lines = report?.lines ?? [];
  const shown = all ? lines : lines.slice(0, SHOWN);
  const fields = editing || depths.state === 'no-draft';
  return (
    <section
      className="route-depths"
      aria-label={tr('Depths along the route')}
      data-state={
        !report || report.state === 'nothing-found'
          ? 'quiet'
          : report.state === 'found'
            ? 'found'
            : 'unknown'
      }
    >
      <h3 aria-live="polite">
        {depths.state === 'no-draft'
          ? tr('Not checked for shallow water: set your boat’s draft')
          : report
            ? report.title
            : tr('Checking the depths…')}
      </h3>
      {lines.length > 0 && (
        <ol>
          {shown.map(({ key, at, text, where }) => (
            <li key={key}>
              <button type="button" title={tr('Show on the map')} onClick={() => onShowPlace(at)}>
                <strong>{text}</strong>
                <span>{where}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
      {lines.length > SHOWN && (
        <button type="button" className="route-depths-more" onClick={() => setAll(!all)}>
          {all ? tr('Show fewer') : tr('Show all {count}', { count: lines.length })}
        </button>
      )}
      {report?.notes.map((note) => (
        <p key={note} className="depth-note">
          {note}
        </p>
      ))}
      {fields && <DraftFields depth={depth} />}
      {depths.state !== 'no-draft' && (
        <button type="button" className="route-depths-more" onClick={() => setEditing(!editing)}>
          {editing ? tr('Done') : tr('Change draft or margin')}
        </button>
      )}
    </section>
  );
}
