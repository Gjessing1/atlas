/** Backend response shapes that belong to no larger domain. */

/**
 * GET /api/app/version — newest Android APK available for self-update.
 * Backed by `<dataDir>/app/version.json` + the .apk it names.
 */
export interface AppVersionResponse {
  /** Android versionCode — monotonic integer clients compare against their own. */
  versionCode: number;
  /** Human-readable version, e.g. "0.2.0". */
  versionName: string;
  /** Server-relative APK URL, e.g. "/api/app/download". */
  apkUrl: string;
  bytes: number;
  /**
   * SHA-256 of the APK, lowercase hex. The app checks its download against it
   * (and the size) before handing the file to Android's installer. Absent from
   * servers that predate in-app installs.
   */
  sha256?: string;
}

// ---- System status (GET /api/status) ----

/**
 * Health of one upstream Atlas depends on. `ok` = last probe succeeded;
 * `degraded` = currently failing but has worked before (usually serving a
 * stale/cached copy); `down` = failing and never succeeded this run;
 * `unknown` = not probed yet (no real traffic has exercised it).
 */
export type UpstreamHealth = 'ok' | 'degraded' | 'down' | 'unknown';

/**
 * One upstream service or data source. Outcomes come from two places: real
 * proxy traffic (recorded in the proxy layer) and the backend's own cheap
 * periodic probes. `unknown` means neither has an opinion yet.
 */
export interface UpstreamStatus {
  id: string;
  label: string;
  /** Display grouping, e.g. "Routing", "Overlays". */
  group: string;
  health: UpstreamHealth;
  /** Epoch ms of the last successful probe, or null. */
  lastSuccess: number | null;
  /** Epoch ms of the last failed probe, or null. */
  lastFailure: number | null;
  /** Last failure message (upstream error / HTTP status), or null. */
  message: string | null;
  /** Extra context, e.g. "map data from 2026-07-12", "3 archives". */
  detail: string | null;
  /** Round-trip of the last active probe in ms; null when never probed. */
  latencyMs: number | null;
  /**
   * The *silent* failure: the upstream answered, but the answer is wrong in a
   * way no HTTP status reports — a feature count that fell to zero, a scale
   * range that stopped drawing, a year-named service whose successor has
   * appeared and left us serving last year's data, a hand-deployed routing
   * container answering off a build this release has moved past. Non-null
   * counts as `degraded`, because the layer works and is nonetheless not to be
   * trusted.
   */
  warning: string | null;
  /**
   * How much of a provider's request allowance this instance has spent in the
   * current period, where one is known (the provider's own count when it
   * reports one, ours otherwise). Optional: a backend one release behind sends
   * none.
   */
  quota?: UpstreamQuota | null;
  /**
   * Why this source needs attention without anyone asking — it failed twice in
   * a row, carries a finding (`warning`), or is close to its quota. The clients
   * badge Settings while any row has one. Optional for the same reason.
   */
  alert?: string | null;
}

export type UpstreamQuotaPeriod = 'minute' | 'hour' | 'day' | 'week' | 'month';

export interface UpstreamQuota {
  used: number;
  limit: number;
  period: UpstreamQuotaPeriod;
}

/**
 * GET /api/status — per-upstream health for the settings/status page. Answers
 * "why is this blank?" without SSHing into the box.
 */
export interface SystemStatus {
  app: string;
  gitSha: string;
  /** Epoch ms this snapshot was taken. */
  generatedAt: number;
  /** Worst health across all sources (unknown sources don't drag it down). */
  overall: UpstreamHealth;
  sources: UpstreamStatus[];
  /**
   * Epoch ms the periodic probe sweep last finished, or null when none has run
   * yet. Distinguishes "everything is fine" from "nothing has been checked".
   */
  lastSweep: number | null;
  /** True while a sweep is in flight, so the client can show progress. */
  probing: boolean;
}

// ---- Point elevation (GET /api/elevation) ----

/**
 * GET /api/elevation?lat=..&lon=.. — terrain height at a single point, proxied
 * from Kartverket's Høydedata point service. Enriches a dropped pin / saved
 * place without any raster pipeline. `elevationM` is null outside coverage
 * (Norway only — the point is on the sea or off the national model).
 */
export interface ElevationResponse {
  /** Metres above sea level, or null when the point has no coverage. */
  elevationM: number | null;
  /** Upstream data source label (e.g. "Nasjonal høydemodell"), when given. */
  source?: string;
}

/** One point in POST /api/elevation/profile, in the same order as the request. */
export interface ElevationProfileSample extends ElevationResponse {
  /** Kartverket N50 terrain class, when coverage includes one. */
  terrain?: string;
}

export interface ElevationProfileResponse {
  samples: ElevationProfileSample[];
}
