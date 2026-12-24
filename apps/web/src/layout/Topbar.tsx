import { tr } from '@atlas/core';
import { alertsSummary } from '@atlas/app-hooks';
import type { ReactNode } from 'react';

import { CompassIcon, SettingsIcon, StarIcon, SunIcon } from '../icons.js';
import type { PlaceSelection } from '../place/usePlaceSelection.js';
import type { Panels } from './usePanels.js';

/** The search field (`children`) and the buttons that open a drawer or the forecast. */
export function Topbar({
  hidden,
  panels,
  place,
  children,
}: {
  hidden: boolean;
  panels: Panels;
  place: PlaceSelection;
  children: ReactNode;
}) {
  const { panel, explore, statusAlerts } = panels;
  const { weatherAt } = place;
  const exploreOpen = panel === 'explore';
  const alerts = statusAlerts.length > 0 ? alertsSummary(statusAlerts) : null;
  return (
    <div className={`topbar${hidden ? ' topbar-nav-hidden' : ''}`}>
      {children}
      <button
        type="button"
        className="sidebar-toggle has-tip tip-below"
        aria-label={tr('Explore nearby places')}
        data-tip={tr('Explore nearby')}
        aria-expanded={exploreOpen}
        onClick={() => {
          if (exploreOpen) explore.clear();
          else explore.release();
          panels.toggle('explore');
          // The list is the subject while it is up; a card left open from
          // before would sit on top of the results it has nothing to do with.
          place.closeCard();
        }}
      >
        <CompassIcon size={18} />
      </button>
      <button
        type="button"
        className="sidebar-toggle has-tip tip-below"
        aria-label={tr('Collections')}
        data-tip={tr('Collections')}
        aria-expanded={panel === 'collections'}
        onClick={() => panels.toggle('collections')}
      >
        <StarIcon size={18} />
      </button>
      <button
        type="button"
        className="sidebar-toggle has-tip tip-below"
        aria-label={tr('Weather')}
        data-tip={tr('Weather')}
        aria-pressed={weatherAt.target !== null}
        onClick={() => {
          // Same corner again: the forecast opens over the drawers, so it
          // closes them — dismissing it does not.
          if (weatherAt.target === null) panels.close();
          weatherAt.toggle();
        }}
      >
        <SunIcon size={18} />
      </button>
      <button
        type="button"
        className="sidebar-toggle has-tip tip-below"
        aria-label={alerts ? tr('Settings — {alerts}', { alerts }) : tr('Settings')}
        data-tip={alerts ?? tr('Settings')}
        aria-expanded={panel === 'settings'}
        onClick={panels.toggleSettings}
        data-testid="settings-toggle"
      >
        <SettingsIcon size={18} />
        {alerts && (
          <span className="status-alert-badge" data-testid="status-alert-badge">
            {statusAlerts.length}
          </span>
        )}
      </button>
    </div>
  );
}
