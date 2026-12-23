import { LUCIDE_ICONS, PLACE_ICONS } from '@atlas/core';
import { unzlibSync } from 'fflate';
import { describe, expect, it } from 'vitest';

import {
  base64Encode,
  encodePng,
  hasPinGlyph,
  PIN_IMAGE_SCALE,
  PIN_TIP_PAD,
  pinImageId,
  pinImageUri,
  renderPinPixels,
} from './pinImages';

const alphaAt = (img: ReturnType<typeof renderPinPixels>, x: number, y: number) =>
  img.data[(y * img.width + x) * 4 + 3]!;
const rgbAt = (img: ReturnType<typeof renderPinPixels>, x: number, y: number) =>
  Array.from(img.data.slice((y * img.width + x) * 4, (y * img.width + x) * 4 + 3));

describe('pin glyphs', () => {
  it('has a baked glyph for every icon a place can have', () => {
    // Fails after LUCIDE_ICONS grows on its own: run scripts/build-lucide-icons.mjs, which
    // writes both files. The emoji come from apps/android/scripts/build-pin-glyphs.py.
    expect(LUCIDE_ICONS.filter(({ id }) => !hasPinGlyph(id))).toEqual([]);
    expect(PLACE_ICONS.filter((icon) => !hasPinGlyph(icon))).toEqual([]);
    expect(hasPinGlyph('🏁')).toBe(true);
  });

  it('matches a stored icon that lacks the emoji-presentation selector', () => {
    expect(pinImageId({ color: '#e11d48', icon: '🍽' })).toBe(
      pinImageId({ color: '#e11d48', icon: '🍽️' }),
    );
  });
});

describe('pinImageId', () => {
  it('shares one image between equal looks and separates different ones', () => {
    expect(pinImageId({ color: '#E11D48', icon: '⭐' })).toBe(
      pinImageId({ color: '#e11d48', icon: '⭐', selected: false }),
    );
    expect(pinImageId({ color: '#fff', icon: null })).toBe(pinImageId({ color: '#ffffff' }));
    expect(pinImageId({ color: '#e11d48', icon: '⭐', selected: true })).not.toBe(
      pinImageId({ color: '#e11d48', icon: '⭐' }),
    );
    // An unknown icon draws the dot; an unparseable colour the default red.
    expect(pinImageId({ color: 'red', icon: '🦄' })).toBe(pinImageId({ color: '#e11d48' }));
  });
});

describe('renderPinPixels', () => {
  it('puts the tail tip PIN_TIP_PAD above the bottom edge, where the layer anchors', () => {
    const img = renderPinPixels({ color: '#2563eb', icon: '⭐' });
    const mid = Math.floor(img.width / 2);
    const tipY = img.height - PIN_TIP_PAD * PIN_IMAGE_SCALE;
    expect(alphaAt(img, mid, tipY - 1)).toBeGreaterThan(100); // the anti-aliased point
    expect(alphaAt(img, mid, tipY - 3 * PIN_IMAGE_SCALE)).toBe(255);
    // Below the tip only the soft shadow remains, fading out before the edge.
    expect(alphaAt(img, mid, tipY + 2)).toBeLessThan(100);
    expect(alphaAt(img, mid, img.height - 1)).toBeLessThan(alphaAt(img, mid, tipY + 2));
    // The corners stay clear (only a faint shadow may reach them).
    expect(alphaAt(img, 0, img.height - 1)).toBeLessThan(10);
    expect(alphaAt(img, img.width - 1, 0)).toBeLessThan(10);
  });

  it('fills the body with the place colour inside a white border', () => {
    const img = renderPinPixels({ color: '#16a34a' });
    const mid = Math.floor(img.width / 2);
    const centreY = img.height - Math.round((14 * Math.SQRT2 + PIN_TIP_PAD) * PIN_IMAGE_SCALE);
    // Between the 4 px dot and the border: pure fill colour.
    expect(rgbAt(img, mid + 8 * PIN_IMAGE_SCALE, centreY)).toEqual([0x16, 0xa3, 0x4a]);
    // The dot.
    expect(rgbAt(img, mid, centreY)).toEqual([255, 255, 255]);
    // The border, 1 px inside the edge.
    expect(rgbAt(img, mid + 13 * PIN_IMAGE_SCALE, centreY)).toEqual([255, 255, 255]);
  });

  it('draws the emoji over the body', () => {
    const plain = renderPinPixels({ color: '#7c3aed' });
    const star = renderPinPixels({ color: '#7c3aed', icon: '⭐' });
    expect(Buffer.from(star.data).equals(Buffer.from(plain.data))).toBe(false);
  });

  it('draws a Lucide icon as white line art, small enough for the body', () => {
    const plain = renderPinPixels({ color: '#2563eb' });
    const target = renderPinPixels({ color: '#2563eb', icon: 'target' });
    const mid = Math.floor(target.width / 2);
    const centreY = target.height - Math.round((14 * Math.SQRT2 + PIN_TIP_PAD) * PIN_IMAGE_SCALE);
    // The innermost ring, and the pin's own colour outside it.
    expect(rgbAt(target, mid + 1.5 * PIN_IMAGE_SCALE - 0.5, centreY)).toEqual([255, 255, 255]);
    expect(rgbAt(target, mid + 3 * PIN_IMAGE_SCALE, centreY)).toEqual([0x25, 0x63, 0xeb]);
    // Nothing reaches the border or outside it: the silhouette is the plain pin's.
    const alphas = (img: typeof plain) => img.data.filter((_, i) => i % 4 === 3);
    expect(Buffer.from(alphas(target)).equals(Buffer.from(alphas(plain)))).toBe(true);
    // An icon from a newer version draws as a pin, not as nothing.
    expect(pinImageId({ color: '#2563eb', icon: 'some-later-icon' })).toBe(
      pinImageId({ color: '#2563eb', icon: 'map-pin' }),
    );
  });

  it('makes the selected pin larger, with the halo behind it', () => {
    const plain = renderPinPixels({ color: '#e11d48', icon: '📍' });
    const selected = renderPinPixels({ color: '#e11d48', icon: '📍', selected: true });
    expect(selected.width).toBeGreaterThan(plain.width);
    expect(selected.height).toBeGreaterThan(plain.height);
    // A halo pixel: translucent blue, beside the body.
    const y =
      selected.height - Math.round((14 * Math.SQRT2 * 1.18 + PIN_TIP_PAD) * PIN_IMAGE_SCALE);
    expect(alphaAt(selected, 2, y)).toBeGreaterThan(40);
    expect(alphaAt(selected, 2, y)).toBeLessThan(120);
    // The halo's bottom is round, not cut by the image edge.
    const mid = Math.floor(selected.width / 2);
    expect(alphaAt(selected, mid, selected.height - 1)).toBeLessThan(20);
  });
});

describe('PNG output', () => {
  it('encodes a valid PNG whose pixels round-trip', () => {
    const img = renderPinPixels({ color: '#f97316', icon: '🎣' });
    const png = encodePng(img.width, img.height, img.data);
    expect(Array.from(png.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const view = new DataView(png.buffer);
    expect(view.getUint32(16)).toBe(img.width);
    expect(view.getUint32(20)).toBe(img.height);
    const idatLength = view.getUint32(33);
    const raw = unzlibSync(png.subarray(41, 41 + idatLength));
    const stride = img.width * 4 + 1;
    expect(raw.length).toBe(stride * img.height);
    expect(
      Buffer.from(raw.subarray(1, stride)).equals(Buffer.from(img.data.subarray(0, stride - 1))),
    ).toBe(true);
  });

  it('base64 matches Node and the data URI is cached per look', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253]);
    for (let n = 0; n <= bytes.length; n++) {
      expect(base64Encode(bytes.subarray(0, n))).toBe(
        Buffer.from(bytes.subarray(0, n)).toString('base64'),
      );
    }
    const uri = pinImageUri({ color: '#0d9488', icon: '🌲' });
    expect(uri.startsWith('data:image/png;base64,iVBORw0KGgo')).toBe(true);
    expect(pinImageUri({ color: '#0d9488', icon: '🌲' })).toBe(uri);
  });
});
