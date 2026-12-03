import { type DescribeSignal } from '@atlas/potential';
import { readFile } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { signalsPath, type CellManifest } from './derive.js';
import type { Cell } from './cells.js';
import type { DeriveModel } from './models.js';

export { sampleCentre } from '@atlas/potential';

/** A cell's signal blob, or null when it has none (or the file is gone). */
export async function loadSignals(
  dataDir: string,
  model: DeriveModel,
  target: string,
  cell: Cell,
  manifest: CellManifest,
): Promise<Buffer | null> {
  if (!manifest.signals) return null;
  return readFile(signalsPath(dataDir, model, target, cell))
    .then((raw) => gunzipSync(raw))
    .catch(() => null);
}

export function signalDescription(model: DeriveModel, manifest: CellManifest): DescribeSignal {
  return (key, value) => model.describeSignal?.(key, value, manifest.target, manifest.derivedAt);
}
