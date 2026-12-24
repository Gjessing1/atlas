/**
 * Asks a depth archive about places whose answer is known, with the code the
 * apps use. Exits with an error when one is wrong, so it is never published.
 *
 *   node check-depth.mjs <archive>                 the known places
 *   node check-depth.mjs <archive> <lat> <lng> …   print what it says there
 *
 * Run `npm run build:packages` first.
 */
import { open } from 'node:fs/promises';
import { parseDepthDates, depthDatesLabel } from '@atlas/core';
import { depthAt, tileDepthSource } from '@atlas/navigation';
import { PMTiles } from 'pmtiles';

const [archive, ...places] = process.argv.slice(2);
const file = await open(archive, 'r');
const tiles = new PMTiles({
  getKey: () => archive,
  async getBytes(offset, length) {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await file.read(buffer, 0, length, offset);
    return { data: buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + bytesRead) };
  },
});
const source = tileDepthSource(async (z, x, y) => {
  const tile = await tiles.getZxy(z, x, y);
  return tile ? new Uint8Array(tile.data) : null;
});
const ask = async (lat, lng) => {
  const at = { lat, lng };
  const pad = 0.002;
  return depthAt(
    at,
    await source.near({
      sw: { lat: lat - pad, lng: lng - 2 * pad },
      ne: { lat: lat + pad, lng: lng + 2 * pad },
    }),
    100,
  );
};
const describe = ({ area, danger, survey, points }) =>
  `${area ? `${area.kind} ${area.minM ?? ''}–${area.maxM ?? ''}` : 'no data'}${danger ? ' danger' : ''}` +
  ` zone ${survey ?? '-'} | ${points
    .slice(0, 5)
    .map((p) => `${p.kind} ${p.depthM ?? '?'} @${Math.round(p.distanceM)}m`)
    .join(', ')}`;

const dates = parseDepthDates(await tiles.getMetadata());
let wrong = dates ? 0 : 1;
console.log(dates ? depthDatesLabel(dates) : 'the archive does not say how old it is');

if (places.length > 0) {
  for (let i = 0; i + 1 < places.length; i += 2) {
    const [lat, lng] = [Number(places[i]), Number(places[i + 1])];
    console.log(lat, lng, describe(await ask(lat, lng)));
  }
} else {
  const deeperThan =
    (metres) =>
    ({ area }) =>
      area?.kind === 'depth' && area.minM >= metres;
  // Beside each: what EMODnet's sea-floor model says there (rest.emodnet-bathymetry.eu, 2026-12-24).
  const known = [
    ['the deep of Sognefjorden', 61.14, 5.9, deeperThan(1000)], // 1266 m
    ['the shelf west of Bergen', 60.0, 4.5, deeperThan(200)], // 258 m
    ['the Barents Sea', 71.5, 25.8, deeperThan(200)], // 286 m
    ['Byfjorden at Bergen', 60.4, 5.3, deeperThan(50)], // 73 m
    ['the outer Oslofjord', 59.3, 10.6, deeperThan(50)], // 70 m
    ['Oslo harbour', 59.9, 10.752, ({ area }) => area?.kind === 'depth' && area.maxM < 30],
    ['Oslo city, on land', 59.915, 10.745, ({ area }) => !area || area.kind === 'land'],
    ['Sweden, outside the data', 58.9, 11.2, ({ area }) => !area],
  ];
  for (const [name, lat, lng, right] of known) {
    const here = await ask(lat, lng);
    const fine = right(here);
    if (!fine) wrong += 1;
    console.log(`${fine ? 'ok   ' : 'WRONG'} ${name}: ${describe(here)}`);
  }
}
await file.close();
process.exit(wrong ? 1 : 0);
