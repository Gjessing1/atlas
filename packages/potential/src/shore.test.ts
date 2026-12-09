import { describe, expect, it } from 'vitest';
import { nextShoreTides, OSLOFJORD_SHORE_SPOTS, shoreDrop } from './shore.js';

describe('Oslofjord shoreline pilot', () => {
  it('ranks measured slopes and leaves insufficient coverage unranked', () => {
    expect(OSLOFJORD_SHORE_SPOTS.map(({ id, rank }) => [id, rank])).toEqual([
      ['tollstranda', 1],
      ['asgardstrand', 2],
      ['klokkertangen', null],
    ]);
    expect(
      shoreDrop([
        { depthM: 5, distanceM: 20 },
        { depthM: 15, distanceM: 65 },
      ]),
    ).toBeNull();
    expect(
      shoreDrop([
        { depthM: 5, distanceM: 20 },
        { depthM: 3, distanceM: 30 },
      ]),
    ).toBeNull();
  });

  it('shows the next event of each kind in time order', () => {
    const events = [
      { kind: 'high', at: 10, heightCm: 70 },
      { kind: 'low', at: 20, heightCm: 45 },
      { kind: 'high', at: 30, heightCm: 80 },
      { kind: 'low', at: 40, heightCm: 50 },
    ] as const;
    expect(nextShoreTides({ station: 'Viker', events }, 11)).toEqual([events[1], events[2]]);
  });
});
