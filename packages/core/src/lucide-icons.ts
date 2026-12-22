/** Icons the user can put on their own things, and the glyphs of the app's own controls. */

import { LUCIDE_GLYPHS, LUCIDE_ICONS } from './lucide-icons.generated.js';

export { LUCIDE_GLYPHS, LUCIDE_ICONS };
export type LucideGlyphId = keyof typeof LUCIDE_GLYPHS;
export type LucideIcon = (typeof LUCIDE_ICONS)[number];
export type LucideIconId = LucideIcon['id'];

const BY_ID: ReadonlyMap<string, LucideIcon> = new Map(LUCIDE_ICONS.map((icon) => [icon.id, icon]));

export const isLucideIconId = (value: unknown): value is LucideIconId =>
  typeof value === 'string' && BY_ID.has(value);

export const lucideIcon = (id: LucideIconId): LucideIcon => BY_ID.get(id)!;

/** Icons matching every typed word, by label or Lucide's own keywords. */
export function searchLucideIcons(query: string): readonly LucideIcon[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return LUCIDE_ICONS;
  return LUCIDE_ICONS.filter(({ label, keywords }) => {
    const text = `${label.toLowerCase()} ${keywords}`;
    return words.every((word) => text.includes(word));
  });
}
