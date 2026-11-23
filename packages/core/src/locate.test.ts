import { describe, expect, it } from 'vitest';
import { centredOn, LOCATE_CLOSE_ZOOM, locateTapZoom, metresPerPixel } from './locate.js';

describe('the my-position button', () => {
  it('reveals without zooming, then brings you close, never zooming out', () => {
    expect(locateTapZoom({ showing: false, centred: false, zoom: 9 })).toBe(9);
    // Dot showing but the map panned away: re-centre, keep the zoom.
    expect(locateTapZoom({ showing: true, centred: false, zoom: 9 })).toBe(9);
    expect(locateTapZoom({ showing: true, centred: true, zoom: 9 })).toBe(LOCATE_CLOSE_ZOOM);
    expect(locateTapZoom({ showing: true, centred: true, zoom: 18 })).toBe(18);
  });

  it('counts a position within a thumb of the centre as centred, at any zoom', () => {
    const at = { lat: 59.91, lng: 10.75 };
    expect(metresPerPixel(16, 60)).toBeCloseTo(0.6, 1);
    // 20 m off is centred at z16 (≈ 33 px) but not at z18 (≈ 133 px).
    const off = { lat: 59.91 + 20 / 111_320, lng: 10.75 };
    expect(centredOn({ center: off, zoom: 16 }, at)).toBe(true);
    expect(centredOn({ center: off, zoom: 18 }, at)).toBe(false);
    expect(centredOn({ center: { lat: 60.5, lng: 10.75 }, zoom: 9 }, at)).toBe(false);
  });
});
