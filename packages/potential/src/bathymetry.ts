import { createGrid, distanceToMask, type Grid, type Mask } from './raster.js';

/**
 * Depth of a lake from the lines of its survey, `levels` holding the pixels of each line by its depth
 * in metres. The shoreline is level 0.
 *
 * **Straight between the two nearest lines.** Weighed against every line in the area, as it was until
 * v0.321.0, water between the shore and the 20 m line of Mjøsa read 34 m, and 7 m in the area next to
 * it that held fewer deep lines.
 *
 * **Water that a line closes in is at least that deep.** Between two 20 m lines the shore can be the
 * second nearest, and the middle of the strait then came out shallower than its sides. A line with a
 * gap closes nothing in, and the two nearest decide alone.
 *
 * With one line hidden at a time in surveyed lakes, the miss on it fell from 2.2 to 1.4 m for lines
 * down to 6 m, from 2.5 to 1.6 m down to 16 m, and from 4.9 to 2.2 m below that.
 */
export function depthBetweenLines(
  levels: ReadonlyMap<number, Mask>,
  inLake: (index: number) => boolean,
): Grid | null {
  const shore = levels.get(0);
  if (!shore || levels.size < 2) return null;
  const { width, height, cellSizeM } = shore;
  const size = width * height;
  const nearest = new Float32Array(size).fill(Infinity);
  const nearestLevel = new Float32Array(size);
  const second = new Float32Array(size).fill(Infinity);
  const secondLevel = new Float32Array(size);
  /** The closest line of those deeper than the nearest one, and of all lines read so far. */
  const deeper = new Float32Array(size).fill(Infinity);
  const deeperLevel = new Float32Array(size);
  const read = new Float32Array(size).fill(Infinity);
  const readLevel = new Float32Array(size);
  const closedIn = new Uint8Array(size);

  // From the deepest up, so everything read before a line is deeper than it.
  for (const level of [...levels.keys()].sort((a, b) => b - a)) {
    const line = levels.get(level)!;
    const distance = distanceToMask(line).data;
    const open = level > 0 ? reachedFromShore(shore, line) : null;
    for (let i = 0; i < size; i++) {
      if (!inLake(i)) continue;
      const d = distance[i]!;
      if (d < nearest[i]!) {
        second[i] = nearest[i]!;
        secondLevel[i] = nearestLevel[i]!;
        nearest[i] = d;
        nearestLevel[i] = level;
        deeper[i] = read[i]!;
        deeperLevel[i] = readLevel[i]!;
        closedIn[i] = open && open[i] !== 1 ? 1 : 0;
      } else if (d < second[i]!) {
        second[i] = d;
        secondLevel[i] = level;
      }
      if (d < read[i]!) {
        read[i] = d;
        readLevel[i] = level;
      }
    }
  }

  const depth = createGrid(width, height, cellSizeM);
  for (let i = 0; i < size; i++) {
    if (!inLake(i) || !Number.isFinite(nearest[i]!)) continue;
    const down = closedIn[i] === 1 && secondLevel[i]! < nearestLevel[i]!;
    const a = nearest[i]!;
    const b = down ? deeper[i]! : second[i]!;
    const other = down ? deeperLevel[i]! : secondLevel[i]!;
    depth.data[i] =
      Number.isFinite(b) && a + b > 0
        ? (nearestLevel[i]! * b + other * a) / (a + b)
        : nearestLevel[i]!;
  }
  return depth;
}

/** What can be reached from the shoreline without crossing `line`, straight steps only. */
function reachedFromShore(shore: Mask, line: Mask): Uint8Array {
  const { width, height } = shore;
  const reached = new Uint8Array(width * height);
  const queue: number[] = [];
  const visit = (i: number): void => {
    if (reached[i] === 1 || line.data[i] === 1) return;
    reached[i] = 1;
    queue.push(i);
  };
  for (let i = 0; i < shore.data.length; i++) {
    if (shore.data[i] !== 1) continue;
    reached[i] = 1;
    queue.push(i);
  }
  while (queue.length > 0) {
    const i = queue.pop()!;
    const x = i % width;
    if (x > 0) visit(i - 1);
    if (x < width - 1) visit(i + 1);
    if (i >= width) visit(i - width);
    if (i < width * (height - 1)) visit(i + width);
  }
  return reached;
}
