import { identifySeaLayers, type NavController } from '@atlas/app-hooks';
import {
  haversineM,
  huntingFieldIdentify,
  iceObservationsIdentify,
  identifyOverlays,
  chartIdentifyGroups,
  fromLayer,
  NAUTICAL_CHART_ID,
  type ChartParts,
  POI_LAYER_IDS,
  poiCategoryLabel,
  HEIGHT_RESTRICTIONS_ID,
  heightRestrictionIdentify,
  PUBLIC_TOILETS_ID,
  publicToiletIdentify,
  speedCameraIdentify,
  trafficIdentify,
  roadCamerasIdentify,
  roadWeatherIdentify,
  type LatLng,
  type OverlayIdentifyGroup,
  type PoiResult,
  type SearchResult,
} from '@atlas/core';
import {
  AVALANCHE_DANGER_ID,
  avalancheDangerIdentify,
  LIGHTNING_OBSERVATIONS_ID,
  lightningIdentify,
  WEATHER_WARNINGS_ID,
  weatherWarningIdentify,
} from '@atlas/conditions';
import { viaInsertIndex } from '@atlas/routing';
import { transitVehicleIdentify } from '@atlas/transit';
import type { MapRef } from '@maplibre/maplibre-react-native';
import type { PlaceRecord } from '@atlas/storage';
import { useCallback, useRef } from 'react';
import type { RefObject } from 'react';

import { STATSKOG_JAKTFELT_ID } from '../layers/useHuntingFields';
import type { ActiveOverlay } from '../layers/useOverlays';
import { SPEED_CAMERAS_ID } from '../layers/useSpeedCameras';
import { TRAFFIC_ID } from '../layers/useTraffic';
import { ROAD_CAMERAS_ID } from '../layers/useRoadCameras';
import { ROAD_WEATHER_ID } from '../layers/useRoadWeather';
import { TRANSIT_VEHICLES_ID } from '../layers/useTransitVehicles';
import type { RoutePlanner } from '../routing/useRoute';
import type { DestinationTarget } from '../ui/DestinationCard';
import {
  AVALANCHE_DANGER_LAYER_IDS,
  HUNT_FIELDS_FILL_LAYER_ID,
  ICE_OBSERVATION_LAYER_IDS,
  PUBLIC_TOILET_LAYER_IDS,
  HEIGHT_RESTRICTION_LAYER_IDS,
  LIGHTNING_LAYER_IDS,
  NAV_ALTERNATIVE_LAYER_IDS,
  NAV_PREVIEW_LAYER_IDS,
  PLAN_LINE_LAYER_ID,
  SPEED_CAMERA_LAYER_IDS,
  TRAFFIC_LAYER_IDS,
  ROAD_WEATHER_LAYER_IDS,
  ROAD_CAMERA_LAYER_IDS,
  TRANSIT_VEHICLE_LAYER_IDS,
  WEATHER_WARNING_LAYER_IDS,
} from './MapScene';

/** Finger-sized query box for layer hit-tests (a 1 px point is too strict). */
const TAP_PADDING_PX = 12;
/** How close a tap must land to a saved pin to count as hitting it. */
const PIN_TAP_PX = 36;

type Pixel = { x: number; y: number };
type PixelBounds = [[number, number], [number, number]];

export interface MapPressHandlers {
  /** Every tap on the map, in whichever mode the app is currently in. */
  onMapPress: (at: LatLng, pixel: Pixel) => void;
  /** Long-press outside route planning: pick any point as a destination. */
  onPickPoint: (at: LatLng) => void;
}

export interface MapPressOptions {
  mapRef: RefObject<MapRef | null>;
  nav: NavController;
  route: RoutePlanner;
  /** The planner is on screen, so taps add stops (it may be open but set aside). */
  planning: boolean;
  places: PlaceRecord[];
  /** Overlays currently drawn — the identify-capable ones answer map taps. */
  overlays: ActiveOverlay[];
  /** Atlas server the identify requests go to. */
  origin: string;
  menuOpen: boolean;
  closeMenu: () => void;
  pickDestination: (target: DestinationTarget) => void;
  /** Report what the overlays say is under the tap (web parity). */
  showIdentify: (at: LatLng, groups: OverlayIdentifyGroup[], sameSpotM: number) => void;
  /** A moving orbit owns its tap and opens the pass predictor, not a ground pin. */
  pickSatellite?: (hit: { layerId: string; noradId: number }) => void;
  /**
   * The numbered "best spots" markers, when the shortlist is open, and what to
   * do with a tap on one. Hit-tested by distance like the saved pins rather
   * than by a layer query, for the same reason: touches on small round targets
   * want a finger-sized tolerance, not a pixel-exact one.
   */
  spots?: readonly { readonly id: string; readonly position: LatLng }[];
  pickSpot?: (id: string) => void;
  pickLake?: (at: LatLng) => void;
  /** Numbered Explore markers use the same reliable distance hit-test as spots. */
  exploreResults?: readonly SearchResult[];
  pickExplore?: (result: SearchResult) => void;
  /** Explicit queried category pins, carrying full OSM details. */
  poiResults?: readonly PoiResult[];
  pickPoi?: (result: PoiResult) => void;
  /**
   * Answers that lead the card and come from neither a drawn feature nor an
   * overlay's identify route: the weather at the tapped point, while a weather
   * layer is on — with a weather map up, that is the question being asked.
   */
  leadingIdentify?: (at: LatLng) => Promise<OverlayIdentifyGroup[]>;
  /** What the charted depths say here; null while that layer is off. */
  depthAt: ((at: LatLng) => Promise<OverlayIdentifyGroup>) | null;
  /** The nautical chart's switches while it is on: the card follows them too. */
  chart: ChartParts | null;
}

const coordName = (p: LatLng) => `${p.lat.toFixed(4)}, ${p.lng.toFixed(4)}`;

type QueriedFeature = { properties?: Record<string, unknown> | null };

/** The first queried feature's properties, for the shared identify builders. */
const hitProps = (hits: QueriedFeature[] | undefined) => hits?.[0]?.properties;

const boxAround = ({ x, y }: Pixel): PixelBounds => [
  [x - TAP_PADDING_PX, y - TAP_PADDING_PX],
  [x + TAP_PADDING_PX, y + TAP_PADDING_PX],
];

/**
 * One handler for every map tap: dismiss the ☰ menu if it's open; in the
 * route-choice preview, switch to the tapped choice; while planning, a tap on
 * the routed line inserts a via into that leg and any other tap appends a stop;
 * otherwise hit-test the saved pins, then the basemap POIs.
 *
 * Pins are picked here at the map level, rather than by the Marker views that
 * draw them, because touches on Marker child views are not delivered reliably
 * on-device — the map press always is.
 */
export function useMapPress({
  mapRef,
  nav,
  route,
  planning,
  places,
  overlays,
  origin,
  menuOpen,
  closeMenu,
  pickDestination,
  showIdentify,
  pickSatellite,
  spots,
  pickSpot,
  pickLake,
  exploreResults,
  pickExplore,
  poiResults,
  pickPoi,
  leadingIdentify,
  depthAt,
  chart,
}: MapPressOptions): MapPressHandlers {
  const leadingRef = useRef(leadingIdentify);
  leadingRef.current = leadingIdentify;
  const depthAtRef = useRef(depthAt);
  depthAtRef.current = depthAt;
  // Identify is a network round trip, so a second tap can land before the first
  // answers. Only the newest tap's answer may reach the card — otherwise the
  // rows would describe a point the user has already moved away from.
  const tapSeq = useRef(0);
  const onMapPress = useCallback(
    ({ lat, lng }: LatLng, pixel: Pixel) => {
      const pixelBounds = boxAround(pixel);
      if (menuOpen) {
        closeMenu();
        return;
      }
      if (nav.phase === 'preview') {
        // A tap on one of the drawn route choices makes it the selection.
        void (async () => {
          const hits = await mapRef.current
            ?.queryRenderedFeatures(pixelBounds, { layers: NAV_PREVIEW_LAYER_IDS })
            .catch(() => undefined);
          const index = hits?.[0]?.properties?.['index'] as number | undefined;
          if (typeof index === 'number') nav.selectPreview(index);
        })();
        return;
      }
      // Ground size of one screen pixel at this zoom (512px tiles) makes the
      // tap tolerance a constant ~36 px at any zoom level.
      const tapToleranceM = (zoom: number) =>
        PIN_TAP_PX * ((78271.5 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom);

      /** The saved pin under the tap, if the tap landed close enough to one. */
      const tappedPlace = (metersPerPx: number): PlaceRecord | undefined => {
        let best: PlaceRecord | undefined;
        let bestM = Infinity;
        for (const place of places) {
          const d = haversineM({ lat, lng }, { lat: place.lat, lng: place.lng });
          if (d < bestM) {
            bestM = d;
            best = place;
          }
        }
        return best && bestM <= metersPerPx ? best : undefined;
      };

      /** The named basemap POI under the tap, anchored on its own coordinate. */
      const tappedPoi = async (): Promise<DestinationTarget | null> => {
        const pois = await mapRef.current
          ?.queryRenderedFeatures(pixelBounds, { layers: POI_LAYER_IDS })
          .catch(() => undefined);
        const poi = pois?.[0];
        if (!poi) return null;
        const props = (poi.properties ?? {}) as Record<string, unknown>;
        const name = (props['name'] ?? props['name:latin']) as string | undefined;
        if (!name) return null;
        // The same humanised label web shows ("Restaurant · Fast food", not "fast_food").
        const kind = poiCategoryLabel(props, name);
        const [poiLng, poiLat] =
          poi.geometry?.type === 'Point' ? (poi.geometry.coordinates as number[]) : [lng, lat];
        return {
          lat: poiLat ?? lat,
          lng: poiLng ?? lng,
          name,
          detail: kind,
          kind,
          canSave: true,
          // The style's POI symbol is already the visual target. A second
          // teardrop at the same coordinate can reorder behind it while the
          // map pans/zooms and flash through as a stray blue-backed pin.
          showMapMarker: false,
        };
      };

      if (planning) {
        void (async () => {
          // Tap on the selected line: insert a via there (web parity — the
          // shared viaInsertIndex picks the leg the tapped point belongs to).
          const path = route.paths?.[route.selectedPath];
          if (path && !route.roundTrip && route.waypoints.length >= 2) {
            const hits = await mapRef.current
              ?.queryRenderedFeatures(pixelBounds, {
                layers: [PLAN_LINE_LAYER_ID, 'atlas-plan-straight'],
              })
              .catch(() => undefined);
            if (hits && hits.length > 0) {
              const at = { lat, lng };
              route.insertWaypoint(
                viaInsertIndex(
                  path.points,
                  route.waypoints.map((w) => w.pos),
                  at,
                ),
                at,
              );
              return;
            }
          }
          // A tap that lands on something the user has a *name* for becomes
          // that stop, not the coordinate under their finger — the capability
          // web offers as the card's "Add stop" while a plan is open.
          // The planner owns the bottom of the screen here, so there is no card
          // to put the action on; one tap adds the named stop directly.
          const zoom = await mapRef.current?.getZoom();
          if (zoom !== undefined) {
            const place = tappedPlace(tapToleranceM(zoom));
            if (place) {
              route.addWaypoint({ lat: place.lat, lng: place.lng }, place.name);
              return;
            }
            const poi = await tappedPoi();
            if (poi) {
              route.addWaypoint({ lat: poi.lat, lng: poi.lng }, poi.name);
              return;
            }
          }
          route.addWaypoint({ lat, lng });
        })();
        return;
      }
      void (async () => {
        const zoom = await mapRef.current?.getZoom();
        if (zoom === undefined) return;
        const guiding = nav.phase === 'navigating' || nav.phase === 'rerouting';
        if (guiding && nav.routeAlternatives.length > 0) {
          const hits = await mapRef.current
            ?.queryRenderedFeatures(pixelBounds, { layers: NAV_ALTERNATIVE_LAYER_IDS })
            .catch(() => undefined);
          const index = Number(hits?.[0]?.properties?.['index']);
          if (Number.isInteger(index)) {
            nav.selectRouteAlternative(index);
            return;
          }
        }
        // Asked in parallel with the local hit-tests below: the pin/POI card
        // opens immediately and the overlay rows drop into it when they land.
        // Not mid-trip, though — a tap there asks "stop here?", and lake-depth
        // rows would only delay that card while burning a network round trip.
        const tap = ++tapSeq.current;
        const toleranceM = tapToleranceM(zoom);
        // A numbered spot wins over the lake or any other overlay under it.
        if (spots?.length && pickSpot) {
          let bestSpot: { id: string; position: LatLng } | undefined;
          let bestSpotM = Infinity;
          for (const spot of spots) {
            const distanceM = haversineM({ lat, lng }, spot.position);
            if (distanceM < bestSpotM) {
              bestSpotM = distanceM;
              bestSpot = spot;
            }
          }
          if (bestSpot && bestSpotM <= toleranceM) {
            pickSpot(bestSpot.id);
            return;
          }
        }
        if (nav.phase === 'idle' && pickLake) {
          pickLake({ lat, lng });
          return;
        }
        const vectorOn = (id: string) =>
          overlays.some((overlay) => overlay.meta.id === id && overlay.meta.vector);
        if (!guiding && pickSatellite && (vectorOn('satellites') || vectorOn('starlink'))) {
          const satelliteHits = await mapRef.current
            // No layer filter: one enabled catalog row may not have loaded its
            // source yet, and native MapLibre rejects a query naming even one
            // absent layer. The Atlas-only properties make the hit unambiguous.
            ?.queryRenderedFeatures(pixelBounds)
            .catch(() => undefined);
          const props = satelliteHits
            ?.map((hit) => hit.properties)
            .find(
              (properties) =>
                properties?.['layerId'] === 'satellites' || properties?.['layerId'] === 'starlink',
            );
          const layerId = props?.['layerId'];
          const noradId = Number(props?.['noradId']);
          if ((layerId === 'satellites' || layerId === 'starlink') && Number.isInteger(noradId)) {
            pickSatellite({ layerId, noradId });
            return;
          }
        }
        if (!guiding) {
          // The vector overlays answer locally (their features are drawn on the
          // client), everything else via the backend identify. Asked together so
          // a single tap that lands on several shows them all, in one card.
          const query = (active: boolean, layers: string[]) =>
            active
              ? mapRef.current
                  ?.queryRenderedFeatures(pixelBounds, { layers })
                  .catch(() => undefined)
              : undefined;
          const metas = overlays.map((o) => o.meta);
          const weatherId = metas.find((meta) => meta.weather)?.id;
          void (async () => {
            const [
              serverGroups,
              iceHits,
              huntHits,
              toiletHits,
              heightHits,
              cameraHits,
              trafficHits,
              roadWeatherHits,
              roadCameraHits,
              transitVehicleHits,
              warningHits,
              lightningHits,
              avalancheHits,
              seaGroups,
              leading,
              depthHere,
            ] = await Promise.all([
              identifyOverlays(
                origin,
                chart && !chart.layers && !chart.explanations
                  ? metas.filter((meta) => meta.id !== NAUTICAL_CHART_ID)
                  : metas,
                { lat, lng },
                zoom,
                // Same variant the tiles are drawn with, so a species-filtered
                // layer never answers with what it is not drawing.
                (meta) => overlays.find((o) => o.meta.id === meta.id)?.options,
              ),
              query(vectorOn('ice-observations'), ICE_OBSERVATION_LAYER_IDS),
              query(vectorOn(STATSKOG_JAKTFELT_ID), [HUNT_FIELDS_FILL_LAYER_ID]),
              query(vectorOn(PUBLIC_TOILETS_ID), PUBLIC_TOILET_LAYER_IDS),
              query(vectorOn(HEIGHT_RESTRICTIONS_ID), HEIGHT_RESTRICTION_LAYER_IDS),
              query(vectorOn(SPEED_CAMERAS_ID), SPEED_CAMERA_LAYER_IDS),
              query(vectorOn(TRAFFIC_ID), TRAFFIC_LAYER_IDS),
              query(vectorOn(ROAD_WEATHER_ID), ROAD_WEATHER_LAYER_IDS),
              query(vectorOn(ROAD_CAMERAS_ID), ROAD_CAMERA_LAYER_IDS),
              query(vectorOn(TRANSIT_VEHICLES_ID), TRANSIT_VEHICLE_LAYER_IDS),
              query(vectorOn(WEATHER_WARNINGS_ID), WEATHER_WARNING_LAYER_IDS),
              query(vectorOn(LIGHTNING_OBSERVATIONS_ID), LIGHTNING_LAYER_IDS),
              query(vectorOn(AVALANCHE_DANGER_ID), AVALANCHE_DANGER_LAYER_IDS),
              identifySeaLayers(overlays, async (ids) =>
                ((await query(true, ids)) ?? []).map((hit) => hit.properties),
              ),
              leadingRef.current?.({ lat, lng }).catch(() => []) ?? Promise.resolve([]),
              depthAtRef.current?.({ lat, lng }),
            ]);
            // Local groups lead: they are what the user aimed at, and the
            // server rows are ambient context for the same point.
            const groups = [
              ...(depthHere ? [depthHere] : []),
              ...leading.map((group) => (weatherId ? { ...group, layerId: weatherId } : group)),
              ...iceObservationsIdentify((iceHits ?? []).map((hit) => hit.properties)).map(
                (group) => fromLayer('ice-observations', group),
              ),
              fromLayer(SPEED_CAMERAS_ID, speedCameraIdentify(hitProps(cameraHits))),
              fromLayer(TRAFFIC_ID, trafficIdentify(hitProps(trafficHits))),
              fromLayer(TRANSIT_VEHICLES_ID, transitVehicleIdentify(hitProps(transitVehicleHits))),
              fromLayer(ROAD_WEATHER_ID, roadWeatherIdentify(hitProps(roadWeatherHits))),
              // Every camera under the finger: a site's masts share one point.
              ...roadCamerasIdentify(
                origin,
                (roadCameraHits ?? []).map((hit) => hit.properties),
              ).map((group) => fromLayer(ROAD_CAMERAS_ID, group)),
              fromLayer(STATSKOG_JAKTFELT_ID, huntingFieldIdentify(hitProps(huntHits))),
              fromLayer(PUBLIC_TOILETS_ID, publicToiletIdentify(hitProps(toiletHits))),
              fromLayer(HEIGHT_RESTRICTIONS_ID, heightRestrictionIdentify(hitProps(heightHits))),
              fromLayer(WEATHER_WARNINGS_ID, weatherWarningIdentify(hitProps(warningHits))),
              fromLayer(LIGHTNING_OBSERVATIONS_ID, lightningIdentify(hitProps(lightningHits))),
              fromLayer(AVALANCHE_DANGER_ID, avalancheDangerIdentify(hitProps(avalancheHits))),
              ...seaGroups.map(({ layerId, group }) => fromLayer(layerId, group)),
              ...serverGroups,
            ].filter((group): group is OverlayIdentifyGroup => group !== null);
            const answers = chart ? chartIdentifyGroups(groups, chart, metas) : groups;
            if (tap === tapSeq.current) showIdentify({ lat, lng }, answers, tapToleranceM(zoom));
          })();
        }
        if (exploreResults?.length && pickExplore) {
          let bestResult: SearchResult | undefined;
          let bestResultM = Infinity;
          for (const result of exploreResults) {
            const d = haversineM({ lat, lng }, result.position);
            if (d < bestResultM) {
              bestResultM = d;
              bestResult = result;
            }
          }
          if (bestResult && bestResultM <= toleranceM) {
            pickExplore(bestResult);
            return;
          }
        }
        if (poiResults?.length && pickPoi) {
          let bestResult: PoiResult | undefined;
          let bestResultM = Infinity;
          for (const result of poiResults) {
            const d = haversineM({ lat, lng }, result.position);
            if (d < bestResultM) {
              bestResultM = d;
              bestResult = result;
            }
          }
          if (bestResult && bestResultM <= toleranceM) {
            pickPoi(bestResult);
            return;
          }
        }
        const best = tappedPlace(toleranceM);
        if (best) {
          pickDestination({
            lat: best.lat,
            lng: best.lng,
            name: best.name,
            address: best.address || undefined,
            detail: best.category || undefined,
            canSave: false,
            placeId: best.id,
          });
          return;
        }
        // No pin hit — try the basemap POIs (name/class card, web parity).
        const poi = await tappedPoi();
        if (poi) pickDestination(poi);
      })();
    },
    [
      mapRef,
      menuOpen,
      closeMenu,
      nav,
      route,
      planning,
      places,
      overlays,
      chart,
      origin,
      pickDestination,
      showIdentify,
      pickSatellite,
      spots,
      pickSpot,
      pickLake,
      exploreResults,
      pickExplore,
      poiResults,
      pickPoi,
    ],
  );

  const onPickPoint = useCallback(
    (at: LatLng) => {
      // `unnamed`: the heading is the coordinate, not something the user chose —
      // saving this opens the editor so the pin gets a name.
      pickDestination({
        lat: at.lat,
        lng: at.lng,
        name: coordName(at),
        canSave: true,
        unnamed: true,
      });
    },
    [pickDestination],
  );

  return { onMapPress, onPickPoint };
}
