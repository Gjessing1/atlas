/**
 * Escape is the web app's Back: each press closes the one thing on top and nothing behind it. The
 * layers listen in different places (capture, React, document, window), so the order only shows
 * with the real components stacked over the real drawer hook.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { expect, it } from 'vitest';
import { PlaceEditDialog } from './place/PlaceEditDialog.js';
import { CollectionMenu } from './sidebar/CollectionMenu.js';
import { makeFolder, makePlace, press } from './testing/records.js';
import { useDismiss } from './useDismiss.js';
import { useDrawerEscape } from './useDrawerEscape.js';

const place = makePlace();

function QuickSwitch() {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useDismiss(open, root, () => setOpen(false));
  return (
    <div ref={root}>
      <button onClick={() => setOpen(true)}>Open switcher</button>
      {open && <p>Switcher</p>}
    </div>
  );
}

function Drawer() {
  const [open, setOpen] = useState(true);
  const [editing, setEditing] = useState(false);
  useDrawerEscape(open, () => setOpen(false));
  if (!open) return null;
  return (
    <aside aria-label="Collections">
      <input aria-label="Filter" />
      <button onClick={() => setEditing(true)}>Edit</button>
      <CollectionMenu title="Kolsåstoppen">
        <button>Share</button>
      </CollectionMenu>
      <QuickSwitch />
      {editing && (
        <PlaceEditDialog
          place={place}
          collections={[makeFolder()]}
          places={[place]}
          tracks={[]}
          onPatch={() => {}}
          onDelete={() => {}}
          onShowInCollections={() => {}}
          onClose={() => setEditing(false)}
        />
      )}
    </aside>
  );
}

const drawer = () => screen.queryByRole('complementary', { name: 'Collections' });
const editor = () => screen.queryByRole('dialog');
const click = (name: string | RegExp) => {
  const target = screen.getByRole('button', { name });
  act(() => target.focus());
  fireEvent.click(target);
};

it('goes from a page to the editor to the drawer to the map, one press each', () => {
  render(<Drawer />);
  click('Edit');
  click(/^Collections: /);
  expect(screen.getByText('Choose a folder')).toBeTruthy();
  press('Escape');
  expect(screen.queryByText('Choose a folder')).toBeNull();
  expect(editor()).toBeTruthy();
  press('Escape');
  expect(editor()).toBeNull();
  expect(drawer()).toBeTruthy();
  // Focus is back on what opened the editor, not lost at the top of the page.
  expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Edit' }));
  press('Escape');
  expect(drawer()).toBeNull();
});

it('takes a delete confirmation away before the editor under it', () => {
  render(<Drawer />);
  click('Edit');
  click('Delete place');
  press('Escape');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(editor()).toBeTruthy();
  expect(drawer()).toBeTruthy();
});

it('closes an open row menu or quick switcher and leaves the drawer', () => {
  render(<Drawer />);
  click('More actions for Kolsåstoppen');
  expect(screen.getByText('Share')).toBeTruthy();
  press('Escape');
  expect(screen.queryByText('Share')).toBeNull();
  click('Open switcher');
  press('Escape');
  expect(screen.queryByText('Switcher')).toBeNull();
  expect(drawer()).toBeTruthy();
});

it('leaves Escape to a field that has focus', () => {
  render(<Drawer />);
  act(() => screen.getByLabelText('Filter').focus());
  press('Escape');
  expect(drawer()).toBeTruthy();
});
