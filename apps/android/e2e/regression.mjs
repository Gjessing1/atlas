#!/usr/bin/env node
/**
 * Run the device regression's scenarios against an installed release candidate, each from its own
 * fresh app, and report every one of them. Normally started by `run-regression.sh`, which owns the
 * emulator and the fixture backend.
 *
 *   regression.mjs                   every scenario: what a publish requires
 *   regression.mjs --only road,poi   just these, to look into a failure
 *   regression.mjs --list            their names
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  ARTIFACTS_ROOT,
  prepareDevice,
  saveArtifacts,
  shell,
  startScenario,
  windowReads,
} from './device.mjs';
import { FIXTURE_ORIGIN, ORIGIN, SCENARIOS } from './scenarios.mjs';
import { seedLibrary } from './seed.mjs';
import { selectScenarios } from './select.mjs';

const say = (line) => console.log(`Android regression: ${line}`);

/** One scenario from a cleared app to its verdict; never throws. */
async function runScenario({ name, seed, live, server = FIXTURE_ORIGIN, run }, database) {
  const started = Date.now();
  let since;
  let ready = false;
  try {
    const ids = await seedLibrary(database, { ...seed, server: live ? null : server });
    since = await startScenario({ name, database, position: ORIGIN });
    ready = true;
    await run(ids);
    return { name, status: 'passed', seconds: (Date.now() - started) / 1000 };
  } catch (error) {
    const seconds = (Date.now() - started) / 1000;
    let crashes = [];
    try {
      crashes = saveArtifacts(error, since);
    } catch (artifactError) {
      console.error(`Could not save failure artifacts: ${artifactError.message}`);
    }
    console.error(error.stack ?? error);
    return { name, status: 'failed', seconds, error: error.message, crashes, started: ready };
  }
}

function report(results, partial) {
  mkdirSync(ARTIFACTS_ROOT, { recursive: true });
  writeFileSync(join(ARTIFACTS_ROOT, 'results.json'), `${JSON.stringify(results, null, 2)}\n`);
  say('results');
  for (const { name, status, seconds, error, crashes } of results) {
    const time = seconds === undefined ? '' : `${seconds.toFixed(0)} s`;
    console.log(`  ${status.padEnd(8)} ${name.padEnd(14)} ${time}`);
    if (!error) continue;
    console.log(`           ${error.split('\n')[0].slice(0, 300)}`);
    if (crashes?.length > 0) console.log(`           logcat: ${crashes[0].slice(0, 300)}`);
    console.log(`           ${join(ARTIFACTS_ROOT, name)}`);
  }
  const failed = results.filter(({ status }) => status === 'failed').map(({ name }) => name);
  const passed = results.filter(({ status }) => status === 'passed').length;
  say(`${passed} of ${results.length} scenarios passed`);
  if (failed.length > 0) say(`rerun the failed ones alone with --only ${failed.join(',')}`);
  else if (partial) say('a partial run: a publish still runs every scenario');
}

async function main() {
  const { selected, list } = selectScenarios(SCENARIOS, process.argv.slice(2));
  if (list) {
    for (const { name, about } of SCENARIOS) console.log(`${name.padEnd(14)} ${about}`);
    return;
  }
  rmSync(ARTIFACTS_ROOT, { recursive: true, force: true });
  const scratch = mkdtempSync(join(tmpdir(), 'atlas-regression-'));
  const results = [];
  try {
    await prepareDevice();
    let abandoned = false;
    for (const scenario of selected) {
      if (abandoned) {
        results.push({ name: scenario.name, status: 'not run' });
        continue;
      }
      say(`${scenario.name}: ${scenario.about}`);
      const result = await runScenario(scenario, join(scratch, 'atlas.db'));
      results.push(result);
      // An app or device that does not even start fails every scenario the same
      // way, a minute and a half at a time.
      abandoned = result.status === 'failed' && !result.started;
    }
    report(results, selected.length < SCENARIOS.length);
    if (results.some(({ status }) => status !== 'passed')) process.exitCode = 1;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
    for (const [reader, { count, ms }] of windowReads) {
      say(
        `${count} window reads by ${reader}, ${(ms / 1000).toFixed(0)} s in all (${(ms / count / 1000).toFixed(2)} s each)`,
      );
    }
    try {
      shell('settings', 'put', 'system', 'user_rotation', '0');
    } catch {
      // The emulator may have stopped; the original failure is more useful.
    }
  }
}

try {
  await main();
} catch (error) {
  console.error(error.stack ?? error);
  process.exitCode = 1;
}
