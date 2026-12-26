import { depthCaution } from '@atlas/potential';

import { PotentialPill, potentialPillVisible } from '../layers/PotentialPill';
import type { ScreenInsets } from '../ui/insets';
import { SpotsSheet } from '../ui/SpotsSheet';
import { StandBoardButton, StandBoardSheet } from '../ui/StandBoardSheet';
import type { FishHunt } from './useFishHunt';

const ROW = 40;

/** Rows stacked from the top left: the pill, then the saved stands. */
function rowsOf({ hunt, insets }: { hunt: FishHunt; insets: ScreenInsets }) {
  const pill = potentialPillVisible(hunt.potential) ? ROW : 0;
  return { first: insets.top + 60, afterPill: insets.top + 60 + pill, left: insets.side.left + 12 };
}

/**
 * What the derive service is doing for the water on screen. Everything else about the surface is in
 * the Fish & Hunt menu beside the layers button.
 *
 * `mapFree`: no planner or trip. Mid-trip this goes with the rest of the idle chrome — a
 * driver is not reading a fishing surface.
 */
export function FishHuntControls({
  hunt,
  insets,
  mapFree,
}: {
  hunt: FishHunt;
  insets: ScreenInsets;
  mapFree: boolean;
}) {
  const { first, left } = rowsOf({ hunt, insets });
  return (
    <>
      {mapFree ? (
        <PotentialPill
          prep={hunt.potential}
          top={first}
          left={left}
          right={insets.side.right + 12}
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
        <StandBoardButton top={afterPill} left={left} onPress={() => hunt.openSheet('stands')} />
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
        caution={hunt.derived ? depthCaution(hunt.derived.target) : null}
        shore={hunt.shore}
        onClose={() => {
          hunt.closeSheet('spots');
          hunt.endReview();
        }}
        bottomInset={insets.bottom}
      />
    </>
  );
}
