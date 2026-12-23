import { PotentialPill } from './PotentialPill.js';
import { ShorePanel } from './ShorePanel.js';
import { SpotsButton, SpotsPanel } from './SpotsPanel.js';
import { StandBoardButton, StandBoardPanel } from './StandBoardPanel.js';
import type { FishHunt } from './useFishHunt.js';

/**
 * What the derive service is doing for the water on screen, and the shortlist it can turn
 * into. Both sit under the search box because that is where "what is this map doing" belongs;
 * the pill is absent entirely once the surface is ready, and the column keeps the panel below
 * whatever the pill is saying rather than on top of it.
 *
 * It stands aside for the left-hand drawers, which take the same column and start 2 px below
 * it: the bar's higher z-index meant the shortlist drew *through* an open Collections tree.
 * `spotsOpen` is untouched while it is away and `useBestSpots` stays enabled, so closing the
 * drawer brings the same shortlist back rather than re-asking the derive service for it.
 */
export function PotentialBar({ hunt, saveEnabled }: { hunt: FishHunt; saveEnabled: boolean }) {
  const { derived, preparation, vocabulary, spotsOpen, shoreOpen, standBoardOpen } = hunt;
  if (!derived && !hunt.shoreAvailable) return null;
  const hunting = vocabulary === 'hunt';
  return (
    <div className="potential-bar">
      {!shoreOpen && <PotentialPill prep={preparation} />}
      {hunt.shoreAvailable && !shoreOpen && !spotsOpen && !standBoardOpen && (
        <button type="button" className="spots-button" onClick={() => hunt.setShoreOpen(true)}>
          Shore fishing
        </button>
      )}
      {hunt.shoreAvailable && shoreOpen && (
        <ShorePanel onClose={() => hunt.setShoreOpen(false)} onPick={hunt.pickShore} />
      )}
      {derived &&
        !spotsOpen &&
        !shoreOpen &&
        preparation.status !== 'zoom-in' &&
        preparation.status !== 'outside' && (
          <SpotsButton onOpen={() => hunt.setSpotsOpen(true)} vocabulary={vocabulary} />
        )}
      {derived && spotsOpen && !shoreOpen && (
        <SpotsPanel
          state={hunt.shortlist}
          targetLabel={hunt.targetLabel}
          vocabulary={vocabulary}
          saveEnabled={saveEnabled}
          onPick={hunt.pickSpot}
          onSave={hunt.saveSpot}
          onClose={() => hunt.setSpotsOpen(false)}
          lakeScope={hunt.lake.enabled ? hunt.lake : undefined}
        />
      )}
      {/* The saved-stand board rides beside the shortlist because it is the
          same workflow's other half — but it is about places already saved,
          so it does not wait for a prepared cell. */}
      {hunting && !standBoardOpen && !shoreOpen && (
        <StandBoardButton onOpen={() => hunt.setStandBoardOpen(true)} />
      )}
      {hunting && standBoardOpen && (
        <StandBoardPanel
          state={hunt.standBoard}
          onPick={hunt.pickStand}
          onClose={() => hunt.setStandBoardOpen(false)}
        />
      )}
    </div>
  );
}
