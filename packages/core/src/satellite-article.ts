/**
 * Which Wikipedia article, if any, is *about* a tracked object in orbit.
 *
 * The place card finds its article by a geosearch around the tapped point,
 * which means nothing for a satellite: it is over a different country every
 * few minutes. So the lookup goes through the object's identity instead —
 * Wikidata records the catalogue numbers as statements, `P377` for the NORAD
 * satellite catalogue number and `P247` for the COSPAR international
 * designator — and from the item to its Wikipedia sitelinks.
 *
 * Never by name. CelesTrak writes "ISS (ZARYA)" and "CSS (TIANHE)", which are
 * not article titles anywhere, and a fuzzy match on a catalogue name is how a
 * weather satellite ends up described by the article on a Greek letter. Most
 * of the catalogue has no item and no article at all, and "no article" is the
 * correct, common answer — the card then shows its orbital facts alone.
 */

/** NORAD catalogue numbers: positive integers, past five digits since 2026. */
export function isNoradId(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0 && value < 1e9;
}

/** A COSPAR designator as CelesTrak writes it: launch year, launch number, piece. */
export function isCosparId(value: string): boolean {
  return /^\d{4}-\d{3}[A-Z]{1,3}$/.test(value);
}

/**
 * The Wikidata full-text queries that find an object's items, most specific
 * first. `haswbstatement` matches a statement's exact value, so this is an
 * identity lookup through the search index rather than a text search.
 */
export function satelliteWikidataQueries(noradId: number, cosparId?: string): string[] {
  const queries: string[] = [];
  if (isNoradId(noradId)) queries.push(`haswbstatement:P377=${noradId}`);
  if (cosparId && isCosparId(cosparId)) queries.push(`haswbstatement:P247=${cosparId}`);
  return queries;
}

/** The part of a `wbgetentities&props=sitelinks` entity used here. */
export interface WikidataSitelinkEntity {
  id?: string;
  sitelinks?: Record<string, { site?: string; title?: string } | undefined>;
}

export interface SatelliteArticleChoice {
  /** The Wikidata item the article belongs to ("Q25271"). */
  item: string;
  language: string;
  title: string;
}

/**
 * The article to show for an object, or null.
 *
 * One catalogue number can belong to more than one item — 25544 is both the
 * International Space Station and Zarya, the module that carried the number
 * up — so items are ranked by how many Wikipedias describe them, the
 * plainest measure of which subject a reader means. Within the winning order,
 * the first item with an article in one of the reader's languages wins; an
 * article only in some other language is not offered, because a card in a
 * language the reader did not ask for is a near miss, not an answer.
 */
export function pickSatelliteArticle(
  entities: readonly WikidataSitelinkEntity[],
  languages: readonly string[],
): SatelliteArticleChoice | null {
  const isWikipedia = (site: string) => /^[a-z_]+wiki$/.test(site) && !NOT_WIKIPEDIA.has(site);
  const wikis = (entity: WikidataSitelinkEntity) =>
    Object.keys(entity.sitelinks ?? {}).filter(isWikipedia).length;
  const ranked = entities
    .filter((entity) => typeof entity.id === 'string' && /^Q\d+$/.test(entity.id))
    .sort((a, b) => wikis(b) - wikis(a) || a.id!.localeCompare(b.id!, 'en', { numeric: true }));
  for (const entity of ranked) {
    for (const language of languages) {
      const site = `${language.replace(/-/g, '_')}wiki`;
      const title = isWikipedia(site) ? entity.sitelinks?.[site]?.title : undefined;
      if (title) return { item: entity.id!, language, title };
    }
  }
  return null;
}

/**
 * Wikimedia projects whose Wikidata site id also ends in `wiki` but which are
 * not a language edition of Wikipedia — a Commons category is not an article.
 */
const NOT_WIKIPEDIA = new Set([
  'commonswiki',
  'specieswiki',
  'metawiki',
  'wikidatawiki',
  'sourceswiki',
  'mediawikiwiki',
  'incubatorwiki',
  'outreachwiki',
  'wikimaniawiki',
  'foundationwiki',
  'wikifunctionswiki',
]);
