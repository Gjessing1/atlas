import { describe, expect, it } from 'vitest';
import { nextShoreTides, shoreConditionsUrl } from './shore.js';

describe('shore tides', () => {
  it('shows the next event of each kind in time order', () => {
    const events = [
      { kind: 'high', at: 10, heightCm: 70 },
      { kind: 'low', at: 20, heightCm: 45 },
      { kind: 'high', at: 30, heightCm: 80 },
      { kind: 'low', at: 40, heightCm: 50 },
    ] as const;
    expect(nextShoreTides({ station: 'Viker', events }, 11)).toEqual([events[1], events[2]]);
  });

  it('asks about one position', () => {
    expect(shoreConditionsUrl('http://x', { lat: 68.1, lng: 14.2 })).toBe(
      'http://x/api/potential/shore/conditions?lat=68.1&lng=14.2',
    );
  });
});
