/**
 * How well the lake model finds the depth a species keeps to, in lakes whose survey it cannot see.
 *
 *   node scripts/lake-validation/collect.mjs <development|holdout|small> <k> <of>   (then report.mjs)
 *
 * The survey is hidden, the real model runs on the elevation and the outline alone, and the depth it
 * could not see is kept beside its score. `split.json` keeps the lakes the model was tuned on
 * (`development`) apart from two sets that were not: lakes of every size in five regions (`holdout`), and
 * areas with a lake under 1 km² (`small`). Tune on the first and report the others: a set used for tuning is
 * spent, and a new one has to be drawn.
 *
 * It asks the public services for each cell once and keeps the answers in CACHE. Run two of them at
 * most. `CHECK=1` compares the scores with the model's own. Build first: it reads `dist/`.
 */
import { CASES } from './cases.mjs';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
const R = new URL('../../', import.meta.url).href;
const OUT = process.env.OUT ?? '/tmp/atlas-lake-validation';
const P = await import(R + 'packages/potential/dist/index.js');
const { cellRaster } = await import(R + 'backend/dist/potential/cells.js');
const { gatherInputs } = await import(R + 'backend/dist/potential/inputs.js');
const { lakeModel } = await import(R + 'backend/dist/potential/lake.js');
const [set, k, of] = [process.argv[2], +process.argv[3], +process.argv[4]];
const split = JSON.parse(readFileSync(new URL('split.json', import.meta.url)));
const cells = split[set].map((c) => c.cell ?? c).filter((_, i) => i % of === k);
mkdirSync(`${OUT}/${set}`, { recursive: true });
const ctx = {
  fetchImpl: (u, o) => fetch(u, o),
  cacheDir: process.env.CACHE ?? `${OUT}/cache`,
  userAgent: 'potential-check/1.0',
  record() {},
  log: { warn: (o, m) => console.error(m, String(o?.err ?? '').slice(0, 100)) },
};
const MARGIN = 33;
let bad = 0;
for (const [x, y] of cells) {
  const file = `${OUT}/${set}/${x}-${y}.json`;
  if (existsSync(file)) continue;
  const t0 = Date.now();
  try {
    const raster = cellRaster({ z: 11, x, y });
    const inputs = await gatherInputs(raster, { ...lakeModel.inputs }, ctx);
    const t1 = Date.now();
    const failed = inputs.records.filter((r) => !r.ok).map((r) => r.id);
    if (failed.length) {
      console.log(x, y, 'inputs failed', failed.join());
      if (++bad >= 3) process.exit(3);
      continue;
    }
    bad = 0;
    const now = Date.now();
    const truth = lakeModel.run(inputs, 'orret@spring', now).lakePlan;
    if (!truth?.depthM) {
      writeFileSync(file, '[]');
      console.log(x, y, 'no usable contours');
      continue;
    }
    const contours = inputs.depthContours.splice(0);
    const blind = lakeModel.run(inputs, 'orret@spring', now);
    const plan = blind.lakePlan,
      n = raster.size,
      own = plan.owner;
    if (plan.depthM) throw new Error('the survey was not hidden');
    const land = P.createMask(n, n, raster.cellSizeM);
    for (let i = 0; i < n * n; i++) land.data[i] = own[i] > 0 ? 0 : 1;
    const toLand = P.distanceToMask(land);
    const water = { ...land, data: land.data.map((v) => 1 - v) };
    const slope = P.fillNearest(
      P.nearshoreSlopePercent(inputs.terrain, water, { ringM: 60, spreadM: 60, shoreBandM: 30 }),
    );
    const bend = P.fillNearest(
      P.shorelineStructure(water, { radiusM: 120, shoreBandM: 30 }).curvature,
    );
    const at = [];
    for (let yy = MARGIN; yy < n - 32; yy += 2)
      for (let xx = MARGIN; xx < n - 32; xx += 2) {
        const i = yy * n + xx;
        const o = own[i];
        if (
          !o ||
          !truth.bodies[o - 1].charted ||
          !Number.isFinite(truth.depthM.data[i]) ||
          toLand.data[i] < 8 ||
          toLand.data[i] > 60
        )
          continue;
        at.push(i);
      }
    // The same arithmetic as the model, with one species' weights and depth band at a time.
    const grade = plan.bankGrade;
    const scores = CASES.map(([id, season]) => {
      const sp = P.fishSpecies(id),
        band = P.depthBandFor(sp, season),
        memo = new Map();
      const terms = blind.terms.flatMap((t) => {
        const weight = sp.lakeWeights[t.key];
        if (!weight) return [];
        if (t.key !== 'bank-depth') return [{ ...t, weight }];
        const grid = P.createGrid(n, n, raster.cellSizeM);
        for (let i = 0; i < n * n; i++) {
          const g = grade.data[i];
          if (!Number.isFinite(g)) continue;
          const q = Math.round(g * 500);
          let v = memo.get(q);
          if (v === undefined) memo.set(q, (v = P.bankDepthShare(q / 500, band)));
          grid.data[i] = v;
        }
        return [{ ...t, weight, grid }];
      });
      const raw = P.combine(terms);
      for (let i = 0; i < n * n; i++)
        if (!Number.isFinite(blind.score.data[i])) raw.data[i] = Number.NaN;
      return P.smoothWithinLakes(raw, own);
    });
    if (process.env.CHECK)
      for (const c of [1, 5, 17, 27]) {
        const real = P.smoothWithinLakes(lakeModel.run(inputs, CASES[c].join('@'), now).score, own);
        let d = 0;
        for (const i of at)
          d = Math.max(d, Math.abs((real.data[i] || 0) - (scores[c].data[i] || 0)));
        console.log(
          '  same as the model',
          CASES[c].join('@'),
          'max difference',
          d.toExponential(1),
        );
      }
    const lakes = new Map();
    const f3 = (v) => (Number.isFinite(v) ? +v.toFixed(4) : null);
    for (const i of at) {
      const o = own[i];
      if (!scores.every((s) => Number.isFinite(s.data[i]))) continue;
      let l = lakes.get(o);
      if (!l) {
        const b = plan.bodies[o - 1];
        lakes.set(o, (l = { key: b.key, name: b.name ?? null, rows: [] }));
      }
      l.rows.push([
        +toLand.data[i].toFixed(1),
        +truth.depthM.data[i].toFixed(2),
        f3(slope.data[i]),
        f3(bend.data[i]),
        f3(grade.data[i]),
        ...scores.map((s) => f3(s.data[i])),
      ]);
    }
    inputs.depthContours.push(...contours);
    writeFileSync(file, JSON.stringify([...lakes.values()].filter((l) => l.rows.length >= 60)));
    console.log(
      x,
      y,
      [...lakes.values()].map((l) => `${l.name}:${l.rows.length}`).join(' '),
      `inputs ${((t1 - t0) / 1000).toFixed(0)}s run ${((Date.now() - t1) / 1000).toFixed(0)}s`,
    );
  } catch (e) {
    console.log(x, y, 'ERR', e.message.slice(0, 140));
  }
}
