import { tr } from '@atlas/core';
import type { BoatController } from '@atlas/app-hooks';

/** Offers back a route that was being steered when the app went away. */
export function BoatResumeCard({
  boat,
}: {
  boat: Pick<BoatController, 'resumable' | 'resume' | 'dismissResume'>;
}) {
  const { resumable: route, resume, dismissResume } = boat;
  if (!route) return null;
  const last = route.points[route.points.length - 1]!.label;
  return (
    <div className="nav-resume boat-resume" data-testid="boat-resume-card">
      <div className="nav-resume-text">
        <div className="nav-resume-title">{tr('Resume boat route?')}</div>
        <div className="nav-resume-detail">{route.name ?? tr('To {last}', { last })}</div>
      </div>
      <button type="button" className="nav-resume-go" onClick={resume}>
        {tr('Resume')}
      </button>
      <button
        type="button"
        className="nav-resume-dismiss"
        aria-label={tr('Dismiss')}
        onClick={dismissResume}
      >
        ✕
      </button>
    </div>
  );
}
