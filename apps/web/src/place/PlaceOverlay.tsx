import { spotAccessNote } from '@atlas/app-hooks';
import { placeTargetTitle, tr, type LatLng } from '@atlas/core';

import type { FishHunt } from '../potential/useFishHunt.js';
import { TransitSheets } from '../transit/NearbyTransit.js';
import type { TransitView } from '../transit/useTransitView.js';
import { PlaceCard } from './PlaceCard.js';
import type { PlaceActions } from './usePlaceActions.js';
import type { PlaceSelection } from './usePlaceSelection.js';

/**
 * One card for pins, saved places, POIs and search hits, and the departure lists that stand
 * in front of it.
 */
export function PlaceOverlay({
  place,
  actions,
  hunt,
  transit,
  userAt,
  saveEnabled,
  routeActive,
  shifted,
  onDirections,
  onAddStop,
}: {
  place: PlaceSelection;
  actions: PlaceActions;
  hunt: FishHunt;
  transit: TransitView;
  userAt: LatLng | null;
  saveEnabled: boolean;
  routeActive: boolean;
  /**
   * Both left-hand panels push the card clear of themselves: picking a spot from the
   * shortlist would otherwise open the card *behind* the list it was picked from.
   */
  shifted: boolean;
  onDirections: (at: LatLng, name?: string) => void;
  onAddStop: (at: LatLng, name?: string) => void;
}) {
  const { target } = place;
  if (!target) return null;
  const { review } = hunt;
  const spots = review?.state.spots;
  const spot = review ? spots?.[review.index] : undefined;
  const previous = review && spots?.[review.index - 1];
  const next = review && spots?.[review.index + 1];
  const { nearby } = transit;
  const pickedNote = hunt.pickedSpot && spotAccessNote(hunt.pickedSpot);
  const road = hunt.pickedSpot?.access?.from;
  return (
    <>
      <PlaceCard
        target={target}
        potential={hunt.explain.data}
        potentialAbsence={hunt.explain.absence}
        standReview={
          spot
            ? {
                spot,
                onPrevious: previous ? () => hunt.pickSpot(previous) : undefined,
                onNext: next ? () => hunt.pickSpot(next) : undefined,
              }
            : undefined
        }
        potentialTarget={hunt.targetLabel}
        lakeActions={{
          ...hunt.lakeActions,
          ...(pickedNote
            ? {
                access: {
                  note: pickedNote,
                  onRoad: road ? () => onDirections(road, tr('Nearest road')) : undefined,
                },
              }
            : {}),
        }}
        saved={actions.saved}
        saveEnabled={saveEnabled}
        userAt={userAt}
        routeActive={routeActive}
        shifted={shifted}
        onDirections={() => onDirections(target.position, target.name)}
        // A stand from the shortlist is saved with its reasoning, as its row saves it.
        onSave={review && spot ? () => hunt.saveSpot(spot, review.index) : actions.save}
        onEdit={(saved) => actions.edit(saved.id)}
        onAddStop={() => {
          onAddStop(target.position, target.name);
          place.closeCard();
        }}
        onShare={actions.share}
        shareUrl={actions.shareUrl}
        onWeather={() => place.weatherAt.setTarget(target.position)}
        onRemovePin={() => place.movePin(null)}
        onShowNearby={place.pickNearby}
        nearby={nearby}
        onClose={place.closeCard}
      />
      {nearby.view !== 'card' && (
        <TransitSheets
          nearby={nearby}
          placeName={actions.saved?.name ?? placeTargetTitle(target)}
          shifted={shifted}
          onShowStop={(call) => transit.showServiceStop(call.at)}
          onShowNearbyStop={(stop) => transit.showNearbyStop(stop.position)}
        />
      )}
    </>
  );
}
