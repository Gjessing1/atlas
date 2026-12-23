import { garminTypeLabel, garminTypeTag } from '@atlas/core';
import { includesTag, parseTagList, type FilterableRecord } from './collectionFilter.js';
import { libraryEditableTags } from './libraryViews.js';

/**
 * Tags as people read them.
 *
 * An imported Garmin activity carries its sport as Garmin spells it (`kayaking_v2`,
 * `skating_ws`), and those identifiers showed up as chips and suggestions beside the user's
 * own words. The stored tag stays as it is — Garmin matching, sport folders and every other
 * device read it — so only the label changes, and a word the user typed is never reworded.
 */

/** Suffixes only Garmin writes, so the tag reads as a sport even away from its activity. */
const GARMIN_SUFFIX = /_(?:ws|v\d+)$/;

/** How to show any tag of these records: Garmin's types by name, everything else verbatim. */
export function tagLabeller(records: readonly FilterableRecord[]): (tag: string) => string {
  const types = new Set<string>();
  const typed = new Set<string>();
  for (const { tags = [] } of records) {
    const type = garminTypeTag(tags);
    if (type) types.add(type);
    for (const tag of tags) if (tag !== type) typed.add(tag);
  }
  return (tag) => {
    // `hiking` is both a Garmin type and a word people type; once typed, it is theirs.
    const garmin = types.has(tag) && (tag.includes('_') || !typed.has(tag));
    return garmin || GARMIN_SUFFIX.test(tag) ? garminTypeLabel(tag) : tag;
  };
}

export interface TagOption {
  tag: string;
  label: string;
}

/**
 * The tag vocabulary of all saved records, by label. Two tags that read the same in any case
 * (`Hike` and `hike`) are one option, in the spelling met first.
 */
export function tagOptions(records: readonly FilterableRecord[]): TagOption[] {
  const labelOf = tagLabeller(records);
  const options = new Map<string, TagOption>();
  for (const record of records) {
    for (const raw of libraryEditableTags(record.tags ?? [])) {
      const tag = raw.trim();
      const label = labelOf(tag);
      const key = label.toLocaleLowerCase();
      if (tag && !options.has(key)) options.set(key, { tag, label });
    }
  }
  return [...options.values()].sort((a, b) => a.label.localeCompare(b.label));
}

/** The options plus tags just added to the item being edited, which no saved record has yet. */
export function withAssignedTags(
  options: readonly TagOption[],
  assigned: readonly string[],
  labelOf: (tag: string) => string,
): TagOption[] {
  const known = options.map(({ tag }) => tag);
  const added = assigned.filter((tag) => !includesTag(known, tag));
  return [...added.map((tag) => ({ tag, label: labelOf(tag) })), ...options];
}

/**
 * What the tag picker lists for the text typed into it: the options containing it, and the
 * tags it would create. A comma separates two, as it always has in the tag field. `named` is
 * what Enter assigns: each typed tag as it is stored, new or not.
 */
export function searchTagOptions(
  options: readonly TagOption[],
  query: string,
): { matches: TagOption[]; create: string[]; named: string[] } {
  const typed = libraryEditableTags(parseTagList(query.replace(/(^|,)\s*#/g, '$1')));
  const texts = typed.map((tag) => tag.toLocaleLowerCase());
  const matches = options.filter(
    ({ label }) =>
      texts.length === 0 || texts.some((text) => label.toLocaleLowerCase().includes(text)),
  );
  const named = typed.map(
    (text) => options.find(({ tag, label }) => includesTag([tag, label], text))?.tag ?? text,
  );
  const known = options.map(({ tag }) => tag);
  return { matches, create: named.filter((tag) => !includesTag(known, tag)), named };
}
