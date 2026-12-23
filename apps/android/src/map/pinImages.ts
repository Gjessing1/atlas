import { DEFAULT_PLACE_COLOR, storedIcon } from '@atlas/core';
import { unzlibSync, zlibSync } from 'fflate';

import { PIN_GLYPH_PX, PIN_GLYPHS } from './pinGlyphs.generated';
import { PIN_LUCIDE, PIN_LUCIDE_PX } from './pinLucide.generated';

/**
 * Pin images for the Android place-pin symbol layer.
 *
 * Pins used to be `Marker` views, which MapLibre Native positions after it has
 * drawn the frame, so they slid against the map during a pan and settled when
 * it stopped. A symbol layer is drawn in the map's own render pass, but its
 * icon must be an image, and MapLibre cannot render colour emoji or tint one
 * part of an icon. So each distinct look — colour × icon × selected — is
 * composited here once, into the same teardrop the marker view drew, and handed
 * to MapLibre as a PNG data URI. One image per pin keeps overlapping pins in
 * the right order (an emoji layer above a body layer would paint a rear pin's
 * emoji over the front pin).
 *
 * Geometry mirrors the old `PlacePin` view: a 28 px teardrop (circle of radius
 * 14 with a square tail corner) behind a 2 px white border, the tail tip on the
 * coordinate, a 15 px emoji (or an 8 px white dot) in the middle, an elevation
 * shadow, and when selected the whole pin 1.18× over a pale blue disc.
 */

/** Device pixels per CSS pixel the images are drawn at (MapLibre rescales). */
export const PIN_IMAGE_SCALE = 3;

const R = 14; // teardrop radius, border included
const BORDER = 2;
const TIP = R * Math.SQRT2; // centre → tail tip
const DOT_R = 4;
const SELECTED_SCALE = 1.18;
const HALO_R = (Math.ceil(2 * R * Math.SQRT2) / 2) * SELECTED_SCALE; // the view's 40 px box, scaled
const HALO_RGBA: Rgba = [79 / 255, 145 / 255, 239 / 255, 0.25];
const SHADOW_DY = 1.5;
const SHADOW_SOFT = 3;
const SHADOW_ALPHA = 0.25;
const MARGIN = 2; // room for the shadow at the sides and top

/**
 * Empty CSS px below the tail tip, so the shadow under the tip and the
 * selected halo (which reaches slightly past the tip) aren't cut off by the
 * image edge. The layer shifts the image down by this much
 * (`icon-offset`), which keeps the tip on the coordinate.
 */
export const PIN_TIP_PAD = 3;

type Rgba = [number, number, number, number];

export interface PinLook {
  color: string;
  icon?: string | null;
  selected?: boolean;
}

/** The key a glyph is stored under (a Lucide id or an emoji), or null for the plain dot. */
function glyphKey(icon: string | null | undefined): string | null {
  if (!icon) return null;
  const stored = storedIcon(icon);
  if ('lucide' in stored) return PIN_LUCIDE[stored.lucide] ? stored.lucide : null;
  if (PIN_GLYPHS[icon]) return icon;
  // Stored icons may differ from the picker only by the emoji-presentation
  // selector (U+FE0F), which Noto's file names drop as well.
  const bare = icon.replace(/️/g, '');
  for (const key of Object.keys(PIN_GLYPHS)) {
    if (key.replace(/️/g, '') === bare) return key;
  }
  return null;
}

/** Whether this icon has a baked glyph (otherwise the pin shows a dot). */
export function hasPinGlyph(icon: string): boolean {
  return glyphKey(icon) !== null;
}

/** Stable style-image id for one look; equal looks share one image. */
export function pinImageId({ color, icon, selected }: PinLook): string {
  return `atlas-pin:${normalizeColor(color)}:${glyphKey(icon) ?? '-'}:${selected ? 1 : 0}`;
}

function normalizeColor(color: string): string {
  const hex = color.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(hex)) return hex;
  if (/^#[0-9a-f]{3}$/.test(hex)) {
    return `#${hex[1]}${hex[1]}${hex[2]}${hex[2]}${hex[3]}${hex[3]}`;
  }
  return DEFAULT_PLACE_COLOR;
}

function parseColor(color: string): Rgba {
  const hex = normalizeColor(color);
  return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
    1,
  ];
}

/** Signed distance (CSS px, negative inside) to the unscaled teardrop at its centre. */
function teardropDistance(x: number, y: number): number {
  const circle = Math.hypot(x, y) - R;
  // The tail is the quarter of the square (side 2R, rotated 45°) that kept its
  // sharp corner: in axes along the square's sides, the box [0,R]×[0,R].
  const u = (y + x) / Math.SQRT2 - R / 2;
  const v = (y - x) / Math.SQRT2 - R / 2;
  const qu = Math.abs(u) - R / 2;
  const qv = Math.abs(v) - R / 2;
  const box = Math.hypot(Math.max(qu, 0), Math.max(qv, 0)) + Math.min(Math.max(qu, qv), 0);
  return Math.min(circle, box);
}

const clamp01 = (n: number) => (n < 0 ? 0 : n > 1 ? 1 : n);

/** Straight-alpha "over" of `src` with coverage `a` onto `dst` (in place). */
function over(dst: Rgba, src: Rgba, a: number): void {
  const sa = src[3] * a;
  if (sa <= 0) return;
  const da = dst[3] * (1 - sa);
  const oa = sa + da;
  dst[0] = (src[0] * sa + dst[0] * da) / oa;
  dst[1] = (src[1] * sa + dst[1] * da) / oa;
  dst[2] = (src[2] * sa + dst[2] * da) / oa;
  dst[3] = oa;
}

/** A glyph's straight-alpha RGBA pixels, `size` to a side. */
interface Glyph {
  pixels: Uint8Array;
  size: number;
}

const glyphCache = new Map<string, Glyph>();
function loadGlyph(key: string): Glyph {
  let glyph = glyphCache.get(key);
  if (!glyph) {
    const line = PIN_LUCIDE[key];
    if (line) {
      // Stored as coverage alone: line art takes the border's white.
      const coverage = unzlibSync(base64Decode(line));
      const pixels = new Uint8Array(coverage.length * 4).fill(255);
      for (let i = 0; i < coverage.length; i++) pixels[i * 4 + 3] = coverage[i]!;
      glyph = { pixels, size: PIN_LUCIDE_PX };
    } else {
      glyph = { pixels: unzlibSync(base64Decode(PIN_GLYPHS[key]!)), size: PIN_GLYPH_PX };
    }
    glyphCache.set(key, glyph);
  }
  return glyph;
}

/** Bilinear sample of a glyph at glyph-pixel coordinates, premultiplied in, straight out. */
function sampleGlyph({ pixels, size: n }: Glyph, gx: number, gy: number): Rgba {
  const x0 = Math.floor(gx - 0.5);
  const y0 = Math.floor(gy - 0.5);
  const fx = gx - 0.5 - x0;
  const fy = gy - 0.5 - y0;
  let r = 0;
  let g = 0;
  let b = 0;
  let a = 0;
  for (let j = 0; j < 2; j++) {
    for (let i = 0; i < 2; i++) {
      const x = x0 + i;
      const y = y0 + j;
      if (x < 0 || y < 0 || x >= n || y >= n) continue;
      const w = (i ? fx : 1 - fx) * (j ? fy : 1 - fy);
      const o = (y * n + x) * 4;
      const pa = (pixels[o + 3]! / 255) * w;
      r += (pixels[o]! / 255) * pa;
      g += (pixels[o + 1]! / 255) * pa;
      b += (pixels[o + 2]! / 255) * pa;
      a += pa;
    }
  }
  return a > 0 ? [r / a, g / a, b / a, a] : [0, 0, 0, 0];
}

/** Raw RGBA pixels of one pin look; exported for tests. */
export function renderPinPixels(look: PinLook): {
  width: number;
  height: number;
  data: Uint8Array;
} {
  const S = PIN_IMAGE_SCALE;
  const k = look.selected ? SELECTED_SCALE : 1;
  const side = Math.max((R + MARGIN) * k, look.selected ? HALO_R : 0);
  const below = TIP * k + PIN_TIP_PAD;
  const width = Math.ceil(2 * side * S);
  const height = Math.ceil((side + below) * S);
  const ox = width / 2;
  const oy = height - below * S; // the body's centre
  const fill = parseColor(look.color);
  const white: Rgba = [1, 1, 1, 1];
  const shadow: Rgba = [0, 0, 0, SHADOW_ALPHA];
  const key = glyphKey(look.icon);
  const glyph = key ? loadGlyph(key) : null;
  const glyphSize = glyph?.size ?? 0;
  const glyphHalf = glyphSize / 2; // in glyph pixels, drawn at S per CSS px
  const data = new Uint8Array(width * height * 4);
  const px: Rgba = [0, 0, 0, 0];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      px[0] = px[1] = px[2] = px[3] = 0;
      // Pin-local CSS px, undoing the selected scale.
      const cx = (x + 0.5 - ox) / S / k;
      const cy = (y + 0.5 - oy) / S / k;
      const pxPerUnit = S * k; // device px per unscaled CSS px
      if (look.selected) {
        const halo = Math.hypot(cx * k, cy * k) - HALO_R;
        over(px, HALO_RGBA, clamp01(0.5 - halo * S));
      }
      const shade = teardropDistance(cx, cy - SHADOW_DY / k) * k;
      over(px, shadow, clamp01((SHADOW_SOFT / 2 - shade) / SHADOW_SOFT));
      const d = teardropDistance(cx, cy);
      over(px, white, clamp01(0.5 - d * pxPerUnit));
      over(px, fill, clamp01(0.5 - (d + BORDER) * pxPerUnit));
      if (glyph) {
        const gx = cx * S + glyphHalf;
        const gy = cy * S + glyphHalf;
        if (gx > -1 && gy > -1 && gx < glyphSize + 1 && gy < glyphSize + 1) {
          const g = sampleGlyph(glyph, gx, gy);
          over(px, g, 1);
        }
      } else {
        over(px, white, clamp01(0.5 - (Math.hypot(cx, cy) - DOT_R) * pxPerUnit));
      }
      const o = (y * width + x) * 4;
      data[o] = Math.round(px[0] * 255);
      data[o + 1] = Math.round(px[1] * 255);
      data[o + 2] = Math.round(px[2] * 255);
      data[o + 3] = Math.round(px[3] * 255);
    }
  }
  return { width, height, data };
}

const imageCache = new Map<string, string>();

/** The pin look as a `data:image/png;base64,…` URI, cached per look. */
export function pinImageUri(look: PinLook): string {
  const id = pinImageId(look);
  let uri = imageCache.get(id);
  if (!uri) {
    const { width, height, data } = renderPinPixels(look);
    uri = `data:image/png;base64,${base64Encode(encodePng(width, height, data))}`;
    imageCache.set(id, uri);
  }
  return uri;
}

// ---- PNG + base64 (no Buffer/btoa dependence on Hermes) ----

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array, start: number, end: number): number {
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = CRC_TABLE[(c ^ bytes[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function encodePng(width: number, height: number, rgba: Uint8Array): Uint8Array {
  const stride = width * 4;
  const raw = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0; // filter: none
    raw.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const idat = zlibSync(raw, { level: 9 });
  const ihdr = new Uint8Array(13);
  const view = new DataView(ihdr.buffer);
  view.setUint32(0, width);
  view.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA, no interlace
  const chunks: [string, Uint8Array][] = [
    ['IHDR', ihdr],
    ['IDAT', idat],
    ['IEND', new Uint8Array(0)],
  ];
  const size = 8 + chunks.reduce((n, [, body]) => n + 12 + body.length, 0);
  const png = new Uint8Array(size);
  const out = new DataView(png.buffer);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  let at = 8;
  for (const [type, body] of chunks) {
    out.setUint32(at, body.length);
    for (let i = 0; i < 4; i++) png[at + 4 + i] = type.charCodeAt(i);
    png.set(body, at + 8);
    out.setUint32(at + 8 + body.length, crc32(png, at + 4, at + 8 + body.length));
    at += 12 + body.length;
  }
  return png;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64Encode(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i]!;
    const b = i + 1 < bytes.length ? bytes[i + 1]! : 0;
    const c = i + 2 < bytes.length ? bytes[i + 2]! : 0;
    out += B64[a >> 2]! + B64[((a & 3) << 4) | (b >> 4)]!;
    out += i + 1 < bytes.length ? B64[((b & 15) << 2) | (c >> 6)]! : '=';
    out += i + 2 < bytes.length ? B64[c & 63]! : '=';
  }
  return out;
}

function base64Decode(text: string): Uint8Array {
  const clean = text.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (let i = 0; i < clean.length; i++) {
    value = (value << 6) | B64.indexOf(clean[i]!);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[at++] = (value >> bits) & 0xff;
    }
  }
  return out;
}
