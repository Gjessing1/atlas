import { boatLegs } from '@atlas/navigation';
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

import { BoatLegLine, BoatTotals, CruiseSpeed } from './BoatPlan.js';

const { legs, distanceM, timeMs } = boatLegs(
  [
    { pos: { lat: 59.9, lng: 10.7 }, name: 'Holmen' },
    { pos: { lat: 59.8, lng: 10.7 } },
    { pos: { lat: 59.8, lng: 10.6 }, trackAfter: [], name: 'Steilene' },
  ],
  6,
);

it('lists a leg as bearing, distance and time', () => {
  render(<BoatLegLine leg={legs[0]!} />);
  expect(screen.getByRole('group', { name: 'Leg to Point 2' }).textContent).toBe(
    '180°6.0 nm1 h 0 min',
  );
});

it('totals in nautical miles, and says what the arrival assumes', () => {
  const { container } = render(<BoatTotals distanceM={distanceM} timeMs={timeMs} cruiseKn={6} />);
  expect(container.textContent).toMatch(/1 h 30 min 9\.0 nmLeave now, arrive \d\d:\d\d · at 6 kn/);
  expect(container.textContent).not.toMatch(/km/);
});

function open(kn: number) {
  const setKn = vi.fn();
  render(<CruiseSpeed cruise={{ kn, setKn }} />);
  return { setKn, field: screen.getByRole<HTMLInputElement>('textbox') };
}

it('steps the cruising speed by half a knot, to a whole half', () => {
  const { setKn, field } = open(5.2);
  expect(field.value).toBe('5.2');
  fireEvent.click(screen.getByRole('button', { name: 'Faster' }));
  expect(setKn).toHaveBeenLastCalledWith(5.5);
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  expect(setKn).toHaveBeenLastCalledWith(4.5);
});

it('takes a typed speed once it is finished, comma or point', () => {
  const { setKn, field } = open(6);
  fireEvent.change(field, { target: { value: '7,5' } });
  expect(setKn).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(setKn).toHaveBeenCalledWith(7.5);
  fireEvent.change(field, { target: { value: 'fast' } });
  fireEvent.blur(field);
  expect(setKn).toHaveBeenCalledOnce();
  expect(field.value).toBe('6');
});
