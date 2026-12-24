import { describe, expect, it } from 'vitest';

import { BoatPlanFraming } from './planFraming.js';

const at = (id: number, lng = 10) => ({ id, pos: { lat: 59, lng } });
/** The chart on screen reaches from 10 to 11 degrees east. */
const inView = ({ lng }: { lng: number }) => lng >= 10 && lng <= 11;

describe('BoatPlanFraming', () => {
  it('leaves the chart alone while points are put down on it', () => {
    const framing = new BoatPlanFraming();
    expect(framing.shouldFrame([at(1)], inView)).toBe(false);
    expect(framing.shouldFrame([at(1), at(2)], inView)).toBe(false);
    expect(framing.shouldFrame([at(1), at(3), at(2)], inView)).toBe(false);
  });

  it('frames a plan opened whole, once', () => {
    const framing = new BoatPlanFraming();
    expect(framing.shouldFrame([at(1), at(2)], inView)).toBe(true);
    expect(framing.shouldFrame([at(1), at(2)], inView)).toBe(false);
  });

  it('frames a point added from outside the view, but not one dragged there', () => {
    const framing = new BoatPlanFraming();
    framing.shouldFrame([at(1)], inView);
    expect(framing.shouldFrame([at(1), at(2, 12)], inView)).toBe(true);
    expect(framing.shouldFrame([at(1, 13), at(2, 12)], inView)).toBe(false);
  });

  it('frames the next plan after the last one was cleared', () => {
    const framing = new BoatPlanFraming();
    framing.shouldFrame([at(1), at(2)], inView);
    expect(framing.shouldFrame([], inView)).toBe(false);
    expect(framing.shouldFrame([at(5), at(6)], inView)).toBe(true);
  });
});
