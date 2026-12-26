import { spotAccessNote } from '@atlas/app-hooks';
import { tr } from '@atlas/core';
import type { LatLng } from '@atlas/core';
import { spotStandRecord } from '@atlas/potential';

import type { FishHunt } from '../potential/useFishHunt';
import type { LocalPack } from '../regions/packs';
import type { TransitView } from '../routing/useTransitView';
import { DestinationCard } from '../ui/DestinationCard';
import { TransitSheets } from '../ui/NearbyTransit';
import type { PrimarySurfaceController } from '../ui/primarySurface';
import type { UserData } from '../useUserData';
import type { PlaceSelection } from './usePlaceSelection';

/**
 * The card of the picked place, and the departure lists that stand in front of it.
 *
 * `cardShown`: no planner or trip has the bottom of the screen.
 */
export function PlaceOverlay({
  place,
  hunt,
  transit,
  data,
  packs,
  primary,
  userAt,
  cardShown,
  bottomInset,
  onDirections,
}: {
  place: PlaceSelection;
  hunt: FishHunt;
  transit: TransitView;
  data: UserData;
  packs: LocalPack[];
  primary: PrimarySurfaceController;
  userAt: LatLng | null;
  cardShown: boolean;
  bottomInset: number;
  onDirections: (to: LatLng, name: string) => void;
}) {
  const { destination, dest, saved, camera } = place;
  if (!destination) return null;
  const { pager, explain } = hunt;
  const at = { lat: destination.lat, lng: destination.lng };
  const pagerNote = pager && spotAccessNote(pager.spot);
  const road = pager?.spot.access?.from;

  const save = () => {
    if (pager) {
      hunt.saveSpot(pager.spot, pager.index);
      return;
    }
    void data
      .savePlace({
        name: destination.name,
        lat: destination.lat,
        lng: destination.lng,
        address: destination.address,
        // What kind of place it is: the library row shows it.
        category: destination.kind,
      })
      .then((record) => {
        // A long-pressed point is saved under its own
        // coordinates; open the editor on it so naming it is
        // the next tap rather than a hunt through Favorites.
        // Anything picked with a name is already called the
        // right thing and keeps the card, where Save has just
        // become Edit.
        if (record && destination.unnamed) {
          dest.clear();
          primary.openIfIdle({ kind: 'edit-place', placeId: record.id });
        }
      });
  };

  return (
    <>
      {cardShown ? (
        <DestinationCard
          target={destination}
          savedPlace={saved}
          userAt={userAt}
          packs={packs}
          potential={explain.data}
          potentialAbsence={pager ? undefined : explain.absence}
          potentialNote={
            explain.saved
              ? tr('Saved explanation')
              : !pager && explain.status === 'connection'
                ? tr('Connect to Atlas for the full explanation.')
                : undefined
          }
          rankedSpotPager={pager}
          potentialTarget={hunt.targetLabel}
          lakeActions={
            pager
              ? {
                  bite: hunt.lakeActions.bite,
                  ...(pagerNote
                    ? {
                        access: {
                          note: pagerNote,
                          onRoad: road ? () => onDirections(road, tr('Nearest road')) : undefined,
                        },
                      }
                    : {}),
                }
              : hunt.lakeActions
          }
          stand={
            pager?.spot.stand
              ? spotStandRecord(pager.spot, { targetLabel: hunt.targetLabel })
              : (saved?.stand ?? null)
          }
          standPreview={Boolean(pager?.spot.stand)}
          onPickNearby={place.pickNearby}
          transit={transit.nearby}
          onDirections={() => onDirections(at, destination.name)}
          onSave={destination.canSave && !saved ? save : undefined}
          onEdit={
            saved
              ? () => {
                  primary.open({ kind: 'edit-place', placeId: saved.id });
                  dest.clear();
                }
              : undefined
          }
          // Open the share-format chooser (Atlas link, plain coordinates, or a
          // geo: hand-off to the user's preferred map app).
          onShare={() => place.setShareTarget({ ...at, name: destination.name })}
          onWeather={() => primary.open({ kind: 'weather', at })}
          onCancel={dest.clear}
          bottomInset={bottomInset}
          dockWidth={camera.dockWidth}
          onCoverChange={camera.onCoverChange}
        />
      ) : null}
      {transit.coversCard ? (
        <TransitSheets
          nearby={transit.nearby}
          placeName={saved?.name ?? destination.name}
          bottomInset={bottomInset}
          dockWidth={camera.dockWidth}
          onShowStop={(call) => transit.serviceCamera.show(call.at)}
          onRouteCover={transit.serviceCamera.onCover}
          onShowNearbyStop={(stop) => transit.stopsCamera.show(stop.position)}
          onListCover={transit.stopsCamera.onCover}
        />
      ) : null}
    </>
  );
}
