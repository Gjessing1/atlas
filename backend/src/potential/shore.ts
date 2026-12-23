import type { FastifyInstance } from 'fastify';
import { createTideReader } from '../tides.js';

/** Where bundles older than the shore surface, which send no position, are asking about. */
const PILOT = { lat: 59.35048, lng: 10.4743 };

/** Predicted high and low water at a coastal position, from the day before to three days on. */
export function registerShoreConditions(
  app: FastifyInstance,
  opts: { fetchImpl: typeof fetch; now: () => number; userAgent: string },
) {
  const tidesAt = createTideReader({
    ...opts,
    onError: (err) => app.log.warn({ err }, 'tide prediction unavailable'),
  });

  app.get<{ Querystring: { lat?: string; lng?: string } }>(
    '/api/potential/shore/conditions',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (request, reply) => {
      const pilot = request.query.lat === undefined && request.query.lng === undefined;
      const lat = pilot ? PILOT.lat : Number(request.query.lat || NaN);
      const lng = pilot ? PILOT.lng : Number(request.query.lng || NaN);
      if (!(Math.abs(lat) <= 85) || !(Math.abs(lng) <= 180)) {
        return reply.code(400).send({ error: 'invalid point' });
      }
      reply.header('cache-control', 'no-store');
      const tides = await tidesAt(lat, lng).catch(() => null);
      return pilot ? { tides, walks: {} } : { tides };
    },
  );
}
