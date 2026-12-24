import type { BoatController, DepthWatch } from '@atlas/app-hooks';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { makeBoat, makeDepth, overboard, steering } from '../testing/boat.js';
import { BoatScreen } from './BoatScreen.js';

const camera = { freed: false, recentre: vi.fn(), zoomBy: vi.fn() };

const NO_WATCH: DepthWatch = { notices: [], line: null, caveat: null };

function show(patch: Partial<BoatController> = {}, freed = false, depthWatch = NO_WATCH) {
  const boat = makeBoat(patch);
  render(
    <BoatScreen
      boat={boat}
      depth={makeDepth()}
      depthWatch={depthWatch}
      camera={{ ...camera, freed }}
      panelRef={() => {}}
    />,
  );
  return boat;
}

const reading = (label: string) => screen.getByText(label).nextElementSibling?.textContent;
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));

it('shows speed, course and trip, and no route it does not have', () => {
  const boat = show();
  expect(reading('Speed')).toBe('5.4 kn');
  expect(reading('Course')).toBe('047°');
  expect(reading('Trip')).toBe('3.2 nm');
  expect(screen.queryByRole('region', { name: 'Route' })).toBeNull();
  expect(screen.queryByTestId('boat-status')).toBeNull();
  press('End');
  expect(boat.stop).toHaveBeenCalledOnce();
});

it('says where to steer, and what the arrival time assumes', () => {
  const boat = show(steering);
  const route = within(screen.getByRole('region', { name: 'Route' }));
  expect(route.getByText('Point 2')).toBeTruthy();
  expect(route.getByText('Next point · 2 of 3')).toBeTruthy();
  expect(reading('Bearing')).toBe('052°');
  expect(reading('Distance')).toBe('0.35 nm');
  expect(reading('Off line')).toBe('85 m right');
  expect(reading('Arrival')).toBe('14:32at your speed, 5.2 kn');
  press('Skip to the next point');
  press('Back to the previous point');
  expect(boat.nextPoint).toHaveBeenCalledOnce();
  expect(boat.previousPoint).toHaveBeenCalledOnce();
});

it('asks before it throws a route away, and can end only the route', () => {
  const boat = show(steering);
  press('End');
  expect(boat.stop).not.toHaveBeenCalled();
  press('Keep steering');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  press('End');
  press('End route, keep speed and course');
  expect(boat.endRoute).toHaveBeenCalledOnce();
  press('End');
  press('Close boat screen');
  expect(boat.stop).toHaveBeenCalledOnce();
});

it('says a lost position with its age, and offers another try when the browser said no', () => {
  const boat = show({
    status: { state: 'stale', ageMs: 14_000, coarse: false, message: 'No position for 14 s' },
    error: 'Atlas is not allowed to see your position.',
  });
  const status = screen.getByTestId('boat-status');
  expect(status.textContent).toContain('No position for 14 s');
  expect(screen.getByRole('region', { name: 'Boat' }).dataset['live']).toBe('false');
  // The count is not read aloud every second; what happened is, once.
  expect(screen.getByRole('status').textContent).toBe('Atlas is not allowed to see your position.');
  press('Try again');
  expect(boat.retry).toHaveBeenCalledOnce();
});

it('sets the trip to zero after a question', () => {
  const boat = show();
  press('Trip: 3.2 nm. Set to zero.');
  press('Keep it');
  expect(screen.queryByRole('alertdialog')).toBeNull();
  expect(boat.resetTrip).not.toHaveBeenCalled();
  press('Trip: 3.2 nm. Set to zero.');
  press('Set to zero');
  expect(boat.resetTrip).toHaveBeenCalledOnce();
  expect(boat.stop).not.toHaveBeenCalled();
});

it('marks a person overboard on one press', () => {
  const boat = show(steering);
  press('Man overboard');
  expect(boat.markMob).toHaveBeenCalledOnce();
  expect(screen.queryByRole('alertdialog')).toBeNull();
});

it('is only the way back while somebody is overboard, and ends after a question', () => {
  const boat = show({ ...steering, mob: overboard });
  expect(screen.getByRole('region', { name: 'Man overboard' })).toBeTruthy();
  expect(document.activeElement?.textContent).toBe('Man overboard');
  expect(reading('Bearing back')).toBe('227°');
  expect(reading('Distance')).toBe('120 m');
  expect(reading('Position for the radio')).toBe('59°54.123′ N 010°44.567′ E');
  expect(screen.getByText('4:12')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Call 120' }).getAttribute('href')).toBe('tel:120');
  expect(screen.getByText('VHF 16')).toBeTruthy();
  expect(screen.queryByText('Speed')).toBeNull();
  expect(screen.queryByRole('button', { name: 'End' })).toBeNull();

  press('End man overboard…');
  expect(boat.clearMob).not.toHaveBeenCalled();
  press('Keep the mark');
  expect(boat.clearMob).not.toHaveBeenCalled();
  press('End man overboard…');
  press('End and delete the mark');
  expect(boat.clearMob).toHaveBeenCalledOnce();
});

it('turns the map the other way up, and offers the way back only after a pan', () => {
  const boat = show();
  expect(screen.queryByRole('button', { name: 'Re-centre' })).toBeNull();
  press('Course up. Switch to north up');
  expect(boat.setOrientation).toHaveBeenCalledWith('north-up');
  press('Zoom in');
  expect(camera.zoomBy).toHaveBeenCalledWith(1);
});

it('re-centres', () => {
  show({ orientation: 'north-up' }, true);
  press('Re-centre');
  expect(camera.recentre).toHaveBeenCalledOnce();
  expect(screen.getByRole('button', { name: 'North up. Switch to course up' })).toBeTruthy();
});

it('has room for warnings and the speed limit when there are any', () => {
  show({
    speedLimit: { knots: 5, text: '5 kn', exceeded: true },
    notices: [{ id: 'a', level: 'danger', title: 'Rock ahead', detail: '300 m', atMs: 0 }],
  });
  expect(reading('Over the limit')).toBe('5 kn');
  expect(
    within(screen.getByRole('list', { name: 'Notices' })).getByText('Rock ahead'),
  ).toBeTruthy();
});

it('says why there is no speed limit instead of leaving the place empty', () => {
  show({ speedLimit: { knots: null, text: 'Not loaded', exceeded: false } });
  expect(screen.getByText('Speed limit: not loaded')).toBeTruthy();
});

it('offers back a route left behind', () => {
  const boat = show({ resumable: steering.route! });
  expect(screen.getByTestId('boat-resume-card').textContent).toContain('To Drøbak');
  press('Resume');
  expect(boat.resume).toHaveBeenCalledOnce();
});

it('shows what the depths hold ahead, and opens the draft from there', () => {
  show({}, false, {
    notices: [
      {
        id: 'depth-rock',
        level: 'danger',
        title: 'Rock',
        detail: '120 m ahead, about 1 min',
        atMs: 0,
      },
    ],
    line: 'Looking 0.50 nm ahead for less than 1.9 m, rocks and wrecks',
    caveat: 'Part of this water has only an old or sparse survey',
  });
  const notices = within(screen.getByRole('list', { name: 'Notices' }));
  expect(notices.getByText('Rock').closest('li')?.dataset['level']).toBe('danger');
  press(/^Depth warnings\. Looking 0\.50 nm ahead/);
  const dialog = within(screen.getByRole('dialog', { name: 'Shallow water' }));
  expect(dialog.getByRole<HTMLInputElement>('textbox', { name: 'Draft' }).value).toBe('0.9');
  // The panel behind redraws every second; the field keeps the focus meanwhile.
  const field = dialog.getByRole('textbox', { name: 'Draft' });
  field.focus();
  fireEvent.change(field, { target: { value: '1.1' } });
  expect(document.activeElement).toBe(field);
  press('Done');
  expect(screen.queryByRole('dialog')).toBeNull();
});
