import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { setLanguage } from './i18n/index.js';
import { ICON_NB } from './i18n/nb-icons.js';
import { NB } from './i18n/nb.js';
import { LUCIDE_ICONS } from './lucide-icons.js';
import { seaMarkIdentify } from './sea/marks.js';
import { roadConditionWords, serverText } from './serverSentences.js';

describe('texts the server puts together', () => {
  beforeEach(() => setLanguage('nb', NB));
  afterEach(() => setLanguage('en'));

  it('says the tide in Norwegian', () => {
    expect(serverText('Rising until 22:21')).toBe('Stiger til 22:21');
    expect(serverText('Wed 22:21 · 162 cm')).toBe('ons. 22:21 · 162 cm');
    expect(serverText('Above chart datum, predicted from Oslo')).toBe(
      'Over sjøkartnull, beregnet fra Oslo',
    );
  });

  it('says what the server wrote about a light or a mark', () => {
    expect(serverText('red–white')).toBe('rød–hvit');
    expect(serverText('White 5.5 nm, green 4 nm')).toBe('Hvit 5.5 nm, grønn 4 nm');
    const p = {
      kind: 'light',
      name: 'Dyna',
      type: 'sector light',
      character: 'Oc(2) WRG 8s',
      words: 'english',
    };
    const card = seaMarkIdentify(p)!;
    expect(card.title).toMatch(/^Dyna · (?!sector)/);
    expect(card.properties['In words']).not.toMatch(/english|every/);
  });

  it('says a road surface', () => {
    expect(roadConditionWords('slushOnRoad')).toBe('slaps på veien');
    expect(roadConditionWords('someNewWord')).toBe('some new word');
  });

  it('leaves alone what it does not know, and everything in English', () => {
    expect(serverText('Skred i 1998')).toBe('Skred i 1998');
    setLanguage('en');
    expect(serverText('Rising until 22:21')).toBe('Rising until 22:21');
  });

  it('has a Norwegian name for every icon and icon group', () => {
    const words = LUCIDE_ICONS.flatMap(({ label, category }) => [label, category]);
    expect(words.filter((word) => !(`${word}||icon` in ICON_NB))).toEqual([]);
  });
});
