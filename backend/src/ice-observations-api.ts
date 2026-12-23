import {
  ICE_OBSERVATIONS_ID,
  iceObservationAgeText,
  latestIceReportRows,
  snapLabelBbox,
  type IceObservationAge,
  type IceObservationFeature,
  type IceObservationKind,
  type IceObservationPicture,
  type IceObservationsResponse,
  type LatLng,
  type LayerMeta,
} from '@atlas/core';
import type { FastifyInstance } from 'fastify';
import type { StatusRegistry } from './status.js';
import {
  assertOk,
  LruMap,
  sendBusy,
  SingleFlight,
  UpstreamBusyError,
  UpstreamGate,
  upstreamReporter,
  type UpstreamGateOptions,
} from './upstream.js';

/**
 * Live ice observations from NVE's public Regobs v6 search API.
 *
 * This is deliberately separate from the `ice-weak` WMS. That raster is a
 * static hydropower hazard map; Regobs is the same rolling observation source
 * Iskart uses. Combining them under one row would make an old mapped polygon
 * look like a current field report.
 */

const SEARCH_URL = 'https://api.regobs.no/v6/Search';
const PROBE = 'regobs';
const LOOKBACK_MS = 90 * 24 * 60 * 60_000;
const CACHE_TTL_MS = 10 * 60_000;
const PAGE_SIZE = 500;
const MAX_PAGES = 4;
const OPEN_WATER_CODES = new Set([1, 11, 20, 40, 41]);

export interface IceObservationsApiOptions {
  fetchImpl?: typeof fetch;
  status?: StatusRegistry;
  /** Test seam for rolling windows and age colours. */
  now?: () => number;
  /** Test seam: pacing and rest for Regobs. */
  upstream?: UpstreamGateOptions;
}

interface RegobsLocation {
  ObsLocationID?: number | null;
  LocationName?: string | null;
  Latitude?: number;
  Longitude?: number;
}

interface RegobsAttachment {
  UrlFormats?: { Medium?: string | null; Original?: string | null } | null;
  AttachmentMimeType?: string | null;
  Photographer?: string | null;
  Copyright?: string | null;
  Comment?: string | null;
}

interface RegobsRegistration {
  RegId?: number;
  DtObsTime?: string;
  ObsLocation?: RegobsLocation | null;
  Observer?: { NickName?: string | null } | null;
  Attachments?: RegobsAttachment[] | null;
  IceCoverObs?: {
    IceCoverTID?: number | null;
    IceCoverName?: string | null;
    Comment?: string | null;
  } | null;
  IceThickness?: { IceThicknessSum?: number | null; Comment?: string | null } | null;
  DangerObs?: { DangerSignName?: string | null; Comment?: string | null }[] | null;
  GeneralObservation?: {
    ObsHeader?: string | null;
    ObsComment?: string | null;
    Comment?: string | null;
  } | null;
  Incident?: {
    IncidentHeader?: string | null;
    IncidentIngress?: string | null;
    IncidentText?: string | null;
  } | null;
  Summaries?:
    | {
        RegistrationName?: string | null;
        Summaries?: { Header?: string | null; Value?: unknown }[] | null;
      }[]
    | null;
}

interface Cached {
  at: number;
  data: IceObservationsResponse;
}

/** Public catalog row; route registration below owns the corresponding data. */
export function iceObservationLayerMeta(): LayerMeta {
  return {
    id: ICE_OBSERVATIONS_ID,
    rev: 2,
    title: 'Ice observations',
    description:
      'Latest 90 days from Regobs: open water, hazards, ice conditions and general observations.',
    group: 'Water & depth',
    attribution: '© NVE Regobs contributors',
    metadataUrl: 'https://varsom.no/is/iskart/',
    minzoom: 7,
    maxzoom: 18,
    defaultOpacity: 1,
    identify: false,
    coverageNote:
      'Marker shape is report type; colour is age (green 0–2 days, teal 3–7, blue 8–28, ' +
      'red 29–90). No marker means no recent report, never safe ice.',
    profiles: ['fishing', 'hunting', 'ski'],
    vector: true,
  };
}

const text = (value: unknown): string | null =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

const ageFor = (
  observedAt: string,
  now: number,
): { age: IceObservationAge; markerColor: string } => {
  const days = Math.max(0, (now - Date.parse(observedAt)) / (24 * 60 * 60_000));
  if (days <= 2) return { age: 'fresh', markerColor: '#16a34a' };
  if (days <= 7) return { age: 'recent', markerColor: '#0f9f9a' };
  if (days <= 28) return { age: 'older', markerColor: '#2563eb' };
  return { age: 'stale', markerColor: '#dc2626' };
};

const kindFor = (
  registration: RegobsRegistration,
): { kind: IceObservationKind; label: string; symbol: string } => {
  if ((registration.DangerObs?.length ?? 0) > 0 || registration.Incident) {
    return { kind: 'danger', label: 'Ice hazard', symbol: '!' };
  }
  const cover = registration.IceCoverObs?.IceCoverTID;
  if (typeof cover === 'number' && OPEN_WATER_CODES.has(cover)) {
    return { kind: 'open-water', label: 'Open water', symbol: '≈' };
  }
  if (registration.IceCoverObs || registration.IceThickness) {
    return { kind: 'ice', label: 'Ice conditions', symbol: '◆' };
  }
  return { kind: 'observation', label: 'Ice observation', symbol: 'i' };
};

const summaryFor = (registration: RegobsRegistration): string | undefined => {
  const parts: string[] = [];
  const add = (value: unknown) => {
    const item = text(value);
    if (item && !parts.includes(item)) parts.push(item);
  };
  add(registration.IceCoverObs?.IceCoverName);
  const thickness = registration.IceThickness?.IceThicknessSum;
  if (typeof thickness === 'number' && Number.isFinite(thickness)) {
    add(`${Math.round(thickness * 100)} cm total ice`);
  }
  for (const danger of registration.DangerObs ?? []) {
    add(danger.DangerSignName);
    add(danger.Comment);
  }
  add(registration.Incident?.IncidentHeader);
  add(registration.Incident?.IncidentIngress);
  add(registration.GeneralObservation?.ObsHeader);
  add(registration.GeneralObservation?.ObsComment);
  add(registration.IceCoverObs?.Comment);
  add(registration.IceThickness?.Comment);
  if (parts.length === 0) {
    for (const group of registration.Summaries ?? []) {
      add(group.RegistrationName);
      for (const item of group.Summaries ?? []) {
        add(item.Header);
        if (typeof item.Value === 'string' || typeof item.Value === 'number')
          add(String(item.Value));
      }
    }
  }
  const joined = parts.slice(0, 3).join(' · ');
  return joined ? joined.slice(0, 240) : undefined;
};

/** Clients load pictures straight from Regobs, so nothing else may be named as one. */
const PICTURE_PREFIX = 'https://api.regobs.no/';

const picturesFor = (registration: RegobsRegistration): IceObservationPicture[] =>
  (registration.Attachments ?? []).flatMap((attachment) => {
    const thumbUrl = text(attachment.UrlFormats?.Medium);
    const url = text(attachment.UrlFormats?.Original);
    if (!thumbUrl?.startsWith(PICTURE_PREFIX) || !url?.startsWith(PICTURE_PREFIX)) return [];
    if (!attachment.AttachmentMimeType?.startsWith('image/')) return [];
    const caption = text(attachment.Comment);
    // Few observers fill in the photographer; the copyright holder is always there.
    const credit =
      text(attachment.Photographer) ??
      text(attachment.Copyright) ??
      text(registration.Observer?.NickName);
    return [{ thumbUrl, url, ...(caption ? { caption } : {}), ...(credit ? { credit } : {}) }];
  });

/** Convert one full Regobs search record into the small public marker shape. */
export function iceObservationFeature(
  registration: RegobsRegistration,
  now: number,
): IceObservationFeature | null {
  const regId = registration.RegId;
  const observedAt = registration.DtObsTime;
  const location = registration.ObsLocation;
  const lat = location?.Latitude;
  const lng = location?.Longitude;
  if (
    !Number.isInteger(regId) ||
    !text(observedAt) ||
    typeof lat !== 'number' ||
    typeof lng !== 'number' ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng) ||
    Math.abs(lat) > 90 ||
    Math.abs(lng) > 180 ||
    !Number.isFinite(Date.parse(observedAt!))
  ) {
    return null;
  }
  const type = kindFor(registration);
  const age = ageFor(observedAt!, now);
  const pictures = picturesFor(registration);
  return {
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [lng, lat] },
    properties: {
      regId: regId!,
      ...type,
      observedAt: observedAt!,
      ageText: iceObservationAgeText(Date.parse(observedAt!), now),
      observedEpochS: Math.floor(Date.parse(observedAt!) / 1000),
      observer: text(registration.Observer?.NickName) ?? undefined,
      summary: summaryFor(registration),
      ...age,
      sourceUrl: `https://www.regobs.no/registration/${regId}`,
      ...(pictures.length > 0 ? { pictures: JSON.stringify(pictures) } : {}),
    },
  };
}

function parseBbox(raw: string | undefined): [number, number, number, number] | null {
  const values = raw?.split(',').map(Number);
  if (!values || values.length !== 4 || values.some((v) => !Number.isFinite(v))) return null;
  const [w, s, e, n] = values as [number, number, number, number];
  if (w < -180 || e > 180 || s < -85 || n > 85 || w >= e || s >= n) return null;
  // The layer appears from z7. This cap rejects accidental whole-country pulls
  // from custom clients without clipping ordinary phone/desktop viewports.
  if (e - w > 45 || n - s > 25) return null;
  return [w, s, e, n];
}

/** What the rest of the backend may ask the ice-observation source. */
export interface IceObservationsService {
  /**
   * Card rows naming the newest report on a tapped weakened-ice area (its
   * extent when the identify answer gave one, else a small box at the tap).
   * Rejects when Regobs is down and nothing is cached: "unknown" must never be
   * worded as "no report".
   */
  reportRowsNear(at: LatLng, bounds?: ReportBounds): Promise<Record<string, string>>;
}

export interface ReportBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** Without an extent: about 1.5 km either way, a small lake or a bay of a large one. */
const NEAR_LAT_DEG = 0.0135;
/** With one: a big regulated lake is searched, but never beyond ~15 km of the tap. */
const MAX_LAT_DEG = 0.135;

/** Where to look for reports about a tapped area, clipped around the tap. */
export function reportSearchBox(
  at: LatLng,
  bounds?: ReportBounds,
): [number, number, number, number] {
  const lngScale = 1 / Math.max(0.2, Math.cos((at.lat * Math.PI) / 180));
  if (!bounds) {
    const dLng = NEAR_LAT_DEG * lngScale;
    return [at.lng - dLng, at.lat - NEAR_LAT_DEG, at.lng + dLng, at.lat + NEAR_LAT_DEG];
  }
  const dLng = MAX_LAT_DEG * lngScale;
  return [
    Math.max(bounds.west, at.lng - dLng),
    Math.max(bounds.south, at.lat - MAX_LAT_DEG),
    Math.min(bounds.east, at.lng + dLng),
    Math.min(bounds.north, at.lat + MAX_LAT_DEG),
  ];
}

export function registerIceObservationsApi(
  app: FastifyInstance,
  opts: IceObservationsApiOptions = {},
): IceObservationsService {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const now = opts.now ?? Date.now;
  const status = opts.status;
  const cache = new LruMap<string, Cached>(100);
  const flights = new SingleFlight<string, RegobsRegistration[]>();
  status?.register(PROBE, 'NVE Regobs (ice observations)', 'Hunting & fishing');
  // NVE publishes no Regobs rate limit (DATA-SOURCES.md → *Regobs*). A cell
  // is up to four pages; two at a time, 200 ms apart, and a rest after any
  // failure during which a cell with a copy is served stale and one without
  // gets 503 + Retry-After.
  const gate = new UpstreamGate({
    maxConcurrent: 2,
    minGapMs: 200,
    baseBackoffMs: 30_000,
    maxBackoffMs: 15 * 60_000,
    ...opts.upstream,
  });
  const report = upstreamReporter(status, PROBE, gate);

  const search = async (bbox: [number, number, number, number]): Promise<RegobsRegistration[]> => {
    const [w, s, e, n] = bbox;
    const records: RegobsRegistration[] = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const body = {
        LangKey: 2,
        SelectedGeoHazards: [70],
        FromDtObsTime: new Date(now() - LOOKBACK_MS).toISOString(),
        ToDtObsTime: new Date(now()).toISOString(),
        NumberOfRecords: PAGE_SIZE,
        Offset: page * PAGE_SIZE,
        OrderBy: 'DtObsTime',
        AscendingOrder: false,
        Extent: {
          TopLeft: { Latitude: n, Longitude: w },
          BottomRight: { Latitude: s, Longitude: e },
        },
      };
      const pageRecords = await gate.run(async () => {
        const res = await fetchImpl(SEARCH_URL, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15_000),
        });
        return (await assertOk(res, 'Regobs').json()) as unknown;
      });
      if (!Array.isArray(pageRecords)) throw new Error('Regobs returned an invalid search body');
      records.push(...(pageRecords as RegobsRegistration[]));
      if (pageRecords.length < PAGE_SIZE) break;
    }
    return records;
  };

  /**
   * One snapped cell's reports, newest first. Shared by the marker layer and the
   * weakened-ice card so a tap on a lake reuses the cell its markers loaded.
   * A failed search with a cached copy answers with the copy (`stale`).
   */
  const cellFeatures = async (
    queryBbox: [number, number, number, number],
  ): Promise<{ data: IceObservationsResponse; stale: boolean }> => {
    const key = queryBbox.join(',');
    const cached = cache.get(key);
    if (cached && now() - cached.at < CACHE_TTL_MS) return { data: cached.data, stale: false };
    const resting = gate.retryAfterS();
    if (resting) {
      if (cached) return { data: cached.data, stale: true };
      throw new UpstreamBusyError(resting);
    }
    try {
      const registrations = await flights.run(key, () => search(queryBbox));
      const seen = new Set<number>();
      const features = registrations
        .map((registration) => iceObservationFeature(registration, now()))
        .filter((feature): feature is IceObservationFeature => feature !== null)
        .filter((feature) => {
          if (seen.has(feature.properties.regId)) return false;
          seen.add(feature.properties.regId);
          return true;
        })
        .sort((a, b) => Date.parse(b.properties.observedAt) - Date.parse(a.properties.observedAt));
      const data: IceObservationsResponse = { type: 'FeatureCollection', features };
      cache.set(key, { at: now(), data });
      report(true);
      return { data, stale: false };
    } catch (err) {
      report(false, err);
      if (cached) return { data: cached.data, stale: true };
      throw err;
    }
  };

  app.get<{ Querystring: { bbox?: string } }>(
    `/api/overlay/${ICE_OBSERVATIONS_ID}/features`,
    async (request, reply) => {
      const bbox = parseBbox(request.query.bbox);
      if (!bbox) return reply.code(400).send({ error: 'valid viewport bbox required' });
      // Snap outwards to a shared quarter-degree cell: nearby pans and clients
      // share one response, and an edge observation can never be omitted by a
      // rounded cache key because the upstream query covers the whole cell.
      try {
        const { data, stale } = await cellFeatures(snapLabelBbox(bbox));
        if (stale) {
          return reply
            .header('warning', '110 - "stale Regobs response"')
            .header('cache-control', 'public, max-age=60')
            .send(data);
        }
        return reply
          .header('cache-control', 'public, max-age=300, stale-if-error=86400')
          .send(data);
      } catch (err) {
        if (err instanceof UpstreamBusyError) {
          return sendBusy(reply, err, 'ice observations are backing off');
        }
        request.log.warn({ err, bbox }, 'Regobs ice-observation search failed');
        return reply.code(502).send({ error: 'ice observations are unavailable right now' });
      }
    },
  );

  return {
    async reportRowsNear(at, bounds) {
      const box = reportSearchBox(at, bounds);
      const { data } = await cellFeatures(snapLabelBbox(box));
      const [w, s, e, n] = box;
      const newest = data.features.find(
        ({
          geometry: {
            coordinates: [lng, lat],
          },
        }) => {
          return lng >= w && lng <= e && lat >= s && lat <= n;
        },
      );
      return latestIceReportRows(newest ? { ...newest.properties } : null);
    },
  };
}
