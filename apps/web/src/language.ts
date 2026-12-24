import {
  isLanguageChoice,
  resolveLanguage,
  setLanguage,
  type LanguageChoice,
} from '@atlas/core/i18n';

const KEY = 'atlas.language';

export function savedLanguageChoice(): LanguageChoice {
  try {
    const saved = localStorage.getItem(KEY);
    return isLanguageChoice(saved) ? saved : 'system';
  } catch {
    return 'system';
  }
}

export function saveLanguageChoice(choice: LanguageChoice): void {
  try {
    localStorage.setItem(KEY, choice);
  } catch {
    // Storage is blocked: the choice cannot outlive this page.
  }
}

/** Before the app is imported: its constant tables are translated once, as they are built. */
export async function startLanguage(): Promise<void> {
  const language = resolveLanguage(savedLanguageChoice(), navigator.language);
  if (language === 'nb') {
    try {
      const { NB } = await import('@atlas/core/i18n/nb');
      setLanguage('nb', NB);
    } catch (err) {
      console.error('Norwegian texts did not load; showing English', err);
      return;
    }
  }
  document.documentElement.lang = language;
}
