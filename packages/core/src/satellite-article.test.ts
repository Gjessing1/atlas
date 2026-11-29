import { describe, expect, it } from 'vitest';

import {
  isCosparId,
  pickSatelliteArticle,
  satelliteWikidataQueries,
  type WikidataSitelinkEntity,
} from './satellite-article.js';

const links = (...wikis: [string, string][]) =>
  Object.fromEntries(wikis.map(([site, title]) => [site, { site, title }]));

describe('satelliteWikidataQueries', () => {
  it('asks by NORAD number first, then by COSPAR designator', () => {
    expect(satelliteWikidataQueries(25544, '1998-067A')).toEqual([
      'haswbstatement:P377=25544',
      'haswbstatement:P247=1998-067A',
    ]);
  });

  it('never puts a malformed identifier into a query', () => {
    expect(satelliteWikidataQueries(0, 'ISS (ZARYA)')).toEqual([]);
    expect(satelliteWikidataQueries(25544, '')).toEqual(['haswbstatement:P377=25544']);
    expect(isCosparId('2026-123ABC')).toBe(true);
    expect(isCosparId('98-067A')).toBe(false);
  });
});

describe('pickSatelliteArticle', () => {
  // Measured 2026-11-29: NORAD 25544 is on both of these items.
  const iss: WikidataSitelinkEntity = {
    id: 'Q25271',
    sitelinks: links(
      ['enwiki', 'International Space Station'],
      ['nowiki', 'Den internasjonale romstasjonen'],
      ['dewiki', 'Internationale Raumstation'],
      ['commonswiki', 'Category:ISS'],
    ),
  };
  const zarya: WikidataSitelinkEntity = {
    id: 'Q331785',
    sitelinks: links(['enwiki', 'Zarya (ISS module)'], ['ruwiki', 'Заря (модуль МКС)']),
  };

  it('prefers the item more Wikipedias describe', () => {
    expect(pickSatelliteArticle([zarya, iss], ['en'])).toEqual({
      item: 'Q25271',
      language: 'en',
      title: 'International Space Station',
    });
  });

  it('walks the reader’s languages in order', () => {
    expect(pickSatelliteArticle([iss], ['no', 'en'])?.title).toBe(
      'Den internasjonale romstasjonen',
    );
  });

  it('falls to the next item rather than to a language the reader did not ask for', () => {
    expect(pickSatelliteArticle([iss, zarya], ['ru'])?.title).toBe('Заря (модуль МКС)');
    expect(pickSatelliteArticle([zarya], ['no'])).toBeNull();
  });

  it('does not count Commons or Wikivoyage as a Wikipedia', () => {
    const commonsOnly: WikidataSitelinkEntity = {
      id: 'Q1',
      sitelinks: links(['commonswiki', 'Category:X'], ['enwikivoyage', 'X']),
    };
    expect(pickSatelliteArticle([commonsOnly], ['en', 'commons'])).toBeNull();
  });

  it('has nothing to say about an object with no item', () => {
    expect(pickSatelliteArticle([], ['en'])).toBeNull();
  });
});
