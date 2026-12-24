export type {
  RoutingProfile,
  RoutingProfileInfo,
  EngineProfile,
  RoundTripDirection,
  RoutePreferences,
  RoutePreferenceToggle,
  RouteOptionInfo,
  RouteActionKey,
  RouteActionInfo,
  RouteToolbar,
  VehicleProfile,
  RouteQuery,
  RoutePath,
  RoadWeatherRoute,
  RoadWeatherWarning,
  RouteEnrichment,
  RouteEnrichmentSegment,
  RouteOptionsSummary,
  RouteResult,
  RouteInstruction,
  RouteLane,
  LaneDirection,
  VerbalInstruction,
  ExitSign,
} from './model.js';
export {
  assertEngineProfile,
  isEngineProfile,
  isRoutingProfile,
  normalizeVehicle,
  VEHICLE_LIMITS,
  ROUTING_PROFILES,
  ENGINE_PROFILES,
  roundTripOffered,
  ROUTE_OPTIONS,
  routeOptionsFor,
  routeOptionsSummary,
  ROUTE_ACTIONS,
  routeActionsFor,
  vehicleChipLabel,
  routePathToTrackData,
  formatExitSign,
  defaultRoutePreferences,
} from './model.js';
export {
  buildValhallaRequest,
  parseValhallaResponse,
  roundTripLocations,
  type RoundTripStop,
} from './valhalla.js';
export {
  fetchRoute,
  httpTraceTransport,
  httpTraceRouteTransport,
  httpElevationProfile,
  httpNvdbLimits,
  httpNvdbLanes,
  httpNvdbCameras,
  httpRouteTolls,
  lookupVehicleRegistry,
  RoutingError,
  type FetchRouteOptions,
  type NvdbLimitTransport,
  type NvdbLaneTransport,
  type NvdbCameraTransport,
  type RouteTollTransport,
  type VehicleLookupResult,
} from './client.js';
export {
  AUTOPASS_DISCOUNT,
  DEFAULT_TOLL_VEHICLE,
  estimateTolls,
  matchTollStations,
  normalizeTollVehicle,
  tollAssumptionsLabel,
  tollChargeLabel,
  tollSummaryLabel,
  type RouteTollPassage,
  type TollCharge,
  type TollEstimate,
  type TollEstimateOptions,
  type TollMatchOptions,
  type TollRates,
  type TollStation,
  type TollVehicle,
} from './tolls.js';
export {
  normalizePlate,
  ORDINARY_CAR_MAX_HEIGHT_M,
  parseVehicleRegistry,
  registryAppliedNote,
  registrySummary,
  vehicleFromRegistry,
  type VehicleRegistryRecord,
} from './vehicleRegistry.js';
export {
  enrichPlannedPath,
  enrichPlannedResult,
  routeProfileIndexes,
  type RouteElevationTransport,
} from './planning.js';
export {
  conflateCameras,
  type CameraConflationOptions,
  type NvdbCameraData,
  type NvdbCameraPoint,
  type NvdbCameraSection,
  type RouteCameraPoint,
  type RouteCameraSection,
  type RouteCameras,
} from './cameras.js';
export { osmCameraFromTags, parseOsmCameraDirection, type OsmTags } from './osmCameras.js';
export {
  buildTraceAttributesRequest,
  enrichRoute,
  enrichmentAt,
  parseTraceAttributes,
  speedLimitKphAt,
  tunnelAt,
  tunnelNear,
  type EnrichRouteOptions,
  type RouteTunnel,
} from './enrich.js';
export {
  applyNvdbSpeedLimits,
  nvdbSpeedOverrides,
  type NvdbSpeedSegment,
  type NvdbSpeedOptions,
  type NvdbTravelDirection,
  type NvdbVariableSegment,
  type SpeedLimitOverride,
} from './nvdb.js';
export {
  resolveSpeedLimit,
  variableLimitStatus,
  variableRuleFromRow,
  type VariableLimitStatus,
  type VariableSpeedKind,
  type VariableSpeedRule,
} from './nvdbVariable.js';
export {
  applyNvdbLanes,
  nvdbLaneOverrides,
  type LaneOverride,
  type NvdbLaneOptions,
  type NvdbLaneSegment,
} from './nvdbLanes.js';
export {
  httpRouteProvider,
  valhallaRouteProvider,
  type RouteProvider,
  type ValhallaTransport,
} from './provider.js';
export { optimizeWaypointOrder } from './optimize.js';
export { pathViaLabels } from './via.js';
export { sortRouteChoices } from './choices.js';
export { routeAlternativeLabelPoint } from './alternatives.js';
export { viaInsertIndex } from './insert.js';
export { boatPlanPath, boatRoutePoints, boatRouteStops, type BoatRouteStop } from './boat.js';
export { routeMixedPlan, type PlanLeg } from './mixed.js';
export { closestPointOnRoute } from './closest.js';
export { trackToRoutePoints } from './track.js';
export {
  buildTraceRouteRequest,
  cumulativeM,
  directPath,
  followPath,
  joinPaths,
  nearestVertexAlong,
  simplifyLine,
  slicePath,
  trackLine,
  trackToRouteLegs,
  travelSpeedMps,
  withoutArrival,
  TURN_SNAP_M,
} from './follow.js';
export {
  routeSurfaceAt,
  routeSurfaceBreakdown,
  routeSurfaceLabel,
  type RouteSurfaceShare,
} from './surface.js';
export {
  distanceToRouteM,
  photonBbox,
  routeSearchBounds,
  ROUTE_SEARCH_CORRIDOR_M,
} from './corridor.js';
