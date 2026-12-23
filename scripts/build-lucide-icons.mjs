#!/usr/bin/env node
/**
 * Regenerate the Lucide icons Atlas offers for the user's own things, and the
 * glyphs of its own controls:
 *
 *   packages/core/src/lucide-icons.generated.ts    path data both clients draw
 *   apps/android/src/map/pinLucide.generated.ts    the same icons as small bitmaps,
 *     because Android composites each map pin from pixels (see pinImages.ts)
 *
 *   npm pack lucide-static && tar xzf lucide-static-*.tgz
 *   node scripts/build-lucide-icons.mjs package
 *
 * Baked rather than depended on: the whole set is 2,500 icons and a renderer per
 * framework, for the hundred or so that suit a place. Add an id below and rerun.
 * Ids are stored on places, folders and in settings, so never remove or rename one.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';

const LABELS = {
  house: 'Home',
  briefcase: 'Work',
  'square-letter-p': 'Parking',
  'person-cycling': 'Cycling',
  'person-swimming': 'Swimmer',
  'person-walking': 'Walking',
  'person-wheelchair': 'Accessible',
  'waves-horizontal': 'Waves',
  'eighth-notes': 'Music',
  'train-front': 'Train',
  'tram-front': 'Tram',
  'waves-ladder': 'Swimming',
  'building-complex': 'Offices',
  'gamepad-2': 'Games',
  'graduation-cap': 'Education',
  'paw-print': 'Animals',
  'tree-pine': 'Forest',
  'ev-charger': 'Charging',
  'flame-kindling': 'Campfire',
  'triangle-exclamation-point': 'Warning',
  'bow-arrow': 'Hunting',
  'glass-water': 'Drinking water',
  'shower-head': 'Shower',
  'ice-cream-cone': 'Ice cream',
  'cooking-pot': 'Cooking',
  'radio-tower': 'Mast',
  utensils: 'Restaurant',
};
/** Words people look for that Lucide does not list, Norwegian included. */
const EXTRA_KEYWORDS = {
  house: 'cabin hut hytte hjem',
  'tent-tree': 'cabin hut hytte campsite',
  footprints: 'hike hiking boots trail tur',
  'mountain-snow': 'ski skiing',
  snowflake: 'ski skiing',
  'bow-arrow': 'hunt hunting jakt deer hjort elg',
  binoculars: 'viewpoint utsikt hunting',
  'fishing-rod': 'fiske angling',
  'flame-kindling': 'campfire bonfire fire bål',
  trees: 'berries mushroom sopp',
  'triangle-exclamation-point': 'warning danger caution',
};
/** In picker order: the everyday destinations first, then by theme. */
const CATEGORIES = {
  Everyday: `house briefcase star heart map-pin flag bookmark target user users baby key gift
    triangle-exclamation-point phone laptop`,
  Outdoors: `mountain mountain-snow tent tent-tree flame-kindling tree-pine trees leaf flower sprout
    footprints person-walking signpost compass binoculars telescope bow-arrow axe camera flame sun
    sunset snowflake`,
  Water: `waves-horizontal waves-ladder person-swimming umbrella droplet life-buoy sailboat ship
    anchor kayak fish fishing-rod lighthouse`,
  Animals: `bird duck paw-print dog cat rabbit squirrel turtle bug`,
  'Food and drink': `utensils coffee pizza beer wine cake ice-cream-cone cooking-pot apple
    glass-water`,
  Transport: `car truck bus train-front tram-front plane helicopter motorbike scooter caravan fuel
    ev-charger square-letter-p bridge luggage`,
  'Sport and leisure': `dumbbell person-cycling volleyball football golf-ball goal trophy
    eighth-notes theater clapperboard ticket ferris-wheel library book-open palette gamepad-2`,
  'Places and services': `church mosque school graduation-cap building building-complex hospital
    stethoscope pill landmark castle hotel bed toilet shower-head person-wheelchair shopping-cart
    shopping-bag store banknote mail scissors shirt wrench hammer warehouse factory tractor
    radio-tower recycle`,
};
const ICONS = Object.entries(CATEGORIES).flatMap(([category, ids]) =>
  ids.split(/\s+/).map((id) => ({ id, category })),
);

/** Atlas's own controls, drawn alike by both clients. Not offered in the picker, so free to change. */
const GLYPHS = `navigation map-pin-plus bookmark pencil share-2 train-front map-pin-x x chevron-down
  chevron-up mountain sun sunrise sunset map-pin crosshair ruler clock globe phone map camera book-open
  cloud-sun shapes palette folder tags notebook-pen trash plus chevron-right chevron-left check
  search arrow-up`.split(/\s+/);

const dir = process.argv[2];
if (!dir) throw new Error('usage: build-lucide-icons.mjs <unpacked lucide-static>');
const read = (file) => JSON.parse(readFileSync(join(dir, file), 'utf8'));
const { version } = read('package.json');
const nodes = read('icon-nodes.json');
const tags = read('tags.json');

/**
 * A path starting with a relative `m` means an absolute one only while it stands
 * alone. Joined after another shape it must say `M`, and coordinates following
 * the first pair, which were relative lines, must say `l`.
 */
function standalone(d) {
  if (!d.startsWith('m')) return d;
  const number = '-?(?:\\d+\\.?\\d*|\\.\\d+)';
  const start = d.match(new RegExp(`^m\\s*${number}[\\s,]*${number}`))[0];
  const rest = d.slice(start.length).replace(/^[\s,]+/, '');
  return `M${start.slice(1)}${/^[-.\d]/.test(rest) ? 'l' : ''}${rest}`;
}

/** One SVG shape as path data, so a client draws every icon with a single path element. */
function toPath([tag, a]) {
  const n = (key) => Number(a[key] ?? 0);
  switch (tag) {
    case 'path':
      return standalone(a.d);
    case 'line':
      return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
    case 'polyline':
    case 'polygon':
      return `M${a.points}${tag === 'polygon' ? 'z' : ''}`;
    case 'circle':
    case 'ellipse': {
      const rx = n(tag === 'circle' ? 'r' : 'rx');
      const ry = n(tag === 'circle' ? 'r' : 'ry');
      return `M${n('cx') - rx} ${n('cy')}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0`;
    }
    case 'rect': {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(n);
      const r = Number(a.rx ?? a.ry ?? 0);
      if (!r) return `M${x} ${y}h${w}v${h}h${-w}z`;
      const arc = (dx, dy) => `a${r} ${r} 0 0 1 ${dx} ${dy}`;
      return `M${x + r} ${y}h${w - 2 * r}${arc(r, r)}v${h - 2 * r}${arc(-r, r)}h${2 * r - w}${arc(-r, -r)}v${2 * r - h}${arc(r, -r)}z`;
    }
    default:
      throw new Error(`unsupported <${tag}>`);
  }
}

const quote = (text) => `'${text.replace(/'/g, "\\'")}'`;
const pathOf = (id) => {
  if (!nodes[id]) throw new Error(`Lucide has no "${id}"`);
  return quote(nodes[id].map(toPath).join(''));
};
const rows = ICONS.map(({ id, category }) => {
  const words = id.replace(/-\d+$/, '').replace(/-/g, ' ');
  const label = LABELS[id] ?? words[0].toUpperCase() + words.slice(1);
  const extra = EXTRA_KEYWORDS[id]?.split(' ') ?? [];
  const keywords = [...new Set([words, ...(tags[id] ?? []), ...extra])].join(' ').toLowerCase();
  return `  { id: ${quote(id)}, label: ${quote(label)}, category: ${quote(category)}, keywords: ${quote(keywords)}, path: ${pathOf(id)} },`;
});
const credit = `// Generated by scripts/build-lucide-icons.mjs — do not edit.
// Lucide ${version} (https://lucide.dev), ISC License,
// Copyright (c) 2026 Lucide Icons and Contributors.`;
writeFileSync(
  join(import.meta.dirname, '../packages/core/src/lucide-icons.generated.ts'),
  `${credit}

/** Path data on a 24-unit grid: stroke 2, round caps and joins, no fill. */
export const LUCIDE_ICONS = [
${rows.join('\n')}
] as const;

/** The same kind of path data, for the app's own controls. */
export const LUCIDE_GLYPHS = {
${GLYPHS.map((id) => `  ${quote(id)}: ${pathOf(id)},`).join('\n')}
} as const;
`,
);

/** Points along an SVG elliptical arc (the spec's endpoint-to-centre conversion). */
function arcPoints(x0, y0, rx, ry, rotation, large, sweep, x1, y1) {
  if (!rx || !ry) return [[x1, y1]];
  const phi = (rotation * Math.PI) / 180;
  const [cos, sin] = [Math.cos(phi), Math.sin(phi)];
  const [dx, dy] = [(x0 - x1) / 2, (y0 - y1) / 2];
  const [px, py] = [cos * dx + sin * dy, cos * dy - sin * dx];
  const grow = Math.sqrt(Math.max(1, (px / rx) ** 2 + (py / ry) ** 2));
  const [a, b] = [Math.abs(rx) * grow, Math.abs(ry) * grow];
  const den = (a * py) ** 2 + (b * px) ** 2;
  const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, ((a * b) ** 2 - den) / den));
  const [cx, cy] = [(k * a * py) / b, (-k * b * px) / a];
  const from = Math.atan2((py - cy) / b, (px - cx) / a);
  let turn = Math.atan2((-py - cy) / b, (-px - cx) / a) - from;
  if (sweep && turn < 0) turn += 2 * Math.PI;
  if (!sweep && turn > 0) turn -= 2 * Math.PI;
  const steps = Math.max(2, Math.ceil(Math.abs(turn) * 8));
  return Array.from({ length: steps }, (_, i) => {
    const t = from + (turn * (i + 1)) / steps;
    const [ex, ey] = [a * Math.cos(t) + cx, b * Math.sin(t) + cy];
    return [cos * ex - sin * ey + (x0 + x1) / 2, sin * ex + cos * ey + (y0 + y1) / 2];
  });
}

/** Path data as straight segments [x0, y0, x1, y1], fine enough for a 54 px bitmap. */
function toSegments(d) {
  const segments = [];
  let [x, y, startX, startY, ctrlX, ctrlY] = [0, 0, 0, 0, 0, 0];
  let previous = '';
  const lineTo = (nx, ny) => {
    segments.push([x, y, nx, ny]);
    [x, y] = [nx, ny];
  };
  const bezier = (points) => {
    const all = [[x, y], ...points];
    for (let i = 1; i <= 16; i++) {
      let level = all;
      while (level.length > 1)
        level = level.slice(1).map(([bx, by], j) => {
          const [ax, ay] = level[j];
          return [ax + ((bx - ax) * i) / 16, ay + ((by - ay) * i) / 16];
        });
      lineTo(...level[0]);
    }
    [ctrlX, ctrlY] = points.at(-2);
  };
  const arity = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  for (const [, letter, body] of d.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const kind = letter.toLowerCase();
    if (arity[kind] === undefined) throw new Error(`unsupported path command ${letter}`);
    const args = [];
    let rest = body;
    while ((rest = rest.replace(/^[\s,]+/, ''))) {
      // Arc flags may be written without separators: "a1 1 0 012 2".
      const flag = kind === 'a' && [3, 4].includes(args.length % 7);
      const [token] = rest.match(flag ? /^[01]/ : /^-?(?:\d+\.?\d*|\.\d+)/);
      args.push(Number(token));
      rest = rest.slice(token.length);
    }
    if (kind === 'z') {
      lineTo(startX, startY);
      previous = kind;
      continue;
    }
    for (let i = 0; i < args.length; i += arity[kind]) {
      const a = args.slice(i, i + arity[kind]);
      const relative = letter === kind;
      const [ox, oy] = relative ? [x, y] : [0, 0];
      const pairs = () => a.flatMap((_, j) => (j % 2 === 0 ? [[a[j] + ox, a[j + 1] + oy]] : []));
      // The control point a smooth curve mirrors, or the current point after anything else.
      const mirror = (kinds) =>
        kinds.includes(previous) ? [2 * x - ctrlX, 2 * y - ctrlY] : [x, y];
      if (kind === 'm' && i === 0) {
        [[x, y]] = pairs();
        [startX, startY] = [x, y];
      } else if (kind === 'm' || kind === 'l') lineTo(...pairs()[0]);
      else if (kind === 'h') lineTo(a[0] + ox, y);
      else if (kind === 'v') lineTo(x, a[0] + oy);
      else if (kind === 'c' || kind === 'q') bezier(pairs());
      else if (kind === 's') bezier([mirror('cs'), ...pairs()]);
      else if (kind === 't') bezier([mirror('qt'), ...pairs()]);
      else
        for (const point of arcPoints(x, y, ...a.slice(0, 5), a[5] + ox, a[6] + oy))
          lineTo(...point);
      previous = kind;
    }
  }
  return segments;
}

/** 18 CSS px at 3x: the icon's own margin leaves it as large as a 15 px emoji. */
const PIN_PX = 54;

/** The icon's stroke as one byte of coverage per pixel, zlib-compressed. */
function pinBitmap(d) {
  const segments = toSegments(d);
  const unit = PIN_PX / 24;
  const alpha = Buffer.alloc(PIN_PX * PIN_PX);
  for (let py = 0; py < PIN_PX; py++) {
    for (let px = 0; px < PIN_PX; px++) {
      const [cx, cy] = [(px + 0.5) / unit, (py + 0.5) / unit];
      let nearest = Infinity;
      for (const [ax, ay, bx, by] of segments) {
        const [ux, uy] = [bx - ax, by - ay];
        const length = ux * ux + uy * uy;
        const along = length ? ((cx - ax) * ux + (cy - ay) * uy) / length : 0;
        const t = Math.min(1, Math.max(0, along));
        nearest = Math.min(nearest, Math.hypot(cx - ax - t * ux, cy - ay - t * uy));
      }
      // Stroke 2, so its edge lies 1 from the line; one pixel of anti-aliasing across it.
      const coverage = Math.min(1, Math.max(0, 0.5 - (nearest - 1) * unit));
      alpha[py * PIN_PX + px] = Math.round(coverage * 255);
    }
  }
  return deflateSync(alpha, { level: 9 }).toString('base64');
}

writeFileSync(
  join(import.meta.dirname, '../apps/android/src/map/pinLucide.generated.ts'),
  `${credit}
// Each icon as ${PIN_PX}x${PIN_PX} coverage (one byte per pixel), zlib-compressed, base64.

export const PIN_LUCIDE_PX = ${PIN_PX};

export const PIN_LUCIDE: Readonly<Record<string, string>> = {
${ICONS.map(({ id }) => `  ${quote(id)}: ${quote(pinBitmap(nodes[id].map(toPath).join('')))},`).join('\n')}
};
`,
);
console.log(`${rows.length} icons and ${GLYPHS.length} glyphs from Lucide ${version}`);
