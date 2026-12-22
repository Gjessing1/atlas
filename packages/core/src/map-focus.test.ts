import { describe, expect, it } from 'vitest';
import {
  centerWithPointAt,
  offsetOfPoint,
  openMapOffset,
  pinNeedsRoom,
  pinWasMoved,
} from './map-focus.js';

const phone = { width: 411, height: 914 };
const none = { top: 0, right: 0, bottom: 0, left: 0 };

describe('the open part of the map', () => {
  it('puts the pin above a sheet, by the height the sheet actually has', () => {
    const low = openMapOffset(phone, { ...none, top: 24, bottom: 300 })!;
    const high = openMapOffset(phone, { ...none, top: 24, bottom: 500 })!;
    expect(low.x).toBe(0);
    expect(low.y - high.y).toBe(100);
    // Teardrop (40 px, tip at the coordinate) centred between 24 and 614.
    expect(low.y + phone.height / 2 - 20).toBe((24 + 614) / 2);
  });

  it('puts the pin beside a card docked to the left in landscape', () => {
    const at = openMapOffset({ width: 914, height: 411 }, { ...none, left: 400 })!;
    expect(at.x).toBe(200);
    expect(at.y).toBe(20);
  });

  it('has nowhere to put a pin when a full sheet leaves only a strip', () => {
    const full = { ...none, top: 24, bottom: 860 };
    expect(openMapOffset(phone, full)).toBeNull();
    expect(pinNeedsRoom({ x: 0, y: 0 }, phone, full)).toBe(false);
  });
});

describe('pinNeedsRoom', () => {
  const insets = { ...none, top: 24, bottom: 400 };

  it('leaves a centred pin alone, in a tall opening and in a short one', () => {
    for (const bottom of [0, 300, 500, 700, 820]) {
      const covered = { ...none, top: 24, bottom };
      expect(pinNeedsRoom(openMapOffset(phone, covered)!, phone, covered)).toBe(false);
    }
  });

  it('asks for a move when covered, crowded or off screen', () => {
    expect(pinNeedsRoom({ x: 0, y: 100 }, phone, insets)).toBe(true);
    expect(pinNeedsRoom({ x: 0, y: 50 }, phone, insets)).toBe(true);
    expect(pinNeedsRoom({ x: 0, y: -400 }, phone, insets)).toBe(true);
    expect(pinNeedsRoom({ x: 300, y: -200 }, phone, insets)).toBe(true);
  });

  it('keeps a small growth of the sheet from moving the map', () => {
    const at = openMapOffset(phone, insets)!;
    expect(pinNeedsRoom(at, phone, { ...insets, bottom: 418 })).toBe(false);
  });
});

describe('camera projection', () => {
  const oslo = { lat: 59.91, lng: 10.75 };

  it('draws the point at the asked offset at any bearing and pitch', () => {
    for (const bearing of [0, 90, 213]) {
      for (const pitch of [0, 30, 55]) {
        for (const offset of [
          { x: 0, y: -180 },
          { x: 120, y: 60 },
        ]) {
          const view = { zoom: 14.3, bearing, pitch };
          const center = centerWithPointAt(oslo, offset, view, phone);
          const back = offsetOfPoint(oslo, { ...view, center }, phone)!;
          expect(back.x).toBeCloseTo(offset.x, 3);
          expect(back.y).toBeCloseTo(offset.y, 3);
        }
      }
    }
  });

  it('moves the centre south to lift a pin on a north-up map', () => {
    const view = { zoom: 14, bearing: 0, pitch: 0 };
    const center = centerWithPointAt(oslo, { x: 0, y: -200 }, view, phone);
    expect(center.lng).toBeCloseTo(oslo.lng, 9);
    expect(center.lat).toBeLessThan(oslo.lat);
    expect(centerWithPointAt(oslo, { x: 0, y: 0 }, view, phone).lat).toBeCloseTo(oslo.lat, 9);
  });

  it('tells a map that was moved from one that was not', () => {
    expect(pinWasMoved({ x: 0, y: -100 }, { x: 2, y: -98 })).toBe(false);
    expect(pinWasMoved({ x: 0, y: -100 }, { x: 60, y: -100 })).toBe(true);
    expect(pinWasMoved({ x: 0, y: -100 }, null)).toBe(true);
  });
});
