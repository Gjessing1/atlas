import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { loadBaseline, writeReport } from './screenshot-review-report.mjs';

const root = await mkdtemp(join(tmpdir(), 'atlas-report-test-'));
after(() => rm(root, { recursive: true, force: true }));

const screen = (name, sha256, size = 'phone') => ({
  id: `Map/${name}`,
  area: 'Map',
  screen: name,
  title: name,
  size,
  orientation: 'portrait',
  file: `Map/${name}-${size}-portrait.png`,
  width: 390,
  height: 844,
  sha256,
  settled: true,
});
const manifest = (platform, screens) => ({
  ...(platform === 'web' ? { platform } : {}),
  generatedAt: '2026-11-13T12:00:00.000Z',
  sizes: { phone: { size: '390x844', density: 160 } },
  screens,
  gaps: [],
});

test('labels changed, new and unchanged screens against the baseline', async () => {
  const before = join(root, 'before');
  const now = join(root, 'now');
  await writeReport(before, manifest('web', [screen('home', 'a'), screen('place', 'b')]));
  const baseline = await loadBaseline(before, { out: now, platform: 'web' });
  const current = manifest('web', [screen('home', 'a'), screen('place', 'c'), screen('menu', 'd')]);
  await writeReport(now, current, baseline);

  const written = JSON.parse(await readFile(join(now, 'manifest.json'), 'utf8'));
  assert.deepEqual(written.comparison.counts, { changed: 1, new: 1, unchanged: 1, unavailable: 0 });
  assert.deepEqual(
    written.screens.map((s) => s.comparison.status),
    ['unchanged', 'changed', 'new'],
  );
  const html = await readFile(join(now, 'index.html'), 'utf8');
  assert.match(html, /data-change="changed"/);
  assert.match(html, /id="changes" type="checkbox" checked/);
  const md = await readFile(join(now, 'REVIEW.md'), 'utf8');
  assert.match(md, /## Changed screens/);
  assert.match(md, /- \*\*changed:\*\* \[Map\/place-phone-portrait\.png\]/);
  assert.doesNotMatch(md, /- \*\*unchanged:\*\*/);
});

test('a report without --compare keeps its old shape', async () => {
  const out = join(root, 'plain');
  await writeReport(out, manifest('web', [screen('home', 'a')]));
  const written = JSON.parse(await readFile(join(out, 'manifest.json'), 'utf8'));
  assert.equal(written.comparison, undefined);
  assert.equal(written.screens[0].comparison, undefined);
  assert.doesNotMatch(await readFile(join(out, 'index.html'), 'utf8'), /id="changes"/);
});

test('refuses a baseline from the other platform or the output folder itself', async () => {
  const android = join(root, 'android');
  await writeReport(android, manifest('android', [screen('home', 'a')]));
  await assert.rejects(loadBaseline(android, { platform: 'web' }), /android review, not web/);
  await assert.rejects(loadBaseline(android, { out: android, platform: 'android' }), /different/);
  await assert.rejects(loadBaseline(join(root, 'missing'), { platform: 'web' }), /manifest\.json/);
});
