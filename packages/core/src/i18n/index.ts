/**
 * The interface language: English in the code, Norwegian from a dictionary.
 *
 * The English text *is* the key — `tr('Save')` reads as what it shows, tests assert on it, and a
 * text without a translation falls back to readable English rather than to a key name.
 *
 * **The language is fixed for the life of the page.** Both apps call {@link setLanguage} before
 * any other module loads (web: `main.tsx` imports the app afterwards; Android: first import of
 * `index.ts`), which is what lets `tr()` stand in constant tables and memoised values without
 * anything having to re-render. Changing the language therefore restarts the app.
 *
 * Reached through the `@atlas/core/i18n` subpath by that startup code: importing the package root
 * would evaluate the very tables the language must be set before.
 *
 * The backend never sets a language, so shared code running there answers in English.
 */

export type Language = 'en' | 'nb';

/** `system` follows the browser or the phone. */
export type LanguageChoice = 'system' | Language;

/** Each language under its own name, so a wrong choice can be found again. */
export const LANGUAGE_CHOICES: readonly LanguageChoice[] = ['system', 'en', 'nb'];
export const LANGUAGE_NAMES: Readonly<Record<Language, string>> = {
  en: 'English',
  nb: 'Norsk',
};

export type Messages = Readonly<Record<string, string>>;
export type MessageParams = Readonly<Record<string, string | number | null | undefined>>;

let language: Language = 'en';
let messages: Messages = {};

export const isLanguageChoice = (value: unknown): value is LanguageChoice =>
  value === 'system' || value === 'en' || value === 'nb';

/**
 * The language a choice means on this device. Every written Norwegian (nb, nn, the old `no`)
 * gets bokmål; anything else gets English. Takes both `nb-NO` and Android's `nb_NO`.
 */
export function resolveLanguage(choice: LanguageChoice, deviceLocale: string): Language {
  if (choice !== 'system') return choice;
  return /^(nb|nn|no)([-_]|$)/i.test(deviceLocale) ? 'nb' : 'en';
}

/** Startup only: see the module comment. */
export function setLanguage(next: Language, dictionary: Messages = {}): void {
  language = next;
  messages = dictionary;
}

export function getLanguage(): Language {
  return language;
}

/** BCP 47 tag for `Intl` dates and the browser's speech. */
export function languageTag(): 'en-GB' | 'nb-NO' {
  return language === 'nb' ? 'nb-NO' : 'en-GB';
}

/** `Light||sea` is "Light" with a note telling two meanings apart; readers never see the note. */
const withoutContext = (text: string): string => {
  const at = text.indexOf('||');
  return at === -1 ? text : text.slice(0, at);
};

/**
 * `text` in the interface language, with `{name}` placeholders filled from `params`.
 *
 * Give it whole sentences: word order differs between languages, so a sentence joined from
 * translated halves cannot be put right in the dictionary.
 */
export function tr(text: string, params?: MessageParams): string {
  const template = messages[text] ?? withoutContext(text);
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.hasOwn(params, name) ? String(params[name]) : whole,
  );
}

/** {@link tr} for a counted thing; the count is always available as `{n}`. */
export function trn(n: number, one: string, other: string, params: MessageParams = {}): string {
  return tr(n === 1 ? one : other, { n, ...params });
}

/**
 * The translation of a text that arrives as data: a layer's name from the server's catalog, a row
 * heading that code also looks up by its English name. A text the dictionary does not hold (a
 * place name, a number, a sentence from a register) comes back as it was.
 */
export function trData(text: string): string {
  return messages[text] ?? text;
}

/** Compass letters as the language writes them: Norwegian east is Ø and west is V. */
export function compassLetters(point: string): string {
  return language === 'nb' ? point.replaceAll('E', 'Ø').replaceAll('W', 'V') : point;
}
