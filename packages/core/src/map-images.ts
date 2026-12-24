/**
 * Style images Atlas draws itself, rasterised from a few strokes in code.
 *
 * The OpenFreeMap sprite sheet has no marsh tuft that sits on Atlas's own
 * palette (Liberty's `wetland_bg_11` is an opaque beige tile, and the dark
 * theme has to strip it), no flow arrow that can be coloured as water, and no
 * shooting-range glyph at all. Rather than fork the sprite — which would make
 * every installed offline pack's `assets.zip` stale — the images are produced
 * here, from geometry, by the same code on both clients: web registers them on
 * MapLibre's `styleimagemissing`, Android hands them to `<Images>` as PNGs.
 * Nothing is fetched and nothing ships as a binary asset.
 *
 * Every id starts with {@link ATLAS_IMAGE_PREFIX}, so a client can tell an
 * image it is expected to supply from a sprite name the sheet simply lacks.
 */

export const ATLAS_IMAGE_PREFIX = 'atlas-img:';

/** The ids the style may reference. Two themes where a colour has to differ. */
export const ATLAS_IMAGES = {
  marshLight: `${ATLAS_IMAGE_PREFIX}marsh-light`,
  marshDark: `${ATLAS_IMAGE_PREFIX}marsh-dark`,
  flowLight: `${ATLAS_IMAGE_PREFIX}flow-light`,
  flowDark: `${ATLAS_IMAGE_PREFIX}flow-dark`,
  shootingRange: `${ATLAS_IMAGE_PREFIX}shooting-range`,
  ship: `${ATLAS_IMAGE_PREFIX}ship`,
  depthShallow: `${ATLAS_IMAGE_PREFIX}depth-shallow`,
  depthUnknownLight: `${ATLAS_IMAGE_PREFIX}depth-unknown-light`,
  depthUnknownDark: `${ATLAS_IMAGE_PREFIX}depth-unknown-dark`,
  depthPoorLight: `${ATLAS_IMAGE_PREFIX}depth-poor-light`,
  depthPoorDark: `${ATLAS_IMAGE_PREFIX}depth-poor-dark`,
  depthRock: `${ATLAS_IMAGE_PREFIX}depth-rock`,
  depthWreck: `${ATLAS_IMAGE_PREFIX}depth-wreck`,
  depthFoul: `${ATLAS_IMAGE_PREFIX}depth-foul`,
} as const;

/** Raw RGBA pixels, in the shape MapLibre GL JS's `addImage` accepts. */
export interface AtlasMapImage {
  id: string;
  width: number;
  height: number;
  /** Device pixels per CSS pixel the image was drawn at. */
  pixelRatio: number;
  /** Straight (non-premultiplied) RGBA, row-major. */
  data: Uint8Array;
}

type Rgba = readonly [number, number, number, number];

/** Drawn at 2x so they stay crisp on the phones that matter; MapLibre scales. */
const PIXEL_RATIO = 2;

/** A stroke from (x1,y1) to (x2,y2) with round caps, in CSS px. */
interface Stroke {
  kind: 'stroke';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  width: number;
  color: Rgba;
}

/** A ring (`fill` false) or disc (`fill` true) centred at (cx,cy), in CSS px. */
interface Circle {
  kind: 'circle';
  cx: number;
  cy: number;
  r: number;
  width: number;
  fill: boolean;
  color: Rgba;
}

type Shape = Stroke | Circle;

function hex(color: string, alpha: number): Rgba {
  const n = Number.parseInt(color.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

function segmentDistance(px: number, py: number, s: Stroke): number {
  const dx = s.x2 - s.x1;
  const dy = s.y2 - s.y1;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - s.x1) * dx + (py - s.y1) * dy) / len2));
  return Math.hypot(px - (s.x1 + t * dx), py - (s.y1 + t * dy));
}

/** Coverage of one device pixel by a shape: a one-pixel antialiased edge. */
function coverage(px: number, py: number, shape: Shape, ratio: number): number {
  let edge: number;
  if (shape.kind === 'stroke') {
    edge = shape.width / 2 - segmentDistance(px, py, shape);
  } else {
    const d = Math.hypot(px - shape.cx, py - shape.cy);
    edge = shape.fill ? shape.r - d : shape.width / 2 - Math.abs(d - shape.r);
  }
  // `edge` is in CSS px; the ramp spans one *device* pixel.
  return Math.max(0, Math.min(1, edge * ratio + 0.5));
}

/**
 * Paint shapes in order (later over earlier) onto a transparent canvas. The
 * tile is treated as wrapping when `wrap` is set, so a pattern's strokes that
 * cross an edge continue on the opposite side and the repeat has no seam.
 */
function rasterise(
  id: string,
  widthCss: number,
  heightCss: number,
  shapes: Shape[],
  wrap = false,
): AtlasMapImage {
  const ratio = PIXEL_RATIO;
  const width = Math.round(widthCss * ratio);
  const height = Math.round(heightCss * ratio);
  const data = new Uint8Array(width * height * 4);
  const offsets = wrap
    ? [-1, 0, 1].flatMap((ox) => [-1, 0, 1].map((oy) => [ox * widthCss, oy * heightCss] as const))
    : [[0, 0] as const];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = (x + 0.5) / ratio;
      const py = (y + 0.5) / ratio;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const shape of shapes) {
        let cover = 0;
        for (const [ox, oy] of offsets) {
          cover = Math.max(cover, coverage(px - ox, py - oy, shape, ratio));
        }
        if (cover === 0) continue;
        const sa = shape.color[3] * cover;
        const out = sa + a * (1 - sa);
        if (out === 0) continue;
        r = (shape.color[0] * sa + r * a * (1 - sa)) / out;
        g = (shape.color[1] * sa + g * a * (1 - sa)) / out;
        b = (shape.color[2] * sa + b * a * (1 - sa)) / out;
        a = out;
      }
      const i = (y * width + x) * 4;
      data[i] = Math.round(r);
      data[i + 1] = Math.round(g);
      data[i + 2] = Math.round(b);
      data[i + 3] = Math.round(a * 255);
    }
  }
  return { id, width, height, pixelRatio: ratio, data };
}

/**
 * One grass tuft: three blades fanning up from a short ground dash — the
 * marsh sign walkers already read off paper maps. `(x, y)` is the foot.
 */
function tuft(x: number, y: number, color: Rgba): Shape[] {
  const width = 1.05;
  return [
    { kind: 'stroke', x1: x - 3.4, y1: y, x2: x + 3.4, y2: y, width, color },
    { kind: 'stroke', x1: x, y1: y, x2: x, y2: y - 5, width, color },
    { kind: 'stroke', x1: x - 0.6, y1: y, x2: x - 3, y2: y - 3.6, width, color },
    { kind: 'stroke', x1: x + 0.6, y1: y, x2: x + 3, y2: y - 3.6, width, color },
  ];
}

/**
 * The marsh pattern: two tufts per 28 px tile, offset half a tile in both axes
 * so the repeat reads as a staggered field rather than a grid. Transparent
 * between the tufts, so the wetland colour fill beneath shows through.
 */
function marsh(id: string, color: Rgba): AtlasMapImage {
  return rasterise(id, 28, 28, [...tuft(7, 10, color), ...tuft(21, 24, color)], true);
}

/**
 * A chevron pointing along +x — the direction MapLibre aligns a line-placed
 * icon with, i.e. the way the waterway was drawn. OSM draws rivers and streams
 * downstream, so the chevron points with the current.
 */
function flowArrow(id: string, color: Rgba, halo: Rgba): AtlasMapImage {
  const chevron = (width: number, c: Rgba): Shape[] => [
    { kind: 'stroke', x1: 3.5, y1: 2.5, x2: 7.5, y2: 6, width, color: c },
    { kind: 'stroke', x1: 7.5, y1: 6, x2: 3.5, y2: 9.5, width, color: c },
  ];
  return rasterise(id, 11, 12, [...chevron(3.2, halo), ...chevron(1.6, color)]);
}

/**
 * A target: two rings and a bull on a white disc, the same footprint as the
 * sheet's POI icons so it sits among them without looking pasted in.
 */
function shootingRange(id: string): AtlasMapImage {
  const red = hex('#a3372b', 1);
  return rasterise(id, 17, 17, [
    { kind: 'circle', cx: 8.5, cy: 8.5, r: 8, width: 0, fill: true, color: hex('#ffffff', 0.95) },
    { kind: 'circle', cx: 8.5, cy: 8.5, r: 6.1, width: 1.5, fill: false, color: red },
    { kind: 'circle', cx: 8.5, cy: 8.5, r: 3.4, width: 1.4, fill: false, color: red },
    { kind: 'circle', cx: 8.5, cy: 8.5, r: 1.3, width: 0, fill: true, color: red },
  ]);
}

/** A ship from above, bow up: a slim solid arrowhead, turned by its course on the map. */
function ship(id: string): AtlasMapImage {
  const body = (width: number, color: Rgba): Shape[] =>
    [4.4, 6.2, 8, 9.8, 11.6].map((x2) => ({
      kind: 'stroke',
      x1: 8,
      y1: 3.4,
      x2,
      y2: 16.6,
      width,
      color,
    }));
  return rasterise(id, 16, 20, [...body(4.4, hex('#ffffff', 1)), ...body(2.2, hex('#6b2fa0', 1))]);
}

/** Diagonal lines across a square tile; `rising` leans them the other way. */
function hatch(
  id: string,
  size: number,
  width: number,
  color: Rgba,
  rising = false,
): AtlasMapImage {
  const y = rising ? [size, 0] : [0, size];
  return rasterise(
    id,
    size,
    size,
    [{ kind: 'stroke', x1: 0, y1: y[0]!, x2: size, y2: y[1]!, width, color }],
    true,
  );
}

/** Two dots per tile, half a tile apart, so the repeat reads as a stipple. */
function stipple(id: string, size: number, r: number, color: Rgba): AtlasMapImage {
  const dot = (at: number): Shape => ({
    kind: 'circle',
    cx: at,
    cy: at,
    r,
    width: 0,
    fill: true,
    color,
  });
  return rasterise(id, size, size, [dot(size / 4), dot((size * 3) / 4)], true);
}

type Line = readonly [x1: number, y1: number, x2: number, y2: number];

/** A chart symbol of plain strokes, dark on a pale outline so it reads on any water. */
function chartSymbol(id: string, size: number, lines: readonly Line[]): AtlasMapImage {
  const strokes = (width: number, color: Rgba): Shape[] =>
    lines.map(([x1, y1, x2, y2]) => ({ kind: 'stroke', x1, y1, x2, y2, width, color }));
  return rasterise(id, size, size, [
    ...strokes(4, hex('#ffffff', 0.92)),
    ...strokes(1.8, hex('#5b1a02', 1)),
  ]);
}

/** Paper-chart signs: a cross for a rock, a crossed hull for a wreck, a # for foul ground. */
const ROCK: readonly Line[] = [
  [8, 3, 8, 13],
  [3, 8, 13, 8],
];
const WRECK: readonly Line[] = [
  [2.5, 9, 17.5, 9],
  [6, 6, 6, 12],
  [10, 4.5, 10, 13.5],
  [14, 6, 14, 12],
];
const FOUL: readonly Line[] = [
  [6, 3, 5, 13],
  [11, 3, 10, 13],
  [3, 6, 13, 6],
  [3, 10, 13, 10],
];

const RENDERERS: Record<string, () => AtlasMapImage> = {
  [ATLAS_IMAGES.marshLight]: () => marsh(ATLAS_IMAGES.marshLight, hex('#3f7f7c', 0.62)),
  [ATLAS_IMAGES.marshDark]: () => marsh(ATLAS_IMAGES.marshDark, hex('#8cc2bb', 0.55)),
  [ATLAS_IMAGES.flowLight]: () =>
    flowArrow(ATLAS_IMAGES.flowLight, hex('#2f6f98', 1), hex('#f5f3ee', 0.85)),
  [ATLAS_IMAGES.flowDark]: () =>
    flowArrow(ATLAS_IMAGES.flowDark, hex('#a5d2ee', 1), hex('#1d2427', 0.85)),
  [ATLAS_IMAGES.shootingRange]: () => shootingRange(ATLAS_IMAGES.shootingRange),
  [ATLAS_IMAGES.ship]: () => ship(ATLAS_IMAGES.ship),
  [ATLAS_IMAGES.depthShallow]: () => hatch(ATLAS_IMAGES.depthShallow, 9, 1.4, hex('#5b1a02', 0.9)),
  [ATLAS_IMAGES.depthUnknownLight]: () =>
    hatch(ATLAS_IMAGES.depthUnknownLight, 16, 2.2, hex('#5d566b', 0.8), true),
  [ATLAS_IMAGES.depthUnknownDark]: () =>
    hatch(ATLAS_IMAGES.depthUnknownDark, 16, 2.2, hex('#b9b0cc', 0.82), true),
  [ATLAS_IMAGES.depthPoorLight]: () =>
    stipple(ATLAS_IMAGES.depthPoorLight, 18, 1.1, hex('#3c3547', 0.82)),
  [ATLAS_IMAGES.depthPoorDark]: () =>
    stipple(ATLAS_IMAGES.depthPoorDark, 18, 1.1, hex('#d6cfe4', 0.82)),
  [ATLAS_IMAGES.depthRock]: () => chartSymbol(ATLAS_IMAGES.depthRock, 16, ROCK),
  [ATLAS_IMAGES.depthWreck]: () => chartSymbol(ATLAS_IMAGES.depthWreck, 20, WRECK),
  [ATLAS_IMAGES.depthFoul]: () => chartSymbol(ATLAS_IMAGES.depthFoul, 16, FOUL),
};

const cache = new Map<string, AtlasMapImage>();

/** Whether a style image id is one Atlas supplies rather than the sprite sheet. */
export function isAtlasMapImageId(id: string): boolean {
  return id in RENDERERS;
}

/** The pixels for one Atlas image id, or null for an id this build does not know. */
export function atlasMapImage(id: string): AtlasMapImage | null {
  const render = RENDERERS[id];
  if (!render) return null;
  let image = cache.get(id);
  if (!image) {
    image = render();
    cache.set(id, image);
  }
  return image;
}

/** Every image Atlas can supply, for a client that registers them up front. */
export function allAtlasMapImages(): AtlasMapImage[] {
  return Object.keys(RENDERERS).map((id) => atlasMapImage(id)!);
}
