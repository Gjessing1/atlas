import assert from 'node:assert/strict';
import { setTimeout } from 'node:timers/promises';

const [, , expectedSha, origin, mode] = process.argv;
assert.match(expectedSha ?? '', /^[0-9a-f]{40}$/, 'pass the full deployed commit SHA');
const base = new URL(origin);

function get(path, headers) {
  return fetch(new URL(path, base), {
    headers: { 'cache-control': 'no-cache', ...headers },
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
}

async function getJson(path) {
  const response = await get(path);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`${path} answered HTTP ${response.status}`);
  }
  return response.json();
}

async function verifyHealth() {
  let lastFailure;
  for (let attempt = 0; attempt < 15; attempt += 1) {
    try {
      const health = await getJson('/api/health');
      assert.equal(health.status, 'ok', '/api/health status');
      assert.equal(
        health.gitSha,
        expectedSha,
        `/api/health reports ${health.gitSha}, expected ${expectedSha}`,
      );
      console.log(`${base.origin}/api/health is serving ${expectedSha}`);
      return;
    } catch (error) {
      lastFailure = error;
      await setTimeout(1000);
    }
  }
  throw lastFailure;
}

async function verifyApk() {
  const metadata = await getJson('/api/app/version');
  const path = '/api/app/download';
  assert.equal(metadata.apkUrl, path, '/api/app/version APK URL');
  assert.ok(Number.isSafeInteger(metadata.bytes) && metadata.bytes >= 4, 'invalid APK size');
  assert.match(metadata.sha256 ?? '', /^[a-f0-9]{64}$/, 'invalid APK SHA-256');

  // An APK is a ZIP. Check its header through the public download route without
  // transferring the full file on every deployment.
  const apk = await get(path, { range: 'bytes=0-3', 'accept-encoding': 'identity' });
  if (apk.status !== 206) {
    await apk.body?.cancel();
    throw new Error(`${path} Range request answered HTTP ${apk.status}, expected 206`);
  }
  try {
    assert.equal(apk.headers.get('content-type'), 'application/vnd.android.package-archive');
    assert.match(
      apk.headers.get('content-disposition') ?? '',
      /^attachment; filename=("?)[\w.-]+\.apk\1$/,
    );
    assert.equal(apk.headers.get('content-range'), `bytes 0-3/${metadata.bytes}`);
    assert.equal(
      Buffer.from(await apk.arrayBuffer()).toString('hex'),
      '504b0304',
      'APK ZIP header',
    );
  } catch (error) {
    throw new Error(`${path}: ${error.message}`, { cause: error });
  }
  console.log(`${base.origin} serves APK ${metadata.versionName} through ${path}`);
}

async function verifyStandShortlist() {
  const path = '/api/potential/hunt/radyr/spots';
  // Outside Norway, so this exercises the public POST contract without queued
  // derives or calls to the protection register during a deploy.
  const response = await fetch(new URL(path, base), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ bbox: [2, 48, 3, 49], areas: [] }),
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 200, `${path} POST status`);
  const result = await response.json();
  assert.equal(result.mode, 'stands', `${path} shortlist mode`);
  assert.deepEqual(result.spots, [], `${path} outside-Norway shortlist`);
}

async function verifyLakeLookup() {
  // Outside the register's coverage, so this only exercises Atlas's route.
  const path = '/api/potential/lake?lat=48&lng=2';
  assert.deepEqual(await getJson(path), { lake: null }, 'outside-Norway lake lookup');
  const { layers } = await getJson('/api/layers');
  assert.equal(layers.find((layer) => layer.id === 'lake-depth')?.vectorFeatures, true);
}

async function verifyShoreConditions() {
  const { tides } = await getJson('/api/potential/shore/conditions?lat=59.35&lng=10.47');
  assert.ok(tides === null || tides.events.length >= 2, 'invalid coastal tide events');
  const { layers } = await getJson('/api/potential/layers');
  assert.ok(
    layers.some(({ layer }) => layer === 'shore-fishing'),
    'missing shore fishing surface',
  );
}

try {
  await verifyHealth();
  await verifyStandShortlist();
  await verifyLakeLookup();
  await verifyShoreConditions();
  if (mode !== '--health-only') await verifyApk();
} catch (error) {
  console.error(`::error title=Atlas deploy smoke failed::${base.origin} ${error.message}`);
  process.exitCode = 1;
}
