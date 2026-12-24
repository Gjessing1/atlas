import { tr } from '../i18n/index.js';
import type { OverlayIdentifyGroup } from '../layers.js';
import type { LngLat } from './geometry.js';
import { seaDate } from './marks.js';

/** Kystverket's reference routes for ships (NLOD). An optional layer, never a route to follow. */
export const REFERENCE_ROUTES_ID = 'reference-routes';

export interface ReferenceRouteFeature {
  type: 'Feature';
  geometry: { type: 'LineString'; coordinates: LngLat[] };
  properties: { id: string; name: string; validTo?: string };
}

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw => (v && typeof v === 'object' ? (v as Raw) : {});

/**
 * One route of `/v1/rtz/routes`; `names` maps its number to the readable name
 * in `/v1/rtz/routes/list`. Null when it has expired or has no line.
 */
export function referenceRoute(
  raw: unknown,
  names: ReadonlyMap<string, string>,
  now: number,
): ReferenceRouteFeature | null {
  const info = obj(obj(raw)['routeInfo']);
  const waypoints = obj(obj(raw)['waypoints'])['waypoint'];
  const id = String(info['vesselVoyage'] ?? '');
  const until = Date.parse(`${String(info['validityPeriodStop'] ?? '')}Z`);
  if (!id || !Array.isArray(waypoints) || (Number.isFinite(until) && until < now)) return null;
  const coordinates = waypoints.flatMap((w): LngLat[] => {
    const p = obj(obj(w)['position']);
    const lat = p['lat'];
    const lng = p['lon'];
    return typeof lat === 'number' && typeof lng === 'number'
      ? [[Math.round(lng * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5]]
      : [];
  });
  if (coordinates.length < 2) return null;
  const fallback = String(info['routeName'] ?? id)
    .replace(/^NCA_|_\d{8}$/g, '')
    .replaceAll('_', ' ');
  return {
    type: 'Feature',
    geometry: { type: 'LineString', coordinates },
    properties: {
      id,
      name: names.get(id) ?? fallback,
      ...(Number.isFinite(until) ? { validTo: new Date(until).toISOString().slice(0, 10) } : {}),
    },
  };
}

/** Tapped routes: several share a fairway, so they answer as one card that names them. */
export function referenceRoutesIdentify(
  hits: readonly (Raw | null | undefined)[],
): OverlayIdentifyGroup | null {
  const byId = new Map(hits.flatMap((p) => (p?.['id'] ? [[String(p['id']), p] as const] : [])));
  const routes = [...byId.values()];
  if (routes.length === 0) return null;
  const names = routes.map((p) => String(p['name'] ?? p['id']));
  const valid = routes.map((p) => Date.parse(String(p['validTo'] ?? ''))).filter(Number.isFinite);
  return {
    title: tr('Reference route for ships'),
    properties: {
      Route:
        names.slice(0, 3).join(' · ') +
        (names.length > 3 ? tr(' · {count} more', { count: names.length - 3 }) : ''),
      'Made for': tr('Ships of 70–150 m, up to 9 m draught'),
      Source: `Kystverket${valid.length > 0 ? tr(', valid to {seaDate}', { seaDate: seaDate(Math.min(...valid)) }) : ''}`,
    },
  };
}
