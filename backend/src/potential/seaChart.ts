import {
  CHART_DRYING,
  CHART_LAND,
  CHART_ROCK,
  CHART_SEA,
  createMask,
  fillRings,
  type SeaChart,
} from '@atlas/potential';
import { projectToRaster, type CellRaster } from './cells.js';
import type { PotentialContext } from './inputs.js';

/**
 * Kartverket's sea chart (Sjøkart Dybdedata, CC BY 4.0) on the derive raster.
 *
 * The WFS answers GML only and cannot simplify, so an archipelago cell is tens of megabytes: 43 MB
 * of depth areas west of Bergen. It is read as a stream, one feature at a time, and only the raster
 * is cached. Traps: `numberReturned` is always 0 whatever the body holds, and a failed query can
 * answer 200 with an exception document.
 */

/** A generic client name: these services ask for no contact details, so none are sent. */
export const GENERIC_CLIENT = 'atlas-maps/1.0';

const DEPTH_WFS = 'https://wfs.geonorge.no/skwms1/wfs.dybdedata';
const CRS = 'urn:ogc:def:crs:OGC:1.3:CRS84';

/** Bump with any change to what is stored, so old rasters are fetched again. */
export const SEA_CHART_CACHE_KEY = 'seaChart-v1';

export interface SeaChartInput extends SeaChart {
  /** Depth areas in the cell; 0 inland, where the chart draws neither sea nor land. */
  readonly areas: number;
  readonly land: number;
}

/** Stream one feature type, a `<wfs:member>` at a time. */
async function eachMember(
  ctx: PotentialContext,
  typeName: string,
  raster: CellRaster,
  visit: (gml: string) => void,
): Promise<number> {
  const url = new URL(DEPTH_WFS);
  url.search = new URLSearchParams({
    service: 'WFS',
    version: '2.0.0',
    request: 'GetFeature',
    typeNames: `app:${typeName}`,
    srsName: CRS,
    bbox: [...raster.bounds, CRS].join(','),
  }).toString();
  const res = await ctx.fetchImpl(url, {
    headers: { 'User-Agent': GENERIC_CLIENT },
    signal: AbortSignal.timeout(90_000),
  });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
  const end = '</wfs:member>';
  const decoder = new TextDecoder();
  // Chunks are joined only when a feature closes: appending every one to a string and searching it
  // from the start is quadratic in the size of the largest polygon.
  let parts: string[] = [];
  let tail = '';
  let count = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    const text = decoder.decode(chunk, { stream: true });
    const seam = tail + text;
    parts.push(text);
    tail = seam.slice(-(end.length - 1));
    if (!seam.includes(end)) continue;
    const pieces = parts.join('').split(end);
    parts = [pieces.pop()!];
    tail = parts[0]!.slice(-(end.length - 1));
    for (const piece of pieces) {
      visit(piece);
      count++;
    }
  }
  parts.push(decoder.decode());
  if (!parts.join('').includes('</wfs:FeatureCollection>')) {
    throw new Error(`${typeName}: not a complete feature collection`);
  }
  return count;
}

/** Every `posList` ring of one feature, in raster pixels, without the vertices no pixel can show. */
function ringsOf(gml: string, raster: CellRaster): [number, number][][] {
  const rings: [number, number][][] = [];
  for (const [, list] of gml.matchAll(/<gml:posList[^>]*>([^<]+)</g)) {
    const numbers = list!.trim().split(/\s+/);
    const ring: [number, number][] = [];
    let lastX = Infinity;
    let lastY = Infinity;
    for (let i = 0; i + 1 < numbers.length; i += 2) {
      const [x, y] = projectToRaster(raster, Number(numbers[i]), Number(numbers[i + 1]));
      if (Math.abs(x - lastX) < 0.4 && Math.abs(y - lastY) < 0.4) continue;
      ring.push([x, y]);
      lastX = x;
      lastY = y;
    }
    if (ring.length >= 3) rings.push(ring);
  }
  return rings;
}

export async function loadSeaChart(
  ctx: PotentialContext,
  raster: CellRaster,
): Promise<SeaChartInput> {
  const { size } = raster;
  const kind = new Uint8Array(size * size);
  const minM = new Float32Array(size * size).fill(Number.NaN);
  const maxM = new Float32Array(size * size).fill(Number.NaN);
  const scratch = createMask(size, size, raster.cellSizeM);

  /** Fill one feature and visit its pixels, touching only its own bounding box. */
  const paint = (gml: string, set: (i: number) => void) => {
    const rings = ringsOf(gml, raster);
    let [x0, y0, x1, y1] = [size, size, -1, -1];
    for (const ring of rings) {
      for (const [x, y] of ring) {
        x0 = Math.min(x0, x);
        y0 = Math.min(y0, y);
        x1 = Math.max(x1, x);
        y1 = Math.max(y1, y);
      }
    }
    if (x1 < 0 || y1 < 0 || x0 >= size || y0 >= size) return;
    fillRings(scratch, rings);
    for (let y = Math.max(0, Math.floor(y0)); y <= Math.min(size - 1, Math.ceil(y1)); y++) {
      for (let x = Math.max(0, Math.floor(x0)); x <= Math.min(size - 1, Math.ceil(x1)); x++) {
        const i = y * size + x;
        if (scratch.data[i] !== 1) continue;
        scratch.data[i] = 0;
        set(i);
      }
    }
  };

  // In paint order: what dries and what is land overrule the depth area drawn under them.
  const areas = await eachMember(ctx, 'Dybdeareal', raster, (gml) => {
    const min = Number(/<app:minimumsdybde>([^<]+)</.exec(gml)?.[1] ?? NaN);
    const max = Number(/<app:maksimumsdybde>([^<]+)</.exec(gml)?.[1] ?? NaN);
    if (!Number.isFinite(min) || !Number.isFinite(max)) return;
    paint(gml, (i) => {
      kind[i] = CHART_SEA;
      minM[i] = min;
      maxM[i] = max;
    });
  });
  const dry = (code: number) => (i: number) => {
    kind[i] = code;
    minM[i] = Number.NaN;
    maxM[i] = Number.NaN;
  };
  await eachMember(ctx, 'Tørrfall', raster, (gml) => paint(gml, dry(CHART_DRYING)));
  const land = await eachMember(ctx, 'Landareal', raster, (gml) => paint(gml, dry(CHART_LAND)));
  await eachMember(ctx, 'Skjær', raster, (gml) => {
    const at = /<gml:pos>\s*([^\s<]+)\s+([^\s<]+)/.exec(gml);
    if (!at) return;
    const [x, y] = projectToRaster(raster, Number(at[1]), Number(at[2]));
    const [px, py] = [Math.floor(x), Math.floor(y)];
    if (px < 0 || py < 0 || px >= size || py >= size) return;
    if (kind[py * size + px] !== CHART_LAND) dry(CHART_ROCK)(py * size + px);
  });
  return { kind, minM, maxM, areas, land };
}

/** Header (areas, land) then the three planes; depths are floats and gzip to almost nothing. */
export function packSeaChart(chart: SeaChartInput): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32LE(chart.areas, 0);
  header.writeUInt32LE(chart.land, 4);
  const bytes = (plane: Uint8Array | Float32Array) =>
    Buffer.from(plane.buffer, plane.byteOffset, plane.byteLength);
  return Buffer.concat([header, bytes(chart.minM), bytes(chart.maxM), bytes(chart.kind)]);
}

export function unpackSeaChart(buf: Buffer, raster: CellRaster): SeaChartInput {
  const cells = raster.size * raster.size;
  if (buf.byteLength !== 8 + cells * 9) throw new Error('wrong size');
  const floats = (offset: number) =>
    new Float32Array(Uint8Array.from(buf.subarray(offset, offset + cells * 4)).buffer);
  return {
    areas: buf.readUInt32LE(0),
    land: buf.readUInt32LE(4),
    minM: floats(8),
    maxM: floats(8 + cells * 4),
    kind: Uint8Array.from(buf.subarray(8 + cells * 8)),
  };
}
