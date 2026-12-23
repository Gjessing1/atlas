import type { SearchResult } from '@atlas/core';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SearchBox } from './SearchBox.js';
import { makePlace, makeTrack, press } from './testing/records.js';

const saved = makePlace({ id: 'saved', name: 'Kolsåstoppen' });
const pinned = makePlace({ id: 'pinned', name: 'Hytta', tags: ['quick-access'] });
const drive = makeTrack({ name: 'Kolsås rundt', tags: ['atlas-profile:car'] });
const found: SearchResult = {
  name: 'Kolsås stasjon',
  label: 'Bærum',
  position: { lat: 59.91, lng: 10.5 },
};
const getBias = () => ({ lat: 59.9, lng: 10.7 });
const settings = { status: 'ready', getSetting: async () => null, setSetting: async () => true };
const fetchMock = vi.fn();

beforeEach(() => {
  fetchMock.mockReset().mockImplementation(async () => Response.json({ results: [found] }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

async function open() {
  const on = { select: vi.fn(), follow: vi.fn(), pickPlace: vi.fn() };
  const box = (
    <SearchBox
      onSelect={on.select}
      onFollowTrack={on.follow}
      getBias={getBias}
      places={[saved, pinned]}
      tracks={[drive]}
      folders={[]}
      quickAccess={[pinned]}
      onPickPlace={on.pickPlace}
      settings={settings}
    />
  );
  // Also waits for the stored shortcuts, which arrive just after the first render.
  await act(async () => void render(box));
  const field = screen.getByRole('combobox', { name: 'Search places' });
  act(() => field.focus());
  return { on, field };
}
const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
const names = () =>
  screen
    .getAllByRole('option')
    .flatMap((row) => row.querySelector('.result-name')?.textContent ?? []);

it('lists saved matches at once, and the geocoder’s after them', async () => {
  const { field } = await open();
  type(field, 'kolsås');
  expect(names()).toEqual(['Kolsåstoppen', 'Kolsås rundt']);
  expect(fetchMock).not.toHaveBeenCalled();
  await waitFor(() => expect(names()).toEqual(['Kolsåstoppen', 'Kolsås rundt', 'Kolsås stasjon']));
  const url = new URL(fetchMock.mock.calls[0]![0], 'http://atlas.test');
  expect(Object.fromEntries(url.searchParams)).toEqual({ q: 'kolsås', lat: '59.9', lon: '10.7' });
});

it('keeps the saved matches when the server fails', async () => {
  fetchMock.mockImplementation(async () => new Response('', { status: 502 }));
  const { field } = await open();
  type(field, 'kolsås');
  await waitFor(() =>
    expect(document.querySelector('.searchbox-status')?.textContent).toBeTruthy(),
  );
  expect(names()).toEqual(['Kolsåstoppen', 'Kolsås rundt']);
});

it('opens the row the arrows reached, and remembers it for the empty box', async () => {
  const { on, field } = await open();
  type(field, 'stasjon');
  await waitFor(() => expect(names()).toEqual(['Kolsås stasjon']));
  press('Enter');
  expect(on.select.mock.calls).toEqual([[found]]);
  expect(screen.queryByRole('listbox')).toBeNull();

  type(field, '');
  expect(names()).toEqual(['Hytta', 'Kolsås stasjon']);
  press('ArrowDown');
  press('ArrowUp');
  press('Enter');
  expect(on.pickPlace.mock.calls).toEqual([[pinned]]);
});

it('narrows to saved tracks without asking the server, and follows one from its row', async () => {
  const { on, field } = await open();
  type(field, 'kolsås');
  fireEvent.change(screen.getByLabelText('Saved item kind'), { target: { value: 'track' } });
  expect(names()).toEqual(['Kolsås rundt']);
  // Past the 250 ms the box waits before a request.
  await act(() => new Promise((done) => setTimeout(done, 400)));
  expect(fetchMock).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('option', { name: /Follow.*Kolsås rundt/ }));
  expect(on.follow.mock.calls).toEqual([[drive]]);
});
