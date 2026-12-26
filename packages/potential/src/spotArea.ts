/**
 * The stretch of water a recommended spot stands for.
 *
 * A pin says "exactly here", which the model cannot know. The connected water around it that scores
 * about as well is what is really being recommended, and it is also what keeps a list honest: two
 * pins in one such stretch are one place to fish, not two.
 */

/** Heat a sample may lack on the best of the stretch and still count as part of it. */
const ABOUT_AS_GOOD = 0.15;

/** Further than this from the best of it, it is another place to stand. */
export const SPOT_AREA_REACH_M = 350;

/** The samples of a stretch, as indexes into the `width`-wide plane, by flood from its best sample. */
export function spotArea(
  heatAt: (x: number, y: number) => number,
  peak: { readonly x: number; readonly y: number },
  opts: { readonly width: number; readonly sampleM: number },
): Set<number> {
  const { width, sampleM } = opts;
  const least = heatAt(peak.x, peak.y) - ABOUT_AS_GOOD;
  const reach = SPOT_AREA_REACH_M / sampleM;
  const found = new Set([peak.y * width + peak.x]);
  const queue = [peak];
  for (let at = queue.pop(); at; at = queue.pop()) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = at.x + dx;
        const y = at.y + dy;
        if (x < 0 || y < 0 || x >= width || y >= width || found.has(y * width + x)) continue;
        if (Math.hypot(x - peak.x, y - peak.y) > reach || !(heatAt(x, y) >= least)) continue;
        found.add(y * width + x);
        queue.push({ x, y });
      }
    }
  }
  return found;
}

/**
 * The outline of a set of samples as closed rings in sample coordinates, with the corners rounded
 * off: they come from the sampling, not from the water.
 */
export function outlineSamples(samples: ReadonlySet<number>, width: number): [number, number][][] {
  // Every side facing out, walked with the stretch on the right, so the sides chain into rings.
  const next = new Map<string, [number, number][]>();
  const side = (x1: number, y1: number, x2: number, y2: number) => {
    const from = `${x1},${y1}`;
    next.set(from, [...(next.get(from) ?? []), [x2, y2]]);
  };
  for (const index of samples) {
    const x = index % width;
    const y = Math.floor(index / width);
    if (y === 0 || !samples.has(index - width)) side(x, y, x + 1, y);
    if (x === width - 1 || !samples.has(index + 1)) side(x + 1, y, x + 1, y + 1);
    if (!samples.has(index + width)) side(x + 1, y + 1, x, y + 1);
    if (x === 0 || !samples.has(index - 1)) side(x, y + 1, x, y);
  }
  const rings: [number, number][][] = [];
  for (const start of [...next.keys()]) {
    const ring: [number, number][] = [];
    for (let at = start; ;) {
      const to = next.get(at)?.pop();
      if (!to) break;
      ring.push(to);
      at = `${to[0]},${to[1]}`;
    }
    if (ring.length >= 4) rings.push(roundCorners(roundCorners(ring)));
  }
  return rings;
}

/** One pass of Chaikin's corner cutting on a closed ring. The result repeats its first point last. */
function roundCorners(ring: readonly (readonly [number, number])[]): [number, number][] {
  const [first, last] = [ring[0]!, ring.at(-1)!];
  const open = first[0] === last[0] && first[1] === last[1] ? ring.slice(0, -1) : ring;
  const out = open.flatMap((a, i): [number, number][] => {
    const b = open[(i + 1) % open.length]!;
    return [
      [a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25],
      [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75],
    ];
  });
  return [...out, out[0]!];
}
