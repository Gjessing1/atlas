import { tr } from '@atlas/core';
import {
  useBestSpots,
  useFishingLake,
  useLakeBite,
  usePlanningAreas,
  usePotential,
  usePotentialExplain,
  usePotentialTarget,
  useStandBoard,
  type BestSpotsState,
  type PotentialView,
  type StandBoardRow,
} from '@atlas/app-hooks';
import type { LatLng, PlaceTarget } from '@atlas/core';
import { spotPlaceDraft, SHORE_FISHING_LAYER, type PotentialSpot } from '@atlas/potential';
import { useCallback, useEffect, useMemo, useState } from 'react';

import type { LayerCatalog } from '../layers/useLayerCatalog.js';
import type { PlaceSelection } from '../place/usePlaceSelection.js';
import type { UserData } from '../storage/useUserData.js';

/** A stand whose card is open, with the list it was picked from as it was then. */
interface StandReview {
  target: PlaceTarget;
  state: BestSpotsState;
  index: number;
  layer: string;
  quarry: string;
}

/**
 * Fish & Hunt: the derived surface under the view, the shortlist it turns into, the board of
 * stands already saved, and shore fishing.
 */
export function useFishHunt(
  layers: LayerCatalog,
  viewport: PotentialView | null,
  data: UserData,
  place: PlaceSelection,
) {
  const { target, open } = place;
  const { places, savePlace } = data;
  const derived = layers.derived;
  const vocabulary = derived?.meta.derived?.vocabulary;

  // The shortlist is opened by hand, because it is a real request against the
  // derive service and the router rather than a legend that could just appear.
  const [spotsOpen, setSpotsOpen] = useState(false);
  useEffect(() => {
    if (!derived) setSpotsOpen(false);
  }, [derived]);

  // Derived potential surfaces: queue the cells under the viewport and say what
  // is happening while they build.
  const preparation = usePotential('', derived, viewport, vocabulary);
  const lake = useFishingLake('', derived, viewport, {
    enabled: spotsOpen,
    paused: preparation.status === 'paused',
  });
  const readyKey = [preparation.readyKey, lake.readyKey].filter(Boolean).join('-');

  // "Why is this water good?" for whatever the place card is pointing at. The
  // derived layers are not identify-capable overlays — a tap on one is answered
  // with reasoning rather than upstream attributes, and both now land in the
  // same card.
  const explain = usePotentialExplain('', derived, target?.position ?? null, { readyKey });
  // The Fish & Hunt sub-profile: which animal the derived surface is tuned for,
  // and the one-tap way to change it. Also the source of the target's *name*,
  // which the spots panel and a saved spot both label themselves with.
  const targets = usePotentialTarget(layers);
  const targetLabel = targets.active?.label;
  const { selectShore } = targets;
  const openShore = useMemo(
    () =>
      selectShore &&
      (() => {
        selectShore();
        setSpotsOpen(true);
      }),
    [selectShore],
  );

  // The other half of a hunting season: not "where should I sit" but "which of
  // the stands I already have is on tonight". Opened by hand for the same reason
  // the shortlist is — it reads a forecast per stand.
  const [standBoardOpen, setStandBoardOpen] = useState(false);
  const standBoard = useStandBoard('', places, {
    enabled: standBoardOpen,
    near: viewport
      ? {
          lat: (viewport.bbox[1] + viewport.bbox[3]) / 2,
          lng: (viewport.bbox[0] + viewport.bbox[2]) / 2,
        }
      : null,
  });

  const planningAreas = usePlanningAreas(data.tracks, data.getTrackData);
  const [standReview, setStandReview] = useState<StandReview | null>(null);
  const review =
    standReview &&
    standReview.target === target &&
    standReview.layer === derived?.layer &&
    standReview.quarry === derived.target
      ? standReview
      : null;
  const bestSpots = useBestSpots('', derived, lake.view, {
    enabled: spotsOpen && !review,
    readyKey,
    vocabulary,
    areas: planningAreas,
    lake: lake.lake,
    from: targets.from?.value === 'boat' ? 'boat' : 'bank',
  });
  const shortlist = review?.state ?? bestSpots;
  /** The spot of the list the open card is about. */
  const pickedSpot =
    (spotsOpen && shortlist.spots.find((spot) => spot.position === target?.position)) || null;

  const pickSpot = useCallback(
    (spot: PotentialSpot) => {
      const index = shortlist.spots.findIndex((candidate) => candidate.id === spot.id);
      const picked: PlaceTarget = {
        source: 'poi',
        position: spot.position,
        name: `${spot.stand ? tr('Stand') : tr('Spot')} ${index + 1}`,
        category: spot.stand ? spot.reason : spot.bandLabel,
      };
      setStandReview(
        spot.stand && derived && index >= 0
          ? {
              target: picked,
              state: shortlist,
              index,
              layer: derived.layer,
              quarry: derived.target,
            }
          : null,
      );
      open(picked);
    },
    [shortlist, derived, open],
  );
  // A board row opens the *saved place*, not a copy of it: the card at those
  // coordinates is the one carrying the stand block, the rose and the notes.
  const pickStand = useCallback(
    (row: StandBoardRow) =>
      open({ source: 'poi', position: row.position, name: row.name, category: tr('Stand') }),
    [open],
  );

  // What a tap on a scored lake can lead to: the hour to go, the stronger spot, the whole lake.
  const tappedLake =
    explain.data?.lake && !explain.data.unscored ? (target?.position ?? null) : null;
  const bite = useLakeBite('', tappedLake ? (derived?.target ?? null) : null, tappedLake);
  const { select: selectLake } = lake;
  const [rankLakeAt, setRankLakeAt] = useState<LatLng | null>(null);
  useEffect(() => {
    // Selecting starts afresh when the list opens, so the lake is picked once it has.
    if (!spotsOpen || !rankLakeAt) return;
    selectLake(rankLakeAt);
    setRankLakeAt(null);
  }, [spotsOpen, rankLakeAt, selectLake]);
  const lakeActions = {
    bite,
    onBetter: (at: LatLng) => open({ source: 'pin', position: at }),
    onLakeSpots: tappedLake
      ? () => {
          setRankLakeAt(tappedLake);
          setSpotsOpen(true);
        }
      : undefined,
  };

  // A spot saved from the shortlist keeps its reasoning in the notes: the pin
  // syncs and comes along offline, where the surface that produced it will not.
  const saveSpot = useCallback(
    (spot: PotentialSpot, index: number) => {
      void savePlace(spotPlaceDraft(spot, index, { targetLabel, vocabulary }));
    },
    [savePlace, targetLabel, vocabulary],
  );

  return {
    derived,
    vocabulary,
    preparation,
    /** Changes as cells land, so a raster keyed on it appears without a pan. */
    readyKey,
    lake,
    explain,
    lakeActions,
    targets,
    targetLabel,
    spotsOpen,
    setSpotsOpen,
    /** The shortlist is casting positions on the coast. */
    shore: derived?.layer === SHORE_FISHING_LAYER,
    openShore,
    standBoardOpen,
    setStandBoardOpen,
    standBoard,
    /** A list stands in the left column, so cards make room for it. */
    listOpen: spotsOpen || standBoardOpen,
    shortlist,
    review,
    pickSpot,
    pickedSpot,
    pickStand,
    saveSpot,
  };
}

export type FishHunt = ReturnType<typeof useFishHunt>;
