import {
  lakeBiteLabel,
  lakeSpotNote,
  spotWalkLabel,
  standWindRisk,
  type BestSpotsState,
} from '@atlas/app-hooks';
import { trn, fmtClock, tr } from '@atlas/core';
import {
  fishingLakeDepthLabel,
  nextShoreTides,
  SHORE_RULES_URL,
  SHORE_TIDE_URL,
  shoreTideLabel,
  spotApproachLabel,
  spotColor,
  spotPlaceDraft,
  type FishingLake,
  type PotentialSpot,
  type SurfaceVocabulary,
} from '@atlas/potential';
import { useState } from 'react';

/**
 * "Best spots in view" — the shortlist beside the map (FISH-HUNT-ENGINE.md § UX).
 *
 * What makes this more than a legend is that each row answers the three
 * questions a heatmap cannot: *why here* (the surface's own strongest factor),
 * *when* (the selected day's conditions window, the other half of D3's structure/conditions
 * split), and *how far in from the road* — the number that decides whether a
 * prime shoreline is tonight's plan or next summer's.
 *
 * Two rules are enforced here rather than left to the reader:
 *
 * - **An empty list is a finding.** The surface's own sentence is shown ("no
 *   standout water in view"), never a blank panel that reads as breakage.
 * - **A provisional list says so.** While cells are still being derived, the
 *   best water in view may not be in the list yet, and presenting eight of them
 *   as *the* answer would be a claim the data does not support.
 */
/** What the shortlist is called for each kind of surface. */
export const SPOTS_BUTTON: Record<SurfaceVocabulary, string> = {
  fishing: tr('Best spots in view'),
  hunt: tr('Plan stands in view'),
  habitat: tr('Best habitat in view'),
};

export function SpotsPanel({
  state,
  targetLabel,
  vocabulary = 'fishing',
  saveEnabled,
  onPick,
  onSave,
  onClose,
  lakeScope,
  caution,
  shore = false,
}: {
  state: BestSpotsState;
  /** The target's display name, which only the catalog row knows. */
  targetLabel?: string;
  vocabulary?: SurfaceVocabulary;
  saveEnabled: boolean;
  onPick: (spot: PotentialSpot) => void;
  onSave: (spot: PotentialSpot, index: number) => void;
  onClose: () => void;
  lakeScope?: {
    lake: FishingLake | null;
    inViewOnly: boolean;
    notice: string | null;
    preparationError: string | null;
    clear: () => void;
  };
  /** Why the estimate deserves less trust for this species now. */
  caution?: string | null;
  /** Casting positions on the coast: the tide and the closures come with the list. */
  shore?: boolean;
}) {
  const [day, setDay] = useState<'today' | 'tomorrow'>('today');
  const tomorrow = day === 'tomorrow' ? state.tomorrow : null;
  const conditions = tomorrow ? tomorrow.window : state.window;
  const windowNote = tomorrow ? tomorrow.note : state.windowNote;
  const { spots } = state;
  const lake = lakeScope?.lake;
  const heading =
    state.mode === 'stands'
      ? tr('Calling stands in view')
      : lake
        ? tr('Best spots on this lake')
        : SPOTS_BUTTON[vocabulary];
  return (
    <aside className="spots-panel" aria-label={tr('Best spots in view')}>
      <div className="spots-head">
        <strong>{heading}</strong>
        {targetLabel && <span className="spots-target">{targetLabel}</span>}
        <button type="button" className="spots-close" aria-label={tr('Close')} onClick={onClose}>
          ✕
        </button>
      </div>

      {lakeScope && (
        <div className="spots-lake">
          {lake ? (
            <>
              <strong>{lake.name}</strong>
              <button type="button" onClick={lakeScope.clear}>
                {tr('Anything nearby')}
              </button>
              <span>
                {lakeScope.inViewOnly ? tr('Shore in view · ') : ''}
                {fishingLakeDepthLabel(lake)}
              </span>
            </>
          ) : (
            <span>{tr('Tap a lake to rank its shore.')}</span>
          )}
          {(lakeScope.notice || lakeScope.preparationError) && (
            <span role="status">{lakeScope.notice ?? lakeScope.preparationError}</span>
          )}
        </div>
      )}

      {shore && (
        <div className="shore-tides" role="status">
          {state.tides && (
            <>
              <strong>{tr('Next high and low tides')}</strong>
              {nextShoreTides(state.tides, Date.now()).map((tide) => (
                <span key={tide.at}>{shoreTideLabel(tide)}</span>
              ))}
              <small>
                {tr('Predicted from {station} · heights above chart datum', {
                  station: state.tides.station,
                })}
              </small>
            </>
          )}
          {state.tides === null && (
            <span>
              {tr('Tide predictions are unavailable, so the window leaves the tide out.')}
            </span>
          )}
          <span className="shore-links">
            <a href={SHORE_RULES_URL} target="_blank" rel="noreferrer">
              {tr('Fishing rules')}
            </a>
            <a href={SHORE_TIDE_URL} target="_blank" rel="noreferrer">
              {tr('Kartverket tides')}
            </a>
          </span>
        </div>
      )}

      {state.huntPhase && (
        <p className="spots-phase">
          <strong>{state.huntPhase.label}</strong>
          <span>{state.huntPhase.detail}</span>
          <small>{state.huntPhase.guidance}</small>
        </p>
      )}

      {/* The when, once — one forecast covers a viewport this size, and met.no
          asks not to be polled per point. */}
      {state.tomorrow && (
        <div className="spots-days" role="group" aria-label={tr('Fishing forecast day')}>
          <button type="button" aria-pressed={day === 'today'} onClick={() => setDay('today')}>
            {tr('Today')}
          </button>
          <button
            type="button"
            aria-pressed={day === 'tomorrow'}
            onClick={() => setDay('tomorrow')}
          >
            {tr('Tomorrow')}
          </button>
        </div>
      )}
      {(conditions || windowNote) && (
        <div role="status">
          {conditions ? (
            <p className={`spots-window spots-window-${conditions.rating}`}>
              <strong>
                {lakeBiteLabel(
                  { day: tomorrow ? 'tomorrow' : 'today', window: conditions },
                  fmtClock,
                )}
              </strong>
              <span>{conditions.summary}</span>
            </p>
          ) : (
            <p className="spots-window-note">{windowNote}</p>
          )}
        </div>
      )}

      {state.pending > 0 && (
        <p className="spots-pending" role="status">
          {trn(
            state.pending,
            'Still reading {n} more area — this list may still change.',
            'Still reading {n} more areas — this list may still change.',
          )}
        </p>
      )}

      {state.status === 'loading' && spots.length === 0 && (
        <p className="spots-note">{tr('Looking…')}</p>
      )}
      {(state.status === 'empty' || state.status === 'error') && (
        <p className="spots-note">{state.note ?? tr('Nothing to show here.')}</p>
      )}
      {state.status === 'ready' && state.note && <p className="spots-note">{state.note}</p>}

      {lakeScope && spots.length > 0 && (
        <p className="spots-note">
          {tr(
            'Estimated from the map. These are not known fishing spots, and nobody has checked access or permits.',
          )}
        </p>
      )}

      {lakeScope && caution && spots.length > 0 && <p className="spots-note">{caution}</p>}
      <ol className="spots-list">
        {spots.map((spot, index) => {
          const lakeNote = lakeScope ? lakeSpotNote(spot, { nameLake: !lake }) : null;
          const walk = lakeNote ? null : spotWalkLabel(spot);
          const wind = standWindRisk(spot, conditions);
          const approach = spotApproachLabel(spot);
          const approachRisk = spot.access?.approach?.risk;
          return (
            <li
              key={spot.id}
              className={[
                wind === 'blown' ? 'stand-blown' : '',
                approachRisk === 'high' ? 'stand-approach-high' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              <button
                type="button"
                className="spots-row"
                onClick={() => onPick(spot)}
                title={tr('Show this spot on the map')}
              >
                <span className="spots-number" style={{ background: spotColor(spot) }}>
                  {index + 1}
                </span>
                <span className="spots-row-text">
                  <span className="spots-row-head">
                    {spot.bandLabel}
                    {walk && <span className="spots-walk"> · {walk}</span>}
                  </span>
                  <span className="spots-reason">{spot.reason}</span>
                  {lakeNote && <span className="spots-reason">{lakeNote}</span>}
                  {spot.stand && (
                    <span className="spots-reason">
                      {tr('Vantage ')}
                      {spot.stand.vantageM >= 0 ? '+' : ''}
                      {spot.stand.vantageM} m ·{' '}
                      {wind === 'blown'
                        ? tr('wind carries scent toward habitat — avoid')
                        : wind === 'good'
                          ? tr('wind carries scent away from habitat')
                          : wind === 'crosswind'
                            ? tr('crosswind — check locally')
                            : tr('verify wind and backstop on site')}
                    </span>
                  )}
                  {spot.stand && spot.access && (
                    <span className={`spots-reason spots-approach-${approachRisk ?? 'unknown'}`}>
                      {approach ??
                        (spot.access.approximate
                          ? tr('Direct off-path approach has too little cover data to assess.')
                          : tr('Approach cover could not be assessed.'))}
                    </span>
                  )}
                </span>
              </button>
              <button
                type="button"
                className="spots-save"
                disabled={!saveEnabled}
                title={tr('Save “{name}”', {
                  name: spotPlaceDraft(spot, index, { targetLabel, vocabulary }).name,
                })}
                onClick={() => onSave(spot, index)}
              >
                ★
              </button>
            </li>
          );
        })}
      </ol>

      {spots.length > 0 && !state.accessAvailable && !lakeScope && (
        <p className="spots-note">{tr('Walk-in times are unavailable right now.')}</p>
      )}
    </aside>
  );
}
