import {
  useBestSpots,
  useFishingLake,
  usePlanningAreas,
  usePotential,
  usePotentialExplain,
  usePotentialTarget,
  useStandBoard,
  type BestSpotsState,
  type StandBoardRow,
} from '@atlas/app-hooks';
import {
  cellAt,
  cellId,
  cellsForBbox,
  spotPlaceDraft,
  type PotentialSpot,
  type ShoreSpot,
} from '@atlas/potential';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { OverlaysController } from '../layers/useOverlays';
import type { BootCamera } from '../map/useBootCamera';
import type { PlaceSelection } from '../place/usePlaceSelection';
import type { LocalPack } from '../regions/packs';
import { createPotentialResults, resultPack } from '../regions/potentialResults';
import type { FieldSheet } from '../ui/primarySurface';
import type { UserData } from '../useUserData';

const CONNECTION = { timeoutMs: 8_000 };

/**
 * Fish & Hunt: the derived surface under the view, the shortlist it turns into, the board of
 * stands already saved, and shore fishing.
 */
export function useFishHunt(
  overlays: OverlaysController,
  serverOrigin: string,
  packs: LocalPack[],
  { mapViewport: viewport, viewCenter }: BootCamera,
  data: UserData,
  place: PlaceSelection,
) {
  const { derived } = overlays;
  const vocabulary = derived?.meta.derived?.vocabulary;
  const { dest, flyTo } = place;
  const { destination, pickOnMap, pickQuiet } = dest;
  const cached = useMemo(() => createPotentialResults(packs), [packs]);

  // The Fish & Hunt lists take turns in one slot. Not a primary surface: a list
  // keeps its place while the menu or Layers is up, and beside a picked card.
  const [sheet, setSheet] = useState<FieldSheet | null>(null);
  const closeSheet = useCallback(
    (which: FieldSheet) => setSheet((current) => (current === which ? null : current)),
    [],
  );
  const spotsOpen = sheet === 'spots';
  const standBoardOpen = sheet === 'stands';
  const shoreAvailable = overlays.profileId === 'fishhunt';
  useEffect(() => {
    if (!shoreAvailable) closeSheet('shore');
  }, [shoreAvailable, closeSheet]);

  // Derived potential surfaces: prepare the cells under the viewport and
  // say what is happening while they build.
  const preparation = usePotential(serverOrigin, derived, viewport, vocabulary, CONNECTION);
  const lake = useFishingLake(serverOrigin, derived, viewport, {
    enabled: spotsOpen,
    paused: preparation.status === 'paused',
    connection: CONNECTION,
  });
  const readyKey = [preparation.readyKey, lake.readyKey].filter(Boolean).join('-');
  const keptOffline = Boolean(
    derived &&
    viewCenter &&
    resultPack(
      packs,
      derived.layer,
      derived.target,
      cellId(cellAt(viewCenter.lat, viewCenter.lng)),
    ),
  );
  /** Downloaded packs already carry everything the view needs. */
  const viewKept = Boolean(
    derived &&
    viewport &&
    keptOffline &&
    cellsForBbox(viewport.bbox).every((cell) =>
      resultPack(packs, derived.layer, derived.target, cellId(cell)),
    ),
  );
  const potential =
    preparation.status === 'connection' && viewKept
      ? { ...preparation, status: 'ready' as const, message: null }
      : preparation;

  // "Why is this water good?" for the point the card is describing. The derived
  // layers are not identify-capable overlays — a tap is answered with reasoning
  // rather than upstream attributes — so this lands on the card directly.
  const explain = usePotentialExplain(
    serverOrigin,
    derived,
    destination ? { lat: destination.lat, lng: destination.lng } : null,
    { connection: CONNECTION, cache: cached.explain },
  );
  // The Fish & Hunt sub-profile: which animal the derived surface is tuned for,
  // and the one-tap way to change it. Also the source of the target's *name*,
  // which the spots sheet and a saved spot both label themselves with.
  const targets = usePotentialTarget(overlays);
  const targetLabel = targets.active?.label;

  // The shortlist a derived surface turns into a plan. Opened by
  // hand: it is a real request against the derive service and the router, not a
  // legend that could just appear.
  const planningAreas = usePlanningAreas(data.tracks, data.getTrackData);
  // The list as it was when a spot was picked from it: reviewing its spots moves the map,
  // which must not swap the list under them.
  const [review, setReview] = useState<BestSpotsState | null>(null);
  const layer = derived?.layer;
  const target = derived?.target;
  useEffect(() => setReview(null), [layer, target]);
  useEffect(() => {
    if (!derived) closeSheet('spots');
  }, [derived, closeSheet]);
  const kept = spotsOpen ? review : null;
  const blocked = potential.status === 'zoom-in' || potential.status === 'outside';
  const live = useBestSpots(serverOrigin, derived, lake.view, {
    enabled: spotsOpen && !kept && (!blocked || Boolean(lake.lake && !lake.inViewOnly)),
    readyKey,
    vocabulary,
    areas: planningAreas,
    lake: lake.lake,
    connection: CONNECTION,
    cache: cached.spots,
  });
  const shortlist = useMemo(
    () =>
      kept
        ? {
            ...kept,
            refresh: () => {
              setReview(null);
              live.refresh();
            },
          }
        : live,
    [kept, live],
  );
  const endReview = useCallback(() => setReview(null), []);

  // The other half of a hunting season: not "where should I sit" but "which of
  // the stands I already have is on tonight". Opened by hand for the same reason
  // the shortlist is — it reads a forecast per stand.
  const standBoard = useStandBoard(serverOrigin, data.places, {
    enabled: standBoardOpen,
    near: viewport
      ? {
          lat: (viewport.bbox[1] + viewport.bbox[3]) / 2,
          lng: (viewport.bbox[0] + viewport.bbox[2]) / 2,
        }
      : null,
  });

  // Picking a spot — from the sheet or from its marker — opens the *same* card
  // a tap on the water opens, so the reasoning and Save are the ones the user
  // already knows. The number rides in the title so card and list agree about
  // which spot this is.
  const pickSpot = useCallback(
    (spot: PotentialSpot, index: number) => {
      setReview((current) => current ?? shortlist);
      pickOnMap({
        lat: spot.position.lat,
        lng: spot.position.lng,
        name: `${spot.stand ? 'Stand' : 'Spot'} ${index + 1}`,
        detail: spot.stand ? spot.reason : spot.bandLabel,
        canSave: true,
        rankedSpotId: spot.id,
      });
    },
    [shortlist, pickOnMap],
  );
  const pickSpotById = useCallback(
    (id: string) => {
      const index = shortlist.spots.findIndex((candidate) => candidate.id === id);
      const spot = shortlist.spots[index];
      if (spot) pickSpot(spot, index);
    },
    [shortlist.spots, pickSpot],
  );
  // A board row opens the *saved place*, not a copy of it: the card at those
  // coordinates is the one carrying the stand block, the rose and the notes.
  const pickStand = useCallback(
    (row: StandBoardRow) => {
      pickOnMap({
        lat: row.position.lat,
        lng: row.position.lng,
        name: row.name,
        detail: 'Stand',
        canSave: true,
      });
    },
    [pickOnMap],
  );
  const pickShore = useCallback(
    (spot: ShoreSpot) => {
      closeSheet('shore');
      pickQuiet({
        lat: spot.position.lat,
        lng: spot.position.lng,
        name: spot.name,
        detail: spot.setting,
        canSave: true,
      });
      flyTo(spot.position, 15);
    },
    [closeSheet, flyTo, pickQuiet],
  );

  // The card's place in the kept list, while it shows one of its spots.
  const rankedIndex = kept?.spots.findIndex((spot) => spot.id === destination?.rankedSpotId) ?? -1;
  const rankedSpot = kept?.spots[rankedIndex];
  const previous = kept?.spots[rankedIndex - 1];
  const next = kept?.spots[rankedIndex + 1];
  const pager =
    kept && rankedSpot
      ? {
          spot: rankedSpot,
          index: rankedIndex,
          saved: kept.saved ?? false,
          onList: dest.clear,
          onPrevious: previous ? () => pickSpot(previous, rankedIndex - 1) : undefined,
          onNext: next ? () => pickSpot(next, rankedIndex + 1) : undefined,
        }
      : undefined;

  // A spot saved from the shortlist keeps its reasoning in the notes: the pin
  // syncs and comes along offline, where the surface that produced it will not.
  const { savePlace } = data;
  const saveSpot = useCallback(
    (spot: PotentialSpot, index: number) => {
      void savePlace(spotPlaceDraft(spot, index, { targetLabel, vocabulary }));
    },
    [savePlace, targetLabel, vocabulary],
  );

  return {
    derived,
    vocabulary,
    potential,
    /** Changes as cells land, so a raster keyed on it appears without a pan. */
    readyKey,
    viewKept,
    lake,
    explain,
    targets,
    targetLabel,
    sheet,
    openSheet: setSheet,
    closeSheet,
    shoreAvailable,
    spotsOpen,
    /** There is nothing to rank here: too far out, or outside the surface's ground. */
    blocked,
    /** The spots sheet shows a list kept from before the map moved. */
    reviewing: kept !== null,
    endReview,
    shortlist,
    liveStatus: live.status,
    standBoard,
    pager,
    pickSpot,
    pickSpotById,
    pickStand,
    pickShore,
    saveSpot,
  };
}

export type FishHunt = ReturnType<typeof useFishHunt>;
