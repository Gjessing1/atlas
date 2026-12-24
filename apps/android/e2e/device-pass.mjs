/**
 * The record of a full device pass, so that a publish need not repeat it.
 *
 *   node device-pass.mjs source                     # prints what the record is tied to
 *   node device-pass.mjs record <apk> <source>      # after every scenario passed in one run
 *   node device-pass.mjs check <apk>                # exit 0 when that pass still stands
 *
 * It stands only for the same APK, byte for byte, built and tested from the same
 * committed source, and for a day: the live backend that some scenarios use moves on.
 * Anything else, a doubt included, means the regression runs.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const PASS_LASTS_MS = 24 * 3_600_000;
const FILE =
  process.env.ATLAS_DEVICE_PASS_FILE ?? join(homedir(), '.cache', 'atlas', 'device-pass.json');
const HERE = dirname(fileURLToPath(import.meta.url));

const git = (...args) => execFileSync('git', args, { cwd: HERE, encoding: 'utf8' }).trim();

/** The committed tree, or null when files differ from it: then no commit names what was tested. */
export function sourceNow() {
  // Untracked files count: a new module that is not added yet still ends up in the bundle.
  return git('status', '--porcelain') === '' ? git('rev-parse', 'HEAD^{tree}') : null;
}

export const apkHash = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');

/** Why a recorded pass does not stand for this publish, or null when it does. */
export function whyNot(pass, { apk, source, now }) {
  if (!pass) return 'no full pass is recorded';
  if (!source) return 'the worktree has uncommitted files';
  if (pass.apk !== apk) return 'the last full pass was on another APK';
  if (pass.source !== source) return 'the source has changed since the last full pass';
  const age = now - Date.parse(pass.at);
  if (!(age >= 0 && age <= PASS_LASTS_MS)) return 'the last full pass is more than a day old';
  return null;
}

function readPass() {
  try {
    return JSON.parse(readFileSync(FILE, 'utf8'));
  } catch {
    return null;
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [action, apk, startedFrom] = process.argv.slice(2);
  if (action === 'source') {
    console.log(sourceNow() ?? '');
  } else if (action === 'record') {
    // The same source before and after, or the run spanned a change.
    if (startedFrom && startedFrom === sourceNow()) {
      mkdirSync(dirname(FILE), { recursive: true });
      const pass = { apk: apkHash(apk), source: startedFrom, at: new Date().toISOString() };
      writeFileSync(FILE, `${JSON.stringify(pass)}\n`);
      console.log(
        'Android regression: full pass recorded; a publish of this APK can use it for a day',
      );
    }
  } else if (action === 'check') {
    const pass = readPass();
    const reason = whyNot(pass, { apk: apkHash(apk), source: sourceNow(), now: Date.now() });
    console.log(
      reason
        ? `Android regression: running it, because ${reason}`
        : `Android regression: every scenario passed on this APK and source at ${pass.at}; not repeated`,
    );
    process.exitCode = reason ? 1 : 0;
  } else {
    console.error('usage: device-pass.mjs source | record <apk> <source> | check <apk>');
    process.exitCode = 2;
  }
}
