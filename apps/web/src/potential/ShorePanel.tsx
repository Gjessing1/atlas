import { spotWalkLabel, useShoreConditions } from '@atlas/app-hooks';
import {
  OSLOFJORD_SHORE_SPOTS,
  SHORE_DEPTH_URL,
  SHORE_RULES_URL,
  SHORE_TIDE_URL,
  type ShoreSpot,
} from '@atlas/potential';

export function ShorePanel({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (spot: ShoreSpot) => void;
}) {
  const { loading, walks, station, nextTides } = useShoreConditions('', true);
  return (
    <aside className="spots-panel shore-panel" aria-label="Shore fishing">
      <div className="spots-head">
        <strong>Shore fishing</strong>
        <button type="button" className="spots-close" aria-label="Close" onClick={onClose}>
          ✕
        </button>
      </div>
      <p className="spots-note">
        Outer Oslofjord pilot · Horten to Larkollen. The inner Oslofjord is closed to fishing.{' '}
        <a href={SHORE_RULES_URL} target="_blank" rel="noreferrer">
          Fishing rules and map
        </a>
      </p>
      <div className="shore-tides" role="status">
        <strong>Next high and low tides</strong>
        {nextTides.length === 2 ? (
          <>
            {nextTides.map((tide) => (
              <span key={tide}>{tide}</span>
            ))}
            <small>Predicted from {station} · local device time · heights above chart datum</small>
          </>
        ) : (
          <span>{loading ? 'Loading tides…' : 'Tide predictions are unavailable.'}</span>
        )}
        <a href={SHORE_TIDE_URL} target="_blank" rel="noreferrer">
          Kartverket tides
        </a>
      </div>
      <ol className="spots-list">
        {OSLOFJORD_SHORE_SPOTS.map((spot) => {
          const access = walks?.[spot.id];
          const walk = spotWalkLabel({ access: access ?? null });
          return (
            <li key={spot.id}>
              <button type="button" className="spots-row" onClick={() => onPick(spot)}>
                {spot.rank !== null && <span className="spots-number shore-rank">{spot.rank}</span>}
                <span className="spots-row-text">
                  <strong>{spot.name}</strong>
                  <span className="spots-reason">{spot.setting}</span>
                  <span className="spots-reason">{spot.evidence}</span>
                  <span className="spots-reason">
                    {walk
                      ? `${walk}${access?.approximate ? ' · straight-line estimate' : ''}`
                      : loading
                        ? 'Checking walk-in…'
                        : 'Walk-in unavailable'}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
      <p className="spots-note">
        Map-checked shore positions.{' '}
        <a href={SHORE_DEPTH_URL} target="_blank" rel="noreferrer">
          Kartverket sea depth
        </a>
      </p>
    </aside>
  );
}
