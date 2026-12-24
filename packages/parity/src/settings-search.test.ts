import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/** The entries read as source, so this package needs no dependency on the one it checks. */
const entries = readFileSync(join(repoRoot, 'packages/core/src/settings-search.ts'), 'utf8')
  .split(/^ {2}\{$/m)
  .slice(1)
  .map((block) => ({
    id: /^ {4}id: '([^']+)'/m.exec(block)![1]!,
    only: /^ {4}only: '(web|android)'/m.exec(block)?.[1],
    at: /^ {4}at: '([^']+)'/m.exec(block)?.[1],
  }));

const source = (dir: string): string =>
  readdirSync(join(repoRoot, dir), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx') && !file.endsWith('.test.tsx'))
    .map((file) => readFileSync(join(repoRoot, dir, file), 'utf8'))
    .join('\n');

const CLIENTS = [
  { name: 'web', dir: 'apps/web/src', marker: /data-setting="([^"]+)"/g },
  { name: 'android', dir: 'apps/android/src', marker: /<SettingAnchor id="([^"]+)"/g },
] as const;

/**
 * A search hit whose control has lost its mark opens the section and points at nothing, which
 * looks like a search that does not work and fails no other test.
 */
describe('settings search', () => {
  it('reads the list', () => {
    expect(entries.length).toBeGreaterThan(30);
  });

  for (const { name, dir, marker } of CLIENTS) {
    // `apps/android` is not in the docker build context, so it is checked only where it exists.
    it.skipIf(!existsSync(join(repoRoot, dir)))(`has every entry on a control in ${name}`, () => {
      const code = source(dir);
      const marked = [...code.matchAll(marker)].map((match) => match[1]!).sort();
      const wanted = entries
        .filter((entry) => !entry.at && (entry.only ?? name) === name)
        .map((entry) => entry.id)
        .sort();
      expect(marked).toEqual(wanted);
      expect(code).toContain('layerSettingId(meta.id)');
      expect(code).toContain('profileSettingId(profile.id)');
    });
  }
});
