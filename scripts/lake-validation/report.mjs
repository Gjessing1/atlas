/**
 * How much more often than chance the recommended water lies at the depth a species keeps to, per
 * species and season, and by region and kind of lake. Reads what `collect.mjs` kept.
 *
 *   node scripts/lake-validation/report.mjs <development|holdout|small>      (ALL=1 for every breakdown)
 *
 * Chance is the average of the water at the same distance from the bank in the same lake, so "close to
 * the bank" earns nothing. This tests depth. It says nothing about where fish are caught.
 */
import { CASES } from './cases.mjs';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
const R = new URL('../../', import.meta.url).href;
const OUT = process.env.OUT ?? '/tmp/atlas-lake-validation';
const P = await import(R + 'packages/potential/dist/index.js');
const set = process.argv[2] ?? 'holdout';
const split = JSON.parse(readFileSync(new URL('split.json', import.meta.url)));
const meta = new Map([...split.holdout, ...split.small].map((c) => [c.cell.join('-'), c]));
const lakes = readdirSync(`${OUT}/${set}`).flatMap((f) => {
  const m = meta.get(f.slice(0, -5));
  return JSON.parse(readFileSync(`${OUT}/${set}/${f}`)).map((l) => {
    const id = +String(l.key).split(/[^0-9]/)[0];
    const r = m?.lakes.find((q) => q.id === id || q.name === l.name) ?? m?.lakes[0];
    return { ...l, region: m?.region, km2: r?.km2, m: r?.m };
  });
});
function measure(rows, scoreAt, band) {
  const good = rows.map((r) => P.membership(r[1], band)),
    ring = {};
  rows.forEach((r, i) => (ring[Math.floor(r[0] / 10)] ??= []).push(good[i]));
  for (const k in ring) ring[k] = ring[k].reduce((a, b) => a + b) / ring[k].length;
  const extra = rows.map((r, i) => good[i] - ring[Math.floor(r[0] / 10)]);
  const N = Math.max(6, Math.floor(rows.length / 10));
  const top = rows
    .map((r, i) => [scoreAt(r), i])
    .sort((a, b) => b[0] - a[0])
    .slice(0, N)
    .map((q) => q[1]);
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  return {
    gain: mean(top.map((i) => extra[i])),
    top: mean(top.map((i) => good[i])),
    chance: mean(top.map((i) => ring[Math.floor(rows[i][0] / 10)])),
    best: mean([...extra].sort((a, b) => b - a).slice(0, N)),
  };
}
let seed = 1;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
function sum(ms) {
  // A lake where no water, or all of it, is at the right depth cannot tell a good model from a bad one.
  const u = ms.filter((m) => m.best > 0.05);
  if (u.length < 5) return { n: u.length };
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const g = u.map((m) => m.gain);
  const boot = Array.from({ length: 2000 }, () =>
    mean(g.map(() => g[Math.floor(rnd() * g.length)])),
  ).sort((a, b) => a - b);
  return {
    n: u.length,
    beats: Math.round(100 * mean(g.map((x) => +(x > 0)))),
    top: +(100 * mean(u.map((m) => m.top))).toFixed(0),
    chance: +(100 * mean(u.map((m) => m.chance))).toFixed(0),
    gain: +(100 * mean(g)).toFixed(1),
    lo: +(100 * boot[50]).toFixed(1),
    hi: +(100 * boot[1949]).toFixed(1),
    captured: Math.round((100 * mean(g)) / mean(u.map((m) => m.best))),
  };
}
const med = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
for (const l of lakes) {
  l.steep = med(l.rows.map((r) => r[2] ?? 0));
  l.shoal = med(l.rows.map((r) => r[1]));
}
const cut = {
  size: (l) =>
    l.km2 < 0.5
      ? '1 under 0.5 km²'
      : l.km2 < 2
        ? '2 0.5–2 km²'
        : l.km2 < 10
          ? '3 2–10 km²'
          : '4 over 10 km²',
  bank: (l) =>
    l.steep < 15 ? '1 gentle (<15 %)' : l.steep < 35 ? '2 middling (15–35 %)' : '3 steep (>35 %)',
  altitude: (l) => (l.m < 200 ? '1 under 200 m' : l.m < 600 ? '2 200–600 m' : '3 over 600 m'),
  region: (l) => l.region,
};
const show = (s) =>
  s.beats === undefined
    ? `n=${s.n} too few`
    : `n=${String(s.n).padStart(3)}  beats chance in ${s.beats}%  right depth ${s.top}% vs ${s.chance}% by chance  gain ${s.gain} [${s.lo}, ${s.hi}]  of possible ${s.captured}%`;
const res = {};
console.log(set, 'lakes', lakes.length);
CASES.forEach(([id, season], c) => {
  const band = P.depthBandFor(P.fishSpecies(id), season);
  for (const l of lakes) l.m_ = measure(l.rows, (r) => r[5 + c], band);
  const all = sum(lakes.map((l) => l.m_));
  const key = `${id}@${season}`;
  res[key] = { band: [band.peakMin, band.peakMax], all };
  console.log(key.padEnd(14), show(all));
  if (set === 'holdout')
    for (const [name, f] of Object.entries(cut)) {
      const by = {};
      for (const l of lakes) (by[f(l)] ??= []).push(l.m_);
      res[key][name] = Object.fromEntries(
        Object.keys(by)
          .sort()
          .map((g) => [g, sum(by[g])]),
      );
      if (process.env.ALL || ['orret@summer', 'roye@summer', 'roye@spring'].includes(key))
        for (const g of Object.keys(by).sort())
          console.log('     ', name.padEnd(9), g.padEnd(22), show(res[key][name][g]));
    }
});
writeFileSync(`${OUT}/result-${set}.json`, JSON.stringify(res, null, 1));
