import {
  exploreCategory,
  isExploreCategory,
  photonFeatureToSearchResult,
  rankExploreResults,
  type PhotonFeature,
  type SearchResult,
} from '@atlas/core';
import type { FastifyInstance } from 'fastify';
import type { StatusRegistry } from './status.js';
import {
  failureReason,
  LruMap,
  sendBusy,
  SingleFlight,
  UpstreamBusyError,
  type FetchLike,
} from './upstream.js';

/** Photon's index changes when it is re-imported, not by the minute. */
const EXPLORE_TTL_MS = 10 * 60_000;

/**
 * Category-filtered Photon browsing around the current map view.
 *
 * A category is one Photon query per OSM tag (eight for some), asked again on
 * every settled pan. Answers are kept for ten minutes per category, ~100 m
 * cell and radius, and identical requests in flight share one fan-out; the
 * ranking still runs from the caller's own point, so the cell only decides
 * which candidates are fetched. A partial answer (a tag that failed) is served
 * but not kept.
 */
export function registerExploreApi(
  app: FastifyInstance,
  photonUrl: string,
  status: StatusRegistry,
  photonFetch: FetchLike = fetch,
): void {
  const cache = new LruMap<string, { at: number; results: SearchResult[] }>(500);
  const flights = new SingleFlight<string, SearchResult[]>();

  app.get<{
    Querystring: { category?: string; lat?: string; lon?: string; radius?: string };
  }>('/api/explore', async (request, reply) => {
    const { category: rawCategory } = request.query;
    const lat = Number(request.query.lat);
    const lon = Number(request.query.lon);
    const radiusM = Math.min(50_000, Math.max(200, Number(request.query.radius) || 5_000));
    if (
      !isExploreCategory(rawCategory) ||
      !Number.isFinite(lat) ||
      !Number.isFinite(lon) ||
      Math.abs(lat) > 90 ||
      Math.abs(lon) > 180
    ) {
      return reply.code(400).send({ error: 'valid category, lat and lon are required' });
    }

    const cellLat = Math.round(lat * 1000) / 1000;
    const cellLon = Math.round(lon * 1000) / 1000;
    const key = `${rawCategory}|${cellLat}|${cellLon}|${Math.round(radiusM)}`;
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < EXPLORE_TTL_MS) {
      return { results: rankExploreResults(hit.results, { lat, lng: lon }, radiusM) };
    }

    let fetched: SearchResult[];
    try {
      fetched = await flights.run(key, async () => {
        const results: SearchResult[] = [];
        let answered = 0;
        let busy: UpstreamBusyError | null = null;
        let failure: unknown = null;
        const tags = exploreCategory(rawCategory).osmTags;
        await Promise.all(
          tags.map(async (tag) => {
            const [osmKey, value] = tag.split('/');
            const url = new URL('/reverse', photonUrl);
            url.searchParams.set('lat', String(cellLat));
            url.searchParams.set('lon', String(cellLon));
            url.searchParams.set('radius', String(radiusM / 1_000));
            url.searchParams.set('limit', '12');
            url.searchParams.set('osm_tag', `${osmKey}:${value}`);
            try {
              const response = await photonFetch(url, { signal: AbortSignal.timeout(5_000) });
              answered++;
              // One tag can be missing from an import style while the
              // category's other tags still provide a useful browse list.
              if (!response.ok) return;
              const geojson = (await response.json()) as { features?: PhotonFeature[] };
              results.push(
                ...(geojson.features ?? [])
                  .map(photonFeatureToSearchResult)
                  .filter((result): result is SearchResult => result !== null),
              );
            } catch (err) {
              if (err instanceof UpstreamBusyError) busy = err;
              else failure = err;
            }
          }),
        );
        if (answered === 0) throw failure ?? busy ?? new Error('explore unavailable');
        // Kept only when every tag was answered: a list missing a tag that
        // timed out would otherwise stand for ten minutes.
        if (answered === tags.length) cache.set(key, { at: Date.now(), results });
        return results;
      });
    } catch (err) {
      if (err instanceof UpstreamBusyError) return sendBusy(reply, err, 'explore is backing off');
      status.record('photon', false, `explore: ${failureReason(err)}`);
      return reply.code(502).send({ error: 'explore unavailable' });
    }
    status.record('photon', true);
    return { results: rankExploreResults(fetched, { lat, lng: lon }, radiusM) };
  });
}
