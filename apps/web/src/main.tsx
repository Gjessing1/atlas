import { startLanguage } from './language.js';

// The app comes after the language, never beside it: see startLanguage.
void startLanguage().then(() => import('./start.js'));
