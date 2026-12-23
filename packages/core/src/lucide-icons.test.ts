import { describe, expect, it } from 'vitest';
import {
  isLucideIconId,
  LUCIDE_GLYPHS,
  LUCIDE_ICONS,
  lucideIconSections,
  recentLucideIcons,
  searchLucideIcons,
  storedIcon,
  storedIconLabel,
} from './lucide-icons.js';

const ARGS: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };

/**
 * Null for valid path data, else what is wrong. react-native-svg throws on a
 * malformed path and takes the whole app down, so none may be baked in.
 */
function pathError(path: string): string | null {
  if (!path.startsWith('M')) return 'does not start with M';
  for (const [, command, body] of path.matchAll(/([a-zA-Z])([^a-zA-Z]*)/g)) {
    const arity = ARGS[command!.toLowerCase()];
    if (arity === undefined) return `unknown command ${command}`;
    // Arc flags may be written without separators: "a1 1 0 012 2".
    const number = '[\\s,]*(-?(?:\\d+\\.?\\d*|\\.\\d+))';
    const flag = '[\\s,]*([01])';
    const one =
      arity === 7 ? number.repeat(3) + flag.repeat(2) + number.repeat(2) : number.repeat(arity);
    const count = arity === 0 ? '' : '+';
    if (!new RegExp(`^(?:${one})${count}[\\s,]*$`).test(body!)) return `${command}${body}`;
  }
  return null;
}

describe('Lucide icons', () => {
  it('bakes only well-formed paths, under unique ids', () => {
    expect(LUCIDE_ICONS.filter((icon) => pathError(icon.path)).map((icon) => icon.id)).toEqual([]);
    expect(Object.entries(LUCIDE_GLYPHS).filter(([, path]) => pathError(path))).toEqual([]);
    expect(new Set(LUCIDE_ICONS.map((icon) => icon.id)).size).toBe(LUCIDE_ICONS.length);
    expect(pathError('M15 2l1v-8')).toBe('l1');
  });

  it('finds icons by label or keyword, every word counting', () => {
    expect(searchLucideIcons('home').map((icon) => icon.id)).toContain('house');
    expect(searchLucideIcons('  Parking ').map((icon) => icon.id)).toContain('square-letter-p');
    expect(searchLucideIcons('tent')[0]!.id).toBe('tent');
    expect(searchLucideIcons('home zebra')).toEqual([]);
    expect(searchLucideIcons('')).toBe(LUCIDE_ICONS);
    expect(isLucideIconId('rocket')).toBe(false);
  });
});

describe('stored icons', () => {
  it('tells a Lucide id from an emoji, and draws an unknown id as a pin', () => {
    expect(storedIcon('mountain')).toEqual({ lucide: 'mountain' });
    expect(storedIcon('🏔️')).toEqual({ emoji: '🏔️' });
    expect(storedIcon('icon-from-a-newer-version')).toEqual({ lucide: 'map-pin' });
    expect(storedIcon('')).toEqual({ lucide: 'map-pin' });
    expect(storedIconLabel('square-letter-p')).toBe('Parking');
  });

  it('leads a picker with the icons last put to use, then every icon by category', () => {
    const recent = recentLucideIcons([
      { icon: 'fish', updatedAt: 1 },
      { icon: 'tent', updatedAt: 3 },
      { icon: '⭐', updatedAt: 4 },
      { icon: null, updatedAt: 5 },
      { icon: 'fish', updatedAt: 2 },
    ]);
    expect(recent).toEqual(['tent', 'fish']);
    const sections = lucideIconSections('', recent);
    expect(sections[0]).toMatchObject({ title: 'Recently used' });
    expect(sections.slice(1).flatMap(({ icons }) => icons)).toHaveLength(LUCIDE_ICONS.length);
    expect(lucideIconSections('tent')).toMatchObject([{ title: null }]);
    expect(lucideIconSections('zebra crossing')).toEqual([]);
  });

  it('finds the cabin, hunting and berry icons by the words people use', () => {
    for (const word of ['hytte', 'jakt', 'sopp', 'ski'])
      expect(searchLucideIcons(word), word).not.toEqual([]);
  });
});
