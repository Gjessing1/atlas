import type { TideEvent } from '@atlas/conditions';
import { fmtDayClock, type LatLng, tr } from '@atlas/core';

/** The national rules for sea fishing without a licence, with the closed areas. */
export const SHORE_RULES_URL = 'https://www.fiskeridir.no/fritidsfiske';
export const SHORE_TIDE_URL = 'https://www.kartverket.no/til-sjos/se-havniva';

export interface ShoreTides {
  /** The gauge the prediction is corrected from. */
  readonly station: string;
  readonly events: readonly TideEvent[];
}

/** GET /api/potential/shore/conditions?lat=&lng= */
export interface ShoreConditions {
  readonly tides: ShoreTides | null;
}

export function shoreConditionsUrl(origin: string, at: LatLng): string {
  return `${origin}/api/potential/shore/conditions?lat=${at.lat}&lng=${at.lng}`;
}

export function nextShoreTides(tides: ShoreTides, now: number): TideEvent[] {
  const upcoming = tides.events.filter((event) => event.at >= now);
  return (['high', 'low'] as const)
    .flatMap((kind) => {
      const event = upcoming.find((candidate) => candidate.kind === kind);
      return event ? [event] : [];
    })
    .sort((a, b) => a.at - b.at);
}

export function shoreTideLabel(event: TideEvent): string {
  return `${event.kind === 'high' ? tr('High||tide') : tr('Low||tide')} ${fmtDayClock(event.at)} · ${Math.round(event.heightCm)} cm`;
}
