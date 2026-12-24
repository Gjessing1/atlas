import { setLanguage } from '@atlas/core';
import { NB } from '@atlas/core/i18n/nb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { maneuverActionText, shortManeuverText } from './instructions.js';

beforeAll(() => setLanguage('nb', NB));
afterAll(() => setLanguage('en'));

/** Sentences as Valhalla writes them in `nb-NO`. */
describe('Norwegian directions on the banner', () => {
  it('counts the roundabout exit and names the road', () => {
    const text = 'Kjør inn i rundkjøringen og ta 2. avkjørsel inn på 162/Ring 1.';
    expect(shortManeuverText({ text, exitNumber: 2 })).toBe('2. avkjørsel inn på 162/Ring 1');
    expect(shortManeuverText({ text })).toBe('2. avkjørsel inn på 162/Ring 1');
  });

  it('drops what follows the first sentence, but not after an ordinal or a name', () => {
    expect(
      shortManeuverText({ text: 'Ta til venstre inn på E 18/Ring 1. Fortsett på E 18.' }),
    ).toBe('Ta til venstre inn på E 18/Ring 1');
    expect(shortManeuverText({ text: 'Ta til høyre inn på St. Olavs gate.' })).toBe(
      'Ta til høyre inn på St. Olavs gate',
    );
  });

  it('leaves the signed places to the sign below, and keeps the turn', () => {
    expect(
      shortManeuverText({
        text: 'Ta til høyre mot E 18/Kristiansand.',
        exitSign: { toward: ['E 18', 'Kristiansand'] },
      }),
    ).toBe('Ta til høyre');
  });

  it.each([
    ['Ta til venstre inn på Toftes gate.', 'Toftes gate', 'Ta til venstre'],
    ['Hold til høyre for å holde deg på Sandakerveien.', 'Sandakerveien', 'Hold til høyre'],
    ['Hold til høyre for å ta Sandakerveien.', 'Sandakerveien', 'Hold til høyre'],
    ['Kjør ut av rundkjøringen og inn på Vækerøveien.', 'Vækerøveien', 'Kjør ut av rundkjøringen'],
    ['Destinasjonen er til høyre.', undefined, 'Destinasjonen er til høyre'],
  ])('%s', (text, streetName, action) => {
    expect(maneuverActionText({ text, ...(streetName ? { streetName } : {}) })).toBe(action);
  });
});
