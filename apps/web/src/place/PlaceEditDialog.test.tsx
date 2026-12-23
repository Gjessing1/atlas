import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeFolder, makePlace } from '../testing/records.js';
import { PlaceEditDialog } from './PlaceEditDialog.js';

const folders = [makeFolder({ id: 'trips', name: 'Turer' })];

function open(place = makePlace()) {
  const on = { patch: vi.fn(), remove: vi.fn(), show: vi.fn(), close: vi.fn() };
  render(
    <PlaceEditDialog
      place={place}
      collections={folders}
      places={[place]}
      tracks={[]}
      onPatch={on.patch}
      onDelete={on.remove}
      onShowInCollections={on.show}
      onClose={on.close}
    />,
  );
  return on;
}
const button = (name: string | RegExp) => screen.getByRole('button', { name });

it('opens on the name, and saves it trimmed when the field is left', () => {
  const on = open();
  const name = screen.getByLabelText('Place name');
  expect(document.activeElement).toBe(name);
  fireEvent.blur(name);
  fireEvent.change(name, { target: { value: '   ' } });
  fireEvent.blur(name);
  expect(on.patch).not.toHaveBeenCalled();
  fireEvent.change(name, { target: { value: ' Toppen ' } });
  fireEvent.blur(name);
  expect(on.patch.mock.calls).toEqual([[{ name: 'Toppen' }]]);
});

it('returns from the icon page with the choice saved and focus back on its row', () => {
  const on = open();
  fireEvent.click(button(/^Icon: /));
  expect(screen.queryByLabelText('Place name')).toBeNull();
  fireEvent.change(screen.getByLabelText('Search icons'), { target: { value: 'heart' } });
  fireEvent.click(button('Heart'));
  expect(on.patch.mock.calls).toEqual([[{ icon: 'heart' }]]);
  expect(document.activeElement).toBe(button(/^Icon: /));
});

it('files the place in the picked folder, and saves nothing for the one it is in', () => {
  const on = open(makePlace({ collectionId: 'trips' }));
  fireEvent.click(button('Collections: Turer'));
  fireEvent.click(button('Turer'));
  expect(on.patch).not.toHaveBeenCalled();
  fireEvent.click(button('Collections: Turer'));
  fireEvent.click(button('No folder'));
  expect(on.patch.mock.calls).toEqual([[{ collectionId: null }]]);
});

it('keeps the Quick access pin when a tag is removed', () => {
  const on = open(makePlace({ tags: ['quick-access', 'utsikt'] }));
  expect(screen.queryByRole('button', { name: /quick.access/i })).toBeNull();
  fireEvent.click(button(/^Remove utsikt$/i));
  expect(on.patch.mock.calls).toEqual([[{ tags: ['quick-access'] }]]);
});

it('deletes only after a confirmation, then closes', () => {
  const on = open();
  fireEvent.click(button('Delete place'));
  expect(on.remove).not.toHaveBeenCalled();
  fireEvent.click(button('Cancel'));
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(on.remove).not.toHaveBeenCalled();
  fireEvent.click(button('Delete place'));
  const confirm = screen.getByRole('alertdialog');
  fireEvent.click(confirm.querySelector('button.danger')!);
  expect(on.remove).toHaveBeenCalledOnce();
  expect(on.close).toHaveBeenCalledOnce();
});
