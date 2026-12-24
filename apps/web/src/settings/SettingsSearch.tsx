import { tr, trn, type SettingsHit } from '@atlas/core';
import { useEffect, type KeyboardEvent, type RefObject } from 'react';
import { SearchIcon } from '../icons.js';

/** Move the focus along the hits; past the first one is back in the field. */
function step(from: HTMLElement, by: 1 | -1): void {
  const panel = from.closest('.settings-panel');
  const stops = [
    ...(panel?.querySelectorAll<HTMLElement>('.settings-search input, .settings-hit') ?? []),
  ];
  stops[stops.indexOf(from) + by]?.focus();
}

const onArrow = (event: KeyboardEvent<HTMLElement>): void => {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  event.preventDefault();
  step(event.currentTarget, event.key === 'ArrowDown' ? 1 : -1);
};

export function SettingsSearchField({
  query,
  onQuery,
  onSubmit,
}: {
  query: string;
  onQuery: (query: string) => void;
  /** Enter: the best hit. */
  onSubmit: () => void;
}) {
  return (
    <label className="settings-search">
      <SearchIcon size={16} />
      <input
        type="search"
        value={query}
        onChange={(event) => onQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          onArrow(event);
          if (event.key === 'Enter') onSubmit();
          else if (event.key === 'Escape' && query) {
            event.preventDefault();
            onQuery('');
          }
        }}
        placeholder={tr('Search settings')}
        aria-label={tr('Search settings')}
        aria-controls="settings-page"
        autoComplete="off"
        spellCheck={false}
      />
    </label>
  );
}

export function SettingsSearchResults({
  query,
  hits,
  onPick,
}: {
  query: string;
  hits: readonly SettingsHit[];
  onPick: (hit: SettingsHit) => void;
}) {
  return (
    <>
      <p className={hits.length > 0 ? 'sr-only' : 'settings-note settings-no-hits'} role="status">
        {hits.length > 0
          ? trn(hits.length, '{n} result', '{n} results')
          : tr('No settings match “{query}”.', { query: query.trim() })}
      </p>
      <ul className="settings-hits">
        {hits.map((hit) => (
          <li key={hit.id}>
            <button
              type="button"
              className="settings-hit"
              onClick={() => onPick(hit)}
              onKeyDown={onArrow}
            >
              <span className="settings-hit-label">{hit.label}</span>
              <span className="settings-hit-detail">{hit.detail}</span>
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

/** Leaves the heading above the control in view. */
const HEADING_ROOM = 56;
/** Long enough to find the marked control after the page has moved under the reader. */
const MARKED_MS = 2500;

/**
 * Bring the control a hit points at into view and mark it for a moment: scrolling alone does not
 * say which of a page's rows was meant. The focus goes with it, because the button that was
 * pressed is gone. Without the control, the page opens at its top (`settings-search.ts`).
 *
 * `found` must be a new object for every pick, so that the same hit can be picked twice.
 */
export function useRevealSetting(
  page: RefObject<HTMLElement | null>,
  found: Pick<SettingsHit, 'target'> | null,
): void {
  useEffect(() => {
    const body = page.current;
    if (!found || !body) return;
    const control = [...body.querySelectorAll<HTMLElement>('[data-setting]')].find(
      (element) => element.dataset.setting === found.target,
    );
    const landing = control ?? body;
    if (!landing.hasAttribute('tabindex')) landing.tabIndex = -1;
    landing.focus({ preventScroll: true });
    if (!control) {
      body.scrollTop = 0;
      return;
    }
    // Not scrollIntoView, which also scrolls the panel around the page, search field and all.
    body.scrollTop +=
      control.getBoundingClientRect().top - body.getBoundingClientRect().top - HEADING_ROOM;
    control.dataset.settingFound = '';
    const clear = () => delete control.dataset.settingFound;
    const timer = window.setTimeout(clear, MARKED_MS);
    return () => {
      window.clearTimeout(timer);
      clear();
    };
  }, [page, found]);
}
