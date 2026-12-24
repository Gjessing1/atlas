/** Icons the user can put on their own things, and the glyphs of the app's own controls. */

import { tr, trData } from './i18n/index.js';
import { LUCIDE_GLYPHS, LUCIDE_ICONS as SHIPPED_ICONS } from './lucide-icons.generated.js';

export { LUCIDE_GLYPHS };
export type LucideGlyphId = keyof typeof LUCIDE_GLYPHS;
export type LucideIconId = (typeof SHIPPED_ICONS)[number]['id'];
export interface LucideIcon {
  id: LucideIconId;
  label: string;
  category: string;
  keywords: string;
  path: string;
}

/** `||icon` keeps an icon's name apart from the same word elsewhere, such as Sun for Sunday. */
const iconWord = (word: string): string => trData(`${word}||icon`).replace('||icon', '');

/** The icons a user can choose, named in the interface language. The keywords cover both. */
export const LUCIDE_ICONS: readonly LucideIcon[] = SHIPPED_ICONS.map((icon) => ({
  ...icon,
  label: iconWord(icon.label),
  category: iconWord(icon.category),
}));

const BY_ID: ReadonlyMap<string, LucideIcon> = new Map(LUCIDE_ICONS.map((icon) => [icon.id, icon]));

export const isLucideIconId = (value: unknown): value is LucideIconId =>
  typeof value === 'string' && BY_ID.has(value);

export const lucideIcon = (id: LucideIconId): LucideIcon => BY_ID.get(id)!;

/**
 * What a place's or folder's stored `icon` draws as. Places hold an emoji (every pin saved
 * before v0.303.0, and any import that brings one) or a Lucide id; the two cannot be confused,
 * since an id is plain ASCII. An id this build does not know comes from a newer one, so it
 * draws as a plain pin rather than as its own name.
 */
export type StoredIcon = { lucide: LucideIconId } | { emoji: string };

export function storedIcon(icon: string): StoredIcon {
  if (isLucideIconId(icon)) return { lucide: icon };
  return /^[\x20-\x7e]*$/.test(icon) ? { lucide: 'map-pin' } : { emoji: icon };
}

/** An icon's name for a label or screen reader; an emoji is its own name. */
export function storedIconLabel(icon: string): string {
  const stored = storedIcon(icon);
  return 'lucide' in stored ? lucideIcon(stored.lucide).label : stored.emoji;
}

/** How many recently used icons a picker leads with: two rows of six. */
export const RECENT_ICONS = 12;

/**
 * The Lucide icons already on the user's things, latest edit first. Read from the records
 * themselves, so it follows the account to every device without a setting of its own.
 */
export function recentLucideIcons(
  records: readonly { icon: string | null; updatedAt: number }[],
): LucideIconId[] {
  const ids = [...records]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .map(({ icon }) => icon)
    .filter(isLucideIconId);
  return [...new Set(ids)].slice(0, RECENT_ICONS);
}

export interface LucideIconSection {
  /** Null for search results, which need no heading. */
  title: string | null;
  icons: readonly LucideIcon[];
}

/** A picker's contents: the matches while searching, else recent icons and then each category. */
export function lucideIconSections(
  query: string,
  recent: readonly LucideIconId[] = [],
): LucideIconSection[] {
  if (query.trim()) {
    const icons = searchLucideIcons(query);
    return icons.length > 0 ? [{ title: null, icons }] : [];
  }
  const sections = new Map<string, LucideIcon[]>();
  for (const icon of LUCIDE_ICONS) {
    const section = sections.get(icon.category);
    if (section) section.push(icon);
    else sections.set(icon.category, [icon]);
  }
  return [
    ...(recent.length > 0 ? [{ title: tr('Recently used'), icons: recent.map(lucideIcon) }] : []),
    ...[...sections].map(([title, icons]) => ({ title, icons })),
  ];
}

/**
 * Icons matching every typed word, by label or Lucide's own keywords. One where a word merely
 * occurs inside another (`tent` in a flag's `content`) comes after the rest.
 */
export function searchLucideIcons(query: string): readonly LucideIcon[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return LUCIDE_ICONS;
  const starts: LucideIcon[] = [];
  const inside: LucideIcon[] = [];
  for (const icon of LUCIDE_ICONS) {
    const text = ` ${icon.label.toLowerCase()} ${icon.keywords}`;
    if (words.every((word) => text.includes(` ${word}`))) starts.push(icon);
    else if (words.every((word) => text.includes(word))) inside.push(icon);
  }
  return [...starts, ...inside];
}
