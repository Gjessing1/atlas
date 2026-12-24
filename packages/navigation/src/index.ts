export { NavigationSession } from './session.js';
export {
  DEFAULT_NAV_OPTIONS,
  FOLLOW_CAMERA_EASE_MS,
  navLineProgress,
  type NavFix,
  type NavigationOptions,
  type NavMatchTrace,
  type NavState,
  type NavStatus,
  type NavUpdate,
  tunnelChipLabel,
  type Position,
  type SectionControlState,
  type SpeedCameraState,
  type SustainGuidance,
  type TunnelState,
  type UpcomingManeuver,
  type VoicePrompt,
} from './model.js';
export {
  bearingDeg,
  cumulativeDistances,
  pointAtDistance,
  snapToPolyline,
  snapToRoute,
  subPolyline,
  type Snap,
  type SnapHint,
} from './geometry.js';
export {
  NAV_LIFECYCLE_INITIAL,
  navActivity,
  navDestination,
  navLifecycleReducer,
  navMayReroute,
  navPath,
  navPhase,
  navPlan,
  navTripProgress,
  type NavAccounting,
  type NavActivity,
  type NavEvent,
  type NavFasterOffer,
  type NavFasterRoute,
  type NavLifecycle,
  type NavOriginFix,
  type NavPhase,
  type NavPlan,
  type NavRerouteState,
  type NavStage,
  type NavTripProgress,
  type NavTripSummary,
} from './lifecycle.js';
export { navOptionsForProfile } from './profiles.js';
export { headingRateDegPerSec, type Vec3 } from './sensors.js';
export { CourseFuser, DEFAULT_COURSE_FUSION, type CourseFusionOptions } from './course.js';
export {
  FacingBlender,
  DEFAULT_FACING_BLEND,
  type FacingBlendOptions,
  type FacingSample,
  type HeadingSource,
} from './facing.js';
export { backToTrack, cardinalFromDeg, type BackToTrack } from './offtrack.js';
export {
  remainingAscentM,
  remainingElevationProfile,
  type ElevationPoint,
  type RemainingElevationPoint,
} from './elevation.js';
export {
  followZoom,
  navCameraStyle,
  remainingRouteBounds,
  zoomForSpeed,
  type NavCameraStyle,
} from './camera.js';
export { maneuverArrowsGeoJSON } from './overlays.js';
export { laneGlyphs, laneLabel, type LaneGlyph } from './lanes.js';
export {
  maneuverActionText,
  shortManeuverText,
  type ShortenableInstruction,
} from './instructions.js';
export { roundaboutGlyph, ROUNDABOUT_RING, type RoundaboutGlyph } from './roundabout.js';
export {
  compactMatchTrace,
  compactNavState,
  compactPosition,
  FIX_GAP_MS,
  NavRouteLedger,
  NavTripStats,
  navTripSample,
  navTripSampleFromLog,
  routeDigest,
  routeFingerprint,
  type CompactNavState,
  type NavDiagnosticRecord,
  type NavDiagnosticsSink,
  type NavRouteFingerprint,
  type NavRouteGeometry,
  type NavRouteReason,
  type NavTripOutcome,
  type NavTripReport,
  type NavTripSample,
} from './diagnostics.js';
export {
  analyzeNavLog,
  formatLogDuration,
  formatNavLogReport,
  type NavLogAnalysis,
  type NavLogFormatOptions,
  type NavLogIncident,
  type NavLogRoute,
  type NavLogTrip,
} from './navlog.js';
export * from './boat/speedLimit.js';
export * from './boat/notices.js';
export {
  decodeDepthTile,
  type DepthArea,
  type DepthAreaKind,
  type DepthFeatures,
  type DepthPoint,
  type DepthPointKind,
} from './boat/depthFeatures.js';
export {
  DepthUnavailableError,
  serverDepthTiles,
  tileDepthSource,
  type DepthSource,
  type DepthTileReader,
} from './boat/depthSource.js';
export { depthAt, depthCard, depthIdentify, type DepthHere } from './boat/depthHere.js';
export {
  depthWatchView,
  routeDepthReport,
  spokenHazard,
  type DepthAnswer,
  type DepthWatchView,
  type RouteDepthLine,
  type RouteDepthReport,
} from './boat/depthWords.js';
export {
  checkDepths,
  courseLine,
  DEFAULT_DEPTH_LOOKAHEAD_M,
  DEPTH_CHECK_TEXT,
  depthHalfWidthM,
  depthHazards,
  ROUTE_HALF_WIDTH_M,
  surveyCaveat,
  type DepthCheckOptions,
  type DepthCheckResult,
  type DepthHazard,
  type DepthHazardKind,
} from './boat/shallow.js';
export {
  BOAT_COARSE_M,
  BOAT_MOVING_MPS,
  BOAT_STALE_MS,
  BoatFixFilter,
  boatFixStatus,
  type BoatFix,
  type BoatFixStatus,
} from './boat/fix.js';
export { BoatTripMeter } from './boat/trip.js';
export { courseLineFeatures } from './boat/courseLine.js';
export { BoatPlanFraming } from './boat/planFraming.js';
export {
  advanceProgress,
  arrivalBasisText,
  boatGuidance,
  boatLegs,
  boatRoute,
  boatRouteFeatures,
  canPlace,
  offLineText,
  parseBoatRoute,
  startProgress,
  stepProgress,
  type BoatGuidance,
  type BoatLeg,
  type BoatProgress,
  type BoatRoute,
  type BoatRouteInput,
  type BoatRoutePoint,
} from './boat/route.js';
export {
  markMob,
  mobFeatures,
  mobView,
  parseMobMark,
  placeMob,
  type MobMark,
  type MobView,
} from './boat/mob.js';
export {
  noticesInOrder,
  speedLimitLine,
  type BoatNotice,
  type BoatSpeedLimit,
} from './boat/notice.js';
export {
  ANCHOR_RADIUS_M,
  anchorFeatures,
  anchorWords,
  clampAnchorRadius,
  type AnchorAlarm,
  type AnchorStatus,
  type AnchorWords,
} from './boat/anchor.js';
