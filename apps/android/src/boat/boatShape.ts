import { base64Encode, encodePng } from '../map/pinImages';

/**
 * The boat seen from above, bow up, in a 40 × 40 box centred on the position: the
 * one outline that both the marker on the screen and the image on the map draw.
 */
const HULL: readonly (readonly [number, number])[] = [
  [20, 3],
  [25.5, 10],
  [29.5, 18],
  [30.5, 26],
  [29, 36],
  [11, 36],
  [9.5, 26],
  [10.5, 18],
  [14.5, 10],
];
const INNER = HULL.map(([x, y]) => [20 + (x - 20) * 0.72, 21 + (y - 21) * 0.76] as const);

export const BOAT_BOX = 40;
export const BOAT_COLOR = '#0b57c2';
const RGB = [0x0b, 0x57, 0xc2] as const;

const svgPath = (points: readonly (readonly [number, number])[]) =>
  `M${points.map(([x, y]) => `${x.toFixed(2)} ${y.toFixed(2)}`).join('L')}Z`;
export const HULL_PATH = svgPath(HULL);
export const HULL_INNER_PATH = svgPath(INNER);

function inside(points: readonly (readonly [number, number])[], x: number, y: number): boolean {
  let within = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i]!;
    const [xj, yj] = points[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

/** Device pixels per dp of the map image. */
const SCALE = 3;
/** Samples per pixel edge, for smooth sides. */
const SUB = 2;

/** The hull as pixels: a white edge, so that it shows on dark water and on a light chart. */
export function boatPixels(): { size: number; rgba: Uint8Array } {
  const size = BOAT_BOX * SCALE;
  const rgba = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let covered = 0;
      let inner = 0;
      for (let s = 0; s < SUB * SUB; s++) {
        const x = (px + ((s % SUB) + 0.5) / SUB) / SCALE;
        const y = (py + (Math.floor(s / SUB) + 0.5) / SUB) / SCALE;
        if (!inside(HULL, x, y)) continue;
        covered++;
        if (inside(INNER, x, y)) inner++;
      }
      if (covered === 0) continue;
      const at = (py * size + px) * 4;
      const blue = inner / covered;
      for (let c = 0; c < 3; c++) rgba[at + c] = Math.round(255 + (RGB[c]! - 255) * blue);
      rgba[at + 3] = Math.round((covered / (SUB * SUB)) * 255);
    }
  }
  return { size, rgba };
}

export const BOAT_IMAGE_ID = 'atlas-boat';
let cached: Record<string, { source: { uri: string; scale: number } }> | null = null;

/** The hull for MapLibre's `<Images>`, encoded once. */
export function boatStyleImage(): Record<string, { source: { uri: string; scale: number } }> {
  if (!cached) {
    const { size, rgba } = boatPixels();
    const uri = `data:image/png;base64,${base64Encode(encodePng(size, size, rgba))}`;
    cached = { [BOAT_IMAGE_ID]: { source: { uri, scale: SCALE } } };
  }
  return cached;
}
