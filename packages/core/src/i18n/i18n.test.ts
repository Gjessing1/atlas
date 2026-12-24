import { afterEach, describe, expect, it } from 'vitest';

import {
  compassLetters,
  isLanguageChoice,
  languageTag,
  resolveLanguage,
  setLanguage,
  tr,
  trData,
  trn,
} from './index.js';
import { NB } from './nb.js';

afterEach(() => setLanguage('en'));

describe('resolveLanguage', () => {
  it('gives every written Norwegian bokmål and everyone else English', () => {
    for (const locale of ['nb-NO', 'nb_NO', 'nn', 'no', 'NB-no']) {
      expect(resolveLanguage('system', locale)).toBe('nb');
    }
    for (const locale of ['en-US', 'sv-SE', 'nl', 'nbx', '']) {
      expect(resolveLanguage('system', locale)).toBe('en');
    }
  });

  it('lets a choice outrank the device', () => {
    expect(resolveLanguage('en', 'nb-NO')).toBe('en');
    expect(resolveLanguage('nb', 'en-US')).toBe('nb');
  });

  it('knows a saved choice from anything else', () => {
    expect(['system', 'en', 'nb'].every(isLanguageChoice)).toBe(true);
    expect([null, '', 'no', 'de'].some(isLanguageChoice)).toBe(false);
  });
});

describe('tr', () => {
  it('shows the English text itself, without the note that tells two meanings apart', () => {
    expect(tr('Save')).toBe('Save');
    expect(tr('Low||tide')).toBe('Low');
    expect(tr('{n} of {total}', { n: 1, total: 3 })).toBe('1 of 3');
  });

  it('takes the text from the dictionary, and English where it has none', () => {
    setLanguage('nb', { 'Steer {bearing}': 'Styr {bearing}' });
    expect(tr('Steer {bearing}', { bearing: '047' })).toBe('Styr 047');
    expect(tr('Low||tide')).toBe('Low');
  });

  it('never reads a parameter as a pattern', () => {
    expect(tr('To {name}', { name: '$& {name}' })).toBe('To $& {name}');
  });

  it('counts one apart from the rest', () => {
    const stops = (n: number) => trn(n, '{n} stop', '{n} stops');
    expect([stops(0), stops(1), stops(2)]).toEqual(['0 stops', '1 stop', '2 stops']);
  });
});

describe('Norwegian', () => {
  it('translates data it knows and leaves the rest alone', () => {
    setLanguage('nb', NB);
    expect(trData('Hillshade')).toBe('Relieffskygge');
    expect(trData('Fast food')).toBe('Hurtigmat');
    expect(trData('Galdhøpiggen')).toBe('Galdhøpiggen');
    expect(tr('Low||tide')).toBe('Lavvann');
    expect(tr('Low||avalanche')).toBe('Liten');
    expect(languageTag()).toBe('nb-NO');
  });

  it('writes east as Ø and west as V', () => {
    expect(compassLetters('ENE')).toBe('ENE');
    setLanguage('nb', NB);
    expect(['N', 'ENE', 'SW', 'NNW'].map(compassLetters)).toEqual(['N', 'ØNØ', 'SV', 'NNV']);
  });
});
