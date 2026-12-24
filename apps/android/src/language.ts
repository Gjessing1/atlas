import {
  isLanguageChoice,
  resolveLanguage,
  setLanguage,
  type LanguageChoice,
} from '@atlas/core/i18n';
import { NB } from '@atlas/core/i18n/nb';
import { File, Paths } from 'expo-file-system';

import { deviceLanguage } from './deviceLanguage';

/**
 * The interface language, set as this module loads. `index.ts` imports it before anything that
 * holds text, because constant tables are translated once, as they are built. A small file and
 * not a setting: the database opens long after that, and settings sync while this is the phone's.
 */
const choiceFile = () => new File(Paths.document, 'language');

export function savedLanguageChoice(): LanguageChoice {
  try {
    const file = choiceFile();
    const saved = file.exists ? file.textSync().trim() : '';
    return isLanguageChoice(saved) ? saved : 'system';
  } catch {
    return 'system';
  }
}

export function saveLanguageChoice(choice: LanguageChoice): void {
  try {
    choiceFile().write(choice);
  } catch (err) {
    console.warn('saving the language failed', err);
  }
}

if (resolveLanguage(savedLanguageChoice(), deviceLanguage()) === 'nb') setLanguage('nb', NB);
