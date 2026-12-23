/** The browser calls the components make that jsdom has no answer to. */
import { beforeEach } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  // A touch screen: no field is focused for the keyboard's sake.
  window.matchMedia = (query) =>
    ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }) as unknown as MediaQueryList;
  Element.prototype.scrollIntoView = () => {};
});
