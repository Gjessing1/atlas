import type { SettingsHit } from '@atlas/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SettingsSearchField, SettingsSearchResults, useRevealSetting } from './SettingsSearch.js';

const HITS: SettingsHit[] = [
  { id: 'theme', section: 'appearance', label: 'Theme', detail: 'Appearance', target: 'theme' },
  { id: 'tolls', section: 'navigation', label: 'Tolls', detail: 'Navigation', target: 'tolls' },
];

const scrolled = vi.fn();
beforeEach(() => {
  scrolled.mockClear();
  // jsdom does no layout and has no scrolling.
  Element.prototype.scrollIntoView = function (this: HTMLElement) {
    scrolled(this.dataset.setting);
  };
});

function Panel({ hits = HITS }: { hits?: SettingsHit[] }) {
  const [query, setQuery] = useState('t');
  const [found, setFound] = useState<SettingsHit | null>(null);
  const page = useRef<HTMLDivElement>(null);
  const pick = (hit: SettingsHit) => {
    setQuery('');
    setFound({ ...hit });
  };
  useRevealSetting(page, found);
  return (
    <aside className="settings-panel">
      <SettingsSearchField query={query} onQuery={setQuery} onSubmit={() => pick(hits[0]!)} />
      <div ref={page} data-testid="page">
        {query ? (
          <SettingsSearchResults query={query} hits={hits} onPick={pick} />
        ) : (
          <section data-setting="theme">Theme controls</section>
        )}
      </div>
    </aside>
  );
}

const field = () => screen.getByRole('searchbox', { name: 'Search settings' });

it('goes to the control of the hit that was pressed, and marks it for a moment', () => {
  vi.useFakeTimers();
  render(<Panel />);
  fireEvent.click(screen.getByRole('button', { name: /Theme/ }));
  const control = screen.getByText('Theme controls');
  expect(scrolled).toHaveBeenCalledExactlyOnceWith('theme');
  expect(document.activeElement).toBe(control);
  expect(control).toHaveProperty('dataset.settingFound', '');
  act(() => void vi.advanceTimersByTime(3000));
  expect(control.dataset.settingFound).toBeUndefined();
  vi.useRealTimers();
});

it('opens the page at its top when the control is not on it', () => {
  render(<Panel />);
  fireEvent.click(screen.getByRole('button', { name: /Tolls/ }));
  expect(scrolled).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(screen.getByTestId('page'));
});

it('takes the best hit on Enter', () => {
  render(<Panel />);
  fireEvent.keyDown(field(), { key: 'Enter' });
  expect(scrolled).toHaveBeenCalledExactlyOnceWith('theme');
});

it('moves between the field and the hits with the arrow keys', () => {
  render(<Panel />);
  field().focus();
  fireEvent.keyDown(field(), { key: 'ArrowDown' });
  const first = screen.getByRole('button', { name: /Theme/ });
  expect(document.activeElement).toBe(first);
  fireEvent.keyDown(first, { key: 'ArrowUp' });
  expect(document.activeElement).toBe(field());
});

it('clears on Escape', () => {
  render(<Panel />);
  fireEvent.keyDown(field(), { key: 'Escape' });
  expect(field()).toHaveProperty('value', '');
});

it('says so when nothing matches', () => {
  render(<Panel hits={[]} />);
  expect(screen.getByRole('status').textContent).toBe('No settings match “t”.');
});
