import { PotentialPill, potentialPillVisible } from '../layers/PotentialPill';
import type { ScreenInsets } from '../ui/insets';
import { ShoreButton, ShoreSheet } from '../ui/ShoreSheet';
import { SpotsButton, SpotsSheet } from '../ui/SpotsSheet';
import { StandBoardButton, StandBoardSheet } from '../ui/StandBoardSheet';
import type { FishHunt } from './useFishHunt';

const ROW = 40;

/** Rows stacked from the top left: the pill, then a button for each list on offer. */
function rowsOf({ hunt, insets }: { hunt: FishHunt; insets: ScreenInsets }) {
  const pill = potentialPillVisible(hunt.potential) ? ROW : 0;
  return { first: insets.top + 60, afterPill: insets.top + 60 + pill, left: insets.side.left + 12 };
}

/**
 * What the derive service is doing for the water on screen, the buttons that open the
 * shortlist and shore fishing, and the shore sheet.
 *
 * `mapFree`: no planner or trip. Mid-trip this goes with the rest of the idle chrome — a
 * driver is not reading a fishing surface. `sheetShown`: no other sheet has the screen.
 */
export function FishHuntControls({
  hunt,
  insets,
  serverOrigin,
  mapFree,
  sheetShown,
}: {
  hunt: FishHunt;
  insets: ScreenInsets;
  serverOrigin: string;
  mapFree: boolean;
  sheetShown: boolean;
}) {
  const { derived, sheet, blocked, shoreAvailable } = hunt;
  const { first, afterPill, left } = rowsOf({ hunt, insets });
  return (
    <>
      {mapFree && sheet !== 'shore' ? (
        <PotentialPill
          prep={hunt.potential}
          top={first}
          left={left}
          right={insets.side.right + 12}
        />
      ) : null}
      {/* The shortlist's affordance, stacked under whatever the pill is
          saying. Absent below z11 and outside Norway, where there is nothing to
          rank and the pill has already said so. */}
      {mapFree && derived && sheet !== 'shore' && sheet !== 'spots' && !blocked ? (
        <SpotsButton
          top={afterPill}
          left={left}
          onPress={() => hunt.openSheet('spots')}
          vocabulary={hunt.vocabulary}
        />
      ) : null}
      {mapFree && shoreAvailable && sheet === null ? (
        <ShoreButton
          top={afterPill + (derived && !blocked ? ROW : 0) + (hunt.vocabulary === 'hunt' ? ROW : 0)}
          left={left}
          onPress={() => hunt.openSheet('shore')}
        />
      ) : null}
      {shoreAvailable && sheet === 'shore' && sheetShown ? (
        <ShoreSheet
          origin={serverOrigin}
          bottomInset={insets.bottom}
          onClose={() => hunt.closeSheet('shore')}
          onPick={hunt.pickShore}
        />
      ) : null}
    </>
  );
}

/** The two lists: saved stands, and the shortlist of the surface under the view. */
export function FishHuntLists({
  hunt,
  insets,
  saveEnabled,
  mapFree,
  sheetShown,
}: {
  hunt: FishHunt;
  insets: ScreenInsets;
  saveEnabled: boolean;
  mapFree: boolean;
  sheetShown: boolean;
}) {
  const { sheet, lake, blocked } = hunt;
  const { afterPill, left } = rowsOf({ hunt, insets });
  return (
    <>
      {/* The saved-stand board rides beside the shortlist because it is the
          same workflow's other half — but it is about places already saved, so
          it does not wait for a prepared cell. */}
      {mapFree && hunt.vocabulary === 'hunt' && sheet === null ? (
        <StandBoardButton
          top={afterPill + ROW}
          left={left}
          onPress={() => hunt.openSheet('stands')}
        />
      ) : null}
      <StandBoardSheet
        visible={sheet === 'stands' && sheetShown}
        state={hunt.standBoard}
        onPick={hunt.pickStand}
        onClose={() => hunt.closeSheet('stands')}
        bottomInset={insets.bottom}
      />
      <SpotsSheet
        visible={hunt.spotsOpen && !hunt.pager && sheetShown}
        state={hunt.shortlist}
        blockedReason={
          !hunt.reviewing && hunt.liveStatus === 'off' && blocked ? hunt.potential.message : null
        }
        targetLabel={hunt.targetLabel}
        vocabulary={hunt.vocabulary}
        saveEnabled={saveEnabled}
        onPick={hunt.pickSpot}
        onSave={hunt.saveSpot}
        lakeScope={
          lake.enabled
            ? {
                ...lake,
                clear: () => {
                  hunt.endReview();
                  lake.clear();
                },
              }
            : undefined
        }
        onClose={() => {
          hunt.closeSheet('spots');
          hunt.endReview();
        }}
        bottomInset={insets.bottom}
      />
    </>
  );
}
