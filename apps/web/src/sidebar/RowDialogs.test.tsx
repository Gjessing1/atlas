import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeFolder } from '../testing/records.js';
import { MoveDialog } from './RowDialogs.js';

// A child listed before its parent's sibling, as storage may return them.
const collections = [
  makeFolder({ id: 'trips', name: 'Turer' }),
  makeFolder({ id: 'stands', name: 'Poster', parentId: 'hunting' }),
  makeFolder({ id: 'hunting', name: 'Jakt' }),
];

function open(collectionId: string | null) {
  const onMove = vi.fn();
  const onClose = vi.fn();
  render(
    <MoveDialog
      name="Kolsåstoppen"
      collectionId={collectionId}
      collections={collections}
      onMove={onMove}
      onClose={onClose}
    />,
  );
  const dialog = within(screen.getByRole('dialog', { name: 'Move “Kolsåstoppen” to…' }));
  return { onMove, onClose, dialog };
}

it('names every folder in tree order, children indented, the current one marked', () => {
  const { dialog } = open('stands');
  const rows = dialog.getAllByRole('button').slice(0, -1);
  expect(rows.map((row) => row.textContent)).toEqual(['No folder', 'Turer', 'Jakt', 'Poster']);
  const indent = (name: string) =>
    parseInt(dialog.getByRole('button', { name }).style.paddingLeft, 10);
  expect(indent('Turer')).toBe(indent('Jakt'));
  expect(indent('Poster')).toBeGreaterThan(indent('Jakt'));
  expect(rows.filter((row) => row.getAttribute('aria-current')).map((r) => r.textContent)).toEqual([
    'Poster',
  ]);
});

it.each([
  ['another folder', 'Jakt', [['hunting']]],
  ['no folder', 'No folder', [[null]]],
  ['the folder it is already in', 'Poster', []],
  ['Cancel', 'Cancel', []],
])('picking %s closes, and moves only on a change', (_, name, moves) => {
  const { dialog, onMove, onClose } = open('stands');
  fireEvent.click(dialog.getByRole('button', { name }));
  expect(onMove.mock.calls).toEqual(moves);
  expect(onClose).toHaveBeenCalledOnce();
});
